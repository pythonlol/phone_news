import fs from 'node:fs';
import path from 'node:path';
import { compileBrands } from './brands.mjs';
import { compileCategories, categoryMap } from './categories.mjs';

export function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT' && arguments.length >= 2) return fallback;
    throw new Error('读取 JSON 失败: ' + file + ' — ' + err.message);
  }
}

function ensureTrailingSlash(url) {
  const s = String(url || '').trim();
  return s.endsWith('/') ? s : s + '/';
}

/** Load and compile site/brand/category/source configuration. */
export function loadConfigs(rootDir, options = {}) {
  const configDir = path.join(rootDir, 'config');
  const site = readJsonFile(path.join(configDir, 'site.json'));
  if (process.env.SITE_URL && process.env.SITE_URL.trim()) site.siteUrl = process.env.SITE_URL.trim();
  if (process.env.SITE_REPO_URL && process.env.SITE_REPO_URL.trim()) site.repoUrl = process.env.SITE_REPO_URL.trim();
  if (process.env.SITE_ISSUES_URL && process.env.SITE_ISSUES_URL.trim()) site.issuesUrl = process.env.SITE_ISSUES_URL.trim();
  site.siteUrl = ensureTrailingSlash(site.siteUrl);
  site.name = site.name || '机讯';
  site.subtitle = site.subtitle || '国产手机厂商动态';
  site.locale = site.locale || 'zh-CN';
  site.timezone = site.timezone || 'Asia/Shanghai';
  site.homeWindowDays = Number(site.homeWindowDays) || 30;
  site.pageSize = Number(site.pageSize) || 40;
  site.recentWindowDays = Number(site.recentWindowDays) || 7;
  site.hot = {
    windowHours: 48, halfLifeHours: 24, trendHours: 6, sparklineHours: 24, sparklineStepHours: 2,
    limit: 10, minSources: 1, ...(site.hot || {})
  };
  for (const key of Object.keys(site.hot)) {
    const n = Number(site.hot[key]);
    if (Number.isFinite(n) && n > 0) site.hot[key] = n;
  }
  site.rssLimit = Number(site.rssLimit) || 50;
  site.staleHours = Number(site.staleHours) || 6;
  site.rejectedRetentionDays = Number(site.rejectedRetentionDays) || 90;
  site.lookbackDays = Number(site.lookbackDays) || 7;
  site.futureToleranceHours = Number(site.futureToleranceHours) || 24;
  site.clusterWindowHours = Number(site.clusterWindowHours) || 72;
  site.maxReportsPerCluster = Number(site.maxReportsPerCluster) || 10;
  site.failureRatioThreshold = typeof site.failureRatioThreshold === 'number' ? site.failureRatioThreshold : 0.5;
  site.fetch = { concurrency: 5, timeoutMs: 12000, retries: 1, ...(site.fetch || {}) };
  site.llm = { enabled: true, model: 'qwen-plus', endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', batchSize: 10, concurrency: 3, maxPerRun: 300, promptVersion: 'phone-news-classify-v1', ...(site.llm || {}) };

  const brands = readJsonFile(path.join(configDir, 'brands.json'));
  const categories = readJsonFile(path.join(configDir, 'categories.json'));
  const compiledBrands = compileBrands(brands);
  const compiledCategories = compileCategories(categories);

  let sources;
  if (options.sourcesOverride) {
    sources = Array.isArray(options.sourcesOverride) ? options.sourcesOverride : options.sourcesOverride.sources;
  } else {
    const doc = readJsonFile(path.join(configDir, 'sources.json'));
    sources = Array.isArray(doc) ? doc : doc.sources;
  }
  if (!Array.isArray(sources)) throw new Error('sources.json 缺少 sources 数组');
  const ids = new Set();
  for (const s of sources) {
    if (!s.id || !s.url || !s.name) throw new Error('来源配置缺少 id/name/url: ' + JSON.stringify(s));
    if (ids.has(s.id)) throw new Error('来源 id 重复: ' + s.id);
    ids.add(s.id);
    if (!['rss', 'html', 'html-config'].includes(s.adapter)) throw new Error('来源适配器非法: ' + s.id + ' -> ' + s.adapter);
    if (!['official', 'media', 'regulator'].includes(s.sourceType)) throw new Error('来源类型非法: ' + s.id + ' -> ' + s.sourceType);
    if (s.brand && !compiledBrands.some((b) => b.id === s.brand)) throw new Error('来源品牌非法: ' + s.id + ' -> ' + s.brand);
    if (s.publisher != null && (typeof s.publisher !== 'string' || !s.publisher.trim())) throw new Error('来源 publisher 非法: ' + s.id);
    s.publisher = String(s.publisher || s.id).trim();
  }

  return {
    site,
    brands,
    compiledBrands,
    categories,
    compiledCategories,
    categoryById: categoryMap(compiledCategories),
    brandById: new Map(compiledBrands.map((b) => [b.id, b])),
    sources,
    sourceById: new Map(sources.map((s) => [s.id, s]))
  };
}
