/* 随机间隔 + 每日上限：node tests/pacing-check.js
 * 与 deai-check.js 同一套路：把纯函数从 comment-rate-limit.js 源码里抠出来测，
 * 测的就是线上跑的那份代码；开关接线用源码断言检查。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const rateLimitJs = fs.readFileSync(path.join(__dirname, '..', 'comment-rate-limit.js'), 'utf8');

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

// 随机函数用到了模块级默认值，从源码里一起抠出来
const constLines = ['COMMENT_INTERVAL_MIN_SECONDS_DEFAULT', 'COMMENT_INTERVAL_MAX_SECONDS_DEFAULT', 'COMMENT_DAILY_LIMIT_DEFAULT']
  .map((name) => {
    const line = rateLimitJs.split('\n').find((l) => l.includes('const ' + name + ' ='));
    assert.ok(line, '找不到默认值 ' + name);
    return line;
  }).join('\n');

const prelude = [
  constLines,
  extract(rateLimitJs, 'function clampCommentIntervalSeconds'),
  extract(rateLimitJs, 'function clampCommentDailyLimit'),
  extract(rateLimitJs, 'function randomCommentIntervalMs'),
  extract(rateLimitJs, 'function localDayString'),
  extract(rateLimitJs, 'function commentDailyCountFor')
].join('\n');
const loaded = new Function(prelude +
  '\nreturn { clampCommentIntervalSeconds, clampCommentDailyLimit, randomCommentIntervalMs, localDayString, commentDailyCountFor };')();
const { clampCommentIntervalSeconds, clampCommentDailyLimit, randomCommentIntervalMs, localDayString, commentDailyCountFor } = loaded;

// --- 钳制：下限 5、上限 300；每日上限 0–1000，0 = 不限 ---
assert.strictEqual(clampCommentIntervalSeconds(3, 15), 5, '间隔低于 5 钳到 5');
assert.strictEqual(clampCommentIntervalSeconds(500, 15), 300, '间隔高于 300 钳到 300');
assert.strictEqual(clampCommentIntervalSeconds('abc', 15), 15, '非法值回落默认');
assert.strictEqual(clampCommentDailyLimit(0, 150), 0, '上限 0 = 不限，不能被 || 吃掉');
assert.strictEqual(clampCommentDailyLimit(1500, 150), 1000, '上限高于 1000 钳到 1000');
assert.strictEqual(clampCommentDailyLimit(-5, 150), 0, '上限负数钳到 0');
assert.strictEqual(clampCommentDailyLimit('abc', 150), 150, '非法值回落默认');

// --- 随机间隔：200 次抽签都在 [最短, 最长] 内，且每次都是整秒 ---
for (let i = 0; i < 200; i++) {
  const gap = randomCommentIntervalMs({ commentIntervalMinSeconds: 30, commentIntervalMaxSeconds: 60 });
  assert.ok(gap >= 30000 && gap <= 60000, '间隔要在 30–60 秒内，实际 ' + gap);
  assert.strictEqual(gap % 1000, 0, '间隔是整秒');
}
for (let i = 0; i < 50; i++) {
  // 最短 > 最长时不炸，取两者之间
  const gap = randomCommentIntervalMs({ commentIntervalMinSeconds: 60, commentIntervalMaxSeconds: 30 });
  assert.ok(gap >= 30000 && gap <= 60000, '最短最长填反也要在 30–60 秒内，实际 ' + gap);
}
// 随机性不是摆设：200 次里至少出现 3 种不同间隔
const seen = new Set();
for (let i = 0; i < 200; i++) seen.add(randomCommentIntervalMs({ commentIntervalMinSeconds: 30, commentIntervalMaxSeconds: 60 }));
assert.ok(seen.size >= 3, '随机间隔要有变化，只抽到 ' + [...seen].join(','));

// --- 每日计数：当天取数，隔天清零 ---
const today = localDayString();
assert.match(today, /^\d{4}-\d{2}-\d{2}$/, '日期格式 YYYY-MM-DD');
assert.strictEqual(commentDailyCountFor({ commentDailyDate: today, commentDailyCount: 42 }), 42, '当天计数照取');
assert.strictEqual(commentDailyCountFor({ commentDailyDate: '2000-01-01', commentDailyCount: 42 }), 0, '隔天清零');
assert.strictEqual(commentDailyCountFor({}), 0, '没存过就是 0');

// --- 接线：固定 15 秒的常量要消失；上限判在许可之前；到上限停任务不重试 ---
assert.ok(!rateLimitJs.includes('AUTOMATIC_COMMENT_INTERVAL_MS'), '固定间隔常量要删掉');
assert.ok(rateLimitJs.includes('dailyLimitReached: true'), '到上限要返回 dailyLimitReached');
assert.ok(rateLimitJs.includes('commentDailyCount: count + 1'), '点击后计数 +1');
const pacingJs = fs.readFileSync(path.join(__dirname, '..', 'comment-pacing.js'), 'utf8');
assert.ok(pacingJs.includes('今日评论已达上限'), '等许可时到上限要抛错');
assert.ok(!pacingJs.includes('评论间隔为 15 秒'), '等待文案不能再写死 15 秒');
const contentJs = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
assert.ok(contentJs.includes('commentIntervalMinSeconds: 30'), '内容脚本要有间隔设置');
assert.ok(contentJs.includes('commentIntervalMaxSeconds: 60'), '内容脚本要有间隔上限设置');
assert.ok(contentJs.includes('commentDailyLimit: 150'), '内容脚本要有上限设置');
assert.ok(contentJs.includes('startsWith("今日评论已达上限")'), '到上限要停任务、不走 30 秒重试');
const dashboardHtml = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
for (const id of ['commentIntervalMinSeconds', 'commentIntervalMaxSeconds', 'commentDailyLimit', 'commentDailyCount']) {
  assert.ok(dashboardHtml.includes(`id="${id}"`), '设置页要有 ' + id);
}
const dashboardJs = fs.readFileSync(path.join(__dirname, '..', 'dashboard.js'), 'utf8');
assert.ok(dashboardJs.includes('COMMENT_SETTING_DEFAULTS'), 'dashboard.js 要有新设置默认值');
assert.ok(dashboardJs.includes('commentIntervalMinSeconds: 30'), '面板默认最短间隔要是 30 秒');
assert.ok(dashboardJs.includes('commentIntervalMaxSeconds: 60'), '面板默认最长间隔要是 60 秒');
assert.ok(dashboardJs.includes('今日已评论'), '面板要显示今日已评论数');
// --- 0.1.14 默认值：三处默认值要一致是 30–60 ---
assert.ok(rateLimitJs.includes('COMMENT_INTERVAL_MIN_SECONDS_DEFAULT = 30'), '限速默认最短间隔要是 30 秒');
assert.ok(rateLimitJs.includes('COMMENT_INTERVAL_MAX_SECONDS_DEFAULT = 60'), '限速默认最长间隔要是 60 秒');
// --- 0.1.14 迁移：恰好等于旧默认 15/30 才迁；自己改过的数字不动 ---
const migrateFn = new Function(extract(dashboardJs, 'function migrateCommentIntervalDefaults') +
  '\nreturn migrateCommentIntervalDefaults;')();
assert.deepStrictEqual(
  migrateFn({ commentIntervalMinSeconds: 15, commentIntervalMaxSeconds: 30 }),
  { commentIntervalMinSeconds: 30, commentIntervalMaxSeconds: 60 }, '旧默认 15/30 要迁到 30/60');
assert.deepStrictEqual(
  migrateFn({ commentIntervalMinSeconds: 20, commentIntervalMaxSeconds: 40 }),
  { commentIntervalMinSeconds: 20, commentIntervalMaxSeconds: 40 }, '自己改过的 20/40 不能动');
assert.deepStrictEqual(
  migrateFn({ commentIntervalMinSeconds: 15, commentIntervalMaxSeconds: 45 }),
  { commentIntervalMinSeconds: 15, commentIntervalMaxSeconds: 45 }, '只一边等于旧默认也不能迁');
assert.deepStrictEqual(migrateFn({}), {}, '没存过的值不能迁');
assert.ok(dashboardJs.includes('migrateCommentIntervalDefaults(await chrome.storage.local.get('), '加载设置时要先过迁移');

console.log('PASS: random 30-60s interval + daily cap 150 (0 = unlimited) + migrate old 15-30 defaults');
