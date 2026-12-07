/* 回复我帖子下的留言（0.1.36）：node tests/my-post-comments-check.js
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

const factory = new Function(
  extract(contentJs, 'function getStatusIdFromPath') +
  extract(contentJs, 'function extractReplyTargetHandle') +
  extract(contentJs, 'function isOwnPostDetailPage') +
  extract(contentJs, 'function isCommentAlreadyAnswered') +
  extract(contentJs, 'function myPostStatsText') +
  '\nreturn { getStatusIdFromPath, extractReplyTargetHandle, isOwnPostDetailPage, isCommentAlreadyAnswered, myPostStatsText };');
const fns = factory();

// --- getStatusIdFromPath：只认 /xxx/status/数字 ---
assert.strictEqual(fns.getStatusIdFromPath('/liutx0312/status/2125846955574296651'), '2125846955574296651', '详情页要取出帖子 id');
assert.strictEqual(fns.getStatusIdFromPath('/liutx0312/status/123?x=1'), '123', '带参数也要认');
assert.strictEqual(fns.getStatusIdFromPath('/home'), null, '首页没有帖子 id');
assert.strictEqual(fns.getStatusIdFromPath('/liutx0312'), null, '个人主页没有帖子 id');
assert.strictEqual(fns.getStatusIdFromPath('/i/status/123'), null, 'i/ 路径不算');
assert.strictEqual(fns.getStatusIdFromPath(''), null, '空路径不算');

// --- extractReplyTargetHandle：Replying to / 正在回复 后面的 @xxx ---
assert.strictEqual(fns.extractReplyTargetHandle('Replying to @someone\n好啊'), 'someone', '英文 Replying to 要认');
assert.strictEqual(fns.extractReplyTargetHandle('正在回复 @liutx0312\n收到'), 'liutx0312', '中文正在回复也要认');
assert.strictEqual(fns.extractReplyTargetHandle('今天天气不错'), null, '普通帖子没有回复目标');
assert.strictEqual(fns.extractReplyTargetHandle('Replying to @SomeOne'), 'someone', 'handle 统一小写');
assert.strictEqual(fns.extractReplyTargetHandle('转发一下\nReplying to @x\n被引用的回复内容'), 'x', '引用卡片里的标记也认（调用方只在留言上用）');

// --- isOwnPostDetailPage：详情页 + 主帖作者就是登录账号 ---
assert.strictEqual(fns.isOwnPostDetailPage('/liutx0312/status/123', 'liutx0312', 'liutx0312'), true, '自己的帖子详情页才算');
assert.strictEqual(fns.isOwnPostDetailPage('/liutx0312/status/123', 'someone', 'liutx0312'), false, '别人的帖子详情页不算');
assert.strictEqual(fns.isOwnPostDetailPage('/home', 'liutx0312', 'liutx0312'), false, '首页不算详情页');
assert.strictEqual(fns.isOwnPostDetailPage('/liutx0312/status/123', 'Liutx0312', 'liutx0312'), true, '大小写不敏感');
assert.strictEqual(fns.isOwnPostDetailPage('/liutx0312/status/123', '', 'liutx0312'), false, '主帖作者读不到就不算');
assert.strictEqual(fns.isOwnPostDetailPage('/liutx0312/status/123', 'liutx0312', ''), false, '登录账号读不到就不算');

// --- isCommentAlreadyAnswered：后面有我回给这位留言作者的，就算回过了 ---
const later = [
  { author: 'liutx0312', replyTarget: 'alice' },
  { author: 'bob', replyTarget: 'alice' }
];
assert.strictEqual(fns.isCommentAlreadyAnswered('alice', 'liutx0312', later), true, '后面有我回给 alice 的，就算回过了');
assert.strictEqual(fns.isCommentAlreadyAnswered('carol', 'liutx0312', later), false, '没回过的留言要回');
assert.strictEqual(fns.isCommentAlreadyAnswered('alice', 'liutx0312', [{ author: 'bob', replyTarget: 'alice' }]), false, '别人回的不算我回过');
assert.strictEqual(fns.isCommentAlreadyAnswered('alice', 'liutx0312', []), false, '后面没帖子就是没回过');
assert.strictEqual(fns.isCommentAlreadyAnswered('Alice', 'liutx0312', later), true, '大小写不敏感');
assert.strictEqual(fns.isCommentAlreadyAnswered('alice', 'liutx0312', [{ author: 'liutx0312', replyTarget: 'carol' }]), false, '我回的是别人，不是这条留言');

// --- myPostStatsText：留言计数文案 ---
assert.strictEqual(
  fns.myPostStatsText({ scanned: 10, selfSkipped: 1, sexSkipped: 2, langSkipped: 3, answeredSkipped: 4, passed: 5 }),
  '本页留言扫了 10 条，通过筛选 5 条（自己跳过 1 条，已回过跳过 4 条，露骨内容跳过 2 条，其他语言跳过 3 条）',
  '留言计数文案要对');

// --- 接线：processMyPostComment 只拦露骨和外语，不拦关键词和蓝V ---
const myPostFn = extract(contentJs, 'function processMyPostComment');
assert.ok(myPostFn.includes('findSexualWord'), '留言分支要拦露骨内容');
assert.ok(myPostFn.includes('isChineseOrJapanesePost'), '留言分支要拦其他语言');
assert.ok(!myPostFn.includes('matchedTerms'), '留言分支不拦关键词');
assert.ok(!myPostFn.includes('hasBlueBadge'), '留言分支不拦蓝V');
assert.ok(!myPostFn.includes('isPromotedPost'), '留言分支不拦广告');
assert.ok(myPostFn.includes('isCommentAlreadyAnswered'), '留言分支要跳过已回过的');
assert.ok(myPostFn.includes('"comment"'), '留言回复要带父帖上下文（comment）');
assert.ok(myPostFn.includes('runAutomaticActions'), '留言走同一条自动回复链');
assert.ok(myPostFn.includes('if (!settings.automationRunning) return;'), '留言分支只在任务运行时工作');

// --- 接线：processPost 在首页分支之前先分流到留言分支 ---
assert.ok(contentJs.includes('if (settings.replyToMyPostComments && isMyPostDetailPage())'), 'processPost 要先分流功能三');
assert.ok(contentJs.includes('processMyPostComment(article);'), '分流要调留言处理');

// --- 接线：详情页轮次与启动路由 ---
assert.ok(contentJs.includes('function runMyPostCommentsRound'), '详情页要有自己的轮次');
assert.ok(contentJs.includes('function scheduleMyPostScan'), '详情页要定时再扫等新留言');
assert.ok(contentJs.includes('runMyPostCommentsRound(generation);'), '启动时要路由到留言轮次');
assert.ok(contentJs.includes('clearTimeout(myPostScanTimer);'), '停下来要清掉留言定时器');

// --- 接线：面板和握手 ---
assert.ok(dashboardHtml.includes('id="replyToMyPostComments"'), '面板要有功能三勾选框');
assert.ok(dashboardHtml.includes('功能三'), '面板要写明功能三');
assert.ok(dashboardJs.includes('replyToMyPostComments'), '面板脚本要读写功能三设置');
assert.ok(dashboardJs.includes('myPostDetailSupported'), '面板启动要认详情页');
assert.ok(contentJs.includes('myPostDetailSupported: isMyPostDetailPage()'), '握手要上报详情页支持');
assert.ok(contentJs.includes('replyToMyPostComments: false'), '内容脚本默认要有关闭的功能三');

console.log('PASS: my-post comments (detail page only, no keyword/blue gate, skip already-answered)');
