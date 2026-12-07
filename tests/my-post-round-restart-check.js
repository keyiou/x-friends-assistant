/* 功能三卡住修复（0.1.38）：node tests/my-post-round-restart-check.js
 * 详情页异步加载导致轮次没跑起来，scan() 在 DOM 变化时补启动一次；跳页链接拼完整。
 * 纯接线检查，用源码断言。 */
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

// --- 轮次启动标记：本页是否已经跑过一次 ---
assert.ok(contentJs.includes('let myPostRoundStartedForPage = false;'), '要有本页轮次跑没跑过的标记');
const roundFn = extract(contentJs, 'function runMyPostCommentsRound');
assert.ok(roundFn.includes('myPostRoundStartedForPage = true;'), '轮次一跑起来就要把标记置上');

// --- scan() 在 DOM 变化时补启动轮次，且只补还没跑过的那一次 ---
const scanFn = extract(contentJs, 'function scan()');
assert.ok(scanFn.includes('runMyPostCommentsRound(taskGeneration);'), 'scan() 要能在 DOM 变化时补启动轮次');
assert.ok(scanFn.includes('!myPostRoundRunning'), '补启动要认轮次没在跑');
assert.ok(scanFn.includes('!myPostRoundStartedForPage'), '补启动只补还没跑过的那一次');
// 便宜的条件要在 isMyPostDetailPage() 之前，不然每次 DOM 变化都查 DOM
const guardLine = scanFn.split('\n').find((line) => line.includes('runMyPostCommentsRound(taskGeneration);'));
const guardIdx = scanFn.indexOf(guardLine);
const conditionStart = scanFn.lastIndexOf('if (', guardIdx);
const condition = scanFn.slice(conditionStart, guardIdx);
assert.ok(condition.indexOf('!myPostRoundStartedForPage') < condition.indexOf('isMyPostDetailPage()'), '标记检查要在 DOM 检查之前（便宜的条件先算）');
assert.ok(condition.includes('settings.automationRunning'), '补启动只在任务运行时');
assert.ok(condition.includes('settings.replyToMyPostComments'), '补启动只在功能三开着时');
// 补启动要在 scan() 原来的 early return 之前，不然任务在跑时根本走不到
assert.ok(scanFn.indexOf('runMyPostCommentsRound(taskGeneration);') < scanFn.indexOf('if (settings.automationRunning && !scanningRound) return;'), '补启动要在 early return 之前');

// --- 跳页链接拼完整再跳 ---
const queueFn = extract(contentJs, 'function startMyPostQueue');
assert.ok(queueFn.includes('new URL(queue[0], location.origin).href'), '打开第一条要用完整链接');
assert.ok(!queueFn.includes('location.href = queue[0];'), '不要再直接赋相对路径');
assert.ok(roundFn.includes('new URL(nextPost, location.origin).href'), '打开下一条也要用完整链接');
assert.ok(!roundFn.includes('location.href = nextPost;'), '不要再直接赋相对路径');

console.log('PASS: my-post round restart (scan restarts round once, absolute navigation URLs)');
