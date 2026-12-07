async function waitForAutomaticCommentSlot(generation) {
  while (isTaskActive(generation)) {
    const result = await chrome.runtime.sendMessage({ type: "requestAutomaticCommentSlot", runId: settings.automationRunId || "" });
    if (!isTaskActive(generation)) {
      if (result?.token) await chrome.runtime.sendMessage({ type: "cancelAutomaticCommentSlot", token: result.token }).catch(() => {});
      throw new Error("任务已停止");
    }
    if (result?.stopped) throw new Error("任务已停止");
    if (result?.error) throw new Error(result.error);
    // 到上限直接抛错，processPost 接到后停任务、不走 30 秒重试
    if (result?.dailyLimitReached) throw new Error(`今日评论已达上限（${result.count}/${result.limit} 条），已自动停止`);
    if (result?.token) return result.token;
    const waitMs = Math.max(100, Number(result?.retryAfterMs) || 1000);
    const text = `评论间隔 ${settings.commentIntervalMinSeconds}–${settings.commentIntervalMaxSeconds} 秒，等待 ${Math.ceil(waitMs / 1000)} 秒后发送`;
    await chrome.storage.local.set({ lastAutomationStatus: text });
    await new Promise((resolve) => setTimeout(resolve, Math.min(1000, waitMs)));
  }
  throw new Error("任务已停止");
}
