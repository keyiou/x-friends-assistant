/* 读图（只读图片帖，不读视频帖）：node tests/vision-check.js
 * hasVideoPost / getPostImageUrl 是纯函数，直接测；接线、降级用源码断言检查。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const contentJs = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');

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

const loaded = new Function(extract(contentJs, 'function hasVideoPost') +
  extract(contentJs, 'function getPostImageUrl') +
  '\nreturn { hasVideoPost, getPostImageUrl };')();
const { hasVideoPost, getPostImageUrl } = loaded;

function fakeArticle({ photoSrc = null, video = false, mediaSrc = null } = {}) {
  return {
    querySelector(selector) {
      if (selector === 'video, [data-testid="videoPlayer"]') return video ? {} : null;
      if (selector === '[data-testid="tweetPhoto"] img') {
        return photoSrc ? { getAttribute: (name) => (name === "src" ? photoSrc : null) } : null;
      }
      if (selector === 'img[src*="pbs.twimg.com/media"]') {
        return mediaSrc ? { getAttribute: (name) => (name === "src" ? mediaSrc : null) } : null;
      }
      return null;
    }
  };
}

// --- 视频帖不读 ---
assert.strictEqual(hasVideoPost(fakeArticle({ video: true })), true, '带 video 就是视频帖');
assert.strictEqual(hasVideoPost(fakeArticle({ photoSrc: 'https://pbs.twimg.com/media/abc?format=jpg&name=small' })), false, '图片帖不是视频帖');
assert.strictEqual(hasVideoPost(fakeArticle()), false, '纯文字帖也不是视频帖');

// --- 图片地址：取第一张图，换成大图；头像不算 ---
assert.strictEqual(
  getPostImageUrl(fakeArticle({ photoSrc: 'https://pbs.twimg.com/media/abc?format=jpg&name=small' })),
  'https://pbs.twimg.com/media/abc?format=jpg&name=large', '图片要换成大图');
assert.strictEqual(
  getPostImageUrl(fakeArticle({ mediaSrc: 'https://pbs.twimg.com/media/xyz?format=png&name=small' })),
  'https://pbs.twimg.com/media/xyz?format=png&name=large', '没有 tweetPhoto 时用 pbs 图片兜底');
assert.strictEqual(getPostImageUrl(fakeArticle()), null, '没图返回 null');
assert.strictEqual(
  getPostImageUrl(fakeArticle({ photoSrc: 'https://pbs.twimg.com/profile_images/avatar.jpg' })),
  null, '头像不是帖子图片');

// --- 接线：processPost 里算图，纯图帖也放进来 ---
assert.ok(contentJs.includes('const imageUrl = hasVideoPost(article) ? null : getPostImageUrl(article);'), '视频帖不读图');
assert.ok(contentJs.includes('if (!text && !imageUrl) return;'), '纯图帖也要放进来');
assert.ok(contentJs.includes('makeDraft(text, button, replyInfo.replyContext, replyInfo.parentText, imageUrl);'), '手动生成要传图');
assert.ok(contentJs.includes('replyInfo.replyContext, replyInfo.parentText, imageUrl);'), '自动生成要传图');

// --- 后台：image_url 只在 user 消息里；不支持读图的模型 400 后降级纯文字 ---
assert.ok(bg.includes('image_url'), '后台要用 image_url 传图');
assert.ok(bg.includes('{ type: "image_url", image_url: { url: imageUrl } }'), '图片放进 user 消息');
assert.ok(bg.includes('imageSupported = false'), '被拒了要降级');
assert.ok(bg.includes('400|image|unsupported|vision'), '只对 400/图片相关错误降级');
const firstCalls = (bg.match(/first = await callOnce\(""\);/g) || []).length;
// 0.1.39：首轮调用四处——一次带图、一次降级纯文字、两次智谱 400 去掉 reasoning_effort 再试
//（带图那条去图后还是 400 再试一次，没图直接 400 也试一次）
assert.strictEqual(firstCalls, 4, '首轮调用四处：带图、降级纯文字、智谱400去掉思考强度再试×2');
assert.ok(bg.includes('generateDraft(message.postText, message.replyContext, message.parentText, message.imageUrl)'), '消息要把图传进来');

console.log('PASS: vision (photo posts only, video excluded, text-only fallback on 400)');
