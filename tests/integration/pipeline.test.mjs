import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import { runFetch, FetchDegradedError } from '../../scripts/fetch.mjs';
import { buildSite } from '../../scripts/build.mjs';
import { validateCurationAt } from '../../scripts/validate-curation.mjs';
import { checkSources } from '../../scripts/check-sources.mjs';
import { CurationError } from '../../scripts/lib/curation.mjs';
import { parseFeed } from '../../scripts/lib/feed.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURE_NOW = new Date('2026-12-28T08:00:00.000Z');
const AI_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
const feedText = (name) => fs.readFileSync(path.join(root, 'tests', 'fixtures', 'rss', name), 'utf8');
const FIXTURE_SOURCES = [
  { id: 'fixture_media', name: '测试媒体A', sourceType: 'media', tier: 1, adapter: 'rss', url: 'https://fixture.test/media.xml', enabled: true },
  { id: 'fixture_media2', name: '测试媒体B', sourceType: 'media', tier: 2, adapter: 'rss', url: 'https://fixture.test/media2.xml', enabled: true },
  { id: 'fixture_official', name: '荣耀测试官方', sourceType: 'official', tier: 1, brand: 'honor', adapter: 'rss', url: 'https://fixture.test/official.xml', enabled: true }
];
const BASE_ROUTES = {
  'https://fixture.test/media.xml': feedText('media.xml'),
  'https://fixture.test/media2.xml': feedText('media2.xml'),
  'https://fixture.test/official.xml': feedText('official.xml')
};

function tempEnv(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-news-test-'));
  if (t && t.after) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { root: dir, dataDir: path.join(dir, 'data'), distDir: path.join(dir, 'dist'), cacheDir: path.join(dir, 'cache') };
}

function makeFetch(routes, calls = []) {
  return async (url, opts = {}) => {
    const target = String(url);
    calls.push({ url: target, opts });
    const key = Object.keys(routes).find((k) => target.startsWith(k));
    if (!key) return new Response('not found', { status: 404 });
    const route = routes[key];
    if (typeof route === 'function') return route(target, opts);
    if (route instanceof Response) return route.clone();
    if (typeof route === 'string') return new Response(route, { status: 200, headers: { 'content-type': 'application/xml' } });
    return new Response(route.body || '', { status: route.status || 200, headers: route.headers || { 'content-type': 'application/xml' } });
  };
}

function readPage(distDir, file = 'page-home.js') {
  const js = fs.readFileSync(path.join(distDir, 'assets', file), 'utf8');
  const prefix = 'window.__PHONE_NEWS_PAGE__ = ';
  assert.ok(js.startsWith(prefix));
  return JSON.parse(js.slice(prefix.length).trim().replace(/;$/, ''));
}

function readShard(dataDir, month = '2026-12') {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'items', month + '.json'), 'utf8'));
}

function writeCuration(dataDir, curation) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'curation.json'), JSON.stringify(curation, null, 2) + '\n', 'utf8');
}

function assertNoTokens(text, label) {
  const m = /__[A-Z][A-Z0-9_]*__/.exec(text);
  assert.equal(m, null, label + ' has unresolved token ' + (m && m[0]));
}

