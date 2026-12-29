import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigs } from '../../scripts/lib/config.mjs';
import { parseHtmlSource } from '../../scripts/lib/html-source.mjs';
import { toSimplifiedChinese } from '../../scripts/lib/normalize.mjs';
import { matchBrands } from '../../scripts/lib/brands.mjs';
import { assignTrust, classifyCategory } from '../../scripts/lib/categories.mjs';
import { evaluateRelevance } from '../../scripts/lib/relevance.mjs';
import { applyCuration, emptyCuration, loadCuration } from '../../scripts/lib/curation.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = loadConfigs(root);
const sourceById = new Map(config.sources.map((s) => [s.id, s]));

function makeRealmeAutoItem() {
  const source = sourceById.get('realme_news');
  const html = fs.readFileSync(path.join(root, 'tests', 'fixtures', 'html', 'realme-news.html'), 'utf8');
  const raw = parseHtmlSource(html, source)[0];
  const title = toSimplifiedChinese(raw.title);
  const report = {
    sourceId: source.id, sourceName: source.name, sourceType: source.sourceType, tier: source.tier,
    url: raw.link, canonicalUrl: raw.link, title, publishedAt: raw.date
  };
  return {
    id: 'realme-auto-1', primaryBrand: 'realme', subBrand: 'realme', relatedBrands: [],
    title, summary: '', product: '', category: 'launch', scope: 'product', trust: 'official', importance: 4,
    reports: [report], leaderUrl: raw.link, publishedAt: raw.date, firstSeenAt: raw.date,
    classification: { by: 'rule', version: 1 }, origin: 'auto'
  };
}

test('source registry includes the first batch with expected adapters and tiers', () => {
  const enabled = config.sources.filter((s) => s.enabled);
  assert.equal(enabled.length, 12);
  const realme = sourceById.get('realme_news');
  assert.equal(realme.enabled, true);
  assert.equal(realme.sourceType, 'official');
  assert.equal(realme.brand, 'realme');
  assert.equal(realme.tier, 1);
  assert.equal(realme.adapter, 'html');
  assert.equal(realme.convertTraditional, true);
  assert.equal(realme.lookbackDays, 14);
  assert.equal(realme.url, 'https://www.realme.com/tw/brand/newsroom');
  assert.equal(realme.parse.itemSelector, '.newsroom-item');
  assert.equal(realme.parse.dateAttr, 'data-date');

  const tmtpost = sourceById.get('tmtpost');
  assert.equal(tmtpost.enabled, true);
  assert.equal(tmtpost.sourceType, 'media');
  assert.equal(tmtpost.tier, 2);
  assert.equal(tmtpost.adapter, 'rss');
  assert.equal(tmtpost.url, 'https://www.tmtpost.com/rss');

  const industry = sourceById.get('mydrivers_industry');
  assert.equal(industry.enabled, true);
  assert.equal(industry.sourceType, 'media');
  assert.equal(industry.tier, 2);
  assert.equal(industry.adapter, 'rss');
  assert.equal(industry.url, 'https://rss.mydrivers.com/Rss.aspx?cid=9');

  assert.equal(config.sources.filter((s) => !s.enabled).length, 4);
  assert.equal(new Set(config.sources.map((s) => s.id)).size, config.sources.length);
  assert.equal(sourceById.get('mydrivers_mobile').publisher, 'mydrivers');
  assert.equal(sourceById.get('mydrivers_digital').publisher, 'mydrivers');
  assert.equal(sourceById.get('mydrivers_industry').publisher, 'mydrivers');
  assert.equal(sourceById.get('ithome').publisher, 'ithome');
  assert.equal(config.sourceById.get('mydrivers_industry').publisher, 'mydrivers');
});

test('realme fixture converts to Simplified Chinese and passes brand/category/relevance rules', () => {
  const source = sourceById.get('realme_news');
  const html = fs.readFileSync(path.join(root, 'tests', 'fixtures', 'html', 'realme-news.html'), 'utf8');
  const items = parseHtmlSource(html, source);
  assert.equal(items.length, 3);
  const converted = toSimplifiedChinese(items[0].title);
  assert.equal(converted, 'realme 17 Ultra 外观首度亮相 旗舰战力蓄势待发！ 首搭自研游戏技术「AceFPS」强势突破 185 FPS 大关');
  for (const traditional of ['外觀', '旗艦', '遊戲', '技術', '強勢', '大關']) assert.equal(converted.includes(traditional), false);

  const matched = matchBrands(converted, '', config.compiledBrands);
  assert.equal(matched.primaryBrand, 'realme');
  const cat = classifyCategory({ title: converted, summary: '' }, config.compiledCategories, { isOfficial: true });
  assert.equal(cat.id, 'launch');
  assert.equal(cat.scope, 'product');
  const trust = assignTrust({ sourceType: 'official', title: converted, summary: '', categoryId: cat.id });
  assert.equal(trust, 'official');
  const rel = evaluateRelevance({ title: converted, summary: '', primaryBrand: 'realme', category: cat.id, trust, sourceType: 'official' });
  assert.equal(rel.keep, true);
});

test('realme auto item merges with the existing manual seed by canonical URL without duplication', () => {
  const auto = makeRealmeAutoItem();
  const curation = loadCuration(path.join(root, 'data', 'curation.json'), { brands: config.brands, categories: config.categories }, { allowMissing: false });
  assert.equal(curation.manual.some((m) => m.url === auto.leaderUrl), true);
  const merged = applyCuration([auto], curation, { now: new Date('2026-12-28T08:00:00.000Z') });
  const realmeItems = merged.filter((it) => it.primaryBrand === 'realme');
  assert.equal(realmeItems.length, 1, 'manual seed and auto item with the same URL must not duplicate');
  assert.equal(realmeItems[0].isManual, true);
  assert.equal(realmeItems[0].origin, 'manual');
  assert.equal(realmeItems[0].reports.length, 1);
  assert.equal(realmeItems[0].alsoReportedBy.length, 0);
  assert.equal(realmeItems[0].title, 'realme 17 Ultra 外观首度亮相，首搭自研 AceFPS 游戏技术');

  const autoOnly = applyCuration([auto], emptyCuration(), { now: new Date('2026-12-28T08:00:00.000Z') });
  assert.equal(autoOnly.length, 1);
  assert.equal(autoOnly[0].isManual, false);
  assert.equal(autoOnly[0].origin, 'auto');
  assert.equal(autoOnly[0].title, auto.title);
  assert.equal(autoOnly[0].reports.length, 1);
});
