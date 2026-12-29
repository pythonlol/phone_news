(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PhoneNewsFilter = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DAY = 86400000;
  const HOUR = 3600000;
  const RANGE_MS = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY };
  const SCOPES = ['all', 'product', 'industry'];
  const TRUSTS = ['all', 'official', 'regulator', 'media', 'rumor'];
  const CATEGORY_BONUS = { launch: 0.5, software: 0.5, finance: 0.5 };
  const WEEKDAYS = { Mon: '周一', Tue: '周二', Wed: '周三', Thu: '周四', Fri: '周五', Sat: '周六', Sun: '周日' };
  const haystackCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  function normalize(value) {
    return String(value == null ? '' : value).normalize('NFKC').toLowerCase().trim();
  }

  function dateParts(date, timeZone) {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
    const parts = fmt.formatToParts(date instanceof Date ? date : new Date(date));
    const year = parts.find((p) => p.type === 'year').value;
    const month = parts.find((p) => p.type === 'month').value;
    const day = parts.find((p) => p.type === 'day').value;
    return { year, month: Number(month), day: Number(day), key: year + '-' + month + '-' + day };
  }

  function weekdayLabel(date, timeZone) {
    const raw = new Intl.DateTimeFormat('zh-CN', { timeZone: timeZone || 'Asia/Shanghai', weekday: 'short' }).format(date);
    if (/^周[一二三四五六日天]$/.test(raw)) return raw === '周天' ? '周日' : raw;
    if (/^星期[一二三四五六日天]$/.test(raw)) return '周' + raw.slice(-1).replace('天', '日');
    return WEEKDAYS[raw] || raw;
  }

  function itemTime(item) {
    const ms = Date.parse(item && item.publishedAt ? item.publishedAt : '');
    return Number.isFinite(ms) ? ms : 0;
  }

  function sortItems(items) {
    return [...items].sort((a, b) => itemTime(b) - itemTime(a) || (b.importance || 0) - (a.importance || 0) || String(a.id).localeCompare(String(b.id)));
  }

  function searchTextOf(item) {
    if (haystackCache) {
      const cached = haystackCache.get(item);
      if (cached !== undefined) return cached;
    }
    const others = (item.alsoReportedBy || []).map((o) => o.sourceName || '').join(' ');
    const text = normalize([item.title, item.summary, item.sourceName, item.product, item.subBrand, others].filter(Boolean).join(' '));
    if (haystackCache) haystackCache.set(item, text);
    return text;
  }

  function validateFilterState(input, meta) {
    const state = input || {};
    const brandIds = new Set((meta && meta.brands) || []);
    const categoryIds = new Set((meta && meta.categories) || []);
    const isArchive = !!(meta && meta.isArchive);
    return {
      brand: brandIds.has(state.brand) ? state.brand : 'all',
      scope: SCOPES.includes(state.scope) ? state.scope : 'all',
      category: categoryIds.has(state.category) ? state.category : 'all',
      trust: TRUSTS.includes(state.trust) ? state.trust : 'all',
      range: isArchive ? 'all' : (state.range in RANGE_MS || state.range === 'all' ? state.range : 'all'),
      q: String(state.q == null ? '' : state.q).trim().slice(0, 80)
    };
  }

  function filterItems(items, filters, context) {
    const nowMs = (context && context.nowMs) || Date.now();
    const f = filters || {};
    const brand = f.brand || 'all';
    const scope = f.scope || 'all';
    const category = f.category || 'all';
    const trust = f.trust || 'all';
    const range = f.range || 'all';
    const terms = normalize(f.q || '').split(/\s+/).filter(Boolean);
    const cutoff = range !== 'all' && RANGE_MS[range] ? nowMs - RANGE_MS[range] : null;

    return items.filter((item) => {
      if (brand !== 'all' && item.primaryBrand !== brand) return false;
      if (scope !== 'all' && item.scope !== scope) return false;
      if (category !== 'all' && item.category !== category) return false;
      if (trust !== 'all' && item.trust !== trust) return false;
      if (cutoff !== null && itemTime(item) < cutoff) return false;
      if (terms.length) {
        const hay = searchTextOf(item);
        for (const term of terms) if (!hay.includes(term)) return false;
      }
      return true;
    });
  }

  function filterCounts(items, filters, nowMs) {
    const base = { brand: 'all', scope: 'all', category: 'all', trust: 'all', range: 'all', q: '', ...filters };
    const brandCounts = {};
    for (const brand of ['all']) brandCounts[brand] = filterItems(items, { ...base, brand, range: base.range }, { nowMs }).length;
    const seenBrands = new Set();
    for (const f of filterItems(items, { ...base, brand: 'all' }, { nowMs })) seenBrands.add(f.primaryBrand);
    // Per-brand counts ignore the brand dimension but respect other active filters.
    const allIds = new Set(items.map((i) => i.primaryBrand));
    const counts = { all: 0 };
    for (const id of allIds) {
      counts[id] = filterItems(items, { ...base, brand: id }, { nowMs }).length;
    }
    counts.all = filterItems(items, base, { nowMs }).length;
    return counts;
  }

  function countBy(items, field) {
    const counts = {};
    for (const item of items) {
      const key = item[field];
      if (!key) continue;
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }

  function pickFocus(items, options) {
    const opts = options || {};
    const nowMs = opts.nowMs || Date.now();
    const max = opts.max || 5;
    const pinned = items
      .filter((i) => i.pinned)
      .sort((a, b) => (a.pinOrder == null ? 999 : a.pinOrder) - (b.pinOrder == null ? 999 : b.pinOrder) || (b.importance || 0) - (a.importance || 0) || itemTime(b) - itemTime(a))
      .slice(0, max);
    const picked = new Set(pinned.map((i) => i.id));
    const cutoff = nowMs - DAY;
    const auto = items
      .filter((i) => !picked.has(i.id) && itemTime(i) >= cutoff)
      .map((i) => ({
        item: i,
        score: (i.importance || 2) + ((i.trust === 'official' || i.trust === 'regulator') ? 1.5 : 0) + ((i.alsoReportedBy || []).length > 0 ? 1 : 0) + (CATEGORY_BONUS[i.category] || 0)
      }))
      .sort((a, b) => b.score - a.score || itemTime(b.item) - itemTime(a.item))
      .map((x) => x.item);
    return pinned.concat(auto).slice(0, max);
  }

  const HOT_DEFAULTS = {
    windowHours: 48, halfLifeHours: 24, trendHours: 6,
    sparklineHours: 24, sparklineStepHours: 2, limit: 10, minSources: 1
  };

  function positiveHotNumber(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  }

  function hotOptions(options) {
    const opts = options || {};
    return {
      windowHours: positiveHotNumber(opts.windowHours, HOT_DEFAULTS.windowHours),
      halfLifeHours: positiveHotNumber(opts.halfLifeHours, HOT_DEFAULTS.halfLifeHours),
      trendHours: positiveHotNumber(opts.trendHours, HOT_DEFAULTS.trendHours),
      sparklineHours: positiveHotNumber(opts.sparklineHours, HOT_DEFAULTS.sparklineHours),
      sparklineStepHours: positiveHotNumber(opts.sparklineStepHours, HOT_DEFAULTS.sparklineStepHours),
      limit: Math.max(1, Math.min(50, Math.floor(positiveHotNumber(opts.limit, HOT_DEFAULTS.limit)))),
      minSources: Math.max(1, Math.floor(positiveHotNumber(opts.minSources, HOT_DEFAULTS.minSources)))
    };
  }

  function evidenceOf(item) {
    const raw = Array.isArray(item && item.evidence) ? item.evidence : [];
    const out = [];
    for (const ev of raw) {
      if (!ev) continue;
      const t = Date.parse(ev.publishedAt || '');
      if (!Number.isFinite(t)) continue;
      const sourceId = String(ev.sourceId || ev.sourceName || '').trim();
      const publisher = (typeof ev.publisher === 'string' && ev.publisher.trim()) || sourceId;
      if (!sourceId || !publisher) continue;
      out.push({ publisher, sourceId, sourceName: ev.sourceName || sourceId, sourceType: ev.sourceType || 'media', t });
    }
    return out;
  }

  /** Heat at a given moment: one vote per independent publisher, newest evidence in the window, halving every halfLifeHours. */
  function heatAsOf(evidence, atMs, windowHours, halfLifeHours) {
    const from = atMs - windowHours * HOUR;
    const bySource = new Map();
    const firstBySource = new Map();
    for (const ev of evidence) {
      if (ev.t > atMs || ev.t < from) continue;
      const key = ev.publisher || ev.sourceId;
      const prev = bySource.get(key);
      if (!prev || ev.t > prev.t) bySource.set(key, ev);
      const first = firstBySource.get(key);
      if (first === undefined || ev.t < first) firstBySource.set(key, ev.t);
    }
    let heat = 0;
    for (const ev of bySource.values()) {
      const ageHours = Math.max(0, (atMs - ev.t) / HOUR);
      heat += Math.pow(0.5, ageHours / halfLifeHours);
    }
    return { heat, participants: bySource.size, bySource, firstBySource };
  }

  /**
   * Hot-event ranking adapted for this site's source evidence:
   * 48h window, each unique publisher counts once (channels of one outlet collapse), 24h half-life decay, trend vs 6h earlier,
   * 24h sparkline, and top N events. Manual pins do not affect the ranking.
   */
  function buildHotList(items, options) {
    const opts = hotOptions(options);
    const rawNow = options && options.nowMs != null ? Number(options.nowMs) : Date.now();
    const nowMs = Number.isFinite(rawNow) ? rawNow : Date.now();
    const windowFrom = nowMs - opts.windowHours * HOUR;
    const rawEntries = [];
    for (const item of (items || [])) {
      const evidence = evidenceOf(item);
      if (!evidence.length) continue;
      const cur = heatAsOf(evidence, nowMs, opts.windowHours, opts.halfLifeHours);
      if (cur.participants < opts.minSources) continue;
      const prevAt = nowMs - opts.trendHours * HOUR;
      const prev = heatAsOf(evidence, prevAt, opts.windowHours, opts.halfLifeHours);
      let trend = 'flat';
      let trendPct = null;
      if (prev.participants === 0 || prev.heat <= 0) {
        trend = 'new';
      } else {
        trendPct = Math.round(((cur.heat - prev.heat) / prev.heat) * 1000) / 10;
        trend = trendPct > 10 ? 'up' : (trendPct < -10 ? 'down' : 'flat');
      }
      const currentEvidence = [...cur.bySource.values()].sort((a, b) => b.t - a.t);
      const windowReports = evidence.filter((ev) => ev.t <= nowMs && ev.t >= windowFrom);
      const firstTimes = [...cur.firstBySource.values()];
      const firstEverAt = Math.min(...evidence.filter((ev) => ev.t <= nowMs).map((ev) => ev.t));
      const firstAt = Number.isFinite(firstEverAt) ? firstEverAt : Math.min(...firstTimes);
      const latestAt = windowReports.length ? Math.max(...windowReports.map((ev) => ev.t)) : currentEvidence[0].t;
      const recentWindowStart = nowMs - opts.trendHours * HOUR;
      const recentSources = firstTimes.filter((t) => t > recentWindowStart).length;
      const isNew = (nowMs - firstAt) < opts.trendHours * HOUR;
      const surge = recentSources >= 3 && (recentSources / cur.participants) >= 0.5;
      const badges = [];
      if (surge) badges.push('surge');
      if (isNew) badges.push('new');
      if (!surge && trendPct !== null && trendPct > 15) badges.push('rising');
      const step = opts.sparklineStepHours;
      const pointCount = Math.max(2, Math.floor(opts.sparklineHours / step) + 1);
      const sparkline = [];
      for (let i = pointCount - 1; i >= 0; i--) {
        const at = nowMs - i * step * HOUR;
        sparkline.push(Math.round(heatAsOf(evidence, at, opts.windowHours, opts.halfLifeHours).heat * 1000) / 1000);
      }
      rawEntries.push({
        id: item.id,
        heat: Math.round(cur.heat * 1000) / 1000,
        heatIndex: Math.round(cur.heat * 100) / 10,
        trend,
        trendPct,
        badges,
        sourceCount: cur.participants,
        reportCount: windowReports.length,
        officialCount: currentEvidence.filter((ev) => ev.sourceType === 'official' || ev.sourceType === 'regulator').length,
        sources: currentEvidence.map((ev) => ({ publisher: ev.publisher, sourceId: ev.sourceId, sourceName: ev.sourceName, sourceType: ev.sourceType, publishedAt: new Date(ev.t).toISOString() })),
        latestAt: new Date(latestAt).toISOString(),
        firstAt: new Date(firstAt).toISOString(),
        sparkline
      });
    }
    rawEntries.sort((a, b) => b.heat - a.heat || Date.parse(b.latestAt) - Date.parse(a.latestAt) || String(a.id).localeCompare(String(b.id)));
    const entries = rawEntries.slice(0, opts.limit).map((entry, index) => ({ ...entry, rank: index + 1 }));
    return {
      generatedAt: new Date(nowMs).toISOString(),
      windowHours: opts.windowHours,
      halfLifeHours: opts.halfLifeHours,
      trendHours: opts.trendHours,
      limit: opts.limit,
      entries
    };
  }

  function groupByDay(items, options) {
    const opts = options || {};
    const timeZone = opts.timeZone || 'Asia/Shanghai';
    const nowMs = opts.nowMs || Date.now();
    const today = dateParts(nowMs, timeZone);
    const yesterday = dateParts(nowMs - DAY, timeZone);
    const groups = [];
    const index = new Map();
    for (const item of sortItems(items)) {
      const t = itemTime(item);
      if (!t) continue;
      const d = new Date(t);
      const p = dateParts(d, timeZone);
      let group = index.get(p.key);
      if (!group) {
        const md = p.month + '月' + p.day + '日';
        const wd = weekdayLabel(d, timeZone);
        const label = p.key === today.key ? '今天 · ' + md + ' ' + wd : p.key === yesterday.key ? '昨天 · ' + md + ' ' + wd : (p.year === today.year ? md + ' ' + wd : p.year + '年' + md + ' ' + wd);
        group = { key: p.key, label, items: [] };
        index.set(p.key, group);
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  }

  function formatRelative(iso, nowMs, timeZone) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    const now = nowMs == null ? Date.now() : nowMs;
    const diff = Math.max(0, now - t);
    const min = Math.floor(diff / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return min + ' 分钟前';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + ' 小时前';
    const day = Math.floor(hr / 24);
    if (day < 7) return day + ' 天前';
    const p = dateParts(new Date(t), timeZone || 'Asia/Shanghai');
    const nowP = dateParts(new Date(now), timeZone || 'Asia/Shanghai');
    return p.year === nowP.year ? p.month + '月' + p.day + '日' : p.year + '年' + p.month + '月' + p.day + '日';
  }

  function isStale(nowMs, updatedAtIso, staleHours) {
    const t = Date.parse(updatedAtIso || '');
    if (!Number.isFinite(t)) return true;
    const hours = Number(staleHours) || 6;
    return (nowMs - t) > hours * HOUR;
  }

  function computeStats(items, options) {
    const opts = options || {};
    const nowMs = opts.nowMs || Date.now();
    const enabledSources = opts.enabledSources || 0;
    const recent24 = itemTimeFilter(items, nowMs - DAY, nowMs + DAY);
    const recent7 = itemTimeFilter(items, nowMs - 7 * DAY, nowMs + DAY);
    return {
      last24h: recent24.length,
      official7d: recent7.filter((i) => i.trust === 'official' || i.trust === 'regulator').length,
      brands: new Set(recent7.map((i) => i.primaryBrand)).size,
      sources: enabledSources
    };
  }

  function itemTimeFilter(items, fromMs, toMs) {
    return items.filter((i) => {
      const t = itemTime(i);
      return t >= fromMs && t <= toMs;
    });
  }

  function paginate(items, visibleCount) {
    const visible = Math.max(0, Number(visibleCount) || 0);
    return { items: items.slice(0, visible), hasMore: items.length > visible, total: items.length };
  }

  return {
    DAY,
    normalize,
    sortItems,
    itemTime,
    validateFilterState,
    filterItems,
    filterCounts,
    countBy,
    pickFocus,
    groupByDay,
    formatRelative,
    isStale,
    computeStats,
    paginate,
    buildHotList
  };
});
