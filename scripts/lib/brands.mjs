function compileRegexList(list) {
  return (list || []).map((pattern) => (pattern instanceof RegExp ? pattern : new RegExp(pattern, 'i')));
}

function replaceAll(re, text, replacement) {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  return text.replace(g, replacement);
}

const cache = new WeakMap();

export function compileBrands(brands) {
  if (cache.has(brands)) return cache.get(brands);
  const compiled = brands.map((brand) => ({
    ...brand,
    _strong: compileRegexList(brand.strongPatterns),
    _weak: compileRegexList(brand.weakPatterns),
    _context: compileRegexList(brand.contextPatterns),
    _negative: compileRegexList(brand.negativePatterns),
    _subBrands: (brand.subBrandPatterns || []).map((s) => ({ name: s.name, re: new RegExp(s.pattern, 'i') })),
    defaultSubBrand: brand.defaultSubBrand || brand.subBrands?.[brand.subBrands.length - 1] || brand.name
  }));
  cache.set(brands, compiled);
  return compiled;
}

export function cleanByNegatives(text, compiledBrand) {
  let s = String(text || '');
  for (const re of compiledBrand._negative) s = replaceAll(re, s, ' ');
  return s;
}

export function detectSubBrand(compiledBrand, title, summary = '', fallback = '') {
  for (const sb of compiledBrand._subBrands) {
    if (sb.re.test(title)) return sb.name;
  }
  for (const sb of compiledBrand._subBrands) {
    if (sb.re.test(summary)) return sb.name;
  }
  return fallback || compiledBrand.defaultSubBrand;
}

function evaluateBrand(brand, title, summary) {
  const ct = cleanByNegatives(title, brand);
  const cs = cleanByNegatives(summary, brand);
  const combined = ct + ' \n ' + cs;
  let score = 0;
  let titleHit = false;
  let firstIndex = Infinity;

  for (const re of brand._strong) {
    if (re.test(ct)) {
      score += 100;
      titleHit = true;
      const idx = ct.search(re);
      if (idx >= 0) firstIndex = Math.min(firstIndex, idx);
    } else if (re.test(cs)) {
      score += 20;
    }
  }

  const hasContext = brand._context.length === 0 || brand._context.some((re) => re.test(combined));
  if (hasContext) {
    for (const re of brand._weak) {
      if (re.test(ct)) {
        score += 40;
        titleHit = true;
        const idx = ct.search(re);
        if (idx >= 0) firstIndex = Math.min(firstIndex, idx);
      } else if (re.test(cs)) {
        score += 8;
      }
    }
  }

  if (score <= 0) return null;
  return { brand, score, titleHit, firstIndex: Number.isFinite(firstIndex) ? firstIndex : 9999 };
}

/** Match content to the 8 brand groups; strong hits dominate, weak aliases require context words. */
export function matchBrands(title, summary, compiledBrands) {
  const t = String(title || '');
  const s = String(summary || '');
  const scored = [];
  for (const brand of compiledBrands) {
    const result = evaluateBrand(brand, t, s);
    if (result) scored.push(result);
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score || a.firstIndex - b.firstIndex);
  const top = scored[0];
  const related = scored
    .slice(1)
    .filter((x) => x.score >= Math.max(20, top.score * 0.2))
    .map((x) => x.brand.id);
  return {
    primaryBrand: top.brand.id,
    subBrand: detectSubBrand(top.brand, t, s),
    relatedBrands: related,
    scores: Object.fromEntries(scored.map((x) => [x.brand.id, x.score]))
  };
}

export function getCompiledBrand(compiledBrands, id) {
  return compiledBrands.find((b) => b.id === id) || null;
}
