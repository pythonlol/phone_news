import fs from 'node:fs';
import path from 'node:path';
import { monthKeyInTz, previousMonthKey } from './utils.mjs';

export function readJsonIfExists(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return fallback;
    throw new Error('读取 JSON 失败: ' + file + ' — ' + err.message);
  }
}

export function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8);
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.rmSync(file, { force: true });
      fs.renameSync(tmp, file);
    } catch (err2) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
      throw err2;
    }
  }
}

export function writeJsonAtomic(file, obj) {
  writeTextAtomic(file, JSON.stringify(obj, null, 2) + '\n');
}

export function shardFile(dataDir, month) {
  return path.join(dataDir, 'items', month + '.json');
}

export function createShard(month) {
  return { month, items: [] };
}

export function loadAllShards(dataDir) {
  const dir = path.join(dataDir, 'items');
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort();
  const shards = [];
  for (const f of files) {
    const month = f.slice(0, 7);
    const doc = readJsonIfExists(path.join(dir, f), createShard(month));
    if (!doc || !Array.isArray(doc.items)) throw new Error('月度分片格式错误: ' + f);
    shards.push({ month, items: doc.items });
  }
  return shards;
}

/** Load current and previous month shards for dedupe/clustering context. */
export function loadShardsForFetch(dataDir, now, timeZone = 'Asia/Shanghai') {
  const current = monthKeyInTz(now, timeZone);
  const prev = previousMonthKey(current);
  const shards = new Map();
  for (const m of [prev, current]) {
    if (!m) continue;
    const doc = readJsonIfExists(shardFile(dataDir, m), createShard(m));
    shards.set(m, { month: m, items: Array.isArray(doc?.items) ? doc.items : [] });
  }
  return { current, prev, shards };
}

export function saveShard(dataDir, shard) {
  writeJsonAtomic(shardFile(dataDir, shard.month), { month: shard.month, items: shard.items });
}

export function loadRejected(dataDir) {
  const doc = readJsonIfExists(path.join(dataDir, 'rejected.json'), { version: 1, entries: {} });
  return { version: 1, entries: doc && doc.entries && typeof doc.entries === 'object' ? { ...doc.entries } : {} };
}

export function saveRejected(dataDir, doc) {
  writeJsonAtomic(path.join(dataDir, 'rejected.json'), { version: 1, entries: doc.entries || {} });
}

export function readHealth(dataDir) {
  return readJsonIfExists(path.join(dataDir, 'health.json'), null);
}

export function saveHealth(dataDir, health) {
  writeJsonAtomic(path.join(dataDir, 'health.json'), health);
}
