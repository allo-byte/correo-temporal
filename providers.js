'use strict';
const crypto = require('crypto');
const { htmlToText } = require('./extract');

const TIMEOUT = Number(process.env.REQUEST_TIMEOUT_MS) || 8000;
const rand = (n) => crypto.randomBytes(n).toString('hex').slice(0, n);

async function call(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    signal: AbortSignal.timeout(TIMEOUT),
    headers: {
      accept: 'application/json',
      'user-agent': 'Mozilla/5.0 (compatible; CorreoTemporal/1.0)',
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('respuesta no valida del proveedor');
  }
}

const post = (url, body, headers = {}) =>
  call(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

// mail.tm y mail.gw hablan exactamente la misma API.
function hydra(label, base) {
  const auth = (t) => ({ authorization: `Bearer ${t}` });
  const members = (d) => d['hydra:member'] || d.member || [];
  return {
    label,
    async create() {
      const domains = members(await call(`${base}/domains`));
      const dom = domains.find((d) => d.isActive !== false);
      if (!dom) throw new Error('sin dominios disponibles');
      let lastErr;
      for (let i = 0; i < 2; i++) {
        const address = `u${rand(10)}@${dom.domain}`;
        const password = rand(18);
        try {
          await post(`${base}/accounts`, { address, password });
          const t = await post(`${base}/token`, { address, password });
          if (!t || !t.token) throw new Error('sin token');
          return { address, token: t.token };
        } catch (e) {
          lastErr = e;
          if (e.status !== 422) break;
        }
      }
      throw lastErr;
    },
    async list(token) {
      const d = await call(`${base}/messages`, { headers: auth(token) });
      return members(d).map((m) => ({
        id: m.id,
        from: (m.from && m.from.address) || 'desconocido',
        subject: m.subject || '(sin asunto)',
        date: m.createdAt,
        preview: m.intro || '',
      }));
    },
    async read(token, id) {
      const m = await call(`${base}/messages/${id}`, { headers: auth(token) });
      return {
        from: (m.from && m.from.address) || 'desconocido',
        subject: m.subject || '(sin asunto)',
        date: m.createdAt,
        text: m.text || '',
        html: Array.isArray(m.html) ? m.html.join(' ') : m.html || '',
      };
    },
  };
}

function guerrilla(base) {
  const q = (p) => `${base}?${new URLSearchParams(p)}`;
  return {
    label: 'Guerrilla Mail',
    async create() {
      const d = await call(q({ f: 'get_email_address', lang: 'en', ip: '127.0.0.1', agent: 'CorreoTemporal' }));
      if (!d || !d.email_addr || !d.sid_token) throw new Error('respuesta incompleta');
      return { address: d.email_addr, token: d.sid_token };
    },
    async list(token) {
      const d = await call(q({ f: 'check_email', seq: '0', sid_token: token }));
      return (d.list || [])
        .filter((m) => m.mail_from !== 'no-reply@guerrillamail.com')
        .map((m) => ({
          id: String(m.mail_id),
          from: m.mail_from || 'desconocido',
          subject: m.mail_subject || '(sin asunto)',
          date: new Date(Number(m.mail_timestamp) * 1000).toISOString(),
          preview: m.mail_excerpt || '',
        }));
    },
    async read(token, id) {
      const m = await call(q({ f: 'fetch_email', email_id: id, sid_token: token }));
      return {
        from: m.mail_from || 'desconocido',
        subject: m.mail_subject || '(sin asunto)',
        date: new Date(Number(m.mail_timestamp) * 1000).toISOString(),
        text: htmlToText(m.mail_body),
        html: m.mail_body || '',
      };
    },
  };
}

const providers = {
  mailtm: hydra('mail.tm', process.env.MAILTM_BASE || 'https://api.mail.tm'),
  mailgw: hydra('mail.gw', process.env.MAILGW_BASE || 'https://api.mail.gw'),
  guerrilla: guerrilla(process.env.GUERRILLA_BASE || 'https://api.guerrillamail.com/ajax.php'),
};

module.exports = { providers, order: Object.keys(providers) };
