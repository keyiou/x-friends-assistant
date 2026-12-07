const TERMS = [
  "互关", "回关", "互fo", "互粉", "关注我", "求关注", "关注必回", "回粉", "蓝V", "蓝 v", "蓝色认证",
  "你关我回", "关我回", "你关我也关", "互关互粉", "互粉互关", "求互关", "互关团", "互fo团", "秒跟", "开团秒跟",
  "回复", "互动", "follow back", "follow for follow", "follow me i follow back", "f4f", "follow train", "mutuals",
  // 0.1.4：扩充——中文多为“互关+动作”的常见说法；英文补连写、单复数和 moots 俚语。
  // 注意 "mutual" 会连带命中 "mutuals"；"moot" 单写易撞 "moot point"，只收 "moots"。
  "互赞", "互关必回", "回关必回", "互关互赞", "互关贴", "求回关", "求回粉", "互涨",
  "互关秒回", "回关秒回", "互关走一波", "互关大队", "回关区", "互fo贴", "互粉贴", "互关交友",
  "followback", "follow-back", "follow4follow", "mutual", "moots",
  "i follow back", "follow me", "looking for mutuals", "gain mutuals"
];
// 0.1.19：露骨性词汇（与 background.js 的 SEXUAL_WORDS 保持一致，
// 两边改词要一起改）——原帖带这些词的直接跳过，不回复。
// 注意只放露骨性词汇：互关词是插件的正常目标，帖子带互关词照常处理，
// 只拦回复里跟着用这些词（那一半检查在 background.js 的 generateDraft 里）。
const SEXUAL_WORDS = [
  "黄片", "毛片", "A片", "打飞机", "手淫", "自慰", "鸡巴", "阴茎", "阳具",
  "阴道", "阴户", "做爱", "性交", "口交", "肛交", "约炮", "嫖娼", "裸照",
  "裸体", "裸聊", "色情", "高潮", "潮吹", "秒射", "早泄", "阳痿", "性生活",
  "性爱", "乳房", "福利姬",
  "porn", "blowjob", "handjob", "masturbat", "orgasm", "dick", "pussy"
];
function findSexualWord(text) {
  const t = String(text || "").toLowerCase();
  if (!t) return null;
  for (const w of SEXUAL_WORDS) {
    if (t.includes(w.toLowerCase())) return w;
  }
  return null;
}
// 0.1.30：只回复中文和日文——帖子正文里带中日文字（汉字/假名）才回，
// 纯英文、越南文、印尼文等其他语言帖子直接跳过，不打标、不回复。
// 链接、@提及、#话题不算语言（一个英文帖子挂个中文话题不算中文帖）；
// 正文只剩话题/提及/链接时用原文判断。没文字的纯图帖不拦（读图回复默认用中文）。
// 注意：这条是“带中日文字就回”，英文为主但夹了个中文词的帖子也可能放进来，
// 只是纯外语帖子（之前审计里那几条英文/越南文/印尼文回复）一定拦住。
function isChineseOrJapanesePost(text) {
  const raw = String(text || "");
  if (!raw.trim()) return true;
  const stripped = raw
    .replace(/https?:\/\/\S+/g, "")
    .replace(/@\S+/g, "")
    .replace(/#\S+/g, "");
  const body = stripped.trim() ? stripped : raw;
  const cjk = (body.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u309f\u30a0-\u30ff]/g) || []).length;
  return cjk > 0;
}
const BADGE = "x-mutual-helper-badge";
const REPLIED_AUTHORS_KEY = "repliedAuthors";
const REPLIED_POSTS_KEY = "repliedPostIds";
let settings = {
  automationTask: "engagement",
  automationRunId: "",
  homeFollowMutualPosts: false,
  homeReplyMutualPosts: false,
  // 0.1.4：全部回复模式——功能二开启时，也回复不带互关词的主页帖子；只影响评论，不影响关注
  homeReplyAllPosts: false,
  // 0.1.12：仅回复蓝V——只回复蓝标（X Premium）账号的帖子；广告、金标上面已经拦了
  // 0.1.23：用户要求关掉放量，默认改成关；面板里随时可以再勾上
  onlyReplyBlueVerified: false,
  // 0.1.27：回复时顺手点赞——功能二回复成功后，给这条帖子点个赞；默认开，面板里可关
  likeOnReply: true,
  // 0.1.36：回复我帖子下的留言——功能三，打开自己帖子的详情页，自动回复下面的留言；默认关
  replyToMyPostComments: false,
  // 0.1.5：评论间隔随机范围（秒）+ 每日上限（0 = 不限，默认 150）
  // 0.1.14：默认间隔 15–30 秒 → 30–60 秒，稳妥一档
  commentIntervalMinSeconds: 30,
  commentIntervalMaxSeconds: 60,
  commentDailyLimit: 150,
  idleRefreshMinutes: 3,
  unfollowAccountLimit: 50,
  unfollowIntervalSeconds: 10,
  followBackAccountLimit: 50,
  followBackIntervalSeconds: 10,
  relationshipFollowCooldownUntil: 0,
  automationRunning: false
};
let recoveryTimer = null;
let recovering = false;
let taskFeedUrl = null;
let pending = Promise.resolve();
let engagementRoundRunning = false;
let scanningRound = false;
const writtenReplyEditors = new WeakSet();
let actionsThisPage = 0;
// 0.1.13：每轮诊断计数——只计数、不改任何筛选逻辑，
// 让面板报得出“扫了多少、哪一关拦了多少”，不再只剩一句“没有可执行的新目标”。
let roundStats = { scanned: 0, keywordSkipped: 0, adGoldSkipped: 0, blueSkipped: 0, sexSkipped: 0, langSkipped: 0, passed: 0 };
function resetRoundStats() {
  roundStats = { scanned: 0, keywordSkipped: 0, adGoldSkipped: 0, blueSkipped: 0, sexSkipped: 0, langSkipped: 0, passed: 0 };
}
function roundStatsText() {
  return `本轮扫了 ${roundStats.scanned} 条，通过筛选 ${roundStats.passed} 条（关键词跳过 ${roundStats.keywordSkipped} 条，广告/金标跳过 ${roundStats.adGoldSkipped} 条，蓝V跳过 ${roundStats.blueSkipped} 条，露骨内容跳过 ${roundStats.sexSkipped} 条，其他语言跳过 ${roundStats.langSkipped} 条）`;
}
// 0.1.36：我帖子详情页留言的诊断计数——和首页的 roundStats 分开算，
// 面板状态里单独报“本页留言扫了多少、跳过多少”，不混进首页那串数字。
let myPostStats = { scanned: 0, selfSkipped: 0, sexSkipped: 0, langSkipped: 0, answeredSkipped: 0, passed: 0 };
function resetMyPostStats() {
  myPostStats = { scanned: 0, selfSkipped: 0, sexSkipped: 0, langSkipped: 0, answeredSkipped: 0, passed: 0 };
}
function myPostStatsText(stats) {
  const s = stats || myPostStats;
  return `本页留言扫了 ${s.scanned} 条，通过筛选 ${s.passed} 条（自己跳过 ${s.selfSkipped} 条，已回过跳过 ${s.answeredSkipped} 条，露骨内容跳过 ${s.sexSkipped} 条，其他语言跳过 ${s.langSkipped} 条）`;
}
let taskGeneration = 0;
const actedPosts = new Set();
const relationshipQueued = new Set();
const relationshipTried = new Set();
const MAX_ACTIONS_PER_PAGE = 20;
const AUTO_ADVANCE_INTERVAL_MS = 15000;
const ADVANCE_SETTLE_MS = 2500;
const FOLLOW_RATE_LIMIT_COOLDOWN_MS = 30 * 60 * 1000;
let autoAdvanceTimer = null;
let relationshipTimer = null;
let relationshipActionsCompleted = 0;

let lastRelationshipActionAt = 0;
let followResumeTimer = null;
let stalledAdvances = 0;
let previousFeedSignature = "";
let lastActivityAt = Date.now();
let lastFeedStatusAt = 0;

function visibleControls() {
  return [...document.querySelectorAll('button,[role="button"],[role="tab"],[role="menuitem"],[role="option"]')]
    .filter((element) => element.getClientRects().length > 0);
}

function controlLabel(element) {
  return `${element.getAttribute("aria-label") || ""} ${element.innerText || element.textContent || ""}`
    .replace(/\s+/g, " ").trim();
}

function visibleControlText(element) {
  return String(element.innerText || element.textContent || element.getAttribute("aria-label") || "")
    .replace(/\s+/g, " ").trim();
}

function relationshipRowFollowsYou(row) {
  const markerPattern = /^(?:follows you|关注了你)$/i;
  const markers = [...row.querySelectorAll("[aria-label],span")];
  if (markers.some((element) => markerPattern.test(visibleControlText(element)) ||
    markerPattern.test(element.getAttribute("aria-label") || ""))) return true;
  return /(?:^|\s)(?:follows you|关注了你)(?:\s|$)/i.test((row.innerText || "").replace(/\s+/g, " ").trim());
}

function isOuterPostNode(post, node) {
  let parent = node.parentElement;
  while (parent && parent !== post) {
    if (parent.matches('article,[data-testid="tweet"]')) return false;
    // Quoted cards are links containing their own author/body, unlike a timestamp link.
    if (parent.matches('[role="link"],a[href*="/status/"]') &&
      parent.querySelector('[data-testid="User-Name"],[data-testid="tweetText"]')) return false;
    parent = parent.parentElement;
  }
  return parent === post;
}

function getOuterPostTime(post) {
  return [...post.querySelectorAll('time[datetime]')].find((node) => isOuterPostNode(post, node)) || null;
}

function findPostText(article) {
  return [...article.querySelectorAll('[data-testid="tweetText"]')]
    .filter((node) => isOuterPostNode(article, node))
    .map((node) => node.innerText.trim()).filter(Boolean).join("\n");
}

// 0.1.23：读图——只读图片帖，不读视频帖。
// 图片帖在卡片里带 [data-testid="tweetPhoto"]；视频帖带 video / videoPlayer，一律不读图。
function hasVideoPost(article) {
  return Boolean(article.querySelector('video, [data-testid="videoPlayer"]'));
}

function getPostImageUrl(article) {
  const photo = article.querySelector('[data-testid="tweetPhoto"] img');
  const src = photo?.getAttribute("src") || "";
  if (src.includes("pbs.twimg.com/media")) return src.replace(/([?&])name=[^&]*/, "$1name=large");
  const mediaImg = article.querySelector('img[src*="pbs.twimg.com/media"]');
  const src2 = mediaImg?.getAttribute("src") || "";
  return src2 ? src2.replace(/([?&])name=[^&]*/, "$1name=large") : null;
}

// 0.1.23：父帖上下文——只在帖子本身是回复（卡片顶部有 Replying to / 正在回复）时才找父帖；
// 首页时间线里上一条只是上一条帖子，不是父帖，不能乱认。父帖只在帖子详情页才拿得到——
// 详情页里上一条 article 就是父帖；首页自动跑的时候父帖不在页面上，parentText 为空，
// 只告诉模型“这是一条回复”。
function getPreviousArticleText(article) {
  const cell = article.closest('[data-testid="cellInnerDiv"]');
  let prev = cell ? cell.previousElementSibling : article.previousElementSibling;
  while (prev) {
    const prevArticle = prev.tagName === "ARTICLE" ? prev : prev.querySelector("article");
    if (prevArticle) {
      const text = findPostText(prevArticle);
      if (text) return text;
    }
    prev = prev.previousElementSibling;
  }
  return "";
}

function getReplyInfo(article) {
  const text = article.innerText || "";
  const mark = text.search(/Replying to @|正在回复/);
  if (mark === -1) return { replyContext: "post", parentText: "" };
  const ownText = findPostText(article);
  const ownIdx = ownText ? text.indexOf(ownText.slice(0, 30)) : -1;
  // 标记在正文之后，是引用卡片里的，别认成自己的回复
  if (ownIdx !== -1 && mark > ownIdx) return { replyContext: "post", parentText: "" };
  // 只有帖子详情页（/xxx/status/123）里上一条才是父帖
  const onStatusPage = /\/status\/\d+/.test(location.pathname);
  return { replyContext: "comment", parentText: onStatusPage ? getPreviousArticleText(article) : "" };
}

