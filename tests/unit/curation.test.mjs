import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigs } from '../../scripts/lib/config.mjs';
import { CurationError, applyCuration, emptyCuration, validateCuration } from '../../scripts/lib/curation.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = loadConfigs(root);
const ctx = { brands: config.brands, categories: config.categories };
const NOW = new Date('2026-12-28T08:00:00.000Z');

function makeAuto(over = {}) {
  const url = over.url || 'https://example.com/a';
  const publishedAt = over.publishedAt || '2026-12-28T06:00:00.000Z';
  const reports = over.reports || [{ sourceId: 'ithome', sourceName: 'IT之家', sourceType: 'media', tier: 1, url, canonicalUrl: url, title: 'REDMI K90 系列正式发布', publishedAt }];
  return {
    id: over.id || 'auto1', primaryBrand: 'xiaomi', subBrand: 'REDMI', relatedBrands: [], title: 'REDMI K90 系列正式发布',
    summary: '自动摘要', product: '', category: 'launch', scope: 'product', trust: 'media', importance: 3,
    reports, leaderUrl: over.leaderUrl || reports[0].canonicalUrl, publishedAt, firstSeenAt: publishedAt,
    classification: { by: 'rule', version: 1 }, origin: 'auto', ...over
  };
}

function manualEntry(over = {}) {
  return {
    id: 'manual-2026-12-28-01', url: 'https://example.com/manual/1', title: '华为发布新一代折叠屏手机', summary: '官方公告摘要。',
    sourceName: '华为官网', sourceType: 'official', publishedAt: '2026-12-28T08:00:00+08:00',
    primaryBrand: 'huawei', subBrand: 'Mate', category: 'launch', trust: 'official', product: 'HUAWEI Mate X', ...over
  };
}

test('validateCuration accepts empty and full valid fixtures and canonicalizes URLs', () => {
  const empty = validateCuration({ version: 1, pins: [], hidden: [], overrides: [], manual: [] }, ctx);
  assert.deepEqual(empty, emptyCuration());
  const valid = validateCuration({
    version: 1,
    pins: [{ url: 'https://example.com/a?utm_source=test#x', note: ' 本周焦点 ', until: '2027-01-15' }],
    hidden: [{ url: 'https://example.com/hidden', reason: '广告' }],
    overrides: [{ url: 'https://example.com/b', title: '修正标题', category: 'software', importance: 5 }],
    manual: [manualEntry()]
  }, ctx);
  assert.equal(valid.pins[0].url, 'https://example.com/a');
  assert.equal(valid.pins[0].note, '本周焦点');
  assert.ok(valid.pins[0].until);
  assert.equal(valid.overrides[0].scope, 'product');
  assert.equal(valid.manual[0].primaryBrand, 'huawei');
  assert.equal(valid.manual[0].scope, 'product');
  assert.equal(valid.manual[0].trust, 'official');
  assert.equal(valid.manual[0].importance, 3);
});

