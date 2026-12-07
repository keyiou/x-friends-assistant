/* 广告与金标排除：node tests/exclude-check.js
 * 与前面测试同一套路：把纯函数（颜色判断、广告标签）从 content.js 源码里抠出来测，
 * DOM 遍历部分用源码断言检查（跑在浏览器里的那份代码）。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const contentJs = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

function extract(src, name) {
  const start = src.indexOf(name);
  assert.notStrictEqual(start, -1, '找不到 ' + name);
  if (/^\s*=\s*\[/.test(src.slice(start + name.length))) {
    const end = src.indexOf('];', start);
    assert.notStrictEqual(end, -1, name + ' 数组不完整');
    return src.slice(start, end + 2);
  }
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (!depth) break; }
  }
  assert.ok(depth === 0, name + ' 花括号不配对');
  return src.slice(start, i + 1);
}

const prelude = [
  extract(contentJs, 'const AD_LABELS'),
  extract(contentJs, 'function isGoldBadgeColor')
].join('\n');
const loaded = new Function(prelude + '\nreturn { AD_LABELS, isGoldBadgeColor };')();
const { AD_LABELS, isGoldBadgeColor } = loaded;

// --- 广告标签：中英文都要 ---
for (const label of ['ad', '推广', 'promoted', '广告', 'sponsored']) {
  assert.ok(AD_LABELS.includes(label), '广告标签要收：' + label);
}

// --- 金标颜色：金色命中，蓝标灰标不命中 ---
assert.ok(isGoldBadgeColor('rgb(255, 212, 0)'), '标准金色要命中');
assert.ok(isGoldBadgeColor('rgb(255, 200, 30)'), '偏一点的金色也要命中');
assert.ok(isGoldBadgeColor('#ffd400'), '十六进制金色要命中');
assert.ok(!isGoldBadgeColor('rgb(29, 155, 240)'), '蓝标不能命中');
assert.ok(!isGoldBadgeColor('rgb(130, 154, 171)'), '灰标不能命中');
assert.ok(!isGoldBadgeColor(''), '空值不能命中');
assert.ok(!isGoldBadgeColor('rgb(255, 255, 255)'), '白色不能命中');

// --- 接线：排除要在打标和自动回复之前，且只针对广告/金标 ---
const gate = 'if (isPromotedPost(article) || hasGoldBadge(article)) { roundStats.adGoldSkipped += 1; return; }';
assert.ok(contentJs.includes(gate), 'processPost 里要有排除关口');
assert.ok(contentJs.indexOf(gate) < contentJs.indexOf('if (!article.querySelector(`.${BADGE}`))'),
  '排除要在打标之前，否则广告帖也会挂上草稿按钮');
assert.ok(contentJs.includes('function isPromotedPost(article)'), '要有广告判断');
assert.ok(contentJs.includes('function hasGoldBadge(article)'), '要有金标判断');
assert.ok(contentJs.includes('Organization'), '金标要按 Organization 文案判断');
assert.ok(contentJs.includes('function findBadgeSvgs(article)'), '找徽章要有统一的入口');
assert.ok(contentJs.includes('svg[aria-label*="认证"]'), '中文“认证账号”也要能找到徽章');
assert.ok(contentJs.includes('svg[role="img"]'), '作者名片区里 role="img" 的 svg 就是徽章');
assert.ok(contentJs.includes('function badgeColorValues(badge)'), '颜色要一次取全：fill 属性、计算 fill、计算 color');
assert.ok(contentJs.includes('svgStyle.fill'), '计算 fill 也要查，金色写在 fill 上');

// --- 0.1.26 回归：NFL Films 金标——中文“认证账号”，金色在 fill 上 ---
const badgePrelude = [
  extract(contentJs, 'function isGoldBadgeColor'),
  extract(contentJs, 'function isBlueBadgeColor'),
  extract(contentJs, 'function findBadgeSvgs'),
  extract(contentJs, 'function badgeColorValues'),
  extract(contentJs, 'function hasGoldBadge'),
  extract(contentJs, 'function hasBlueBadge')
].join('\n');
const badgeLoaded = new Function(badgePrelude + '\nreturn { hasGoldBadge, hasBlueBadge };')();
const { hasGoldBadge, hasBlueBadge } = badgeLoaded;

function fakeBadge({ label = '认证账号', svgFill = '', pathFill = '' } = {}) {
  const path = { getAttribute: (n) => (n === 'fill' ? pathFill : null) };
  return {
    getAttribute: (n) => {
      if (n === 'aria-label') return label;
      if (n === 'fill') return svgFill;
      return null;
    },
    querySelector: (sel) => (sel === 'path' ? path : null)
  };
}
function fakeArticle({ badges = [], nameBadges = [] } = {}) {
  const nameBlock = {
    querySelectorAll: (sel) => (sel.includes('role="img"') ? nameBadges : []),
    contains: (el) => nameBadges.includes(el)
  };
  return {
    querySelector: (sel) => (sel.includes('User-Name') ? nameBlock : null),
    querySelectorAll: (sel) => (sel.includes('svg') ? badges : [])
  };
}

const goldBadge = fakeBadge({ label: '认证账号', pathFill: '#ffd400' });
assert.strictEqual(
  hasGoldBadge(fakeArticle({ badges: [goldBadge], nameBadges: [goldBadge] })),
  true, '金标（中文认证账号 + 金色 fill）要拦住');
const goldNoLabel = fakeBadge({ label: '', pathFill: 'rgb(255, 212, 0)' });
assert.strictEqual(
  hasGoldBadge(fakeArticle({ badges: [], nameBadges: [goldNoLabel] })),
  true, '没有 aria-label 也要靠名片区 + fill 认出金标');
const blueBadge = fakeBadge({ label: '认证账号', pathFill: '#1d9bf0' });
assert.strictEqual(
  hasGoldBadge(fakeArticle({ badges: [blueBadge], nameBadges: [blueBadge] })),
  false, '蓝标不是金标');
assert.strictEqual(hasGoldBadge(fakeArticle()), false, '没有徽章不拦');
// --- 蓝标：金标不能被认成蓝标（中文下两者文案都是“认证账号”） ---
assert.strictEqual(
  hasBlueBadge(fakeArticle({ badges: [blueBadge], nameBadges: [blueBadge] })),
  true, '蓝标要认出来');
assert.strictEqual(
  hasBlueBadge(fakeArticle({ badges: [goldBadge], nameBadges: [goldBadge] })),
  false, '金标不能被认成蓝标');
const quotedBlue = fakeBadge({ label: '认证账号', pathFill: '#1d9bf0' });
assert.strictEqual(
  hasBlueBadge(fakeArticle({ badges: [quotedBlue], nameBadges: [] })),
  false, '引用卡片里的蓝标不算作者的蓝标');

// --- 默认规则：面板里要写明广告/金标自动跳过，不用勾选 ---
const dashboardHtml = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
assert.ok(dashboardHtml.includes('默认规则：广告帖和金标账号的帖子自动跳过'), '面板要写明广告/金标是默认规则');

console.log('PASS: ads + gold-badge posts excluded (blue/gray badges unaffected)');
