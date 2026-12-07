const pageStatus = document.getElementById("pageStatus");
const taskStatus = document.getElementById("taskStatus");
const providerStatus = document.getElementById("providerStatus");
const actionStatus = document.getElementById("actionStatus");
const startTaskButtons = [...document.querySelectorAll("[data-start-task]")];
const stopTaskButtons = [...document.querySelectorAll("[data-stop-task]")];
const homeFollowMutualOption = document.getElementById("homeFollowMutualPosts");
const homeReplyMutualOption = document.getElementById("homeReplyMutualPosts");
const homeReplyAllOption = document.getElementById("homeReplyAllPosts");
const onlyReplyBlueVerifiedOption = document.getElementById("onlyReplyBlueVerified");
const likeOnReplyOption = document.getElementById("likeOnReply");
const replyToMyPostCommentsOption = document.getElementById("replyToMyPostComments");
const commentDailyCountText = document.getElementById("commentDailyCount");
const idleRefreshMinutes = document.getElementById("idleRefreshMinutes");
const targetTabSelect = document.getElementById("targetTab");
const refreshTabsButton = document.getElementById("refreshTabs");
const RELATIONSHIP_SETTING_DEFAULTS = {
  unfollowAccountLimit: 50,
  unfollowIntervalSeconds: 10,
  followBackAccountLimit: 50,
  followBackIntervalSeconds: 10
};
const relationshipSettingInputs = Object.fromEntries(Object.keys(RELATIONSHIP_SETTING_DEFAULTS)
  .map((key) => [key, document.getElementById(key)]));
// 0.1.5：评论间隔随机范围 + 每日上限（0 = 不限）
// 0.1.14：默认间隔 15–30 秒 → 30–60 秒，稳妥一档
const COMMENT_SETTING_DEFAULTS = {
  commentIntervalMinSeconds: 30,
  commentIntervalMaxSeconds: 60,
  commentDailyLimit: 150
};
const commentSettingInputs = Object.fromEntries(Object.keys(COMMENT_SETTING_DEFAULTS)
  .map((key) => [key, document.getElementById(key)]));
// 0.1.14：旧默认 15–30 秒一次性迁到 30–60 秒。只动恰好等于旧默认的存量值——
// 面板每次打开都会把间隔写回存储，所以不迁的话新默认对老用户永远不生效；
// 用户自己改过的数字（哪怕只改了一边）一律不动，迁完由下面写回存储持久化。
function migrateCommentIntervalDefaults(values) {
  if (Number(values.commentIntervalMinSeconds) === 15 && Number(values.commentIntervalMaxSeconds) === 30) {
    return { ...values, commentIntervalMinSeconds: 30, commentIntervalMaxSeconds: 60 };
  }
  return values;
}
const boundTabId = Number(new URLSearchParams(location.search).get("tabId"));
let activeTab;
let activeTabIsX = false;
let taskOptionsReady = false;
let statusReadVersion = 0;

