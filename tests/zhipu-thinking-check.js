/* 智谱 GLM-5.3-Flash 强制思考 + 三档可调：node tests/zhipu-thinking-check.js
 * 0.1.34 的根因：GLM-5.3-Flash 是强制思考，关不掉——传 thinking disabled 会直接报错；
 * 默认 reasoning_effort 是 max，思考能把 512 token 的预算全吃掉、正文是空的，
 * generateDraft 就报“模型没有返回草稿”，而且时好时坏（思考长短不一，断断续续）。
 * 0.1.34 修法：智谱发 reasoning_effort low，max_tokens 放到 1024 当保险。
 * 0.1.35：思考强度三档可调（设置页，默认 low），max_tokens 跟档位走
 * （low 1024 / high 2048 / max 4096）；其他平台不发 reasoning_effort，避免未知字段被拒。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
const optionsJs = fs.readFileSync(path.join(__dirname, '..', 'options.js'), 'utf8');
const optionsHtml = fs.readFileSync(path.join(__dirname, '..', 'options.html'), 'utf8');

// --- 智谱发 reasoning_effort，取值来自设置（不是写死的 low），且是条件展开 ---
// 0.1.39：报 400 时 omitZhipuReasoningEffort 会被置上，不带这个字段再试一次
assert.ok(
  bg.includes('...(providerKey === "zhipu" && !omitZhipuReasoningEffort ? { reasoning_effort: zhipuReasoningEffort } : {})'),
  '智谱的请求要带 reasoning_effort，取值来自设置'
);
// reasoning_effort 变量只在这一处条件展开里发，别到处都发
assert.strictEqual(bg.split('reasoning_effort: zhipuReasoningEffort').length - 1, 1, 'reasoning_effort 只应出现一次');
// 0.1.39：智谱报 400 时，不带 reasoning_effort 再试一次
assert.ok(bg.includes('let omitZhipuReasoningEffort = false;'), '要有不带 reasoning_effort 的重试开关');
assert.ok(bg.includes('omitZhipuReasoningEffort = true;'), '智谱 400 时要置上开关再试一次');
assert.ok(bg.includes('/智谱返回 400/.test('), '重试只针对智谱的 400');
// reasoning_effort 只支持 max/high/low，别传 minimal/none（会报错）
assert.ok(bg.indexOf('reasoning_effort: "minimal"') === -1, '别传 minimal，会报错');
assert.ok(bg.indexOf('reasoning_effort: "none"') === -1, '别传 none，会报错');

// --- 三档常量 + max_tokens 跟档位走 ---
assert.ok(bg.indexOf('ZHIPU_REASONING_EFFORTS = ["low", "high", "max"]') !== -1, '三档要是 low/high/max');
assert.ok(bg.indexOf('ZHIPU_MAX_TOKENS = { low: 1024, high: 2048, max: 4096 }') !== -1, 'max_tokens 要跟档位走');
assert.ok(bg.indexOf('max_tokens: providerKey === "zhipu" ? (ZHIPU_MAX_TOKENS[zhipuReasoningEffort] || 1024) : 512') !== -1, 'max_tokens 智谱按档位、其他 512');
// 存量值校验：只认三档，其他回落 low
assert.ok(bg.indexOf('ZHIPU_REASONING_EFFORTS.includes(stored.zhipuReasoningEffort) ? stored.zhipuReasoningEffort : "low"') !== -1, '存量档位只认三档，其他回落 low');

// --- 智谱绝不能发 thinking disabled（GLM-5.3-Flash 传了会直接报错）---
// 全文件里 thinking disabled 只能是 DeepSeek 那一处
assert.strictEqual(bg.split('thinking: { type: "disabled" }').length - 1, 1, 'thinking disabled 只能是 DeepSeek 那一处');

// --- 设置页：三档下拉 + 只在智谱时显示 + 存取 ---
assert.ok(optionsHtml.indexOf('id="zhipuReasoningEffort"') !== -1, '设置页要有思考强度下拉');
assert.ok(optionsHtml.indexOf('value="low"') !== -1, '下拉要有 low');
assert.ok(optionsHtml.indexOf('value="high"') !== -1, '下拉要有 high');
assert.ok(optionsHtml.indexOf('value="max"') !== -1, '下拉要有 max');
assert.ok(optionsJs.indexOf('zhipuReasoningEffort') !== -1, '设置脚本要存取思考强度');
assert.ok(optionsJs.indexOf('zhipuReasoningSettings') !== -1, '设置脚本要控制思考强度区块的显隐');
assert.ok(optionsJs.indexOf('provider !== "zhipu"') !== -1, '思考强度只在智谱时显示');

// --- 0.1.39：400 报错要带上服务端返回的详细原因，不然只看到一个 400 不知道为什么 ---
assert.ok(bg.includes('body?.error?.message'), '报错要读服务端返回的详细错误信息');
assert.ok(bg.includes('body?.error?.code'), '报错要带上服务端返回的错误码');

console.log('zhipu-thinking-check: ok');
