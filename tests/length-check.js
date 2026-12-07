/* 长度随机应变 + 再去 AI 味：node tests/length-check.js
 * 与 deai-check.js 同一套路：只把 LENGTH_MODES / pickLengthMode / STYLE_ANGLES
 * 从 background.js 源码里抠出来测，测的就是线上跑的那份代码。 */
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
  extract(bg, 'const LENGTH_MODES'),
  extract(bg, 'function pickLengthMode'),
  extract(bg, 'const STYLE_ANGLES'),
  extract(bg, 'function countReplyUnits'),
  extract(bg, 'function replyTooLong'),
  extract(bg, 'function truncateReplyUnits')
].join('\n');
const loaded = new Function(prelude + '\nreturn { LENGTH_MODES, pickLengthMode, STYLE_ANGLES, countReplyUnits, replyTooLong, truncateReplyUnits };')();
const LENGTH_MODES = loaded.LENGTH_MODES;
const pickLengthMode = loaded.pickLengthMode;
const STYLE_ANGLES = loaded.STYLE_ANGLES;
const countReplyUnits = loaded.countReplyUnits;
const replyTooLong = loaded.replyTooLong;
const truncateReplyUnits = loaded.truncateReplyUnits;

// --- 三档齐全，短/中/长各有长度行 ---
assert.strictEqual(LENGTH_MODES.map(m => m.key).join(','), 'short,medium,long');
assert.ok(LENGTH_MODES[0].line.indexOf('2–20') !== -1, '短档 2-20 字');
assert.ok(LENGTH_MODES[1].line.indexOf('20–40') !== -1, '中档 20-40 字');
assert.ok(LENGTH_MODES[2].line.indexOf('40–60') !== -1, '长档 40-60 字');
assert.ok(LENGTH_MODES[2].line.indexOf('不要超过 60 字') !== -1, '长档要写明封顶 60 字');

// --- 字数折算：中文 1 字 = 1、英文 1 词 = 1，上限 60 ---
assert.strictEqual(countReplyUnits('哈哈神了'), 4, '中文按字数');
assert.strictEqual(countReplyUnits('你'.repeat(60)), 60, '中文 60 字刚好不超');
assert.strictEqual(countReplyUnits('你'.repeat(61)), 61, '中文 61 字超了');
assert.strictEqual(countReplyUnits('hello world'), 2, '英文按词数');
assert.strictEqual(countReplyUnits(Array(25).fill('word').join(' ')), 25, '英文 25 词不超');
assert.strictEqual(countReplyUnits(Array(26).fill('word').join(' ')), 26, '英文 26 词不超 60，但长档英文上限是 25 词');
assert.strictEqual(countReplyUnits('哈哈 hello world'), 4, '中英混合折算');
assert.strictEqual(replyTooLong('你'.repeat(60)), false, '60 字不触发重写');
assert.strictEqual(replyTooLong('你'.repeat(61)), true, '61 字触发重写');
assert.strictEqual(replyTooLong(Array(60).fill('word').join(' ')), false, '英文 60 词是 60 单位，刚好不超');
assert.strictEqual(replyTooLong(Array(61).fill('word').join(' ')), true, '英文 61 词触发重写');
assert.strictEqual(STYLE_ANGLES.length, 7, '写法角度 7 个');

