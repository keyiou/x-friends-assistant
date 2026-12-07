/* 三平台（硅基流动 / DeepSeek 官方 / 智谱）：node tests/provider-check.js
 * background.js 是 service worker 脚本，顶层就要碰 chrome.*，整文件 require 进 Node 会失败；
 * 所以只把 PROVIDERS / DEFAULT_PROVIDER / getProviderConfig 从源码里抠出来测，
 * 测的就是线上跑的那份代码，不是抄了一份的副本。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
const optionsJs = fs.readFileSync(path.join(__dirname, '..', 'options.js'), 'utf8');
const optionsHtml = fs.readFileSync(path.join(__dirname, '..', 'options.html'), 'utf8');
const dashboardHtml = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
const dashboardJs = fs.readFileSync(path.join(__dirname, '..', 'dashboard.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));

function extract(src, name) {
  const start = src.indexOf(name);
  assert.notStrictEqual(start, -1, '找不到 ' + name);
  const after = src.slice(start + name.length);
  if (/^\s*=\s*\[/.test(after)) {
    const end = src.indexOf('];', start);
    assert.notStrictEqual(end, -1, name + ' 数组不完整');
    return src.slice(start, end + 2);
  }
  if (/^\s*=\s*\{/.test(after)) {
    // 对象字面量：花括号配对，不能只取第一行
    let i = src.indexOf('{', start);
    let depth = 0;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { depth--; if (!depth) break; }
    }
    assert.ok(depth === 0, name + ' 花括号不配对');
    return src.slice(start, i + 1);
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
  extract(bg, 'const PROVIDERS'),
  extract(bg, 'const DEFAULT_PROVIDER'),
  extract(bg, 'function getProviderConfig')
].join('\n');
const loaded = new Function(prelude + '\nreturn { PROVIDERS, DEFAULT_PROVIDER, getProviderConfig };')();
const { PROVIDERS, DEFAULT_PROVIDER, getProviderConfig } = loaded;

// --- 平台配置 ---
assert.strictEqual(DEFAULT_PROVIDER, 'siliconflow', '默认仍是硅基流动，老用户不受影响');
assert.strictEqual(PROVIDERS.siliconflow.endpoint, 'https://api.siliconflow.cn/v1');
assert.deepStrictEqual(PROVIDERS.siliconflow.models, ['deepseek-ai/DeepSeek-V4.1-Flash', 'deepseek-ai/DeepSeek-V4-Flash']);
assert.strictEqual(PROVIDERS.siliconflow.defaultModel, 'deepseek-ai/DeepSeek-V4.1-Flash');
assert.strictEqual(PROVIDERS.deepseek.endpoint, 'https://api.deepseek.com');
assert.deepStrictEqual(PROVIDERS.deepseek.models, ['deepseek-flash', 'deepseek-v4-pro']);
assert.strictEqual(PROVIDERS.deepseek.defaultModel, 'deepseek-flash');
// 0.1.31：智谱——OpenAI 兼容接口，地址是 /api/paas/v4（不是 /v1），Flash 模型免费
assert.strictEqual(PROVIDERS.zhipu.endpoint, 'https://open.bigmodel.cn/api/paas/v4');
assert.deepStrictEqual(PROVIDERS.zhipu.models, ['glm-5.3-flash']);
assert.strictEqual(PROVIDERS.zhipu.defaultModel, 'glm-5.3-flash');
assert.strictEqual(PROVIDERS.zhipu.label, '智谱');
assert.strictEqual(getProviderConfig('zhipu'), PROVIDERS.zhipu);

// --- 补全地址：硅基流动 / DeepSeek 走 /v1/chat/completions，智谱走 /api/paas/v4/chat/completions ---
const endpointPrelude = extract(bg, 'function chatCompletionsEndpoint');
const endpointLoaded = new Function(endpointPrelude + '\nreturn { chatCompletionsEndpoint };')();
const { chatCompletionsEndpoint } = endpointLoaded;
assert.strictEqual(chatCompletionsEndpoint('https://api.siliconflow.cn/v1'), 'https://api.siliconflow.cn/v1/chat/completions');
assert.strictEqual(chatCompletionsEndpoint('https://api.deepseek.com'), 'https://api.deepseek.com/v1/chat/completions');
assert.strictEqual(chatCompletionsEndpoint('https://open.bigmodel.cn/api/paas/v4'), 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
assert.strictEqual(chatCompletionsEndpoint('https://open.bigmodel.cn/api/paas/v4/'), 'https://open.bigmodel.cn/api/paas/v4/chat/completions', '末尾斜杠要先去掉再补');
assert.strictEqual(getProviderConfig('deepseek'), PROVIDERS.deepseek);
assert.strictEqual(getProviderConfig('garbage'), PROVIDERS.siliconflow, '非法平台值回落硅基流动');
assert.strictEqual(getProviderConfig(undefined), PROVIDERS.siliconflow);

// --- 退役的别名不能当模型用（注释里提一句可以，但不能出现在模型表里） ---
assert.ok(!PROVIDERS.deepseek.models.includes('deepseek-chat'), 'deepseek-chat 已于 2026-07-24 退役');
assert.ok(!PROVIDERS.deepseek.models.includes('deepseek-reasoner'), 'deepseek-reasoner 已于 2026-07-24 退役');
assert.ok(bg.indexOf('"deepseek-chat"') === -1, 'deepseek-chat 不能作为模型值出现');
assert.ok(bg.indexOf('"deepseek-reasoner"') === -1, 'deepseek-reasoner 不能作为模型值出现');
assert.ok(bg.indexOf('FIXED_API_ENDPOINT') === -1, '写死的单地址要删掉');
assert.ok(bg.indexOf('MODEL_OPTIONS') === -1, '单份模型表要删掉，模型按平台各一份');

// --- 生成时按平台选地址、模型、密钥 ---
assert.ok(bg.indexOf('getProviderConfig(stored.provider)') !== -1, '生成时要按存的平台取配置');
assert.ok(bg.indexOf('apiKeys[providerKey]') !== -1, '密钥按平台分开取');
assert.ok(bg.indexOf('provider.models.includes(stored.model)') !== -1, '模型只认当前平台的选项');
assert.ok(bg.indexOf('provider.endpoint') !== -1, '请求要发到当前平台的地址');
assert.ok(bg.indexOf('请先在扩展选项中配置${provider.label}的 API Key') !== -1, '缺密钥报错要写明是哪个平台');

// --- 402 余额不足单独提示，429/401 带平台名 ---
assert.ok(bg.indexOf('返回 402：余额不足') !== -1, '402 要单独提示充值');
assert.ok(bg.indexOf('providerLabel') !== -1, '错误信息要带平台名');

// --- manifest 域名权限 + 设置页 ---
assert.ok(manifest.host_permissions.includes('https://api.deepseek.com/*'), 'manifest 要有 DeepSeek 域名权限');
assert.ok(manifest.host_permissions.includes('https://api.siliconflow.cn/*'), '硅基流动域名权限还在');
assert.ok(manifest.host_permissions.includes('https://open.bigmodel.cn/*'), 'manifest 要有智谱域名权限');
assert.ok(optionsHtml.indexOf('id="provider"') !== -1, '设置页要有平台下拉');
assert.ok(optionsHtml.indexOf('value="zhipu"') !== -1, '设置页平台下拉要有智谱');
assert.ok(optionsHtml.indexOf('id="endpoint"') === -1, '写死的地址输入框要删掉');
assert.ok(optionsJs.indexOf('const PROVIDERS') !== -1, 'options.js 要有双平台配置');
assert.ok(optionsJs.indexOf('deepseek-flash') !== -1, '设置页要有 deepseek-flash 选项');
assert.ok(optionsJs.indexOf('deepseek-v4-pro') !== -1, '设置页要有 deepseek-v4-pro 选项');
assert.ok(optionsJs.indexOf('没有免费试用额度') !== -1, '设置页要写明 DeepSeek 官方没有免费额度');
assert.ok(optionsJs.indexOf('glm-4-flash') === -1, '设置页不该再有 GLM-4-Flash 选项（0.1.33 拿掉了）');
assert.ok(optionsJs.indexOf('glm-5.3-flash') !== -1, '设置页要有 GLM-5.3-Flash 选项');
assert.ok(optionsJs.indexOf('glm-4.7-flash') === -1, '设置页不该再有 GLM-4.7-Flash 选项（0.1.33 拿掉了）');
assert.ok(optionsJs.indexOf('glm-4.5-flash') === -1, '设置页不该再有 GLM-4.5-Flash 选项（0.1.33 拿掉了）');
assert.ok(optionsJs.indexOf('GLM Coding Plan') !== -1, '设置页要写明体验卡积分不能用于标准 API 调用');
assert.ok(optionsHtml.indexOf('id="zhipuReasoningEffort"') !== -1, '设置页要有智谱思考强度下拉');
assert.ok(optionsJs.indexOf('zhipuReasoningEffort') !== -1, '设置脚本要存取智谱思考强度');

// --- 面板显示当前平台和模型 ---
assert.ok(dashboardHtml.indexOf('id="providerStatus"') !== -1, '面板要有当前平台/模型那一行');
assert.ok(dashboardJs.indexOf('providerStatus') !== -1, '面板脚本要更新那一行');
assert.ok(dashboardJs.indexOf('当前平台：') !== -1, '面板要写明当前平台');
assert.ok(dashboardJs.indexOf('DeepSeek V4.1 Flash') !== -1, '面板要有模型中文名');
assert.ok(dashboardJs.indexOf('智谱') !== -1, '面板要有智谱平台名');
assert.ok(dashboardJs.indexOf('GLM-4-Flash') === -1, '面板不该再有 GLM-4-Flash 模型名（0.1.33 拿掉了）');
assert.ok(dashboardJs.indexOf('GLM-5.3-Flash') !== -1, '面板要有 GLM-5.3-Flash 模型名');
assert.ok(dashboardJs.indexOf('glm-5.3-flash') !== -1, '面板没存模型时智谱要回落 GLM-5.3-Flash');
assert.ok(dashboardJs.indexOf('changes.provider || changes.model') !== -1, '改了平台/模型面板要跟着变');

console.log('PASS: three providers (siliconflow/deepseek/zhipu) with per-provider endpoint, models and keys');
