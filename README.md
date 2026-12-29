# 机讯 · 国产手机厂商动态

一个公开的静态资讯站，用来持续收集国内 8 家核心手机厂商的产品动态与行业信息，并支持人工精选。

- 厂商分组：华为、荣耀、小米系（小米/REDMI/POCO/米家/玄戒）、OPPO 系（OPPO/一加）、vivo 系（vivo/iQOO）、realme、中兴系（中兴/努比亚/红魔）、魅族。
- 内容范围：核心产品动态（新品、预热、开售价格、系统更新、入网认证、爆料、专利研发）+ 行业动态（财报、人事、战略合作等）。
- 形态：静态 HTML + 客户端筛选 + 月度归档 + RSS；不含登录、评论、数据库或网页管理后台。
- 技术栈：Node.js 24（ESM 脚本）、原生 HTML/CSS/JS、`fast-xml-parser`、`cheerio`、`opencc-js`（繁体转简体）、Node 内置测试运行器。

## 当前状态

- 最近一次真实抓取快照：96 条可见动态（随每次抓取增长），8 个厂商分组均有内容；realme 官方新闻中心已自动接入（保留 1 条人工补录用于较旧条目与去重兜底），中兴系（红魔）保留 1 条官方人工补录。
- 启用的来源：12 个（7 个媒体 RSS + 5 个官网静态页/内嵌 JSON）。已接入第一批新增来源：realme 官方新闻中心（台湾）、钛媒体、快科技·业界相关。
- 自动化：`.github/workflows/ci.yml` 负责离线测试，`.github/workflows/update.yml` 负责每 30 分钟抓取/构建/提交/GitHub Pages 部署与失败告警。
- 首页「热点榜」：按 48 小时窗口、独立出版方（`publisher`）去重、24 小时半衰期实时计算热度（详见「热点榜怎么算」与 `config/site.json` 的 `hot` 配置），前 3 名大卡片 + No.04–10 列表，展示趋势、来源数、24 小时走势和热度指数。
- 来源与聚类治理：快科技三个频道配置同一 `publisher: "mydrivers"`，热点榜与「另外 N 家也报道」按出版方计数；事件聚类允许高相似度的「预热官宣 ↔ 新品发布」跨分类合并，入库与每次抓取会自动对存量事件重聚类。
- 部署目标：公开仓库 `pythonlol/phone_news`（`main` 分支）；GitHub Actions 构建并提交 `dist/`，服务器 nginx 直接从本机 `/opt/phone-news/` 提供 `/phone_news/` 静态文件，`/opt/phone-news-src/update.sh` 每 15 分钟同步一次；GitHub Pages 项目站 `https://pythonlol.github.io/phone_news/` 保留为上游备份。对外访问地址为 `https://chichihehe.cc/phone_news/`。
- `config/site.json` 已写入正式 `siteUrl` / `repoUrl` / `issuesUrl`，无需再配置仓库 Variables；如后续更换域名，仍可用 `SITE_URL` 等环境变量覆盖。

## 目录结构

```text
phone_news/
├─ config/
│  ├─ site.json          # 站名、URL、首页窗口、分页、缓存/失败阈值、LLM 配置
│  ├─ brands.json        # 8 个厂商分组、子品牌与关键词/排除规则
│  ├─ categories.json    # 11 个事件类型、scope、判定关键词与优先级
│  └─ sources.json       # 来源注册表（启用/禁用、适配器、解析选择器）
├─ scripts/
│  ├─ fetch.mjs          # 抓取 → 分类 → 去重/聚类 → 持久化 → 构建
│  ├─ build.mjs          # 从现有 data/ 离线重建 dist/
│  ├─ validate-curation.mjs
│  ├─ check-sources.mjs  # 实时探测来源，不写数据
│  ├─ serve.mjs          # 本地静态预览服务器
│  └─ lib/               # 解析、规则、AI、去重、精选、存储、渲染、RSS
├─ site/
│  ├─ templates/         # 首页/归档页（共用）、归档索引、关于页
│  └─ assets/            # styles.css、theme.js、filter-core.js、app.js
├─ data/
│  ├─ curation.json      # 人工精选层（版本控制）
│  ├─ items/YYYY-MM.json # 按月分片的自动数据（首次 fetch 后生成）
│  ├─ health.json        # 最近一次抓取健康状态（首次 fetch 后生成）
│  └─ rejected.json      # 规则/AI 过滤记录，90 天过期（首次 fetch 后生成）
├─ dist/                 # 生成并提交的静态站点（任何静态托管可直接发布）
├─ tests/                # 单元测试、fixture 集成测试、HTML/RSS 样本
└─ .github/workflows/    # CI 与定时更新
```

