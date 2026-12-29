import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const F = require('../../site/assets/filter-core.js');
const NOW = Date.parse('2026-12-28T08:00:00.000Z');

function item(over) {
  return {
    id: 'x', title: '标题', summary: '', sourceName: 'IT之家', primaryBrand: 'xiaomi', subBrand: 'REDMI', product: '',
    category: 'launch', scope: 'product', trust: 'media', importance: 3, publishedAt: '2026-12-28T06:00:00.000Z',
    pinned: false, pinOrder: null, alsoReportedBy: [], ...over
  };
}

const items = [
  item({ id: 'a', title: 'REDMI K90 系列正式发布，起售价 2599 元', summary: '搭载骁龙芯片', product: 'REDMI K90', importance: 4, publishedAt: '2026-12-28T06:00:00.000Z', alsoReportedBy: [{ sourceName: '快科技', url: 'https://example.com/b' }] }),
  item({ id: 'b', title: '华为 Mate 100 外观曝光', primaryBrand: 'huawei', subBrand: 'Mate', category: 'leak', trust: 'rumor', importance: 3, publishedAt: '2026-12-27T10:00:00.000Z' }),
  item({ id: 'c', title: '荣耀 MagicOS 10 正式版升级计划', primaryBrand: 'honor', subBrand: 'MagicOS', category: 'software', trust: 'official', importance: 5, publishedAt: '2026-12-28T02:00:00.000Z' }),
  item({ id: 'd', title: '真我 GT9 Pro 开售', primaryBrand: 'realme', subBrand: 'GT', category: 'sale', trust: 'media', importance: 2, publishedAt: '2026-12-20T06:00:00.000Z' }),
  item({ id: 'e', title: '魅族 23 系列定档 1 月 6 日发布', primaryBrand: 'meizu', subBrand: '魅族', category: 'preheat', trust: 'media', importance: 3, publishedAt: '2026-12-28T07:00:00.000Z' }),
  item({ id: 'f', title: '边界日期条目', primaryBrand: 'vivo', subBrand: 'vivo', category: 'launch', publishedAt: '2026-12-27T16:30:00.000Z' })
];

const meta = { brands: ['xiaomi', 'huawei', 'honor', 'realme', 'meizu', 'vivo'], categories: ['launch', 'leak', 'software', 'sale', 'preheat'] };

test('validateFilterState falls back for unknown values and forces archive ranges to all', () => {
  const bad = F.validateFilterState({ brand: 'apple', scope: 'x', category: 'y', trust: 'z', range: '1y', q: '  ' + 'a'.repeat(100) + '  ' }, meta);
  assert.equal(bad.brand, 'all');
  assert.equal(bad.scope, 'all');
  assert.equal(bad.category, 'all');
  assert.equal(bad.trust, 'all');
  assert.equal(bad.range, 'all');
  assert.equal(bad.q.length, 80);
  const ok = F.validateFilterState({ brand: 'xiaomi', scope: 'product', category: 'launch', trust: 'rumor', range: '7d', q: ' K90 ' }, meta);
  assert.deepEqual(ok, { brand: 'xiaomi', scope: 'product', category: 'launch', trust: 'rumor', range: '7d', q: 'K90' });
  const archive = F.validateFilterState({ brand: 'xiaomi', range: '7d' }, { ...meta, isArchive: true });
  assert.equal(archive.range, 'all');
});

