/* 话术去 AI 化：node tests/deai-check.js
 * background.js 是 service worker 脚本，顶层就要碰 chrome.*，整文件 require 进 Node 会失败；
 * 所以只把 AI_CLICHE_PATTERNS / containsAiCliche 从源码里抠出来测，
 * 测的就是线上跑的那份代码，不是抄了一份的副本。
 * 模型切换（双平台）另见 tests/provider-check.js。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');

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
    else if (src[i] === '}') { depth--; if (!depth) break; }
  }
  assert.ok(depth === 0, name + ' 花括号不配对');
  return src.slice(start, i + 1);
}

const prelude = [
  extract(bg, 'const AI_CLICHE_PATTERNS'),
  extract(bg, 'function containsAiCliche')
].join('\n');
const loaded = new Function(prelude + '\nreturn { containsAiCliche };')();
const containsAiCliche = loaded.containsAiCliche;

// --- 套话检查：该拦的拦，该放的放 ---
const badCases = [
  '确实说得太好了，深有同感',
  '总的来说，这波操作很秀',
  '这不仅是技术问题，更是态度问题',
  '看似在玩梗，实则在整活',
  '不得不说，这个思路值得一提的是很新',
  '受益匪浅，总而言之学到了',
  '本质上这就是实力的证明',
  '值得注意的是，这个设计很用心',
  '关键在于执行到位',
  '某种程度上，这波操作确实可以',
  "It's worth noting that this is great",
  '首先分析一下，其次总结一下'
];
for (const bad of badCases) assert.strictEqual(containsAiCliche(bad), true, '应判定套话：' + bad);
const goodCases = [
  '哈哈第三秒那个切镜笑死，转场也太丝滑了',
  '这个互关帖的玩法有意思，楼主列的条件很具体',
  '刚去看了，置顶那条的数据涨得挺快',
  '第三秒那个切镜笑死，转场也太丝滑了，我看了三遍才反应过来'
];
for (const good of goodCases) assert.strictEqual(containsAiCliche(good), false, '不应误判：' + good);

// --- 重写兜底存在，且重写后不卡住 ---
assert.ok(bg.indexOf('if (containsAiCliche(draft))') !== -1, '生成后要检查套话');
assert.ok(bg.indexOf('重写') !== -1, '命中要重写一次');
assert.ok(bg.indexOf('if (rewritten) draft = rewritten;') !== -1, '重写失败时用原文，不卡住发送');

console.log('PASS: de-AI cliche check with one rewrite');