## 快速开始

要求：Node.js ≥ 24（本项目在 v24.14.1 下开发验证）。

```powershell
cd D:\phone_news
npm ci
npm test                 # 离线测试：单测 + fixture 全流程 + 渲染安全
npm run fetch            # 实时抓取、分类、持久化并重建 dist/
npm run build            # 不联网，只从 data/ + curation.json 重建 dist/
npm run recluster        # 用当前聚类规则重算存量事件（含 publisher 补全）并重建 dist/
npm run check:sources    # 仅探测来源状态（不写数据）
npm run serve            # http://127.0.0.1:4173/ 预览 dist/
```

不配置任何密钥即可完整运行；配置 `DASHSCOPE_API_KEY` 后会自动启用可选的 AI 质量判定、分类与短摘要。

## 数据来源

### 已启用

| 来源 | 类型 | 地址 | 适配器 |
| --- | --- | --- | --- |
| IT之家 | 媒体 | `https://www.ithome.com/rss/` | RSS |
| 快科技·手机通讯 | 媒体 | `https://rss.mydrivers.com/Rss.aspx?cid=3` | RSS |
| 快科技·家电数码 | 媒体 | `https://rss.mydrivers.com/Rss.aspx?cid=4` | RSS |
| 快科技·业界相关 | 媒体 | `https://rss.mydrivers.com/Rss.aspx?cid=9` | RSS（`tier: 2`） |
| 雷科技 | 媒体 | `https://www.leikeji.com/rss` | RSS |
| 钛媒体 | 媒体 | `https://www.tmtpost.com/rss` | RSS（`tier: 2`） |
| 虎嗅 | 媒体 | `https://www.huxiu.com/rss/0.xml` | RSS |
| 华为消费者官网·新闻中心 | 官方 | `https://consumer.huawei.com/cn/press/news/` | HTML 内嵌 `data-config` JSON |
| 荣耀官网·新闻 | 官方 | `https://www.honor.com/cn/news/` | HTML 列表 |
| realme 官方新闻中心（台湾） | 官方 | `https://www.realme.com/tw/brand/newsroom` | HTML 列表（`data-date` 时间戳 + 繁体转简体 + 14 天回看） |
| vivo 新闻中心 | 官方 | `https://www.vivo.com/brand/news/list` | HTML 列表 |
| 中兴通讯·热点新闻 | 官方 | `https://www.zte.com.cn/china/about/news` | HTML 列表（严格过滤 B 端内容） |

快科技三个频道在 `config/sources.json` 中使用同一 `publisher: "mydrivers"`，视为同一出版方/同一独立来源参与热点榜与「另外 N 家也报道」计数；其余来源未填 `publisher` 时默认等于自身 `id`。

### 已禁用（有明确原因）

| 来源 | 原因 | 替代方案 |
| --- | --- | --- |
| 36氪 `https://36kr.com/feed` | 实测返回人机验证 HTML，不是 RSS | 由 IT之家/快科技/虎嗅覆盖，财报与战略可人工补录 |
| OPPO 新闻中心 | 页面为前端渲染，静态 HTML 不含新闻列表 | 由媒体聚合 + `manual` 人工补录覆盖 |
| 魅族官网·新闻 | `/cn/news` 实际返回商城首页，无新闻列表 | 由媒体聚合 + `manual` 人工补录覆盖 |
| ColorOS 升级计划 | 升级列表为前端渲染，静态 HTML 不可解析 | 由媒体系统更新报道覆盖 |

