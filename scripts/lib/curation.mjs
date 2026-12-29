import fs from 'node:fs';
import { canonicalizeUrl, collapseWhitespace, parseDateToIso, stripHtml } from './normalize.mjs';
import { truncateText } from './utils.mjs';

export class CurationError extends Error {
  constructor(issues) {
    super('人工精选配置校验失败:\n' + issues.map((i) => ' - ' + i).join('\n'));
    this.name = 'CurationError';
    this.issues = issues;
  }
}

const SCOPES = ['product', 'industry'];
const TRUST_VALUES = ['official', 'regulator', 'media', 'rumor'];
const SOURCE_TYPES = ['official', 'regulator', 'media'];
const OVERRIDE_FIELDS = ['title', 'summary', 'primaryBrand', 'subBrand', 'category', 'scope', 'trust', 'product', 'importance'];

export function emptyCuration() {
  return { version: 1, pins: [], hidden: [], overrides: [], manual: [] };
}

export function validateCuration(raw, { brands, categories }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CurationError(['根节点必须是 JSON 对象']);
  const issues = [];
  const out = emptyCuration();
  const brandIds = new Set(brands.map((b) => b.id));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  if (raw.version !== 1) issues.push('version 必须为 1');

  const asArray = (value, field) => {
    if (value == null) return [];
    if (!Array.isArray(value)) { issues.push(field + ' 必须是数组'); return []; }
    return value;
  };
  const urlOf = (value, path) => {
    if (typeof value !== 'string' || !value.trim()) { issues.push(path + ': 缺少 URL'); return null; }
    const c = canonicalizeUrl(value);
    if (!c) { issues.push(path + ': 无效或非 http(s) URL（' + value + '）'); return null; }
    return c;
  };

  asArray(raw.pins, 'pins').forEach((p, i) => {
    const path = 'pins[' + i + ']';
    if (!p || typeof p !== 'object' || Array.isArray(p)) { issues.push(path + ': 必须是对象'); return; }
    const url = urlOf(p.url, path + '.url');
    if (!url) return;
    const item = { url };
    if (p.note != null) {
      if (typeof p.note !== 'string') issues.push(path + '.note 必须是字符串');
      else item.note = truncateText(collapseWhitespace(stripHtml(p.note)), 120);
    }
    if (p.until != null) {
      const iso = parseDateToIso(p.until);
      if (!iso) issues.push(path + '.until 不是合法日期');
      else item.until = iso;
    }
    out.pins.push(item);
  });

  asArray(raw.hidden, 'hidden').forEach((h, i) => {
    const path = 'hidden[' + i + ']';
    if (!h || typeof h !== 'object' || Array.isArray(h)) { issues.push(path + ': 必须是对象'); return; }
    const url = urlOf(h.url, path + '.url');
    if (!url) return;
    const item = { url };
    if (h.reason != null) {
      if (typeof h.reason !== 'string') issues.push(path + '.reason 必须是字符串');
      else item.reason = truncateText(collapseWhitespace(h.reason), 120);
    }
    out.hidden.push(item);
  });

  asArray(raw.overrides, 'overrides').forEach((o, i) => {
    const path = 'overrides[' + i + ']';
    if (!o || typeof o !== 'object' || Array.isArray(o)) { issues.push(path + ': 必须是对象'); return; }
    const url = urlOf(o.url, path + '.url');
    if (!url) return;
    const item = { url };
    let categoryChanged = false;
    if (o.title !== undefined) {
      const title = typeof o.title === 'string' ? truncateText(collapseWhitespace(stripHtml(o.title)), 200) : '';
      if (!title) issues.push(path + '.title 必须是非空字符串'); else item.title = title;
    }
    if (o.summary !== undefined) {
      if (typeof o.summary !== 'string') issues.push(path + '.summary 必须是字符串');
      else item.summary = truncateText(collapseWhitespace(stripHtml(o.summary)), 280);
    }
    if (o.primaryBrand !== undefined) {
      if (!brandIds.has(o.primaryBrand)) issues.push(path + '.primaryBrand 不在品牌配置中: ' + o.primaryBrand);
      else item.primaryBrand = o.primaryBrand;
    }
    if (o.subBrand !== undefined) {
      if (typeof o.subBrand !== 'string') issues.push(path + '.subBrand 必须是字符串');
      else item.subBrand = truncateText(collapseWhitespace(stripHtml(o.subBrand)), 30);
    }
    if (o.product !== undefined) {
      if (typeof o.product !== 'string') issues.push(path + '.product 必须是字符串');
      else item.product = truncateText(collapseWhitespace(stripHtml(o.product)), 60);
    }
    if (o.category !== undefined) {
      if (!categoryMap.has(o.category)) issues.push(path + '.category 不在分类配置中: ' + o.category);
      else { item.category = o.category; categoryChanged = true; }
    }
    if (o.scope !== undefined) {
      if (!SCOPES.includes(o.scope)) issues.push(path + '.scope 必须是 product 或 industry');
      else item.scope = o.scope;
    }
    if (categoryChanged) {
      const expectedScope = categoryMap.get(item.category).scope;
      if (item.scope === undefined) item.scope = expectedScope;
      else if (item.scope !== expectedScope) issues.push(path + ': category ' + item.category + ' 的 scope 必须是 ' + expectedScope);
    }
    if (o.trust !== undefined) {
      if (!TRUST_VALUES.includes(o.trust)) issues.push(path + '.trust 非法: ' + o.trust);
      else item.trust = o.trust;
    }
    if (o.importance !== undefined) {
      const n = Number(o.importance);
      if (!Number.isInteger(n) || n < 1 || n > 5) issues.push(path + '.importance 必须是 1-5 的整数');
      else item.importance = n;
    }
    out.overrides.push(item);
  });

  const manualIds = new Set();
  asArray(raw.manual, 'manual').forEach((m, i) => {
    const path = 'manual[' + i + ']';
    if (!m || typeof m !== 'object' || Array.isArray(m)) { issues.push(path + ': 必须是对象'); return; }
    const before = issues.length;
    if (typeof m.id !== 'string' || !/^manual-[A-Za-z0-9_-]+$/.test(m.id)) issues.push(path + '.id 必须形如 manual-xxxx（字母/数字/_/-）');
    else if (manualIds.has(m.id)) issues.push(path + '.id 重复: ' + m.id);
    else manualIds.add(m.id);
    const url = urlOf(m.url, path + '.url');
    const title = typeof m.title === 'string' ? truncateText(collapseWhitespace(stripHtml(m.title)), 200) : '';
    if (!title) issues.push(path + '.title 必须是非空字符串');
    if (typeof m.sourceName !== 'string' || !m.sourceName.trim()) issues.push(path + '.sourceName 必须是非空字符串');
    if (!SOURCE_TYPES.includes(m.sourceType)) issues.push(path + '.sourceType 必须是 official/media/regulator');
    const publishedAt = parseDateToIso(m.publishedAt);
    if (!publishedAt) issues.push(path + '.publishedAt 不是合法日期');
    if (!brandIds.has(m.primaryBrand)) issues.push(path + '.primaryBrand 不在品牌配置中: ' + m.primaryBrand);
    const cat = categoryMap.get(m.category);
    if (!cat) issues.push(path + '.category 不在分类配置中: ' + m.category);
    let scope = m.scope;
    if (scope === undefined && cat) scope = cat.scope;
    if (!SCOPES.includes(scope)) issues.push(path + '.scope 必须是 product 或 industry');
    else if (cat && scope !== cat.scope) issues.push(path + ': category ' + cat.id + ' 的 scope 必须是 ' + cat.scope);

    let trust = m.trust;
    if (trust === undefined) {
      trust = m.sourceType === 'official' ? 'official' : m.sourceType === 'regulator' ? 'regulator' : 'media';
    }
    if (!TRUST_VALUES.includes(trust)) issues.push(path + '.trust 非法: ' + trust);
    else if (m.sourceType === 'official' && trust !== 'official') issues.push(path + ': sourceType=official 时 trust 必须为 official');
    else if (m.sourceType === 'regulator' && trust !== 'regulator') issues.push(path + ': sourceType=regulator 时 trust 必须为 regulator');
    else if (m.sourceType === 'media' && !['media', 'rumor'].includes(trust)) issues.push(path + ': sourceType=media 时 trust 只能是 media 或 rumor');

    let importance = 3;
    if (m.importance !== undefined) {
      const n = Number(m.importance);
      if (!Number.isInteger(n) || n < 1 || n > 5) issues.push(path + '.importance 必须是 1-5 的整数');
      else importance = n;
    }
    const relatedBrands = [];
    if (m.relatedBrands !== undefined) {
      if (!Array.isArray(m.relatedBrands)) issues.push(path + '.relatedBrands 必须是数组');
      else for (const b of m.relatedBrands) { if (!brandIds.has(b)) issues.push(path + '.relatedBrands 含未知品牌: ' + b); else if (b !== m.primaryBrand) relatedBrands.push(b); }
    }
    const summary = typeof m.summary === 'string' ? truncateText(collapseWhitespace(stripHtml(m.summary)), 280) : '';
    if (issues.length === before) {
      out.manual.push({
        id: m.id, url, title, summary,
        sourceName: truncateText(collapseWhitespace(stripHtml(m.sourceName)), 40),
        sourceType: m.sourceType, publishedAt,
        primaryBrand: m.primaryBrand,
        subBrand: typeof m.subBrand === 'string' ? truncateText(collapseWhitespace(stripHtml(m.subBrand)), 30) : '',
        category: m.category, scope, trust, importance,
        product: typeof m.product === 'string' ? truncateText(collapseWhitespace(stripHtml(m.product)), 60) : '',
        relatedBrands
      });
    }
  });

  if (issues.length) throw new CurationError(issues);
  return out;
}