// 0.1.36：回复我帖子下的留言——详情页判断与“已回过”检查。
// getStatusIdFromPath / extractReplyTargetHandle / isOwnPostDetailPage /
// isCommentAlreadyAnswered 是纯函数（不碰 DOM），tests/my-post-comments-check.js 直接测；
// getMyPostDetailMainArticle / isMyPostDetailPage 是 DOM 层，薄薄一层包住纯函数。
function getStatusIdFromPath(pathname) {
  // 注意排除 /i/ 开头的内部路径（和 getAuthor 的 /^\/(?!i\/)/ 保持一致）
  const m = String(pathname || "").match(/^\/(?!i\/)([^/]+)\/status\/(\d+)/);
  return m ? m[2] : null;
}
function extractReplyTargetHandle(text) {
  const m = String(text || "").match(/(?:Replying to|正在回复)\s*@([A-Za-z0-9_]{1,15})/);
  return m ? m[1].toLowerCase() : null;
}
function isOwnPostDetailPage(pathname, mainAuthor, currentUsername) {
  return Boolean(getStatusIdFromPath(pathname)) && Boolean(mainAuthor) && Boolean(currentUsername) &&
    String(mainAuthor).toLowerCase() === String(currentUsername).toLowerCase();
}
// laterEntries 是留言之后、按页面顺序排好的 [{ author, replyTarget }]；
// 只要后面有一条是我回复给这位留言作者的，就算这条留言已经回过了，不再重复回。
function isCommentAlreadyAnswered(commentAuthor, myUsername, laterEntries) {
  const target = String(commentAuthor || "").toLowerCase();
  const me = String(myUsername || "").toLowerCase();
  if (!target || !me) return false;
  return (laterEntries || []).some((entry) =>
    String(entry?.author || "").toLowerCase() === me &&
    String(entry?.replyTarget || "").toLowerCase() === target);
}
let myPostMainCache = { href: "", article: null };
function getMyPostDetailMainArticle() {
  if (myPostMainCache.href === location.href && myPostMainCache.article?.isConnected) return myPostMainCache.article;
  const statusId = getStatusIdFromPath(location.pathname);
  const me = getCurrentUsername();
  let found = null;
  if (statusId && me) {
    found = getPostContainers().find((post) =>
      (getPostId(post) || "").includes(`/status/${statusId}`) && getAuthor(post) === me) || null;
  }
  myPostMainCache = { href: location.href, article: found };
  return found;
}
function isMyPostDetailPage() {
  return Boolean(getMyPostDetailMainArticle());
}

// 0.1.37：功能三全自动——从自己主页一键启动，自动轮着回所有帖子的留言。
// isProfilePagePath / removeCurrentPostFromQueue 是纯函数，直接测；
// isMyProfilePage / advanceMyPostQueue / collectMyPostQueue / startMyPostQueue 是接线层。
function isProfilePagePath(pathname, username) {
  if (!username) return false;
  const p = String(pathname || "").replace(/\/$/, "").toLowerCase();
  return p === `/${String(username).toLowerCase()}`;
}
// 从队列里去掉当前这条帖子，返回剩下的和下一条；当前帖不在队列里时原样返回。
function removeCurrentPostFromQueue(queue, currentPath) {
  const remaining = (queue || []).filter((url) => {
    let p = String(url || "");
    try { p = new URL(p, "https://x.com").pathname; } catch {}
    return p !== currentPath;
  });
  return { remaining, next: remaining[0] || null };
}
function isMyProfilePage() {
  return isProfilePagePath(location.pathname, getCurrentUsername());
}
async function advanceMyPostQueue() {
  const { myPostQueue = [] } = await chrome.storage.local.get({ myPostQueue: [] });
  const { remaining, next } = removeCurrentPostFromQueue(myPostQueue, location.pathname);
  await chrome.storage.local.set({ myPostQueue: remaining });
  return next;
}
// 在自己主页收集最近的原帖（最多 20 条）：下滑两次多加载几批，只收自己发的原帖，
// 不收自己回别人的、也不收转帖（转帖读出来的作者不是自己）。
async function collectMyPostQueue() {
  const me = getCurrentUsername();
  if (!me) return [];
  for (let i = 0; i < 2; i++) {
    window.scrollTo({ top: document.scrollingElement?.scrollHeight || document.documentElement.scrollHeight, behavior: "instant" });
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  window.scrollTo({ top: 0, behavior: "instant" });
  const seen = new Set();
  const queue = [];
  for (const post of getPostContainers()) {
    if (queue.length >= 20) break;
    if (getAuthor(post) !== me) continue;
    if (getReplyInfo(post).replyContext !== "post") continue;
    const id = getPostId(post);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    queue.push(id);
  }
  return queue;
}
async function startMyPostQueue(generation) {
  if (!isTaskActive(generation)) return;
  await chrome.storage.local.set({ lastAutomationStatus: "正在收集自己主页的帖子…", lastAutomationError: "" });
  const queue = await collectMyPostQueue();
  if (!isTaskActive(generation)) return;
  if (!queue.length) {
    await chrome.storage.local.set({ lastAutomationStatus: "主页上没找到自己的原帖，先确认打开的是自己的主页", lastAutomationError: "" });
    return;
  }
  await chrome.storage.local.set({ myPostQueue: queue, myPostQueueActive: true, lastAutomationStatus: `找到 ${queue.length} 条自己的帖子，正在打开第一条…` });
  // 0.1.38：拼成完整链接再跳，相对路径直接赋给 location.href 在个别页面会解析失败
  location.href = new URL(queue[0], location.origin).href;
}

// 0.1.5：评论间隔/每日上限的取值钳制（与 background、dashboard 共用同一范围）
function clampCommentIntervalSeconds(value, fallback) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(300, Math.max(5, n)) : fallback;
}
function clampCommentDailyLimit(value, fallback) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(1000, Math.max(0, n)) : fallback;
}

// 0.1.6：广告与金标排除——广告帖和机构金标账号的帖子不打标、不回复。
// 广告帖卡片里带一个 "Ad" / "推广" 小标签；金标是黄色对勾（蓝标是蓝色、灰标是灰色）。
const AD_LABELS = ["ad", "推广", "promoted", "广告", "sponsored"];
function isPromotedPost(article) {
  // 叶子节点全文正好是广告标签才算；正文恰好只有这两个字时也会命中，极少见
  const nodes = article.querySelectorAll("span, div");
  for (const node of nodes) {
    if (node.children.length !== 0) continue;
    if (AD_LABELS.includes(node.textContent.trim().toLowerCase())) return true;
  }
  return false;
}
// 0.1.26：金标漏网——NFL Films 的金标帖子没被拦住。浏览器实测：中文界面下徽章的
// 无障碍名称是“认证账号”，和蓝标一模一样，旧的 svg[aria-label*="Verified"]/“已验证”
// 选择器根本找不到它；而且金色写在 fill 上，只查 color 也认不出来。
// 所以找徽章不只看 aria-label 文案，也看作者名片区里 role="img" 的 svg；
// 认颜色时 fill 属性、计算 fill、计算 color 都查，svg 和 path 都查。
function findBadgeSvgs(article) {
  const found = new Set();
  const nameBlock = article.querySelector('[data-testid="User-Name"]');
  if (nameBlock) {
    for (const svg of nameBlock.querySelectorAll('svg[role="img"]')) found.add(svg);
  }
  for (const svg of article.querySelectorAll('svg[aria-label*="Verified"], svg[aria-label*="已验证"], svg[aria-label*="认证"], svg[aria-label*="账号"], svg[aria-label*="帐户"]')) found.add(svg);
  return [...found];
}

function badgeColorValues(badge) {
  const values = [];
  values.push(badge.getAttribute("fill") || "");
  const path = badge.querySelector("path");
  if (path) values.push(path.getAttribute("fill") || "");
  try {
    const svgStyle = getComputedStyle(badge);
    values.push(svgStyle.fill || "", svgStyle.color || "");
    if (path) {
      const pathStyle = getComputedStyle(path);
      values.push(pathStyle.fill || "", pathStyle.color || "");
    }
  } catch { /* 拿不到计算样式就跳过，不拦 */ }
  return values;
}

// 金标约 rgb(255,212,0)；蓝标 rgb(29,155,240)，灰标 rgb(130,154,171)
function isGoldBadgeColor(color) {
  const rgb = String(color || "").match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (rgb) {
    const r = Number(rgb[1]), g = Number(rgb[2]), b = Number(rgb[3]);
    return r >= 240 && g >= 190 && g <= 230 && b <= 60;
  }
  const hex = String(color || "").trim().toLowerCase();
  return hex === "#ffd400" || hex === "#ffcf00" || hex === "#f7d100";
}
function hasGoldBadge(article) {
  for (const badge of findBadgeSvgs(article)) {
    const label = badge.getAttribute("aria-label") || "";
    // X 的无障碍文案按类型区分：机构是 Organization，蓝标是 account
    if (/organization|organisation|组织|机构/i.test(label)) return true;
    if (badgeColorValues(badge).some((v) => isGoldBadgeColor(v))) return true;
  }
  return false;
}

// 0.1.12：蓝标检测——只看作者名片区（[data-testid="User-Name"]）里的对勾，不看整张卡片，
// 否则一条普通帖子引用了蓝V的帖子也会被当成蓝V。蓝标约 rgb(29,155,240)，文案是 Verified account。
function isBlueBadgeColor(color) {
  const rgb = String(color || "").match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (rgb) {
    const r = Number(rgb[1]), g = Number(rgb[2]), b = Number(rgb[3]);
    return r >= 15 && r <= 45 && g >= 140 && g <= 170 && b >= 225;
  }
  return String(color || "").trim().toLowerCase() === "#1d9bf0";
}
function hasBlueBadge(article) {
  const nameBlock = article.querySelector('[data-testid="User-Name"]');
  if (!nameBlock) return false;
  for (const badge of findBadgeSvgs(article)) {
    // 只看作者名片区里的徽章——findBadgeSvgs 也会找到引用卡片里的，
    // 蓝V判断必须只看作者本人，否则引用了蓝V的普通帖子会被误判。
    if (!nameBlock.contains(badge)) continue;
    const label = badge.getAttribute("aria-label") || "";
    // 金标（组织）、灰标（政府）不是蓝标，先排除
    if (/organization|organisation|组织|机构|government|政府/i.test(label)) continue;
    const values = badgeColorValues(badge);
    // 金标先排除：中文界面下蓝标和金标的无障碍名称都是“认证账号”，
    // 文案分不出来，只能靠颜色；金色直接跳过，不能当成蓝标。
    if (values.some((v) => isGoldBadgeColor(v))) continue;
    if (values.some((v) => isBlueBadgeColor(v))) return true;
    // 注意：不能再拿“认证账号”这类通用文案当蓝标佐证——金标也是这个文案，
    // 颜色读不出来时宁可不认蓝标，也不能把金标认成蓝标。
  }
  return false;
}

function matchedTerms(text) {
  const normalized = text.toLocaleLowerCase();
  return TERMS.filter((term) => normalized.includes(term.toLocaleLowerCase()));
}

function getPostContainers() {
  const posts = new Set(document.querySelectorAll('article, [data-testid="tweet"]'));
  for (const statusLink of document.querySelectorAll('a[href*="/status/"]')) {
    if (statusLink.closest('article, [data-testid="tweet"]')) continue;
    let candidate = statusLink.parentElement;
    while (candidate && candidate !== document.body) {
      const statusLinks = [...new Set([...candidate.querySelectorAll('a[href*="/status/"]')]
        .map((link) => link.getAttribute("href")))];
      const hasReplyControl = candidate.querySelector('[data-testid="reply"]') ||
        [...candidate.querySelectorAll('button,[role="button"]')].some((button) =>
          /回复|reply/i.test(`${button.getAttribute("aria-label") || ""} ${button.innerText || ""}`));
      if (statusLinks.length === 1 && hasReplyControl && findPostText(candidate)) {
        posts.add(candidate);
        break;
      }
      candidate = candidate.parentElement;
    }
  }
  return [...posts].filter((post) => Boolean(findPostText(post)) && Boolean(getPostId(post)));
}

