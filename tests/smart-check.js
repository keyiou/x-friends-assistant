/* 变聪明：node tests/smart-check.js
* background.js 是 service worker 脚本，顶层就要碰 chrome.*，整文件 require 进 Node 会失败；
* 所以只把 isGenericReply / nextRecentDrafts 从源码里抠出来测，
* 测的就是线上跑的那份代码，不是抄了一份的副本。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
const content = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

function extract(src, name) {
const start = src.indexOf(name);
assert.notStrictEqual(start, -1, '找不到 ' + name);
const after = src.slice(start + name.length);
if (/^\s*=\s*\[/.test(after)) {
const end = src.indexOf('];', start);
assert.notStrictEqual(end, -1, name + ' 数组不完整');
return src.slice(start, end + 2);
}
if (/^\s*=/.test(after)) return src.slice(start, src.indexOf('\n', start));
let i = src.indexOf('{', start);
let depth = 0;
for (; i < src.length; i++) {
if (src[i] === '{') depth++;
else if (src[i] === '}') { depth--; if (!depth) break;}
}
assert.ok(depth === 0, name + ' 花括号不配对');
return src.slice(start, i + 1);
}

const prelude = [
extract(bg, 'function isGenericReply'),
extract(bg, 'const LAUGH_OPENERS'),
extract(bg, 'function startsWithLaugh'),
extract(bg, 'function nextRecentDrafts')
].join('\n');
const loaded = new Function(prelude + '\nreturn { isGenericReply, startsWithLaugh, nextRecentDrafts};')();
const { isGenericReply, startsWithLaugh, nextRecentDrafts} = loaded;

// --- 纯感叹回复：该拦的拦 ---
const genericCases = ['哈哈神了', '笑死我了', '哈哈哈', '绝了', '牛啊', '哈哈', '笑死', ''];
for (const text of genericCases) assert.strictEqual(isGenericReply(text), true, '应判定纯感叹：' + JSON.stringify(text));
const specificCases = [
'哈哈这个切镜绝了',
'这狗的眼神绝了',
'这个球进得漂亮',
'可以，这波操作很秀',
'第三秒那个切镜笑死，转场也太丝滑了'
];
for (const text of specificCases) assert.strictEqual(isGenericReply(text), false, '不应误判：' + text);

// --- 0.1.24：哈哈/笑死开头——只禁开头，中间少量用没关系 ---
assert.strictEqual(startsWithLaugh('哈哈这狗绝了'), true, '哈哈开头要拦');
assert.strictEqual(startsWithLaugh('笑死我了，这什么神仙转场'), true, '笑死开头要拦');
assert.strictEqual(startsWithLaugh('嘿嘿可以啊'), true, '嘿嘿开头要拦');
assert.strictEqual(startsWithLaugh('这狗的眼神绝了哈哈'), false, '哈哈在中间没关系');
assert.strictEqual(startsWithLaugh('这个转场也太丝滑了'), false, '正常开头不拦');
assert.strictEqual(startsWithLaugh(''), false, '空的不拦');

// --- 写法角度：提问、温和反调、个人联想，不能全是“先反应再补充看法” ---
assert.ok(bg.indexOf('直接问对方一个和帖子有关的问题') !== -1, '写法角度要加提问');
assert.ok(bg.indexOf('温和地唱个反调') !== -1, '写法角度要加反调');
assert.ok(bg.indexOf('联想到自己身上的一件小事') !== -1, '写法角度要加个人联想');

// --- 最近草稿滚动记录 ---
assert.deepStrictEqual(nextRecentDrafts([], 'a'), ['a']);
assert.deepStrictEqual(nextRecentDrafts(['a', 'b'], 'c'), ['a', 'b', 'c']);
assert.deepStrictEqual(nextRecentDrafts(['a', 'b'], 'b'), ['a', 'b'], '重复的移到末尾，不重复存两份');
assert.strictEqual(nextRecentDrafts(['1', '2', '3', '4', '5', '6', '7', '8'], '9').length, 8, '最多存 8 条');
assert.deepStrictEqual(nextRecentDrafts(['1', '2', '3', '4', '5', '6', '7', '8'], '9')[0], '2', '超了从头丢');
assert.deepStrictEqual(nextRecentDrafts(null, 'a'), ['a'], '空记录不报错');
assert.deepStrictEqual(nextRecentDrafts(['a', '', null, 'b'], 'c'), ['a', 'b', 'c'], '脏数据要滤掉');

// --- 生成流程：防重复、纯感叹重写都要接上；作者不传给模型 ---
// 0.1.22：用户否了“带作者”——正常人回帖不带名字，带名字反而像机器。
// 生成时不再把作者传给模型；关注、去重用的作者不受影响（还在 runAutomaticActions 里）。
assert.ok(bg.indexOf('作者：@') === -1, '提示词里不带作者名');
assert.ok(bg.indexOf('message.author') === -1, '后台不收作者');
assert.ok(content.indexOf('makeDraft(text, button, getAuthor(article))') === -1, '手动生成不传作者');
assert.ok(content.indexOf('{ type: "generateDraft", postText, author }') === -1, '自动生成不传作者');
assert.ok(content.indexOf('const author = getAuthor(article);') !== -1, '关注和去重用的作者还在');
assert.ok(bg.indexOf('recentAvoidLine')!== -1, '最近草稿要塞进提示词防重复');
assert.ok(bg.indexOf('storedRecent.includes(draft)')!== -1, '一字不差的草稿要重写一次');
assert.ok(bg.indexOf('nextRecentDrafts(storedRecent, draft)')!== -1, '发出去的草稿要记下来');
assert.ok(bg.indexOf('isGenericReply(draft)')!== -1, '生成后要检查纯感叹');
assert.ok(bg.indexOf('if (startsWithLaugh(draft))') !== -1, '生成后要检查哈哈开头');
assert.ok(bg.indexOf('不要用哈哈/笑死/嘿嘿/呵呵开头') !== -1, '哈哈开头要重写一次');
assert.ok(bg.indexOf('上一条回复只有哈哈/笑死这类感叹')!== -1, '纯感叹要重写一次');
assert.ok(bg.indexOf('这狗的眼神绝了')!== -1, '短档示例要具体，不要只发哈哈/笑死');

console.log('PASS: smarter replies (recent-draft dedupe, generic-only rewrite)');
