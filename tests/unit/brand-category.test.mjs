import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigs } from '../../scripts/lib/config.mjs';
import { matchBrands } from '../../scripts/lib/brands.mjs';
import { assignTrust, classifyCategory, defaultImportance } from '../../scripts/lib/categories.mjs';
import { evaluateRelevance } from '../../scripts/lib/relevance.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = loadConfigs(root);
const match = (title, summary = '') => matchBrands(title, summary, config.compiledBrands);
const cc = (title, summary = '', isOfficial = false) => classifyCategory({ title, summary }, config.compiledCategories, { isOfficial });

test('brand attribution covers all 8 groups and sub-brands', () => {
  assert.equal(match('小米 17 正式发布，起售价 4499 元').primaryBrand, 'xiaomi');
  assert.equal(match('REDMI K90 系列正式发布').primaryBrand, 'xiaomi');
  assert.equal(match('REDMI K90 系列正式发布').subBrand, 'REDMI');
  assert.equal(match('HUAWEI Mate 90 系列正式发布').primaryBrand, 'huawei');
  assert.equal(match('HUAWEI Mate 90 系列正式发布').subBrand, 'Mate');
  assert.equal(match('荣耀 Magic9 正式发布，起售价 4499 元').primaryBrand, 'honor');
  assert.equal(match('荣耀 Magic9 正式发布，起售价 4499 元').subBrand, 'Magic');
  assert.equal(match('OPPO Find X10 正式发布').primaryBrand, 'oppo');
  assert.equal(match('OPPO Find X10 正式发布').subBrand, 'Find');
  assert.equal(match('一加 16 正式发布，起售价 3999 元').primaryBrand, 'oppo');
  assert.equal(match('一加 16 正式发布，起售价 3999 元').subBrand, '一加');
  assert.equal(match('vivo X500 Pro 正式发布').primaryBrand, 'vivo');
  assert.equal(match('iQOO 16 正式发布').primaryBrand, 'vivo');
  assert.equal(match('iQOO 16 正式发布').subBrand, 'iQOO');
  assert.equal(match('realme 真我 GT9 Pro 正式发布').primaryBrand, 'realme');
  assert.equal(match('中兴通讯发布财报：营收同比增长').primaryBrand, 'zte');
  assert.equal(match('努比亚 Z80 Ultra 正式发布').primaryBrand, 'zte');
  assert.equal(match('努比亚 Z80 Ultra 正式发布').subBrand, '努比亚');
  assert.equal(match('魅族 23 系列定档 1 月 6 日发布').primaryBrand, 'meizu');
});

test('brand attribution rejects collisions and weak generic phrases', () => {
  assert.equal(match('王者荣耀新皮肤曝光：荣耀时刻来临'), null);
  assert.equal(match('荣耀®入选某消费榜单'), null);
  assert.equal(match('做回真我：年轻人如何寻找自我'), null);
  assert.equal(match('一加一等于二，这是常识'), null);
  assert.equal(match('蔡司镜头供应链分析：光学玻璃涨价'), null);
  assert.equal(match('小米粥入选地方特产，小米种植户增收'), null);
  assert.equal(match('Note 系列新机曝光'), null);
  assert.equal(match('GT 赛车锦标赛落幕'), null);
  assert.equal(match('某品牌发布新款手机'), null);
});

test('weak aliases require context and multi-brand stories record related brands', () => {
  const honor = match('荣耀入选某消费榜单', '荣耀在手机市场份额提升');
  assert.equal(honor.primaryBrand, 'honor');
  const coop = match('荣耀与小米达成战略合作');
  assert.equal(coop.primaryBrand, 'honor');
  assert.deepEqual(coop.relatedBrands, ['xiaomi']);
  const huaweiWeak = match('麒麟芯片供应链分析', '华为手机新品或将采用新一代麒麟处理器');
  assert.equal(huaweiWeak.primaryBrand, 'huawei');
});

test('category priority resolves overlapping signals correctly', () => {
  assert.equal(cc('小米发布财报：营收同比增长 8%').id, 'finance');
  assert.equal(cc('小米发布财报：营收同比增长 8%').scope, 'industry');
  assert.equal(cc('华为任命新的终端业务负责人').id, 'personnel');
  assert.equal(cc('华为 Mate 100 入网，配置曝光').id, 'certification');
  assert.equal(cc('vivo OriginOS 7 正式版推送计划公布').id, 'software');
  assert.equal(cc('魅族官宣 1 月 6 日发布会，魅族 23 系列定档').id, 'preheat');
  assert.equal(cc('荣耀 Magic9 系列正式发布，起售价 4499 元').id, 'launch');
  assert.equal(cc('OPPO Find X10 系列今日开售，起售价 5999 元').id, 'sale');
  assert.equal(cc('小米与某高校达成战略合作').id, 'strategy');
  assert.equal(cc('华为发布公告：调整办公时间').id, 'other');
  assert.equal(cc('realme 自研影像芯片专利公布').id, 'patent');
  assert.equal(cc('华为新机外观曝光，消息称采用新设计').id, 'leak');
});