function getPostId(post) {
  const statusLink = getOuterPostTime(post)?.closest('a[href*="/status/"]') ||
    [...post.querySelectorAll('a[href*="/status/"]')].find((link) =>
      isOuterPostNode(post, link) && !link.querySelector('[data-testid="tweetText"],[data-testid="User-Name"]') &&
      /\/status\/\d+/.test(link.getAttribute("href") || ""));
  return statusLink?.getAttribute("href") || null;
}

async function makeDraft(postText, button, replyContext = "post", parentText = "", imageUrl = null) {
  button.disabled = true;
  button.textContent = "生成中…";
  try {
    if (!globalThis.chrome?.runtime?.sendMessage) {
      throw new Error("扩展脚本已过期，请刷新 X 页面后重试。");
    }
    const result = await chrome.runtime.sendMessage({
      type: "generateDraft",
      postText,
      replyContext,
      parentText,
      imageUrl
    });
    if (result?.error) throw new Error(result.error);
    if (!result?.draft) throw new Error("扩展后台没有返回草稿，请重新加载扩展后重试");
    showDraft(result.draft);
  } catch (error) {
    alert(`生成失败：${error.message || "扩展后台连接失败"}`);
  } finally {
    button.disabled = false;
    button.textContent = "生成回复草稿";
  }
}

function showDraft(draft) {
  const dialog = document.createElement("dialog");
  dialog.className = "x-mutual-helper-dialog";
  const title = document.createElement("h2");
  title.textContent = "回复草稿";
  title.id = `x-helper-draft-${crypto.randomUUID()}`;
  dialog.setAttribute("aria-labelledby", title.id);
  const textarea = document.createElement("textarea");
  textarea.value = draft;
  textarea.rows = 4;
  const close = document.createElement("button");
  close.textContent = "关闭";
  close.type = "button";
  close.className = "x-draft-close";
  close.addEventListener("click", () => dialog.close());
  textarea.setAttribute("aria-label", "审核并编辑回复草稿");
  const hint = document.createElement("p");
  hint.textContent = "先检查或编辑内容，再复制到 X 回复框手动发送。";
  hint.className = "x-draft-hint";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = "复制回复";
  copy.className = "x-draft-copy";
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.className = "x-draft-status";
  copy.addEventListener("click", async () => {
    if (!textarea.value.trim()) { status.textContent = "请先填写回复内容"; return; }
    try {
      await navigator.clipboard.writeText(textarea.value);
      status.textContent = "已复制，请到 X 回复框粘贴并手动发送";
    } catch {
      textarea.focus();
      textarea.select();
      status.textContent = "无法自动复制，已选中文本，请按 Ctrl+C 或 ⌘C 复制";
    }
  });
  const actions = document.createElement("div");
  actions.className = "x-draft-actions";
  actions.append(copy, close);
  dialog.append(title, hint, textarea, actions, status);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

function processPost(article) {
  if (!article.isConnected || settings.automationTask !== "engagement") return;
  // 0.1.36：功能三——自己帖子的详情页，留言走单独的分支，不走首页那套
  // （关键词、广告/金标、蓝V 只对首页陌生帖子有意义；自己帖子下的留言不拦这些）。
  if (settings.replyToMyPostComments && isMyPostDetailPage()) {
    processMyPostComment(article);
    return;
  }
  const text = findPostText(article);
  // 0.1.23：读图——视频帖不读；纯图帖（没文字但有图）也放进来，之前直接跳过
  const imageUrl = hasVideoPost(article) ? null : getPostImageUrl(article);
  if (!text && !imageUrl) return;
  const replyInfo = getReplyInfo(article);
  roundStats.scanned += 1;
  const hits = matchedTerms(text);
  const postId = getPostId(article);
  const isHomepage = location.pathname === "/home";
  const replyAll = !!settings.homeReplyAllPosts;
  if (!hits.length && !replyAll) { roundStats.keywordSkipped += 1; return; }
  // 0.1.6：广告帖、金标账号帖子直接跳过，不打标、不回复
  // 注意是按整张卡片查：如果一条正常帖子引用了金标账号的帖子，也会被跳过，往保守算
  if (isPromotedPost(article) || hasGoldBadge(article)) { roundStats.adGoldSkipped += 1; return; }
  // 0.1.12：仅回复蓝V——作者名片区没有蓝标就跳过，不打标、不回复；广告、金标上面已经拦了
  if (settings.onlyReplyBlueVerified && !hasBlueBadge(article)) { roundStats.blueSkipped += 1; return; }
  // 0.1.19：露骨性内容帖子直接跳过，不打标、不回复——
  // 回复里不带违规词还不够，回这种帖子本身就会被算进成人内容互动。
  // 注意只拦露骨性词汇：互关词是插件的正常目标，帖子带互关词照常处理，
  // 只拦回复里跟着用这些词。
  if (findSexualWord(text)) { roundStats.sexSkipped += 1; return; }
  // 0.1.30：只回复中文和日文——正文不是中日文主导的帖子直接跳过，不打标、不回复；
  // 纯图帖（没文字）不拦，读图回复默认用中文。
  if (!isChineseOrJapanesePost(text)) { roundStats.langSkipped += 1; return; }
  roundStats.passed += 1;

  if (!article.querySelector(`.${BADGE}`)) {
    const container = document.createElement("div");
    container.className = BADGE;
    const label = document.createElement("span");
    const labels = [];
    if (hits.length) labels.push(`疑似互关贴：${hits.slice(0, 3).join("、")}`);
    else if (replyAll) labels.push(`主页帖子（全部回复模式）`);
    label.textContent = labels.join("；");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "生成回复草稿";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      makeDraft(text, button, replyInfo.replyContext, replyInfo.parentText, imageUrl);
    });
    container.append(label, button);
    const target = article.querySelector('[data-testid="tweetText"]')?.parentElement;
    (target || article).append(container);
  }

  const mutualIntent = hits.length > 0;
  const shouldFollow = mutualIntent && isHomepage && settings.homeFollowMutualPosts;
  const shouldReply = isHomepage && settings.homeReplyMutualPosts && (mutualIntent || replyAll);
  if (isTaskFeedPage() && settings.automationRunning && (shouldFollow || shouldReply) && postId && !actedPosts.has(postId)) {
    actedPosts.add(postId);
    const generation = taskGeneration;
    pending = pending.then(async () => {
      if (!isTaskActive(generation) || !article.isConnected || actionsThisPage >= MAX_ACTIONS_PER_PAGE) {
        actedPosts.delete(postId);
        return;
      }
      await runAutomaticActions(article, text, generation, shouldFollow, shouldReply, postId, true, replyInfo.replyContext, replyInfo.parentText, imageUrl);
    }).catch((error) => {
      console.error("X Mutual Helper automatic action failed", error);
      if (String(error?.message || "").startsWith("草稿含有违规词")) {
        // 违规词拦截：这条帖子跳过，不走 30 秒刷新重试，不影响其他帖子；
        // 帖子已在 actedPosts 里，本页内不会再试。
        chrome.storage.local.set({
          lastAutomationStatus: String(error.message).slice(0, 240),
          lastAutomationError: ""
        }).catch(() => {});
        return;
      }
      if (String(error?.message || "").startsWith("今日评论已达上限")) {
        // 到上限就停下，不走 30 秒重试，否则会无限刷新页面
        chrome.storage.local.set({
          automationRunning: false,
          lastAutomationStatus: String(error.message).slice(0, 240),
          lastAutomationError: ""
        }).catch(() => {});
        return;
      }
      scheduleErrorRecovery(error, generation);
    });
  }
}

// 0.1.36：功能三——回复自己帖子详情页下的一条留言。
// 不拦关键词（留言的人是主动来找他的）、不拦蓝V（留言的人大多不是蓝V）、
// 不拦广告/金标（自己帖子下的留言不是广告）；只拦露骨内容和其他语言，
// 和首页同一套；已经手动回过的留言也不再重复回。走同一条自动回复链，
// 所以间隔、每日上限、60 字封顶、违规词拦截、顺手点赞都和功能二共用。
// 注意：本分支只在任务运行时工作，不运行时不在详情页打标（v1 先做自动回复）。
function processMyPostComment(article) {
  if (!settings.automationRunning) return;
  const main = getMyPostDetailMainArticle();
  if (!main) return;
  if (article === main) return;
  const author = getAuthor(article);
  const me = getCurrentUsername();
  if (!author || !me) return;
  if (author === me) { myPostStats.selfSkipped += 1; return; }
  const text = findPostText(article);
  const imageUrl = hasVideoPost(article) ? null : getPostImageUrl(article);
  if (!text && !imageUrl) return;
  myPostStats.scanned += 1;
  if (findSexualWord(text)) { myPostStats.sexSkipped += 1; return; }
  if (!isChineseOrJapanesePost(text)) { myPostStats.langSkipped += 1; return; }
  const containers = getPostContainers();
  const idx = containers.indexOf(article);
  const laterEntries = (idx === -1 ? [] : containers.slice(idx + 1)).map((post) => ({
    author: getAuthor(post),
    replyTarget: extractReplyTargetHandle(post.innerText || "")
  }));
  if (isCommentAlreadyAnswered(author, me, laterEntries)) { myPostStats.answeredSkipped += 1; return; }
  myPostStats.passed += 1;
  const postId = getPostId(article);
  const parentText = findPostText(main);
  if (settings.automationRunning && postId && !actedPosts.has(postId)) {
    actedPosts.add(postId);
    const generation = taskGeneration;
    pending = pending.then(async () => {
      if (!isTaskActive(generation) || !article.isConnected || actionsThisPage >= MAX_ACTIONS_PER_PAGE) {
        actedPosts.delete(postId);
        return;
      }
      await runAutomaticActions(article, text, generation, false, true, postId, true, "comment", parentText, imageUrl);
    }).catch((error) => {
      console.error("X Mutual Helper automatic action failed", error);
      if (String(error?.message || "").startsWith("草稿含有违规词")) {
        chrome.storage.local.set({
          lastAutomationStatus: String(error.message).slice(0, 240),
          lastAutomationError: ""
        }).catch(() => {});
        return;
      }
      if (String(error?.message || "").startsWith("今日评论已达上限")) {
        chrome.storage.local.set({
          automationRunning: false,
          lastAutomationStatus: String(error.message).slice(0, 240),
          lastAutomationError: ""
        }).catch(() => {});
        return;
      }
      scheduleErrorRecovery(error, generation);
    });
  }
}

// 0.1.27：回复时顺手点赞——回复成功后给这条帖子点个赞。
// 点赞按钮是 [data-testid="like"]；已经点过赞的（aria-pressed=true，
// 或 aria-label 是 Liked/已喜欢/已赞）不再点，避免把赞取消掉；
// 找不到按钮也不拦后面的流程。返回 true 表示这次点了赞。
function likePost(article) {
  const likeButton = article.querySelector('[data-testid="like"]');
  if (!likeButton) return false;
  if (likeButton.getAttribute("aria-pressed") === "true") return false;
  const label = likeButton.getAttribute("aria-label") || "";
  if (/liked|已喜欢|已赞/i.test(label)) return false;
  likeButton.click();
  return true;
}