async function loadTaskOptions() {
  const values = migrateCommentIntervalDefaults(await chrome.storage.local.get([
    "homeFollowMutualPosts", "homeReplyMutualPosts", "homeReplyAllPosts", "onlyReplyBlueVerified", "onlyReplyBlueMigrated023", "likeOnReply", "replyToMyPostComments", "mutualTaskEnabled", "homeAutoFollowMutual", "autoReply", "autoFollow",
    ...Object.keys(COMMENT_SETTING_DEFAULTS),
    "idleRefreshMinutes",
    ...Object.keys(RELATIONSHIP_SETTING_DEFAULTS)
  ]));
  const legacyCombined = values.mutualTaskEnabled ?? (values.autoReply === true || values.autoFollow === true);
  const homeFollowMutualPosts = values.homeFollowMutualPosts ?? (values.homeAutoFollowMutual === true || legacyCombined);
  // 0.1.1：去掉了关注验证，功能二直接按保存的勾选状态恢复
  const homeReplyMutualPosts = values.homeReplyMutualPosts === true;
  const homeReplyAllPosts = values.homeReplyAllPosts === true;
  // 0.1.27：回复时顺手点赞默认开——没存过就是开，只有用户手动关掉才关。
  const likeOnReply = values.likeOnReply !== false;
  // 0.1.36：回复我帖子下的留言默认关——没存过就是关，勾上才开。
  const replyToMyPostComments = values.replyToMyPostComments === true;
  // 0.1.12：仅回复蓝V默认开（没存过就是开）
  // 0.1.23：用户要求关掉放量，默认改成关。老用户存量 true 是一直以来的默认（没手动开过），
  // 一次性翻成 false，只跑一次（靠迁移标记）；之后用户自己勾选的不动。
  // 内容脚本那边也有一份同样的迁移，先打开 X 的话那边先翻，效果一样。
  let onlyReplyBlueVerified = values.onlyReplyBlueVerified === true;
  if (values.onlyReplyBlueVerified === true && !values.onlyReplyBlueMigrated023) {
    onlyReplyBlueVerified = false;
    await chrome.storage.local.set({ onlyReplyBlueMigrated023: true });
  }
  homeFollowMutualOption.checked = homeFollowMutualPosts;
  homeReplyMutualOption.checked = homeReplyMutualPosts;
  homeReplyAllOption.checked = homeReplyAllPosts;
  onlyReplyBlueVerifiedOption.checked = onlyReplyBlueVerified;
  likeOnReplyOption.checked = likeOnReply;
  replyToMyPostCommentsOption.checked = replyToMyPostComments;
  await chrome.storage.local.set({ homeFollowMutualPosts, homeReplyMutualPosts, homeReplyAllPosts, onlyReplyBlueVerified, likeOnReply, replyToMyPostComments });
  idleRefreshMinutes.value = String([1, 3, 5, 10].includes(Number(values.idleRefreshMinutes)) ? values.idleRefreshMinutes : 3);
  if (![1, 3, 5, 10].includes(Number(values.idleRefreshMinutes))) {
    await chrome.storage.local.set({ idleRefreshMinutes: 3 });
  }
  const relationshipSettings = {};
  for (const [key, fallback] of Object.entries(RELATIONSHIP_SETTING_DEFAULTS)) {
    const maximum = key.endsWith("IntervalSeconds") ? 3600 : 1000;
    const selected = Math.min(maximum, Math.max(1, Math.floor(Number(values[key]) || fallback)));
    relationshipSettings[key] = selected;
    relationshipSettingInputs[key].value = String(selected);
  }
  await chrome.storage.local.set(relationshipSettings);
  // 0.1.5：评论间隔/上限单独钳制（上限 0 = 不限，不能用 || 回落，否则 0 会被当成没填）
  const commentSettings = {};
  for (const [key, fallback] of Object.entries(COMMENT_SETTING_DEFAULTS)) {
    const minimum = key === "commentDailyLimit" ? 0 : 5;
    const maximum = key === "commentDailyLimit" ? 1000 : 300;
    const raw = Number(values[key]);
    const selected = Math.min(maximum, Math.max(minimum, Number.isFinite(raw) ? Math.floor(raw) : fallback));
    commentSettings[key] = selected;
    commentSettingInputs[key].value = String(selected);
  }
  if (commentSettings.commentIntervalMinSeconds > commentSettings.commentIntervalMaxSeconds) {
    commentSettings.commentIntervalMaxSeconds = commentSettings.commentIntervalMinSeconds;
    commentSettingInputs.commentIntervalMaxSeconds.value = String(commentSettings.commentIntervalMaxSeconds);
  }
  await chrome.storage.local.set(commentSettings);
  taskOptionsReady = true;
}

