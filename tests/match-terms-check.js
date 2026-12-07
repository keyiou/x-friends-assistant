/* 关键词扩充 + 全部回复模式：node tests/match-terms-check.js
 * 与 deai-check.js 同一套路：只把 TERMS / matchedTerms 从 content.js 源码里抠出来测，
 * 测的就是线上跑的那份代码；开关接线用源码断言检查。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const contentJs = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

function extract(src, name) {
  const start = src.indexOf(name);
  assert.notStrictEqual(start, -1, '找不到 ' + name);
  const after = src.slice(start + name.length);
  if (/^\s*=\s*\[/.test(after)) {
    const end = src.indexOf('];', start);
    assert.notStrictEqual(end, -1, name + ' 数组不完整');
    return src.slice(start, end + 2);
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
  extract(contentJs, 'const TERMS'),
  extract(contentJs, 'function matchedTerms')
].join('\n');
const loaded = new Function(prelude + '\nreturn { TERMS, matchedTerms };')();
const TERMS = loaded.TERMS;
const matchedTerms = loaded.matchedTerms;

// --- 数量：29 个旧词都在，25 个新词都加上，共 54 个 ---
const oldTerms = ['互关', '回关', '互fo', '互粉', '关注我', '求关注', '关注必回', '回粉', '蓝V', '蓝 v', '蓝色认证',
  '你关我回', '关我回', '你关我也关', '互关互粉', '互粉互关', '求互关', '互关团', '互fo团', '秒跟', '开团秒跟',
  '回复', '互动', 'follow back', 'follow for follow', 'follow me i follow back', 'f4f', 'follow train', 'mutuals'];
const newTerms = ['互赞', '互关必回', '回关必回', '互关互赞', '互关贴', '求回关', '求回粉', '互涨',
  '互关秒回', '回关秒回', '互关走一波', '互关大队', '回关区', '互fo贴', '互粉贴', '互关交友',
  'followback', 'follow-back', 'follow4follow', 'mutual', 'moots',
  'i follow back', 'follow me', 'looking for mutuals', 'gain mutuals'];
for (const term of oldTerms) assert.ok(TERMS.includes(term), '旧词不应丢：' + term);
for (const term of newTerms) assert.ok(TERMS.includes(term), '新词要加上：' + term);
assert.strictEqual(TERMS.length, 54, '关键词共 54 个，实际 ' + TERMS.length);

// --- 匹配行为：不分大小写、子串匹配 ---
assert.ok(matchedTerms('FOLLOWBACK please').includes('followback'), '英文不分大小写');
assert.ok(matchedTerms('互关走一波，速来').includes('互关走一波'), '中文新词命中');
assert.ok(matchedTerms('looking for mutuals!!').includes('looking for mutuals'), '英文新词命中');
assert.ok(matchedTerms('looking for mutuals!!').includes('mutual'), '"mutual" 连带命中 "mutuals"');
assert.ok(matchedTerms('求回关的来').includes('求回关'), '求回关命中');
assert.deepStrictEqual(matchedTerms('今天天气不错'), [], '无关帖子不命中');
assert.ok(!TERMS.includes('moot'), '"moot" 单写不收，避免撞 "moot point"');

// --- 全部回复模式接线：开关存在，且只放宽评论、不放宽关注 ---
assert.ok(contentJs.indexOf('homeReplyAllPosts: false') !== -1, '默认设置要有新开关');
assert.ok(contentJs.indexOf('if (!hits.length && !replyAll) { roundStats.keywordSkipped += 1; return; }') !== -1, '没命中词时全部回复模式不跳过');
assert.ok(contentJs.indexOf('const shouldReply = isHomepage && settings.homeReplyMutualPosts && (mutualIntent || replyAll);') !== -1, '评论放宽到全部模式');
assert.ok(contentJs.indexOf('const shouldFollow = mutualIntent && isHomepage && settings.homeFollowMutualPosts;') !== -1, '关注仍只跟互关帖走');
assert.ok(contentJs.indexOf('if (changes.homeReplyAllPosts) settings.homeReplyAllPosts') !== -1, '开关变化要实时生效');
const dashboardJs = fs.readFileSync(path.join(__dirname, '..', 'dashboard.js'), 'utf8');
const dashboardHtml = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
assert.ok(dashboardHtml.indexOf('id="homeReplyAllPosts"') !== -1, '设置页要有新开关');
assert.ok(dashboardJs.indexOf('homeReplyAllOption') !== -1, 'dashboard.js 要接线新开关');
assert.ok(dashboardJs.indexOf('homeReplyAllPosts: homeReplyAllOption.checked') !== -1, '开始任务时要把新开关带上');

console.log('PASS: 54 mutual terms + reply-all mode (reply only, follow unchanged)');