async function runAutomaticActions(article, postText, generation, shouldFollow, shouldReply, postId, dedupeByPost, replyContext = "post", parentText = "", imageUrl = null) {
  if (!isTaskActive(generation)) return;
  const author = getAuthor(article);
  if (!author) throw new Error("无法识别互关帖作者账号");
  if (author === getCurrentUsername()) return;

  const {
    [REPLIED_AUTHORS_KEY]: repliedAuthors = [],
    [REPLIED_POSTS_KEY]: repliedPostIds = [],
    followedAuthors = [],
    followCooldownUntil = 0
  } = await chrome.storage.local.get({
    [REPLIED_AUTHORS_KEY]: [],
    [REPLIED_POSTS_KEY]: [],
    followedAuthors: [],
    followCooldownUntil: 0
  });
  const alreadyReplied = shouldReply && (dedupeByPost
    ? repliedPostIds.includes(postId)
    : repliedAuthors.includes(author));

  if (shouldFollow && !followedAuthors.includes(author)) {
    if (Date.now() < followCooldownUntil) {
      scheduleFollowCooldownResume(followCooldownUntil, generation);
      return;
    }
    const follow = await chrome.runtime.sendMessage({ type: "followUser", username: author });
    if (!isTaskActive(generation)) return;
    if (follow?.rateLimited) {
      stopAutoAdvance();
      const until = Date.now() + FOLLOW_RATE_LIMIT_COOLDOWN_MS;
      await chrome.storage.local.set({
        followCooldownUntil: until,
        lastAutomationError: `X 关注限速，暂停至 ${new Date(until).toLocaleTimeString()} 后刷新主页继续。`
      });
      scheduleFollowCooldownResume(until, generation);
      return;
    }
    if (follow?.error) throw new Error(`关注未完成，已跳过评论：${follow.error}`);
    await chrome.storage.local.set({
      followedAuthors: [...new Set([...followedAuthors, author])],
      lastAutomationStatus: `已关注 @${author}`
    });
  }

  if (!shouldReply || alreadyReplied) {
    actionsThisPage += 1;
    lastActivityAt = Date.now();
    if (alreadyReplied) {
      await chrome.storage.local.set({ lastAutomationStatus: `@${author} 已评论过，跳过重复评论；关注步骤已单独执行。` });
    }
    return;
  }

  const result = await chrome.runtime.sendMessage({ type: "generateDraft", postText, replyContext, parentText, imageUrl });
  if (!isTaskActive(generation)) return;
  if (result?.error || !result?.draft) throw new Error(result?.error || "模型没有返回回复");
  if (await sendReplyToPost(article, result.draft, generation) === false) return;
  // 0.1.27：回复已确认发出，再顺手点个赞；只在自动流程里做，手动生成草稿不点。
  const liked = settings.likeOnReply ? likePost(article) : false;
  const postReplyHistory = dedupeByPost
    ? { [REPLIED_POSTS_KEY]: [...new Set([...repliedPostIds, postId])].slice(-5000) }
    : {};
  await chrome.storage.local.set({
    [REPLIED_AUTHORS_KEY]: [...new Set([...repliedAuthors, author])],
    ...postReplyHistory
  });
  lastActivityAt = Date.now();
  actionsThisPage += 1;
  await chrome.storage.local.set({ lastAutomationStatus: liked ? `已评论 @${author}，已点赞` : `已评论 @${author}` });
}

async function sendReplyToPost(article, draft, generation, options = {}) {
  if (!isTaskActive(generation)) throw new Error("任务已停止");
  const targetId = getPostId(article)?.match(/\/status\/(\d+)/)?.[1];
  const targetArticle = article.isConnected ? article : getPostContainers().find((post) =>
    getPostId(post)?.match(/\/status\/(\d+)/)?.[1] === targetId);
  if (!targetArticle || !targetId) throw new Error("目标帖子已离开页面，已跳过");
  const attemptKey = `replyAttempt:${getCurrentUsername()}:${targetId}`;
  const attempts = await chrome.storage.local.get(["uncertainReplyPostIds", attemptKey]);
  if ((attempts.uncertainReplyPostIds || []).includes(targetId) || attempts[attemptKey]) {
    await chrome.storage.local.set({ lastAutomationStatus: "此帖已有发送尝试记录，跳过重发以避免重复评论" });
    return false;
  }
  const targetAuthor = getAuthor(targetArticle);
  const targetText = findPostText(targetArticle);
  const replyButton = targetArticle.querySelector('[data-testid="reply"]');
  if (!options.inline && !replyButton) throw new Error("找不到此帖的回复按钮");
  if (options.inline && location.pathname.match(/\/status\/(\d+)/)?.[1] !== targetId) {
    throw new Error("行内回复必须位于目标帖子的详情页");
  }
  const editorSelector = '[contenteditable="true"][role="textbox"], [contenteditable="plaintext-only"][role="textbox"], [contenteditable="true"][data-testid^="tweetTextarea_"], [data-testid^="tweetTextarea_"] [contenteditable="true"], .DraftEditor-root [contenteditable="true"]';
  const visibleEditorsBeforeClick = new Set([...document.querySelectorAll(editorSelector)]
    .filter((editor) => editor.getClientRects().length > 0));
  let composerStage = "未发现回复弹窗或行内输入框";
  await chrome.storage.local.set({ lastAutomationStatus: `已读取回复内容（${draft.length} 字符），正在定位回复框` });
  targetArticle.scrollIntoView({ block: "center", behavior: "instant" });
  if (!options.inline) replyButton.click();
  const confirmedAudienceButtons = new Set();
  const composer = await waitForElement(() => {
    if (!isTaskActive(generation)) return { stopped: true };
    if (options.inline) {
      const scope = document.querySelector('[data-testid="primaryColumn"]');
      const liveTarget = getPostContainers().find((post) =>
        getPostId(post)?.match(/\/status\/(\d+)/)?.[1] === targetId && getAuthor(post) === targetAuthor);
      if (!scope || !liveTarget || !scope.contains(liveTarget) || location.pathname.match(/\/status\/(\d+)/)?.[1] !== targetId) return null;
      if ([...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].some((node) => node.getClientRects().length)) {
        composerStage = "仍有弹窗遮挡详情页，请关闭弹窗";
        return null;
      }
      const nextPost = [...scope.querySelectorAll('article')].filter((node) => !node.parentElement?.closest('article')).find((node) => node !== liveTarget &&
        !liveTarget.contains(node) && (liveTarget.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING));
      const candidates = [...scope.querySelectorAll(editorSelector)].filter((candidate) =>
        candidate.isContentEditable && candidate.getClientRects().length &&
        getComputedStyle(candidate).visibility !== "hidden" && !candidate.querySelector(editorSelector) &&
        !candidate.closest('[role="dialog"],[role="alertdialog"]') &&
        (liveTarget.contains(candidate) || (liveTarget.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING)) &&
        (!nextPost || (candidate.compareDocumentPosition(nextPost) & Node.DOCUMENT_POSITION_FOLLOWING)));
      composerStage = `目标详情页行内编辑器 ${candidates.length} 个；等待唯一空回复框及回复按钮`;
      if (candidates.length !== 1 || getEditorText(candidates[0])) return null;
      const editor = candidates[0];
      if (!findReplySubmitButton(scope, false, editor)) return null;
      editor.scrollIntoView({ block: "center", behavior: "instant" });
      return { editor, scope };
    }
    const done = findReplyAudienceDoneButton(editorSelector);
    if (done && !confirmedAudienceButtons.has(done)) {
      confirmedAudienceButtons.add(done);
      done.click();
      return null;
    }
    const scopes = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')]
      .filter((dialog) => dialog.getClientRects().length > 0);
    const currentArticle = getPostContainers().find((post) =>
      getPostId(post)?.match(/\/status\/(\d+)/)?.[1] === targetId);
    if (!scopes.length && currentArticle) scopes.push(currentArticle);
    // Detail pages can place the inline composer beside, rather than inside, the article.
    if (!scopes.some((scope) => scope.matches('[role="dialog"],[role="alertdialog"]')) &&
      location.pathname.match(/\/status\/(\d+)/)?.[1] === targetId) {
      const column = document.querySelector('[data-testid="primaryColumn"]');
      if (column) scopes.push(column);
    }
    for (const scope of scopes) {
      const matchDetails = {};
      const targetPresent = replyScopeMatchesTarget(scope, targetId, targetAuthor, targetText,
        scope.matches('[role="dialog"],[role="alertdialog"]'), matchDetails);
      if (!targetPresent) {
        composerStage = `目标 @${targetAuthor || "未知"}：作者${matchDetails.authorMatches ? "匹配" : "未匹配"}，正文${matchDetails.textMatches ? "匹配" : "未匹配"}；正文节点 ${matchDetails.textNodes || 0} 个`;
        continue;
      }
      const candidates = [...scope.querySelectorAll(editorSelector)];
      const visible = candidates.filter((candidate) => candidate.getClientRects().length > 0 &&
        getComputedStyle(candidate).visibility !== "hidden" && candidate.isContentEditable);
      const empty = visible.filter((candidate) => !getEditorText(candidate));
      const inDialog = scope.matches('[role="dialog"],[role="alertdialog"]');
      const onTargetDetail = location.pathname.match(/\/status\/(\d+)/)?.[1] === targetId;
      const editor = empty.find((candidate) =>
        (!visibleEditorsBeforeClick.has(candidate) || inDialog || onTargetDetail) &&
        findReplySubmitButton(scope, false, candidate));
      composerStage = `目标已匹配：编辑器 ${candidates.length} 个，可见可编辑 ${visible.length} 个，空框 ${empty.length} 个；${empty.length ? "等待同一容器中的回复按钮" : "等待空回复编辑器"}`;
      if (editor) return { editor, scope };
    }
    return null;
  }, 15000);
  if (composer?.stopped) throw new Error("任务已停止");
  if (!composer) throw new Error(`回复框定位超时：${composerStage}；未写入文字`);
  const { editor, scope } = composer;
  trackAutomaticReply(editor, scope, targetId, targetAuthor, draft);
  let commentToken = null;
  let commentButton = null;
  let commentNotSent = true;
  let attemptRecorded = false;
  try {
    if (!isTaskActive(generation)) throw new Error("任务已停止");
    const replyModeButton = await waitForElement(() => findReplySubmitButton(scope, false, editor), 1500);
    if (!replyModeButton) throw new Error("回复编辑器没有可确认的回复按钮；已阻止输入内容");
    await chrome.storage.local.set({ lastAutomationStatus: "已找到回复框，正在写入回复内容" });
    insertTextIntoEditor(editor, draft);
    const populatedEditor = await waitForElement(() =>
      editor.isConnected && normalizeReplyText(getEditorText(editor)) === normalizeReplyText(draft) ? editor : null, 5000);
    if (!populatedEditor) throw new Error(getEditorText(editor)
      ? "回复框内容与预期不一致；未重复写入或发送"
      : "X 编辑器没有接收回复文本");

    let sendButton = await waitForElement(() => findReplySubmitButton(scope, true, editor), 5000);
    if (!isTaskActive(generation)) {
      closeEmptyReplyDialog(scope, editor, draft);
      throw new Error("回复发送前任务已停止");
    }
    if (!sendButton) throw new Error("回复按钮没有启用；已阻止点击“发帖”按钮");
    commentToken = await waitForAutomaticCommentSlot(generation);
    if (!isTaskActive(generation)) throw new Error("任务已停止");
    sendButton = findReplySubmitButton(scope, true, editor);
    if (!sendButton || normalizeReplyText(getEditorText(editor)) !== normalizeReplyText(draft)) throw new Error("等待期间回复内容或按钮已变化，未发送");
    commentButton = sendButton;
    scope.setAttribute("data-x-helper-comment-scope", commentToken);
    editor.setAttribute("data-x-helper-comment-editor", commentToken);
    sendButton.setAttribute("data-x-helper-comment-send", commentToken);
    await chrome.storage.local.set({ [attemptKey]: { attemptedAt: Date.now(), commentToken } });
    attemptRecorded = true;
    if (!isTaskActive(generation)) throw new Error("任务已停止");
    if (options.beforeSend) await options.beforeSend();
    if (!isTaskActive(generation)) throw new Error("任务已停止");
    const previousNotices = new Set([...document.querySelectorAll('[role="status"],[role="alert"]')].map((node) => node.innerText || ""));
    commentNotSent = false;
    const sendResult = await chrome.runtime.sendMessage({ type: "sendAutomaticComment", token: commentToken, runId: settings.automationRunId || "", expectedText: draft });
    if (sendResult?.notSent) commentNotSent = true;
    if (sendResult?.stopped) throw new Error("任务已停止");
    if (!sendResult?.clicked) throw new Error(sendResult?.error || "未确认点击回复按钮");
    const sent = await waitForElement(() => {
      const successNotice = [...document.querySelectorAll('[role="status"],[role="alert"]')]
        .some((notice) => (!options.strict || !previousNotices.has(notice.innerText || "")) && /reply sent|(?:reply|post) was sent|回复已发送|你的回复已发送|已发送/.test(notice.innerText || ""));
      const dialogClosed = !scope.isConnected || scope.getClientRects().length === 0;
      const editorCleared = !getEditorText(editor);
      const inlineCleared = options.inline && editor.isConnected && editorCleared &&
        location.pathname.match(/\/status\/(\d+)/)?.[1] === targetId;
      return (options.strict ? successNotice || inlineCleared || (!options.inline && dialogClosed && editorCleared) : successNotice || dialogClosed || editorCleared) ? true : null;
    }, 5000);
    if (!sent) throw new Error("点击回复后未确认 X 已发送；未记录为已评论");
  } catch (error) {
    if (getEditorText(editor)) {
      await backupAutomaticReply(editor, targetId, targetAuthor);
      throw new Error(`${error.message}；草稿已备份到扩展本地存储`);
    }
    closeEmptyReplyDialog(scope, editor);
    throw error;
  } finally {
    if (commentNotSent && attemptRecorded) {
      const attempt = (await chrome.storage.local.get(attemptKey))[attemptKey];
      if (attempt?.commentToken === commentToken) await chrome.storage.local.remove(attemptKey);
      if (options.cancelBeforeSend) await options.cancelBeforeSend();
    }
    if (commentToken) {
      if (scope.getAttribute("data-x-helper-comment-scope") === commentToken) scope.removeAttribute("data-x-helper-comment-scope");
      if (editor.getAttribute("data-x-helper-comment-editor") === commentToken) editor.removeAttribute("data-x-helper-comment-editor");
      if (commentButton?.getAttribute("data-x-helper-comment-send") === commentToken) commentButton.removeAttribute("data-x-helper-comment-send");
      await chrome.runtime.sendMessage({ type: "cancelAutomaticCommentSlot", token: commentToken }).catch(() => {});
    }
  }
}