async function updateTaskStatus() {
  const readVersion = ++statusReadVersion;
  const { automationRunning = false, automationTask = "engagement", lastAutomationError = "", lastAutomationStatus = "",
    commentDailyCount = 0, commentDailyDate = "", commentDailyLimit = 150, provider = "siliconflow", model = "" } = await chrome.storage.local.get({
    automationRunning: false,
    automationTask: "engagement",
    lastAutomationError: "",
    lastAutomationStatus: "",
    commentDailyCount: 0,
    commentDailyDate: "",
    commentDailyLimit: 150,
    provider: "siliconflow",
    model: ""
  });
  // 0.1.5：今日已评论数（按本地日期，隔天清零）
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const todayCount = commentDailyDate === todayStr ? (Number(commentDailyCount) || 0) : 0;
  const rawLimit = Number(commentDailyLimit);
  const dailyLimit = Number.isFinite(rawLimit) ? Math.min(1000, Math.max(0, Math.floor(rawLimit))) : 150;
  commentDailyCountText.textContent = dailyLimit > 0
    ? `今日已评论 ${todayCount} / ${dailyLimit} 条`
    : `今日已评论 ${todayCount} 条（上限不限）`;
  if (readVersion !== statusReadVersion) return;
  const hasSelectedTask = homeFollowMutualOption.checked || homeReplyMutualOption.checked || replyToMyPostCommentsOption.checked;
  const taskLabels = {
    engagement: "首页互关",
    unfollowNonMutual: "取消单向关注",
    followBackFollowers: "回关关注者"
  };
  taskStatus.textContent = automationRunning ? `运行中 · ${taskLabels[automationTask] || automationTask}` : "待命 · 选择任务后开始";
  // 0.1.22：面板显示当前平台和模型——一眼能看到实际在用哪个平台、哪个模型，
  // 不用再猜扩展用的是哪套设置；模型没存过就显示该平台的默认模型。
  const providerLabels = { siliconflow: "硅基流动", deepseek: "DeepSeek 官方", zhipu: "智谱" };
  const modelLabels = {
    "deepseek-ai/DeepSeek-V4.1-Flash": "DeepSeek V4.1 Flash",
    "deepseek-ai/DeepSeek-V4-Flash": "DeepSeek V4 Flash",
    "deepseek-flash": "deepseek-flash",
    "deepseek-v4-pro": "deepseek-v4-pro",
    "glm-5.3-flash": "GLM-5.3-Flash"
  };
  const effectiveModel = model || (provider === "deepseek" ? "deepseek-flash" : provider === "zhipu" ? "glm-5.3-flash" : "deepseek-ai/DeepSeek-V4.1-Flash");
  providerStatus.textContent = `当前平台：${providerLabels[provider] || "硅基流动"} · 模型：${modelLabels[effectiveModel] || effectiveModel}`;
  const actionMessage = [lastAutomationStatus, lastAutomationError
    ? `最近错误：${lastAutomationError}` : ""].filter(Boolean).join("\n");
  actionStatus.hidden = !actionMessage;
  actionStatus.style.whiteSpace = "pre-line";
  actionStatus.textContent = actionMessage;
  for (const button of startTaskButtons) {
    const mode = button.dataset.startTask;
    // 0.1.37：只勾了功能三时，开始按钮改叫“开始回复留言”，不然在自己主页点“开始首页任务”很怪
    if (mode === "engagement") {
      const onlyMyPost = replyToMyPostCommentsOption.checked && !homeFollowMutualOption.checked && !homeReplyMutualOption.checked;
      button.dataset.defaultLabel = onlyMyPost ? "开始回复留言" : "开始首页任务";
    }
    button.disabled = !activeTabIsX || (mode === "engagement" && !hasSelectedTask) || !taskOptionsReady;
    button.textContent = automationRunning && automationTask === mode
      ? mode === "engagement"
        ? (replyToMyPostCommentsOption.checked && !homeFollowMutualOption.checked && !homeReplyMutualOption.checked ? "重新开始回复留言" : "重新开始首页任务")
        : "重新开始"
      : button.dataset.defaultLabel;
  }
  for (const button of stopTaskButtons) {
    button.disabled = !automationRunning || automationTask !== button.dataset.stopTask;
  }
  for (const state of document.querySelectorAll("[data-state-for]")) {
    const running = automationRunning && automationTask === state.dataset.stateFor;
    state.textContent = running ? "运行中" : "待命";
    state.classList.toggle("running", running);
  }
}

