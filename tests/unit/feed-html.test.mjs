import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFeed } from '../../scripts/lib/feed.mjs';
import { parseHtmlSource, parseSourceText } from '../../scripts/lib/html-source.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixture = (p) => fs.readFileSync(path.join(root, 'tests', 'fixtures', p), 'utf8');

test('parseFeed handles RSS 2.0, CDATA, guid permalink and relative links', () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>样例</title>
    <item><title><![CDATA[华为 Mate 90 正式发布]]></title><link>https://example.com/a?utm_source=x</link>
      <description><![CDATA[<p>摘要 &amp; 内容</p>]]></description><pubDate>Mon, 28 Dec 2026 06:10:00 GMT</pubDate></item>
    <item><title>第二条</title><guid isPermaLink="true">https://example.com/b</guid><pubDate>bad-date</pubDate></item>
    <item><title>无链接条目</title><description>skip</description></item>
  </channel></rss>`;
  const { items, feedTitle } = parseFeed(xml);
  assert.equal(feedTitle, '样例');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, '华为 Mate 90 正式发布');
  assert.equal(items[0].link, 'https://example.com/a?utm_source=x');
  assert.match(items[0].summary, /摘要 &amp; 内容/);
  assert.equal(items[1].link, 'https://example.com/b');
  assert.equal(items[1].date, 'bad-date'); // parser keeps raw date text; normalization decides validity
});

test('parseFeed handles Atom entries and alternate links', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Atom 样例</title>
    <entry><title>Atom 标题</title><link rel="self" href="https://example.com/self"/><link rel="alternate" href="https://example.com/post"/>
      <summary>Atom 摘要</summary><updated>2026-12-28T06:00:00Z</updated></entry></feed>`;
  const { items, feedTitle } = parseFeed(xml);
  assert.equal(feedTitle, 'Atom 样例');
  assert.equal(items.length, 1);
  assert.equal(items[0].link, 'https://example.com/post');
  assert.equal(items[0].date, '2026-12-28T06:00:00Z');
});

test('parseFeed throws for non-feed HTML or broken XML', () => {
  assert.throws(() => parseFeed('<!DOCTYPE html><html><body>challenge</body></html>'), /无法识别的订阅格式/);
  assert.throws(() => parseFeed('<rss><channel><item>broken'), /解析失败|无法识别/);
});

test('parseFeed parses the RSS fixtures and keeps all valid entries', () => {
  const { items } = parseFeed(fixture('rss/media.xml'));
  assert.equal(items.length, 17);
  assert.equal(items[0].title, 'REDMI K90 系列正式发布，起售价 2599 元');
});

test('Huawei HTML config adapter extracts newsList JSON', () => {
  const source = { id: 'huawei_news', adapter: 'html-config', url: 'https://consumer.huawei.com/cn/press/news/', parse: { configSelector: "input[data-config*='newsList']", configAttr: 'data-config', configPath: 'newsList', linkBase: 'https://consumer.huawei.com', fields: { title: 'title', summary: 'desc', link: 'link', date: 'date' } } };
  const items = parseHtmlSource(fixture('html/huawei-news.html'), source);
  assert.ok(items.length >= 10);
  assert.match(items[0].title, /AppGallery|XMAGE|华为/);
  assert.ok(items[0].link.startsWith('https://consumer.huawei.com/'));
  assert.ok(items[0].date);
});

test('Honor HTML adapter extracts titles, links and dates', () => {
  const source = { id: 'honor_news', adapter: 'html', url: 'https://www.honor.com/cn/news/', parse: { itemSelector: ".latest-news a[href^='/cn/news/']", titleSelector: '.slogan_title', dateSelector: '.bottom_date', linkMustInclude: '/cn/news/', linkExclude: ['/cn/news/', '/cn/news'], linkBase: 'https://www.honor.com' } };
  const items = parseHtmlSource(fixture('html/honor-news.html'), source);
  assert.equal(items.length, 4);
  assert.ok(items[0].title.length > 6);
  assert.ok(items[0].link.startsWith('https://www.honor.com/cn/news/'));
  assert.equal(items[0].date, '2026-12-15T16:00:00.000Z');
  assert.equal(items.every((it) => it.link !== 'https://www.honor.com/cn/news/'), true);
});

