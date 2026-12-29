import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeUrl, normalizeTitleKey, parseDateFromText, parseDateToIso, sanitizeSummary, sanitizeTitle, stripHtml, toSimplifiedChinese } from '../../scripts/lib/normalize.mjs';
import { escapeHtml, escapeXml, monthKeyInTz, previousMonthKey, serializeForScript, truncateText } from '../../scripts/lib/utils.mjs';

test('canonicalizeUrl removes tracking params, sorts query and strips hash', () => {
  assert.equal(
    canonicalizeUrl('https://Example.com:443/path?b=2&utm_source=x&a=1&from=rss&spm=abc#frag'),
    'https://example.com/path?a=1&b=2'
  );
  assert.equal(canonicalizeUrl('/a/b?utm_medium=x#top', 'https://fixture.test/base/'), 'https://fixture.test/a/b');
  assert.equal(canonicalizeUrl('http://example.com:80/x', ''), 'http://example.com/x');
});

test('canonicalizeUrl rejects unsafe schemes and unwraps known redirects', () => {
  assert.equal(canonicalizeUrl('javascript:alert(1)'), null);
  assert.equal(canonicalizeUrl('data:text/html,hi'), null);
  assert.equal(canonicalizeUrl('mailto:a@b.com'), null);
  assert.equal(canonicalizeUrl('not a url'), null);
  assert.equal(canonicalizeUrl(''), null);
  const unwrapped = canonicalizeUrl('https://link.zhihu.com/?target=' + encodeURIComponent('https://example.com/news?utm_source=x'));
  assert.equal(unwrapped, 'https://example.com/news');
  const google = canonicalizeUrl('https://www.google.com/url?q=' + encodeURIComponent('https://example.com/a'));
  assert.equal(google, 'https://example.com/a');
});

test('date parsing handles Chinese, slash, ISO and timezone assumptions', () => {
  assert.equal(parseDateToIso('2026年12月24日'), '2026-12-23T16:00:00.000Z');
  assert.equal(parseDateToIso('2026年12月24日 10:30'), '2026-12-24T02:30:00.000Z');
  assert.equal(parseDateToIso('2026/12/08'), '2026-12-07T16:00:00.000Z');
  assert.equal(parseDateToIso('2026-12-28T06:10:00.000Z'), '2026-12-28T06:10:00.000Z');
  assert.equal(parseDateToIso('Mon, 28 Dec 2026 06:10:00 GMT'), '2026-12-28T06:10:00.000Z');
  assert.equal(parseDateToIso('2026-12-28 08:00:00'), '2026-12-28T00:00:00.000Z');
  assert.equal(parseDateToIso('not a date'), null);
  assert.equal(parseDateToIso(''), null);
  assert.equal(parseDateToIso(undefined), null);
  assert.equal(parseDateFromText('产品发布·2026年12月14日'), '2026-12-13T16:00:00.000Z');
  assert.equal(parseDateFromText('2026年12月16日新闻'), '2026-12-15T16:00:00.000Z');
  assert.equal(parseDateFromText('2026-12-24'), '2026-12-23T16:00:00.000Z');
});

test('stripHtml and sanitizers remove markup and scripts', () => {
  assert.equal(stripHtml('<p>Hello <b>world</b></p><script>alert(1)</script>'), 'Hello world');
  assert.equal(stripHtml('A&nbsp;&amp;&nbsp;B'), 'A & B');
  assert.equal(stripHtml('  plain   text  '), 'plain text');
  assert.equal(sanitizeTitle('<img src=x onerror=alert(1)>标题'), '标题');
  const long = sanitizeSummary('长'.repeat(200), 140);
  assert.equal(long.length, 140);
  assert.ok(long.endsWith('…'));
  assert.equal(sanitizeSummary('<script>alert(1)</script>安全摘要'), '安全摘要');
});

test('normalizeTitleKey folds case, width and punctuation', () => {
  assert.equal(normalizeTitleKey('REDMI K90 系列，正式发布！'), normalizeTitleKey('redmi k90系列 正式发布'));
  assert.notEqual(normalizeTitleKey('REDMI K90 发布'), normalizeTitleKey('REDMI K90 Pro 发布'));
});

test('escaping utilities protect HTML, XML and script data contexts', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(escapeXml('<a x="1">&\'</a>'), '&lt;a x=&quot;1&quot;&gt;&amp;&apos;&lt;/a&gt;');
  const payload = { title: '</script><img src=x onerror=alert(1)> & \u2028 \u2029' };
  const js = serializeForScript(payload);
  assert.ok(!js.includes('</script>'));
  assert.ok(!js.includes('<img'));
  assert.ok(!js.includes('\u2028') && !js.includes('\u2029'));
  assert.deepEqual(JSON.parse(js), payload);
});

test('month keys use Asia/Shanghai timezone and roll back across years', () => {
  assert.equal(monthKeyInTz('2025-12-31T16:30:00.000Z', 'Asia/Shanghai'), '2026-01');
  assert.equal(monthKeyInTz('2025-12-31T15:59:59.000Z', 'Asia/Shanghai'), '2025-12');
  assert.equal(previousMonthKey('2026-01'), '2025-12');
  assert.equal(previousMonthKey('2026-03'), '2026-02');
  assert.equal(previousMonthKey('bad'), '');
  assert.equal(truncateText('abcdef', 4), 'abc…');
});

test('toSimplifiedChinese converts Taiwan Traditional Chinese for classification and display', () => {
  assert.equal(
    toSimplifiedChinese('realme 17 Ultra 外觀首度亮相，首搭自研 AceFPS 遊戲技術'),
    'realme 17 Ultra 外观首度亮相，首搭自研 AceFPS 游戏技术'
  );
  const slogan = toSimplifiedChinese('realme 發布全新品牌標語「Own Your Game」，深化遊戲布局，全面提升玩家體驗');
  assert.match(slogan, /发布全新品牌标语/);
  assert.match(slogan, /游戏布局/);
  assert.match(slogan, /玩家体验/);
  for (const traditional of ['發布', '標語', '遊戲', '體驗']) assert.equal(slogan.includes(traditional), false);
  assert.equal(toSimplifiedChinese(''), '');
});