function normalizeReplyText(value) {
  return String(value || "").replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").trim();
}

function replyScopeMatchesTarget(scope, targetId, author, text, isNewDialog, details = {}) {
  if ([...scope.querySelectorAll('a[href*="/status/"]')]
    .some((link) => link.getAttribute("href")?.match(/\/status\/(\d+)/)?.[1] === targetId)) return true;
  if (!isNewDialog || !author || !text) return false;
  const authorMatches = [...scope.querySelectorAll('a[href]')].some((link) => {
    try {
      const path = new URL(link.getAttribute("href"), location.origin).pathname;
      return path.replace(/\/$/, "").toLowerCase() === `/${author.toLowerCase()}`;
    } catch { return false; }
  }) || (scope.innerText || "").match(/@[A-Za-z0-9_]{1,15}/g)
    ?.some((handle) => handle.toLowerCase() === `@${author.toLowerCase()}`);
  // Layout whitespace and media URL presentation differ between detail pages and reply modals.
  const normalize = (value) => String(value || "").normalize("NFC")
    .replace(/(?:https?:\/\/)?pic\.(?:x|twitter)\.com\/[^\s]+/gi, "")
    .replace(/[\s\u200b\ufeff]+/g, "").trim();
  const fullText = normalize(text);
  const hasCollapsedText = /显示更多|展开全文|show more/i.test(scope.innerText || "");
  const textNodes = [...scope.querySelectorAll('[data-testid="tweetText"]')];
  const textMatches = Boolean(fullText) && (textNodes.some((node) => {
    const displayed = normalize(node.innerText);
    if (displayed === fullText) return true;
    if (!hasCollapsedText) return false;
    const prefix = displayed.replace(/(?:显示更多|展开全文|showmore).*$/i, "").replace(/[.…]+$/, "");
    return prefix.length >= 64 && fullText.startsWith(prefix);
  }) || (() => {
    // Exclude draft text: it must never be used as evidence for the target post.
    const preview = scope.cloneNode(true);
    preview.querySelectorAll('[contenteditable],[data-testid^="tweetTextarea_"],button,[role="button"]').forEach((node) => node.remove());
    const previewText = normalize(preview.textContent);
    if (previewText.includes(fullText)) return true;
    const prefix = fullText.slice(0, 120);
    return hasCollapsedText && prefix.length >= 64 && previewText.includes(prefix);
  })());
  details.authorMatches = Boolean(authorMatches);
  details.textMatches = textMatches;
  details.textNodes = textNodes.length;
  return authorMatches && textMatches;
}

function findReplyAudienceDoneButton(editorSelector) {
  const doneButtons = [...document.querySelectorAll('button,[role="button"]')]
    .filter((button) => button.getClientRects().length > 0 && /^(?:完成|done)$/i.test(visibleControlText(button)));
  for (const button of doneButtons) {
    let container = button.parentElement;
    for (let depth = 0; container && container !== document.body && depth < 9; depth += 1, container = container.parentElement) {
      if (!container.getClientRects().length ||
        [...container.querySelectorAll(editorSelector)].some((editor) => editor.getClientRects().length > 0)) continue;
      const heading = [...container.querySelectorAll('h1,h2,[role="heading"]')]
        .some((element) => /^(?:回复|reply)$/i.test(visibleControlText(element)));
      const firstLine = (container.innerText || "").split("\n").map((line) => line.trim()).find(Boolean) || "";
      if (heading || /^(?:回复|reply)$/i.test(firstLine)) return button;
    }
  }
  return null;
}

function findReplySubmitButton(scope, requireEnabled, editor) {
  if (!editor?.isConnected || !scope?.contains(editor)) return null;
  let container = editor.parentElement;
  while (container && scope.contains(container)) {
    const candidates = [...container.querySelectorAll('[data-testid^="tweetButton"],button,[role="button"]')]
      .filter((candidate) => {
        if (!candidate.getClientRects().length || candidate.matches('[data-testid="reply"]') ||
          !container.contains(candidate) || candidate === editor) return false;
        const labels = [candidate.getAttribute("aria-label"), candidate.innerText || candidate.textContent]
          .map((label) => String(label || "").replace(/\s+/g, " ").trim());
        const isReplyLabel = labels.some((label) => /^(?:回复|reply)(?:\s*\(.*\))?$/i.test(label));
        return candidate.matches('[data-testid^="tweetButton"]') && isReplyLabel &&
          (!requireEnabled || (!candidate.disabled && candidate.getAttribute("aria-disabled") !== "true"));
      });
    if (candidates.length) return candidates[0];
    if (container === scope) break;
    container = container.parentElement;
  }
  return null;
}

function getEditorText(editor) {
  const blocks = [...editor.querySelectorAll('[data-block="true"]')];
  // Read logical lines so decorated links and visual wrapping do not alter the draft.
  const text = blocks.length
    ? blocks.map((block) => block.textContent || "").join("\n")
    : editor.innerText || editor.textContent || "";
  // Empty rich-text blocks can contain invisible caret placeholders.
  if (!String(text).replace(/[\u200b\u200c\u200d\u2060\ufeff]/g, "").trim()) return "";
  return normalizeReplyText(text);
}

function insertTextIntoEditor(editor, text) {
  if (!editor.isConnected) throw new Error("回复编辑框已关闭；未写入文字");
  if (writtenReplyEditors.has(editor)) throw new Error("此回复框已尝试写入；已阻止重复插入");
  if (getEditorText(editor)) throw new Error("回复框已有草稿；未追加文字");
  if (!normalizeReplyText(text)) throw new Error("回复内容为空；未写入文字");
  editor.focus();
  if (document.activeElement !== editor) throw new Error("无法聚焦回复编辑框；未写入文字");
  const selection = window.getSelection();
  if (!selection) throw new Error("无法定位回复输入光标；未写入文字");
  const caret = document.createRange();
  caret.selectNodeContents(editor);
  caret.collapse(false);
  selection.removeAllRanges();
  selection.addRange(caret);
  // Let the controlled editor own insertion; never combine this with DOM or native insertion.
  try {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    const paste = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData
    });
    writtenReplyEditors.add(editor);
    editor.dispatchEvent(paste);
  } catch {
    throw new Error("无法向回复编辑框传递粘贴内容；未尝试重复插入");
  }
}

function closeEmptyReplyDialog(scope, editor) {
  if (getEditorText(editor)) return false;
  if (!scope.matches('[role="dialog"],[role="alertdialog"]')) return true;
  const closeButton = [...scope.querySelectorAll('button,[role="button"]')]
    .find((button) => button.getClientRects().length &&
      (button.getAttribute("data-testid") === "app-bar-close" ||
        /^(?:close|关闭|取消)$/i.test(`${button.getAttribute("aria-label") || button.innerText || ""}`.trim())));
  closeButton?.click();
  return Boolean(closeButton);
}

function isTaskActive(generation) {
  return settings.automationRunning && !recovering && generation === taskGeneration;
}

function scheduleErrorRecovery(error, generation) {
  if (!settings.automationRunning || generation !== taskGeneration || recovering) return;
  stopAutoAdvance();
  recovering = true;
  // 0.1.16：429 是模型接口限速（或额度用完），30 秒就重试只会一直撞墙；
  // 限速时等 5 分钟再试，其他错误仍 30 秒。
  const isRateLimited = /429/.test(error?.message || "");
  const waitMs = isRateLimited ? 300000 : 30000;
  const waitText = isRateLimited ? "5 分钟" : "30 秒";
  chrome.storage.local.set({
    lastAutomationError: String(error?.message || "任务失败").slice(0, 240),
    lastAutomationStatus: `任务恢复中：${waitText}后刷新 X 并重试；点击停止可取消`
  }).catch(() => {});
  recoveryTimer = setTimeout(async () => {
    recoveryTimer = null;
    if (!settings.automationRunning || generation !== taskGeneration) return;
    try {
      const state = await chrome.runtime.sendMessage({ type: "getTaskStateForTab" });
      if (!settings.automationRunning || generation !== taskGeneration) return;
      if (!state?.running) {
        updateTaskState(false);
        return;
      }
      const stillRunning = () => settings.automationRunning && generation === taskGeneration;
      // 0.1.28：prepare 返回 false 不能直接 return——recovering 还挂着 true，
      // 任务就死在那儿了（isTaskActive 永远 false），面板一直停在“任务恢复中”。
      // 先把 recovering 放掉；任务还在跑的话，重新排一次恢复，30 秒后再试。
      if (!await prepareAutomaticReplyRecovery(stillRunning)) {
        recovering = false;
        if (stillRunning()) scheduleErrorRecovery(new Error("恢复被中断，30 秒后重试"), generation);
        return;
      }
      // Clear the controlled editor before navigation so Chrome does not block on an unsaved draft.
      await chrome.storage.local.set({ lastAutomationStatus: "等待结束，正在刷新 X；页面加载后继续扫描" });
      if (!settings.automationRunning || generation !== taskGeneration) return;
      if (taskFeedUrl && !isTaskFeedPage()) location.replace(taskFeedUrl);
      else location.reload();
    } catch (nextError) {
      recovering = false;
      scheduleErrorRecovery(nextError, generation);
    }
  }, waitMs);
}

function scheduleAutoAdvance(generation, delay = AUTO_ADVANCE_INTERVAL_MS) {
  clearTimeout(autoAdvanceTimer);
  if (!isTaskActive(generation) || !isTaskFeedPage()) return;
  autoAdvanceTimer = setTimeout(() => {
    autoAdvanceTimer = null;
    if (isTaskActive(generation) && !isTaskFeedPage()) {
      scheduleErrorRecovery(new Error("页面已离开任务信息流，准备返回后继续"), generation);
      return;
    }
    runEngagementRound(generation).catch((error) => {
      if (!isTaskActive(generation)) return;
      scheduleErrorRecovery(error, generation);
    });
  }, delay);
}

