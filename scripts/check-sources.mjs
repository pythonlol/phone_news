#!/usr/bin/env node
import { isMain, projectRoot } from './build.mjs';
import { loadConfigs } from './lib/config.mjs';
import { fetchText } from './lib/http.mjs';
import { parseSourceText } from './lib/html-source.mjs';
import { mapLimit, truncateText } from './lib/utils.mjs';

export async function checkSources({ rootDir, sources, fetchImpl, timeoutMs } = {}) {
  const root = rootDir || projectRoot(import.meta.url);
  const config = loadConfigs(root, { sourcesOverride: sources });
  const fetchOpts = config.site.fetch;
  const results = await mapLimit(config.sources, fetchOpts.concurrency || 5, async (source) => {
    if (!source.enabled) return { sourceId: source.id, name: source.name, status: 'disabled', items: 0, latest: null, ms: 0, error: source.disabledReason || null };
    const started = Date.now();
    try {
      const res = await fetchText(source.url, { timeoutMs: timeoutMs || fetchOpts.timeoutMs, retries: fetchOpts.retries, fetchImpl: fetchImpl || globalThis.fetch });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const parsed = parseSourceText(res.text, source);
      let latest = null;
      for (const it of parsed) {
        const ms = Date.parse(it.date || '');
        if (Number.isFinite(ms) && (latest == null || ms > latest)) latest = ms;
      }
      return { sourceId: source.id, name: source.name, status: 'ok', httpStatus: res.status, items: parsed.length, latest: latest ? new Date(latest).toISOString() : null, ms: Date.now() - started, error: null };
    } catch (err) {
      return { sourceId: source.id, name: source.name, status: 'failed', items: 0, latest: null, ms: Date.now() - started, error: truncateText(err && err.message ? err.message : String(err), 200) };
    }
  });
  return results;
}

function pad(text, width) {
  const s = String(text == null ? '' : text);
  let w = 0;
  for (const ch of s) w += /[\u4e00-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1;
  return s + ' '.repeat(Math.max(0, width - w));
}

if (isMain(import.meta.url)) {
  const results = await checkSources();
  console.log('[check:sources] 来源探测结果：');
  for (const r of results) {
    const tag = r.status === 'ok' ? 'OK  ' : r.status === 'disabled' ? 'SKIP' : 'FAIL';
    const detail = r.status === 'ok'
      ? r.items + ' 条，最新 ' + (r.latest || '无日期') + '，' + r.ms + 'ms'
      : r.status === 'disabled' ? (r.error || '已禁用') : (r.error || '失败');
    console.log('  [' + tag + '] ' + pad(r.name, 26) + ' ' + detail);
  }
  const enabled = results.filter((r) => r.status !== 'disabled');
  const ok = enabled.filter((r) => r.status === 'ok').length;
  const failed = enabled.length - ok;
  console.log('[check:sources] 通过 ' + ok + '/' + enabled.length + '，失败 ' + failed + '，禁用 ' + results.filter((r) => r.status === 'disabled').length);
  if (!enabled.length || ok === 0 || failed / enabled.length >= 0.5) process.exitCode = 1;
}
