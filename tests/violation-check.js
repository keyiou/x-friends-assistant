/* 违规词拦截：node tests/violation-check.js
* background.js 是 service worker 脚本，顶层就要碰 chrome.*，整文件 require 进 Node 会失败；
* 所以只把 SEXUAL_WORDS / BAIT_WORDS / findWord / findSexualWord / findBaitWord /
* findViolation 从源码里抠出来测，测的就是线上跑的那份代码，不是抄了一份的副本。
* content.js 里那份 SEXUAL_WORDS 也要一起测：两边词表必须完全一致。 */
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
extract(bg, 'const SEXUAL_WORDS'),
extract(bg, 'const BAIT_WORDS'),
extract(bg, 'function findWord'),
extract(bg, 'function findSexualWord'),
extract(bg, 'function findBaitWord'),
extract(bg, 'function findViolation')
].join('\n');
const loaded = new Function(prelude + '\nreturn { SEXUAL_WORDS, BAIT_WORDS, findWord, findSexualWord, findBaitWord, findViolation};')();
const { SEXUAL_WORDS, BAIT_WORDS, findSexualWord, findBaitWord, findViolation} = loaded;

const contentPrelude = [
extract(content, 'const SEXUAL_WORDS'),
extract(content, 'function findSexualWord')
].join('\n');
const contentLoaded = new Function(contentPrelude + '\nreturn { SEXUAL_WORDS, findSexualWord};')();

// --- 两边词表必须完全一致，改词要一起改 ---
assert.deepStrictEqual(contentLoaded.SEXUAL_WORDS, SEXUAL_WORDS, 'content.js 的 SEXUAL_WORDS 必须和 background.js 一致');
assert.ok(SEXUAL_WORDS.length >= 30, '露骨词表不能太短');
assert.ok(BAIT_WORDS.length >= 10, '引流话术表不能太短');

// --- 露骨性词汇：该拦的拦 ---
const sexualCases = [
['看黄片打飞机是什么体验', '黄片'],
['怎么让她更快高潮', '高潮'],
['睡前性生活有区别吗', '性生活'],
['this porn is crazy', 'porn'],
['Blowjob tutorial here', 'blowjob'],
['PORN links in bio', 'porn'],
['约炮有风险吗', '约炮'],
['福利姬写真', '福利姬']
];
for (const [text, word] of sexualCases) {
assert.strictEqual(findSexualWord(text), word, '应命中露骨词：' + text);
assert.strictEqual(contentLoaded.findSexualWord(text), word, 'content.js 也应命中：' + text);
}

// --- 互关引流话术：只拦回复，不拦原帖 ---
const baitCases = [
['互关走一波', '互关'],
['蓝V新人求互关', '互关'],
['Follow Back please', 'follow back'],
['f4f anyone?', 'f4f'],
['looking for mutuals', 'mutuals'],
['回关必回，秒回', '回关']
];
for (const [text, word] of baitCases) {
assert.strictEqual(findBaitWord(text), word, '应命中引流话术：' + text);
assert.strictEqual(findSexualWord(text), null, '引流话术不应算露骨词：' + text);
}

// --- 干净回复：一个都不许误杀 ---
const cleanCases = [
'哈哈第三秒那个切镜笑死，转场也太丝滑了',
'这个球进得漂亮',
'刚去看了，置顶那条数据涨得挺快',
'今天天气真好，适合出门',
'哈哈神了'
];
for (const text of cleanCases) {
assert.strictEqual(findViolation(text), null, '不应误判：' + text);
assert.strictEqual(findSexualWord(text), null, '不应误判露骨词：' + text);
assert.strictEqual(findBaitWord(text), null, '不应误判引流话术：' + text);
}

// --- findViolation：露骨词优先 ---
assert.strictEqual(findViolation('互关走一波'), '互关', '引流话术也要拦');
assert.strictEqual(findViolation('怎么让她更快高潮'), '高潮', '露骨词也要拦');
assert.strictEqual(findViolation('互关贴里有人发黄片'), '黄片', '两类都有时露骨词优先');
assert.strictEqual(findViolation('哈哈神了'), null, '干净回复放行');

// --- background.js：提示词里有禁令，且优先于“必须借原文词” ---
assert.ok(bg.indexOf('绝对不要用露骨性词汇和互关引流话术')!== -1, '提示词要有违规词禁令');
assert.ok(bg.indexOf('这条优先于“必须出现原文具体词”')!== -1, '禁令要写明优先于借词要求');

// --- background.js：最后的拦截门在截断之后、return 之前 ---
const truncateIdx = bg.indexOf('if (replyTooLong(draft)) draft = truncateReplyUnits(draft);');
const gateIdx = bg.indexOf('let violation = findViolation(draft);');
const throwIdx = bg.indexOf('草稿含有违规词（${violation}），已跳过本次回复');
const returnIdx = bg.indexOf('return draft;', gateIdx);
assert.ok(gateIdx > truncateIdx, '违规检查要在 60 字截断之后');
assert.ok(throwIdx > gateIdx, '仍命中要抛错，不发这条');
assert.ok(returnIdx > throwIdx, '拦截门要在 return 之前');
assert.ok(bg.indexOf('上一条回复含有违规词')!== -1, '命中要先重写一次');
assert.ok(bg.indexOf('固定回复含有违规词')!== -1, '固定回复也要拦');

// --- content.js：原帖带露骨词直接跳过，放在蓝V关之后、通过计数之前 ---
const blueGateIdx = content.indexOf('onlyReplyBlueVerified &&!hasBlueBadge(article)');
const sexGateIdx = content.indexOf('if (findSexualWord(text))');
const passedIdx = content.indexOf('roundStats.passed += 1;', blueGateIdx);
assert.ok(sexGateIdx > blueGateIdx, '露骨内容关要在蓝V关之后');
assert.ok(passedIdx > sexGateIdx, '露骨内容关要在通过计数之前');
assert.ok(content.indexOf('sexSkipped')!== -1, 'roundStats 要有露骨跳过计数');
assert.ok(content.indexOf('露骨内容跳过')!== -1, '诊断状态要报露骨跳过数');

// --- content.js：违规拦截不走 30 秒刷新重试，不影响其他帖子 ---
const catchIdx = content.indexOf('startsWith("草稿含有违规词")');
assert.ok(catchIdx!== -1, 'processPost 的 catch 要有违规词分支');
assert.ok(content.indexOf('不走 30 秒刷新重试', catchIdx)!== -1, '违规分支要写明不刷新重试');

console.log('PASS: violation-word block (sexual + bait) with one rewrite, post-level sexual skip');
