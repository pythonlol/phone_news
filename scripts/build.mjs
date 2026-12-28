#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfigs } from './lib/config.mjs';
import { renderAndWrite } from './lib/render.mjs';

export function projectRoot(metaUrl) {
  return path.resolve(path.dirname(fileURLToPath(metaUrl)), '..');
}

export function isMain(metaUrl) {
  const arg = process.argv[1];
  if (!arg) return false;
  try { return pathToFileURL(path.resolve(arg)).href === metaUrl; } catch { return false; }
}

/** Rebuild dist/ from existing data/ and data/curation.json without any network access. */
export function buildSite({ rootDir, dataDir, distDir, now = new Date(), config } = {}) {
  const root = rootDir || projectRoot(import.meta.url);
  const data = dataDir || path.join(root, 'data');
  const dist = distDir || path.join(root, 'dist');
  const cfg = config || loadConfigs(root);
  return renderAndWrite({ rootDir: root, dataDir: data, distDir: dist, config: cfg, now });
}

if (isMain(import.meta.url)) {
  try {
    const result = buildSite();
    console.log('[build] 完成：可见 ' + result.totalVisible + ' 条，首页 ' + result.homeCount + ' 条，归档 ' + result.months.length + ' 个月，置顶 ' + result.pinnedCount + ' 条');
  } catch (err) {
    console.error('[build] 失败：' + (err && err.message ? err.message : err));
    process.exitCode = 1;
  }
}
