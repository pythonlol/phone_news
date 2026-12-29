import { findMatchingCluster, mergeClusters } from './dedupe.mjs';
import { monthKeyInTz } from './utils.mjs';

/** Fill report.publisher from the source registry (defaults to sourceId for manual/unknown sources). */
export function enrichReportPublishers(items, publisherById) {
  let changed = 0;
  for (const item of items || []) {
    for (const r of item.reports || []) {
      if (typeof r.publisher === 'string' && r.publisher.trim()) continue;
      const entry = typeof publisherById?.get === 'function' ? publisherById.get(r.sourceId) : publisherById?.[r.sourceId];
      const fallback = typeof entry === 'string' ? entry : (entry && (entry.publisher || entry.id)) || '';
      const publisher = String(fallback || r.sourceId || '').trim();
      if (publisher) { r.publisher = publisher; changed++; }
    }
  }
  return changed;
}

/**
 * Re-cluster existing events in place with the current matching rules.
 * Oldest event stays as the target cluster (id stable); same-publisher reports collapse to the best one.
 */
export function reclusterShardMap(shardMap, { windowHours = 72, maxReports = 10, timeZone = 'Asia/Shanghai' } = {}) {
  const entries = [];
  for (const [month, shard] of shardMap) {
    for (const item of shard.items || []) entries.push({ item, month, shard });
  }
  entries.sort((a, b) => (Date.parse(a.item.publishedAt || '') || 0) - (Date.parse(b.item.publishedAt || '') || 0) || String(a.item.id).localeCompare(String(b.item.id)));
  const kept = [];
  const meta = new Map();
  const removed = new Set();
  const merges = [];
  for (const entry of entries) {
    const match = findMatchingCluster(kept, entry.item, { windowHours });
    if (match) {
      mergeClusters(match, entry.item, { maxReports });
      removed.add(entry.item);
      merges.push({ keptId: match.id, removedId: entry.item.id, title: match.title });
      const m = meta.get(match);
      const newMonth = monthKeyInTz(match.publishedAt, timeZone);
      if (m && newMonth && newMonth !== m.month) {
        const oldShard = shardMap.get(m.month);
        const idx = oldShard?.items.indexOf(match);
        if (idx >= 0) oldShard.items.splice(idx, 1);
        let next = shardMap.get(newMonth);
        if (!next) { next = { month: newMonth, items: [] }; shardMap.set(newMonth, next); }
        next.items.push(match);
        m.month = newMonth;
        m.shard = next;
      }
    } else {
      kept.push(entry.item);
      meta.set(entry.item, entry);
    }
  }
  for (const entry of entries) {
    if (!removed.has(entry.item)) continue;
    const idx = entry.shard.items.indexOf(entry.item);
    if (idx >= 0) entry.shard.items.splice(idx, 1);
  }
  return { kept: kept.length, merged: merges.length, merges };
}