export function loadCuration(filePath, ctx, { allowMissing = true } = {}) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT' && allowMissing) return emptyCuration();
    if (err instanceof SyntaxError) throw new CurationError(['JSON 语法错误: ' + err.message]);
    throw new CurationError(['无法读取 ' + filePath + ': ' + err.message]);
  }
  return validateCuration(raw, ctx);
}

function manualToBaseItem(m, nowIso) {
  const report = {
    sourceId: 'manual:' + m.id,
    sourceName: m.sourceName,
    publisher: 'manual:' + m.id,
    sourceType: m.sourceType,
    tier: 0,
    url: m.url,
    canonicalUrl: m.url,
    title: m.title,
    publishedAt: m.publishedAt
  };
  return {
    id: m.id,
    primaryBrand: m.primaryBrand,
    subBrand: m.subBrand || '',
    relatedBrands: [...(m.relatedBrands || [])],
    title: m.title,
    summary: m.summary || '',
    product: m.product || '',
    category: m.category,
    scope: m.scope,
    trust: m.trust,
    importance: m.importance || 3,
    reports: [report],
    leaderUrl: m.url,
    publishedAt: m.publishedAt,
    firstSeenAt: nowIso,
    classification: { by: 'manual', version: 1 },
    origin: 'manual'
  };
}