test('official sources skip the leak category so official teasers are not rumors', () => {
  const c = cc('华为官方曝光 Mate 90 外观设计', '', true);
  assert.notEqual(c.id, 'leak');
  assert.equal(assignTrust({ sourceType: 'official', title: '华为官方曝光 Mate 90 外观设计', summary: '', categoryId: c.id }), 'official');
  assert.equal(assignTrust({ sourceType: 'media', title: '华为新机曝光', summary: '', categoryId: 'leak' }), 'rumor');
  assert.equal(assignTrust({ sourceType: 'media', title: '华为 Mate 90 正式发布', summary: '', categoryId: 'launch' }), 'media');
  assert.equal(assignTrust({ sourceType: 'regulator', title: '某设备入网', summary: '', categoryId: 'certification' }), 'regulator');
});

test('default importance stays within 1..5 and rewards official/core/multi-source items', () => {
  const low = defaultImportance({ trust: 'media', categoryId: 'other', reportCount: 1, sourceType: 'media' });
  const high = defaultImportance({ trust: 'official', categoryId: 'launch', reportCount: 2, sourceType: 'official' });
  assert.ok(low >= 1 && low <= 5);
  assert.equal(high, 5);
});

test('relevance filter drops auto/appliance single-product news but keeps company-level items', () => {
  const auto = evaluateRelevance({ title: '小米汽车发布全新 SU7 车型，续航突破 900 公里', summary: '', primaryBrand: 'xiaomi', category: 'launch', trust: 'media' });
  assert.deepEqual(auto, { keep: false, reason: 'auto' });
  const autoFinance = evaluateRelevance({ title: '小米发布财报：汽车业务营收增长', summary: '财报显示营收增长。', primaryBrand: 'xiaomi', category: 'finance', trust: 'media' });
  assert.equal(autoFinance.keep, true);
  const huaweiPhone = evaluateRelevance({ title: '华为 Mate 90 系列支持鸿蒙智行互联', summary: '', primaryBrand: 'huawei', category: 'launch', trust: 'media' });
  assert.equal(huaweiPhone.keep, true);
  const appliance = evaluateRelevance({ title: '小米推出米家电动清洁刷，售价 89 元', summary: '', primaryBrand: 'xiaomi', category: 'launch', trust: 'media' });
  assert.deepEqual(appliance, { keep: false, reason: 'appliance' });
  const pillow = evaluateRelevance({ title: '王腾预告新款枕头下月登场', summary: '', primaryBrand: 'xiaomi', category: 'preheat', trust: 'media' });
  assert.deepEqual(pillow, { keep: false, reason: 'appliance' });
  // 汽车销量/车企行业稿即使命中「销量」分类为 finance，只要不是财报/业绩仍按汽车内容剔除
  const autoSales = evaluateRelevance({ title: '雷军发长文回顾2026年 SU7/N90/N70三款车拿下销量第一', summary: '雷军回顾小米汽车全年销量表现。', primaryBrand: 'xiaomi', category: 'finance', trust: 'media' });
  assert.deepEqual(autoSales, { keep: false, reason: 'auto' });
  const autoIndustry = evaluateRelevance({ title: '合资车企的出海时代，又开始了', summary: '文章提到小米、比亚迪等车企出海。', primaryBrand: 'xiaomi', category: 'other', trust: 'media' });
  assert.deepEqual(autoIndustry, { keep: false, reason: 'auto' });
  // 高管生活/直播八卦类内容不收录
  const gossip1 = evaluateRelevance({ title: '雷军带病直播忘关打赏！网友疯狂刷屏送礼 雷总又有新表情包了', summary: '', primaryBrand: 'xiaomi', category: 'other', trust: 'media' });
  assert.deepEqual(gossip1, { keep: false, reason: 'non_news' });
  const gossip2 = evaluateRelevance({ title: '雷军打卡哈尔滨冰雪大世界！体验大滑梯 戴新款小米智能眼镜记录难忘时刻', summary: '', primaryBrand: 'xiaomi', category: 'other', trust: 'media' });
  assert.deepEqual(gossip2, { keep: false, reason: 'non_news' });
  const liveAuto = evaluateRelevance({ title: '雷军直播极寒续航挑战！一扇车门之隔 温差竟有54℃', summary: '高速实测电耗。', primaryBrand: 'xiaomi', category: 'other', trust: 'media' });
  assert.deepEqual(liveAuto, { keep: false, reason: 'auto' });
});

