const AUTO_PRODUCT_RE = /问界|智界|享界|尊界|鸿蒙智行|小米汽车|SU7|YU7|车企|汽车行业|车市|造车|汽车出海|汽车销量|汽车业务|新车发布|新车型|汽车新品|车门|电耗|百公里/;
const CONSUMER_PHONE_RE = /手机|折叠屏|Mate|Pura|nova|平板|手表|手环|耳机|笔记本|FreeBuds|MatePad|MateBook|Watch/i;
const APPLIANCE_RE = /空调|冰箱|洗衣机|扫地机器人|净水器|电饭煲|空气净化器|吹风机|电动牙刷|智能马桶|油烟机|热水器|微波炉|烤箱|洗碗机|吸尘器|电视|枕头|床垫|清洁刷|插座|剃须刀|加湿器|电风扇|取暖器|台灯|体脂秤/;
const COMPANY_CATEGORIES = new Set(['finance', 'personnel', 'strategy']);
const ZTE_B2B_RE = /基站|光网络|光传输|核心网|服务器|数据中心|算力|5G-A|5G|网络设备|政企|中标|集采|运营商|联合研制|卫星|电源|存储|交换机|云电脑|智慧家庭|行业解决方案|智能制造|Gartner|PMI|MWC/;
const PR_RE = /可持续发展|ESG|公益|环保|地球日|摄影大赛|影像大赛|赞助|官方合作伙伴|品牌大使|代言人|演唱会|综艺|联名|快闪|公益基金|捐赠|马拉松|火炬|峰会|论坛|大师课|训练营|公开课|展览|展台|直击现场/;
const PR_KEEP_CATEGORIES = new Set(['finance', 'personnel', 'launch', 'sale', 'software', 'certification', 'patent', 'leak', 'preheat']);
const PROMO_RE = /领券|优惠券|抽奖|红包|限时秒杀|直播带货|满减|神券|好物推荐|种草|值得买|导购|促销活动|优惠活动|下单立减|晒单|百亿补贴|限时抢购/;
const STOCK_RE = /股价|收盘|涨停|跌停|盘中|涨幅|跌幅|总市值|市值蒸发|概念股|港股收涨|港股收跌|早盘|午后/;
const FINANCE_KEEP_RE = /财报|营收|营业收入|净利润|净利|利润|业绩|出货量|市场份额|市占率|收入/;
// 只有真正的财报/业绩信号才允许汽车相关内容作为公司层面动态保留；单纯“销量”可能是汽车单品新闻。
const EARNINGS_KEEP_RE = /财报|营收|营业收入|净利润|净利|利润|业绩|毛利率|季度收入|年度收入/;
const GOSSIP_RE = /忘关打赏|表情包|网友刷屏|直播间|直播.{0,12}(?:打赏|刷屏|礼物|带货)|打卡|冰雪大世界|大滑梯|演唱会|吃瓜|请吃饭|(?:雷军|余承东|何刚|卢伟冰|王腾).{0,8}(?:打卡|吃瓜|喊话|现身)/;
const HARD_REVIEW_RE = /教程|选购指南|购买指南|好物清单|图赏|一文看懂|常见问题|上手指南|刷机教程|配置详解|怎么选|如何选|选购|避坑|购机推荐|换新指南/;
const SOFT_REVIEW_RE = /评测|开箱/;
const NEWS_MARK_RE = /发布|官宣|入网|推送|更新|财报|任命|收购|合作|签约|爆料|曝光|消息称|售价|开售|亮相|推出|销量|份额|出货/;
const RECRUIT_RE = /招聘|校招|内推|诚聘|暑期实习/;
export const RUMOR_ATTRIBUTION_RE = /据[^。！？]{1,22}(?:报道|透露|爆料|消息|称|获悉)|(?:博主|分析师|媒体|机构|知情人士|业内人士|供应链|经销商|开发者|员工|外媒|海外媒体|数码闲聊站|郭明錤|爆料者|消息源|@[A-Za-z0-9_\u4e00-\u9fff-]{2,})[^。！？]{0,14}(?:爆料|透露|称|表示|援引|曝光|发文|获悉|指出)|(?:入网信息|认证信息|公示信息|物料信息|现身官网|官网上线|官网上架|商店页面|产品页面|商品页面)/;

/** Deterministic relevance/noise prefilter. Returns {keep: true} or {keep: false, reason}. */
export function evaluateRelevance({ title, summary = '', primaryBrand, category, trust, sourceType = 'media' }) {
  const t = String(title || '');
  const s = String(summary || '');
  const text = t + ' ' + s;
  const isCompanyCat = COMPANY_CATEGORIES.has(category);
  const isOfficial = sourceType === 'official' || sourceType === 'regulator';

  if (PROMO_RE.test(text)) return { keep: false, reason: 'promo' };
  if (RECRUIT_RE.test(text)) return { keep: false, reason: 'non_news' };
  if (GOSSIP_RE.test(text)) return { keep: false, reason: 'non_news' };
  if (STOCK_RE.test(text) && !FINANCE_KEEP_RE.test(text)) return { keep: false, reason: 'stock' };

  // Automotive single-product/lifestyle news is out of scope; only real earnings, personnel or strategy items stay.
  const companyLevel = category === 'personnel' || category === 'strategy' || EARNINGS_KEEP_RE.test(text);
  if (!companyLevel && AUTO_PRODUCT_RE.test(text) && !CONSUMER_PHONE_RE.test(t)) {
    return { keep: false, reason: 'auto' };
  }

  // Appliance-only launches are out of scope unless the title clearly describes a phone/PC/wearable.
  if (!isCompanyCat && APPLIANCE_RE.test(t) && !CONSUMER_PHONE_RE.test(t)) {
    return { keep: false, reason: 'appliance' };
  }

  // ZTE corporate feed is full of B2B/network infrastructure news; keep consumer devices and company-level items.
  if (primaryBrand === 'zte' && !isCompanyCat && ZTE_B2B_RE.test(text)) {
    return { keep: false, reason: 'b2b' };
  }

  // Sponsorship / PR / marketing fluff unless clearly attached to a product or company-hard category.
  if (!PR_KEEP_CATEGORIES.has(category) && PR_RE.test(text)) {
    return { keep: false, reason: 'pr' };
  }

  if (HARD_REVIEW_RE.test(t)) return { keep: false, reason: 'non_news' };
  if (SOFT_REVIEW_RE.test(t) && !NEWS_MARK_RE.test(t)) return { keep: false, reason: 'non_news' };

  if (!isOfficial && (trust === 'rumor' || category === 'leak')) {
    if (!RUMOR_ATTRIBUTION_RE.test(text)) return { keep: false, reason: 'unsourced_rumor' };
  }

  return { keep: true };
}
