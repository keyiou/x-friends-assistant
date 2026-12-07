/* DeepSeek 思考模式：node tests/thinking-check.js
 * 0.1.29 的根因：DeepSeek 官方 deepseek-flash 默认开思考（thinking，默认 high），
 * 插件只给 160 token，思考把预算全吃掉、正文是空的，generateDraft 就报“模型没有返回草稿”。
 * 修法：DeepSeek 的请求加 thinking disabled，max_tokens 放到 512 当保险；
 * 硅基流动不发 thinking 字段，避免未知字段被拒。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');

// --- DeepSeek 才发 thinking disabled，且是条件展开，不是写死在公共 body 里 ---
assert.ok(
  bg.includes('...(providerKey === "deepseek" ? { thinking: { type: "disabled" } } : {})'),
  'DeepSeek 的请求要带 thinking disabled'
);
// thinking 代码只出现一次（就是上面那处条件展开），别到处都发
assert.strictEqual(bg.split('thinking: { type: "disabled" }').length - 1, 1, 'thinking disabled 只应出现一次');

// --- max_tokens：智谱按思考档位（low 1024 / high 2048 / max 4096）、其他平台 512，160 的旧上限删掉 ---
assert.ok(bg.indexOf('max_tokens: providerKey === "zhipu" ? (ZHIPU_MAX_TOKENS[zhipuReasoningEffort] || 1024) : 512') !== -1, 'max_tokens 智谱按档位、其他 512');
assert.ok(bg.indexOf('max_tokens: 160') === -1, '160 的旧上限要删掉');

// --- 空草稿的兜底还在：正文为空仍要报错走 30 秒恢复，别静默发空回复 ---
assert.ok(bg.indexOf('if (!draft) throw new Error("模型没有返回草稿");') !== -1, '空草稿仍要报错');

console.log('thinking-check: ok');