let myPostRoundRunning = false;
let myPostScanTimer = null;
// 0.1.38：本页轮次是否已经跑过一次——跳页过来时启动那一下帖子可能还没进 DOM，
// 轮次没跑起来，任务就卡在“正在打开第一条…”不动；DOM 一变 scan() 会补启动一次，
// 跑过之后由轮次自己的 15 秒再扫接管，不反复触发。每次跳页（内容脚本重载）都会重置。
let myPostRoundStartedForPage = false;
// 0.1.36：功能三的轮次——详情页没有“下滑刷新首页”那套，只做三件事：
// 处理当前页的留言、下滑加载更多留言、没新留言就隔 15 秒再扫一轮等新留言。
function scheduleMyPostScan(generation, delay) {
  clearTimeout(myPostScanTimer);
  myPostScanTimer = setTimeout(() => {
    myPostScanTimer = null;
    if (!isTaskActive(generation)) return;
    if (!isMyPostDetailPage()) {
      chrome.storage.local.set({ lastAutomationStatus: "已离开自己的帖子详情页，任务暂停，请停止后重新开始", lastAutomationError: "" }).catch(() => {});
      return;
    }
    runMyPostCommentsRound(generation);
  }, delay);
}
async function runMyPostCommentsRound(generation) {
  if (myPostRoundRunning || !isTaskActive(generation) || !isMyPostDetailPage()) return;
  myPostRoundRunning = true;
  // 0.1.38：本页轮次已经跑过一次——scan() 的补启动只补还没跑过的那一次
  myPostRoundStartedForPage = true;
  try {
    const posts = getPostContainers();
    actionsThisPage = 0;
    resetMyPostStats();
    // 0.1.37：一轮最多 20 条，超了就在同一条帖子上再跑一轮，别急着跳下一篇
    let hitActionCap = false;
    for (let index = 0; index < posts.length; index += 1) {
      if (!isTaskActive(generation) || !isMyPostDetailPage()) return;
      if (actionsThisPage >= MAX_ACTIONS_PER_PAGE) { hitActionCap = true; break; }
      await chrome.storage.local.set({ lastAutomationError: "", lastAutomationStatus: `正在处理本页第 ${index + 1}/${posts.length} 条留言` });
      scanningRound = true;
      try { processPost(posts[index]); } finally { scanningRound = false; }
      let current;
      do {
        current = pending;
        await current;
        if (!isTaskActive(generation)) return;
      } while (current !== pending);
    }
    if (!isTaskActive(generation) || !isMyPostDetailPage()) return;
    if (hitActionCap) {
      scheduleMyPostScan(generation, 1000);
      return;
    }
    const noActions = actionsThisPage === 0;
    const before = getFeedSignature();
    window.scrollTo({ top: document.scrollingElement?.scrollHeight || document.documentElement.scrollHeight, behavior: "instant" });
    await new Promise((resolve) => setTimeout(resolve, ADVANCE_SETTLE_MS));
    if (!isTaskActive(generation) || !isMyPostDetailPage()) return;
    const after = getFeedSignature();
    if (after !== before) {
      await chrome.storage.local.set({ lastAutomationError: "", lastAutomationStatus: `${myPostStatsText()}，已加载更多留言，继续处理…` });
      scheduleMyPostScan(generation, 1000);
      return;
    }
    // 0.1.37：这条帖子没新留言了——队列模式去下一条，单页模式隔 15 秒再扫
    const nextPost = await advanceMyPostQueue();
    if (nextPost) {
      await chrome.storage.local.set({ lastAutomationError: "", lastAutomationStatus: `${myPostStatsText()}，正在打开下一条帖子…` });
      // 0.1.38：拼成完整链接再跳，相对路径直接赋给 location.href 在个别页面会解析失败
      location.href = new URL(nextPost, location.origin).href;
      return;
    }
    const { myPostQueueActive = false } = await chrome.storage.local.get({ myPostQueueActive: false });
    if (myPostQueueActive) {
      // 队列走完了：先直接停任务（这样 onChanged 里的 updateTaskState(false) 会被守卫拦住，
      // 不会把下面这条完成消息清掉），再写完成消息和停任务的存储状态
      updateTaskState(false);
      await chrome.storage.local.set({ myPostQueueActive: false, myPostQueue: [], automationRunning: false, lastAutomationError: "", lastAutomationStatus: `${myPostStatsText()}，自己的帖子都处理完了，任务已停止` });
      return;
    }
    await chrome.storage.local.set({ lastAutomationError: "", lastAutomationStatus: noActions
      ? `${myPostStatsText()}，没有可回的新留言，继续留意…`
      : `${myPostStatsText()}，本轮处理完毕，继续留意新留言…` });
    scheduleMyPostScan(generation, 15000);
  } finally {
    myPostRoundRunning = false;
    if (isTaskActive(generation) && !isMyPostDetailPage()) {
      clearTimeout(myPostScanTimer);
      myPostScanTimer = null;
      chrome.storage.local.set({ lastAutomationStatus: "已离开自己的帖子详情页，任务暂停，请停止后重新开始", lastAutomationError: "" }).catch(() => {});
    }
  }
}

async function runEngagementRound(generation) {
  autoAdvanceTimer = null;
  if (engagementRoundRunning || !isTaskActive(generation) || !isTaskFeedPage()) return;
  engagementRoundRunning = true;
  taskFeedUrl = location.href;
  try {
    // Freeze this round so DOM mutations cannot keep extending its queue.
    const posts = getPostContainers();
    actionsThisPage = 0;
    resetRoundStats();
    for (let index = 0; index < posts.length; index += 1) {
      if (!isTaskActive(generation) || !isTaskFeedPage()) return;
      if (settings.homeFollowMutualPosts && location.pathname === "/home") {
        const { followCooldownUntil = 0 } = await chrome.storage.local.get({ followCooldownUntil: 0 });
        if (Date.now() < followCooldownUntil) {
          scheduleFollowCooldownResume(followCooldownUntil, generation);
          return;
        }
      }
      if (actionsThisPage >= MAX_ACTIONS_PER_PAGE) {
        scheduleAutoAdvance(generation, 1000);
        return;
      }
      await chrome.storage.local.set({ lastAutomationError: "", lastAutomationStatus: `本轮正在识别并处理第 ${index + 1}/${posts.length} 条帖子` });
      scanningRound = true;
      try { processPost(posts[index]); } finally { scanningRound = false; }
      // Finish queued actions before processing the next post.
      let current;
      do {
        current = pending;
        await current;
        if (!isTaskActive(generation)) return;
      } while (current !== pending);
    }
    if (!isTaskActive(generation)) return;
    if (settings.homeFollowMutualPosts && location.pathname === "/home") {
      const { followCooldownUntil = 0 } = await chrome.storage.local.get({ followCooldownUntil: 0 });
      if (Date.now() < followCooldownUntil) {
        scheduleFollowCooldownResume(followCooldownUntil, generation);
        return;
      }
    }
    const noActions = actionsThisPage === 0;
    await chrome.storage.local.set({ lastAutomationError: "", lastAutomationStatus: noActions
      ? `${roundStatsText()}，没有可执行的新目标，正在下滑获取新内容…`
      : `${roundStatsText()}，本轮处理完毕，正在下滑寻找下一批帖子…` });
    await autoAdvance(generation);
  } finally {
    engagementRoundRunning = false;
    if (settings.automationRunning && taskGeneration !== generation && isTaskFeedPage()) {
      scheduleAutoAdvance(taskGeneration, 1000);
    } else if (isTaskActive(generation) && !autoAdvanceTimer && !followResumeTimer) {
      if (isTaskFeedPage()) {
        scheduleAutoAdvance(generation, 1000);
      } else {
        scheduleErrorRecovery(new Error("评论后未返回任务信息流，准备刷新恢复"), generation);
      }
    }
  }
}

async function autoAdvance(generation) {
  autoAdvanceTimer = null;
  if (!isTaskActive(generation) || !isTaskFeedPage()) return;
  const nextRoundDelay = 1000;

  const before = getFeedSignature();
  if (previousFeedSignature && previousFeedSignature !== before) {
    stalledAdvances = 0;
    lastActivityAt = Date.now();
  }
  previousFeedSignature = before;

  const lastPost = getPostContainers().at(-1);
  lastPost?.scrollIntoView({ block: "end", behavior: "instant" });
  window.scrollTo({ top: document.scrollingElement?.scrollHeight || document.documentElement.scrollHeight, behavior: "instant" });
  await new Promise((resolve) => setTimeout(resolve, ADVANCE_SETTLE_MS));
  if (!isTaskActive(generation)) return;

  scan();
  const after = getFeedSignature();
  if (after !== before) {
    stalledAdvances = 0;
    lastActivityAt = Date.now();
    actionsThisPage = 0;
    previousFeedSignature = after;
    scheduleAutoAdvance(generation, nextRoundDelay);
    return;
  }

  const idleLimit = Math.max(1, Number(settings.idleRefreshMinutes) || 3) * 60_000;
  if (Date.now() - lastActivityAt >= idleLimit) {
    await chrome.storage.local.set({ autoRefreshAt: Date.now() });
    if (!isTaskActive(generation)) return;
    await refreshCurrentView(generation);
    return;
  }

  stalledAdvances += 1;
  if (stalledAdvances >= 2) {
    const { autoRefreshAt = 0 } = await chrome.storage.local.get({ autoRefreshAt: 0 });
    if (!isTaskActive(generation)) return;
    if (Date.now() - autoRefreshAt >= 30000) {
      await chrome.storage.local.set({ autoRefreshAt: Date.now() });
      if (!isTaskActive(generation)) return;
      await chrome.storage.local.set({ lastAutomationStatus: "连续下滑没有新内容，正在刷新后继续扫描…" });
      await refreshCurrentView(generation);
      return;
    }
    stalledAdvances = 0;
  }
  scheduleAutoAdvance(generation, nextRoundDelay);
}

async function refreshCurrentView(generation) {
  if (!isTaskActive(generation)) return;
  if (!await prepareAutomaticReplyRecovery(() => isTaskActive(generation))) return;
  if (location.pathname === "/home") {
    const findHomeLink = () => {
      const link = document.querySelector('[data-testid="AppTabBar_Home_Link"], a[href="/home"]');
      return link?.getClientRects().length ? link : null;
    };
    const firstClick = findHomeLink();
    if (firstClick) {
      firstClick.click();
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (!isTaskActive(generation)) return;
      const secondClick = findHomeLink();
      if (secondClick) {
        secondClick.click();
        await new Promise((resolve) => setTimeout(resolve, 1800));
        if (!isTaskActive(generation)) return;
        scan();
        lastActivityAt = Date.now();
        previousFeedSignature = getFeedSignature();
        stalledAdvances = 0;
        scheduleAutoAdvance(generation, 1000);
        return;
      }
    }
  }

  location.reload();
}

function getFeedSignature() {
  const postLinks = getPostContainers()
    .map((post) => getPostId(post))
    .filter(Boolean);
  const uniquePosts = [...new Set(postLinks)];
  return uniquePosts.join(",");
}

function isTaskFeedPage() {
  return location.pathname === "/home";
}

function relationshipListPath(taskMode) {
  const username = getCurrentUsername();
  if (!username) return null;
  const list = taskMode === "unfollowNonMutual" ? "following" : "followers";
  return `/${username}/${list}`;
}

function relationshipTaskConfig(taskMode) {
  const unfollow = taskMode === "unfollowNonMutual";
  const limitKey = unfollow ? "unfollowAccountLimit" : "followBackAccountLimit";
  const intervalKey = unfollow ? "unfollowIntervalSeconds" : "followBackIntervalSeconds";
  return {
    limit: Math.min(1000, Math.max(1, Math.floor(Number(settings[limitKey]) || 50))),
    intervalSeconds: Math.min(3600, Math.max(1, Math.floor(Number(settings[intervalKey]) || 10)))
  };
}

async function waitForRelationshipRateSlot(taskMode, generation) {
  const interval = relationshipTaskConfig(taskMode).intervalSeconds * 1000;
  while (lastRelationshipActionAt && Date.now() - lastRelationshipActionAt < interval) {
    if (!isTaskActive(generation)) return false;
    await new Promise((resolve) => setTimeout(resolve, Math.min(250, interval - (Date.now() - lastRelationshipActionAt))));
  }
  return isTaskActive(generation);
}