未接入的还有：手机中国 RSS（实测 404）、爱范儿 `/feed`（返回 HTML 而非标准 RSS）、realme 中国官网新闻中心（未确认可用列表）、小米中文新闻中心（无稳定静态列表）、微博/微信公众号/抖音/小红书（登录或反爬限制，不抓取）。英文媒体源（GSMArena、Gizmochina）预留后续增强，本期不启用。

HTML 来源的门禁：每条 HTML 来源必须有 `tests/fixtures/html/` 下的真实页面节选 fixture 与解析测试；若页面结构变化或变为纯前端渲染，解析会抛错并自动使用该来源缓存兜底，否则禁用该来源。

第一批新增来源的处理细节：

- **realme 官方新闻中心（台湾）**：`convertTraditional: true` 在归一化阶段用 `opencc-js`（tw → cn）转换标题/摘要，再做品牌、分类、过滤与展示；`lookbackDays: 14` 弥补官方低频更新；`parse.dateAttr: "data-date"` 读取 13 位毫秒时间戳。它与 `data/curation.json` 中相同 canonical URL 的人工补录只在页面上显示为一条（人工字段接管代表报道）。
- **钛媒体 / 快科技·业界相关**：均为 `tier: 2` 媒体源，共用预筛、去重与每轮 AI 上限。快科技业界一次约 100 条，噪音明显更高；已强化汽车销量/车企稿（非财报类）与高管直播、打卡、八卦类内容的过滤，见 `scripts/lib/relevance.mjs`。
- 其他：`realme` 中国官网仍未提供可解析列表，因此自动来源使用台湾官方新闻中心；realme 页面日期字段以官网 `data-date` 为准。

## 处理规则

### 1. 品牌归属

`config/brands.json` 定义每个分组的 `strongPatterns`、`weakPatterns`、`contextPatterns`、`negativePatterns`、`subBrandPatterns`。

- 标题强关键词优先；弱关键词（如「荣耀」「小米」「中兴」）必须与语境词共现。
- 先剔除歧义词：`王者荣耀` / `荣耀时刻`、`一加一`、普通语句里的「真我」、粮食语境里的「小米」等。
- 官方来源按 `sources.json` 的 `brand` 直接归属，再识别子品牌；媒体来源走匹配器，未命中 8 家则跳过。
- 跨品牌内容只保留一个主归属，其余进入 `relatedBrands`，不重复展示。

### 2. 事件类型与 scope

按优先级命中（`config/categories.json`）：`finance` → `personnel` → `patent` → `certification` → `software` → `leak` → `preheat` → `launch` → `sale` → `strategy` → `other`。其中 `finance/personnel/strategy/other` 的 `scope=industry`，其余为 `scope=product`。官方来源跳过 `leak` 分类。

### 3. 噪音过滤

确定性预筛（`scripts/lib/relevance.mjs`）会排除：

- 汽车/家电单品发布（公司层面财报、人事、战略仍保留）；
- 中兴政企/网络设备常规新闻（消费终端与公司层面保留）；
- 品牌赞助/公益/峰会/大赛等营销稿（明确属于产品发布/开售/系统/认证/专利/爆料的除外）；
- 促销广告、纯股价行情、纯评测/开箱/图赏/教程/导购/选购指南、招聘；
- 无信源的爆料：含爆料信号且无法指认博主、媒体、机构、供应链、官网页面等来源的不收。

被过滤的候选（非目标品牌除外——品牌不匹配很便宜，不落盘）会写入 `data/rejected.json`，90 天内不再重复判定；`data/rejected.json` 按 90 天自动清理。

### 4. 去重与聚类

