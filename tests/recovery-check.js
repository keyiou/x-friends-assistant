/* 任务恢复不卡死、停下清旧状态：node tests/recovery-check.js
 * 源码断言——恢复定时器和任务启停涉及 chrome.storage 与页面跳转，不适合抠函数测。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const contentJs = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

// --- 0.1.28 回归：prepare 返回 false 不能直接 return ---
// 之前：recovering 还挂着 true，任务死在那儿（isTaskActive 永远 false），
// 面板一直停在“任务恢复中”，30 秒过去了也没动静。
assert.ok(contentJs.includes('if (!await prepareAutomaticReplyRecovery(stillRunning)) {'),
  'prepare 返回 false 要进分支处理，不能直接 return');
assert.ok(contentJs.includes('scheduleErrorRecovery(new Error("恢复被中断，30 秒后重试"), generation)'),
  '任务还在跑的话要重新排一次恢复，30 秒后再试');

// 恢复卡死的关键是 recovering 没放掉：这个分支里必须先把它置回 false。
const prepareBlock = contentJs.slice(
  contentJs.indexOf('if (!await prepareAutomaticReplyRecovery(stillRunning)) {'));
assert.ok(prepareBlock.includes('recovering = false;'),
  'prepare 返回 false 时要先把 recovering 放掉，否则任务永远是“恢复中”');

// --- 停下要清旧状态 ---
// 之前：任务停了（待命），存储里的 lastAutomationStatus 还是“任务恢复中……”,
// 面板一直挂着这行字，看着像卡住了。只留最近错误，状态要清掉。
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
const updateTaskState = extract(contentJs, 'function updateTaskState');
assert.ok(updateTaskState.includes('lastAutomationStatus: ""'),
  '任务停下时要清掉旧的状态文案');

// --- 原有恢复行为不能丢 ---
assert.ok(contentJs.includes('const waitMs = isRateLimited ? 300000 : 30000;'),
  '429 等 5 分钟、其他错误等 30 秒的恢复等待不能丢');
assert.ok(contentJs.includes('lastAutomationStatus: `任务恢复中：${waitText}后刷新 X 并重试；点击停止可取消`'),
  '恢复中面板还是要写明等待时间和取消办法');

console.log('PASS: error recovery cannot get stuck, stopped task clears stale status');
