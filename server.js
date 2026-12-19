'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { providers, order } = require('./providers');
const { extract } = require('./extract');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const TOKEN_RE = /^[\w.\-]{8,1500}$/;

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY, ...headers });
  res.end(body);
}
const json = (res, status, obj) =>
  send(res, status, JSON.stringify(obj), {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });

// Limite sencillo por IP, en memoria.
const hits = new Map();
function limited(ip, bucket, max) {
  const key = `${bucket}|${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < 60000);
  if (recent.length >= max) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (!v.some((t) => now - t < 60000)) hits.delete(k);
}, 60000).unref();

const clientIp = (req) =>
  (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';

function readJson(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 2048) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function describe(e) {
  if (e.status) return `HTTP ${e.status}`;
  if (e.name === 'TimeoutError') return 'sin respuesta';
  return e.message || 'error';
}

async function handleApi(req, res, url) {
  const ip = clientIp(req);
  if (limited(ip, 'all', 180)) return json(res, 429, { ok: false, error: 'Demasiadas solicitudes. Espera un momento.' });

  if (req.method === 'POST' && url.pathname === '/api/new') {
    if (limited(ip, 'new', 8)) return json(res, 429, { ok: false, error: 'Has generado muchos correos seguidos. Espera un minuto.' });
    const body = await readJson(req);
    const names = Object.hasOwn(providers, body.provider) ? [body.provider] : order;
    const errors = [];
    for (const name of names) {
      try {
        const box = await providers[name].create();
        return json(res, 200, { ok: true, mailbox: { provider: name, label: providers[name].label, ...box } });
      } catch (e) {
        errors.push(`${providers[name].label}: ${describe(e)}`);
        console.error(`[new] ${name}:`, describe(e));
      }
    }
    return json(res, 502, {
      ok: false,
      error: 'Ningun proveedor pudo crear el correo ahora mismo. Intenta de nuevo en un minuto.',
      detail: errors,
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/diag') {
    if (limited(ip, 'diag', 3)) return json(res, 429, { ok: false, error: 'Espera un minuto para repetir el diagnostico.' });
    const results = await Promise.all(
      order.map(async (name) => {
        const t0 = Date.now();
        try {
          const box = await providers[name].create();
          return { provider: providers[name].label, ok: true, ms: Date.now() - t0, domain: box.address.split('@')[1] };
        } catch (e) {
          return { provider: providers[name].label, ok: false, ms: Date.now() - t0, error: describe(e) };
        }
      })
    );
    return json(res, 200, { ok: true, results });
  }

  const name = req.headers['x-provider'];
  const token = req.headers['x-token'] || '';
  if (!Object.hasOwn(providers, name) || !TOKEN_RE.test(token)) {
    return json(res, 400, { ok: false, error: 'No hay un correo activo.' });
  }
  const provider = providers[name];
  const fail = (label, e) => {
    console.error(`[${label}] ${name}:`, describe(e));
    const gone = e.status === 401 || e.status === 404;
    return json(res, gone ? 410 : 502, {
      ok: false,
      error: gone ? 'Este correo ya expiro. Genera uno nuevo.' : 'El proveedor no respondio. Se reintenta solo.',
      detail: describe(e),
    });
  };

  if (req.method === 'GET' && url.pathname === '/api/messages') {
    try {
      const messages = await provider.list(token);
      messages.sort((a, b) => new Date(b.date) - new Date(a.date));
      return json(res, 200, { ok: true, messages });
    } catch (e) {
      return fail('messages', e);
    }
  }

  const m = url.pathname.match(/^\/api\/message\/([\w-]{1,64})$/);
  if (req.method === 'GET' && m) {
    try {
      const raw = await provider.read(token, m[1]);
      const { text, code, links } = extract(raw);
      return json(res, 200, {
        ok: true,
        message: { id: m[1], from: raw.from, subject: raw.subject, date: raw.date, text, code, links },
      });
    } catch (e) {
      return fail('message', e);
    }
  }

  return json(res, 404, { ok: false, error: 'No encontrado.' });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Prohibido');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'No encontrado');
    send(res, 200, data, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
  });
}

http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/health') return send(res, 200, 'ok');
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      return serveStatic(req, res, url);
    } catch (e) {
      console.error('Error:', e);
      if (!res.headersSent) json(res, 500, { ok: false, error: 'Error interno.' });
    }
  })
  .listen(PORT, () => console.log(`Correo temporal en http://localhost:${PORT}`));
