import fs from 'node:fs';
import path from 'node:path';
import { applyCuration, loadCuration } from './curation.mjs';
import { loadAllShards, readHealth, writeTextAtomic } from './store.mjs';
import { buildRss } from './rss.mjs';
import { DAY_MS, escapeHtml, monthKeyInTz, monthLabel, serializeForScript, truncateText } from './utils.mjs';

const FAVICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%230f766e'/%3E%3Ctext x='32' y='43' text-anchor='middle' font-family='sans-serif' font-size='32' font-weight='700' fill='%23ffffff'%3EM%3C/text%3E%3C/svg%3E";
const TRUST_LABELS = { official: '官方', regulator: '监管公开信息', media: '媒体报道', rumor: '爆料·待证实' };
const SOURCE_TYPE_LABELS = { official: '官方', media: '媒体', regulator: '监管' };
const HEALTH_LABELS = { ok: '正常', not_modified: '无变化', fallback_cached: '缓存兜底', failed: '失败', disabled: '已禁用' };

function formatDateTime(iso, timeZone) {
  const d = new Date(iso || '');
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  return get('year') + '-' + get('month') + '-' + get('day') + ' ' + get('hour') + ':' + get('minute');
}

function relativeTime(iso, nowMs) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const min = Math.max(0, Math.floor((nowMs - t) / 60000));
  if (min < 1) return '刚刚';
  if (min < 60) return min + ' 分钟前';
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + ' 小时前';
  const day = Math.floor(hr / 24);
  if (day < 30) return day + ' 天前';
  return Math.floor(day / 30) + ' 个月前';
}

function configuredIssuesUrl(site) {
  const url = String(site.issuesUrl || '').trim();
  if (!url || /OWNER|example\.com/i.test(url)) return '';
  return /^https?:\/\//i.test(url) ? url : '';
}

function issueFooterHtml(site) {
  const url = configuredIssuesUrl(site);
  return url ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">反馈 / 下架</a>' : '';
}

function issueLinkHtml(site) {
  const url = configuredIssuesUrl(site);
  if (!url) return '<span class="muted">反馈入口尚未配置：部署前在 <code>config/site.json</code> 的 <code>issuesUrl</code> 填入仓库 Issues 地址。</span>';
  return '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">通过仓库 Issues 提交纠错或下架请求</a>';
}

function fillTemplate(template, tokens) {
  const out = template.replace(/__([A-Z][A-Z0-9_]*)__/g, (match, key) => (Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : match));
  const leftover = out.match(/__[A-Z][A-Z0-9_]*__/);
  if (leftover) throw new Error('模板占位符未替换: ' + leftover[0]);
  return out;
}

function sortByDateDesc(items) {
  return [...items].sort((a, b) => {
    const ta = Date.parse(a.publishedAt || '') || 0;
    const tb = Date.parse(b.publishedAt || '') || 0;
    if (tb !== ta) return tb - ta;
    return String(a.id).localeCompare(String(b.id));
  });
}

function leaderOf(item) {
  if (!Array.isArray(item.reports) || !item.reports.length) return {};
  return item.reports.find((r) => r.canonicalUrl === item.leaderUrl) || item.reports[0];
}

function toClientItem(item) {
  const leader = leaderOf(item);
  return {
    id: item.id,
    title: item.title,
    summary: item.summary || '',
    url: item.url || leader.canonicalUrl || '',
    sourceName: leader.sourceName || (item.isManual ? '人工补录' : '未知来源'),
    sourceType: leader.sourceType || 'media',
    trust: item.trust,
    publishedAt: item.publishedAt,
    primaryBrand: item.primaryBrand,
    subBrand: item.subBrand || '',
    relatedBrands: item.relatedBrands || [],
    category: item.category,
    scope: item.scope,
    product: item.product || '',
    importance: item.importance || 2,
    origin: item.origin || 'auto',
    isManual: !!item.isManual,
    pinned: !!item.pinned,
    pinNote: item.pinNote || '',
    pinOrder: item.pinOrder == null ? null : item.pinOrder,
    pinUntil: item.pinUntil || null,
    alsoReportedBy: (item.alsoReportedBy || []).map((o) => ({ sourceName: o.sourceName, url: o.url }))
  };
}

