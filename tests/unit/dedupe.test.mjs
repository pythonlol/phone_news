import test from 'node:test';
import assert from 'node:assert/strict';
import { compareReports, createCluster, findMatchingCluster, isSameStory, mergeCandidateIntoCluster, titleSimilarity, titleTokens } from '../../scripts/lib/dedupe.mjs';

function makeReport(over = {}) {
  const canonicalUrl = over.canonicalUrl || over.url || 'https://example.com/a/1';
  return {
    sourceId: 'ithome', sourceName: 'IT之家', sourceType: 'media', tier: 1,
    url: canonicalUrl, canonicalUrl, title: 'REDMI K90 系列正式发布，起售价 2599 元',
    publishedAt: '2026-12-28T06:10:00.000Z', ...over, canonicalUrl
  };
}

function makeCandidate(over = {}) {
  const title = over.title || 'REDMI K90 系列正式发布，起售价 2599 元';
  const report = over.report || makeReport({ title, canonicalUrl: over.url || 'https://example.com/a/1', publishedAt: over.publishedAt || '2026-12-28T06:10:00.000Z' });
  return {
    title, summary: 'REDMI K90 与 K90 Pro 正式发布。', primaryBrand: 'xiaomi', subBrand: 'REDMI', relatedBrands: [], product: '',
    category: 'launch', scope: 'product', trust: 'media', importance: 4, classification: { by: 'rule', version: 1 },
    ...over, report
  };
}

function makeCluster(over = {}) {
  return createCluster(makeCandidate(over), { nowIso: '2026-12-28T06:20:00.000Z' });
}

test('titleTokens folds aliases/boilerplate and titleSimilarity detects rewritten headlines', () => {
  assert.deepEqual([...titleTokens('REDMI K90 系列正式发布')], [...titleTokens('红米 K90 系列发布')]);
  const sim = titleSimilarity('REDMI K90 系列正式发布，起售价 2599 元', 'REDMI K90 系列发布：起售价 2599 元，今日开启预售');
  assert.ok(sim.inter >= 5);
  assert.ok(sim.ratio >= 0.45);
});

test('isSameStory requires same brand/category/product and similarity within the time window', () => {
  const a = makeCluster();
  const b = makeCandidate({ title: 'REDMI K90 系列发布：起售价 2599 元，今日开启预售', report: makeReport({ sourceId: 'mydrivers', sourceName: '快科技', canonicalUrl: 'https://example.com/b/1', title: 'REDMI K90 系列发布：起售价 2599 元，今日开启预售', publishedAt: '2026-12-28T06:30:00.000Z' }) });
  assert.equal(isSameStory(a, b), true);
  assert.equal(isSameStory(a, { ...b, category: 'sale' }), false);
  assert.equal(isSameStory(a, { ...b, primaryBrand: 'huawei' }), false);
  assert.equal(isSameStory({ ...a, product: 'REDMI K90' }, { ...b, product: 'REDMI K90 Pro' }), false);
  assert.equal(isSameStory({ ...a, product: 'REDMI K90' }, { ...b, product: 'REDMI K90' }), true);
  assert.equal(isSameStory(a, { ...b, publishedAt: '2026-12-31T07:00:00.000Z' }), false);
});

test('isSameStory refuses short boilerplate-only titles', () => {
  const shortA = { title: '新品正式发布', primaryBrand: 'xiaomi', category: 'launch', publishedAt: '2026-12-28T06:00:00.000Z' };
  const shortB = { title: '新品正式发布', primaryBrand: 'xiaomi', category: 'launch', publishedAt: '2026-12-28T07:00:00.000Z' };
  assert.equal(isSameStory(shortA, shortB), false);
});

test('findMatchingCluster matches URL first, then exact title, then fuzzy story', () => {
  const cluster = makeCluster();
  const byUrl = findMatchingCluster([cluster], makeCandidate({ title: '完全不同的标题', category: 'sale', report: makeReport({ canonicalUrl: cluster.reports[0].canonicalUrl, url: cluster.reports[0].canonicalUrl }) }));
  assert.equal(byUrl, cluster);
  const exact = findMatchingCluster([cluster], makeCandidate({ title: cluster.title, report: makeReport({ sourceId: 'other', canonicalUrl: 'https://example.com/exact' }) }));
  assert.equal(exact, cluster);
  const fuzzy = findMatchingCluster([cluster], makeCandidate({ title: 'REDMI K90 系列发布：起售价 2599 元，今日开启预售', report: makeReport({ sourceId: 'other', canonicalUrl: 'https://example.com/fuzzy', publishedAt: '2026-12-28T06:40:00.000Z' }) }));
  assert.equal(fuzzy, cluster);
  const tooLate = findMatchingCluster([cluster], makeCandidate({ title: 'REDMI K90 系列发布：起售价 2599 元，今日开启预售', report: makeReport({ sourceId: 'other', canonicalUrl: 'https://example.com/late', publishedAt: '2026-12-31T08:00:00.000Z' }) }));
  assert.equal(tooLate, null);
});