async function updatePageStatus() {
  const availableTabs = await chrome.tabs.query({ url: ["https://x.com/*", "https://twitter.com/*"] });
  const xTabs = boundTabId ? availableTabs.filter((tab) => tab.id === boundTabId) : [];
  const currentSelection = Number(targetTabSelect.value) || Number(new URLSearchParams(location.search).get("tabId"));
  const [focusedTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const chosenTab = xTabs.find((tab) => tab.id === currentSelection) ||
    xTabs.find((tab) => tab.id === focusedTab?.id) || xTabs[0];
  targetTabSelect.replaceChildren();
  for (const tab of xTabs) {
    const option = document.createElement("option");
    option.value = String(tab.id);
    option.textContent = `${tab.title || "X 页面"} · ${new URL(tab.url).pathname}`;
    targetTabSelect.append(option);
  }
  if (chosenTab) targetTabSelect.value = String(chosenTab.id);
  activeTab = chosenTab;
  activeTabIsX = Boolean(activeTab?.url && /^https:\/\/(www\.)?(x|twitter)\.com\//.test(activeTab.url));
  pageStatus.textContent = activeTabIsX
    ? `已连接：${activeTab.title || activeTab.url}`
    : "没有检测到打开的 X 标签页。请先打开 X。";
  await updateTaskStatus();
}

targetTabSelect.addEventListener("change", updatePageStatus);
refreshTabsButton.addEventListener("click", updatePageStatus);

async function startTask(mode) {
  if (!["engagement", "unfollowNonMutual", "followBackFollowers"].includes(mode)) return;
  if (!activeTab?.id || !activeTabIsX) return;
  if (mode === "engagement" && !homeFollowMutualOption.checked && !homeReplyMutualOption.checked && !replyToMyPostCommentsOption.checked) return;
  startTaskButtons.forEach((button) => { button.disabled = true; });
  try {
    let controller = await checkTaskController(activeTab.id);
    if (controller?.controllerVersion !== "lite-follow-1") {
      taskStatus.textContent = "正在刷新所选 X 页面，以加载新版任务脚本…";
      await chrome.tabs.reload(activeTab.id);
      await waitForTabLoad(activeTab.id);
      controller = await checkTaskController(activeTab.id);
    }
    if (controller?.controllerVersion !== "lite-follow-1") {
      throw new Error("新版任务脚本仍未响应。请确认扩展已重新加载，再刷新 X 页面重试。");
    }
    if ((mode !== "engagement") && !controller.identityAvailable) {
      throw new Error("无法识别当前登录账号。请确认 X 已登录并等待页面加载完成。");
    }
    if (mode === "engagement") {
      // 0.1.36：功能一/二要首页，功能三要自己帖子的详情页；两边都勾了，任一页都行
      // 0.1.37：功能三也可以在自己的主页启动，自动轮着回所有帖子
      const homeSelected = homeFollowMutualOption.checked || homeReplyMutualOption.checked;
      const myPostSelected = replyToMyPostCommentsOption.checked;
      const homeOk = homeSelected && controller.feedSupported;
      const myPostOk = myPostSelected && (controller.myPostDetailSupported || controller.myProfileSupported);
      if (!homeOk && !myPostOk) {
        throw new Error("功能一/二请打开 X 首页；功能三请打开自己帖子的详情页或自己的主页。");
      }
    }
    const selectedTasks = {
      automationRunId: crypto.randomUUID(),
      homeFollowMutualPosts: homeFollowMutualOption.checked,
      homeReplyMutualPosts: !homeReplyMutualOption.disabled && homeReplyMutualOption.checked,
      homeReplyAllPosts: homeReplyAllOption.checked,
      onlyReplyBlueVerified: onlyReplyBlueVerifiedOption.checked,
      likeOnReply: likeOnReplyOption.checked,
      replyToMyPostComments: replyToMyPostCommentsOption.checked,
      ...Object.fromEntries(Object.entries(commentSettingInputs).map(([key, input]) => [key, Number(input.value)])),
      ...Object.fromEntries(Object.entries(relationshipSettingInputs).map(([key, input]) => [key, Number(input.value)]))
    };
    await chrome.storage.local.set({ automationRunning: false });
    await chrome.tabs.sendMessage(activeTab.id, { type: "taskControl", running: false }).catch(() => {});
    await chrome.storage.local.set({
      ...selectedTasks,
      automationTask: mode,
      automationTargetTabId: activeTab.id,
      automationRunning: true,
      lastAutomationError: "",
      lastAutomationStatus: "任务启动中…"
    });
    const result = await chrome.tabs.sendMessage(activeTab.id, {
      type: "taskControl",
      running: true,
      taskMode: mode,
      settings: selectedTasks
    });
    if (!result?.supported) throw new Error(result?.error || "当前页面不支持此任务");
    await updateTaskStatus();
    taskStatus.textContent = result.status ||
      `任务已启动：当前页 ${result.postCount} 条帖子，其中 ${result.matchCount} 条符合所选任务`;
  } catch (error) {
    await chrome.storage.local.set({ automationRunning: false });
    await updateTaskStatus();
    taskStatus.textContent = `启动失败：${String(error?.message || "内容脚本未响应，请刷新 X 页面后重试。")}`;
    actionStatus.hidden = false;
    actionStatus.textContent = String(error?.message || "扩展与 X 页面连接失败").slice(0, 240);
  }
}

async function checkTaskController(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: "taskHandshake" });
  } catch {
    return null;
  }
}

