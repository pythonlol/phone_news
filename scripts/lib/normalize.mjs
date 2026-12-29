import * as cheerio from 'cheerio';
import * as OpenCC from 'opencc-js';
import { truncateText } from './utils.mjs';

const twToCn = OpenCC.Converter({ from: 'tw', to: 'cn' });

/** Convert Traditional Chinese (Taiwan usage) to Simplified Chinese before classification/display. */
export function toSimplifiedChinese(value) {
  return twToCn(String(value ?? ''));
}

export function collapseWhitespace(value) {
  return String(value ?? '')
    .replace(/[\s\u00a0\u1680\u2000-\u200d\u202f\u205f\u3000\ufeff]+/g, ' ')
    .trim();
}

export function stripHtml(value) {
  const raw = String(value ?? '');
  if (!raw) return '';
  if (!/[<&]/.test(raw)) return collapseWhitespace(raw);
  try {
    const $ = cheerio.load('<body>' + raw + '</body>');
    $('script, style, noscript').remove();
    return collapseWhitespace($('body').text());
  } catch {
    return collapseWhitespace(raw.replace(/<[^>]*>/g, ' '));
  }
}

export function sanitizeTitle(value) {
  return truncateText(stripHtml(value).replace(/\s+/g, ' '), 200);
}

export function sanitizeSummary(value, max = 140) {
  const text = stripHtml(value);
  if (!text) return '';
  return truncateText(text, max);
}

const TRACKING_PARAMS = /^(?:utm_.*|from|spm|share.*|fbclid|gclid|yclid|mc_cid|mc_eid|ref|source|src|ivk_sa|eqid|wd|cfrom)$/i;

/** Canonicalize to an absolute http(s) URL and drop common tracking/redirect noise. Returns null when invalid. */
export function canonicalizeUrl(input, base) {
  let raw = String(input ?? '').trim();
  if (!raw) return null;
  if (/^(javascript|data|mailto|tel|vbscript):/i.test(raw)) return null;
  raw = raw.replace(/&amp;/g, '&');
  let u;
  try {
    u = new URL(raw, base || undefined);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;

  let unwrapped = null;
  if (u.hostname === 'link.zhihu.com') unwrapped = u.searchParams.get('target');
  else if ((u.hostname === 'www.google.com' || u.hostname === 'google.com') && u.pathname === '/url') unwrapped = u.searchParams.get('q');
  else if (u.hostname === 'link.juejin.cn') unwrapped = u.searchParams.get('target');
  if (unwrapped) {
    const inner = canonicalizeUrl(unwrapped);
    if (inner) return inner;
  }

  u.hash = '';
  for (const key of [...u.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
  }
  u.searchParams.sort();
  u.hostname = u.hostname.toLowerCase();
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = '';
  return u.toString();
}

export function normalizeTitleKey(title) {
  return String(title ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

export function parseDateToIso(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === 'number') {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const s = collapseWhitespace(value);
  if (!s) return null;

  const cn = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (cn) {
    const y = cn[1]; const mo = cn[2].padStart(2, '0'); const d = cn[3].padStart(2, '0');
    const hh = (cn[4] || '0').padStart(2, '0'); const mi = (cn[5] || '0').padStart(2, '0'); const ss = (cn[6] || '0').padStart(2, '0');
    const dt = new Date(y + '-' + mo + '-' + d + 'T' + hh + ':' + mi + ':' + ss + '+08:00');
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }

  const num = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (num) {
    const y = num[1]; const mo = num[2].padStart(2, '0'); const d = num[3].padStart(2, '0');
    const hh = (num[4] || '0').padStart(2, '0'); const mi = (num[5] || '0').padStart(2, '0'); const ss = (num[6] || '0').padStart(2, '0');
    const dt = new Date(y + '-' + mo + '-' + d + 'T' + hh + ':' + mi + ':' + ss + '+08:00');
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }

  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
}

/** Extract a date from mixed text such as "产品发布·2026年12月14日" or "2026年12月16日新闻". */
export function parseDateFromText(text) {
  if (!text) return null;
  const s = collapseWhitespace(text);
  const cn = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(s);
  if (cn) return parseDateToIso(cn[0]);
  const num = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (num) return parseDateToIso(num[0]);
  return parseDateToIso(s);
}
