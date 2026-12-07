/* 只回复中文和日文 0.1.30：node tests/lang-check.js
 * 规则是“帖子带中日文字就回”：正文里有汉字/假名就放行，
 * 纯英文、越南文、印尼文等一律跳过，不打标、不回复。
 * 链接、@提及、#话题不算语言；没文字的纯图帖不拦。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const contentJs = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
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
const isChineseOrJapanesePost = new Function(
  extract(contentJs, 'function isChineseOrJapanesePost') + '\nreturn isChineseOrJapanesePost;')();

const cases = [
  ['今天天气很好，适合出去走走', true, '纯中文'],
  ['今日は天気がいいですね', true, '日文汉字+假名'],
  ['こんにちは', true, '纯平假名'],
  ['コンニチハ', true, '纯片假名'],
  ['今日のランチは美味しかった', true, '日文'],
  ['Hello world, this is a test', false, '纯英文'],
  ['Xin chào các bạn', false, '越南文'],
  ['Selamat pagi teman-teman', false, '印尼文'],
  ['今天天气很好，适合出去走走，let\'s go', true, '中文为主、夹英文'],
  ['Hello 世界 this is a test', true, '英文为主但夹了中文词——规则是带中日文字就回，这条会放进来'],
  ['', true, '没文字的纯图帖不拦'],
  ['   ', true, '只有空白不拦'],
  ['😂😂😂', false, '只有表情不是中日文'],
  ['你好', true, '短中文'],
  ['Hi', false, '短英文'],
  ['这车', true, '短中文'],
  ['互关贴，求回关 #followback #mutuals', true, '中文互关帖带英文话题不能拦'],
  ['互关 follow4follow', true, '中文互关帖带英文互关词不能拦'],
  ['蓝V互关，follow back', true, '中文互关帖带英文互关词不能拦'],
  ['Hello world #followback', false, '英文带话题还是英文'],
  ['#followback', false, '只有英文话题'],
  ['#互关贴', true, '只有中文话题'],
  ['今天天气很好 https://t.co/abc123', true, '中文带链接'],
  ['Check this out https://t.co/abc', false, '英文带链接'],
  ['@someone 你好', true, '中文带提及'],
  ['@someone hello', false, '英文带提及'],
  ['Hello #互关', false, '英文帖子挂个中文话题不算中文帖'],
];
for (const [text, expected, label] of cases) {
  assert.strictEqual(isChineseOrJapanesePost(text), expected, `${label}：${JSON.stringify(text)}`);
}

// --- 门禁接线：语言关在露骨关之后、通过计数之前 ---
assert.ok(contentJs.includes('if (!isChineseOrJapanesePost(text)) { roundStats.langSkipped += 1; return; }'), '语言门禁要在 processPost 里');
const langGate = contentJs.indexOf('if (!isChineseOrJapanesePost(text)) { roundStats.langSkipped += 1; return; }');
assert.ok(langGate > contentJs.indexOf('roundStats.sexSkipped += 1;'), '语言门禁要在露骨门禁之后');
assert.ok(contentJs.indexOf('roundStats.passed += 1;') > langGate, '通过计数要在语言门禁之后');
assert.ok(contentJs.includes('langSkipped: 0'), 'roundStats 要有 langSkipped');
assert.ok(contentJs.includes('其他语言跳过'), '面板状态要报其他语言跳过数');

// --- 默认规则：面板里要写明只回中文和日文，不用勾选 ---
assert.ok(dashboardHtml.includes('默认规则：只回复中文和日文帖子，其他语言的帖子自动跳过'), '面板要写明语言是默认规则');

console.log('PASS: only Chinese and Japanese posts (0.1.30)');