test('ZTE B2B news is filtered while consumer and strategy items survive', () => {
  const b2b = evaluateRelevance({ title: '中兴通讯入选 Gartner 5G-A 网络设备领导者', summary: '基站与核心网业务表现突出。', primaryBrand: 'zte', category: 'other', trust: 'media' });
  assert.deepEqual(b2b, { keep: false, reason: 'b2b' });
  const consumer = evaluateRelevance({ title: '努比亚 Z80 Ultra 正式发布', summary: '搭载旗舰平台。', primaryBrand: 'zte', category: 'launch', trust: 'media' });
  assert.equal(consumer.keep, true);
  const strategy = evaluateRelevance({ title: '中兴通讯与某运营商签署战略合作协议', summary: '', primaryBrand: 'zte', category: 'strategy', trust: 'media' });
  assert.equal(strategy.keep, true);
});

test('PR, promo, stock and non-news filters behave as designed', () => {
  const pr = evaluateRelevance({ title: 'vivo 成为 2026 APEC 官方赞助商', summary: '', primaryBrand: 'vivo', category: 'strategy', trust: 'media' });
  assert.deepEqual(pr, { keep: false, reason: 'pr' });
  const leakPr = evaluateRelevance({ title: '华为 nova 17 View 真机曝光：白色机身 后置三摄', summary: '据博主@数码闲聊站 透露，赞助商活动页面出现了新机信息。', primaryBrand: 'huawei', category: 'leak', trust: 'rumor' });
  assert.equal(leakPr.keep, true);
  const sale = evaluateRelevance({ title: '一加 16 联名礼盒 12 月 30 日限量开售', summary: '', primaryBrand: 'oppo', category: 'sale', trust: 'media' });
  assert.equal(sale.keep, true);
  assert.deepEqual(evaluateRelevance({ title: '小米手机限时秒杀领券立减', summary: '抽奖赢好礼', primaryBrand: 'xiaomi', category: 'sale', trust: 'media' }), { keep: false, reason: 'promo' });
  assert.deepEqual(evaluateRelevance({ title: '小米集团股价大涨 5%', summary: '盘中涨幅扩大。', primaryBrand: 'xiaomi', category: 'other', trust: 'media' }), { keep: false, reason: 'stock' });
  assert.equal(evaluateRelevance({ title: '小米财报：营收增长，股价上涨', summary: '季度营收同比增长。', primaryBrand: 'xiaomi', category: 'finance', trust: 'media' }).keep, true);
  assert.deepEqual(evaluateRelevance({ title: '小米 17 评测：影像升级明显', summary: '', primaryBrand: 'xiaomi', category: 'launch', trust: 'media' }), { keep: false, reason: 'non_news' });
  assert.deepEqual(evaluateRelevance({ title: 'OPPO Find X10 图赏：全新配色实拍', summary: '', primaryBrand: 'oppo', category: 'launch', trust: 'media' }), { keep: false, reason: 'non_news' });
  assert.deepEqual(evaluateRelevance({ title: '年末平板怎么选？看懂华为 MatePad Air 这块屏幕', summary: '', primaryBrand: 'huawei', category: 'launch', trust: 'media' }), { keep: false, reason: 'non_news' });
  assert.deepEqual(evaluateRelevance({ title: '华为终端校园招聘启动', summary: '', primaryBrand: 'huawei', category: 'other', trust: 'media' }), { keep: false, reason: 'non_news' });
});

test('rumor filter requires attributable sources unless the item is official', () => {
  const unsourced = evaluateRelevance({ title: '华为 Mate 100 外观曝光：居中大圆镜组', summary: '新机外观设计在网络上流传。', primaryBrand: 'huawei', category: 'leak', trust: 'rumor' });
  assert.deepEqual(unsourced, { keep: false, reason: 'unsourced_rumor' });
  const sourced = evaluateRelevance({ title: '消息称华为 Mate 100 将搭载新麒麟芯片', summary: '据博主@数码闲聊站 透露，新机将于明年发布。', primaryBrand: 'huawei', category: 'leak', trust: 'rumor' });
  assert.equal(sourced.keep, true);
  const officialSite = evaluateRelevance({ title: '荣耀 X90 Pro Max 现身官网：明年 1 月 4 日发布', summary: '', primaryBrand: 'honor', category: 'leak', trust: 'rumor' });
  assert.equal(officialSite.keep, true);
  const official = evaluateRelevance({ title: '华为官方曝光 Mate 90 外观', summary: '官方预热海报。', primaryBrand: 'huawei', category: 'preheat', trust: 'official', sourceType: 'official' });
  assert.equal(official.keep, true);
});