test('fixture pipeline: fetch, merge, filter, persist, render and feed', async (t) => {
  const tmp = tempEnv(t);
  const calls = [];
  const logs = [];
  const res = await runFetch({ rootDir: root, ...tmp, sources: FIXTURE_SOURCES, fetchImpl: makeFetch(BASE_ROUTES, calls), env: {}, now: FIXTURE_NOW, log: (m) => logs.push(m) });
  assert.equal(res.ok, true);
  assert.equal(res.changed, true);
  assert.equal(res.ai.mode, 'rules-no-key');
  assert.equal(res.stats.candidates, 14);
  assert.equal(res.stats.offBrand, 1);
  assert.equal(res.stats.ruleRejected, 7);
  assert.equal(res.stats.aiDropped, 0);
  assert.equal(res.stats.newClusters, 12);
  assert.equal(res.stats.mergedReports, 2);
  assert.deepEqual(res.stats.sources.map((s) => s.status), ['ok', 'ok', 'ok']);
  assert.equal(calls.filter((c) => c.url.startsWith('https://fixture.test/')).length, 3);

  const shard = readShard(tmp.dataDir);
  assert.equal(shard.items.length, 12);
  const byUrl = new Map();
  for (const it of shard.items) for (const r of it.reports) byUrl.set(r.canonicalUrl, it);

  const k90 = byUrl.get('https://fixture.test/a/k90');
  assert.ok(k90);
  assert.equal(k90.reports.length, 2);
  assert.equal(k90.leaderUrl, 'https://fixture.test/a/k90');
  assert.equal(k90.title, 'REDMI K90 系列正式发布，起售价 2599 元');
  assert.equal(k90.primaryBrand, 'xiaomi');
  assert.equal(k90.subBrand, 'REDMI');
  assert.equal(k90.category, 'launch');
  assert.deepEqual(k90.reports.map((r) => r.canonicalUrl).sort(), ['https://fixture.test/a/k90', 'https://fixture.test/b/k90']);

  const magic9 = byUrl.get('https://fixture.test/o/magic9');
  assert.ok(magic9);
  assert.equal(magic9.reports.length, 2);
  assert.equal(magic9.leaderUrl, 'https://fixture.test/o/magic9');
  assert.equal(magic9.trust, 'official');
  assert.equal(magic9.title, '荣耀 Magic9 系列正式发布：搭载新一代青海湖电池，起售价 4499 元');
  assert.equal(magic9.primaryBrand, 'honor');
  assert.equal(magic9.scope, 'product');
  assert.equal(magic9.origin, 'auto');

  const mate100 = byUrl.get('https://fixture.test/a/mate100');
  assert.ok(mate100);
  assert.equal(mate100.category, 'leak');
  assert.equal(mate100.trust, 'rumor');
  assert.equal(mate100.primaryBrand, 'huawei');

  assert.equal(byUrl.get('https://fixture.test/a/zte-finance').category, 'finance');
  assert.equal(byUrl.get('https://fixture.test/a/zte-finance').scope, 'industry');
  assert.equal(byUrl.get('https://fixture.test/a/xiaomi-finance').category, 'finance');
  assert.equal(byUrl.get('https://fixture.test/a/originos7').category, 'software');
  assert.equal(byUrl.get('https://fixture.test/a/findx10').category, 'sale');
  assert.equal(byUrl.get('https://fixture.test/a/meizu23').category, 'preheat');
  assert.equal(byUrl.get('https://fixture.test/o/magicOS10').trust, 'official');
  assert.equal(byUrl.get('https://fixture.test/o/magicOS10').category, 'software');
  assert.equal(byUrl.get('https://fixture.test/a/gt9pro').category, 'launch');
  assert.equal(byUrl.has('https://fixture.test/a/iphone20'), false);
  for (const rejectedUrl of ['a/xiaomi-car', 'a/promo', 'a/unsourced-rumor', 'a/review', 'a/gallery', 'a/zte-b2b', 'o/esg']) {
    assert.equal(byUrl.has('https://fixture.test/' + rejectedUrl), false, rejectedUrl + ' should be rejected');
  }

  const rejected = JSON.parse(fs.readFileSync(path.join(tmp.dataDir, 'rejected.json'), 'utf8')).entries;
  assert.equal(Object.keys(rejected).length, 7);
  assert.equal(rejected['https://fixture.test/a/xiaomi-car'].reason, 'auto');
  assert.equal(rejected['https://fixture.test/a/promo'].reason, 'promo');
  assert.equal(rejected['https://fixture.test/a/unsourced-rumor'].reason, 'unsourced_rumor');
  assert.equal(rejected['https://fixture.test/a/review'].reason, 'non_news');
  assert.equal(rejected['https://fixture.test/a/gallery'].reason, 'non_news');
  assert.equal(rejected['https://fixture.test/a/zte-b2b'].reason, 'b2b');
  assert.equal(rejected['https://fixture.test/o/esg'].reason, 'pr');

  const health = JSON.parse(fs.readFileSync(path.join(tmp.dataDir, 'health.json'), 'utf8'));
  assert.equal(health.updatedAt, FIXTURE_NOW.toISOString());
  assert.deepEqual(health.sources.map((s) => s.sourceId), ['fixture_media', 'fixture_media2', 'fixture_official']);
  assert.equal(health.sources.every((s) => s.status === 'ok' && s.consecutiveFailures === 0), true);

  const payload = readPage(tmp.distDir);
  assert.equal(payload.pageType, 'home');
  assert.equal(payload.items.length, 12);
  assert.equal(payload.focusIds.length, 0);
  assert.deepEqual(payload.site.hot, { windowHours: 48, halfLifeHours: 24, trendHours: 6, sparklineHours: 24, sparklineStepHours: 2, limit: 10, minSources: 1 });
  assert.equal(payload.updatedAt, FIXTURE_NOW.toISOString());
  assert.equal(payload.sourceHealth.sources.length, 3);
  const k90View = payload.items.find((i) => i.id === k90.id);
  assert.ok(Array.isArray(k90View.evidence));
  assert.equal(k90View.evidence.length, 2);
  assert.deepEqual(k90View.evidence.map((e) => e.sourceId).sort(), ['fixture_media', 'fixture_media2']);
  assert.equal(k90View.evidence.every((e) => e.sourceName && e.sourceType && e.publishedAt && e.publisher), true);
  assert.deepEqual(k90View.evidence.map((e) => e.publisher).sort(), ['fixture_media', 'fixture_media2']);
  assert.equal(k90View.alsoReportedBy.length, 1);
  assert.equal(k90View.alsoReportedBy[0].sourceName, '测试媒体B');
  assert.equal(k90View.url, 'https://fixture.test/a/k90');
  const magicView = payload.items.find((i) => i.id === magic9.id);
  assert.equal(magicView.alsoReportedBy.length, 1);
  assert.equal(magicView.alsoReportedBy[0].sourceName, '测试媒体A');
  assert.equal(magicView.sourceName, '荣耀测试官方');

  // Deterministic static output and no horizontal template tokens.
  for (const rel of ['index.html', 'about.html', 'archive/index.html', 'archive/2026-12.html']) {
    const html = fs.readFileSync(path.join(tmp.distDir, rel), 'utf8');
    assertNoTokens(html, rel);
    assert.match(html, /Content-Security-Policy/);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), rel + ' must not contain inline scripts');
  }
  const indexHtml = fs.readFileSync(path.join(tmp.distDir, 'index.html'), 'utf8');
  assert.match(indexHtml, /assets\/page-home\.js/);
  assert.match(indexHtml, /assets\/app\.js/);
  assert.match(indexHtml, /id="hot-section"/);
  assert.match(indexHtml, /id="hot-featured"/);
  assert.match(indexHtml, /id="hot-how-btn"/);
  assert.match(indexHtml, /id="hot-method"/);
  assert.match(indexHtml, /热点榜/);
  assert.ok(!indexHtml.includes('focus-section'));
  const monthHtml = fs.readFileSync(path.join(tmp.distDir, 'archive', '2026-12.html'), 'utf8');
  assert.match(monthHtml, /\.\.\/assets\/page-2026-12\.js/);
  assert.ok(!monthHtml.includes('hot-section'));
  assert.ok(fs.existsSync(path.join(tmp.distDir, 'assets', 'styles.css')));
  assert.ok(fs.existsSync(path.join(tmp.distDir, 'assets', 'filter-core.js')));
  const homeJs = fs.readFileSync(path.join(tmp.distDir, 'assets', 'page-home.js'), 'utf8');
  assert.ok(!homeJs.includes('</script'));
  assert.ok(!/[<>]/.test(homeJs.slice(homeJs.indexOf('=') + 1)));

  // RSS is valid XML, deduped and ordered.
  const feedXml = fs.readFileSync(path.join(tmp.distDir, 'feed.xml'), 'utf8');
  const parsed = parseFeed(feedXml);
  assert.equal(parsed.items.length, 12);
  assert.equal(parsed.items[0].link, 'https://fixture.test/a/k90');
  assert.equal(parsed.items.filter((i) => /K90/.test(i.title)).length, 1);
  assert.equal(parsed.items.filter((i) => /Magic9 系列正式发布/.test(i.title)).length, 1);
  assert.equal(new XMLParser().parse(feedXml).rss.channel.item.length, 12);

  // Second run with the same feeds and a later clock must not rewrite data or pages.
  const snapshot = Object.fromEntries(['index.html', 'about.html', 'feed.xml', 'assets/page-home.js', 'assets/page-2026-12.js', 'health.json'].map((rel) => {
    const file = rel === 'health.json' ? path.join(tmp.dataDir, rel) : path.join(tmp.distDir, rel);
    return [rel, fs.readFileSync(file, 'utf8')];
  }));
  const shardBefore = fs.readFileSync(path.join(tmp.dataDir, 'items', '2026-12.json'), 'utf8');
  const later = new Date(FIXTURE_NOW.getTime() + 30 * 60 * 1000);
  const res2 = await runFetch({ rootDir: root, ...tmp, sources: FIXTURE_SOURCES, fetchImpl: makeFetch(BASE_ROUTES), env: {}, now: later, log: () => {} });
  assert.equal(res2.changed, false);
  assert.equal(res2.stats.candidates, 0);
  assert.equal(res2.stats.newClusters, 0);
  assert.deepEqual(res2.stats.sources.map((s) => s.status), ['ok', 'ok', 'ok']);
  assert.equal(fs.readFileSync(path.join(tmp.dataDir, 'items', '2026-12.json'), 'utf8'), shardBefore);
  for (const [rel, before] of Object.entries(snapshot)) {
    const file = rel === 'health.json' ? path.join(tmp.dataDir, rel) : path.join(tmp.distDir, rel);
    assert.equal(fs.readFileSync(file, 'utf8'), before, rel + ' should be unchanged on a no-op run');
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp.dataDir, 'health.json'), 'utf8')).updatedAt, FIXTURE_NOW.toISOString());
});