- canonical URL 规范化：去掉 `utm_*`、`from`、`spm`、`share*`、`#fragment` 等，排序查询参数，解包知乎/Google/掘金已知跳转；只允许 http/https。
- 精确去重：canonical URL 相同，或标题规范化后相同。
- 事件聚类：同一主品牌 + 72 小时内 + 标题相似度达标（中文单字 + 英文/数字词；同分类要求 `inter >= 3` 且 `inter / min(|A|,|B|) >= 0.45`）；允许「预热官宣 ↔ 新品发布」跨分类合并，但需更高相似度（`inter >= 5` 且 `ratio >= 0.55`）；不同事实（发布、开售、系统更新、销量、爆料等分类）保持独立；两边都有 `product` 且不同则不合并。
- 同一事件的多个来源保存在 `reports[]`，按出版方（`publisher`，缺省回退 `sourceId`）去重，同一出版方的不同频道只保留权威最高的一条，最多 10 条。代表报道按「官方/监管 > 高权重媒体 > 普通媒体 > 更早发布时间」选举；官方晚到时自动替换代表并更新展示字段，但聚类 `id` 不变。
- 页面上的「另外 N 家也报道」由 `reports` 去除代表后按出版方去重计算。
- 存量重聚类：每次抓取加载当前月/上月分片后会先补全旧报告的 `publisher`，并用同一规则重新聚类这些事件（保留较早事件的 `id`，合并后产生重复/更弱报告会被清理）；也可单独运行 `npm run recluster`（支持 `--dry-run`）处理全部月份分片。

### 5. 月度归档与保留

- 按 `publishedAt` 在北京时间（Asia/Shanghai）的月份分片保存到 `data/items/YYYY-MM.json`，长期保留。
- 抓取时读取当前月 + 上一个月分片用于去重/聚类（72 小时窗口）；历史分片不会被修改，除非跨月事件换了代表报道需要移动到新月份，或存量重聚类合并了同事件并补全 `publisher`。
- 首页展示最近 30 天（`site.json.homeWindowDays`）加上仍然有效的置顶条目；月度归档页展示整月全部可见事件。
- `.cache/feed-state.json` 保存每源 ETag/Last-Modified 与最多 150 条上次解析结果，用于 304 复用与失败兜底；该目录被 gitignore，CI 通过 `actions/cache` 跨运行保留。

### 6. 可选 AI 层

- 环境变量 `DASHSCOPE_API_KEY` 存在时启用；模型默认 `qwen-plus`，DashScope OpenAI 兼容接口。
- 只对通过预筛的新候选（每轮上限 300 条，批量 10、并发 3）和最近 24 小时内失败的规则回退条目调用；不把隐藏/已拒绝条目送给模型。
- 模型返回 `keep/reasonCode/primaryBrand/subBrand/category/scope/trust/importance/product/summary`；服务端校验枚举与 key，强制 `scope` 与分类一致、`trust` 与来源类型一致；摘要截断到 70 字，保留爆料归因要求写在系统提示词中。
- 未配置密钥：纯规则模式。调用失败/超时/输出非法：逐批回退规则分类并标记 `classification.fallback=true, aiAttempts=1`，下一轮最多再重试一次（`aiAttempts<2`），不阻断构建。

## 人工精选（`data/curation.json`）

站点没有网页管理后台。人工精选通过编辑仓库中的 `data/curation.json` 完成，修改提交后工作流会校验并重建；本地修改后运行 `npm run validate:curation` 和 `npm run build`。

```json
{
  "version": 1,
  "pins": [
    { "url": "https://www.ithome.com/0/xxx/xxx.htm", "note": "本周重点：K90 系列定价", "until": "2027-01-15" }
  ],
  "hidden": [
    { "url": "https://example.com/promo", "reason": "促销广告" }
  ],
  "overrides": [
    { "url": "https://example.com/a", "title": "纠错后的标题", "category": "software", "importance": 5 }
  ],
  "manual": [
    {
      "id": "manual-2026-12-28-01",
      "url": "https://consumer.huawei.com/cn/press/news/xxx.htm",
      "title": "华为发布新一代折叠屏手机",
      "summary": "官方公告摘要。",
      "sourceName": "华为官网",
      "sourceType": "official",
      "publishedAt": "2026-12-28T08:00:00+08:00",
      "primaryBrand": "huawei",
      "subBrand": "Mate",
      "category": "launch",
      "scope": "product",
      "trust": "official",
      "importance": 5,
      "product": "HUAWEI Mate X"
    }
  ]
}
```

规则：

