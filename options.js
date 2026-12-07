// 0.1.20：双平台——硅基流动 / DeepSeek 官方。模型选项和密钥按平台各一份，
// 切平台时当前平台的密钥和模型先存到内存里，不会丢；保存时两个平台的一起写。
// 0.1.31：再加智谱，三平台。智谱 Flash 免费，GLM Coding Plan 的 7 天体验卡
// 2000 积分不能用于标准 API 调用，插件走标准 API，用 Flash 免费额度就行。
const PROVIDERS = {
  siliconflow: {
    label: "硅基流动",
    models: [
      { value: "deepseek-ai/DeepSeek-V4.1-Flash", text: "DeepSeek V4.1 Flash（默认，表达更自然）" },
      { value: "deepseek-ai/DeepSeek-V4-Flash", text: "DeepSeek V4 Flash（更便宜，输出约便宜一半）" }
    ],
    defaultModel: "deepseek-ai/DeepSeek-V4.1-Flash",
    priceNote: "硅基流动标价：V4.1 Flash 输出 $0.60 / 百万 token，V4 Flash 输出 $0.28 / 百万 token；量大时切 V4 Flash 更省。价格或有浮动，以平台为准。",
    keyNote: "Key 保存在此浏览器的扩展本地存储中。请填写 SiliconFlow（siliconflow.cn）平台创建的 API 密钥。",
    keyLabel: "硅基流动 API Key"
  },
  deepseek: {
    label: "DeepSeek 官方",
    models: [
      { value: "deepseek-flash", text: "deepseek-flash（默认，V4.1 Flash，非高峰输出 $0.60 / 百万 token）" },
      { value: "deepseek-v4-pro", text: "deepseek-v4-pro（更强，非高峰输出 $1.98 / 百万 token，贵得多）" }
    ],
    defaultModel: "deepseek-flash",
    priceNote: "DeepSeek 官方标价（非高峰）：deepseek-flash 输出 $0.60 / 百万 token，高峰翻倍；deepseek-v4-pro 输出 $1.98 / 百万 token。注意：DeepSeek 官方没有免费试用额度，新账号要先充值才能用，余额不过期。价格或有浮动，以平台为准。",
    keyNote: "Key 保存在此浏览器的扩展本地存储中。请填写 DeepSeek 开放平台（platform.deepseek.com）创建的 API 密钥。硅基流动的密钥在这里不能用。",
    keyLabel: "DeepSeek API Key"
  },
  zhipu: {
    label: "智谱",
    models: [
      { value: "glm-5.3-flash", text: "GLM-5.3-Flash（默认，水平对标 DeepSeek V4.1 Flash；标价付费，但新用户/邀请/实名送的 token 包可直接抵扣）" }
    ],
    defaultModel: "glm-5.3-flash",
    priceNote: "智谱标价：GLM-5.3-Flash 按量付费（标价约输入 0.8 元、输出 2.8 元/百万 token，限时 5 折约 0.4/1.4 元），但新用户、邀请、实名认证会送 glm-5.3-flash 的 token 包（比如 4000 万），用这个 Key 调就直接从赠送包里扣，不用充值。免费的 GLM-4-Flash / 4.7 / 4.5 太弱，不放进选项。注意：GLM Coding Plan 的 7 天体验卡 2000 积分只能用于 Coding Plan 的工具和模型，不能用于标准 API 调用——插件走标准 API，用赠送包就行。价格或有浮动，以平台为准。",
    keyNote: "Key 保存在此浏览器的扩展本地存储中。请填写智谱 BigModel 开放平台（open.bigmodel.cn）创建的 API 密钥。硅基流动和 DeepSeek 的密钥在这里不能用。",
    keyLabel: "智谱 API Key"
  }
};
const DEFAULT_PROVIDER = "siliconflow";
// 0.1.35：智谱思考强度三档，设置页可调，默认 low。只认这三个值，其他一律回落 low。
const ZHIPU_REASONING_EFFORTS = ["low", "high", "max"];
function validZhipuReasoningEffort(value) {
  return ZHIPU_REASONING_EFFORTS.includes(value) ? value : "low";
}
let apiKeys = { siliconflow: "", deepseek: "", zhipu: "" };
let savedModels = {
  siliconflow: PROVIDERS.siliconflow.defaultModel,
  deepseek: PROVIDERS.deepseek.defaultModel,
  zhipu: PROVIDERS.zhipu.defaultModel
};

