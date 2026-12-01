import { Script } from 'node:vm';
import { HttpError } from './http.js';

const MAX_HTML_BYTES = 400 * 1024;

export function checkHtml(html, status = 400) {
  if (typeof html !== 'string' || !html.trim()) throw new HttpError(status, '缺少应用网页代码。');
  if (Buffer.byteLength(html) > MAX_HTML_BYTES) throw new HttpError(status, '生成的应用超过大小限制。');
  if (!/^\s*(?:<!doctype\s+html\s*>\s*)?(?:<!--[\s\S]*?-->\s*)*<html(?=[\s>])/i.test(html) || !/<\/html\s*>\s*$/i.test(html) ||
      !/<body\b/i.test(html) || !/<\/body\s*>/i.test(html)) {
    throw new HttpError(status, '应用网页不完整，请重新生成。');
  }
  return html;
}

export function generatedHtml(content) {
  const cleaned = typeof content === 'string' ? content.trim() : '';
  const fenced = cleaned.match(/```(?:html)?[^\S\n]*\r?\n([\s\S]*?)\n[ \t]*```/i);
  const source = fenced && /<html(?=[\s>])/i.test(fenced[1]) ? fenced[1] : cleaned;
  const start = source.search(/<!doctype\s+html\s*>\s*(?:<!--[\s\S]*?-->\s*)*<html(?=[\s>])/i);
  const htmlStart = start >= 0 ? start : source.search(/<html(?=[\s>])/i);
  const candidate = source.slice(Math.max(0, htmlStart));
  // Ignore HTML end-tag literals inside scripts, styles, textareas and comments.
  const tokens = /<!--[\s\S]*?-->|<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/html\s*>/gi;
  let document = candidate;
  for (const token of candidate.matchAll(tokens)) {
    if (/^<\/html/i.test(token[0])) {
      document = candidate.slice(0, token.index + token[0].length);
      break;
    }
  }
  const html = checkHtml(document, 502);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  const classicScripts = scripts.filter(([, attrs]) => {
    const type = /\btype\s*=\s*["']?([^\s"'>]+)/i.exec(attrs)?.[1];
    return !type || /^(text|application)\/javascript$/i.test(type);
  });
  if (!classicScripts.some(([, , source]) => source.trim())) throw new HttpError(502, '模型未返回应用的交互代码，请重新生成。');
  for (const [index, [, , source]] of classicScripts.entries()) {
    try {
      new Script(source);
    } catch (error) {
      throw new HttpError(502, `第 ${index + 1} 个脚本包含语法错误：${error.message.slice(0, 160)}`);
    }
  }
  return html;
}