function waitForTabLoad(tabId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("X 页面刷新超时，请确认网络连接后重试。"));
    }, 20000);
    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") return;
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      setTimeout(resolve, 500);
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        setTimeout(resolve, 500);
      }
    }).catch((error) => {
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(error);
    });
  });
}

for (const button of startTaskButtons) {
  button.dataset.defaultLabel = button.textContent;
  button.addEventListener("click", () => startTask(button.dataset.startTask));
}

for (const option of [homeFollowMutualOption, homeReplyMutualOption, homeReplyAllOption, onlyReplyBlueVerifiedOption, likeOnReplyOption, replyToMyPostCommentsOption]) {
  option.addEventListener("change", async () => {
    if (!taskOptionsReady) { option.checked = false; return; }
    await chrome.storage.local.set({
      homeFollowMutualPosts: homeFollowMutualOption.checked,
      homeReplyMutualPosts: !homeReplyMutualOption.disabled && homeReplyMutualOption.checked,
      homeReplyAllPosts: homeReplyAllOption.checked,
      onlyReplyBlueVerified: onlyReplyBlueVerifiedOption.checked,
      likeOnReply: likeOnReplyOption.checked,
      replyToMyPostComments: replyToMyPostCommentsOption.checked,
    });
    await updateTaskStatus();
  });
}

for (const button of stopTaskButtons) {
  button.addEventListener("click", async () => {
    const mode = button.dataset.stopTask;
    const { automationRunning = false, automationTask = "engagement" } = await chrome.storage.local.get({
      automationRunning: false,
      automationTask: "engagement"
    });
    if (!automationRunning || automationTask !== mode) return;
    await chrome.storage.local.set({ automationRunning: false, lastAutomationError: "", lastAutomationStatus: "任务已停止" });
    if (activeTab?.id) {
      chrome.tabs.sendMessage(activeTab.id, { type: "taskControl", running: false }).catch(() => {});
    }
    await updateTaskStatus();
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.automationRunning || changes.automationTask || changes.lastAutomationError || changes.lastAutomationStatus || changes.provider || changes.model) updateTaskStatus();
});

idleRefreshMinutes.addEventListener("change", () => {
  chrome.storage.local.set({ idleRefreshMinutes: Number(idleRefreshMinutes.value) });
});

for (const [key, input] of Object.entries(relationshipSettingInputs)) {
  input.addEventListener("change", async () => {
    const maximum = key.endsWith("IntervalSeconds") ? 3600 : 1000;
    const selected = Math.min(maximum, Math.max(1, Math.floor(Number(input.value) || RELATIONSHIP_SETTING_DEFAULTS[key])));
    input.value = String(selected);
    await chrome.storage.local.set({ [key]: selected });
  });
}

// 0.1.5：改间隔/上限立即保存，运行中的任务实时生效
for (const [key, input] of Object.entries(commentSettingInputs)) {
  input.addEventListener("change", async () => {
    const minimum = key === "commentDailyLimit" ? 0 : 5;
    const maximum = key === "commentDailyLimit" ? 1000 : 300;
    const raw = Number(input.value);
    const selected = Math.min(maximum, Math.max(minimum, Number.isFinite(raw) ? Math.floor(raw) : COMMENT_SETTING_DEFAULTS[key]));
    input.value = String(selected);
    await chrome.storage.local.set({ [key]: selected });
    await updateTaskStatus();
  });
}

document.getElementById("openOptions").addEventListener("click", () => {
  const settingsFrame = document.getElementById("settingsFrame");
  settingsFrame.hidden = !settingsFrame.hidden;
  const button = document.getElementById("openOptions");
  button.textContent = settingsFrame.hidden ? "打开回复与 API 设置" : "收起回复与 API 设置";
  button.setAttribute("aria-expanded", String(!settingsFrame.hidden));
  if (!settingsFrame.hidden && !settingsFrame.src) settingsFrame.src = chrome.runtime.getURL("options.html");
});

updatePageStatus();
loadTaskOptions().then(updateTaskStatus).catch(() => { taskStatus.textContent = "设置加载失败，请重新加载扩展"; });