test('filterItems combines brand, scope, category, trust, range and AND-search', () => {
  const ids = (filters) => F.filterItems(items, filters, { nowMs: NOW }).map((i) => i.id).sort();
  assert.deepEqual(ids({ brand: 'xiaomi' }), ['a']);
  assert.deepEqual(ids({ scope: 'product' }), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(ids({ scope: 'industry' }), []);
  assert.deepEqual(ids({ category: 'leak' }), ['b']);
  assert.deepEqual(ids({ trust: 'official' }), ['c']);
  assert.deepEqual(ids({ range: '24h' }), ['a', 'b', 'c', 'e', 'f']);
  assert.deepEqual(ids({ range: '7d' }), ['a', 'b', 'c', 'e', 'f']);
  assert.deepEqual(ids({ range: '30d' }), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(ids({ q: '快科技' }), ['a']);
  assert.deepEqual(ids({ q: 'redmi' }), ['a']);
  assert.deepEqual(ids({ q: 'redmi 2599' }), ['a']);
  assert.deepEqual(ids({ q: 'redmi 不存在' }), []);
  assert.deepEqual(ids({ brand: 'xiaomi', category: 'launch', range: '24h', trust: 'media', q: 'k90' }), ['a']);
  assert.deepEqual(ids({ brand: 'xiaomi', range: '7d', q: '骁龙' }), ['a']);
});

test('sortItems orders by publishedAt desc without mutating input', () => {
  const before = items.map((i) => i.id);
  assert.deepEqual(F.sortItems(items).map((i) => i.id), ['e', 'a', 'c', 'f', 'b', 'd']);
  assert.deepEqual(items.map((i) => i.id), before);
});

test('countBy and filterCounts respect active filters', () => {
  assert.deepEqual(F.countBy(items, 'primaryBrand'), { xiaomi: 1, huawei: 1, honor: 1, realme: 1, meizu: 1, vivo: 1 });
  const c = F.filterCounts(items, { brand: 'all', scope: 'all', category: 'all', trust: 'all', range: '7d', q: '' }, NOW);
  assert.equal(c.all, 5);
  assert.equal(c.xiaomi, 1);
  assert.equal(c.realme, 0);
  assert.equal(c.huawei, 1);
});

test('pickFocus prioritizes pinned items, then scores last-24h items and respects max', () => {
  const pinned = [
    item({ id: 'p1', pinned: true, pinOrder: 1, importance: 3, publishedAt: '2026-12-20T06:00:00.000Z' }),
    item({ id: 'p2', pinned: true, pinOrder: 0, importance: 2, publishedAt: '2026-12-19T06:00:00.000Z' }),
    item({ id: 'p3', pinned: true, pinOrder: 2, importance: 1, publishedAt: '2026-12-18T06:00:00.000Z' })
  ];
  const focus = F.pickFocus([...items, ...pinned], { nowMs: NOW, max: 5 });
  assert.deepEqual(focus.map((i) => i.id), ['p2', 'p1', 'p3', 'c', 'a']);
  const onlyPins = F.pickFocus([...items, ...pinned], { nowMs: NOW, max: 2 });
  assert.deepEqual(onlyPins.map((i) => i.id), ['p2', 'p1']);
  const oldItems = items.filter((i) => Date.parse(i.publishedAt) < NOW - F.DAY);
  assert.deepEqual(F.pickFocus(oldItems, { nowMs: NOW }), []);
});

test('groupByDay uses Asia/Shanghai calendar days and today/yesterday labels', () => {
  const groups = F.groupByDay(items, { timeZone: 'Asia/Shanghai', nowMs: NOW });
  assert.deepEqual(groups.map((g) => g.key), ['2026-12-28', '2026-12-27', '2026-12-20']);
  assert.match(groups[0].label, /^今天 · 12月28日 周[一二三四五六日]$/);
  assert.match(groups[1].label, /^昨天 · 12月27日 周[一二三四五六日]$/);
  assert.match(groups[2].label, /^12月20日 周[一二三四五六日]$/);
  assert.deepEqual(groups[0].items.map((i) => i.id), ['e', 'a', 'c', 'f']);
  assert.deepEqual(groups[1].items.map((i) => i.id), ['b']);
  assert.deepEqual(groups[2].items.map((i) => i.id), ['d']);
});

test('formatRelative, isStale and computeStats use injected clocks', () => {
  assert.equal(F.formatRelative('2026-12-28T07:59:30.000Z', NOW), '刚刚');
  assert.equal(F.formatRelative('2026-12-28T07:55:00.000Z', NOW), '5 分钟前');
  assert.equal(F.formatRelative('2026-12-28T06:00:00.000Z', NOW), '2 小时前');
  assert.equal(F.formatRelative('2026-12-27T06:00:00.000Z', NOW), '1 天前');
  assert.equal(F.formatRelative('2026-12-18T06:00:00.000Z', NOW), '12月18日');
  assert.equal(F.formatRelative('2026-12-28T09:00:00.000Z', NOW), '刚刚');
  assert.equal(F.formatRelative('bad', NOW), '');
  assert.equal(F.isStale(NOW, '2026-12-28T03:00:00.000Z', 6), false);
  assert.equal(F.isStale(NOW, '2026-12-28T00:59:59.000Z', 6), true);
  assert.equal(F.isStale(NOW, '', 6), true);
  assert.equal(F.isStale(NOW, 'bad', 6), true);
  assert.equal(F.isStale(NOW, '2026-12-28T09:00:00.000Z', 6), false);
  const stats = F.computeStats(items, { nowMs: NOW, enabledSources: 9 });
  assert.equal(stats.last24h, 5);
  assert.equal(stats.official7d, 1);
  assert.equal(stats.brands, 5);
  assert.equal(stats.sources, 9);
});

test('paginate slices results and reports hasMore', () => {
  const p = F.paginate(items, 4);
  assert.equal(p.items.length, 4);
  assert.equal(p.hasMore, true);
  assert.equal(p.total, 6);
  const all = F.paginate(items, 50);
  assert.equal(all.hasMore, false);
  assert.equal(all.items.length, 6);
  assert.equal(F.paginate(items, 0).items.length, 0);
});

const HOUR = 3600000;
const isoAgo = (hours) => new Date(NOW - hours * HOUR).toISOString();

function hotItem(id, evidence, over) {
  return item({ id, title: '事件 ' + id, publishedAt: evidence && evidence[0] ? evidence[0].publishedAt : isoAgo(1), evidence, ...over });
}

function evidence(sourceId, hoursAgo, over) {
  return { sourceId, sourceName: '来源' + sourceId, sourceType: 'media', publishedAt: isoAgo(hoursAgo), ...over };
}

test('buildHotList ranks by decayed independent-source heat and ignores pins', () => {
  const items = [
    hotItem('A', [evidence('s1', 1), evidence('s2', 2)]),
    hotItem('B', [evidence('s3', 0.5)], { pinned: true, pinOrder: 0 }),
    hotItem('C', [evidence('s4', 30)]),
    hotItem('D', []),
    hotItem('E', [evidence('s5', 49)])
  ];
  const result = F.buildHotList(items, { nowMs: NOW, limit: 10 });
  assert.equal(result.generatedAt, new Date(NOW).toISOString());
  assert.equal(result.windowHours, 48);
  assert.equal(result.halfLifeHours, 24);
  assert.equal(result.trendHours, 6);
  assert.deepEqual(result.entries.map((e) => e.id), ['A', 'B', 'C']);
  assert.deepEqual(result.entries.map((e) => e.rank), [1, 2, 3]);
  const a = result.entries[0];
  assert.equal(a.sourceCount, 2);
  assert.equal(a.reportCount, 2);
  assert.equal(a.trend, 'new');
  assert.deepEqual(a.badges, ['new']);
  assert.equal(a.trendPct, null);
  assert.equal(a.sources[0].sourceId, 's1');
  assert.deepEqual(a.sources.map((s) => s.publishedAt), [isoAgo(1), isoAgo(2)]);
  assert.equal(a.sparkline.length, 13);
  assert.equal(a.heatIndex, Math.round(a.heat * 100) / 10);
  assert.equal(a.latestAt, isoAgo(1));
  assert.equal(a.firstAt, isoAgo(2));
  const c = result.entries[2];
  assert.equal(c.trend, 'down');
  assert.equal(c.trendPct, -15.9);
});

test('buildHotList counts each source once per window but keeps window report counts', () => {
  const items = [
    hotItem('S', [evidence('s1', 1), evidence('s1', 3), evidence('s1', 50)])
  ];
  const [entry] = F.buildHotList(items, { nowMs: NOW }).entries;
  assert.equal(entry.sourceCount, 1);
  assert.equal(entry.reportCount, 2);
  assert.equal(entry.sources.length, 1);
  assert.equal(entry.sources[0].publishedAt, isoAgo(1));
  assert.equal(entry.heat, Math.round(Math.pow(0.5, 1 / 24) * 1000) / 1000);
  assert.equal(entry.sparkline[entry.sparkline.length - 1], entry.heat);
  assert.equal(entry.trend, 'up');
  assert.ok(entry.trendPct > 100);
});

test('buildHotList trend labels and badges follow the 6-hour comparison rules', () => {
  const items = [
    hotItem('newTwo', [evidence('a1', 1), evidence('a2', 2)]),
    hotItem('downTwo', [evidence('b1', 10), evidence('b2', 12)]),
    hotItem('flatRepeat', [evidence('c1', 10), evidence('c1', 5)]),
    hotItem('risingOne', [evidence('d1', 12), evidence('d1', 1)]),
    hotItem('surgeThree', [evidence('e1', 1), evidence('e2', 2), evidence('e3', 4)])
  ];
  const byId = new Map(F.buildHotList(items, { nowMs: NOW }).entries.map((e) => [e.id, e]));
  const newTwo = byId.get('newTwo');
  assert.equal(newTwo.trend, 'new');
  assert.deepEqual(newTwo.badges, ['new']);
  const downTwo = byId.get('downTwo');
  assert.equal(downTwo.trend, 'down');
  assert.equal(downTwo.trendPct, -15.9);
  assert.deepEqual(downTwo.badges, []);
  const flat = byId.get('flatRepeat');
  assert.equal(flat.trend, 'flat');
  assert.ok(flat.trendPct > -10 && flat.trendPct < 10);
  assert.equal(flat.sourceCount, 1);
  assert.equal(flat.reportCount, 2);
  assert.deepEqual(flat.badges, []);
  const rising = byId.get('risingOne');
  assert.equal(rising.trend, 'up');
  assert.ok(rising.trendPct > 15);
  assert.deepEqual(rising.badges, ['rising']);
  const surge = byId.get('surgeThree');
  assert.equal(surge.sourceCount, 3);
  assert.equal(surge.trend, 'new');
  assert.deepEqual(surge.badges, ['surge', 'new']);
  assert.equal(surge.latestAt, isoAgo(1));
  assert.equal(surge.firstAt, isoAgo(4));
});

test('buildHotList respects minSources, limit and invalid option fallbacks', () => {
  const items = [
    hotItem('single', [evidence('s1', 1)]),
    hotItem('double', [evidence('s1', 1), evidence('s2', 2)]),
    hotItem('triple', [evidence('s1', 1), evidence('s2', 2), evidence('s3', 3)])
  ];
  const onlyMulti = F.buildHotList(items, { nowMs: NOW, minSources: 2 });
  assert.deepEqual(onlyMulti.entries.map((e) => e.id), ['triple', 'double']);
  assert.equal(onlyMulti.entries[0].rank, 1);
  const limited = F.buildHotList(items, { nowMs: NOW, limit: 2 });
  assert.equal(limited.entries.length, 2);
  assert.deepEqual(limited.entries.map((e) => e.rank), [1, 2]);
  const fallback = F.buildHotList(items, { nowMs: NOW, windowHours: 0, halfLifeHours: -3, trendHours: 'x', sparklineHours: null, sparklineStepHours: 0, limit: 0, minSources: 0 });
  assert.equal(fallback.windowHours, 48);
  assert.equal(fallback.halfLifeHours, 24);
  assert.equal(fallback.trendHours, 6);
  assert.equal(fallback.limit, 10);
  assert.equal(fallback.entries.length, 3);
  const huge = F.buildHotList(items, { nowMs: NOW, limit: 9999 });
  assert.equal(huge.limit, 50);
});

test('buildHotList handles ties, missing evidence and window cutoff', () => {
  const items = [
    hotItem('b', [evidence('s1', 1)]),
    hotItem('a', [evidence('s1', 1)]),
    hotItem('edgeIn', [evidence('s1', 47)]),
    hotItem('edgeOut', [evidence('s1', 49)]),
    hotItem('bad', [{ sourceId: '', sourceName: '', publishedAt: 'not-a-date' }, { sourceId: 'x', publishedAt: isoAgo(1), sourceName: 'X' }])
  ];
  const result = F.buildHotList(items, { nowMs: NOW });
  assert.equal(result.entries.length, 4);
  assert.deepEqual(result.entries.map((e) => e.id).slice(0, 2), ['a', 'b']);
  const edgeIn = result.entries.find((e) => e.id === 'edgeIn');
  assert.equal(edgeIn.heat, Math.round(Math.pow(0.5, 47 / 24) * 1000) / 1000);
  assert.equal(result.entries.some((e) => e.id === 'edgeOut'), false);
  assert.equal(result.entries.some((e) => e.id === 'bad'), true);
});

test('buildHotList collapses channels of the same publisher into one source', () => {
  const items = [
    hotItem('multiChannel', [
      { sourceId: 'mydrivers_mobile', sourceName: '快科技·手机通讯', publisher: 'mydrivers', sourceType: 'media', publishedAt: isoAgo(1) },
      { sourceId: 'mydrivers_digital', sourceName: '快科技·家电数码', publisher: 'mydrivers', sourceType: 'media', publishedAt: isoAgo(3) }
    ]),
    hotItem('twoPublishers', [
      { sourceId: 'ithome', sourceName: 'IT之家', publisher: 'ithome', sourceType: 'media', publishedAt: isoAgo(1.5) },
      { sourceId: 'mydrivers_mobile', sourceName: '快科技·手机通讯', publisher: 'mydrivers', sourceType: 'media', publishedAt: isoAgo(2) }
    ])
  ];
  const byId = new Map(F.buildHotList(items, { nowMs: NOW }).entries.map((e) => [e.id, e]));
  const mc = byId.get('multiChannel');
  assert.equal(mc.sourceCount, 1);
  assert.equal(mc.reportCount, 2);
  assert.equal(mc.heat, Math.round(Math.pow(0.5, 1 / 24) * 1000) / 1000);
  assert.equal(mc.sources.length, 1);
  assert.equal(mc.sources[0].publisher, 'mydrivers');
  assert.equal(mc.sources[0].sourceId, 'mydrivers_mobile');
  const tp = byId.get('twoPublishers');
  assert.equal(tp.sourceCount, 2);
  assert.equal(tp.reportCount, 2);
  assert.deepEqual(tp.sources.map((s) => s.publisher), ['ithome', 'mydrivers']);
  const expected = Math.round((Math.pow(0.5, 1.5 / 24) + Math.pow(0.5, 2 / 24)) * 1000) / 1000;
  assert.equal(tp.heat, expected);
});
