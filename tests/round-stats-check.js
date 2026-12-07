/* 每轮诊断计数 0.1.13：node tests/round-stats-check.js
 * 只计数、不改筛选：processPost 每关拦了多少条要进 roundStats，
 * 每轮开始要清零，面板状态要带上计数文本。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const contentJs = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

// --- 计数器与文案存在 ---
assert.ok(contentJs.includes('let roundStats = { scanned: 0, keywordSkipped: 0, adGoldSkipped: 0, blueSkipped: 0, sexSkipped: 0, langSkipped: 0, passed: 0 }'), '要有 roundStats');
assert.ok(contentJs.includes('function resetRoundStats()'), '要有 resetRoundStats');
assert.ok(contentJs.includes('function roundStatsText()'), '要有 roundStatsText');
assert.ok(contentJs.includes('resetRoundStats();'), '每轮开始要清零');
assert.ok(contentJs.includes('roundStatsText()'), '面板状态要带上计数文本');

// --- 每关都要计数，且在 return 之前 ---
assert.ok(contentJs.includes('roundStats.scanned += 1;'), '扫到的帖子要计数');
assert.ok(contentJs.includes('roundStats.keywordSkipped += 1;'), '关键词跳过要计数');
assert.ok(contentJs.includes('roundStats.adGoldSkipped += 1;'), '广告/金标跳过要计数');
assert.ok(contentJs.includes('roundStats.blueSkipped += 1;'), '蓝V跳过要计数');
assert.ok(contentJs.includes('roundStats.sexSkipped += 1;'), '露骨内容跳过要计数');
assert.ok(contentJs.includes('roundStats.langSkipped += 1;'), '其他语言跳过要计数');
assert.ok(contentJs.includes('roundStats.passed += 1;'), '通过筛选要计数');

// --- 计数在门禁之前，不改门禁顺序 ---
const blueGate = contentJs.indexOf('settings.onlyReplyBlueVerified && !hasBlueBadge(article)');
assert.ok(blueGate > contentJs.indexOf('roundStats.blueSkipped += 1;') - 200, '蓝V计数要紧贴蓝V门禁');
assert.ok(contentJs.indexOf('roundStats.passed += 1;') > blueGate, '通过计数要在蓝V门禁之后');
assert.ok(contentJs.includes('isPromotedPost(article) || hasGoldBadge(article)'), '广告/金标排除还在');
assert.ok(contentJs.includes('settings.onlyReplyBlueVerified && !hasBlueBadge(article)'), '蓝V门禁还在');

// --- roundStatsText 纯函数行为 ---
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
const loaded = new Function(
  'let roundStats = { scanned: 12, keywordSkipped: 2, adGoldSkipped: 1, blueSkipped: 8, sexSkipped: 3, langSkipped: 4, passed: 1 };\n' +
  extract(contentJs, 'function roundStatsText') +
  '\nreturn { roundStatsText };')();
const text = loaded.roundStatsText();
assert.ok(text.includes('扫了 12 条'), '文案要报扫描数：' + text);
assert.ok(text.includes('通过筛选 1 条'), '文案要报通过数：' + text);
assert.ok(text.includes('蓝V跳过 8 条'), '文案要报蓝V跳过数：' + text);
assert.ok(text.includes('露骨内容跳过 3 条'), '文案要报露骨跳过数：' + text);
assert.ok(text.includes('其他语言跳过 4 条'), '文案要报其他语言跳过数：' + text);

console.log('PASS: round diagnostics counters (0.1.13)');
