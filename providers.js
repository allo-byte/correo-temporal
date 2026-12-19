'use strict';
const crypto = require('crypto');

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
      const active = domains.filter((d) => d.isActive !== false);
      if (!active.length) throw new Error('sin dominios disponibles');
      // Al azar: si un dominio esta bloqueado por una pagina, otro intento puede pasar.
      const dom = active[crypto.randomInt(active.length)];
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

const providers = {
  mailtm: hydra('mail.tm', process.env.MAILTM_BASE || 'https://api.mail.tm'),
  mailgw: hydra('mail.gw', process.env.MAILGW_BASE || 'https://api.mail.gw'),
};

module.exports = { providers, order: Object.keys(providers) };