- URL 使用规范化后的 canonical URL；命中聚类内任意一条 `reports[].canonicalUrl`（即使不是代表报道）即作用于整条事件。
- `hidden` 优先于 `pins` 与 `overrides`，并同时从页面、归档和 RSS 中移除；取消隐藏后自动条目会恢复显示（自动数据不删除被隐藏条目）。
- `pins` 给对应动态加上「置顶」标记与推荐语，可选 `note` 与 `until`（过期忽略）；置顶只影响信息流展示，不参与「热点榜」排序，旧置顶条目仍在首页保留展示。
- `overrides` 可按字段修正 `title/summary/primaryBrand/subBrand/category/scope/trust/product/importance`；若指定 `category` 而不指定 `scope`，自动使用该分类的 scope；两者同时指定时 scope 必须与分类一致。
- `manual` 条目的 `id` 必填且唯一，格式 `manual-xxxx`（字母/数字/下划线/连字符）；`sourceType=official` 时 `trust` 必须为 `official`，`regulator` 同理，`media` 只能是 `media` 或 `rumor`。若手工条目的 URL 已存在于自动数据中，则人工字段覆盖自动字段并接管为代表报道，不重复展示。
- 任一字段非法（URL、日期、枚举、scope 不一致等）都会让构建在抓取前直接失败并列出具体路径，例如 `pins[0].url: 无效或非 http(s) URL`。

当前仓库自带的 `manual` 预置了 2 条真实官方来源补录：realme 台湾官方新闻中心（另已接入自动来源，同 URL 自动去重合并）与 REDMAGIC 马来西亚官方商城（补齐中兴系低频分组）；可随时按同样格式增删。

## 配置说明（`config/site.json`）

| 字段 | 说明 |
| --- | --- |
| `name` / `subtitle` / `description` | 站名与文案 |
| `siteUrl` | 站点公开地址，当前为 `https://chichihehe.cc/phone_news/`（带结尾 `/`），用于 canonical 与 RSS 链接；可用环境变量 `SITE_URL` 覆盖 |
| `repoUrl` / `issuesUrl` | 仓库与反馈链接，当前为 `https://github.com/pythonlol/phone_news` 与 `https://github.com/pythonlol/phone_news/issues`；可分别用 `SITE_REPO_URL`、`SITE_ISSUES_URL` 覆盖；若被改为空或含 `OWNER`/`example.com` 的值，页面会自动隐藏反馈链接并提示尚未配置 |
| `homeWindowDays` | 首页窗口天数，默认 30 |
| `pageSize` | 信息流每页条数，默认 40 |
| `recentWindowDays` | 侧边栏「厂商速览」窗口，默认 7 |
| `rssLimit` | RSS 条数上限，默认 50 |
| `staleHours` | 数据超过多少小时未更新时显示过期横幅，默认 6 |
| `hot.*` | 热点榜参数：`windowHours`（48）、`halfLifeHours`（24）、`trendHours`（6）、`sparklineHours`/`sparklineStepHours`（24/2）、`limit`（10）、`minSources`（1）；均为正数，非法值回退默认 |
| `lookbackDays` / `futureToleranceHours` | 单条内容可接受的最早/最晚发布时间，默认 7 天 / 24 小时 |
| `clusterWindowHours` / `maxReportsPerCluster` | 事件聚类时间窗与同一事件最多来源数，默认 72 小时 / 10 |
| `rejectedRetentionDays` | `rejected.json` 记录保留天数，默认 90 |
| `failureRatioThreshold` | 来源失败比例达到该值即视为本轮降级，默认 0.5 |
| `fetch.*` | 并发、超时、重试次数 |
| `llm.*` | 可选 AI 的模型、端点、批大小、并发、每轮上限与提示词版本 |

## 部署与自动化

部署链路（所有资源与页面链接使用相对路径，可直接运行在 `/phone_news/` 子路径）：

- GitHub 仓库：`pythonlol/phone_news`，公开，默认分支 `main`。
- GitHub Pages 项目站（上游）：`https://pythonlol.github.io/phone_news/`；Pages 的 Custom domain 保持为空，**不要**把 `chichihehe.cc` 绑定到这个仓库。
- 对外访问地址：`https://chichihehe.cc/phone_news/`，服务器 nginx 从本机 `/opt/phone-news/` 直接提供静态文件；canonical 与 RSS 均使用对外地址。

首次上线步骤：