// --- 随机应变：固定 Math.random 测基准 + 微调 ---
const origRandom = Math.random;
const withRoll = (roll, fn) => { Math.random = () => roll; try { return fn(); } finally { Math.random = origRandom; } };
const mediumPost = '今天终于把咖啡机修好了，第一杯难喝得要命，第二杯直接封神，磨豆档位很关键。';
const questionPost = '请问这个咖啡机到底应该怎么调磨豆档位啊，我试了好几次都不行，有人能教教我吗？';
// 0.1.9：短 70% / 中 20% / 长 10%
assert.strictEqual(withRoll(0.10, () => pickLengthMode(mediumPost).key), 'short', 'roll 0.10 → 短');
assert.strictEqual(withRoll(0.69, () => pickLengthMode(mediumPost).key), 'short', 'roll 0.69 还是短');
assert.strictEqual(withRoll(0.75, () => pickLengthMode(mediumPost).key), 'medium', 'roll 0.75 → 中');
assert.strictEqual(withRoll(0.95, () => pickLengthMode(mediumPost).key), 'long', 'roll 0.95 → 长');
assert.strictEqual(withRoll(0.40, () => pickLengthMode('').key), 'short', '纯图帖 roll 0.40 应偏短');
assert.strictEqual(withRoll(0.60, () => pickLengthMode(questionPost).key), 'medium', '提问帖 roll 0.60 应往长档挪一档');
assert.strictEqual(withRoll(0.80, () => pickLengthMode(questionPost).key), 'long', '提问帖 roll 0.80 → 长');

// --- 提示词里要有新规则，且长度行是动态的，不再是固定 8-35 字 ---
assert.ok(bg.indexOf('像在手机上飞快打字') !== -1, '要有手机打字感规则');
assert.ok(bg.indexOf('观点+解释+收尾') !== -1, '固定结构要禁用');
assert.ok(bg.indexOf('某种程度上') !== -1, '填充词要进提示词');
assert.ok(bg.indexOf('默认一句，必要时两句；中文通常 8–35 字') === -1, '固定 8-35 字要删掉');
assert.ok(bg.indexOf('${lengthMode.line}') !== -1, '长度行要动态注入');
assert.ok(bg.indexOf('${styleAngle}') !== -1, '写法角度要动态注入');
assert.ok(bg.indexOf('pickLengthMode(postText)') !== -1, '每条草稿只抽一次长度');
assert.ok(bg.indexOf('temperature: 0.9') !== -1, '温度提到 0.9');
assert.ok(bg.indexOf('max_tokens: providerKey === "zhipu" ? (ZHIPU_MAX_TOKENS[zhipuReasoningEffort] || 1024) : 512') !== -1, '0.1.35：智谱 token 上限跟思考档位走（low 1024 / high 2048 / max 4096），其他平台仍是 512，防思考吃掉预算后正文为空');
assert.ok(bg.indexOf('max_tokens: 160') === -1, '160 的旧上限要删掉');
assert.ok(bg.indexOf('整条回复不要超过 60 字') !== -1, '提示词里要全局封顶 60 字');
assert.ok(bg.indexOf('if (replyTooLong(draft))') !== -1, '超长要重写一次');

// --- 本地截断兜底：60 字硬上限，不再依赖 API 重写 ---
assert.strictEqual(truncateReplyUnits('你'.repeat(61)), '你'.repeat(60), '中文 61 字截到 60 字');
assert.strictEqual(truncateReplyUnits('你'.repeat(60)), '你'.repeat(60), '中文 60 字不动');
assert.strictEqual(countReplyUnits(truncateReplyUnits('你'.repeat(100))), 60, '截完按同一折算正好 60');
const english61 = Array(61).fill('word').join(' ');
assert.strictEqual(countReplyUnits(truncateReplyUnits(english61)), 60, '英文 61 词截到 60 词');
assert.ok(!truncateReplyUnits(english61).endsWith('wor'), '英文不断词');
assert.strictEqual(truncateReplyUnits('哈哈 hello world'), '哈哈 hello world', '不超的不动');
const mixed = '你'.repeat(55) + ' ' + Array(10).fill('word').join(' ');
assert.strictEqual(countReplyUnits(truncateReplyUnits(mixed)), 60, '中英混合截到 60');
assert.strictEqual(truncateReplyUnits('你'.repeat(61) + '，'), '你'.repeat(60), '末尾悬空的逗号要去掉');
assert.ok(bg.indexOf('if (replyTooLong(draft)) draft = truncateReplyUnits(draft);') !== -1, '生成最后一步要本地截断兜底');

console.log('PASS: variable length (short/medium/long) + de-AI rules');
