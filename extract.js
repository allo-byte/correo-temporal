'use strict';

function htmlToText(html) {
  return String(html || '')
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

const URL_RE = /https?:\/\/[^\s<>"'\\)\]]+/gi;

function findCode(subject, text) {
  const clean = `${subject}\n${text}`.replace(URL_RE, ' ');
  const ctx = /(?:code|c[oó]digo|otp|pin|verif\w*|clave|token|passcode)\D{0,40}?(\d{3}[ -]\d{3}|\d{4,8})(?!\d)/i;
  let m = clean.match(ctx);
  if (!m) {
    for (const re of [/(?<![\d.])(\d{6})(?![\d.])/, /(?<![\d.])(\d{8})(?![\d.])/, /(?<![\d.])(\d{5})(?![\d.])/, /(?<![\d.])(?!(?:19|20)\d\d)(\d{4})(?![\d.])/]) {
      m = clean.match(re);
      if (m) break;
    }
  }
  if (!m) return { found: false, code: null };
  const code = m[1].replace(/[ -]/g, '');
  return { found: true, code, length: code.length };
}

const VERIFY_RE = /verif|confirm|activat|validat|token|reset|magic|sign-?in|log-?in|auth|otp|code/i;
const SKIP_RE = /\.(png|jpe?g|gif|svg|webp|ico|css|js)(\?|$)/i;

function findLinks(text, html) {
  const found = [];
  const hrefs = String(html || '').matchAll(/href\s*=\s*["']([^"']+)["']/gi);
  for (const m of hrefs) found.push(m[1]);
  for (const m of String(text || '').matchAll(URL_RE)) found.push(m[0]);
  for (const m of String(html || '').matchAll(URL_RE)) found.push(m[0]);

  const seen = new Set();
  const links = [];
  for (let raw of found) {
    raw = raw.replace(/&amp;/g, '&').replace(/[.,;:!?]+$/, '');
    if (!/^https?:\/\//i.test(raw) || SKIP_RE.test(raw) || raw.length > 1500) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    links.push({ url: raw, isVerification: VERIFY_RE.test(raw) });
  }
  links.sort((a, b) => Number(b.isVerification) - Number(a.isVerification));
  return links.slice(0, 15);
}

function extract({ subject, text, html }) {
  const body = text && text.trim() ? text : htmlToText(html);
  return {
    text: body.slice(0, 20000),
    code: findCode(subject || '', body),
    links: findLinks(body, html),
  };
}

module.exports = { extract, htmlToText };
