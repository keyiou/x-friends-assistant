/* 父帖上下文：node tests/parent-check.js
 * getReplyInfo / getPreviousArticleText 用假 DOM 直接测；接线用源码断言检查。 */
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

const factory = new Function('location',
  'const isOuterPostNode = () => true;\n' +
  extract(contentJs, 'function findPostText') +
  extract(contentJs, 'function getPreviousArticleText') +
  extract(contentJs, 'function getReplyInfo') +
  '\nreturn { findPostText, getPreviousArticleText, getReplyInfo };');

function fakeCell(article) {
  return {
    tagName: 'DIV',
    previousElementSibling: null,
    querySelector: (sel) => (sel === 'article' ? article : null)
  };
}

function fakeArticle({ text = '', innerText = null, prevArticle = null } = {}) {
  const cell = fakeCell(null);
  const article = {
    tagName: 'ARTICLE',
    innerText: innerText !== null ? innerText : text,
    querySelectorAll: (sel) => (sel === '[data-testid="tweetText"]' ? [{ innerText: text }] : []),
    querySelector: () => null,
    closest: (sel) => (sel === '[data-testid="cellInnerDiv"]' ? cell : null)
  };
  if (prevArticle) {
    const prevCell = fakeCell(prevArticle);
    cell.previousElementSibling = prevCell;
  }
  return article;
}

const home = factory({ pathname: '/home' });
const statusPage = factory({ pathname: '/liutx0312/status/2125846955574296651' });

// --- 普通帖子：不是回复，不找父帖 ---
assert.deepStrictEqual(
  home.getReplyInfo(fakeArticle({ text: '今天天气不错' })),
  { replyContext: 'post', parentText: '' }, '普通帖子不找父帖');

// --- 详情页里的回复：上一条就是父帖 ---
const parent = fakeArticle({ text: '原帖：明天一起去爬山吗' });
assert.deepStrictEqual(
  statusPage.getReplyInfo(fakeArticle({
    text: '好啊，几点出发',
    innerText: 'Replying to @someone\n好啊，几点出发',
    prevArticle: parent
  })),
  { replyContext: 'comment', parentText: '原帖：明天一起去爬山吗' }, '详情页回复要带上父帖');

// --- 首页自动跑：父帖不在页面上，只告诉模型这是一条回复 ---
assert.deepStrictEqual(
  home.getReplyInfo(fakeArticle({
    text: '好啊，几点出发',
    innerText: 'Replying to @someone\n好啊，几点出发',
    prevArticle: parent
  })),
  { replyContext: 'comment', parentText: '' }, '首页拿不到父帖，别乱认上一条');

// --- 引用了别人回复的帖子：标记在正文之后，别认成自己的回复 ---
assert.deepStrictEqual(
  statusPage.getReplyInfo(fakeArticle({
    text: '转发一下',
    innerText: '转发一下\nReplying to @x\n被引用的回复内容',
    prevArticle: parent
  })),
  { replyContext: 'post', parentText: '' }, '引用卡片里的 Replying to 不算');

// --- 中文界面：正在回复也认 ---
assert.deepStrictEqual(
  statusPage.getReplyInfo(fakeArticle({
    text: '收到',
    innerText: '正在回复 @someone\n收到',
    prevArticle: parent
  })),
  { replyContext: 'comment', parentText: '原帖：明天一起去爬山吗' }, '中文正在回复也要认');

// --- 接线：后台收到原帖就按原帖+评论传给模型 ---
assert.ok(bg.includes('原帖内容：'), '后台要把原帖写进提示词');
assert.ok(bg.includes('generateDraft(message.postText, message.replyContext, message.parentText, message.imageUrl)'), '消息要把父帖传进来');
assert.ok(contentJs.includes('const replyInfo = getReplyInfo(article);'), 'processPost 要算父帖信息');

console.log('PASS: parent-post context (thread only, home feed never mistakes the previous post)');
