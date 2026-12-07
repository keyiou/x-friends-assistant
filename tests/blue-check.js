/* 仅回复蓝V + 删掉只回粉丝：node tests/blue-check.js
 * isBlueBadgeColor 是纯函数，直接测；hasBlueBadge 的作者名片区定位、
 * 门禁接线和“粉丝名单已删干净”用源码断言检查。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const contentJs = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

function extract(src, name) {
  const start = src.indexOf(name);
  assert.notStrictEqual(start, -1, '找不到 ' + name);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (!depth) break; }
  }
  assert.ok(depth === 0, name + ' 花括号不配对');
  return src.slice(start, i + 1);
}

const loaded = new Function(extract(contentJs, 'function isBlueBadgeColor') +
  '\nreturn { isBlueBadgeColor };')();
const { isBlueBadgeColor } = loaded;

// --- 颜色：蓝标认得出，金标灰标不认 ---
assert.strictEqual(isBlueBadgeColor('rgb(29, 155, 240)'), true, '蓝标标准色');
assert.strictEqual(isBlueBadgeColor('#1d9bf0'), true, '蓝标 hex');
assert.strictEqual(isBlueBadgeColor('#1D9BF0'), true, '蓝标 hex 大写');
assert.strictEqual(isBlueBadgeColor('rgb(20, 150, 250)'), true, '接近的蓝色也算');
assert.strictEqual(isBlueBadgeColor('rgb(255, 212, 0)'), false, '金标不是蓝标');
assert.strictEqual(isBlueBadgeColor('rgb(130, 154, 171)'), false, '灰标不是蓝标');
assert.strictEqual(isBlueBadgeColor('rgb(100, 150, 240)'), false, '偏紫的不算');
assert.strictEqual(isBlueBadgeColor(''), false, '空值不算');
assert.strictEqual(isBlueBadgeColor(null), false, 'null 不算');

// --- hasBlueBadge：只看作者名片区，金标/灰标先排除 ---
assert.ok(contentJs.includes("article.querySelector('[data-testid=\"User-Name\"]')"), '蓝标只看作者名片区');
assert.ok(contentJs.includes('function hasBlueBadge(article)'), '要有 hasBlueBadge');
const blueFn = extract(contentJs, 'function hasBlueBadge');
assert.ok(blueFn.includes('organization|organisation|组织|机构|government|政府'), '金标/灰标要先排除');
assert.ok(blueFn.includes('isBlueBadgeColor'), '要用颜色判断');
assert.ok(blueFn.includes('isGoldBadgeColor'), '金标要先排除，不能当成蓝标');
assert.ok(!blueFn.includes('account|账号|帐户'), '通用文案不能当蓝标佐证，金标也是这个文案');

// --- processPost：蓝V门禁在打标之前；广告/金标排除还在 ---
assert.ok(contentJs.includes('settings.onlyReplyBlueVerified && !hasBlueBadge(article)'), 'processPost 要过蓝V门禁');
const gateIdx = contentJs.indexOf('settings.onlyReplyBlueVerified && !hasBlueBadge(article)');
assert.ok(gateIdx < contentJs.indexOf('if (!article.querySelector(`.${BADGE}`))'), '门禁要在打标之前');
assert.ok(contentJs.includes('isPromotedPost(article) || hasGoldBadge(article)'), '广告/金标排除还在');

// --- 只回粉丝已删干净 ---
for (const dead of ['syncFollowers', 'onlyReplyFollowers', 'followerGateAllows', 'followerHandles', 'SYNC_CYCLE_MS', 'SYNC_STALL_CYCLES']) {
  assert.ok(!contentJs.includes(dead), 'content.js 不应再有 ' + dead);
}
const dashboardJs = fs.readFileSync(path.join(__dirname, '..', 'dashboard.js'), 'utf8');
const dashboardHtml = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
for (const dead of ['syncFollowers', 'onlyReplyFollowers', 'followerHandles', 'followerListStatus']) {
  assert.ok(!dashboardJs.includes(dead), 'dashboard.js 不应再有 ' + dead);
  assert.ok(!dashboardHtml.includes(dead), 'dashboard.html 不应再有 ' + dead);
}

// --- 面板：仅回复蓝V开关（0.1.23 默认改成关），没有同步粉丝名单按钮 ---
assert.ok(dashboardHtml.includes('id="onlyReplyBlueVerified"'), '设置页要有仅回复蓝V开关');
assert.ok(dashboardHtml.includes('仅回复蓝V'), '开关文案要是仅回复蓝V');
assert.ok(!dashboardHtml.includes('id="onlyReplyBlueVerified" type="checkbox" checked'), '开关默认改成关');
assert.ok(dashboardJs.includes('onlyReplyBlueVerifiedOption'), 'dashboard.js 要接线新开关');
assert.ok(dashboardJs.includes('values.onlyReplyBlueVerified === true'), '没存过默认就是关');

// --- 0.1.23 一次性迁移：存量 true 翻成 false，只跑一次 ---
assert.ok(dashboardJs.includes('onlyReplyBlueMigrated023'), '面板要有迁移标记');
assert.ok((contentJs.match(/onlyReplyBlueVerified: false/g) || []).length === 3, 'content.js 两处默认 + 一处迁移都要改成关');
assert.ok(contentJs.includes('onlyReplyBlueMigrated023'), '内容脚本也要做同样的迁移');

console.log('PASS: only-reply-blue-verified gate (author badge only), follower sync removed');
