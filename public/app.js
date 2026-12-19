(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const POLL_MS = 5000;

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
  };

  let mailbox = store.get('tm.current', null);
  let history = store.get('tm.history', []);
  let known = new Set();
  let firstLoad = true;
  let timer = null;
  let selectedId = null;
  let current = null; // detalle del mensaje mostrado
  const cache = new Map();

  // ---------- utilidades ----------
  let toastTimer;
  function toast(msg, kind) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'show' + (kind === 'err' ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = ''; }, 2600);
  }

  async function copy(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { /* nada */ }
      ta.remove();
      if (!ok) return toast('No se pudo copiar. Selecciona el texto y copialo a mano.', 'err');
    }
    toast(okMsg);
  }

  function fmtDate(raw) {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('es-PA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function setConn(ok) {
    $('conn').className = 'conn ' + (ok ? 'live' : 'offline');
  }

  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (mailbox) { headers['x-provider'] = mailbox.provider; headers['x-token'] = mailbox.token; }
    if (opts.body) headers['content-type'] = 'application/json';
    const res = await fetch(path, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || `Error ${res.status}`);
      err.status = res.status;
      err.detail = data.detail;
      throw err;
    }
    return data;
  }

  // ---------- render ----------
  function renderMailbox() {
    if (!mailbox) {
      $('address').textContent = 'Sin correo';
      $('copyAddress').disabled = true;
      $('providerInfo').textContent = '';
      return;
    }
    $('address').textContent = mailbox.address;
    $('copyAddress').disabled = false;
    $('providerInfo').textContent = `Proveedor: ${mailbox.label || mailbox.provider}. Se revisa solo cada 5 segundos.`;
  }

  function renderCode(msg) {
    const found = msg && msg.code && msg.code.found;
    $('code').textContent = found ? msg.code.code : '——';
    $('copyCode').disabled = !found;
    $('codeHint').textContent = !msg
      ? 'Esperando correo…'
      : found ? `Codigo de ${msg.code.length} digitos detectado.` : 'No se encontro un codigo en este mensaje.';

    const list = $('linkList');
    list.textContent = '';
    const links = (msg && msg.links) || [];
    $('links').hidden = links.length === 0;
    for (const link of links) {
      const li = document.createElement('li');
      const grow = document.createElement('div');
      grow.className = 'grow';
      const url = document.createElement('div');
      url.className = 'top';
      url.textContent = link.url;
      url.title = link.url;
      grow.appendChild(url);
      li.appendChild(grow);
      if (link.isVerification) {
        const b = document.createElement('span');
        b.className = 'badge';
        b.textContent = 'Verificacion';
        li.appendChild(b);
      }
      const c = document.createElement('button');
      c.className = 'small';
      c.textContent = 'Copiar';
      c.addEventListener('click', () => copy(link.url, 'Enlace copiado'));
      const o = document.createElement('button');
      o.className = 'small ghost';
      o.textContent = 'Abrir';
      o.addEventListener('click', () => window.open(link.url, '_blank', 'noopener,noreferrer'));
      li.append(c, o);
      list.appendChild(li);
    }
  }

  function renderDetail(msg) {
    $('detailCard').hidden = !msg;
    if (!msg) return;
    $('dSubject').textContent = msg.subject;
    $('dMeta').textContent = `De ${msg.from} · ${fmtDate(msg.date)}`;
    $('dBody').textContent = msg.text || '(sin contenido)';
  }

  function renderInbox(messages) {
    const ul = $('inbox');
    ul.textContent = '';
    $('empty').hidden = messages.length > 0;
    $('count').textContent = messages.length ? `(${messages.length})` : '';
    for (const m of messages) {
      const li = document.createElement('li');
      li.className = 'clickable' + (m.id === selectedId ? ' active' : '');
      const grow = document.createElement('div');
      grow.className = 'grow';
      const top = document.createElement('div');
      top.className = 'top';
      top.textContent = m.subject;
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = `${m.from} · ${fmtDate(m.date)}`;
      grow.append(top, sub);
      li.appendChild(grow);
      li.addEventListener('click', () => showMessage(m.id).catch((e) => toast(e.message, 'err')));
      ul.appendChild(li);
    }
  }

  function renderHistory() {
    const items = history.filter((h) => !mailbox || h.address !== mailbox.address);
    $('historyCard').hidden = items.length === 0;
    const ul = $('history');
    ul.textContent = '';
    for (const h of items) {
      const li = document.createElement('li');
      const grow = document.createElement('div');
      grow.className = 'grow';
      const top = document.createElement('div');
      top.className = 'top';
      top.textContent = h.address;
      grow.appendChild(top);
      const c = document.createElement('button');
      c.className = 'small ghost';
      c.textContent = 'Copiar';
      c.addEventListener('click', () => copy(h.address, 'Correo copiado'));
      const u = document.createElement('button');
      u.className = 'small';
      u.textContent = 'Usar';
      u.addEventListener('click', () => useMailbox(h));
      li.append(grow, c, u);
      ul.appendChild(li);
    }
  }

  // ---------- logica ----------
  async function showMessage(id) {
    let msg = cache.get(id);
    if (!msg) {
      msg = (await api(`/api/message/${encodeURIComponent(id)}`)).message;
      cache.set(id, msg);
    }
    selectedId = id;
    current = msg;
    renderCode(msg);
    renderDetail(msg);
    document.querySelectorAll('#inbox li').forEach((li) => li.classList.remove('active'));
    return msg;
  }

  function resetInbox() {
    known = new Set();
    firstLoad = true;
    selectedId = null;
    current = null;
    cache.clear();
    renderInbox([]);
    renderCode(null);
    renderDetail(null);
  }

  function stopPolling() { if (timer) { clearInterval(timer); timer = null; } }
  function startPolling() {
    stopPolling();
    poll();
    timer = setInterval(poll, POLL_MS);
  }

  async function poll() {
    if (!mailbox) return;
    try {
      const { messages } = await api('/api/messages');
      setConn(true);
      const newest = messages[0];
      const isNew = newest && !known.has(newest.id);
      renderInbox(messages);
      messages.forEach((m) => known.add(m.id));
      if (isNew) {
        try {
          await showMessage(newest.id);
          renderInbox(messages);
          if (!firstLoad) toast('Correo nuevo recibido');
        } catch (e) {
          known.delete(newest.id); // se reintenta en el siguiente ciclo
          toast(`No se pudo leer el mensaje: ${e.message}`, 'err');
        }
      }
      firstLoad = false;
    } catch (e) {
      setConn(false);
      if (e.status === 410) {
        stopPolling();
        toast('Este correo expiro. Genera uno nuevo.', 'err');
      } else if (e.status === 429) {
        toast('Muchas solicitudes. Reintentando…', 'err');
      }
    }
  }

  function remember(box) {
    history = [box, ...history.filter((h) => h.address !== box.address)].slice(0, 10);
    store.set('tm.history', history);
  }

  function setMailbox(box) {
    mailbox = box;
    store.set('tm.current', box);
    renderMailbox();
    resetInbox();
    renderHistory();
    startPolling();
  }

  function useMailbox(box) {
    if (mailbox) remember(mailbox);
    history = history.filter((h) => h.address !== box.address);
    store.set('tm.history', history);
    setMailbox(box);
    toast('Correo reactivado');
  }

  async function createMailbox() {
    const btn = $('newMail');
    btn.disabled = true;
    btn.textContent = 'Generando…';
    $('address').textContent = 'Generando…';
    try {
      const old = mailbox;
      mailbox = null; // la creacion no necesita credenciales
      const { mailbox: box } = await api('/api/new', { method: 'POST', body: JSON.stringify({ provider: $('provider').value }) });
      if (old) remember(old);
      setMailbox(box);
      toast('Correo generado');
    } catch (e) {
      mailbox = store.get('tm.current', null);
      renderMailbox();
      const extra = Array.isArray(e.detail) ? ` (${e.detail.join(' · ')})` : '';
      $('providerInfo').textContent = e.message + extra;
      toast('No se pudo generar el correo.', 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Nuevo correo';
    }
  }

  // ---------- eventos ----------
  $('copyAddress').addEventListener('click', () => mailbox && copy(mailbox.address, 'Correo copiado'));
  $('copyCode').addEventListener('click', () => current && current.code.found && copy(current.code.code, 'Codigo copiado'));
  $('newMail').addEventListener('click', createMailbox);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopPolling();
    else if (mailbox) startPolling();
  });

  $('diag').addEventListener('click', async () => {
    const btn = $('diag');
    const ul = $('diagList');
    btn.disabled = true;
    btn.textContent = 'Probando…';
    ul.textContent = '';
    try {
      const saved = mailbox;
      mailbox = null;
      const { results } = await api('/api/diag');
      mailbox = saved;
      for (const r of results) {
        const li = document.createElement('li');
        const grow = document.createElement('div');
        grow.className = 'grow';
        const top = document.createElement('div');
        top.className = 'top';
        top.textContent = `${r.ok ? 'OK' : 'FALLA'} · ${r.provider}`;
        const sub = document.createElement('div');
        sub.className = 'sub';
        sub.textContent = r.ok ? `dominio ${r.domain} · ${r.ms} ms` : `${r.error} · ${r.ms} ms`;
        grow.append(top, sub);
        li.appendChild(grow);
        ul.appendChild(li);
      }
    } catch (e) {
      mailbox = store.get('tm.current', null);
      toast(e.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Probar proveedores';
    }
  });

  // ---------- arranque ----------
  try { $('provider').value = localStorage.getItem('tm.provider') || ''; } catch { /* nada */ }
  $('provider').addEventListener('change', () => { try { localStorage.setItem('tm.provider', $('provider').value); } catch { /* nada */ } });
  renderHistory();
  if (mailbox && mailbox.address && mailbox.token) {
    renderMailbox();
    startPolling();
  } else {
    mailbox = null;
    createMailbox();
  }
})();