function viewFromItem(item, { overrides, pin, manual }) {
  const view = {
    ...item,
    relatedBrands: [...(item.relatedBrands || [])],
    reports: (item.reports || []).map((r) => ({ ...r }))
  };
  if (manual) {
    view.title = manual.title;
    view.summary = manual.summary || '';
    view.primaryBrand = manual.primaryBrand;
    view.subBrand = manual.subBrand || '';
    view.product = manual.product || '';
    view.category = manual.category;
    view.scope = manual.scope;
    view.trust = manual.trust;
    view.importance = manual.importance || 3;
    view.origin = 'manual';
    const matchedReport = view.reports.find((r) => r.canonicalUrl === manual.url);
    if (matchedReport) {
      matchedReport.sourceName = manual.sourceName;
      matchedReport.sourceType = manual.sourceType;
      matchedReport.title = manual.title;
      matchedReport.publishedAt = manual.publishedAt;
    }
    view.leaderUrl = manual.url;
    view.publishedAt = manual.publishedAt;
    const merged = new Set([...(manual.relatedBrands || []), ...(item.relatedBrands || [])]);
    merged.delete(view.primaryBrand);
    view.relatedBrands = [...merged];
  }
  if (overrides) {
    for (const field of OVERRIDE_FIELDS) {
      if (overrides[field] !== undefined) view[field] = overrides[field];
    }
  }
  view.isManual = view.origin === 'manual' || !!manual;
  if (pin) {
    view.pinned = true;
    view.pinNote = pin.note || '';
    view.pinOrder = pin._order;
    view.pinUntil = pin.until || null;
  } else {
    view.pinned = false;
    view.pinNote = '';
    view.pinOrder = null;
    view.pinUntil = null;
  }

  const leader = view.reports.find((r) => r.canonicalUrl === view.leaderUrl) || view.reports[0] || null;
  view.url = leader?.canonicalUrl || view.leaderUrl || '';
  const seen = new Set();
  const keyOf = (r) => r.publisher || r.sourceId;
  if (leader) { const lk = keyOf(leader); if (lk) seen.add(lk); seen.add(leader.sourceName); }
  const others = [];
  for (const r of view.reports) {
    if (leader && r.canonicalUrl === leader.canonicalUrl) continue;
    const key = keyOf(r);
    if ((key && seen.has(key)) || (r.sourceName && seen.has(r.sourceName))) continue;
    if (key) seen.add(key);
    if (r.sourceName) seen.add(r.sourceName);
    others.push({ sourceName: r.sourceName, url: r.canonicalUrl || r.url, sourceId: r.sourceId });
  }
  view.alsoReportedBy = others;
  return view;
}