test('merge dedupes by URL/source and keeps the cluster id stable', () => {
  const cluster = makeCluster();
  const id = cluster.id;
  const second = makeCandidate({ report: makeReport({ sourceId: 'mydrivers', sourceName: '快科技', tier: 2, canonicalUrl: 'https://example.com/b/1', title: 'REDMI K90 系列发布：起售价 2599 元，今日开启预售', publishedAt: '2026-12-28T06:30:00.000Z' }) });
  const merged = mergeCandidateIntoCluster(cluster, second, { maxReports: 10 });
  assert.deepEqual(merged, { changed: true, leaderChanged: false });
  assert.equal(cluster.reports.length, 2);
  assert.equal(cluster.leaderUrl, 'https://example.com/a/1');
  assert.equal(cluster.id, id);
  assert.equal(cluster.importance, 4);
  assert.equal(mergeCandidateIntoCluster(cluster, second).changed, false);
  assert.equal(cluster.reports.length, 2);
  const sameUrl = makeCandidate({ report: makeReport({ sourceId: 'another', canonicalUrl: 'https://example.com/a/1' }) });
  assert.equal(mergeCandidateIntoCluster(cluster, sameUrl).changed, false);
  const sameSourceDifferentUrl = makeCandidate({ report: makeReport({ sourceId: 'ithome', canonicalUrl: 'https://example.com/a/other' }) });
  assert.equal(mergeCandidateIntoCluster(cluster, sameSourceDifferentUrl).changed, false);
});

test('a later official report replaces the leader but keeps cluster id and all reports', () => {
  const cluster = makeCluster({
    title: '荣耀 Magic9 系列正式发布，起售价 4499 元', primaryBrand: 'honor', subBrand: 'Magic',
    report: makeReport({ sourceId: 'mydrivers_mobile', sourceName: '快科技·手机通讯', tier: 1, canonicalUrl: 'https://example.com/media/magic9', title: '荣耀 Magic9 系列正式发布，起售价 4499 元', publishedAt: '2026-12-28T03:00:00.000Z' })
  });
  const id = cluster.id;
  const official = makeCandidate({
    title: '荣耀 Magic9 系列正式发布：搭载新一代青海湖电池，起售价 4499 元', primaryBrand: 'honor', subBrand: 'Magic', trust: 'official', summary: '官方摘要',
    report: makeReport({ sourceId: 'honor_news', sourceName: '荣耀官网·新闻', sourceType: 'official', tier: 1, canonicalUrl: 'https://example.com/official/magic9', title: '荣耀 Magic9 系列正式发布：搭载新一代青海湖电池，起售价 4499 元', publishedAt: '2026-12-28T03:30:00.000Z' })
  });
  const res = mergeCandidateIntoCluster(cluster, official, { maxReports: 10 });
  assert.deepEqual(res, { changed: true, leaderChanged: true });
  assert.equal(cluster.id, id);
  assert.equal(cluster.leaderUrl, 'https://example.com/official/magic9');
  assert.equal(cluster.title, official.title);
  assert.equal(cluster.summary, '官方摘要');
  assert.equal(cluster.trust, 'official');
  assert.equal(cluster.publishedAt, '2026-12-28T03:30:00.000Z');
  assert.equal(cluster.reports.length, 2);
  assert.equal(cluster.reports[0].sourceId, 'honor_news');
  assert.equal(compareReports(cluster.reports[0], cluster.reports[1]) < 0, true);
});

test('reports are capped after sorting by source authority', () => {
  const cluster = makeCluster();
  for (let i = 2; i <= 6; i++) {
    const c = makeCandidate({ report: makeReport({ sourceId: 's' + i, sourceName: '来源' + i, tier: 2, canonicalUrl: 'https://example.com/p/' + i, title: cluster.title, publishedAt: '2026-12-28T06:' + String(10 + i).padStart(2, '0') + ':00.000Z' }) });
    mergeCandidateIntoCluster(cluster, c, { maxReports: 3 });
  }
  assert.equal(cluster.reports.length, 3);
  assert.equal(cluster.reports[0].sourceId, 'ithome');
});
