(function () {
  'use strict';

  var payload = window.__PHONE_NEWS_PAGE__;
  var F = window.PhoneNewsFilter;
  var byId = function (id) { return document.getElementById(id); };
  var feedEl = byId('feed');
  if (!payload || !F) {
    if (feedEl) feedEl.textContent = '页面数据加载失败，请刷新重试。';
    return;
  }

  var site = payload.site || {};
  var timeZone = site.timezone || 'Asia/Shanghai';
  var pageSize = Number(site.pageSize) || 40;
  var isArchive = payload.pageType === 'archive';
  var items = Array.isArray(payload.items) ? payload.items : [];
  var brands = Array.isArray(payload.brands) ? payload.brands : [];
  var categories = Array.isArray(payload.categories) ? payload.categories : [];
  var trustLabels = payload.trustLabels || { official: '官方', regulator: '监管公开信息', media: '媒体报道', rumor: '爆料·待证实' };
  var scopeLabels = { all: '全部范围', product: '核心产品', industry: '行业动态' };
  var brandById = new Map(brands.map(function (b) { return [b.id, b]; }));
  var categoryById = new Map(categories.map(function (c) { return [c.id, c]; }));
  var itemById = new Map(items.map(function (i) { return [i.id, i]; }));
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var visibleCount = pageSize;
  var searchTimer = null;
  var composing = false;

  var controls = {
    brandFilter: byId('brand-filter'),
    scope: byId('scope-filter'),
    category: byId('category-filter'),
    trust: byId('trust-filter'),
    range: byId('range-filter'),
    search: byId('search-input'),
    reset: byId('reset-filters'),
    emptyReset: byId('empty-reset'),
    empty: byId('empty-state'),
    loadMore: byId('load-more'),
    summary: byId('result-summary'),
    brandOverview: byId('brand-overview'),
    sourceHealth: byId('source-health'),
    staleBanner: byId('stale-banner'),
    updatedAt: byId('updated-at'),
    updatedRelative: byId('updated-relative'),
    issuesItem: byId('issues-link-item')
  };

  function option(value, label) {
    var o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    return o;
  }

  function setupSelects() {
    if (controls.scope) {
      controls.scope.appendChild(option('all', '全部范围'));
      controls.scope.appendChild(option('product', '核心产品'));
      controls.scope.appendChild(option('industry', '行业动态'));
    }
    if (controls.category) {
      controls.category.appendChild(option('all', '全部类型'));
      categories.forEach(function (c) { controls.category.appendChild(option(c.id, c.label)); });
    }
    if (controls.trust) {
      controls.trust.appendChild(option('all', '全部可信度'));
      Object.keys(trustLabels).forEach(function (key) {
        if (key === 'regulator' && !items.some(function (i) { return i.trust === 'regulator'; })) return;
        controls.trust.appendChild(option(key, trustLabels[key]));
      });
    }
    if (controls.range) {
      controls.range.appendChild(option('all', '不限（当前页窗口）'));
      controls.range.appendChild(option('24h', '24 小时内'));
      controls.range.appendChild(option('7d', '近 7 天'));
      controls.range.appendChild(option('30d', '近 30 天'));
    }
  }

  function readStateFromUrl() {
    var raw = {};
    try {
      var params = new URLSearchParams(window.location.search);
      raw = {
        brand: params.get('brand') || 'all',
        scope: params.get('scope') || 'all',
        category: params.get('cat') || 'all',
        trust: params.get('trust') || 'all',
        range: isArchive ? 'all' : (params.get('range') || 'all'),
        q: params.get('q') || ''
      };
    } catch (e) { /* ignore */ }
    return F.validateFilterState(raw, { brands: brands.map(function (b) { return b.id; }), categories: categories.map(function (c) { return c.id; }), isArchive: isArchive });
  }

  var state = readStateFromUrl();

  function writeStateToUrl() {
    try {
      var params = new URLSearchParams();
      if (state.brand !== 'all') params.set('brand', state.brand);
      if (state.scope !== 'all') params.set('scope', state.scope);
      if (state.category !== 'all') params.set('cat', state.category);
      if (state.trust !== 'all') params.set('trust', state.trust);
      if (!isArchive && state.range !== 'all') params.set('range', state.range);
      if (state.q) params.set('q', state.q);
      var qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
    } catch (e) { /* file:// or restricted environments */ }
  }

  function syncControls() {
    if (controls.scope) controls.scope.value = state.scope;
    if (controls.category) controls.category.value = state.category;
    if (controls.trust) controls.trust.value = state.trust;
    if (controls.range) controls.range.value = isArchive ? 'all' : state.range;
    if (controls.search && controls.search.value !== state.q) controls.search.value = state.q;
  }

  function hasActiveFilters() {
    return state.brand !== 'all' || state.scope !== 'all' || state.category !== 'all' || state.trust !== 'all' || (!isArchive && state.range !== 'all') || !!state.q;
  }

  function safeHref(url) {
    return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '';
  }

  function makeBadge(text, className, title) {
    var span = document.createElement('span');
    span.className = 'badge ' + (className || '');
    if (title) span.title = title;
    span.textContent = text;
    return span;
  }

  function formatAbsolute(iso) {
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('zh-CN', { timeZone: timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    } catch (e) {
      return d.toLocaleString('zh-CN');
    }
  }

  function renderCard(item, compact) {
    var article = document.createElement('article');
    article.className = 'news-card' + (compact ? ' news-card--compact' : '') + (item.pinned ? ' is-pinned' : '') + (item.trust === 'rumor' ? ' is-rumor' : '');
    article.dataset.id = item.id;
    article.dataset.trust = item.trust || 'media';

    var badges = document.createElement('div');
    badges.className = 'card-badges';
    var brand = brandById.get(item.primaryBrand);
    badges.appendChild(makeBadge(brand ? brand.name : item.primaryBrand, 'badge--brand'));
    if (item.subBrand && (!brand || item.subBrand !== brand.name)) badges.appendChild(makeBadge(item.subBrand, 'badge--sub'));
    var cat = categoryById.get(item.category);
    badges.appendChild(makeBadge(cat ? cat.label : item.category, 'badge--cat'));
    badges.appendChild(makeBadge(trustLabels[item.trust] || item.trust, 'badge--trust trust--' + (item.trust || 'media')));
    if (item.pinned) badges.appendChild(makeBadge('置顶', 'badge--pin'));
    if (item.isManual) badges.appendChild(makeBadge('人工补录', 'badge--manual'));
    article.appendChild(badges);

    var title = document.createElement('h3');
    title.className = 'card-title';
    var link = document.createElement('a');
    var href = safeHref(item.url);
    if (href) {
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    link.textContent = item.title || '（无标题）';
    title.appendChild(link);
    article.appendChild(title);

    if (item.summary) {
      var summary = document.createElement('p');
      summary.className = 'card-summary';
      summary.textContent = item.summary;
      article.appendChild(summary);
    }
    if (item.pinned && item.pinNote) {
      var pinNote = document.createElement('p');
      pinNote.className = 'pin-note';
      pinNote.textContent = '推荐语：' + item.pinNote;
      article.appendChild(pinNote);
    }

    var meta = document.createElement('div');
    meta.className = 'card-meta';
    var source = document.createElement('span');
    source.className = 'meta-source';
    source.textContent = item.sourceName || '未知来源';
    meta.appendChild(source);
    var time = document.createElement('span');
    time.className = 'meta-sep';
    time.textContent = '·';
    meta.appendChild(time);
    var rel = document.createElement('time');
    rel.className = 'rel-time';
    rel.dateTime = item.publishedAt || '';
    rel.dataset.iso = item.publishedAt || '';
    rel.title = formatAbsolute(item.publishedAt);
    rel.textContent = F.formatRelative(item.publishedAt, Date.now(), timeZone);
    meta.appendChild(rel);
    if (item.product) {
      var sep = document.createElement('span');
      sep.className = 'meta-sep';
      sep.textContent = '·';
      meta.appendChild(sep);
      var product = document.createElement('span');
      product.className = 'meta-product';
      product.textContent = item.product;
      meta.appendChild(product);
    }
    article.appendChild(meta);

    var others = Array.isArray(item.alsoReportedBy) ? item.alsoReportedBy : [];
    if (others.length) {
      var details = document.createElement('details');
      details.className = 'alt-reports';
      var summaryLine = document.createElement('summary');
      summaryLine.textContent = '另外 ' + others.length + ' 家也报道';
      details.appendChild(summaryLine);
      var list = document.createElement('ul');
      others.slice(0, 5).forEach(function (o) {
        var li = document.createElement('li');
        var a = document.createElement('a');
        var otherHref = safeHref(o.url);
        if (otherHref) { a.href = otherHref; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
        a.textContent = o.sourceName || '其他来源';
        li.appendChild(a);
        list.appendChild(li);
      });
      details.appendChild(list);
      if (others.length > 5) {
        var more = document.createElement('p');
        more.className = 'alt-more';
        more.textContent = '另有 ' + (others.length - 5) + ' 家来源未展开';
        details.appendChild(more);
      }
      article.appendChild(details);
    }
    return article;
  }

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var HOT_BADGES = { surge: '发酵中', new: '新', rising: '上升' };

  function formatHotUpdated(iso) {
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('zh-CN', { timeZone: timeZone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    } catch (e) {
      return d.toLocaleString('zh-CN');
    }
  }

  function trendInfo(entry) {
    if (entry.trend === 'up') return { cls: 'hot-trend--up', text: '↑ ' + Math.abs(Math.round(entry.trendPct || 0)) + '%', title: '较 ' + (site.hot && site.hot.trendHours || 6) + ' 小时前上升' };
    if (entry.trend === 'down') return { cls: 'hot-trend--down', text: '↓ ' + Math.abs(Math.round(entry.trendPct || 0)) + '%', title: '较 ' + (site.hot && site.hot.trendHours || 6) + ' 小时前下降' };
    if (entry.trend === 'new') return { cls: 'hot-trend--new', text: '新', title: '最近 ' + (site.hot && site.hot.trendHours || 6) + ' 小时内首次出现' };
    return { cls: 'hot-trend--flat', text: '持平', title: '较 ' + (site.hot && site.hot.trendHours || 6) + ' 小时前基本持平' };
  }

  function formatHeat(value) {
    var n = Number(value) || 0;
    return Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
  }

  function makeTrendPill(entry) {
    var info = trendInfo(entry);
    var pill = document.createElement('span');
    pill.className = 'hot-trend ' + info.cls;
    pill.title = info.title;
    pill.textContent = info.text;
    return pill;
  }

  function makeStatusBadges(entry) {
    var wrap = document.createElement('span');
    wrap.className = 'hot-status-badges';
    (entry.badges || []).forEach(function (b) {
      if (b === 'new' && entry.trend === 'new') return;
      var label = HOT_BADGES[b];
      if (!label) return;
      var span = document.createElement('span');
      span.className = 'hot-badge hot-badge--' + b;
      span.textContent = label;
      wrap.appendChild(span);
    });
    return wrap;
  }

  function makeSourceSummary(entry) {
    var names = (entry.sources || []).map(function (s) { return s.sourceName; }).filter(Boolean);
    var uniq = [];
    names.forEach(function (n) { if (uniq.indexOf(n) < 0) uniq.push(n); });
    if (!uniq.length) return '未知来源';
    return uniq.slice(0, 3).join('、') + (uniq.length > 3 ? ' 等 ' + uniq.length + ' 个来源' : '');
  }

  function renderSparkline(values) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'hot-spark');
    svg.setAttribute('viewBox', '0 0 100 32');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '近 24 小时热度走势');
    var vals = Array.isArray(values) && values.length ? values : [0, 0];
    var min = Math.min.apply(null, vals);
    var max = Math.max.apply(null, vals);
    var span = max - min;
    var n = vals.length;
    var pts = vals.map(function (v, i) {
      var x = n <= 1 ? 0 : (i / (n - 1)) * 100;
      var y = span < 1e-9 ? 16 : 27 - ((v - min) / span) * 22;
      return x.toFixed(2) + ',' + y.toFixed(2);
    });
    var area = document.createElementNS(SVG_NS, 'path');
    area.setAttribute('class', 'hot-spark-area');
    area.setAttribute('d', 'M0,32 L' + pts.join(' L') + ' L100,32 Z');
    var line = document.createElementNS(SVG_NS, 'polyline');
    line.setAttribute('class', 'hot-spark-line');
    line.setAttribute('points', pts.join(' '));
    svg.appendChild(area);
    svg.appendChild(line);
    return svg;
  }

  function renderHotCard(entry, item) {
    var article = document.createElement('article');
    article.className = 'hot-card hot-card--top';
    article.dataset.id = item.id;
    article.dataset.rank = String(entry.rank);

    var top = document.createElement('div');
    top.className = 'hot-card-top';
    var rank = document.createElement('span');
    rank.className = 'hot-rank hot-rank--' + entry.rank;
    rank.textContent = 'NO.' + String(entry.rank).padStart(2, '0');
    top.appendChild(rank);
    top.appendChild(makeStatusBadges(entry));
    top.appendChild(makeTrendPill(entry));
    article.appendChild(top);

    var badges = document.createElement('div');
    badges.className = 'hot-card-badges';
    var brand = brandById.get(item.primaryBrand);
    badges.appendChild(makeBadge(brand ? brand.name : item.primaryBrand, 'badge--brand'));
    if (item.subBrand && (!brand || item.subBrand !== brand.name)) badges.appendChild(makeBadge(item.subBrand, 'badge--sub'));
    var cat = categoryById.get(item.category);
    badges.appendChild(makeBadge(cat ? cat.label : item.category, 'badge--cat'));
    badges.appendChild(makeBadge(trustLabels[item.trust] || item.trust, 'badge--trust trust--' + (item.trust || 'media')));
    article.appendChild(badges);

    var title = document.createElement('h3');
    title.className = 'hot-card-title';
    var link = document.createElement('a');
    var href = safeHref(item.url);
    if (href) { link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer'; }
    link.textContent = item.title || '（无标题）';
    title.appendChild(link);
    article.appendChild(title);

    if (item.summary) {
      var summary = document.createElement('p');
      summary.className = 'hot-card-summary';
      summary.textContent = item.summary;
      article.appendChild(summary);
    }

    var meta = document.createElement('p');
    meta.className = 'hot-card-meta';
    var count = document.createElement('span');
    count.textContent = entry.sourceCount + ' 个来源 · ' + entry.reportCount + ' 篇报道';
    meta.appendChild(count);
    meta.appendChild(document.createTextNode(' · 最新 '));
    var time = document.createElement('time');
    time.className = 'rel-time';
    time.dateTime = entry.latestAt;
    time.dataset.iso = entry.latestAt;
    time.title = formatAbsolute(entry.latestAt);
    time.textContent = F.formatRelative(entry.latestAt, Date.now(), timeZone);
    meta.appendChild(time);
    article.appendChild(meta);

    var sources = document.createElement('p');
    sources.className = 'hot-sources';
    sources.textContent = makeSourceSummary(entry);
    article.appendChild(sources);

    var foot = document.createElement('div');
    foot.className = 'hot-card-foot';
    foot.appendChild(renderSparkline(entry.sparkline));
    var heat = document.createElement('div');
    heat.className = 'hot-heat';
    var heatValue = document.createElement('strong');
    heatValue.textContent = formatHeat(entry.heatIndex);
    var heatLabel = document.createElement('span');
    heatLabel.textContent = '热度指数';
    heat.appendChild(heatValue);
    heat.appendChild(heatLabel);
    foot.appendChild(heat);
    article.appendChild(foot);
    return article;
  }

  function renderHotRow(entry, item) {
    var li = document.createElement('li');
    li.className = 'hot-row';
    li.dataset.id = item.id;
    li.dataset.rank = String(entry.rank);

    var rank = document.createElement('span');
    rank.className = 'hot-row-rank';
    rank.textContent = String(entry.rank).padStart(2, '0');
    li.appendChild(rank);

    var main = document.createElement('div');
    main.className = 'hot-row-main';
    var titleLine = document.createElement('div');
    titleLine.className = 'hot-row-title-line';
    var title = document.createElement('h3');
    title.className = 'hot-row-title';
    var link = document.createElement('a');
    var href = safeHref(item.url);
    if (href) { link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer'; }
    link.textContent = item.title || '（无标题）';
    title.appendChild(link);
    titleLine.appendChild(title);
    titleLine.appendChild(makeStatusBadges(entry));
    main.appendChild(titleLine);

    var meta = document.createElement('div');
    meta.className = 'hot-row-meta';
    var brand = brandById.get(item.primaryBrand);
    var cat = categoryById.get(item.category);
    meta.appendChild(makeBadge(brand ? brand.name : item.primaryBrand, 'badge--brand'));
    if (cat) meta.appendChild(makeBadge(cat.label, 'badge--cat'));
    meta.appendChild(makeBadge(trustLabels[item.trust] || item.trust, 'badge--trust trust--' + (item.trust || 'media')));
    var counts = document.createElement('span');
    counts.className = 'hot-row-counts';
    counts.textContent = entry.sourceCount + ' 个来源 · ' + entry.reportCount + ' 篇报道';
    meta.appendChild(counts);
    var src = document.createElement('span');
    src.className = 'hot-row-sources';
    src.textContent = makeSourceSummary(entry);
    meta.appendChild(src);
    main.appendChild(meta);
    li.appendChild(main);

    var side = document.createElement('div');
    side.className = 'hot-row-side';
    side.appendChild(makeTrendPill(entry));
    side.appendChild(renderSparkline(entry.sparkline));
    var heat = document.createElement('div');
    heat.className = 'hot-heat hot-heat--row';
    var heatValue = document.createElement('strong');
    heatValue.textContent = formatHeat(entry.heatIndex);
    var heatLabel = document.createElement('span');
    heatLabel.textContent = '热度指数';
    heat.appendChild(heatValue);
    heat.appendChild(heatLabel);
    side.appendChild(heat);
    li.appendChild(side);
    return li;
  }

  function renderHot() {
    var section = byId('hot-section');
    if (!section || isArchive) return;
    var featured = byId('hot-featured');
    var restWrap = byId('hot-rest-wrap');
    var rest = byId('hot-rest');
    if (!featured || !rest) return;
    var hotCfg = (site && site.hot) || {};
    var result = F.buildHotList(items, Object.assign({ nowMs: Date.now() }, hotCfg));
    var entries = result.entries || [];
    if (!entries.length) { section.hidden = true; return; }
    section.hidden = false;
    var updated = byId('hot-updated');
    if (updated) updated.textContent = formatHotUpdated(payload.updatedAt || result.generatedAt) || '刚刚';

    featured.textContent = '';
    var topFrag = document.createDocumentFragment();
    entries.slice(0, 3).forEach(function (entry) {
      var item = itemById.get(entry.id);
      if (item) topFrag.appendChild(renderHotCard(entry, item));
    });
    featured.appendChild(topFrag);

    var restEntries = entries.slice(3);
    rest.textContent = '';
    if (!restEntries.length) {
      if (restWrap) restWrap.hidden = true;
    } else {
      if (restWrap) restWrap.hidden = false;
      var restTitle = byId('hot-rest-title');
      if (restTitle) restTitle.textContent = '继续看 No.04–' + String(entries.length).padStart(2, '0');
      var restFrag = document.createDocumentFragment();
      restEntries.forEach(function (entry) {
        var item = itemById.get(entry.id);
        if (item) restFrag.appendChild(renderHotRow(entry, item));
      });
      rest.appendChild(restFrag);
    }
  }

  function renderFeed(pageItems) {
    feedEl.textContent = '';
    var groups = F.groupByDay(pageItems, { timeZone: timeZone, nowMs: Date.now() });
    var frag = document.createDocumentFragment();
    groups.forEach(function (group) {
      var section = document.createElement('section');
      section.className = 'day-group';
      var h2 = document.createElement('h2');
      h2.className = 'day-title';
      var label = document.createElement('span');
      label.textContent = group.label;
      var count = document.createElement('span');
      count.className = 'day-count';
      count.textContent = group.items.length + ' 条';
      h2.appendChild(label);
      h2.appendChild(count);
      section.appendChild(h2);
      var cards = document.createElement('div');
      cards.className = 'cards';
      group.items.forEach(function (item) { cards.appendChild(renderCard(item, false)); });
      section.appendChild(cards);
      frag.appendChild(section);
    });
    feedEl.appendChild(frag);
  }

  function renderBrandChips() {
    if (!controls.brandFilter) return;
    var counts = F.filterCounts(items, Object.assign({}, state, { brand: 'all', range: state.range }), Date.now());
    controls.brandFilter.textContent = '';
    var frag = document.createDocumentFragment();
    var entries = [{ id: 'all', name: '全部' }].concat(brands.map(function (b) { return { id: b.id, name: b.name }; }));
    entries.forEach(function (entry) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'brand-chip' + (state.brand === entry.id ? ' active' : '');
      btn.dataset.brand = entry.id;
      btn.setAttribute('aria-pressed', state.brand === entry.id ? 'true' : 'false');
      var name = document.createElement('span');
      name.textContent = entry.name;
      var num = document.createElement('span');
      num.className = 'chip-count';
      num.textContent = String(counts[entry.id] || 0);
      btn.appendChild(name);
      btn.appendChild(num);
      frag.appendChild(btn);
    });
    controls.brandFilter.appendChild(frag);
  }

  function renderBrandOverview() {
    if (!controls.brandOverview) return;
    var nowMs = Date.now();
    var windowDays = Number(site.recentWindowDays) || 7;
    var recent = items.filter(function (i) { return F.itemTime(i) >= nowMs - windowDays * F.DAY && F.itemTime(i) <= nowMs + F.DAY; });
    var counts = F.countBy(recent, 'primaryBrand');
    controls.brandOverview.textContent = '';
    brands.forEach(function (b) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'overview-brand' + (state.brand === b.id ? ' active' : '');
      btn.dataset.overviewBrand = b.id;
      var name = document.createElement('span');
      name.textContent = b.name;
      var num = document.createElement('span');
      num.className = 'overview-count';
      num.textContent = String(counts[b.id] || 0);
      btn.appendChild(name);
      btn.appendChild(num);
      li.appendChild(btn);
      controls.brandOverview.appendChild(li);
    });
  }

  function renderSourceHealth() {
    if (!controls.sourceHealth) return;
    var health = payload.sourceHealth || {};
    var sources = Array.isArray(health.sources) ? health.sources.slice() : [];
    var statusLabel = { ok: '正常', not_modified: '无变化', fallback_cached: '缓存兜底', failed: '失败', disabled: '已禁用' };
    var priority = { failed: 0, fallback_cached: 1, ok: 2, not_modified: 3, disabled: 4 };
    sources.sort(function (a, b) { return (priority[a.status] == null ? 9 : priority[a.status]) - (priority[b.status] == null ? 9 : priority[b.status]); });
    controls.sourceHealth.textContent = '';
    if (!sources.length) {
      var p = document.createElement('p');
      p.className = 'muted';
      p.textContent = '尚无来源状态数据。';
      controls.sourceHealth.appendChild(p);
      return;
    }
    var shown = sources.filter(function (s) { return s.status !== 'disabled'; });
    if (!shown.length) shown = sources;
    shown.slice(0, 12).forEach(function (s) {
      var row = document.createElement('div');
      row.className = 'health-row';
      row.dataset.status = s.status || 'unknown';
      if (s.error) row.title = String(s.error).slice(0, 300);
      var dot = document.createElement('span');
      dot.className = 'health-dot';
      dot.setAttribute('aria-hidden', 'true');
      row.appendChild(dot);
      var main = document.createElement('div');
      main.className = 'health-main';
      var top = document.createElement('div');
      top.className = 'health-name-line';
      var name = document.createElement('span');
      name.className = 'health-name';
      name.textContent = s.name || s.sourceId || '来源';
      top.appendChild(name);
      var st = document.createElement('span');
      st.className = 'health-status';
      st.textContent = statusLabel[s.status] || s.status || '未知';
      top.appendChild(st);
      main.appendChild(top);
      var meta = document.createElement('div');
      meta.className = 'health-meta';
      meta.textContent = s.lastSuccessAt ? '最近成功 ' + F.formatRelative(s.lastSuccessAt, Date.now(), timeZone) : '尚无成功记录';
      main.appendChild(meta);
      row.appendChild(main);
      controls.sourceHealth.appendChild(row);
    });
    if (sources.length > shown.length) {
      var extra = document.createElement('p');
      extra.className = 'health-extra muted';
      extra.textContent = '另有 ' + (sources.length - shown.length) + ' 个来源未显示';
      controls.sourceHealth.appendChild(extra);
    }
  }

  function renderStats() {
    var el24 = byId('stat-24h');
    if (!el24) return;
    var health = payload.sourceHealth || {};
    var stats = F.computeStats(items, { nowMs: Date.now(), enabledSources: (health.sources || []).filter(function (s) { return s.status !== 'disabled'; }).length });
    el24.textContent = String(stats.last24h);
    if (byId('stat-official')) byId('stat-official').textContent = String(stats.official7d);
    if (byId('stat-brands')) byId('stat-brands').textContent = String(stats.brands) + '/' + brands.length;
    if (byId('stat-sources')) byId('stat-sources').textContent = String(stats.sources);
  }

  function updateHeaderAndStale() {
    var iso = payload.updatedAt || '';
    if (controls.updatedAt) {
      controls.updatedAt.dateTime = iso;
      controls.updatedAt.textContent = formatAbsolute(iso) || '未知';
      controls.updatedAt.title = iso;
    }
    if (controls.updatedRelative) controls.updatedRelative.textContent = iso ? '（' + F.formatRelative(iso, Date.now(), timeZone) + '）' : '';
    if (controls.staleBanner) {
      var stale = F.isStale(Date.now(), iso, site.staleHours);
      controls.staleBanner.hidden = !stale;
      if (stale) {
        var hours = Number(site.staleHours) || 6;
        controls.staleBanner.textContent = iso
          ? '数据已超过 ' + hours + ' 小时未更新，当前展示的是最近一次成功抓取的结果；抓取任务可能延迟或失败。'
          : '尚无抓取时间记录，当前数据可能不是最新。';
      }
    }
  }

  function refreshTimes() {
    var now = Date.now();
    var nodes = document.querySelectorAll('.rel-time[data-iso]');
    for (var i = 0; i < nodes.length; i++) nodes[i].textContent = F.formatRelative(nodes[i].dataset.iso, now, timeZone);
    updateHeaderAndStale();
    renderStats();
  }

  function updateSummary(total, shown) {
    if (!controls.summary) return;
    var text = total === 1 ? '1 条动态' : total + ' 条动态';
    if (total > shown) text += ' · 已显示 ' + shown + ' 条';
    if (hasActiveFilters()) text += ' · 已应用筛选';
    controls.summary.textContent = text;
  }

  function applyFilters(options) {
    var opts = options || {};
    if (opts.resetPage !== false) visibleCount = pageSize;
    var nowMs = Date.now();
    var filtered = F.sortItems(F.filterItems(items, state, { nowMs: nowMs }));
    var page = F.paginate(filtered, visibleCount);
    renderFeed(page.items);
    renderBrandChips();
    renderBrandOverview();
    updateSummary(page.total, page.items.length);
    if (controls.empty) controls.empty.hidden = page.total !== 0;
    if (controls.reset) controls.reset.hidden = !hasActiveFilters();
    if (controls.loadMore) {
      controls.loadMore.hidden = !page.hasMore;
      controls.loadMore.textContent = '加载更多（剩余 ' + Math.max(0, page.total - page.items.length) + ' 条）';
    }
    writeStateToUrl();
  }

  function resetFilters() {
    state = F.validateFilterState({}, { brands: brands.map(function (b) { return b.id; }), categories: categories.map(function (c) { return c.id; }), isArchive: isArchive });
    syncControls();
    applyFilters();
  }

  function scrollToFeed() {
    var target = byId('feed-top') || feedEl;
    if (target && target.scrollIntoView) target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  }

  function setBrand(brandId, fromOverview) {
    state.brand = brandId;
    applyFilters();
    if (fromOverview) scrollToFeed();
  }

  setupSelects();
  syncControls();

  if (controls.issuesItem && !site.issuesUrl) controls.issuesItem.hidden = true;

  if (controls.search) {
    controls.search.addEventListener('compositionstart', function () { composing = true; });
    controls.search.addEventListener('compositionend', function () {
      composing = false;
      state.q = controls.search.value.trim().slice(0, 80);
      applyFilters();
    });
    controls.search.addEventListener('input', function () {
      if (composing) return;
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        state.q = controls.search.value.trim().slice(0, 80);
        applyFilters();
      }, 150);
    });
  }
  if (controls.scope) controls.scope.addEventListener('change', function () { state.scope = controls.scope.value; applyFilters(); });
  if (controls.category) controls.category.addEventListener('change', function () { state.category = controls.category.value; applyFilters(); });
  if (controls.trust) controls.trust.addEventListener('change', function () { state.trust = controls.trust.value; applyFilters(); });
  if (controls.range) controls.range.addEventListener('change', function () { state.range = controls.range.value; applyFilters(); });
  if (controls.reset) controls.reset.addEventListener('click', resetFilters);
  if (controls.emptyReset) controls.emptyReset.addEventListener('click', resetFilters);
  if (controls.loadMore) controls.loadMore.addEventListener('click', function () { visibleCount += pageSize; applyFilters({ resetPage: false }); });
  if (controls.brandFilter) controls.brandFilter.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-brand]') : null;
    if (btn) setBrand(btn.dataset.brand, false);
  });
  if (controls.brandOverview) controls.brandOverview.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-overview-brand]') : null;
    if (btn) setBrand(btn.dataset.overviewBrand, true);
  });
  var hotHow = byId('hot-how-btn');
  if (hotHow) hotHow.addEventListener('click', function () {
    var method = byId('hot-method');
    if (!method) return;
    method.open = true;
    if (method.scrollIntoView) method.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' });
  });
  document.addEventListener('keydown', function (ev) {
    var target = ev.target || {};
    var tag = String(target.tagName || '').toLowerCase();
    var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    if (ev.key === '/' && !typing && controls.search) {
      ev.preventDefault();
      controls.search.focus();
      controls.search.select();
    } else if (ev.key === 'Escape' && controls.search && document.activeElement === controls.search) {
      if (controls.search.value) {
        controls.search.value = '';
        state.q = '';
        applyFilters();
      } else {
        controls.search.blur();
      }
    }
  });

  renderHot();
  renderSourceHealth();
  updateHeaderAndStale();
  renderStats();
  applyFilters();
  setInterval(refreshTimes, 60000);
})();
