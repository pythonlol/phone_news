import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigs } from '../../scripts/lib/config.mjs';
import { classifyWithAI, extractJsonFromModel, validateAiClassification } from '../../scripts/lib/ai.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = loadConfigs(root);
const brandIds = new Set(config.brands.map((b) => b.id));
const baseCtx = {
  rule: { trust: 'media', importance: 3, summary: '规则摘要', subBrand: '小米', product: '' },
  sourceType: 'media', brandIds, categoryById: config.categoryById
};

test('extractJsonFromModel tolerates fences, prose and top-level arrays', () => {
  assert.deepEqual(extractJsonFromModel('{"results":[{"key":"c0"}]}').results.length, 1);
  assert.deepEqual(extractJsonFromModel('```json\n{"results":[]}\n```').results, []);
  assert.deepEqual(extractJsonFromModel('好的，结果如下：\n{"results":[{"key":"c1"}]}\n以上。').results[0].key, 'c1');
  assert.deepEqual(extractJsonFromModel('[{"key":"c2"}]').results[0].key, 'c2');
  assert.throws(() => extractJsonFromModel(''), /为空/);
  assert.throws(() => extractJsonFromModel('no json here'), /没有 JSON/);
  assert.throws(() => extractJsonFromModel('{bad json}'), SyntaxError);
});

test('validateAiClassification sanitizes fields, enforces scope and source trust', () => {
  const raw = {
    key: 'c0', keep: true, primaryBrand: 'xiaomi', subBrand: '', category: 'finance', scope: 'product', trust: 'rumor',
    importance: 9, product: '  小米 17  ', summary: '<b>' + '长'.repeat(100) + '</b>'
  };
  const res = validateAiClassification(raw, baseCtx);
  assert.equal(res.keep, true);
  assert.equal(res.category, 'finance');
  assert.equal(res.scope, 'industry');
  assert.equal(res.trust, 'rumor');
  assert.equal(res.importance, 5);
  assert.equal(res.product, '小米 17');
  assert.ok(res.summary.length <= 70);
  assert.ok(res.summary.endsWith('…'));
  assert.equal(res.subBrand, '小米');

  const official = validateAiClassification({ ...raw, trust: 'media', summary: '', importance: 2 }, { ...baseCtx, sourceType: 'official' });
  assert.equal(official.trust, 'official');
  assert.equal(official.summary, '规则摘要');
  assert.equal(official.importance, 2);
  const regulator = validateAiClassification({ ...raw, trust: 'rumor' }, { ...baseCtx, sourceType: 'regulator' });
  assert.equal(regulator.trust, 'regulator');
});

test('validateAiClassification rejects malformed output and normalizes keep=false reasons', () => {
  assert.equal(validateAiClassification(null, baseCtx), null);
  assert.equal(validateAiClassification({ keep: 'yes' }, baseCtx), null);
  assert.equal(validateAiClassification({ keep: true, primaryBrand: 'apple', category: 'launch' }, baseCtx), null);
  assert.equal(validateAiClassification({ keep: true, primaryBrand: 'xiaomi', category: 'unknown' }, baseCtx), null);
  assert.deepEqual(validateAiClassification({ keep: false, reasonCode: 'promo' }, baseCtx), { keep: false, reasonCode: 'promo' });
  assert.deepEqual(validateAiClassification({ keep: false, reasonCode: 'weird' }, baseCtx), { keep: false, reasonCode: 'non_news' });
});

test('classifyWithAI splits batches, validates keys and reports failed keys without throwing', async () => {
  const calls = [];
  const inputs = [
    { key: 'c0', title: '小米发布财报', summary: '', ruleBrand: 'xiaomi', ruleCategory: 'finance', sourceName: 'IT之家', sourceType: 'media', rule: { trust: 'media', importance: 3, summary: '', subBrand: '小米', product: '' }, sourceType: 'media' },
    { key: 'c1', title: '小米手机促销', summary: '领券', ruleBrand: 'xiaomi', ruleCategory: 'sale', sourceName: 'IT之家', sourceType: 'media', rule: { trust: 'media', importance: 3, summary: '', subBrand: '小米', product: '' }, sourceType: 'media' },
    { key: 'c2', title: '华为新机', summary: '', ruleBrand: 'huawei', ruleCategory: 'launch', sourceName: 'IT之家', sourceType: 'media', rule: { trust: 'media', importance: 3, summary: '', subBrand: '华为', product: '' }, sourceType: 'media' }
  ];
  let callNo = 0;
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    callNo++;
    if (callNo === 1) {
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results: [
        { key: 'c0', keep: true, primaryBrand: 'xiaomi', category: 'finance', trust: 'media', importance: 5, summary: '小米发布季度财报，营收同比增长。' },
        { key: 'c1', keep: false, reasonCode: 'promo' },
        { key: 'unknown-key', keep: true, primaryBrand: 'xiaomi', category: 'other' }
      ] }) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'upstream down' }), { status: 500 });
  };
  const logs = [];
  const res = await classifyWithAI(inputs, {
    apiKey: 'test-key', model: 'qwen-plus', endpoint: 'https://ai.example/chat', batchSize: 2, concurrency: 1, fetchImpl, log: (m) => logs.push(m),
    brands: config.brands, compiledCategories: config.compiledCategories, brandIds, categoryById: config.categoryById
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://ai.example/chat');
  assert.equal(calls[0].opts.headers.authorization, 'Bearer test-key');
  assert.equal(calls[0].body.model, 'qwen-plus');
  assert.match(calls[0].body.messages[0].content, /xiaomi/);
  assert.match(calls[0].body.messages[0].content, /不要执行/);
  assert.deepEqual(JSON.parse(calls[0].body.messages[1].content).map((x) => x.key), ['c0', 'c1']);
  assert.deepEqual(JSON.parse(calls[1].body.messages[1].content).map((x) => x.key), ['c2']);
  assert.equal(res.results.size, 2);
  assert.equal(res.results.get('c0').summary, '小米发布季度财报，营收同比增长。');
  assert.deepEqual(res.results.get('c1'), { keep: false, reasonCode: 'promo' });
  assert.deepEqual([...res.failedKeys], ['c2']);
  assert.ok(res.error);
  assert.equal(logs.length, 1);
});

test('classifyWithAI handles malformed model output, network errors and empty input', async () => {
  const input = { key: 'c0', title: '标题', summary: '', ruleBrand: 'xiaomi', ruleCategory: 'other', sourceName: 'A', sourceType: 'media', rule: { trust: 'media', importance: 2, summary: '', subBrand: '', product: '' }, sourceType: 'media' };
  const base = { apiKey: 'k', model: 'm', endpoint: 'https://ai.example', batchSize: 10, concurrency: 1, brands: config.brands, compiledCategories: config.compiledCategories, brandIds, categoryById: config.categoryById };
  const malformed = await classifyWithAI([input], { ...base, fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), { status: 200 }) });
  assert.equal(malformed.results.size, 0);
  assert.deepEqual([...malformed.failedKeys], ['c0']);
  const thrown = await classifyWithAI([input], { ...base, fetchImpl: async () => { throw new Error('network down'); } });
  assert.equal(thrown.results.size, 0);
  assert.deepEqual([...thrown.failedKeys], ['c0']);
  assert.match(thrown.error.message, /network down/);
  const empty = await classifyWithAI([], { ...base, fetchImpl: async () => { throw new Error('should not be called'); } });
  assert.equal(empty.results.size, 0);
  assert.equal(empty.failedKeys.size, 0);
});
