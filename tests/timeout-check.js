/* 模型请求超时与重试 + 429 限速：node tests/timeout-check.js
 * background.js 是 service worker 脚本，顶层就要碰 chrome.*，整文件 require 进 Node 会失败；
 * 所以只把 MODEL_REQUEST_TIMEOUT_MS / chatCompletionsEndpoint / requestModelJson 从源码里抠出来测，
 * 测的就是线上跑的那份代码，不是抄了一份的副本。
 * 行为测试用 50 毫秒的超时跑同一份逻辑（只把常量里的 90000 换成 50），
 * 超时常量本身另从源码断言是 90000。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');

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
  // 函数体从参数列表结尾的 ") {" 开始找，不能直接找第一个 "{"——
  // 参数里可能有解构默认值（例如 requestModelJson 的第三个参数），
  // 那个 "{" 不是函数体。
  let i = src.indexOf(') {', start);
  assert.notStrictEqual(i, -1, name + ' 找不到函数体');
  i += 2;
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (!depth) break; }
  }
  assert.ok(depth === 0, name + ' 花括号不配对');
  return src.slice(start, i + 1);
}

// --- 超时常量：源码里就是 90 秒；45 秒只留给可选的重写步骤，不再是主超时 ---
assert.ok(bg.indexOf('const MODEL_REQUEST_TIMEOUT_MS = 90000;') !== -1, '超时应为 90 秒');
assert.ok(bg.indexOf('模型请求超过 45 秒') === -1, '不留 45 秒旧报错文案');
assert.strictEqual(bg.split('45000').length - 1, 1, '45000 只应出现在重写调用的超时配置里');
assert.ok(bg.indexOf('timeoutMs: 45000') !== -1, '重写调用的超时应为 45 秒');

// --- 行为测试：同一份函数，超时改成 50 毫秒跑 ---
const fastPrelude = [
  extract(bg, 'const MODEL_REQUEST_TIMEOUT_MS').replace('90000', '50'),
  extract(bg, 'function chatCompletionsEndpoint'),
  extract(bg, 'async function requestModelJson')
].join('\n');
const load = new Function('fetch', fastPrelude + '\nreturn { requestModelJson };');
const okJson = { choices: [{ message: { content: 'hi' } }] };
const okResponse = () => ({ ok: true, status: 200, json: async () => okJson });

function hangFetch(signal) {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) return reject(new Error('aborted'));
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
}

(async () => {
  // 1. 第一次 hung 住、第二次成功：返回第二次的结果，fetch 正好调两次
  let calls1 = 0;
  const fetchHangThenOk = (url, options) => {
    calls1++;
    return calls1 === 1 ? hangFetch(options.signal) : Promise.resolve(okResponse());
  };
  const r1 = await load(fetchHangThenOk).requestModelJson('https://api.siliconflow.cn/v1', { method: 'POST' });
  assert.deepStrictEqual(r1, okJson, '超时重试后应返回第二次的结果');
  assert.strictEqual(calls1, 2, '第一次超时应只重试一次');

  // 2. 一直 hung 住：两次都超时才报错，文案说明已重试一次
  let calls2 = 0;
  const fetchAlwaysHang = (url, options) => { calls2++; return hangFetch(options.signal); };
  await assert.rejects(
    load(fetchAlwaysHang).requestModelJson('https://api.siliconflow.cn/v1', { method: 'POST' }),
    (error) => /已重试一次仍未返回/.test(error.message)
  );
  assert.strictEqual(calls2, 2, '一直超时也只重试一次，不无限重试');

  // 3. 401 立刻返回：不重试，只调一次
  let calls3 = 0;
  const fetch401 = async () => { calls3++; return { ok: false, status: 401 }; };
  await assert.rejects(
    load(fetch401).requestModelJson('https://api.siliconflow.cn/v1', { method: 'POST' }),
    (error) => /API 返回 401/.test(error.message)
  );
  assert.strictEqual(calls3, 1, '401 不应重试');

  // 4. 网络错误：走“无法连接 API”分支，不重试
  let calls4 = 0;
  const fetchNetworkFail = async () => { calls4++; throw new TypeError('fetch failed'); };
  await assert.rejects(
    load(fetchNetworkFail).requestModelJson('https://api.siliconflow.cn/v1', { method: 'POST' }),
    (error) => /无法连接 API/.test(error.message)
  );
  assert.strictEqual(calls4, 1, '网络错误不应重试');

  // 5. 429 限速：文案要说明是限速/额度问题、提醒检查余额，且不重试
  let calls5 = 0;
  const fetch429 = async () => { calls5++; return { ok: false, status: 429 }; };
  await assert.rejects(
    load(fetch429).requestModelJson('https://api.siliconflow.cn/v1', { method: 'POST' }),
    (error) => /API 返回 429/.test(error.message) && /余额/.test(error.message)
  );
  assert.strictEqual(calls5, 1, '429 不应立即重试');

  // 6. content.js 的恢复逻辑：429 时等 5 分钟再试，其他错误仍 30 秒
  const content = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
  assert.ok(/\/429\//.test(content), '恢复逻辑要识别 429');
  assert.ok(content.indexOf('300000') !== -1, '429 时等待应为 5 分钟（300000 毫秒）');
  assert.ok(content.indexOf('"5 分钟"') !== -1, '429 时等待文案应为 5 分钟');
  assert.ok(content.indexOf('后刷新 X 并重试') !== -1, '恢复状态要写明刷新后重试');
  assert.ok(content.indexOf('}, waitMs);') !== -1, '恢复定时器要用算出来的等待时间');

  // 7. 不重试的调用：hung 住只调一次，报错文案不写“已重试一次”
  let calls7 = 0;
  const fetchHangNoRetry = (url, options) => { calls7++; return hangFetch(options.signal); };
  await assert.rejects(
    load(fetchHangNoRetry).requestModelJson('https://api.siliconflow.cn/v1', { method: 'POST' }, { retryOnTimeout: false }),
    (error) => /模型请求超时，已取消本次请求/.test(error.message) && !/已重试一次/.test(error.message)
  );
  assert.strictEqual(calls7, 1, '不重试的调用只应发一次请求');

  // 8. generateDraft 的重写是打磨步骤：45 秒、不重试，失败保留原草稿不报错
  assert.ok(bg.indexOf('const REWRITE_CALL = { timeoutMs: 45000, retryOnTimeout: false };') !== -1, '重写调用应为 45 秒、不重试');
  assert.ok(bg.indexOf('callOnce("【重写】上一条回复太像 AI 套话') !== -1, '套话重写仍在');
  assert.ok(bg.indexOf('callOnce("【重写】上一条回复超过了 60 字') !== -1, '超长重写仍在');
  assert.ok(bg.indexOf(', REWRITE_CALL);') !== -1, '重写调用要走快速失败的配置');
  const fallbackMarks = bg.split('} catch { /* 重写失败，保留原草稿 */ }').length - 1;
  assert.strictEqual(fallbackMarks, 2, '两处重写失败都要保留原草稿，不抛错');
  // 0.1.23：首轮仍用默认配置（90 秒、可重试）；读图被拒（400）才降级纯文字再试一次
  assert.ok(bg.indexOf('let first;') !== -1, '首轮生成仍用默认配置（90 秒、可重试）');
  assert.ok(bg.indexOf('first = await callOnce("");') !== -1, '首轮调用还在');
  assert.ok(bg.indexOf('imageSupported = false;') !== -1, '读图被拒才降级纯文字');

  console.log('timeout-check: ok');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
