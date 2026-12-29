#!/usr/bin/env node
import path from 'node:path';
import { loadConfigs } from './lib/config.mjs';
import { fetchText } from './lib/http.mjs';
import { parseSourceText } from './lib/html-source.mjs';
import { canonicalizeUrl, parseDateToIso, sanitizeSummary, sanitizeTitle, toSimplifiedChinese } from './lib/normalize.mjs';
import { detectSubBrand, matchBrands } from './lib/brands.mjs';
import { assignTrust, classifyCategory, defaultImportance } from './lib/categories.mjs';
import { evaluateRelevance } from './lib/relevance.mjs';
import { classifyWithAI } from './lib/ai.mjs';
import { createCluster, findMatchingCluster, mergeCandidateIntoCluster } from './lib/dedupe.mjs';
import { enrichReportPublishers, reclusterShardMap } from './lib/recluster.mjs';
import { loadCuration } from './lib/curation.mjs';
import { loadRejected, loadShardsForFetch, readHealth, readJsonIfExists, saveHealth, saveRejected, saveShard, writeJsonAtomic } from './lib/store.mjs';
import { buildSite, isMain, projectRoot } from './build.mjs';
import { DAY_MS, HOUR_MS, mapLimit, monthKeyInTz, sha1Hex, truncateText } from './lib/utils.mjs';

const FEED_STATE_VERSION = 2;
const RAW_CACHE_MAX = 150;
const MAX_RETRY_ITEMS = 50;

export class FetchDegradedError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'FetchDegradedError';
    this.details = details;
  }
}

function loadFeedState(cacheDir) {
  const doc = readJsonIfExists(path.join(cacheDir, 'feed-state.json'), null);
  if (doc && doc.version === FEED_STATE_VERSION && doc.feeds && typeof doc.feeds === 'object') {
    return { version: FEED_STATE_VERSION, feeds: { ...doc.feeds } };
  }
  return { version: FEED_STATE_VERSION, feeds: {} };
}

function normalizeRawItem(raw, source, now, config) {
  const nowMs = now.getTime();
  const canonical = canonicalizeUrl(raw.link, source.url);
  if (!canonical) return null;
  let title = sanitizeTitle(raw.title);
  if (!title || title.length < 6) return null;
  let summary = sanitizeSummary(raw.summary, 140);
  if (source.convertTraditional) {
    title = sanitizeTitle(toSimplifiedChinese(title));
    summary = sanitizeSummary(toSimplifiedChinese(summary), 140);
  }
  const parsedDate = parseDateToIso(raw.date);
  const publishedAt = parsedDate || now.toISOString();
  const t = Date.parse(publishedAt);
  const lookbackDays = Number(source.lookbackDays) > 0 ? Number(source.lookbackDays) : config.site.lookbackDays;
  if (t < nowMs - lookbackDays * DAY_MS) return null;
  if (t > nowMs + config.site.futureToleranceHours * HOUR_MS) return null;
  const report = {
    sourceId: source.id, sourceName: source.name, sourceType: source.sourceType, publisher: source.publisher || source.id,
    tier: Number(source.tier) || 2, url: canonical, canonicalUrl: canonical, title, publishedAt
  };
  return { report, title, summary, publishedAt, dateAssumed: !parsedDate };
}

function ruleClassify({ report, title, summary }, source, config) {
  const matched = matchBrands(title, summary, config.compiledBrands);
  let primaryBrand;
  let subBrand;
  let relatedBrands = [];
  if (source.brand) {
    primaryBrand = source.brand;
    const compiled = config.brandById.get(primaryBrand);
    subBrand = compiled ? detectSubBrand(compiled, title, summary) : '';
    if (matched) relatedBrands = [matched.primaryBrand, ...matched.relatedBrands];
  } else {
    if (!matched) return null;
    primaryBrand = matched.primaryBrand;
    subBrand = matched.subBrand;
    relatedBrands = matched.relatedBrands;
  }
  relatedBrands = [...new Set(relatedBrands)].filter((b) => b && b !== primaryBrand);
  const isOfficial = report.sourceType === 'official' || report.sourceType === 'regulator';
  const cat = classifyCategory({ title, summary }, config.compiledCategories, { isOfficial });
  const trust = assignTrust({ sourceType: report.sourceType, title, summary, categoryId: cat.id });
  const importance = defaultImportance({ trust, categoryId: cat.id, reportCount: 1, sourceType: report.sourceType });
  return {
    title, summary, primaryBrand, subBrand: subBrand || '', relatedBrands, product: '',
    category: cat.id, scope: cat.scope, trust, importance,
    classification: { by: 'rule', version: 1 }
  };
}