function findListScroller() {
  let element = document.querySelector('[data-testid="UserCell"]');
  while (element && element !== document.body && element !== document.documentElement) {
    const style = getComputedStyle(element);
    if (element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 80 &&
      /auto|scroll/.test(style.overflowY)) {
      return element;
    }
    element = element.parentElement;
  }
  return null;
}
function scrollRelationshipList() {
  const scroller = findListScroller();
  const step = Math.max(500, Math.round(window.innerHeight * 0.8));
  if (scroller) { scroller.scrollBy({ top: step, behavior: "smooth" }); return; }
  window.scrollBy({ top: step, behavior: "smooth" });
}

function startRelationshipTask(taskMode, generation) {
  const expectedPath = relationshipListPath(taskMode);
  if (!expectedPath) throw new Error("无法识别当前 X 账号，不能打开关注列表");
  if (location.pathname.toLowerCase() !== expectedPath.toLowerCase()) {
    location.assign(`${location.origin}${expectedPath}`);
    return;
  }
  relationshipTried.clear();
  relationshipActionsCompleted = 0;
  lastRelationshipActionAt = 0;
  const { limit, intervalSeconds } = relationshipTaskConfig(taskMode);
  chrome.storage.local.set({ lastAutomationStatus: `任务已启动：每个账号间隔 ${intervalSeconds} 秒，本次最多执行 ${limit} 个账号` });
  scanRelationshipList(taskMode, generation);
  scheduleRelationshipScan(taskMode, generation);
}

function scheduleRelationshipScan(taskMode, generation) {
  clearTimeout(relationshipTimer);
  const intervalMs = 4000;
  relationshipTimer = setTimeout(() => {
    if (!isTaskActive(generation) || settings.automationTask !== taskMode) return;
    if (relationshipActionsCompleted >= relationshipTaskConfig(taskMode).limit) {
      chrome.storage.local.set({ automationRunning: false, lastAutomationStatus: `已达到本次执行数量：${relationshipActionsCompleted} 个账号` });
      return;
    }
    if (taskMode === "followBackFollowers" && Date.now() < settings.relationshipFollowCooldownUntil) {
      scheduleRelationshipScan(taskMode, generation);
      return;
    }
    scanRelationshipList(taskMode, generation);
    if (relationshipQueued.size === 0) {
      scrollRelationshipList();
    }
    scheduleRelationshipScan(taskMode, generation);
  }, intervalMs);
}

function scanRelationshipList(taskMode, generation) {
  if (taskMode === "followBackFollowers" && Date.now() < settings.relationshipFollowCooldownUntil) return;
  if (!isTaskActive(generation) || settings.automationTask !== taskMode) return;
  const expectedPath = relationshipListPath(taskMode);
  if (!expectedPath || location.pathname.toLowerCase() !== expectedPath.toLowerCase()) return;
  const ownUsername = getCurrentUsername();
  const rows = [...document.querySelectorAll('[data-testid="UserCell"]')];
  for (const row of rows) {
    const username = getRelationshipUsername(row);
    if (!username || username === ownUsername || relationshipTried.has(username) || relationshipQueued.has(username)) continue;
    const buttons = [...row.querySelectorAll('button,[role="button"]')];
    const followButton = buttons.find((button) => button.getAttribute("data-testid") === "follow") ||
      buttons.find((button) => /^(?:follow|关注|回关)(?:\s|$)/i.test(controlLabel(button)));
    const unfollowButton = buttons.find((button) => button.getAttribute("data-testid") === "unfollow") ||
      buttons.find((button) => /^(?:following|正在关注|已关注|取消关注)(?:\s|$)/i.test(controlLabel(button)));
    const followsYou = relationshipRowFollowsYou(row);
    const needsUnfollow = taskMode === "unfollowNonMutual" && unfollowButton && !followsYou;
    const needsFollowBack = taskMode === "followBackFollowers" && followButton;
    if (!needsUnfollow && !needsFollowBack) continue;

    relationshipQueued.add(username);
    relationshipTried.add(username);
    pending = pending.then(async () => {
      try {
        if (!isTaskActive(generation) || relationshipActionsCompleted >= relationshipTaskConfig(taskMode).limit) return;
        await processRelationshipUser(row, username, taskMode, needsUnfollow ? unfollowButton : followButton, generation);
      } catch (error) {
        scheduleErrorRecovery(error, generation);
      } finally {
        relationshipQueued.delete(username);
      }
    });
  }
}

function getRelationshipUsername(row) {
  for (const link of row.querySelectorAll('a[href^="/"]')) {
    const match = link.getAttribute("href")?.match(/^\/(?!i\/)([^/?#]+)\/?$/);
    if (match && /^[A-Za-z0-9_]{1,15}$/.test(match[1])) return match[1].toLowerCase();
  }
  return null;
}

async function processRelationshipUser(row, username, taskMode, actionButton, generation) {
  if (taskMode === "followBackFollowers" && Date.now() < settings.relationshipFollowCooldownUntil) return;
  if (!row.isConnected || !isTaskActive(generation)) return;
  if (relationshipActionsCompleted >= relationshipTaskConfig(taskMode).limit) return;
  if (!await waitForRelationshipRateSlot(taskMode, generation)) return;
  if (taskMode === "followBackFollowers" && Date.now() < settings.relationshipFollowCooldownUntil) return;
  if (taskMode === "unfollowNonMutual" && relationshipRowFollowsYou(row)) {
    await chrome.storage.local.set({ lastAutomationStatus: `已跳过 @${username}：对方关注了你` });
    return;
  }
  if (taskMode === "unfollowNonMutual" && !row.contains(actionButton)) {
    throw new Error(`@${username} 的关注状态已变化，请重新扫描`);
  }
  lastRelationshipActionAt = Date.now();
  actionButton.click();

  if (taskMode === "unfollowNonMutual") {
    const confirmButton = await waitForElement(() => [...document.querySelectorAll('button,[role="button"]')]
      .filter((button) => button.getClientRects().length > 0)
      .find((button) => /^(?:取消关注|unfollow)(?:\s|$)/i.test(visibleControlText(button))), 5000);
    if (confirmButton) {
      confirmButton.click();
    } else {
      const alreadyUnfollowed = [...row.querySelectorAll('button,[role="button"]')].some((button) =>
        button.getAttribute("data-testid") === "follow" || /^(?:关注|follow)(?:\s|$)/i.test(visibleControlText(button)));
      if (!alreadyUnfollowed) throw new Error(`点击 @${username} 的关注按钮后，没有出现取消关注确认按钮`);
    }
  }

  const completed = await waitForElement(() => {
    if (taskMode === "followBackFollowers" && hasXFollowRateLimit()) return { rateLimited: true };
    if (!row.isConnected) return taskMode === "unfollowNonMutual" ? true : null;
    const currentButtons = [...row.querySelectorAll('button,[role="button"]')];
    if (taskMode === "unfollowNonMutual") {
      return currentButtons.some((button) => button.getAttribute("data-testid") === "follow" ||
        /^(?:关注|follow)(?:\s|$)/i.test(visibleControlText(button))) ? true : null;
    }
    return currentButtons.some((button) => button.getAttribute("data-testid") === "unfollow" ||
      /^(?:following|正在关注|已关注)(?:\s|$)/i.test(controlLabel(button))) ? true : null;
  }, 5000);
  if (completed?.rateLimited) {
    settings.relationshipFollowCooldownUntil = Date.now() + 180000;
    relationshipTried.clear();
    await chrome.storage.local.set({ relationshipFollowCooldownUntil: settings.relationshipFollowCooldownUntil,
      lastAutomationStatus: "检测到 X 速度限制提示，回关等待 3 分钟后重试", lastAutomationError: "" });
    return;
  }
  if (!completed) throw new Error(`X 未确认对 @${username} 的${taskMode === "unfollowNonMutual" ? "取消关注" : "回关"}`);

  const key = taskMode === "unfollowNonMutual" ? "unfollowedNonMutual" : "followedBackAuthors";
  const stored = await chrome.storage.local.get({ [key]: [] });
  await chrome.storage.local.set({
    [key]: [...new Set([...(stored[key] || []), username])],
    lastAutomationStatus: taskMode === "unfollowNonMutual" ? `已取消关注 @${username}` : `已回关 @${username}`
  });
  relationshipActionsCompleted += 1;
  lastActivityAt = Date.now();
  const { limit, intervalSeconds } = relationshipTaskConfig(taskMode);
  if (relationshipActionsCompleted >= limit) {
    await chrome.storage.local.set({
      automationRunning: false,
      lastAutomationStatus: `已达到本次执行数量：${relationshipActionsCompleted} 个账号`
    });
  } else {
    await chrome.storage.local.set({
      lastAutomationStatus: `${taskMode === "unfollowNonMutual" ? "已取消关注" : "已回关"} @${username}；本次 ${relationshipActionsCompleted}/${limit} 个，每个账号间隔 ${intervalSeconds} 秒`
    });
  }
}

function stopAutoAdvance() {
  clearTimeout(autoAdvanceTimer);
  autoAdvanceTimer = null;
  clearTimeout(relationshipTimer);
  relationshipTimer = null;
  clearTimeout(followResumeTimer);
  followResumeTimer = null;
  stalledAdvances = 0;
  previousFeedSignature = "";
}

function scheduleFollowCooldownResume(until, generation) {
  clearTimeout(followResumeTimer);
  const delay = Math.max(1000, until - Date.now());
  followResumeTimer = setTimeout(async () => {
    followResumeTimer = null;
    if (!isTaskActive(generation) || !isTaskFeedPage()) return;
    const { followCooldownUntil = 0 } = await chrome.storage.local.get({ followCooldownUntil: 0 });
    if (Date.now() < followCooldownUntil) {
      scheduleFollowCooldownResume(followCooldownUntil, generation);
      return;
    }
    await chrome.storage.local.set({ followCooldownUntil: 0, lastAutomationError: "" });
    lastActivityAt = Date.now();
    await refreshCurrentView(generation);
  }, delay);
}

function restoreFollowCooldown(generation) {
  if (settings.automationTask !== "engagement" || !settings.homeFollowMutualPosts || location.pathname !== "/home") return;
  chrome.storage.local.get({ followCooldownUntil: 0 }).then(({ followCooldownUntil }) => {
    if (!isTaskActive(generation) || Date.now() >= followCooldownUntil) return;
    stopAutoAdvance();
    scheduleFollowCooldownResume(followCooldownUntil, generation);
  });
}

function waitForElement(find, timeoutMs) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const element = find();
      if (element || Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        resolve(element || null);
      }
    }, 100);
  });
}

