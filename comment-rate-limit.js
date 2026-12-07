// 0.1.5：评论间隔随机化 + 每日上限。间隔每次在最短–最长之间随机抽整秒；上限 0 = 不限。
// 0.1.14：默认间隔 15–30 秒 → 30–60 秒。15 秒下限偏激进，X 没有公布安全秒数，
// 第三方自动化指南多建议最少 60 秒、每天 50 条左右；30–60 秒是稳妥一档。
const COMMENT_INTERVAL_MIN_SECONDS_DEFAULT = 30;
const COMMENT_INTERVAL_MAX_SECONDS_DEFAULT = 60;
const COMMENT_DAILY_LIMIT_DEFAULT = 150;
const AUTOMATIC_COMMENT_LEASE_MS = 5000;
function clampCommentIntervalSeconds(value, fallback) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(300, Math.max(5, n)) : fallback;
}
function clampCommentDailyLimit(value, fallback) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(1000, Math.max(0, n)) : fallback;
}
function randomCommentIntervalMs(state) {
  const minSeconds = clampCommentIntervalSeconds(state?.commentIntervalMinSeconds, COMMENT_INTERVAL_MIN_SECONDS_DEFAULT);
  const maxSeconds = clampCommentIntervalSeconds(state?.commentIntervalMaxSeconds, COMMENT_INTERVAL_MAX_SECONDS_DEFAULT);
  const lo = Math.min(minSeconds, maxSeconds);
  const hi = Math.max(minSeconds, maxSeconds);
  return (lo + Math.floor(Math.random() * (hi - lo + 1))) * 1000;
}
function localDayString(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function commentDailyCountFor(state) {
  return state?.commentDailyDate === localDayString() ? (Number(state.commentDailyCount) || 0) : 0;
}
let automaticCommentOperations = Promise.resolve();
function withAutomaticCommentLock(operation) {
  const next = automaticCommentOperations.then(operation);
  automaticCommentOperations = next.catch(() => {});
  return next;
}
async function automaticCommentState() {
  return chrome.storage.local.get(["automationRunning", "automationTask", "automationRunId", "automationTargetTabId", "automaticCommentRate",
    "commentIntervalMinSeconds", "commentIntervalMaxSeconds", "commentDailyLimit", "commentDailyCount", "commentDailyDate"]);
}
function automaticCommentSenderAllowed(state, sender, runId) {
  return state.automationRunning === true && state.automationTask === "engagement" &&
    state.automationTargetTabId === sender.tab?.id && (state.automationRunId || "") === (runId || "");
}
// 0.1.1：去掉了“关注作者”验证门。这里只读当前登录账号，用于发送时核对账号没变；读不到也不拦。
async function readAutomationOwner(tabId) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.querySelector('[data-testid="AppTabBar_Profile_Link"]')?.getAttribute("href")?.match(/^\/([A-Za-z0-9_]{1,15})\/?$/)?.[1]?.toLowerCase() || ""
    });
    return result || "";
  } catch { return ""; }
}

