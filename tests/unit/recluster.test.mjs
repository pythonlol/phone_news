import test from 'node:test';
import assert from 'node:assert/strict';
import { createCluster } from '../../scripts/lib/dedupe.mjs';
import { enrichReportPublishers, reclusterShardMap } from '../../scripts/lib/recluster.mjs';

function makeItem(over) {
  const report = {
    sourceId: 'ithome', sourceName: 'IT之家', sourceType: 'media', tier: 1,
    url: over.url, canonicalUrl: over.url, title: over.title, publishedAt: over.publishedAt
  };
  return createCluster({
    title: over.title, summary: '', primaryBrand: over.primaryBrand || 'huawei', subBrand: over.subBrand || 'nova',
    relatedBrands: [], product: '', category: over.category || 'launch', scope: 'product',
    trust: over.trust || 'media', importance: over.importance || 3,
    classification: { by: 'rule', version: 1 }, report
  }, { nowIso: over.publishedAt });
}

test('reclusterShardMap enriches publishers and merges existing cross-category duplicates', () => {
  const shard = { month: '2026-12', items: [] };
  const preheat = makeItem({
    title: '华为 nova 17 手机四款配色揭晓：纯色、渐变都有，主打“肆意出彩”', category: 'preheat',
    url: 'https://example.com/nova-preheat', publishedAt: '2026-12-29T01:22:14.000Z'
  });
  const launch = makeItem({
    title: '华为nova 17外观揭晓！四款配色亮相：全新幻彩渐变色吸睛', category: 'launch',
    url: 'https://example.com/nova-launch', publishedAt: '2026-12-29T01:25:34.000Z'
  });
  launch.reports[0].sourceId = 'mydrivers_mobile';
  launch.reports[0].sourceName = '快科技·手机通讯';
  const unrelated = makeItem({
    title: '华为 Mate 100 外观曝光：居中大圆镜组', category: 'launch',
    url: 'https://example.com/mate100', publishedAt: '2026-12-28T08:00:00.000Z'
  });
  shard.items = [launch, preheat, unrelated];
  const map = new Map([['2026-12', shard]]);
  // Source-registry objects as well as string maps are accepted; non-string legacy values are repaired.
  launch.reports[0].publisher = { id: 'mydrivers_mobile', publisher: 'mydrivers' };
  const publishers = new Map([['ithome', { id: 'ithome', publisher: 'ithome' }], ['mydrivers_mobile', { id: 'mydrivers_mobile', publisher: 'mydrivers' }]]);
  assert.equal(enrichReportPublishers(shard.items, publishers), 3);
  assert.equal(launch.reports[0].publisher, 'mydrivers');
  assert.equal(preheat.reports[0].publisher, 'ithome');

  const res = reclusterShardMap(map, { windowHours: 72, maxReports: 10 });
  assert.equal(res.merged, 1);
  assert.equal(res.kept, 2);
  assert.equal(shard.items.length, 2);
  const merged = shard.items.find((i) => i.id === preheat.id);
  assert.ok(merged);
  assert.equal(shard.items.some((i) => i.id === launch.id), false);
  assert.equal(merged.reports.length, 2);
  assert.deepEqual(merged.reports.map((r) => r.publisher).sort(), ['ithome', 'mydrivers']);
  assert.equal(shard.items.some((i) => i.id === unrelated.id), true);
});

test('reclusterShardMap promotes an official leader but keeps the older cluster id', () => {
  const shard = { month: '2026-12', items: [] };
  const media = makeItem({
    title: '荣耀 Magic9 系列正式发布，起售价 4499 元', primaryBrand: 'honor', subBrand: 'Magic', category: 'launch',
    url: 'https://example.com/media-magic9', publishedAt: '2026-12-28T03:00:00.000Z'
  });
  const official = makeItem({
    title: '荣耀 Magic9 系列正式发布：搭载新一代青海湖电池，起售价 4499 元', primaryBrand: 'honor', subBrand: 'Magic', category: 'launch',
    trust: 'official', url: 'https://example.com/official-magic9', publishedAt: '2026-12-28T03:30:00.000Z'
  });
  official.reports[0].sourceId = 'honor_news';
  official.reports[0].sourceType = 'official';
  shard.items = [media, official];
  const map = new Map([['2026-12', shard]]);
  enrichReportPublishers(shard.items, new Map([['honor_news', 'honor']]));
  const res = reclusterShardMap(map);
  assert.equal(res.merged, 1);
  assert.equal(shard.items.length, 1);
  const merged = shard.items[0];
  assert.equal(merged.id, media.id);
  assert.equal(merged.trust, 'official');
  assert.equal(merged.leaderUrl, 'https://example.com/official-magic9');
  assert.equal(merged.reports[0].sourceId, 'honor_news');
});
