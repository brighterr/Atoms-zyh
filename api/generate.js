import { checkHtml, generatedHtml } from '../lib/artifact.js';
import { endpoint, HttpError, jsonBody } from '../lib/http.js';

const instructions = `Implement the requested app directly with a brief internal plan. Choose a simple solution and avoid repeatedly comparing designs. Respond with ONE complete HTML5 document, beginning with <!doctype html> and ending with </html>. No commentary or code fences. Include the complete inline CSS and classic, inline JavaScript. Include a responsive viewport and an accessible mobile layout. All controls must do real work, with sensible empty states. Keep the document concise.
Run entirely inside an isolated browser iframe. No external URLs, CDNs, imports, API calls, browser dialogs, navigation, downloads or remote assets. Use inline SVG or CSS for visuals. Use ordinary synchronous localStorage.getItem and localStorage.setItem with JSON to persist all meaningful user data, restoring it on load. The sandbox supplies localStorage. Use textContent or DOM methods for user input.
Use the language of the user's request for the interface. If revising an app, return the entire revised document, retaining existing features, storage keys and data compatibility unless the user requests changes.`;

const windowMs = 10 * 60_000;
const clients = new Map();
let nextCleanup = 0;

function beginRequest(req, res) {
  const now = Date.now();
  if (now >= nextCleanup) {
    for (const [id, record] of clients) {
      if (!record.active && record.expires <= now) clients.delete(id);
    }
    nextCleanup = now + 60_000;
  }
  const id = (process.env.VERCEL && req.headers['x-vercel-forwarded-for']?.split(',')[0].trim())
    || req.socket?.remoteAddress || 'local';
  const record = clients.get(id) ?? { active: 0, count: 0, expires: 0 };
  if (record.expires <= now) {
    record.expires = now + windowMs;
    record.count = 0;
  }
  if (record.active >= 2 || record.count >= 12) {
    res.setHeader('Retry-After', record.active >= 2 ? '10' : Math.ceil((record.expires - now) / 1000));
    throw new HttpError(429, '生成请求较多，请稍后再试。');
  }
  record.active += 1;
  record.count += 1;
  clients.set(id, record);
  return () => { record.active -= 1; };
}

async function requestCode(messages, signal, key) {
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'deepseek-flash', thinking: { type: 'enabled' },
      reasoning_effort: 'max', max_tokens: 48000, messages }),
    signal
  });
  const data = await response.json().catch(() => {
    signal.throwIfAborted();
    return null;
  });
  if (!response.ok) {
    const message = typeof data?.error?.message === 'string' ? data.error.message : response.statusText;
    const detail = message.replaceAll(key, '[redacted]').replace(/sk-[\w-]+/gi, '[redacted]').slice(0, 320);
    throw new HttpError(response.status, `DeepSeek (${response.status}): ${detail}`);
  }
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === 'length') throw new HttpError(502, '模型输出达到长度上限，请缩小需求后重试。');
  if (choice?.finish_reason !== 'stop') throw new HttpError(502, 'DeepSeek 未能完成此次生成，请重试。');
  return choice.message?.content;
}

export default endpoint('POST', async (req, res) => {
  const { prompt, previousHtml } = await jsonBody(req);
  if (typeof prompt !== 'string' || !prompt.trim()) throw new HttpError(400, '请输入想要生成或修改的应用需求。');
  if ([...prompt].length > 12_000) throw new HttpError(400, '需求最多可包含 12000 个字符。');
  const messages = [{ role: 'system', content: instructions }];
  if (previousHtml != null && previousHtml !== '') {
    messages.push({ role: 'user', content: 'Here is the current version of the app:\n' + checkHtml(previousHtml) });
  }
  messages.push({ role: 'user', content: prompt.trim() });
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  if (!key) throw new HttpError(503, '服务端尚未配置 DeepSeek API Key。');
  const finish = beginRequest(req, res);
  try {
    const signal = AbortSignal.timeout(285_000);
    const first = await requestCode(messages, signal, key);
    try {
      return { html: generatedHtml(first), repaired: false };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      if (typeof first === 'string' && first.length) {
        messages.push({ role: 'assistant', content: first.slice(0, 400 * 1024) });
      }
      messages.push({ role: 'user', content: `Validation failed: ${error.message}\nCorrect the issue. Return one complete runnable HTML document for the original request.` });
      const second = await requestCode(messages, signal, key);
      return { html: generatedHtml(second), repaired: true };
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error.name === 'TimeoutError') throw new HttpError(504, 'DeepSeek 生成超时，请重试或缩小需求。');
    throw new HttpError(502, '连接 DeepSeek 失败，请稍后重试。');
  } finally {
    finish();
  }
});
