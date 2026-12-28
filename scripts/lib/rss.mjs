import { escapeXml } from './utils.mjs';

/** Build an RSS 2.0 feed from visible items (already curations applied). */
export function buildRss(items, { site, brands = [], categories = [] }) {
  const siteUrl = String(site.siteUrl || '').endsWith('/') ? String(site.siteUrl) : String(site.siteUrl) + '/';
  const brandName = new Map(brands.map((b) => [b.id, b.name]));
  const catName = new Map(categories.map((c) => [c.id, c.label]));
  const limit = Number(site.rssLimit) || 50;
  const sorted = [...items]
    .filter((i) => Number.isFinite(Date.parse(i.publishedAt || '')))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, limit);
  const lastBuild = sorted[0] ? new Date(sorted[0].publishedAt).toUTCString() : new Date().toUTCString();

  const entries = sorted.map((item) => {
    const descParts = [];
    if (item.summary) descParts.push(item.summary);
    const meta = ['来源：' + (item.sourceName || '未知来源')];
    if (item.primaryBrand) meta.push('厂商：' + (brandName.get(item.primaryBrand) || item.primaryBrand));
    if (item.category) meta.push('分类：' + (catName.get(item.category) || item.category));
    if (item.trust === 'rumor') meta.push('提示：爆料/传闻，以官方发布为准');
    descParts.push(meta.join('｜'));
    const link = item.url || '';
    return [
      '    <item>',
      '      <title>' + escapeXml(item.title || '') + '</title>',
      '      <link>' + escapeXml(link) + '</link>',
      '      <guid isPermaLink="false">' + escapeXml(item.id || link) + '</guid>',
      '      <pubDate>' + escapeXml(new Date(item.publishedAt).toUTCString()) + '</pubDate>',
      '      <description>' + escapeXml(descParts.join('\n')) + '</description>',
      '      <category>' + escapeXml(catName.get(item.category) || item.category || '') + '</category>',
      '    </item>'
    ].join('\n');
  }).join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>' + escapeXml((site.name || '机讯') + ' · ' + (site.subtitle || '国产手机厂商动态')) + '</title>',
    '    <link>' + escapeXml(siteUrl) + '</link>',
    '    <atom:link href="' + escapeXml(siteUrl + 'feed.xml') + '" rel="self" type="application/rss+xml"/>',
    '    <description>' + escapeXml(site.description || '') + '</description>',
    '    <language>' + escapeXml(site.locale || 'zh-CN') + '</language>',
    '    <lastBuildDate>' + escapeXml(lastBuild) + '</lastBuildDate>',
    '    <generator>phone_news</generator>',
    entries,
    '  </channel>',
    '</rss>',
    ''
  ].join('\n');
}
