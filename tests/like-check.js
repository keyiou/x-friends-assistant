/* 回复时顺手点赞：node tests/like-check.js
 * 把 likePost 从 content.js 源码里抠出来测，DOM 部分用假对象。 */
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

const loaded = new Function(extract(contentJs, 'function likePost') + '\nreturn { likePost };')();
const { likePost } = loaded;

function fakeButton({ label = 'Like', pressed = null } = {}) {
  let clicked = false;
  return {
    button: {
      getAttribute: (n) => {
        if (n === 'aria-label') return label;
        if (n === 'aria-pressed') return pressed;
        return null;
      },
      click: () => { clicked = true; }
    },
    wasClicked: () => clicked
  };
}
function fakeArticle(button) {
  return { querySelector: (sel) => (sel.includes('like') ? button : null) };
}

// --- 未点过赞：点 ---
const b1 = fakeButton({ label: 'Like' });
assert.strictEqual(likePost(fakeArticle(b1.button)), true, '没点过赞要点击');
assert.ok(b1.wasClicked(), '点击要真的发生');
// --- 已点过赞：不点，避免把赞取消掉 ---
const b2 = fakeButton({ label: 'Liked', pressed: 'true' });
assert.strictEqual(likePost(fakeArticle(b2.button)), false, '已点过赞不重复点');
assert.ok(!b2.wasClicked(), '已点过赞不能再点');
const b3 = fakeButton({ label: '已喜欢' });
assert.strictEqual(likePost(fakeArticle(b3.button)), false, '中文已喜欢也不点');
assert.ok(!b3.wasClicked());
const b4 = fakeButton({ label: '已赞' });
assert.strictEqual(likePost(fakeArticle(b4.button)), false, '中文已赞也不点');
assert.ok(!b4.wasClicked());
const b5 = fakeButton({ label: 'Like', pressed: 'true' });
assert.strictEqual(likePost(fakeArticle(b5.button)), false, 'aria-pressed=true 也不点');
assert.ok(!b5.wasClicked());
// --- 没有点赞按钮：不拦 ---
assert.strictEqual(likePost(fakeArticle(null)), false, '没有点赞按钮不报错');

// --- 接线：只在回复成功后点，且有开关 ---
assert.ok(contentJs.includes('const liked = settings.likeOnReply ? likePost(article) : false;'), '回复成功后才点赞');
assert.ok(contentJs.includes('likeOnReply: true'), '默认开');
assert.ok(contentJs.includes('"likeOnReply"'), 'taskControl 要传这个设置');
assert.ok(contentJs.includes('已评论 @${author}，已点赞'), '点了赞状态里要写明');
assert.ok(dashboardHtml.includes('id="likeOnReply"'), '设置页要有顺手点赞开关');
assert.ok(dashboardHtml.includes('id="likeOnReply" type="checkbox" checked'), '开关默认勾上');
assert.ok(dashboardJs.includes('likeOnReplyOption'), 'dashboard.js 要接线新开关');
assert.ok(dashboardJs.includes('values.likeOnReply !== false'), '没存过默认就是开');

console.log('PASS: like on reply (skip already-liked, no button is fine)');