/** Apply pinned/hidden/override/manual layers without mutating stored items. */
export function applyCuration(items, curation, { now = new Date() } = {}) {
  const nowMs = new Date(now).getTime();
  const nowIso = new Date(now).toISOString();
  const hiddenSet = new Set((curation.hidden || []).map((h) => h.url));
  const activePins = (curation.pins || []).map((p, i) => ({ ...p, _order: i })).filter((p) => !p.until || Date.parse(p.until) >= nowMs);
  const pinByUrl = new Map();
  for (const p of activePins) if (!pinByUrl.has(p.url)) pinByUrl.set(p.url, p);
  const overrides = curation.overrides || [];
  const manualEntries = curation.manual || [];
  const consumedManual = new Set();

  const matchingPin = (urls) => {
    let best = null;
    for (const u of urls) {
      const p = pinByUrl.get(u);
      if (p && (!best || p._order < best._order)) best = p;
    }
    return best;
  };
  const matchingOverride = (urls) => {
    let merged = null;
    for (const o of overrides) {
      if (urls.has(o.url)) {
        const copy = { ...o };
        delete copy.url;
        merged = { ...(merged || {}), ...copy };
      }
    }
    return merged;
  };

  const out = [];
  for (const item of items) {
    const urls = new Set((item.reports || []).map((r) => r.canonicalUrl).filter(Boolean));
    if (urls.size === 0) continue;
    let hidden = false;
    for (const u of urls) if (hiddenSet.has(u)) { hidden = true; break; }
    if (hidden) continue;
    let manual = null;
    for (const m of manualEntries) {
      if (urls.has(m.url)) { manual = m; consumedManual.add(m.id); }
    }
    const pin = matchingPin(urls);
    const overridesForItem = matchingOverride(urls);
    out.push(viewFromItem(item, { overrides: overridesForItem, pin, manual }));
  }

  for (const m of manualEntries) {
    if (consumedManual.has(m.id)) continue;
    const urls = new Set([m.url]);
    if (hiddenSet.has(m.url)) continue;
    const pin = matchingPin(urls);
    const overridesForItem = matchingOverride(urls);
    const base = manualToBaseItem(m, nowIso);
    out.push(viewFromItem(base, { overrides: overridesForItem, pin, manual: m }));
  }
  return out;
}