async function handleAutomaticComment(message, sender) {
  let state = await automaticCommentState();
  const rate = state.automaticCommentRate || { nextAllowedAt: 0, lease: null };
  let now = Date.now();
  if (message.type === "cancelAutomaticCommentSlot") {
    if (rate.lease?.token === message.token && rate.lease.tabId === sender.tab?.id) {
      await chrome.storage.local.set({ automaticCommentRate: { ...rate, lease: null } });
    }
    return { canceled: true };
  }
  if (!automaticCommentSenderAllowed(state, sender, message.runId)) return { stopped: true, notSent: true };
  const owner = await readAutomationOwner(sender.tab.id);
  now = Date.now();
  state = await automaticCommentState();
  if (!automaticCommentSenderAllowed(state, sender, message.runId)) return { stopped: true, notSent: true };
  if (message.type === "requestAutomaticCommentSlot") {
    // 每日上限先判：到上限直接拒，不发许可；计数按本地日期，隔天自动清零
    const limit = clampCommentDailyLimit(state.commentDailyLimit, COMMENT_DAILY_LIMIT_DEFAULT);
    const count = commentDailyCountFor(state);
    if (limit > 0 && count >= limit) return { dailyLimitReached: true, count, limit };
    if (rate.lease && rate.lease.expiresAt > now && rate.lease.runId === (message.runId || "")) {
      return { retryAfterMs: Math.min(1000, rate.lease.expiresAt - now) };
    }
    if (rate.nextAllowedAt > now) return { retryAfterMs: rate.nextAllowedAt - now };
    const lease = { token: crypto.randomUUID(), tabId: sender.tab.id, runId: message.runId || "", expiresAt: now + AUTOMATIC_COMMENT_LEASE_MS };
    await chrome.storage.local.set({ automaticCommentRate: { ...rate, lease } });
    return { token: lease.token };
  }
  if (!rate.lease || rate.lease.token !== message.token || rate.lease.tabId !== sender.tab?.id || rate.lease.expiresAt <= now) {
    return { error: "评论发送许可已过期，请重试", notSent: true };
  }
  // Persist before clicking so a worker restart cannot immediately issue another send.
  // 本次间隔只抽一次：点击前和点击后用同一个随机值，避免两次抽签把间隔拉长一倍
  const gapMs = randomCommentIntervalMs(state);
  await chrome.storage.local.set({ automaticCommentRate: { nextAllowedAt: now + AUTOMATIC_COMMENT_LEASE_MS + gapMs, lease: null, sending: { token: message.token, tabId: sender.tab.id, runId: message.runId || "", expiresAt: now + AUTOMATIC_COMMENT_LEASE_MS } } });
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: sender.tab.id }, args: [message.token, message.runId || "", message.expectedText, owner],
    func: async (token, runId, expectedText, expectedOwner) => {
      const owner = document.querySelector('[data-testid="AppTabBar_Profile_Link"]')?.getAttribute("href")?.match(/^\/([A-Za-z0-9_]{1,15})\/?$/)?.[1]?.toLowerCase();
      if (expectedOwner && (!owner || owner !== expectedOwner)) return { error: "登录账号已变化，未发送", notSent: true };
      const current = await chrome.storage.local.get(["automationRunning", "automationRunId", "automaticCommentRate"]);
      if (!current.automationRunning || (current.automationRunId || "") !== runId) return { stopped: true, notSent: true };
      const sending = current.automaticCommentRate?.sending;
      if (!sending || sending.token !== token || sending.runId !== runId || Date.now() > sending.expiresAt) return { error: "评论发送许可已失效，未发送", notSent: true };
      const scopes = [...document.querySelectorAll('[data-x-helper-comment-scope]')].filter((node) => node.getAttribute('data-x-helper-comment-scope') === token);
      const buttons = [...document.querySelectorAll('[data-x-helper-comment-send]')].filter((node) => node.getAttribute('data-x-helper-comment-send') === token);
      const editors = [...document.querySelectorAll('[data-x-helper-comment-editor]')].filter((node) => node.getAttribute('data-x-helper-comment-editor') === token);
      if (scopes.length !== 1 || buttons.length !== 1 || editors.length !== 1) return { error: "回复编辑器或按钮已变化，未发送", notSent: true };
      const button = buttons[0], editor = editors[0], scope = scopes[0];
      const normalize = (text) => String(text || "").replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").trim();
      const blocks = [...editor.querySelectorAll('[data-block="true"]')];
      const text = blocks.length ? blocks.map((block) => block.textContent || "").join("\n") : editor.innerText || editor.textContent || "";
      if (!scope.isConnected || !scope.contains(editor) || !scope.contains(button) || normalize(text) !== normalize(expectedText)) return { error: "回复内容或容器已变化，未发送", notSent: true };
      if (!button.isConnected || !editor.isConnected || !button.getClientRects().length || !editor.getClientRects().length ||
        button.disabled || button.getAttribute("aria-disabled") === "true" || !editor.isContentEditable || !(editor.textContent || "").trim()) {
        return { error: "回复按钮未启用或编辑器为空，未发送", notSent: true };
      }
      const label = String(button.innerText || button.textContent || "").replace(/\s+/g, " ").trim();
      if (!button.matches('[data-testid^="tweetButton"]') || !/^(?:回复|reply)(?:\s*\(.*\))?$/i.test(label)) return { error: "未确认回复按钮，未发送", notSent: true };
      button.click();
      return { clicked: true, clickedAt: Date.now() };
    }
  });
  if (result?.clicked) {
    const sentAt = Math.max(Date.now(), Number(result.clickedAt) || 0);
    // 按点击计数：点击后 X 未确认发送也会占一条额度，往保守算，不多发
    const today = localDayString(new Date(sentAt));
    const count = state.commentDailyDate === today ? (Number(state.commentDailyCount) || 0) : 0;
    await chrome.storage.local.set({
      automaticCommentRate: { lastSentAt: sentAt, nextAllowedAt: sentAt + gapMs, lease: null },
      commentDailyCount: count + 1,
      commentDailyDate: today
    });
  }
  return result || { error: "未收到评论发送结果" };
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!["requestAutomaticCommentSlot", "sendAutomaticComment", "cancelAutomaticCommentSlot"].includes(message?.type)) return;
  withAutomaticCommentLock(() => handleAutomaticComment(message, sender)).then(sendResponse).catch((error) => sendResponse({ error: error.message || "评论限速处理失败" }));
  return true;
});