1. 在仓库 **Settings → Pages → Build and deployment** 将 Source 设为 **GitHub Actions**。工作流中的 `actions/configure-pages@v5` 已带 `enablement: true`，会先在首次运行时尝试自动启用 Pages；若仓库策略或 Token 权限不允许自动启用，请按此步骤手动设置。
2. 仓库 **Settings → Issues** 开启 Issues（用于纠错/下架反馈与失败告警）。
3. 可选：**Settings → Secrets and variables → Actions → Secrets** 添加 `DASHSCOPE_API_KEY`（启用 AI 质量判定/分类/短摘要）。仓库 Variables 不再需要；仍配置 `SITE_URL` 等时会覆盖 `config/site.json`。
4. 推送代码到 `main` 后，`更新手机资讯` 工作流会因 `push` 命中路径自动运行，也可在 Actions 页面手动 `workflow_dispatch`。
5. 服务器上通过 `/opt/phone-news-src/update.sh` 拉取仓库压缩包同步 `dist/` 到 `/opt/phone-news/`（root crontab 每 15 分钟执行一次，日志 `/var/log/phone-news-update.log`）；随后验证 `https://chichihehe.cc/phone_news/` 及 `/phone_news/archive/2026-12.html`、`/phone_news/feed.xml`。

### nginx 静态托管与服务器同步

`chichihehe.cc` 的现有 nginx 配置（`/etc/nginx/conf.d/ai-news.conf`）中，`/phone_news/` 直接由本机目录提供：

```nginx
location = /phone_news {
    return 301 /phone_news/;
}

location ^~ /phone_news/ {
    alias /opt/phone-news/;
    index index.html;
}
```

服务器同步脚本（`/opt/phone-news-src/update.sh`，root crontab 每 15 分钟执行）：

1. 下载 GitHub 仓库压缩包（`codeload.github.com` 主源，`ghproxy.net`、`gh-proxy.com` 备源）。
2. 解压出 `dist/`，校验关键文件完整性并与当前 `/opt/phone-news/` 做哈希比对；无变化直接退出。
3. 有变化时先复制到临时目录再原子切换，保留上一版 `/opt/phone-news.prev/`，日志写入 `/var/log/phone-news-update.log`。

注意：

- 不要改回按请求反向代理 GitHub Pages：跨境访问 GitHub Pages 的 IPv6 无路由、IPv4 连接重置/超时会导致 6–20 秒延迟或失败；本机静态文件公网延迟约 0.1–0.2 秒。
- 不要在 GitHub Pages 仓库里添加 CNAME 或填写 Custom domain；`chichihehe.cc` 的域名根继续由现有 nginx 站点管理。
- 修改 nginx 配置后先执行 `nginx -t` 再 reload；页面全部使用相对路径，`/phone_news/` 子路径可直接访问。

工作流行为：

- 定时：`*/30 * * * *`（GitHub 定时可能延迟，不代表实时更新）；也支持手动触发与命中路径的 push（`scripts/**`、`config/**`、`site/**`、`tests/**`、`data/curation.json`、`package*.json`、`update.yml`）。
- 权限：`contents: write`、`issues: write`、`pages: write`、`id-token: write`；并发组 `phone-news-update` 不取消正在运行的更新。
- 更新 job：`npm test` → `node scripts/fetch.mjs` → 仅在有变化时提交 `data/items`、`data/health.json`、`data/rejected.json`、`data/curation.json`、`dist/` → 始终配置 Pages、上传当前 `dist/` 产物。无内容变化的定时运行不会产生提交，但仍会确保 Pages 上是最新构建。
- 部署 job：只要更新 job 成功就部署当前 `dist/`（不再依赖 `changed` 输出），保证首次推送、模板/代码改动和定时更新都能上线；部署环境为 `github-pages`。
- 推送前先 `git pull --rebase --autostash`，失败最多重试 3 次。
- 失败告警：仅对 `schedule` 触发的失败（更新或部署）创建/追加标题为「手机资讯更新失败告警」的 Issue；首次推送失败请直接看 Actions 运行日志。
- 若改用其他静态托管：设置发布目录为 `dist/`，并从 `update.yml` 删除 `configure-pages`、`upload-pages-artifact` 与 `deploy` job；`siteUrl` 仍按对外地址配置。