function healthSignature(health) {
  return JSON.stringify((health?.sources || []).map((s) => ({
    sourceId: s.sourceId, status: s.status, items: s.items ?? 0,
    consecutiveFailures: s.consecutiveFailures || 0, lastSuccessAt: s.lastSuccessAt || null, lastError: s.lastError || null
  })));
}

function buildHealth(config, results, prevHealth, nowIso, { advanceSuccess = false } = {}) {
  const prevById = new Map((prevHealth?.sources || []).map((s) => [s.sourceId, s]));
  const resultById = new Map(results.map((r) => [r.source.id, r]));
  const sources = config.sources.map((source) => {
    const prev = prevById.get(source.id) || null;
    if (!source.enabled) {
      return { sourceId: source.id, name: source.name, status: 'disabled', items: 0, lastSuccessAt: null, consecutiveFailures: 0, lastError: source.disabledReason || null, durationMs: 0 };
    }
    const r = resultById.get(source.id) || null;
    const status = r ? r.status : 'failed';
    const okLike = status === 'ok' || status === 'not_modified';
    return {
      sourceId: source.id, name: source.name, status,
      items: Array.isArray(r?.rawItems) ? r.rawItems.length : 0,
      lastSuccessAt: okLike ? (advanceSuccess ? nowIso : (prev?.lastSuccessAt || nowIso)) : (prev?.lastSuccessAt || null),
      consecutiveFailures: okLike ? 0 : ((prev?.consecutiveFailures || 0) + 1),
      lastError: r?.error || null,
      durationMs: r?.ms || 0
    };
  });
  return { updatedAt: nowIso, sources };
}

function applyAiToCluster(cluster, res, promptVersion) {
  cluster.summary = res.summary || '';
  if (res.primaryBrand && res.primaryBrand !== cluster.primaryBrand) {
    const old = cluster.primaryBrand;
    cluster.primaryBrand = res.primaryBrand;
    const rel = new Set(cluster.relatedBrands || []);
    rel.add(old);
    rel.delete(res.primaryBrand);
    cluster.relatedBrands = [...rel];
  }
  cluster.subBrand = res.subBrand || cluster.subBrand || '';
  cluster.category = res.category;
  cluster.scope = res.scope;
  cluster.trust = res.trust;
  cluster.importance = res.importance;
  cluster.product = res.product || cluster.product || '';
  cluster.classification = { by: 'llm', version: promptVersion };
}