test('curation layer: pins on alternate report URL, hidden, overrides and manual entries across build', async (t) => {
  const tmp = tempEnv(t);
  writeCuration(tmp.dataDir, {
    version: 1,
    pins: [{ url: 'https://fixture.test/b/k90?utm_source=email', note: '本周重点：K90 系列定价', until: '2027-01-15' }],
    hidden: [{ url: 'https://fixture.test/a/mate100', reason: '测试隐藏' }],
    overrides: [
      { url: 'https://fixture.test/a/originos7', title: '人工修正：OriginOS 7 推送计划', importance: 5 },
      { url: 'https://fixture.test/a/findx10', summary: '人工补充摘要：Find X10 今日开售。' }
    ],
    manual: [
      {
        id: 'manual-2026-12-28-01', url: 'https://fixture.test/manual/xiaomi-chip', title: '小米发布新一代自研芯片', summary: '小米官方发布新一代自研芯片。',
        sourceName: '小米官网', sourceType: 'official', publishedAt: '2026-12-28T07:30:00+08:00',
        primaryBrand: 'xiaomi', subBrand: '玄戒', category: 'patent', scope: 'product', trust: 'official', importance: 5, product: '玄戒芯片'
      },
      {
        id: 'manual-2026-12-28-02', url: 'https://fixture.test/a/meizu23', title: '人工修正：魅族 23 系列定档 1 月 6 日', summary: '魅族官方确认发布会时间。',
        sourceName: '魅族官网', sourceType: 'official', publishedAt: '2026-12-27T10:00:00+08:00',
        primaryBrand: 'meizu', subBrand: '魅族', category: 'preheat', scope: 'product', trust: 'official', importance: 4
      }
    ]
  });
  const res = await runFetch({ rootDir: root, ...tmp, sources: FIXTURE_SOURCES, fetchImpl: makeFetch(BASE_ROUTES), env: {}, now: FIXTURE_NOW, log: () => {} });
  assert.equal(res.ok, true);
  const shard = readShard(tmp.dataDir);
  assert.equal(shard.items.length, 12, 'hidden auto item stays stored; manual merge does not add a second item');
  assert.equal(shard.items.some((i) => i.reports.some((r) => r.canonicalUrl === 'https://fixture.test/a/mate100')), true);

  const payload = readPage(tmp.distDir);
  assert.equal(payload.items.length, 12);
  assert.equal(payload.items.some((i) => i.id === 'manual-2026-12-28-01'), true);
  assert.equal(payload.items.some((i) => i.url === 'https://fixture.test/a/mate100'), false);
  const k90 = payload.items.find((i) => i.reports === undefined && /K90 系列正式发布/.test(i.title));
  assert.ok(k90);
  assert.equal(k90.pinned, true);
  assert.equal(k90.pinNote, '本周重点：K90 系列定价');
  assert.equal(k90.pinOrder, 0);
  assert.deepEqual(payload.focusIds, [k90.id]);
  assert.equal(k90.alsoReportedBy.length, 1);
  const originos = payload.items.find((i) => i.url === 'https://fixture.test/a/originos7');
  assert.equal(originos.title, '人工修正：OriginOS 7 推送计划');
  assert.equal(originos.importance, 5);
  const findx = payload.items.find((i) => i.url === 'https://fixture.test/a/findx10');
  assert.equal(findx.summary, '人工补充摘要：Find X10 今日开售。');
  const meizu = payload.items.find((i) => i.url === 'https://fixture.test/a/meizu23');
  assert.equal(meizu.title, '人工修正：魅族 23 系列定档 1 月 6 日');
  assert.equal(meizu.isManual, true);
  assert.equal(meizu.origin, 'manual');
  assert.equal(meizu.alsoReportedBy.length, 0);
  assert.equal(meizu.sourceName, '魅族官网');
  assert.equal(payload.items.filter((i) => /魅族 23 系列/.test(i.title)).length, 1);
  const manual = payload.items.find((i) => i.id === 'manual-2026-12-28-01');
  assert.equal(manual.isManual, true);
  assert.equal(manual.trust, 'official');
  assert.equal(manual.sourceName, '小米官网');
  assert.equal(manual.alsoReportedBy.length, 0);

  const rss = parseFeed(fs.readFileSync(path.join(tmp.distDir, 'feed.xml'), 'utf8'));
  assert.equal(rss.items.length, 12);
  assert.equal(rss.items.some((i) => /Mate 100 将搭载/.test(i.title)), false);
  assert.equal(rss.items.some((i) => /小米发布新一代自研芯片/.test(i.title)), true);
  assert.equal(rss.items.some((i) => /人工修正：魅族 23 系列/.test(i.title)), true);

  // Unhide by removing the hidden entry and rebuild offline: the auto item returns without refetching.
  writeCuration(tmp.dataDir, {
    version: 1, pins: [], hidden: [], overrides: [], manual: []
  });
  const built = buildSite({ rootDir: root, ...tmp, now: FIXTURE_NOW });
  assert.equal(built.totalVisible, 12);
  assert.equal(built.homeCount, 12);
  const restored = readPage(tmp.distDir);
  assert.equal(restored.items.some((i) => i.url === 'https://fixture.test/a/mate100'), true);
  assert.equal(restored.items.some((i) => i.id === 'manual-2026-12-28-01'), false);
  assert.equal(restored.items.some((i) => i.pinned), false);
});