function pickPinnedIds(visible) {
  return visible
    .filter((i) => i.pinned)
    .sort((a, b) => (a.pinOrder == null ? 999 : a.pinOrder) - (b.pinOrder == null ? 999 : b.pinOrder) || (b.importance || 0) - (a.importance || 0))
    .slice(0, 5)
    .map((i) => i.id);
}

function groupByMonth(visible, timeZone) {
  const map = new Map();
  for (const item of sortByDateDesc(visible)) {
    const month = monthKeyInTz(item.publishedAt, timeZone);
    if (!month) continue;
    if (!map.has(month)) map.set(month, []);
    map.get(month).push(item);
  }
  return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, items]) => ({
    month,
    label: monthLabel(month),
    items,
    total: items.length,
    official: items.filter((i) => i.trust === 'official' || i.trust === 'regulator').length,
    rumor: items.filter((i) => i.trust === 'rumor').length
  }));
}

function commonTokens({ config, health, updatedAt, nowMs, display }) {
  const site = config.site;
  const issuesUrl = configuredIssuesUrl(site);
  return {
    LANG: escapeHtml(site.locale),
    FAVICON,
    SITE_NAME: escapeHtml(site.name),
    SUBTITLE: escapeHtml(site.subtitle),
    STYLE_HREF: escapeHtml(display.styleHref),
    THEME_SRC: escapeHtml(display.themeSrc),
    HOME_HREF: escapeHtml(display.homeHref),
    ARCHIVE_HREF: escapeHtml(display.archiveHref),
    ABOUT_HREF: escapeHtml(display.aboutHref),
    RSS_HREF: escapeHtml(display.rssHref),
    ISSUES_URL: escapeHtml(issuesUrl || '#'),
    ISSUES_FOOTER: issueFooterHtml(site),
    YEAR: String(new Date(nowMs).getUTCFullYear()),
    UPDATED_ISO: escapeHtml(updatedAt),
    UPDATED_TEXT: escapeHtml(formatDateTime(updatedAt, site.timezone)),
    UPDATED_RELATIVE: ''
  };
}

function pagePayload({ pageType, config, items, pinnedIds, health, updatedAt, display, archiveMonths }) {
  const site = config.site;
  return {
    pageType,
    site: {
      name: site.name,
      subtitle: site.subtitle,
      description: site.description,
      locale: site.locale,
      timezone: site.timezone,
      staleHours: site.staleHours,
      pageSize: site.pageSize,
      recentWindowDays: site.recentWindowDays,
      issuesUrl: configuredIssuesUrl(site)
    },
    updatedAt,
    brands: config.brands.map((b) => ({ id: b.id, name: b.name, en: b.en || '' })),
    categories: config.categories.map((c) => ({ id: c.id, label: c.label, scope: c.scope })),
    trustLabels: TRUST_LABELS,
    items: items.map(toClientItem),
    focusIds: pinnedIds,
    archiveMonths: archiveMonths || [],
    sourceHealth: {
      updatedAt: health?.updatedAt || null,
      sources: Array.isArray(health?.sources) ? health.sources.map((s) => ({
        sourceId: s.sourceId, name: s.name, status: s.status, error: s.error || null,
        lastSuccessAt: s.lastSuccessAt || null, consecutiveFailures: s.consecutiveFailures || 0
      })) : []
    },
    links: {
      home: display.homeHref, archiveIndex: display.archiveHref, archiveIndexBase: display.archiveIndexBase || null,
      about: display.aboutHref, rss: display.rssHref, data: display.dataSrc || ''
    }
  };
}

function archiveCardsHtml(months, prefix) {
  if (!months.length) return '<div class="info-card"><p class="muted">暂无归档内容。</p></div>';
  return '<div class="month-grid">' + months.map((m) => [
    '<a class="month-card" href="' + escapeHtml(prefix + m.month + '.html') + '">',
    '  <span class="month-title">' + escapeHtml(m.label) + '</span>',
    '  <span class="month-meta">' + m.total + ' 条动态</span>',
    '  <span class="month-tags"><span>官方 ' + m.official + '</span><span>爆料 ' + m.rumor + '</span><span>其他 ' + Math.max(0, m.total - m.official - m.rumor) + '</span></span>',
    '</a>'
  ].join('\n')).join('\n') + '</div>';
}