/** Run the full fetch → classify → curate → persist → build pipeline. */
export async function runFetch(options = {}) {
  const rootDir = options.rootDir || projectRoot(import.meta.url);
  const dataDir = options.dataDir || path.join(rootDir, 'data');
  const distDir = options.distDir || path.join(rootDir, 'dist');
  const cacheDir = options.cacheDir || path.join(rootDir, '.cache');
  const now = options.now ? new Date(options.now) : new Date();
  const nowIso = now.toISOString();
  const log = options.log || console.log;
  const env = options.env || process.env;
  const config = loadConfigs(rootDir, { sourcesOverride: options.sources });
  const tz = config.site.timezone;

  // Validate curation before any fetch or write.
  const curation = loadCuration(path.join(dataDir, 'curation.json'), { brands: config.brands, categories: config.categories }, { allowMissing: true });
  const hiddenUrls = new Set((curation.hidden || []).map((h) => h.url));

  const { current: currentMonth, shards } = loadShardsForFetch(dataDir, now, tz);
  const originalShards = new Map();
  for (const [m, sh] of shards) originalShards.set(m, JSON.stringify({ month: m, items: sh.items }));
  const cacheState = loadFeedState(cacheDir);
  const prevHealth = readHealth(dataDir);
  const rejectedDoc = loadRejected(dataDir);
  const rejectedMap = new Map(Object.entries(rejectedDoc.entries || {}));
  let rejectedPruned = false;
  const rejectCutoff = now.getTime() - config.site.rejectedRetentionDays * DAY_MS;
  for (const [url, entry] of [...rejectedMap.entries()]) {
    const t = Date.parse(entry?.rejectedAt || '');
    if (!Number.isFinite(t) || t < rejectCutoff) { rejectedMap.delete(url); rejectedPruned = true; }
  }
  const originalRejected = JSON.stringify(Object.fromEntries([...rejectedMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))));

  const addRejected = (url, reason, title, sourceId) => {
    rejectedMap.set(url, { reason, rejectedAt: nowIso, title: truncateText(title || '', 120), sourceId: sourceId || '' });
  };

  const enabledSources = config.sources.filter((s) => s.enabled);
  const fetchOpts = config.site.fetch;
  log('[fetch] 开始抓取 ' + enabledSources.length + ' 个启用来源（' + enabledSources.map((s) => s.id).join(', ') + '）');
  const results = await mapLimit(enabledSources, fetchOpts.concurrency || 5, async (source) => {
    const cached = cacheState.feeds[source.id] || null;
    const started = Date.now();
    try {
      const headers = {};
      if (cached?.etag) headers['if-none-match'] = cached.etag;
      if (cached?.lastModified) headers['if-modified-since'] = cached.lastModified;
      const res = await fetchText(source.url, { headers, timeoutMs: fetchOpts.timeoutMs, retries: fetchOpts.retries, fetchImpl: options.fetchImpl || globalThis.fetch });
      if (res.notModified) {
        if (!cached?.items?.length) throw new Error('HTTP 304 但本地无可用缓存');
        return { source, status: 'not_modified', rawItems: cached.items, cache: cached, ms: Date.now() - started, error: null };
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const parsed = parseSourceText(res.text, source);
      if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('解析结果为空');
      const items = parsed.slice(0, RAW_CACHE_MAX).map((it) => ({
        title: truncateText(String(it.title ?? ''), 220),
        link: String(it.link ?? ''),
        summary: truncateText(String(it.summary ?? ''), 500),
        date: it.date || null,
        dateAssumed: !!it.dateAssumed
      }));
      const cache = { etag: res.headers?.etag || null, lastModified: res.headers?.lastModified || null, fetchedAt: nowIso, items };
      return { source, status: 'ok', rawItems: items, cache, ms: Date.now() - started, error: null };
    } catch (err) {
      const message = truncateText(err && err.message ? err.message : String(err), 240);
      if (cached?.items?.length) return { source, status: 'fallback_cached', rawItems: cached.items, cache: cached, ms: Date.now() - started, error: message };
      return { source, status: 'failed', rawItems: [], cache: null, ms: Date.now() - started, error: message };
    }
  });

  const okCount = results.filter((r) => r.status === 'ok' || r.status === 'not_modified').length;
  const failCount = results.length - okCount;
  const ratio = results.length ? failCount / results.length : 1;
  for (const r of results) {
    log('[fetch] ' + r.source.id + ' -> ' + r.status + (r.error ? '（' + r.error + '）' : '') + '，' + (r.rawItems?.length || 0) + ' 条原始，' + r.ms + 'ms');
  }
  if (!results.length || okCount === 0 || ratio >= config.site.failureRatioThreshold) {
    throw new FetchDegradedError('来源失败过多：' + failCount + '/' + results.length + ' 失败（阈值 ' + config.site.failureRatioThreshold + '），本轮不写入数据', {
      total: results.length, okCount, failCount,
      sources: results.map((r) => ({ sourceId: r.source.id, status: r.status, error: r.error }))
    });
  }
  for (const r of results) {
    if (r.cache && (r.status === 'ok' || r.status === 'not_modified')) cacheState.feeds[r.source.id] = r.cache;
  }
  try {
    writeJsonAtomic(path.join(cacheDir, 'feed-state.json'), cacheState);
  } catch (err) {
    log('[fetch] 警告：缓存状态写入失败：' + err.message);
  }

  // Build in-memory indexes of clusters in the current + previous month shards.
  const shardMap = shards;
  const publisherById = new Map(config.sources.map((s) => [s.id, s.publisher || s.id]));
  let publisherMigrated = 0;
  for (const sh of shardMap.values()) publisherMigrated += enrichReportPublishers(sh.items, publisherById);
  const reclustered = reclusterShardMap(shardMap, {
    windowHours: config.site.clusterWindowHours, maxReports: config.site.maxReportsPerCluster, timeZone: tz
  });
  if (reclustered.merged) log('[fetch] 存量事件重聚类：合并 ' + reclustered.merged + ' 组（publisher 补全 ' + publisherMigrated + ' 条报告）');
  const ensureShard = (month) => {
    if (!shardMap.has(month)) shardMap.set(month, { month, items: [] });
    return shardMap.get(month);
  };
  const allClusters = [];
  const urlIndex = new Map();
  const clusterShard = new Map();
  for (const sh of shardMap.values()) {
    for (const item of sh.items) {
      allClusters.push(item);
      clusterShard.set(item, sh);
      for (const r of item.reports || []) urlIndex.set(r.canonicalUrl, item);
    }
  }
  const removeCluster = (cluster) => {
    const sh = clusterShard.get(cluster);
    if (sh) {
      const idx = sh.items.indexOf(cluster);
      if (idx >= 0) sh.items.splice(idx, 1);
    }
    clusterShard.delete(cluster);
    for (const r of cluster.reports || []) if (urlIndex.get(r.canonicalUrl) === cluster) urlIndex.delete(r.canonicalUrl);
    const ai = allClusters.indexOf(cluster);
    if (ai >= 0) allClusters.splice(ai, 1);
  };
  const moveClusterToMonth = (cluster, month) => {
    const oldSh = clusterShard.get(cluster);
    if (!oldSh || oldSh.month === month) return;
    const idx = oldSh.items.indexOf(cluster);
    if (idx >= 0) oldSh.items.splice(idx, 1);
    const newSh = ensureShard(month);
    newSh.items.push(cluster);
    clusterShard.set(cluster, newSh);
  };

  // Normalize, brand-match and prefilter new raw reports.
  const candidates = [];
  const seenCandidateUrls = new Set();
  let offBrandCount = 0;
  let ruleRejectedCount = 0;
  for (const r of results) {
    const source = r.source;
    for (const raw of r.rawItems || []) {
      const norm = normalizeRawItem(raw, source, now, config);
      if (!norm) continue;
      const canonical = norm.report.canonicalUrl;
      if (urlIndex.has(canonical) || rejectedMap.has(canonical) || seenCandidateUrls.has(canonical)) continue;
      seenCandidateUrls.add(canonical);
      const rule = ruleClassify(norm, source, config);
      if (!rule) { offBrandCount++; continue; }
      const rel = evaluateRelevance({
        title: rule.title, summary: rule.summary, primaryBrand: rule.primaryBrand,
        category: rule.category, trust: rule.trust, sourceType: norm.report.sourceType, sourceId: source.id
      });
      if (!rel.keep) {
        addRejected(canonical, rel.reason, rule.title, source.id);
        ruleRejectedCount++;
        continue;
      }
      candidates.push({ ...rule, report: norm.report, publishedAt: norm.publishedAt, skipAI: hiddenUrls.has(canonical) });
    }
  }
  candidates.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

  // Optional AI stage. Only new un-hidden candidates within the per-run cap and recent rule-fallbacks are sent.
  const apiKey = env.DASHSCOPE_API_KEY || '';
  const llm = config.site.llm;
  const useAI = !!apiKey && llm.enabled !== false && options.ai !== false;
  const promptVersion = llm.promptVersion || 'phone-news-classify-v1';
  const retryClusters = [];
  if (useAI) {
    for (const cl of allClusters) {
      const cls = cl.classification || {};
      if (cl.origin !== 'auto') continue;
      if (cls.by !== 'rule' || !cls.fallback) continue;
      if ((cls.aiAttempts || 0) >= 2) continue;
      const fs = Date.parse(cl.firstSeenAt || '');
      if (!Number.isFinite(fs) || fs < now.getTime() - DAY_MS) continue;
      const urls = (cl.reports || []).map((r) => r.canonicalUrl);
      if (urls.some((u) => hiddenUrls.has(u))) continue;
      retryClusters.push(cl);
      if (retryClusters.length >= MAX_RETRY_ITEMS) break;
    }
  }
  const aiInputs = [];
  retryClusters.forEach((cluster, i) => {
    const leader = (cluster.reports || []).find((r) => r.canonicalUrl === cluster.leaderUrl) || cluster.reports?.[0] || {};
    aiInputs.push({
      key: 'r' + i, title: cluster.title, summary: cluster.summary || '',
      ruleBrand: cluster.primaryBrand, ruleCategory: cluster.category,
      sourceName: leader.sourceName || '', sourceType: leader.sourceType || 'media',
      rule: { trust: cluster.trust, importance: cluster.importance, summary: cluster.summary || '', subBrand: cluster.subBrand || '', product: cluster.product || '' },
      sourceType: leader.sourceType || 'media'
    });
  });
  if (useAI) {
    let aiCount = 0;
    for (const c of candidates) {
      if (c.skipAI || aiCount >= (llm.maxPerRun || 300)) { c.useAI = false; continue; }
      c.useAI = true;
      c.aiKey = 'n' + aiCount;
      aiCount++;
      aiInputs.push({
        key: c.aiKey, title: c.title, summary: c.summary || '', ruleBrand: c.primaryBrand, ruleCategory: c.category,
        sourceName: c.report.sourceName, sourceType: c.report.sourceType,
        rule: { trust: c.trust, importance: c.importance, summary: c.summary || '', subBrand: c.subBrand || '', product: c.product || '' },
        sourceType: c.report.sourceType
      });
    }
  } else {
    for (const c of candidates) c.useAI = false;
  }
  let ai = { results: new Map(), failedKeys: new Set(), error: null };
  if (useAI && aiInputs.length) {
    log('[fetch] AI 质量判定：' + aiInputs.length + ' 条候选（含回退重试 ' + retryClusters.length + ' 条）');
    ai = await classifyWithAI(aiInputs, {
      apiKey, model: llm.model, endpoint: llm.endpoint, batchSize: llm.batchSize || 10, concurrency: llm.concurrency || 3,
      fetchImpl: options.aiFetchImpl || options.fetchImpl || globalThis.fetch, log,
      brands: config.brands, compiledCategories: config.compiledCategories,
      brandIds: new Set(config.brands.map((b) => b.id)), categoryById: config.categoryById
    });
    log('[fetch] AI 返回有效结果 ' + ai.results.size + ' 条，失败 ' + ai.failedKeys.size + ' 条' + (ai.error ? '（' + truncateText(ai.error.message, 160) + '）' : ''));
  }

  // Re-evaluate recent rule-fallback clusters once if the LLM is reachable this run.
  let aiDropped = 0;
  retryClusters.forEach((cluster, i) => {
    const res = ai.results.get('r' + i);
    if (res) {
      if (!res.keep) {
        for (const r of cluster.reports || []) addRejected(r.canonicalUrl, res.reasonCode || 'non_news', cluster.title, r.sourceId || '');
        removeCluster(cluster);
        aiDropped++;
      } else {
        applyAiToCluster(cluster, res, promptVersion);
      }
    } else {
      const cls = cluster.classification || { by: 'rule', version: 1 };
      cluster.classification = { ...cls, by: 'rule', version: 1, fallback: true, aiAttempts: (cls.aiAttempts || 0) + 1 };
    }
  });

  // Finalize each new candidate and merge it into clusters.
  const finalizeCandidate = (c) => {
    const fields = {
      title: c.title, summary: c.summary, primaryBrand: c.primaryBrand, subBrand: c.subBrand || '',
      relatedBrands: c.relatedBrands || [], product: c.product || '', category: c.category, scope: c.scope,
      trust: c.trust, importance: c.importance, classification: { ...(c.classification || { by: 'rule', version: 1 }) }
    };
    if (useAI && c.useAI) {
      const res = ai.results.get(c.aiKey);
      if (res) {
        if (!res.keep) return { drop: true, reason: res.reasonCode || 'non_news' };
        const related = new Set(c.relatedBrands || []);
        if (res.primaryBrand !== c.primaryBrand) { related.add(c.primaryBrand); related.delete(res.primaryBrand); }
        else related.delete(res.primaryBrand);
        return {
          drop: false,
          candidate: {
            title: c.title, summary: res.summary || c.summary, primaryBrand: res.primaryBrand,
            subBrand: res.subBrand || '', relatedBrands: [...related], product: res.product || '',
            category: res.category, scope: res.scope, trust: res.trust, importance: res.importance,
            classification: { by: 'llm', version: promptVersion }, report: c.report, origin: 'auto'
          }
        };
      }
      fields.classification = { by: 'rule', version: 1, fallback: true, aiAttempts: 1 };
    }
    return { drop: false, candidate: { ...fields, report: c.report, origin: 'auto' } };
  };

  let newClusters = 0;
  let mergedReports = 0;
  for (const c of candidates) {
    const fin = finalizeCandidate(c);
    if (fin.drop) {
      addRejected(c.report.canonicalUrl, fin.reason, c.title, c.report.sourceId);
      aiDropped++;
      continue;
    }
    const cand = fin.candidate;
    const match = findMatchingCluster(allClusters, cand, { windowHours: config.site.clusterWindowHours });
    if (match) {
      const merged = mergeCandidateIntoCluster(match, cand, { maxReports: config.site.maxReportsPerCluster });
      if (!merged.changed) continue;
      mergedReports++;
      if (merged.leaderChanged) {
        const newMonth = monthKeyInTz(match.publishedAt, tz) || currentMonth;
        moveClusterToMonth(match, newMonth);
      }
      urlIndex.set(cand.report.canonicalUrl, match);
    } else {
      let id = sha1Hex(cand.report.canonicalUrl).slice(0, 12);
      const existingIds = new Set(allClusters.map((x) => x.id));
      let n = 0;
      while (existingIds.has(id)) { n++; id = sha1Hex(cand.report.canonicalUrl + '#' + n).slice(0, 12); }
      const cluster = createCluster(cand, { nowIso, id });
      const month = monthKeyInTz(cluster.publishedAt, tz) || currentMonth;
      const sh = ensureShard(month);
      sh.items.push(cluster);
      clusterShard.set(cluster, sh);
      allClusters.push(cluster);
      for (const r of cluster.reports) urlIndex.set(r.canonicalUrl, cluster);
      newClusters++;
    }
  }

  // Detect changes and persist atomically (per file).
  const shardUpdates = [];
  for (const [m, sh] of shardMap) {
    const ser = JSON.stringify({ month: m, items: sh.items });
    const orig = originalShards.get(m);
    if (orig === undefined) { if (sh.items.length > 0) shardUpdates.push(sh); }
    else if (ser !== orig) shardUpdates.push(sh);
  }
  const sortedRejected = Object.fromEntries([...rejectedMap.entries()].sort((a, b) => a[0].localeCompare(b[0])));
  const rejectedChanged = rejectedPruned || JSON.stringify(sortedRejected) !== originalRejected;
  const dataChanged = shardUpdates.length > 0;

  const candidateHealth = buildHealth(config, results, prevHealth, nowIso, { advanceSuccess: false });
  const healthNeedsWrite = !prevHealth || dataChanged || rejectedChanged || healthSignature(candidateHealth) !== healthSignature(prevHealth);
  let effectiveHealth = prevHealth;
  if (healthNeedsWrite) {
    effectiveHealth = buildHealth(config, results, prevHealth, nowIso, { advanceSuccess: true });
    effectiveHealth.updatedAt = nowIso;
  }

  const wrote = { shards: 0, rejected: false, health: false };
  for (const sh of shardUpdates) { saveShard(dataDir, sh); wrote.shards++; }
  if (rejectedChanged) { saveRejected(dataDir, { version: 1, entries: sortedRejected }); wrote.rejected = true; }
  if (healthNeedsWrite) { saveHealth(dataDir, effectiveHealth); wrote.health = true; }

  const build = buildSite({ rootDir, dataDir, distDir, config, now });
  const changed = wrote.shards > 0 || wrote.rejected || wrote.health;
  log('[fetch] 候选 ' + candidates.length + ' 条：新事件 ' + newClusters + '，合并报道 ' + mergedReports + '，规则过滤 ' + ruleRejectedCount + '，AI 过滤 ' + aiDropped + '，非目标品牌跳过 ' + offBrandCount);
  log('[fetch] 写入：分片 ' + wrote.shards + '，rejected ' + (wrote.rejected ? '是' : '否') + '，health ' + (wrote.health ? '是' : '否') + '；页面可见 ' + build.totalVisible + ' 条，首页 ' + build.homeCount + ' 条');
  return {
    ok: true, changed, dataChanged, wrote,
    stats: {
      sources: results.map((r) => ({ sourceId: r.source.id, status: r.status, raw: r.rawItems?.length || 0, error: r.error || null, ms: r.ms })),
      candidates: candidates.length, offBrand: offBrandCount, ruleRejected: ruleRejectedCount, aiDropped,
      newClusters, mergedReports, rejectedTotal: rejectedMap.size
    },
    ai: { mode: !apiKey ? 'rules-no-key' : (useAI ? 'llm' : 'rules'), inputs: aiInputs.length, valid: ai.results.size, failed: ai.failedKeys.size, error: ai.error ? ai.error.message : null },
    build
  };
}

if (isMain(import.meta.url)) {
  try {
    await runFetch();
  } catch (err) {
    console.error('[fetch] 失败：' + (err && err.message ? err.message : err));
    if (err && err.details) console.error('[fetch] 详情：' + JSON.stringify(err.details));
    if (err && err.stack) console.error(err.stack);
    process.exitCode = 1;
  }
}