test('invalid curation fails before fetching and never writes data', async (t) => {
  const tmp = tempEnv(t);
  writeCuration(tmp.dataDir, { version: 1, pins: [{ url: 'ftp://bad', note: 'x' }], hidden: [], overrides: [], manual: [] });
  let called = 0;
  await assert.rejects(
    () => runFetch({ rootDir: root, ...tmp, sources: FIXTURE_SOURCES, fetchImpl: async () => { called++; return new Response('', { status: 500 }); }, env: {}, now: FIXTURE_NOW, log: () => {} }),
    (err) => err instanceof CurationError && /pins\[0\]\.url/.test(err.message)
  );
  assert.equal(called, 0);
  assert.equal(fs.existsSync(path.join(tmp.dataDir, 'health.json')), false);
  assert.equal(fs.existsSync(path.join(tmp.dataDir, 'items')), false);
  assert.equal(fs.existsSync(path.join(tmp.distDir, 'index.html')), false);
  assert.throws(() => validateCurationAt({ rootDir: root, dataDir: tmp.dataDir }), CurationError);
});

test('degraded and partial source failures follow the health policy', async (t) => {
  // All sources fail -> degraded, no data or site written.
  const bad = tempEnv(t);
  await assert.rejects(
    () => runFetch({ rootDir: root, ...bad, sources: FIXTURE_SOURCES, fetchImpl: makeFetch({ 'https://fixture.test/': new Response('down', { status: 500 }) }), env: {}, now: FIXTURE_NOW, log: () => {}, retryDelayMs: 0 }),
    (err) => err instanceof FetchDegradedError && err.details.okCount === 0 && err.details.failCount === 3
  );
  assert.equal(fs.existsSync(path.join(bad.dataDir, 'items')), false);
  assert.equal(fs.existsSync(path.join(bad.dataDir, 'health.json')), false);
  assert.equal(fs.existsSync(path.join(bad.distDir, 'index.html')), false);

  // Two of three fail (ratio 0.67 >= 0.5) -> degraded.
  const bad2 = tempEnv(t);
  const routes = { 'https://fixture.test/media.xml': BASE_ROUTES['https://fixture.test/media.xml'], 'https://fixture.test/media2.xml': new Response('down', { status: 503 }), 'https://fixture.test/official.xml': new Response('down', { status: 503 }) };
  await assert.rejects(
    () => runFetch({ rootDir: root, ...bad2, sources: FIXTURE_SOURCES, fetchImpl: makeFetch(routes), env: {}, now: FIXTURE_NOW, log: () => {} }),
    (err) => err instanceof FetchDegradedError && err.details.okCount === 1 && err.details.failCount === 2
  );
  assert.equal(fs.existsSync(path.join(bad2.distDir, 'index.html')), false);

  // One of three fails -> run succeeds, health marks the failed source and the rest are built.
  const partial = tempEnv(t);
  const partialRoutes = { 'https://fixture.test/media.xml': BASE_ROUTES['https://fixture.test/media.xml'], 'https://fixture.test/media2.xml': new Response('down', { status: 503 }), 'https://fixture.test/official.xml': BASE_ROUTES['https://fixture.test/official.xml'] };
  const res = await runFetch({ rootDir: root, ...partial, sources: FIXTURE_SOURCES, fetchImpl: makeFetch(partialRoutes), env: {}, now: FIXTURE_NOW, log: () => {} });
  assert.equal(res.ok, true);
  assert.deepEqual(res.stats.sources.map((s) => s.status), ['ok', 'failed', 'ok']);
  assert.equal(res.stats.sources.filter((s) => s.status === 'ok').length, 2);
  const health = JSON.parse(fs.readFileSync(path.join(partial.dataDir, 'health.json'), 'utf8'));
  assert.deepEqual(health.sources.map((s) => s.status), ['ok', 'failed', 'ok']);
  assert.deepEqual(health.sources.map((s) => s.consecutiveFailures), [0, 1, 0]);
  const payload = readPage(partial.distDir);
  assert.ok(payload.items.length > 0);
  assert.equal(payload.sourceHealth.sources.filter((s) => s.status === 'failed').length, 1);

  // checkSources reports statuses without touching data.
  const checked = await checkSources({ rootDir: root, sources: FIXTURE_SOURCES, fetchImpl: makeFetch(routes) });
  assert.deepEqual(checked.map((r) => r.status), ['ok', 'failed', 'failed']);
  const allOk = await checkSources({ rootDir: root, sources: FIXTURE_SOURCES, fetchImpl: makeFetch(BASE_ROUTES) });
  assert.deepEqual(allOk.map((r) => r.status), ['ok', 'ok', 'ok']);
  assert.equal(allOk[0].items, 17);
});