function sourceListHtml(config, health) {
  const statusById = new Map((health?.sources || []).map((s) => [s.sourceId, s]));
  return '<ul class="source-list">' + config.sources.map((s) => {
    const h = statusById.get(s.id);
    const status = s.enabled ? (h?.status || '待抓取') : '已禁用';
    const meta = [SOURCE_TYPE_LABELS[s.sourceType] || s.sourceType, 'Tier ' + (s.tier || '-'), HEALTH_LABELS[status] || status].join(' · ');
    const extra = !s.enabled && s.disabledReason ? '<span class="source-meta">原因：' + escapeHtml(s.disabledReason) + '</span>' : '';
    return '<li><span class="source-name">' + escapeHtml(s.name) + '</span><span class="source-meta">' + escapeHtml(meta) + '</span>' + extra + '</li>';
  }).join('') + '</ul>';
}

function aboutBodyHtml({ config, health, updatedAt, nowMs }) {
  const site = config.site;
  const scopes = { product: '核心产品', industry: '行业动态' };
  const brands = config.brands.map((b) => '<span><strong>' + escapeHtml(b.name) + '</strong> · ' + escapeHtml((b.subBrands || []).join('、')) + '</span>').join('');
  const cats = config.categories.map((c) => '<span>' + escapeHtml(c.label) + ' · ' + escapeHtml(scopes[c.scope] || c.scope) + '</span>').join('');
  const trust = Object.entries(TRUST_LABELS).map(([id, label]) => '<span><strong>' + escapeHtml(label) + '</strong> · <code>' + escapeHtml(id) + '</code></span>').join('');
  const updatedText = formatDateTime(updatedAt, site.timezone);
  return [
    '<section class="info-card">',
    '  <h2>这个站点做什么</h2>',
    '  <p>' + escapeHtml(site.description) + '</p>',
    '  <div class="callout">「' + escapeHtml(site.name) + '」自动聚合华为、荣耀、小米系、OPPO 系、vivo 系、realme、中兴系、魅族 8 家厂商的公开动态，并支持置顶、隐藏、字段覆盖与人工补录。页面是纯静态站点，不设登录、评论或服务端。</div>',
    '  <p>当前记录的最近一次数据更新时间为 <strong>' + escapeHtml(updatedText || '未知') + '</strong>（' + escapeHtml(site.timezone) + '）。首页展示最近 ' + escapeHtml(String(site.homeWindowDays)) + ' 天，更早内容见月度归档。</p>',
    '</section>',
    '<section class="info-card">',
    '  <h2>收录范围</h2>',
    '  <h3>收录</h3>',
    '  <ul>',
    '    <li><strong>核心产品动态：</strong>新机、平板、穿戴、PC、耳机等新品发布，官方预热与发布会定档，开售与定价，系统更新与推送计划，入网/3C/型号核准，爆料与传闻，与产品相关的专利和自研技术。</li>',
    '    <li><strong>行业动态：</strong>财报与业绩、出货量与市场份额、组织人事变动、战略合作/投资/收购/生态大会，以及重要行业数据。</li>',
    '  </ul>',
    '  <h3>不收录</h3>',
    '  <ul>',
    '    <li>不属于 8 家厂商，或不涉及手机/消费电子/公司层面的内容。</li>',
    '    <li>纯促销广告（领券、抽奖、直播带货等）、纯股价行情、纯评测/开箱/教程/导购、招聘信息。</li>',
    '    <li>无信源的爆料：无法指认爆料者、媒体、机构或供应链来源的传闻不收。</li>',
    '    <li>汽车与家电单品发布（如问界、小米汽车、纯家电新品）；但厂商层面的财报、人事、战略等公司动态仍会收录。</li>',
    '  </ul>',
    '</section>',
    '<section class="info-card">',
    '  <h2>厂商分组</h2>',
    '  <div class="tag-list">' + brands + '</div>',
    '  <p class="muted">子品牌并入所属厂商组展示；跨品牌内容只保留一个主归属，其余写入关联品牌，不重复展示。</p>',
    '</section>',
    '<section class="info-card">',
    '  <h2>事件类型与可信度</h2>',
    '  <h3>事件类型（按优先级命中）</h3>',
    '  <div class="tag-list">' + cats + '</div>',
    '  <h3>可信度标识</h3>',
    '  <div class="tag-list">' + trust + '</div>',
    '  <p>官方来源的内容标为「官方」；媒体内容若含明确爆料信号标为「爆料·待证实」，并保留原始归因，不把传闻写成事实。标题与短摘要（一般不超过 140 字；AI 摘要不超过 70 字）之外不转载全文，也不抓取或外链新闻图片。</p>',
    '</section>',
    '<section class="info-card">',
    '  <h2>更新与抓取</h2>',
    '  <p>站点由 GitHub Actions 每 30 分钟尝试抓取一次并重建静态页面；支持条件请求与增量缓存，单个来源失败时优先使用该来源上次缓存，全部失败或失败比例达到阈值时保留旧数据并告警。页面顶部在数据超过 ' + escapeHtml(String(site.staleHours)) + ' 小时未更新时显示提示。</p>',
    '  <p>自动流程先做确定性品牌匹配与噪音预筛；配置了百炼密钥时再对候选条目做可选的 AI 质量判定、分类与短摘要，未配置或调用失败时自动回退到纯规则分类。</p>',
    '</section>',
    '<section class="info-card">',
    '  <h2>来源列表</h2>',
    '  <p>目前启用的来源与禁用说明如下；来源失败或回退状态会显示在首页侧边栏。</p>',
    '  ' + sourceListHtml(config, health),
    '</section>',
    '<section class="info-card">',
    '  <h2>人工精选与纠错</h2>',
    '  <p>人工精选通过仓库中的 <code>data/curation.json</code> 完成，提交或修改后由工作流校验并重建站点；本页面不提供网页管理后台。</p>',
    '  <ul>',
    '    <li><code>pins</code>：把某个 URL 对应的动态置顶到「今日焦点」，可写推荐语 <code>note</code> 和过期时间 <code>until</code>。</li>',
    '    <li><code>hidden</code>：隐藏指定 URL 对应的整条事件（含同事件的其它来源），优先于置顶和覆盖。</li>',
    '    <li><code>overrides</code>：按字段修正标题、摘要、分类、scope、品牌、可信度、重要度等。</li>',
    '    <li><code>manual</code>：人工补录官方公告或媒体链接，字段包括 <code>id</code>、<code>url</code>、<code>title</code>、<code>sourceName</code>、<code>sourceType</code>、<code>publishedAt</code>、<code>primaryBrand</code>、<code>category</code> 等。</li>',
    '  </ul>',
    '  <div class="callout">' + issueLinkHtml(site) + '</div>',
    '</section>',
    '<section class="info-card">',
    '  <h2>版权与免责声明</h2>',
    '  <p>本站聚合的内容版权归原作者与来源媒体所有；本站只展示标题、短摘要和原文链接，用于信息索引。若来源站点要求下架或更正，请通过上方反馈入口联系。</p>',
    '  <div class="callout warn-callout">爆料、传闻与入网认证信息仅作线索参考，最终信息请以厂商官方发布为准。本站与所列厂商、媒体无隶属关系。</div>',
    '</section>'
  ].join('\n');
}

