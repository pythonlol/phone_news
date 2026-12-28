#!/usr/bin/env node
import path from 'node:path';
import { isMain, projectRoot } from './build.mjs';
import { loadConfigs } from './lib/config.mjs';
import { loadCuration } from './lib/curation.mjs';

export function validateCurationAt({ rootDir, dataDir } = {}) {
  const root = rootDir || projectRoot(import.meta.url);
  const data = dataDir || path.join(root, 'data');
  const config = loadConfigs(root);
  const curation = loadCuration(path.join(data, 'curation.json'), { brands: config.brands, categories: config.categories }, { allowMissing: false });
  return { curation, config };
}

if (isMain(import.meta.url)) {
  try {
    const { curation } = validateCurationAt();
    console.log('[curation] 校验通过：置顶 ' + curation.pins.length + ' 条，隐藏 ' + curation.hidden.length + ' 条，覆盖 ' + curation.overrides.length + ' 条，人工补录 ' + curation.manual.length + ' 条');
  } catch (err) {
    console.error(err && err.message ? err.message : String(err));
    process.exitCode = 1;
  }
}
