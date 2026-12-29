import * as cheerio from 'cheerio';
import { collapseWhitespace, parseDateFromText, parseDateToIso, stripHtml } from './normalize.mjs';
import { parseFeed } from './feed.mjs';

function extractText($, node, selector) {
  if (!selector) return '';
  return collapseWhitespace(stripHtml($(node).find(selector).first().text()));
}

function parseHtmlConfig($, source) {
  const p = source.parse || {};
  const selector = p.configSelector || '[data-config]';
  const attr = p.configAttr || 'data-config';
  let found = null;
  $(selector).each((_, el) => {
    if (found) return;
    const raw = $(el).attr(attr) || '';
    if (raw && (!p.configPath || raw.includes(p.configPath))) found = raw;
  });
  if (!found) throw new Error('未找到内嵌配置 JSON: ' + source.id);
  let cfg;
  try {
    cfg = JSON.parse(found);
  } catch (err) {
    throw new Error('内嵌配置 JSON 解析失败: ' + err.message);
  }
  let list = cfg;
  for (const key of String(p.configPath || '').split('.').filter(Boolean)) list = list?.[key];
  if (!Array.isArray(list)) throw new Error('内嵌配置中未找到列表: ' + (p.configPath || ''));
  const fields = p.fields || {};
  const linkBase = p.linkBase || source.url;
  const items = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const title = collapseWhitespace(stripHtml(entry[fields.title || 'title'] ?? ''));
    const rawLink = String(entry[fields.link || 'link'] ?? '').trim();
    if (!title || !rawLink) continue;
    let link = rawLink;
    try { link = new URL(rawLink, linkBase).toString(); } catch { continue; }
    const rawDate = fields.date ? entry[fields.date] : (entry.date || entry.publishedAt);
    items.push({
      title,
      link,
      summary: collapseWhitespace(stripHtml(entry[fields.summary || 'summary'] ?? '')),
      date: parseDateToIso(rawDate) || null,
      dateAssumed: !parseDateToIso(rawDate)
    });
  }
  if (!items.length) throw new Error('HTML 内嵌数据解析结果为空: ' + source.id);
  return items;
}

/** Parse an official news list page using selectors in source.parse. Throws when no items are found. */
export function parseHtmlSource(html, source) {
  const $ = cheerio.load(String(html || ''));
  const p = source.parse || {};
  if (source.adapter === 'html-config' || p.mode === 'config-json') return parseHtmlConfig($, source);

  const itemSelector = p.itemSelector || 'a';
  const nodes = $(itemSelector);
  if (!nodes.length) throw new Error('HTML 列表选择器未命中任何节点: ' + source.id);

  const include = p.linkMustInclude ? (Array.isArray(p.linkMustInclude) ? p.linkMustInclude : [p.linkMustInclude]) : [];
  const exclude = (p.linkExclude || []).filter(Boolean);
  const linkBase = p.linkBase || source.url;
  const out = [];
  const seen = new Set();

  nodes.each((_, node) => {
    const el = $(node);
    const linkEl = p.linkSelector ? el.find(p.linkSelector).first() : el;
    const rawHref = String(linkEl.attr(p.linkAttr || 'href') || '').trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/i.test(rawHref)) return;
    if (include.length && !include.some((s) => rawHref.includes(s))) return;
    if (exclude.length && exclude.some((s) => rawHref === s || (s.endsWith('*') && rawHref.startsWith(s.slice(0, -1))))) return;
    let link;
    try { link = new URL(rawHref, linkBase).toString(); } catch { return; }
    if (!/^https?:/i.test(link)) return;

    let title = '';
    if (p.titleAttr) title = el.find(p.titleSelector || 'a').first().attr(p.titleAttr) || '';
    else if (p.titleSelector) title = el.find(p.titleSelector).first().text() || '';
    else title = linkEl.text() || '';
    title = collapseWhitespace(stripHtml(title));
    if (!title) return;

    let dateText = '';
    let dateRaw = '';
    if (p.dateSelector) {
      const dateEl = $(node).find(p.dateSelector).first();
      dateText = collapseWhitespace(stripHtml(dateEl.text()));
      if (p.dateAttr) dateRaw = String(dateEl.attr(p.dateAttr) || '').trim();
    }
    let date = null;
    if (dateRaw) {
      if (/^\d{10,13}$/.test(dateRaw)) date = parseDateToIso(Number(dateRaw));
      else date = parseDateFromText(dateRaw);
    }
    if (!date && dateText) date = parseDateFromText(dateText);
    const summary = extractText($, node, p.summarySelector);
    const canonicalKey = link;
    if (seen.has(canonicalKey)) return;
    seen.add(canonicalKey);
    out.push({ title, link, summary, date, dateAssumed: !date });
  });

  if (!out.length) throw new Error('HTML 列表解析结果为空: ' + source.id);
  return out;
}

export function parseSourceText(text, source) {
  if (source.adapter === 'rss') return parseFeed(text).items;
  if (source.adapter === 'html' || source.adapter === 'html-config') return parseHtmlSource(text, source);
  throw new Error('未知的来源适配器: ' + source.adapter);
}
