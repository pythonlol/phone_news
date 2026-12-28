const LEAK_RE = /爆料|消息称|据传|传闻|曝光|渲染图|实拍图|泄露|偷跑|或将|有望|预测|前瞻|疑似|现身/;

const cache = new WeakMap();

export function compileCategories(categories) {
  if (cache.has(categories)) return cache.get(categories);
  const compiled = [...categories]
    .sort((a, b) => (a.priority || 99) - (b.priority || 99))
    .map((c) => ({
      ...c,
      _patterns: (c.patterns || []).map((p) => new RegExp(p, 'i')),
      _requiresContext: (c.requiresContext || []).map((p) => new RegExp(p, 'i'))
    }));
  cache.set(categories, compiled);
  return compiled;
}

export function categoryMap(compiledCategories) {
  return new Map(compiledCategories.map((c) => [c.id, c]));
}

export function classifyCategory({ title, summary = '' }, compiledCategories, { isOfficial = false } = {}) {
  const text = (title || '') + ' ' + (summary || '');
  const other = compiledCategories.find((c) => c.id === 'other') || compiledCategories[compiledCategories.length - 1];
  for (const c of compiledCategories) {
    if (c.id === 'leak' && isOfficial) continue;
    if (!c._patterns.length) continue;
    if (!c._patterns.some((re) => re.test(text))) continue;
    if (c._requiresContext.length && !c._requiresContext.some((re) => re.test(text))) continue;
    return c;
  }
  return other;
}

export function isLeakText(title, summary = '') {
  return LEAK_RE.test((title || '') + ' ' + (summary || ''));
}

export function assignTrust({ sourceType, title, summary = '', categoryId = '' }) {
  if (sourceType === 'official') return 'official';
  if (sourceType === 'regulator') return 'regulator';
  if (categoryId === 'leak' || isLeakText(title, summary)) return 'rumor';
  return 'media';
}

const CORE_CATEGORIES = new Set(['launch', 'preheat', 'sale', 'software', 'certification']);

export function defaultImportance({ trust, categoryId, reportCount = 1, sourceType = 'media' }) {
  let score = 2;
  if (sourceType === 'official' || sourceType === 'regulator' || trust === 'official' || trust === 'regulator') score += 2;
  if (categoryId === 'certification') score += 1;
  if (CORE_CATEGORIES.has(categoryId)) score += 1;
  if (categoryId === 'finance') score += 1;
  if (reportCount > 1) score += 1;
  return Math.max(1, Math.min(5, score));
}