test('validateCuration reports structured errors for invalid entries', () => {
  const cases = [
    [null, /根节点/],
    [{ version: 2 }, /version/],
    [{ version: 1, pins: {} }, /pins 必须是数组/],
    [{ version: 1, pins: [{ url: 'javascript:alert(1)' }] }, /pins\[0\]\.url/],
    [{ version: 1, pins: [{ url: 'https://example.com/a', until: 'not-a-date' }] }, /until/],
    [{ version: 1, overrides: [{ url: 'https://example.com/a', primaryBrand: 'apple' }] }, /primaryBrand/],
    [{ version: 1, overrides: [{ url: 'https://example.com/a', category: 'finance', scope: 'product' }] }, /scope 必须是 industry/],
    [{ version: 1, overrides: [{ url: 'https://example.com/a', importance: 9 }] }, /importance/],
    [{ version: 1, overrides: [{ url: 'https://example.com/a', trust: 'trusted' }] }, /trust/],
    [{ version: 1, manual: [manualEntry({ id: 'bad-id' })] }, /manual\[0\]\.id/],
    [{ version: 1, manual: [manualEntry(), manualEntry()] }, /id 重复/],
    [{ version: 1, manual: [manualEntry({ url: 'ftp://example.com/x' })] }, /manual\[0\]\.url/],
    [{ version: 1, manual: [manualEntry({ primaryBrand: 'apple' })] }, /primaryBrand/],
    [{ version: 1, manual: [manualEntry({ publishedAt: 'bad' })] }, /publishedAt/],
    [{ version: 1, manual: [manualEntry({ sourceType: 'official', trust: 'media' })] }, /trust 必须为 official/],
    [{ version: 1, manual: [manualEntry({ sourceType: 'media', trust: 'official' })] }, /trust 只能是 media 或 rumor/],
    [{ version: 1, manual: [manualEntry({ category: 'finance', scope: 'product' })] }, /scope 必须是 industry/],
    [{ version: 1, manual: [manualEntry({ relatedBrands: ['unknown'] })] }, /relatedBrands/]
  ];
  for (const [raw, pattern] of cases) {
    assert.throws(() => validateCuration(raw, ctx), (err) => err instanceof CurationError && pattern.test(err.message));
  }
});

test('applyCuration applies pin/override/hidden layers without mutating stored items', () => {
  const itemA = makeAuto({
    id: 'autoA', url: 'https://example.com/a', title: 'A 原标题',
    reports: [
      { sourceId: 'ithome', sourceName: 'IT之家', sourceType: 'media', tier: 1, url: 'https://example.com/a', canonicalUrl: 'https://example.com/a', title: 'A 原标题', publishedAt: '2026-12-28T06:00:00.000Z' },
      { sourceId: 'mydrivers', sourceName: '快科技', sourceType: 'media', tier: 2, url: 'https://example.com/a2', canonicalUrl: 'https://example.com/a2', title: 'A 转载', publishedAt: '2026-12-28T06:10:00.000Z' }
    ]
  });
  const itemB = makeAuto({ id: 'autoB', url: 'https://example.com/b', title: 'B 将被隐藏' });
  const itemC = makeAuto({ id: 'autoC', url: 'https://example.com/c', title: 'C 正常' });
  const curation = validateCuration({
    version: 1,
    pins: [
      { url: 'https://example.com/a2', note: '从转载链接置顶' },
      { url: 'https://example.com/c', note: '第二条置顶', until: '2026-12-29T00:00:00.000Z' }
    ],
    hidden: [{ url: 'https://example.com/b', reason: '不相关' }],
    overrides: [
      { url: 'https://example.com/a2', title: 'A 人工标题', summary: 'A 人工摘要', category: 'software', importance: 5 },
      { url: 'https://example.com/a', product: 'REDMI K90' }
    ],
    manual: []
  }, ctx);
  const snapshot = JSON.stringify(itemA.reports);
  const out = applyCuration([itemA, itemB, itemC], curation, { now: NOW });
  assert.deepEqual(out.map((x) => x.id).sort(), ['autoA', 'autoC']);
  const a = out.find((x) => x.id === 'autoA');
  assert.equal(a.title, 'A 人工标题');
  assert.equal(a.summary, 'A 人工摘要');
  assert.equal(a.category, 'software');
  assert.equal(a.scope, 'product');
  assert.equal(a.importance, 5);
  assert.equal(a.product, 'REDMI K90');
  assert.equal(a.pinned, true);
  assert.equal(a.pinNote, '从转载链接置顶');
  assert.equal(a.pinOrder, 0);
  assert.equal(a.alsoReportedBy.length, 1);
  assert.equal(a.alsoReportedBy[0].sourceName, '快科技');
  assert.equal(JSON.stringify(itemA.reports), snapshot);
  assert.equal(itemA.title, 'A 原标题');
  const c = out.find((x) => x.id === 'autoC');
  assert.equal(c.pinned, true);
  assert.equal(c.pinOrder, 1);
  assert.equal(JSON.stringify(applyCuration([itemA, itemB, itemC], emptyCuration(), { now: NOW }).map((x) => x.id)), JSON.stringify(['autoA', 'autoB', 'autoC']));
});