### 失败与降级策略

| 场景 | 行为 |
| --- | --- |
| 单源失败/超时/解析为空 | 重试 1 次；仍失败则使用该源 `.cache` 上次解析结果（`fallback_cached`）并计入失败；其余来源正常构建 |
| 没有任何来源成功，或失败比例 ≥ 50% | 本轮不写数据/不覆盖页面，以非零退出触发告警；旧站点继续在线（超 6 小时会显示过期横幅） |
| 全部成功但无新内容/无状态变化 | 不写数据与 health，dist 重建结果字节一致，无提交 |
| 仅 304 未变化 | 复用缓存；health 仅在状态变化或有内容变更时更新 |
| LLM 未配置 | 纯规则分类，不重试 |
| LLM 报错/超时/输出非法 | 逐批回退规则分类并标记 fallback，本轮成功；下一轮最多再重试一次 |
| `curation.json` 非法 | 抓取前失败，不发起任何请求、不写文件 |

## 页面与前端

- 首页：页头（更新时间、RSS、关于、主题切换）、概览统计、热点榜、筛选面板（厂商/范围/类型/可信度/时间/搜索）、信息流（按日分组、每页 40 条、加载更多）、侧边栏（厂商速览、来源状态、归档/反馈/免责声明）。
- 热点榜：前 3 名大卡片 + No.04–10 列表；每项显示排名、趋势（↑/↓/持平/新）、状态徽标（发酵中/新/上升）、品牌/类型/可信度、来源数与报道数、来源名、24 小时 SVG 走势、热度指数；「怎么算」按钮展开算法说明。算法用浏览器端加载时间以 `buildHotList` 实时计算（48 小时窗口、独立出版方去重、24 小时半衰期、对比 6 小时前、至少 1 个来源、取前 10），人工置顶不参与排序。
- 归档：`archive/index.html` 列出所有月份；`archive/YYYY-MM.html` 复用同一信息流与筛选（无热点榜、统计与时间范围，范围强制「不限」）。
- 关于：`about.html` 包含收录范围、厂商分组、事件类型与可信度、更新与抓取、热点榜怎么算、来源列表、人工精选与纠错、版权声明。
- 主题：暗色（默认）/ 亮色 / 护眼豆沙绿；`theme.js` 在首屏渲染前应用并持久化到 `localStorage`（键 `phone-news-theme`）。
- 安全：CSP `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'`；无内联脚本；页面数据通过独立 `assets/page-*.js` 脚本注入，序列化时转义 `<`、`>`、`&`、U+2028、U+2029；客户端用 DOM API + `textContent` 渲染，不把来源字段拼进 `innerHTML`；外链均带 `rel="noopener noreferrer"`；RSS 对 XML 特殊字符完整转义。
- 交互：筛选状态同步到 URL 查询参数（`brand`、`scope`、`cat`、`trust`、`range`、`q`），刷新/分享可还原；`/` 聚焦搜索框，`Esc` 清空；中文输入法组合输入期间不触发筛选；相对时间每分钟刷新；支持 `prefers-reduced-motion`。
- 兼容 `file://` 直接打开：不使用 ES module 脚本、`fetch()` 或绝对资源路径（数据通过经典脚本全局变量读取）。

## 测试

`npm test` 当前包含 74 个测试（全部离线，不访问外网）：

