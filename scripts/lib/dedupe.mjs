import { sha1Hex, HOUR_MS } from './utils.mjs';
import { normalizeTitleKey } from './normalize.mjs';

const TITLE_ALIASES = [
  [/redmi/gi, '红米'],
  [/hyperos/gi, '澎湃os'],
  [/oneplus/gi, '一加'],
  [/iqoo/gi, 'iqoo']
];
const TITLE_STOP_CHARS = /[的了在是和与对为就都而也或被把让使称]/g;
const TITLE_BOILERPLATE = /[将于年月日号正式发布推出亮相登场官宣定档系列新品新机配色开售首销]/g;
const EN_STOPWORDS = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'was', 'will', 'its', 'it', 'this', 'that', 'from', 'at', 'by', 'as', 'be', 'your', 'you', 'new']);

export function titleTokens(title) {
  let s = String(title || '').toLowerCase();
  for (const [re, to] of TITLE_ALIASES) s = s.replace(re, to);
  s = s.replace(/[《》「」『』【】\[\]()（）{}<>：:，,。.！!？?；;、·—~\-_|\\/"'“”‘’…\s]/g, '');
  s = s.replace(TITLE_STOP_CHARS, '').replace(TITLE_BOILERPLATE, '');
  const tokens = new Set();
  for (const w of s.match(/[a-z0-9]+/g) || []) if (!EN_STOPWORDS.has(w)) tokens.add(w);
  for (const ch of s.replace(/[a-z0-9]/g, '')) tokens.add(ch);
  return tokens;
}

export function titleSimilarity(a, b) {
  const A = titleTokens(a);
  const B = titleTokens(b);
  if (A.size < 5 || B.size < 5) return { inter: 0, ratio: 0, A, B };
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return { inter, ratio: inter / Math.min(A.size, B.size), A, B };
}

function timeOf(item) {
  const raw = item?.publishedAt || item?.date || item?.report?.publishedAt;
  const ms = Date.parse(raw || '');
  return Number.isFinite(ms) ? ms : NaN;
}

export function isSameStory(a, b, { windowHours = 72 } = {}) {
  if (!a || !b) return false;
  if (a.primaryBrand !== b.primaryBrand) return false;
  if (a.category !== b.category) return false;
  if (a.product && b.product && String(a.product).trim().toLowerCase() !== String(b.product).trim().toLowerCase()) return false;
  const ta = timeOf(a);
  const tb = timeOf(b);
  if (Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(ta - tb) > windowHours * HOUR_MS) return false;
  const { inter, ratio, A, B } = titleSimilarity(a.title, b.title);
  if (A.size < 5 || B.size < 5) return false;
  return inter >= 3 && ratio >= 0.45;
}

export function sourceRank(report) {
  if (report.sourceType === 'regulator') return 400;
  if (report.sourceType === 'official') return 300;
  const tier = Number(report.tier) || 2;
  return 100 + (tier === 1 ? 20 : tier === 2 ? 10 : 0);
}

export function compareReports(a, b) {
  const diff = sourceRank(b) - sourceRank(a);
  if (diff !== 0) return diff;
  const ta = Date.parse(a.publishedAt || 0) || 0;
  const tb = Date.parse(b.publishedAt || 0) || 0;
  if (ta !== tb) return ta - tb;
  return String(a.sourceId).localeCompare(String(b.sourceId));
}

export function electLeader(reports) {
  return [...reports].sort(compareReports)[0] || null;
}

export function createCluster(candidate, { nowIso, id } = {}) {
  const report = { ...candidate.report };
  return {
    id: id || sha1Hex(report.canonicalUrl).slice(0, 12),
    primaryBrand: candidate.primaryBrand,
    subBrand: candidate.subBrand || '',
    relatedBrands: [...new Set((candidate.relatedBrands || []).filter((b) => b !== candidate.primaryBrand))],
    title: candidate.title,
    summary: candidate.summary || '',
    product: candidate.product || '',
    category: candidate.category,
    scope: candidate.scope,
    trust: candidate.trust,
    importance: candidate.importance || 2,
    reports: [report],
    leaderUrl: report.canonicalUrl,
    publishedAt: report.publishedAt,
    firstSeenAt: candidate.firstSeenAt || nowIso || new Date().toISOString(),
    classification: { ...(candidate.classification || { by: 'rule', version: 1 }) },
    origin: 'auto'
  };
}

function applyLeaderFields(cluster, candidate) {
  cluster.title = candidate.title;
  cluster.summary = candidate.summary || '';
  cluster.trust = candidate.trust;
  cluster.importance = candidate.importance || cluster.importance || 2;
  cluster.category = candidate.category;
  cluster.scope = candidate.scope;
  cluster.product = candidate.product || cluster.product || '';
  cluster.subBrand = candidate.subBrand || cluster.subBrand || '';
  cluster.classification = { ...(candidate.classification || { by: 'rule', version: 1 }) };
  cluster.leaderUrl = candidate.report.canonicalUrl;
  cluster.publishedAt = candidate.report.publishedAt;
  const mergedRelated = new Set([...(cluster.relatedBrands || []), ...(candidate.relatedBrands || [])]);
  mergedRelated.delete(cluster.primaryBrand);
  cluster.relatedBrands = [...mergedRelated];
}

/** Merge a candidate report into an existing cluster. Returns { changed, reason?, leaderChanged? }. */
export function mergeCandidateIntoCluster(cluster, candidate, { maxReports = 10 } = {}) {
  const report = candidate.report;
  if (!Array.isArray(cluster.reports)) cluster.reports = [];
  if (cluster.reports.some((r) => r.canonicalUrl === report.canonicalUrl)) return { changed: false, reason: 'duplicate_url' };
  if (cluster.reports.some((r) => r.sourceId === report.sourceId)) return { changed: false, reason: 'duplicate_source' };

  const oldLeaderUrl = cluster.leaderUrl || cluster.reports[0]?.canonicalUrl;
  const all = [...cluster.reports, { ...report }].sort(compareReports);
  const trimmed = all.slice(0, Math.max(1, maxReports));
  const leader = trimmed[0];
  const leaderChanged = leader.sourceId === report.sourceId && leader.canonicalUrl === report.canonicalUrl;
  cluster.reports = trimmed;
  cluster.leaderUrl = leader.canonicalUrl;

  if (leaderChanged) {
    applyLeaderFields(cluster, candidate);
  } else {
    if (oldLeaderUrl && leader.canonicalUrl !== oldLeaderUrl) cluster.leaderUrl = leader.canonicalUrl;
    cluster.importance = Math.max(cluster.importance || 1, candidate.importance || 1);
    if (!cluster.subBrand && candidate.subBrand) cluster.subBrand = candidate.subBrand;
    const mergedRelated = new Set([...(cluster.relatedBrands || []), ...(candidate.relatedBrands || [])]);
    mergedRelated.delete(cluster.primaryBrand);
    cluster.relatedBrands = [...mergedRelated];
  }
  return { changed: true, leaderChanged };
}

/** Find a cluster that should absorb this candidate: URL match, exact title, then fuzzy story match. */
export function findMatchingCluster(clusters, candidate, { windowHours = 72 } = {}) {
  const url = candidate.report?.canonicalUrl;
  let exact = null;
  let fuzzy = null;
  let fuzzyScore = -1;
  const candidateTime = timeOf(candidate);
  for (const cluster of clusters) {
    if (url && Array.isArray(cluster.reports) && cluster.reports.some((r) => r.canonicalUrl === url)) return cluster;
    if (cluster.primaryBrand !== candidate.primaryBrand) continue;
    const ct = timeOf(cluster);
    if (Number.isFinite(candidateTime) && Number.isFinite(ct) && Math.abs(candidateTime - ct) > windowHours * HOUR_MS) continue;
    if (!exact && normalizeTitleKey(cluster.title) === normalizeTitleKey(candidate.title)) {
      exact = cluster;
      continue;
    }
    if (isSameStory(cluster, candidate, { windowHours })) {
      const { inter, ratio } = titleSimilarity(cluster.title, candidate.title);
      const score = ratio + inter * 0.01;
      if (score > fuzzyScore) { fuzzy = cluster; fuzzyScore = score; }
    }
  }
  return exact || fuzzy;
}