function getAuthor(article) {
  const statusPath = getPostId(article);
  let statusMatch;
  try { statusMatch = new URL(statusPath || "", location.origin).pathname.match(/^\/(?!i\/)([^/]+)\/status\//); } catch {}
  if (statusMatch) return statusMatch[1].replace(/^@/, "").toLowerCase();

  const usernameLink = article.querySelector('[data-testid="User-Name"] a[href^="/"]');
  const usernameMatch = usernameLink?.getAttribute("href")?.match(/^\/(?!i\/)([^/?#]+)\/?$/);
  if (usernameMatch) return usernameMatch[1].replace(/^@/, "").toLowerCase();
  const handleMatch = article.querySelector('[data-testid="User-Name"]')?.innerText.match(/@([A-Za-z0-9_]{1,15})/);
  return handleMatch?.[1]?.toLowerCase() || null;
}

function getCurrentUsername() {
  const profileLink = document.querySelector('[data-testid="AppTabBar_Profile_Link"]') ||
    [...document.querySelectorAll('a[href^="/"]')].find((link) => {
      const label = `${link.getAttribute("aria-label") || ""} ${link.innerText || link.textContent || ""}`;
      return /个人资料|profile/i.test(label);
    });
  const match = profileLink?.getAttribute("href")?.match(/^\/([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/);
  return match?.[1]?.toLowerCase() || "";
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "taskHandshake") {
    sendResponse({
      controllerVersion: "lite-follow-1",
      username: getCurrentUsername(),
      identityAvailable: Boolean(getCurrentUsername()),
      feedSupported: isTaskFeedPage(),
      // 0.1.36：功能三——面板启动时要知道当前页是不是自己帖子的详情页
      myPostDetailSupported: isMyPostDetailPage(),
      // 0.1.37：功能三全自动——面板启动时要知道当前页是不是自己的主页
      myProfileSupported: isMyProfilePage(),
    });
    return;
  }
  if (message?.type !== "taskControl") return;
  if (message.running === true && !["engagement", "unfollowNonMutual", "followBackFollowers"].includes(message.taskMode)) {
    sendResponse({ supported: false, error: "精简版不支持此任务" });
    return;
  }
  if (["engagement", "unfollowNonMutual", "followBackFollowers"].includes(message.taskMode)) {
    settings.automationTask = message.taskMode;
  }
  if (message.settings && typeof message.settings === "object") {
    if (typeof message.settings.automationRunId === "string") settings.automationRunId = message.settings.automationRunId;
    for (const key of ["homeFollowMutualPosts", "homeReplyMutualPosts", "homeReplyAllPosts", "onlyReplyBlueVerified", "likeOnReply", "replyToMyPostComments"]) {
      if (typeof message.settings[key] === "boolean") settings[key] = message.settings[key];
    }
  }
  try {
    updateTaskState(message.running === true);
  } catch (error) {
    chrome.storage.local.set({
      automationRunning: false,
      lastAutomationError: String(error?.message || "任务无法启动").slice(0, 240)
    });
    sendResponse({ running: false, supported: false, error: String(error?.message || "任务无法启动") });
    return;
  }
  const posts = getPostContainers();
  // 0.1.36：功能三——在自己帖子的详情页，符合条件的就是主帖之外的留言（不含自己的）
  const onMyPostDetail = settings.replyToMyPostComments && isMyPostDetailPage();
  // 0.1.37：功能三全自动——在自己的主页，符合条件的就是自己发的原帖
  const onMyProfile = settings.replyToMyPostComments && isMyProfilePage();
  const matchCount = posts.filter((post) => {
    if (onMyProfile) {
      return getAuthor(post) === getCurrentUsername() && getReplyInfo(post).replyContext === "post";
    }
    if (onMyPostDetail) {
      const main = getMyPostDetailMainArticle();
      return Boolean(main) && post !== main && getAuthor(post) !== getCurrentUsername();
    }
    const hits = matchedTerms(findPostText(post));
    const isTarget = hits.length > 0 || (settings.homeReplyAllPosts && settings.homeReplyMutualPosts);
    return location.pathname === "/home" && isTarget &&
      (settings.homeFollowMutualPosts || settings.homeReplyMutualPosts);
  }).length;
  const relationshipTask = ["unfollowNonMutual", "followBackFollowers"].includes(settings.automationTask);
  const expectedRelationshipPath = relationshipTask ? relationshipListPath(settings.automationTask) : null;
  const supported = relationshipTask ? Boolean(expectedRelationshipPath) :
      ((settings.homeFollowMutualPosts || settings.homeReplyMutualPosts) && location.pathname === "/home") ||
      onMyPostDetail || onMyProfile;
  const status = relationshipTask
    ? location.pathname.toLowerCase() === expectedRelationshipPath?.toLowerCase()
      ? `正在扫描 @${getCurrentUsername()} 的${settings.automationTask === "unfollowNonMutual" ? "正在关注" : "关注者"}列表`
      : `正在打开 @${getCurrentUsername()} 的${settings.automationTask === "unfollowNonMutual" ? "正在关注" : "关注者"}列表…`
    : onMyProfile
      ? `正在收集 @${getCurrentUsername()} 主页的帖子，准备轮着回复留言`
      : onMyPostDetail
      ? `正在回复 @${getCurrentUsername()} 帖子下的留言`
      : null;
  sendResponse({
    controllerVersion: "lite-follow-1",
    running: settings.automationRunning,
    supported,
    status,
    error: supported ? "" : "当前页面不支持所选任务，请打开 X 首页（功能一/二）、自己帖子的详情页或自己的主页（功能三）。",
    postCount: posts.length,
    matchCount,
    relationshipCount: document.querySelectorAll('[data-testid="UserCell"]').length
  });
});

chrome.storage.local.get({
  automationTask: "engagement",
  automationRunId: "",
  homeFollowMutualPosts: false,
  homeReplyMutualPosts: false,
  homeReplyAllPosts: false,
  onlyReplyBlueVerified: false,
  onlyReplyBlueMigrated023: false,
  likeOnReply: settings.likeOnReply,
  replyToMyPostComments: false,
  commentIntervalMinSeconds: settings.commentIntervalMinSeconds,
  commentIntervalMaxSeconds: settings.commentIntervalMaxSeconds,
  commentDailyLimit: settings.commentDailyLimit,
  idleRefreshMinutes: settings.idleRefreshMinutes,
  unfollowAccountLimit: settings.unfollowAccountLimit,
  unfollowIntervalSeconds: settings.unfollowIntervalSeconds,
  followBackAccountLimit: settings.followBackAccountLimit,
  followBackIntervalSeconds: settings.followBackIntervalSeconds,
  relationshipFollowCooldownUntil: 0,
  automationRunning: false
}).then((value) => {
  settings = value;
  // 0.1.23：一次性迁移——面板没打开过的话，内容脚本这边翻也一样；靠标记只跑一次
  if (settings.onlyReplyBlueVerified === true && !value.onlyReplyBlueMigrated023) {
    settings.onlyReplyBlueVerified = false;
    chrome.storage.local.set({ onlyReplyBlueVerified: false, onlyReplyBlueMigrated023: true }).catch(() => {});
  }
  settings.automationRunning = false;
  chrome.runtime.sendMessage({ type: "getTaskStateForTab" }).then((taskState) => {
    settings.automationRunId = taskState?.runId || settings.automationRunId || "";
    settings.automationTask = taskState?.taskMode || settings.automationTask;
    if (taskState?.running === true) {
      try {
        updateTaskState(true);
      } catch (error) {
        chrome.storage.local.set({ automationRunning: false, lastAutomationError: String(error?.message || "任务无法启动").slice(0, 240) });
      }
    }
    scan();
  }).catch(() => scan());
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.relationshipFollowCooldownUntil) settings.relationshipFollowCooldownUntil = changes.relationshipFollowCooldownUntil.newValue || 0;
  if (changes.automationTask) settings.automationTask = changes.automationTask.newValue || "engagement";
  if (changes.homeFollowMutualPosts) settings.homeFollowMutualPosts = changes.homeFollowMutualPosts.newValue === true;
  if (changes.homeReplyMutualPosts) settings.homeReplyMutualPosts = changes.homeReplyMutualPosts.newValue === true;
  if (changes.homeReplyAllPosts) settings.homeReplyAllPosts = changes.homeReplyAllPosts.newValue === true;
  if (changes.onlyReplyBlueVerified) settings.onlyReplyBlueVerified = changes.onlyReplyBlueVerified.newValue === true;
  if (changes.likeOnReply) settings.likeOnReply = changes.likeOnReply.newValue === true;
  if (changes.replyToMyPostComments) settings.replyToMyPostComments = changes.replyToMyPostComments.newValue === true;
  if (changes.commentIntervalMinSeconds) settings.commentIntervalMinSeconds = clampCommentIntervalSeconds(changes.commentIntervalMinSeconds.newValue, 30);
  if (changes.commentIntervalMaxSeconds) settings.commentIntervalMaxSeconds = clampCommentIntervalSeconds(changes.commentIntervalMaxSeconds.newValue, 60);
  if (changes.commentDailyLimit) settings.commentDailyLimit = clampCommentDailyLimit(changes.commentDailyLimit.newValue, 150);
  if (changes.idleRefreshMinutes) {
    settings.idleRefreshMinutes = [1, 3, 5, 10].includes(Number(changes.idleRefreshMinutes.newValue))
      ? Number(changes.idleRefreshMinutes.newValue)
      : 3;
  }
  for (const key of ["unfollowAccountLimit", "unfollowIntervalSeconds", "followBackAccountLimit", "followBackIntervalSeconds"]) {
    if (changes[key]) settings[key] = Number(changes[key].newValue) || settings[key];
  }
  if (changes.automationRunning && changes.automationRunning.newValue === false) {
    updateTaskState(false);
  }
  if ((changes.homeFollowMutualPosts || changes.homeReplyMutualPosts || changes.homeReplyAllPosts || changes.onlyReplyBlueVerified || changes.replyToMyPostComments) &&
    settings.automationRunning) scan();
});

function updateTaskState(running) {
  if (settings.automationRunning === running) return;
  clearTimeout(recoveryTimer);
  recoveryTimer = null;
  recovering = false;
  // 0.1.36：停下来也把功能三的定时再扫清掉，不然停了还会再跑一轮
  clearTimeout(myPostScanTimer);
  myPostScanTimer = null;
  settings.automationRunning = running;
  taskGeneration += 1;
  if (running) {
    stopAutoAdvance();
    actedPosts.clear();
    actionsThisPage = 0;
    stalledAdvances = 0;
    previousFeedSignature = getFeedSignature();
    lastActivityAt = Date.now();
    startCurrentTask(taskGeneration);
    restoreFollowCooldown(taskGeneration);
  } else {
    stopAutoAdvance();
    actedPosts.clear();
    relationshipQueued.clear();
    // 0.1.37：停下来就把留言队列也清掉，下次开始重新收集，不跑旧队列
    // 0.1.28：停下来就把“任务恢复中”这类旧状态清掉，只留最近错误；
    // 不然面板在“待命”里还挂着恢复中的字样，看着像卡住了。
    chrome.storage.local.set({ myPostQueue: [], myPostQueueActive: false, lastAutomationStatus: "" }).catch(() => {});
  }
}

function startCurrentTask(generation) {
  if (settings.automationTask === "unfollowNonMutual" || settings.automationTask === "followBackFollowers") {
    startRelationshipTask(settings.automationTask, generation);
    return;
  }
  scan();
  // 0.1.37：功能三——在自己主页启动时，先收集帖子队列再轮着回；详情页启动时只回这一条
  if (settings.replyToMyPostComments && isMyProfilePage()) {
    startMyPostQueue(generation);
    return;
  }
  // 0.1.36：功能三——在自己帖子的详情页启动时，走留言轮次，不走首页那套
  if (settings.replyToMyPostComments && isMyPostDetailPage()) {
    runMyPostCommentsRound(generation);
    return;
  }
  if (isTaskFeedPage()) scheduleAutoAdvance(generation, 500);
}

function scan() {
  // 0.1.38：详情页内容是异步加载的——跳页过来时，启动那一下帖子可能还没进 DOM，
  // 轮次没跑起来，任务就卡在“正在打开第一条…”不动。DOM 一变就补一次，
  // 但只补还没跑过的那一次（跑过之后由轮次自己的 15 秒再扫接管，不反复触发）。
  // 便宜的条件放前面，isMyPostDetailPage() 要查 DOM，放最后。
  if (settings.automationRunning && settings.replyToMyPostComments && !myPostRoundRunning && !myPostRoundStartedForPage && isMyPostDetailPage()) {
    runMyPostCommentsRound(taskGeneration);
  }
  if (settings.automationTask === "unfollowNonMutual" || settings.automationTask === "followBackFollowers") {
    scanRelationshipList(settings.automationTask, taskGeneration);
    return;
  }
  if (settings.automationRunning && !scanningRound) return;
  const posts = getPostContainers();
  if (settings.automationRunning && settings.automationTask === "engagement" && Date.now() - lastFeedStatusAt >= 10000) {
    const matches = posts.filter((post) => {
      const hits = matchedTerms(findPostText(post));
      const isTarget = hits.length > 0 || (settings.homeReplyAllPosts && settings.homeReplyMutualPosts);
      return (location.pathname === "/home" && (settings.homeFollowMutualPosts || settings.homeReplyMutualPosts) &&
        isTarget);
    }).length;
    chrome.storage.local.set({
      lastAutomationStatus: `扫描进度：当前已加载 ${posts.length} 条帖子，${matches} 条符合所选任务`
    });
    lastFeedStatusAt = Date.now();
  }
  posts.forEach(processPost);
}

scan();
const observer = new MutationObserver(scan);
observer.observe(document.body, { childList: true, subtree: true });