- `tests/unit/normalize.test.mjs`：URL 规范化/跳转解包/危险协议拒绝、中文与数字日期解析、HTML 清理、HTML/XML/脚本上下文转义、月份时区边界、台湾繁体转简体。
- `tests/unit/feed-html.test.mjs`：RSS 2.0/Atom/CDATA/guid 回退/无日期/损坏 XML、5 个官网 HTML fixture（含 realme 新闻中心 `data-date` 时间戳）解析及空结果抛错。
- `tests/unit/brand-category.test.mjs`：8 家归属与子品牌、歧义词不误判、弱别名语境要求、分类优先级与 scope、可信度、相关性过滤（汽车/车企销量稿/家电/中兴 B 端/公关/促销/股价/高管直播八卦/无信源爆料）。
- `tests/unit/sources.test.mjs`：来源注册信息与 `publisher` 分组、realme fixture 转简体后的品牌/分类/可信度/相关性、自动 realme 条目与人工补录同 URL 去重合并。
- `tests/unit/dedupe.test.mjs`：标题相似度、同事件合并条件（品牌/分类兼容/产品/72 小时）、URL/标题/模糊匹配、同出版方频道去重与强弱替换、存量事件合并与代表切换、来源上限。
- `tests/unit/recluster.test.mjs`：`publisher` 补全、存量跨分类事件合并、官方代表切换且保持原 `id`。
- `tests/unit/curation.test.mjs`：校验错误、pin/override/hidden 优先级与过期、URL 命中转载来源、manual 与自动条目合并且不重复、取消隐藏恢复。
- `tests/unit/ai.test.mjs`：模型 JSON 提取、字段校验与强制 scope/trust、批次失败与非法输出回退、密钥与提示词注入防护提示。
- `tests/unit/filter-core.test.mjs`：筛选状态校验、组合筛选与 AND 搜索、旧焦点补位兼容、热点榜排序/按出版方去重/衰减/趋势与徽标/窗口边界/选项回退、上海时区分组与相对时间、过期判断、统计、分页。
- `tests/integration/pipeline.test.mjs`：fixture 全流程抓取/合并/过滤/渲染/RSS（含首页热点榜结构、`evidence` 数据、`site.hot` 配置、归档无热点榜、关于页说明）；重复运行无变化不写文件；人工精选跨 build 生效与恢复；非法精选抓取前失败；全失败/部分失败降级；AI 覆盖/丢弃/失败回退；恶意标题/摘要的 HTML/数据脚本/RSS 转义、归档页与关于页；realme 自动来源的 HTML 抓取、14 天回看、简体转换与人工补录去重端到端流程。

## 开发约定

- 新增来源：先在 `config/sources.json` 注册；RSS/Atom 用 `adapter: "rss"`；官网列表用 `adapter: "html"` 并提供 `parse.itemSelector/titleSelector/linkBase` 等；内嵌 JSON 用 `adapter: "html-config"`；日期在属性里时用 `parse.dateSelector + dateAttr`（支持 10/13 位时间戳）；可选 `convertTraditional: true` 与 `lookbackDays`；同一媒体集团/出版方的多个频道请设置相同 `publisher`（不填默认等于 `id`）；同时把真实页面节选保存到 `tests/fixtures/html/` 并加解析测试。
- 修改解析/分类/提示词逻辑后，先跑 `npm test`，再跑 `npm run check:sources` 与 `npm run fetch`，观察 `data/rejected.json` 与页面抽样，必要时调整 `config/brands.json` / `config/categories.json` / `scripts/lib/relevance.mjs`。
- 样式改动在 `site/assets/styles.css`；`dist/assets/` 会在构建时复制。

## 已知边界与后续增强

- 不抓取微博/微信公众号/抖音/小红书；官方微博与高管爆料主要通过媒体转述或人工补录覆盖。
- 不收录汽车/家电单品发布；公司层面财报/战略/人事保留。
- 不提供网页管理后台、登录、评论、参数库、比价或实时推送。
- 首页只看近 30 天（加置顶），搜索不跨归档页全局生效。
- 中兴通讯官网热点新闻本期只有 2 条静态热点（其余为展会卡片，解析时自动跳过）；中兴系消费终端覆盖依赖媒体与人工补录。
- 自动摘要与 AI 分类依赖可选密钥；不配置时摘要取原文前 140 字、分类使用规则。
- 后续可做：英文媒体源（GSMArena、Gizmochina）与自动翻译、工信部入网/3C 数据适配器、小米社区/ColorOS/HarmonyOS/OriginOS 官方升级页解析、产品维度专题页、跨月搜索、日报/周报推送、按厂商/分类的多个 RSS。

## 版权与免责声明

本站只聚合公开来源的标题、短摘要与原文链接，版权归原作者与来源媒体所有；不转载全文，不抓取或外链新闻图片。爆料、传闻、入网认证信息仅作线索参考，请以厂商官方发布为准。如需更正或下架，请通过仓库 Issues 联系。