function updateReplyMode() {
  document.getElementById("fixedReplySettings").hidden = document.getElementById("replyMode").value !== "fixed";
}

function applyProvider(provider, model) {
  const cfg = PROVIDERS[provider] || PROVIDERS[DEFAULT_PROVIDER];
  const select = document.getElementById("model");
  select.replaceChildren();
  for (const m of cfg.models) {
    const opt = document.createElement("option");
    opt.value = m.value;
    opt.textContent = m.text;
    select.append(opt);
  }
  select.value = cfg.models.some((m) => m.value === model) ? model : cfg.defaultModel;
  document.getElementById("priceNote").textContent = cfg.priceNote;
  document.getElementById("keyNote").textContent = cfg.keyNote;
  document.getElementById("apiKeyLabel").textContent = cfg.keyLabel;
  document.getElementById("apiKey").value = apiKeys[provider] || "";
  document.getElementById("provider").value = provider;
  document.getElementById("provider").dataset.current = provider;
  // 思考强度只对智谱有效，其他平台隐藏
  document.getElementById("zhipuReasoningSettings").hidden = provider !== "zhipu";
}

document.getElementById("replyMode").addEventListener("change", updateReplyMode);

document.getElementById("provider").addEventListener("change", () => {
  // 先把当前平台的密钥和模型存到内存，再切
  const prev = document.getElementById("provider").dataset.current || DEFAULT_PROVIDER;
  apiKeys[prev] = document.getElementById("apiKey").value.trim();
  savedModels[prev] = document.getElementById("model").value;
  const next = document.getElementById("provider").value;
  applyProvider(next, savedModels[next]);
});

async function load() {
  const values = await chrome.storage.local.get({
    provider: DEFAULT_PROVIDER, model: "", apiKeys: null, apiKey: "",
    replyMode: "ai", fixedReplyText: "", zhipuReasoningEffort: "low"
  });
  const provider = PROVIDERS[values.provider] ? values.provider : DEFAULT_PROVIDER;
  apiKeys = values.apiKeys || { siliconflow: "", deepseek: "", zhipu: "" };
  // 老版本只有一个 apiKey，认到硅基流动名下
  if (!values.apiKeys && values.apiKey) apiKeys.siliconflow = values.apiKey;
  savedModels[provider] = values.model || PROVIDERS[provider].defaultModel;
  document.getElementById("replyMode").value = values.replyMode === "fixed" ? "fixed" : "ai";
  document.getElementById("fixedReplyText").value = values.fixedReplyText || "";
  document.getElementById("zhipuReasoningEffort").value = validZhipuReasoningEffort(values.zhipuReasoningEffort);
  applyProvider(provider, savedModels[provider]);
  updateReplyMode();
}

document.getElementById("save").addEventListener("click", async () => {
  const provider = PROVIDERS[document.getElementById("provider").value]
    ? document.getElementById("provider").value : DEFAULT_PROVIDER;
  apiKeys[provider] = document.getElementById("apiKey").value.trim();
  savedModels[provider] = document.getElementById("model").value;
  const replyMode = document.getElementById("replyMode").value;
  const fixedReplyText = document.getElementById("fixedReplyText").value.trim();
  if (replyMode === "fixed" && !fixedReplyText) {
    document.getElementById("status").textContent = "请输入固定回复内容";
    document.getElementById("fixedReplyText").focus();
    return;
  }
  const cfg = PROVIDERS[provider];
  const model = cfg.models.some((m) => m.value === savedModels[provider]) ? savedModels[provider] : cfg.defaultModel;
  const zhipuReasoningEffort = validZhipuReasoningEffort(document.getElementById("zhipuReasoningEffort").value);
  await chrome.storage.local.set({
    provider,
    model,
    apiKeys: { ...apiKeys },
    apiKey: apiKeys.siliconflow || "",
    replyMode,
    fixedReplyText,
    zhipuReasoningEffort
  });
  document.getElementById("status").textContent = "已保存";
  setTimeout(() => { document.getElementById("status").textContent = ""; }, 2000);
});

load();
