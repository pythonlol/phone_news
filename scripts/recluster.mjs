#!/usr/bin/env node
import path from 'node:path';
import { loadConfigs } from './lib/config.mjs';
import { loadAllShards, saveShard } from './lib/store.mjs';
import { enrichReportPublishers, reclusterShardMap } from './lib/recluster.mjs';
import { buildSite, isMain, projectRoot } from './build.mjs';

export function reclusterSite({ rootDir, dataDir, distDir, now = new Date(), write = true, build = true } = {}) {
  const root = rootDir || projectRoot(import.meta.url);
  const data = dataDir || path.join(root, 'data');
  const dist = distDir || path.join(root, 'dist');
  const config = loadConfigs(root);
  const shards = loadAllShards(data);
  const shardMap = new Map(shards.map((s) => [s.month, s]));
  const before = new Map(shards.map((s) => [s.month, JSON.stringify({ month: s.month, items: s.items })]));
  let enriched = 0;
  for (const sh of shards) enriched += enrichReportPublishers(sh.items, config.sourceById);
  const re = reclusterShardMap(shardMap, { windowHours: config.site.clusterWindowHours, maxReports: config.site.maxReportsPerCluster, timeZone: config.site.timezone });
  const changedShards = [];
  for (const [month, sh] of shardMap) {
    const prev = before.get(month);
    const ser = JSON.stringify({ month, items: sh.items });
    if (prev === undefined ? sh.items.length > 0 : ser !== prev) changedShards.push(sh);
  }
  if (write) for (const sh of changedShards) saveShard(data, sh);
  const built = write && build ? buildSite({ rootDir: root, dataDir: data, distDir: dist, config, now }) : null;
  return { enriched, merged: re.merged, merges: re.merges, changedShards: changedShards.map((s) => s.month), build: built };
}

if (isMain(import.meta.url)) {
  try {
    const dry = process.argv.includes('--dry-run');
    const res = reclusterSite({ write: !dry, build: !dry });
    console.log('[recluster] publisher 补全 ' + res.enriched + ' 条报告，合并 ' + res.merged + ' 组事件，变更分片：' + (res.changedShards.join(', ') || '无'));
    for (const m of res.merges) console.log('  合并：' + m.removedId + ' -> ' + m.keptId + ' 《' + m.title + '》');
    if (dry) console.log('[recluster] dry-run，不写入数据与页面');
  } catch (err) {
    console.error('[recluster] 失败：' + (err && err.stack ? err.stack : err));
    process.exitCode = 1;
  }
}