test('AI stage overrides rule fields, drops items, and falls back when the endpoint fails', async (t) => {
  const tmp = tempEnv(t);
  function aiRoute(dropLab) {
    return async (url, opts) => {
      const body = JSON.parse(opts.body);
      const rows = JSON.parse(body.messages[1].content);
      const results = rows.map((row) => {
        if (/联合实验室/.test(row.title)) return { key: row.key, keep: false, reasonCode: 'non_news' };
        return { key: row.key, keep: true, primaryBrand: row.ruleBrand, subBrand: '', category: row.ruleCategory, trust: row.sourceType === 'official' ? 'official' : 'media', importance: 4, product: '', summary: 'AI摘要：' + row.title.slice(0, 22) };
      });
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results }) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
  }
  const calls = [];
  const routes = { ...BASE_ROUTES, [AI_URL]: aiRoute(true) };
  const res = await runFetch({ rootDir: root, ...tmp, sources: FIXTURE_SOURCES, fetchImpl: makeFetch(routes, calls), env: { DASHSCOPE_API_KEY: 'test-key' }, now: FIXTURE_NOW, log: () => {} });
  assert.equal(res.ok, true);
  assert.equal(res.ai.mode, 'llm');
  assert.equal(res.ai.inputs, 14);
  assert.equal(res.ai.valid, 14);
  assert.equal(res.stats.aiDropped, 1);
  assert.equal(res.stats.newClusters, 11);
  assert.equal(calls.filter((c) => c.url === AI_URL).length, 2);
  const shard = readShard(tmp.dataDir);
  assert.equal(shard.items.length, 11);
  assert.equal(shard.items.some((i) => /联合实验室/.test(i.title)), false);
  assert.equal(shard.items.every((i) => i.classification.by === 'llm'), true);
  const k90 = shard.items.find((i) => i.title.includes('K90'));
  assert.match(k90.summary, /^AI摘要：/);
  const rejected = JSON.parse(fs.readFileSync(path.join(tmp.dataDir, 'rejected.json'), 'utf8')).entries;
  assert.equal(rejected['https://fixture.test/b/oppo-lab'].reason, 'non_news');

  // Endpoint failure -> rule classification with fallback metadata, run still succeeds.
  const tmpFail = tempEnv(t);
  const failRoutes = { ...BASE_ROUTES, [AI_URL]: new Response('upstream error', { status: 500 }) };
  const fail = await runFetch({ rootDir: root, ...tmpFail, sources: FIXTURE_SOURCES, fetchImpl: makeFetch(failRoutes), env: { DASHSCOPE_API_KEY: 'test-key' }, now: FIXTURE_NOW, log: () => {} });
  assert.equal(fail.ok, true);
  assert.equal(fail.ai.mode, 'llm');
  assert.equal(fail.ai.valid, 0);
  assert.equal(fail.ai.inputs, 14);
  const shardFail = readShard(tmpFail.dataDir);
  assert.equal(shardFail.items.every((i) => i.classification.by === 'rule' && i.classification.fallback === true && i.classification.aiAttempts === 1), true);
  assert.ok(readPage(tmpFail.distDir).items.length === 12);
});

