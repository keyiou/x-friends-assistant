/* 功能三全自动（0.1.37）：node tests/my-post-queue-check.js
 * 纯函数用假数据直接测；接线用源码断言检查。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const contentJs = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
const dashboardJs = fs.readFileSync(path.join(__dirname, '..', 'dashboard.js'), 'utf8');
const dashboardHtml = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');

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

const queueFactory = new Function(
  extract(contentJs, 'function isProfilePagePath') +
  extract(contentJs, 'function removeCurrentPostFromQueue') +
  '\nreturn { isProfilePagePath, removeCurrentPostFromQueue };');
const queueFns = queueFactory();

// --- isProfilePagePath：只有 /自己的用户名（可带尾斜杠）才算主页 ---
assert.strictEqual(queueFns.isProfilePagePath('/liutx0312', 'liutx0312'), true, '自己的主页要认');
assert.strictEqual(queueFns.isProfilePagePath('/liutx0312/', 'liutx0312'), true, '尾斜杠也要认');
assert.strictEqual(queueFns.isProfilePagePath('/Liutx0312', 'liutx0312'), true, '大小写不敏感');
assert.strictEqual(queueFns.isProfilePagePath('/liutx0312/following', 'liutx0312'), false, '正在关注列表不算主页');
assert.strictEqual(queueFns.isProfilePagePath('/liutx0312/followers', 'liutx0312'), false, '关注者列表不算主页');
assert.strictEqual(queueFns.isProfilePagePath('/liutx0312/status/123', 'liutx0312'), false, '帖子详情页不算主页');
assert.strictEqual(queueFns.isProfilePagePath('/someone', 'liutx0312'), false, '别人的主页不算');
assert.strictEqual(queueFns.isProfilePagePath('/home', 'liutx0312'), false, '首页不算主页');
assert.strictEqual(queueFns.isProfilePagePath('/liutx0312', ''), false, '登录账号读不到就不算');

// --- removeCurrentPostFromQueue：去掉当前帖，返回剩下的和下一条 ---
assert.deepStrictEqual(
  queueFns.removeCurrentPostFromQueue(['/a/status/1', '/a/status/2', '/a/status/3'], '/a/status/1'),
  { remaining: ['/a/status/2', '/a/status/3'], next: '/a/status/2' },
  '去掉当前帖，下一条就是紧接着的那条');
assert.deepStrictEqual(
  queueFns.removeCurrentPostFromQueue(['/a/status/3'], '/a/status/3'),
  { remaining: [], next: null },
  '最后一条走完就没有下一条');
assert.deepStrictEqual(
  queueFns.removeCurrentPostFromQueue(['/a/status/2', '/a/status/3'], '/a/status/9'),
  { remaining: ['/a/status/2', '/a/status/3'], next: '/a/status/2' },
  '当前帖不在队列里时原样返回');
assert.deepStrictEqual(
  queueFns.removeCurrentPostFromQueue([], '/a/status/1'),
  { remaining: [], next: null },
  '空队列没有下一条');
assert.deepStrictEqual(
  queueFns.removeCurrentPostFromQueue(['https://x.com/a/status/2', '/a/status/3'], '/a/status/2'),
  { remaining: ['/a/status/3'], next: '/a/status/3' },
  '完整链接也要能按路径比对');

// --- 接线：收集队列只收自己发的原帖，最多 20 条 ---
const collectFn = extract(contentJs, 'function collectMyPostQueue');
assert.ok(collectFn.includes('getAuthor(post) !== me'), '收集要只收自己的帖子');
assert.ok(collectFn.includes('getReplyInfo(post).replyContext !== "post"'), '收集不要自己回别人的');
assert.ok(collectFn.includes('queue.length >= 20'), '一次最多收集 20 条');
assert.ok(collectFn.includes('window.scrollTo'), '收集前要下滑多加载几批');

// --- 接线：启动路由——主页先收集队列，详情页直接回留言 ---
assert.ok(contentJs.includes('if (settings.replyToMyPostComments && isMyProfilePage())'), '启动时要认自己的主页');
assert.ok(contentJs.includes('startMyPostQueue(generation);'), '主页启动要走收集队列');
assert.ok(contentJs.includes('function startMyPostQueue'), '要有收集队列的启动函数');
assert.ok(contentJs.includes('new URL(queue[0], location.origin).href'), '收集完要打开第一条帖子（0.1.38 起拼完整链接）');

// --- 接线：轮次收尾——队列模式去下一条，队列走完停任务；单页模式才 15 秒再扫 ---
const roundFn = extract(contentJs, 'function runMyPostCommentsRound');
assert.ok(roundFn.includes('advanceMyPostQueue'), '轮次收尾要推进队列');
assert.ok(roundFn.includes('new URL(nextPost, location.origin).href'), '有下一条就要跳过去（0.1.38 起拼完整链接）');
assert.ok(roundFn.includes('myPostQueueActive'), '队列走完要认出来停任务');
assert.ok(roundFn.includes('hitActionCap'), '单轮 20 条超了要在同一条帖子上再跑一轮');
assert.ok(roundFn.includes('scheduleMyPostScan(generation, 15000)'), '单页模式没新留言才隔 15 秒再扫');

// --- 接线：停下来要清掉队列 ---
assert.ok(contentJs.includes('myPostQueue: [], myPostQueueActive: false'), '停任务要清掉留言队列');

// --- 接线：握手和面板要认主页 ---
assert.ok(contentJs.includes('myProfileSupported: isMyProfilePage()'), '握手要上报主页支持');
assert.ok(dashboardJs.includes('myProfileSupported'), '面板启动要认主页');
assert.ok(dashboardJs.includes('controller.myPostDetailSupported || controller.myProfileSupported'), '功能三详情页或主页都能启动');
assert.ok(dashboardJs.includes('开始回复留言'), '只勾功能三时开始按钮要改名');
assert.ok(dashboardHtml.includes('在自己主页点开始，自动轮着回所有帖子的留言'), '面板要写明主页一键启动');

console.log('PASS: my-post queue (one click on profile, auto cycle, stop when done)');