function tokenReplacement(template, tokens) {
  return fillTemplate(template, tokens);
}

/** Read data, apply curation, render all pages and write the dist directory. */
export function renderAndWrite({ rootDir, dataDir, distDir, config, now = new Date() }) {
  const site = config.site;
  const tz = site.timezone;
  const nowMs = new Date(now).getTime();
  const templatesDir = path.join(rootDir, 'site', 'templates');
  const assetsDir = path.join(rootDir, 'site', 'assets');
  const tplIndex = fs.readFileSync(path.join(templatesDir, 'index.html'), 'utf8');
  const tplArchive = fs.readFileSync(path.join(templatesDir, 'archive-index.html'), 'utf8');
  const tplAbout = fs.readFileSync(path.join(templatesDir, 'about.html'), 'utf8');

  const curation = loadCuration(path.join(dataDir, 'curation.json'), { brands: config.brands, categories: config.categories }, { allowMissing: true });
  const shards = loadAllShards(dataDir);
  const visible = applyCuration(shards.flatMap((s) => s.items), curation, { now });
  const sorted = sortByDateDesc(visible);
  const health = readHealth(dataDir);
  const updatedAt = health?.updatedAt || (sorted[0]?.publishedAt || new Date(nowMs).toISOString());

  // Home: latest N days plus any pinned visible item (even if older than window).
  const cutoff = nowMs - site.homeWindowDays * DAY_MS;
  const windowItems = sorted.filter((i) => (Date.parse(i.publishedAt || '') || 0) >= cutoff);
  const pinnedItems = sorted.filter((i) => i.pinned);
  const homeMap = new Map();
  for (const item of windowItems) homeMap.set(item.id, item);
  for (const item of pinnedItems) homeMap.set(item.id, item);
  const homeItems = sortByDateDesc([...homeMap.values()]);
  const pinnedIds = pickPinnedIds(sorted);

  // Write static assets.
  const assetsOut = path.join(distDir, 'assets');
  for (const name of ['styles.css', 'theme.js', 'filter-core.js', 'app.js']) {
    writeTextAtomic(path.join(assetsOut, name), fs.readFileSync(path.join(assetsDir, name), 'utf8'));
  }

  const monthGroups = groupByMonth(sorted, tz);
  const archiveIndexRow = monthGroups.map((g) => ({ month: g.month, label: g.label, total: g.total, official: g.official, rumor: g.rumor }));

  // Home page.
  const homeDisplay = {
    styleHref: './assets/styles.css', themeSrc: './assets/theme.js', dataSrc: './assets/page-home.js',
    filterSrc: './assets/filter-core.js', appSrc: './assets/app.js',
    homeHref: './index.html', archiveHref: './archive/index.html', aboutHref: './about.html', rssHref: './feed.xml'
  };
  const homeTokens = {
    ...commonTokens({ config, health, updatedAt, nowMs, display: homeDisplay }),
    TITLE: escapeHtml(site.name + ' · ' + site.subtitle),
    DESCRIPTION: escapeHtml(site.description),
    CANONICAL: escapeHtml(site.siteUrl),
    PAGE_TYPE: 'home',
    BREADCRUMB: '',
    HERO_TITLE: escapeHtml(site.subtitle),
    HERO_DESC: escapeHtml(site.description),
    STATS_BLOCK: [
      '<div class="stats-grid" aria-label="站点概览">',
      '  <div class="stat-card"><span class="stat-value" id="stat-24h">0</span><span class="stat-label">近 24 小时更新</span></div>',
      '  <div class="stat-card"><span class="stat-value" id="stat-official">0</span><span class="stat-label">近 7 天官方动态</span></div>',
      '  <div class="stat-card"><span class="stat-value" id="stat-brands">0/' + config.brands.length + '</span><span class="stat-label">覆盖厂商（近 7 天）</span></div>',
      '  <div class="stat-card"><span class="stat-value" id="stat-sources">0</span><span class="stat-label">启用来源</span></div>',
      '</div>'
    ].join('\n'),
    FOCUS_BLOCK: [
      '<section class="focus-section" id="focus-section" hidden>',
      '  <div class="section-head"><h2>今日焦点</h2><span class="section-note">人工置顶优先，其余按近 24 小时重要性自动补齐</span></div>',
      '  <div class="focus-grid" id="focus-list"></div>',
      '</section>'
    ].join('\n'),
    TIME_FILTER_BLOCK: '<label class="select-label"><span>时间</span><select id="range-filter"></select></label>',
    DATA_SRC: escapeHtml(homeDisplay.dataSrc),
    FILTER_SRC: escapeHtml(homeDisplay.filterSrc),
    APP_SRC: escapeHtml(homeDisplay.appSrc)
  };
  const homeHtml = tokenReplacement(tplIndex, homeTokens);
  const homePayload = pagePayload({ pageType: 'home', config, items: homeItems, pinnedIds, health, updatedAt, display: homeDisplay, archiveMonths: archiveIndexRow.map((m) => ({ ...m, url: 'archive/' + m.month + '.html' })) });
  writeTextAtomic(path.join(distDir, 'index.html'), homeHtml);
  writeTextAtomic(path.join(assetsOut, 'page-home.js'), 'window.__PHONE_NEWS_PAGE__ = ' + serializeForScript(homePayload) + ';\n');

  // Archive index page.
  const archiveDisplay = {
    styleHref: '../assets/styles.css', themeSrc: '../assets/theme.js',
    homeHref: '../index.html', archiveHref: './index.html', aboutHref: '../about.html', rssHref: '../feed.xml'
  };
  const archiveTokens = {
    ...commonTokens({ config, health, updatedAt, nowMs, display: archiveDisplay }),
    TITLE: escapeHtml('月度归档 · ' + site.name),
    DESCRIPTION: escapeHtml('按月份浏览' + site.name + '收录的国产手机厂商动态。'),
    CANONICAL: escapeHtml(site.siteUrl + 'archive/'),
    ARCHIVE_BODY: archiveCardsHtml(archiveIndexRow, './')
  };
  writeTextAtomic(path.join(distDir, 'archive', 'index.html'), tokenReplacement(tplArchive, archiveTokens));

  // Month archive pages.
  for (const group of monthGroups) {
    const display = {
      styleHref: '../assets/styles.css', themeSrc: '../assets/theme.js', dataSrc: '../assets/page-' + group.month + '.js',
      filterSrc: '../assets/filter-core.js', appSrc: '../assets/app.js',
      homeHref: '../index.html', archiveHref: './index.html', aboutHref: '../about.html', rssHref: '../feed.xml'
    };
    const monthPinned = pickPinnedIds(group.items);
    const tokens = {
      ...commonTokens({ config, health, updatedAt, nowMs, display }),
      TITLE: escapeHtml(group.label + '归档 · ' + site.name),
      DESCRIPTION: escapeHtml(group.label + '收录的国产手机厂商动态，共 ' + group.total + ' 条。'),
      CANONICAL: escapeHtml(site.siteUrl + 'archive/' + group.month + '.html'),
      PAGE_TYPE: 'archive',
      BREADCRUMB: '<div class="breadcrumb"><a href="../index.html">首页</a> / <a href="./index.html">归档</a> / ' + escapeHtml(group.label) + '</div>',
      HERO_TITLE: escapeHtml(group.label + '归档'),
      HERO_DESC: escapeHtml('本月共收录 ' + group.total + ' 条动态：官方 ' + group.official + ' 条，爆料 ' + group.rumor + ' 条，其他 ' + Math.max(0, group.total - group.official - group.rumor) + ' 条。'),
      STATS_BLOCK: '',
      FOCUS_BLOCK: '',
      TIME_FILTER_BLOCK: '',
      DATA_SRC: escapeHtml(display.dataSrc),
      FILTER_SRC: escapeHtml(display.filterSrc),
      APP_SRC: escapeHtml(display.appSrc)
    };
    const html = tokenReplacement(tplIndex, tokens);
    const payload = pagePayload({ pageType: 'archive', config, items: group.items, pinnedIds: monthPinned, health, updatedAt, display, archiveMonths: archiveIndexRow.map((m) => ({ ...m, url: './' + m.month + '.html' })) });
    writeTextAtomic(path.join(distDir, 'archive', group.month + '.html'), html);
    writeTextAtomic(path.join(assetsOut, 'page-' + group.month + '.js'), 'window.__PHONE_NEWS_PAGE__ = ' + serializeForScript(payload) + ';\n');
  }

  // About page.
  const aboutDisplay = {
    styleHref: './assets/styles.css', themeSrc: './assets/theme.js',
    homeHref: './index.html', archiveHref: './archive/index.html', aboutHref: './about.html', rssHref: './feed.xml'
  };
  const aboutTokens = {
    ...commonTokens({ config, health, updatedAt, nowMs, display: aboutDisplay }),
    TITLE: escapeHtml('关于 · ' + site.name),
    DESCRIPTION: escapeHtml('关于' + site.name + '：收录范围、分类与可信度、来源列表、更新机制、人工精选与免责声明。'),
    CANONICAL: escapeHtml(site.siteUrl + 'about.html'),
    ABOUT_BODY: aboutBodyHtml({ config, health, updatedAt, nowMs })
  };
  writeTextAtomic(path.join(distDir, 'about.html'), tokenReplacement(tplAbout, aboutTokens));

  // RSS feed.
  writeTextAtomic(path.join(distDir, 'feed.xml'), buildRss(sorted, { site, brands: config.brands, categories: config.categories }));

  return {
    totalVisible: sorted.length,
    homeCount: homeItems.length,
    pinnedCount: pinnedIds.length,
    months: archiveIndexRow,
    updatedAt,
    distDir
  };
}