test('buildSite escapes hostile shard content in data scripts and RSS, archives older months', (t) => {
  const tmp = tempEnv(t);
  fs.mkdirSync(path.join(tmp.dataDir, 'items'), { recursive: true });
  const hostile = '<script>alert("x")</script> & "quoted" \u2028done';
  const itemNew = {
    id: 'xss000000001', primaryBrand: 'xiaomi', subBrand: '<b>REDMI</b>', relatedBrands: [],
    title: hostile, summary: '摘要 <img src=x onerror=alert(1)> & 内容', product: '',
    category: 'launch', scope: 'product', trust: 'rumor', importance: 4,
    reports: [{ sourceId: 'evil', sourceName: '<b>来源</b>', sourceType: 'media', tier: 2, url: 'https://evil.example/a?x=1&y=2', canonicalUrl: 'https://evil.example/a?x=1&y=2', title: hostile, publishedAt: '2026-12-28T06:00:00.000Z' }],
    leaderUrl: 'https://evil.example/a?x=1&y=2', publishedAt: '2026-12-28T06:00:00.000Z', firstSeenAt: '2026-12-28T06:00:00.000Z',
    classification: { by: 'rule', version: 1 }, origin: 'auto'
  };
  const itemOld = { ...itemNew, id: 'old000000001', title: '十一月旧动态：华为 Mate 90 发布', summary: '旧摘要', trust: 'media', primaryBrand: 'huawei', subBrand: 'Mate', reports: [{ ...itemNew.reports[0], sourceId: 'old', sourceName: '旧来源', canonicalUrl: 'https://example.com/old', url: 'https://example.com/old' }], leaderUrl: 'https://example.com/old', publishedAt: '2026-11-15T06:00:00.000Z', firstSeenAt: '2026-11-15T06:00:00.000Z' };
  fs.writeFileSync(path.join(tmp.dataDir, 'items', '2026-12.json'), JSON.stringify({ month: '2026-12', items: [itemNew] }, null, 2));
  fs.writeFileSync(path.join(tmp.dataDir, 'items', '2026-11.json'), JSON.stringify({ month: '2026-11', items: [itemOld] }, null, 2));
  fs.writeFileSync(path.join(tmp.dataDir, 'health.json'), JSON.stringify({ updatedAt: '2026-12-28T06:30:00.000Z', sources: [] }, null, 2));
  const built = buildSite({ rootDir: root, ...tmp, now: FIXTURE_NOW });
  assert.equal(built.totalVisible, 2);
  assert.equal(built.homeCount, 1);
  assert.deepEqual(built.months.map((m) => m.month), ['2026-12', '2026-11']);

  const homeJs = fs.readFileSync(path.join(tmp.distDir, 'assets', 'page-home.js'), 'utf8');
  assert.ok(!homeJs.includes('<script'));
  assert.ok(!homeJs.includes('<img'));
  assert.ok(homeJs.includes('\\u003cscript\\u003e'));
  assert.ok(!/[<>]/.test(homeJs.slice(homeJs.indexOf('=') + 1)));
  const payload = readPage(tmp.distDir);
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].title, hostile);
  assert.equal(payload.items[0].summary, '摘要 <img src=x onerror=alert(1)> & 内容');
  assert.equal(payload.items[0].sourceName, '<b>来源</b>');
  assert.equal(payload.items[0].subBrand, '<b>REDMI</b>');
  assert.equal(payload.items[0].pinned, false);

  const archiveIndex = fs.readFileSync(path.join(tmp.distDir, 'archive', 'index.html'), 'utf8');
  assert.match(archiveIndex, /2026年12月/);
  assert.match(archiveIndex, /2026年11月/);
  assert.match(archiveIndex, /href="\.\/2026-11\.html"/);
  const oldPayload = readPage(tmp.distDir, 'page-2026-11.js');
  assert.equal(oldPayload.pageType, 'archive');
  assert.equal(oldPayload.items.length, 1);
  assert.equal(oldPayload.items[0].title, '十一月旧动态：华为 Mate 90 发布');
  const monthHtml = fs.readFileSync(path.join(tmp.distDir, 'archive', '2026-11.html'), 'utf8');
  assertNoTokens(monthHtml, 'archive month');

  const feedXml = fs.readFileSync(path.join(tmp.distDir, 'feed.xml'), 'utf8');
  assert.ok(feedXml.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;quoted&quot;'));
  assert.ok(!feedXml.includes('<script>'));
  assert.equal(feedXml.includes('摘要 &lt;img src=x onerror=alert(1)&gt; &amp; 内容'), true);
  const parsed = parseFeed(feedXml);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].title, hostile);

  const about = fs.readFileSync(path.join(tmp.distDir, 'about.html'), 'utf8');
  assertNoTokens(about, 'about');
  assert.match(about, /收录范围/);
  assert.match(about, /热点榜怎么算/);
  assert.match(about, /publisher/);
  assert.match(about, /合并同一事件/);
  assert.match(about, /人工精选与纠错/);
  assert.match(about, /不参与「热点榜」排序/);
  assert.ok(!about.includes('今日焦点'));
});