test('vivo HTML adapter extracts h4 title and date from em text', () => {
  const source = { id: 'vivo_news', adapter: 'html', url: 'https://www.vivo.com/brand/news/list', parse: { itemSelector: "a.delay-list[href^='/brand/news/detail']", titleSelector: 'h4', dateSelector: 'em', linkBase: 'https://www.vivo.com' } };
  const items = parseHtmlSource(fixture('html/vivo-news.html'), source);
  assert.equal(items.length, 4);
  assert.match(items[0].title, /vivo/);
  assert.ok(items[0].link.startsWith('https://www.vivo.com/brand/news/detail?id='));
  assert.equal(items[0].date, '2026-12-13T16:00:00.000Z');
});

test('ZTE HTML adapter extracts title and date from paragraph siblings', () => {
  const source = { id: 'zte_news', adapter: 'html', url: 'https://www.zte.com.cn/china/about/news', parse: { itemSelector: '.news-activity-items a.new-sider', titleSelector: '.new-side-info p:first-child', dateSelector: '.new-side-info p:last-child', linkBase: 'https://www.zte.com.cn' } };
  const items = parseHtmlSource(fixture('html/zte-news.html'), source);
  // The official page mixes hot news with exhibition cards; cards without .new-side-info are skipped.
  assert.equal(items.length, 2);
  assert.match(items[0].title, /中兴通讯/);
  assert.equal(items.every((it) => !/战略峰会|MWC/.test(it.title)), true);
  assert.ok(items[0].link.startsWith('https://www.zte.com.cn/content/'));
  assert.equal(items[0].date, '2026-12-23T16:00:00.000Z');
});

test('HTML adapters throw when selectors match nothing so cached fallback can run', () => {
  const base = { id: 'x', adapter: 'html', url: 'https://example.com/news' };
  assert.throws(() => parseHtmlSource('<html><body><p>changed</p></body></html>', { ...base, parse: { itemSelector: 'a.news', titleSelector: 'h2' } }), /未命中/);
  assert.throws(() => parseHtmlSource('<html><body></body></html>', { ...base, parse: { itemSelector: 'a.news', titleSelector: 'h2' } }), /未命中/);
  assert.throws(() => parseHtmlSource('<html><body><a class="news" href="/x"><h2>短</h2></a></body></html>', { ...base, parse: { itemSelector: 'a.news', titleSelector: 'h2', linkMustInclude: '/none/' } }), /解析结果为空/);
  assert.throws(() => parseSourceText('<rss/>', { id: 'bad', adapter: 'unknown' }), /未知的来源适配器/);
});

test('realme Taiwan newsroom adapter extracts title/link and numeric data-date', () => {
  const source = { id: 'realme_news', adapter: 'html', url: 'https://www.realme.com/tw/brand/newsroom', parse: { itemSelector: '.newsroom-item', linkSelector: '.newsroom-item-title a', linkAttr: 'href', titleSelector: '.newsroom-item-title a', dateSelector: '.newsroom-item-date', dateAttr: 'data-date', linkBase: 'https://www.realme.com' } };
  const items = parseHtmlSource(fixture('html/realme-news.html'), source);
  assert.equal(items.length, 3);
  assert.match(items[0].title, /^realme 17 Ultra 外觀首度亮相/);
  assert.equal(items[0].link, 'https://www.realme.com/tw/newsroom/realme-26-12-22-news');
  assert.equal(items[0].date, '2026-12-20T16:00:00.000Z');
  assert.equal(items[1].date, '2026-12-10T16:00:00.000Z');
  assert.equal(items[2].date, '2026-04-26T16:00:00.000Z');
  assert.equal(items.every((it) => it.dateAssumed === false), true);
});
