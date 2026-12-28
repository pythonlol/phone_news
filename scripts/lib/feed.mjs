import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { toArray } from './utils.mjs';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: '#cdata',
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  htmlEntities: true
});

function textOf(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).filter(Boolean).join(' ');
  if (typeof node === 'object') {
    const parts = [];
    if (node['#text'] != null) parts.push(textOf(node['#text']));
    if (node['#cdata'] != null) parts.push(textOf(node['#cdata']));
    return parts.join(' ').trim();
  }
  return '';
}

function pickLink(node) {
  const raw = node.link ?? node['atom:link'];
  if (raw != null) {
    let fallback = '';
    for (const l of toArray(raw)) {
      if (typeof l === 'string' || typeof l === 'number') {
        const s = String(l).trim();
        if (s) fallback = fallback || s;
        continue;
      }
      if (l && typeof l === 'object') {
        const href = String(l['@_href'] || l['@_url'] || textOf(l) || '').trim();
        if (!href) continue;
        const rel = l['@_rel'];
        if (!rel || rel === 'alternate') return href;
        fallback = fallback || href;
      }
    }
    if (fallback) return fallback;
  }
  const guid = node.guid ?? node.id;
  if (guid) {
    if (typeof guid === 'object') {
      const isPerma = guid['@_isPermaLink'] === 'true' || guid['@_isPermaLink'] === true;
      const val = textOf(guid);
      if (isPerma || /^https?:\/\//i.test(val)) return val;
    } else if (/^https?:\/\//i.test(String(guid))) {
      return String(guid);
    }
  }
  return '';
}

function pickDate(node) {
  return node.pubDate ?? node.published ?? node.updated ?? node['dc:date'] ?? node.date ?? '';
}

function pickSummary(node) {
  return node.description ?? node['content:encoded'] ?? node.summary ?? node.content ?? node['media:description'] ?? '';
}

/** Parse RSS 2.0 / Atom / RDF feeds. Returns { items: [{ title, link, summary, date }], feedTitle }. */
export function parseFeed(xml) {
  let doc;
  const rawXml = String(xml || '');
  try {
    const valid = XMLValidator.validate(rawXml);
    if (valid !== true) {
      const detail = valid && valid.err ? (valid.err.msg + ' (line ' + valid.err.line + ')') : '格式错误';
      throw new Error(detail);
    }
    doc = parser.parse(rawXml);
  } catch (err) {
    throw new Error('订阅 XML 解析失败: ' + err.message);
  }

  let rawItems = [];
  let feedTitle = '';
  if (doc.rss && doc.rss.channel) {
    const channel = Array.isArray(doc.rss.channel) ? doc.rss.channel[0] : doc.rss.channel;
    feedTitle = textOf(channel.title);
    rawItems = toArray(channel.item);
  } else if (doc.feed) {
    feedTitle = textOf(doc.feed.title);
    rawItems = toArray(doc.feed.entry);
  } else if (doc['rdf:RDF']) {
    const rdf = doc['rdf:RDF'];
    feedTitle = textOf(Array.isArray(rdf.channel) ? rdf.channel[0]?.title : rdf.channel?.title);
    rawItems = toArray(rdf.item);
  } else {
    throw new Error('无法识别的订阅格式（缺少 rss/feed/RDF 根节点）');
  }

  const items = [];
  for (const node of rawItems) {
    if (!node || typeof node !== 'object') continue;
    const title = textOf(node.title);
    const link = pickLink(node);
    if (!title || !link) continue;
    items.push({
      title,
      link,
      summary: textOf(pickSummary(node)),
      date: textOf(pickDate(node)) || null
    });
  }
  return { items, feedTitle };
}