test('realme first-batch source: HTML fetch, 14-day lookback, Simplified conversion and manual dedupe', async (t) => {
  const fixtureHtml = fs.readFileSync(path.join(root, 'tests', 'fixtures', 'html', 'realme-news.html'), 'utf8');
  const baseSource = {
    id: 'realme_news', name: 'realme 官方新闻中心（台湾）', sourceType: 'official', tier: 1, brand: 'realme', adapter: 'html',
    convertTraditional: true, lookbackDays: 14, url: 'https://www.realme.com/tw/brand/newsroom', enabled: true,
    parse: { itemSelector: '.newsroom-item', linkSelector: '.newsroom-item-title a', linkAttr: 'href', titleSelector: '.newsroom-item-title a', dateSelector: '.newsroom-item-date', dateAttr: 'data-date', linkBase: 'https://www.realme.com' }
  };
  const fetchImpl = async () => new Response(fixtureHtml, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  const now = new Date('2026-12-28T08:00:00.000Z');

  const tmp = tempEnv(t);
  const res = await runFetch({ rootDir: root, ...tmp, sources: [baseSource], fetchImpl, env: {}, now, log: () => {} });
  assert.equal(res.ok, true);
  assert.equal(res.stats.sources[0].status, 'ok');
  assert.equal(res.stats.sources[0].raw, 3);
  const shard = readShard(tmp.dataDir);
  assert.equal(shard.items.length, 1, 'only the newest realme item falls inside the 14-day source lookback');
  const item = shard.items[0];
  assert.equal(item.primaryBrand, 'realme');
  assert.equal(item.category, 'launch');
  assert.equal(item.trust, 'official');
  assert.equal(item.reports[0].sourceId, 'realme_news');
  assert.equal(item.publishedAt, '2026-12-20T16:00:00.000Z');
  assert.match(item.title, /^realme 17 Ultra 外观首度亮相/);
  for (const traditional of ['外觀', '旗艦', '遊戲', '技術', '強勢', '大關']) assert.equal(item.title.includes(traditional), false);
  assert.equal(res.build.totalVisible, 1);

  const tmp2 = tempEnv(t);
  const curation = JSON.parse(fs.readFileSync(path.join(root, 'data', 'curation.json'), 'utf8'));
  curation.manual = curation.manual.filter((m) => m.id === 'manual-2026-12-22-realme17ultra');
  writeCuration(tmp2.dataDir, curation);
  const res2 = await runFetch({ rootDir: root, ...tmp2, sources: [baseSource], fetchImpl, env: {}, now, log: () => {} });
  assert.equal(res2.ok, true);
  assert.equal(readShard(tmp2.dataDir).items.length, 1);
  const payload = readPage(tmp2.distDir);
  assert.equal(payload.items.length, 1, 'manual realme seed and auto realme item must not duplicate');
  assert.equal(payload.items[0].isManual, true);
  assert.equal(payload.items[0].origin, 'manual');
  assert.equal(payload.items[0].title, 'realme 17 Ultra 外观首度亮相，首搭自研 AceFPS 游戏技术');
});