test('hidden wins over pins and overrides, and expired pins are ignored', () => {
  const item = makeAuto({ id: 'autoA' });
  const curation = validateCuration({
    version: 1,
    pins: [
      { url: 'https://example.com/a', note: '过期置顶', until: '2026-12-27T00:00:00.000Z' },
      { url: 'https://example.com/a', note: '有效置顶', until: '2026-12-29T00:00:00.000Z' }
    ],
    hidden: [], overrides: [], manual: []
  }, ctx);
  const pinned = applyCuration([item], curation, { now: NOW })[0];
  assert.equal(pinned.pinNote, '有效置顶');
  assert.equal(pinned.pinOrder, 1);

  const expiredOnly = validateCuration({ version: 1, pins: [{ url: 'https://example.com/a', until: '2026-12-27T00:00:00.000Z' }], hidden: [], overrides: [], manual: [] }, ctx);
  const notPinned = applyCuration([item], expiredOnly, { now: NOW })[0];
  assert.equal(notPinned.pinned, false);

  const hiddenCuration = validateCuration({
    version: 1, pins: [{ url: 'https://example.com/a', note: '仍应隐藏' }], hidden: [{ url: 'https://example.com/a' }],
    overrides: [{ url: 'https://example.com/a', title: '覆盖标题' }], manual: []
  }, ctx);
  assert.deepEqual(applyCuration([item], hiddenCuration, { now: NOW }), []);
});

test('manual entries merge with matching auto URL and override fields without duplication', () => {
  const auto = makeAuto({
    id: 'autoA', url: 'https://example.com/a', title: '自动标题',
    reports: [
      { sourceId: 'ithome', sourceName: 'IT之家', sourceType: 'media', tier: 1, url: 'https://example.com/a', canonicalUrl: 'https://example.com/a', title: '自动标题', publishedAt: '2026-12-28T06:00:00.000Z' },
      { sourceId: 'vivo', sourceName: 'vivo 新闻中心', sourceType: 'official', tier: 1, url: 'https://example.com/a-official', canonicalUrl: 'https://example.com/a-official', title: '官方标题', publishedAt: '2026-12-28T05:00:00.000Z' }
    ]
  });
  const curation = validateCuration({
    version: 1,
    manual: [
      manualEntry({ id: 'manual-match', url: 'https://example.com/a-official', title: '人工标题', summary: '人工摘要', primaryBrand: 'xiaomi', subBrand: 'REDMI', category: 'launch', trust: 'official', importance: 5, product: 'REDMI K90' }),
      manualEntry({ id: 'manual-standalone', url: 'https://example.com/standalone' })
    ]
  }, ctx);
  const out = applyCuration([auto], curation, { now: NOW });
  assert.equal(out.length, 2);
  const merged = out.find((x) => x.id === 'autoA');
  const standalone = out.find((x) => x.id === 'manual-standalone');
  assert.ok(merged && standalone);
  assert.equal(merged.title, '人工标题');
  assert.equal(merged.isManual, true);
  assert.equal(merged.origin, 'manual');
  assert.equal(merged.reports.length, 2);
  assert.equal(merged.alsoReportedBy.length, 1);
  assert.equal(merged.alsoReportedBy[0].sourceName, 'IT之家');
  assert.equal(standalone.title, '华为发布新一代折叠屏手机');
  assert.equal(standalone.isManual, true);
  assert.equal(standalone.reports.length, 1);
  assert.equal(standalone.alsoReportedBy.length, 0);
  assert.equal(standalone.publishedAt, '2026-12-28T00:00:00.000Z');
  assert.equal(applyCuration([auto], emptyCuration(), { now: NOW }).length, 1);
});
