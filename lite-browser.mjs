// lite-browser.mjs — "Lite" phone mode for the PC browser.
//
// Instead of streaming JPEG video of the PC's Chrome over the tunnel, this reads the page
// structure (text, links, buttons, form fields) over CDP and ships a few KB of JSON to the phone.
// The phone renders it with native controls, so typing is instant and local; an action
// (fill fields + tap a button) is one round trip that returns the next page snapshot.
// A single low-quality screenshot is still available on demand for visual-only content.
//
// Zero dependencies. Never logs field values.

const SNAPSHOT_MAX_ITEMS = 600;
const SNAPSHOT_MAX_TEXT = 60000;

// ---------------------------------------------------------------------------------------------
// In-page code (stringified and evaluated in the tab). Keeps refs to elements in
// window.__ashLite.els so actions can resolve ids even inside shadow roots / same-origin iframes.
// ---------------------------------------------------------------------------------------------
function __ashLiteSnapshot(maxItems, maxText) {
  const S = (window.__ashLite = window.__ashLite || { els: [], gen: 0 });
  S.gen++;
  S.els = [];
  const items = [];
  let textBudget = maxText;
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const reg = (el) => {
    S.els.push(el);
    return S.els.length - 1;
  };
  const visible = (el) => {
    try {
      if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    } catch {}
    const r = el.getBoundingClientRect();
    return r.width >= 2 && r.height >= 2;
  };
  const push = (it) => {
    if (items.length >= maxItems) return false;
    if (it.t) {
      if (textBudget <= 0) return false;
      textBudget -= it.t.length;
    }
    items.push(it);
    return true;
  };
  const labelFor = (el, doc) => {
    if (el.id) {
      try {
        const l = doc.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (l && norm(l.innerText)) return norm(l.innerText);
      } catch {}
    }
    const wrap = el.closest('label');
    if (wrap) {
      const c = wrap.cloneNode(true);
      c.querySelectorAll('input,textarea,select').forEach((n) => n.remove());
      if (norm(c.innerText)) return norm(c.innerText);
    }
    const aria = norm(el.getAttribute('aria-label'));
    if (aria) return aria;
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\s+/).map((id) => norm(doc.getElementById(id)?.innerText)).filter(Boolean).join(' ');
      if (t) return t;
    }
    return norm(el.placeholder || el.title || el.name || '');
  };
  const autoFor = (el, label) => {
    const ac = norm(el.getAttribute('autocomplete'));
    if (ac && ac !== 'off' && ac !== 'on') return ac;
    const t = (el.type || '').toLowerCase();
    const hint = (el.name + ' ' + el.id + ' ' + label + ' ' + (el.placeholder || '')).toLowerCase();
    if (t === 'password') return /new|confirm|repeat/.test(hint) ? 'new-password' : 'current-password';
    if (/otp|2fa|one.?time|verification code|security code/.test(hint)) return 'one-time-code';
    if (t === 'email' || /e-?mail/.test(hint)) return 'email';
    if (/user ?name|login|account|identifier/.test(hint)) return 'username';
    if (t === 'tel' || /phone|mobile/.test(hint)) return 'tel';
    return '';
  };
  const BLOCK_SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'HEAD', 'META', 'LINK']);
  const isButtonLike = (el) => {
    const tag = el.tagName;
    if (tag === 'BUTTON' || tag === 'SUMMARY') return true;
    if (tag === 'INPUT' && /^(submit|button|reset|image)$/i.test(el.type)) return true;
    const role = el.getAttribute('role');
    if (role && /^(button|tab|menuitem|option|switch|link|checkbox|radio)$/.test(role)) return true;
    return false;
  };
  const isField = (el) => {
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') return !/^(hidden|submit|button|reset|image)$/i.test(el.type);
    return el.isContentEditable && el.getAttribute('contenteditable') !== null;
  };

  let scanned = 0;
  const walk = (root, doc, frameDepth) => {
    for (let node = root.firstChild; node; node = node.nextSibling) {
      if (items.length >= maxItems || textBudget <= 0 || scanned > 15000) return;
      if (node.nodeType === 3) {
        const t = norm(node.nodeValue);
        // Label text is already shown on its field
        const lbl = node.parentElement && node.parentElement.closest('label');
        if (lbl && lbl.control) continue;
        if (t.length > 1 || /[\w]/.test(t)) {
          const last = items[items.length - 1];
          if (last && last.k === 'p' && last._p === node.parentNode) last.t += ' ' + t;
          else push({ k: 'p', t, _p: node.parentNode });
        }
        continue;
      }
      if (node.nodeType !== 1) continue;
      const el = node;
      scanned++;
      const tag = el.tagName;
      if (BLOCK_SKIP.has(tag)) continue;
      if (el.getAttribute('aria-hidden') === 'true') continue;
      if (!visible(el)) {
        // display:contents and some custom elements report no box but have visible children.
        // So does a zero-size wrapper (e.g. a <form>) whose fields are positioned on their own:
        // keep walking into it unless CSS hides it or clips its overflow.
        const cs = getComputedStyle(el);
        const hidden = cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0;
        const clips = /hidden|clip/.test(cs.overflow);
        const wrapper = cs.display === 'contents' || el.shadowRoot || (!hidden && !clips && el.firstElementChild);
        if (!wrapper) continue;
        // A box-less wrapper is never an item itself: only look inside it.
        if (el.shadowRoot) walk(el.shadowRoot, doc, frameDepth);
        walk(el, doc, frameDepth);
        continue;
      }

      if (tag === 'IFRAME' || tag === 'FRAME') {
        let inner = null;
        try { inner = el.contentDocument; } catch {}
        if (inner && inner.body && frameDepth < 3) {
          walk(inner.body, inner, frameDepth + 1);
        } else {
          const r = el.getBoundingClientRect();
          if (r.width > 40 && r.height > 30) {
            let host = '';
            try { host = new URL(el.src, location.href).hostname; } catch {}
            push({ k: 'frame', id: reg(el), t: norm(el.title) || host || 'Embedded content', host });
          }
        }
        continue;
      }

      if (isField(el)) {
        const type = tag === 'TEXTAREA' ? 'textarea' : tag === 'SELECT' ? 'select' : el.isContentEditable && tag !== 'INPUT' ? 'textarea' : (el.type || 'text').toLowerCase();
        const nameId = (el.name + ' ' + el.id).toLowerCase();
        if (/recaptcha|hcaptcha|turnstile|honeypot/.test(nameId)) continue;
        const label = labelFor(el, doc).slice(0, 100);
        const it = {
          k: 'in',
          id: reg(el),
          type,
          label,
          ph: (el.placeholder || '').slice(0, 100),
          ac: autoFor(el, label),
          req: !!el.required,
          ro: !!el.readOnly
        };
        if (type === 'checkbox' || type === 'radio') {
          it.checked = !!el.checked;
          it.group = el.name || '';
        } else if (type === 'select') {
          it.val = el.value;
          it.opts = Array.from(el.options).slice(0, 200).map((o) => [o.value, norm(o.text).slice(0, 80)]);
        } else if (type !== 'file') {
          // Passwords included on purpose: the owner wants a filled-in login to show on the phone
          // too. This only travels to a paired phone (the /api/hub/lite routes require pairing).
          it.val = String(el.isContentEditable && tag !== 'INPUT' ? el.innerText : el.value || '').slice(0, 2000);
          // Chrome hides an autofilled password from the page until someone interacts with it,
          // so the value reads empty here even though Chrome will submit it. Flag it for the phone.
          if (!it.val) { try { if (el.matches(':autofill') || el.matches(':-webkit-autofill')) it.af = 1; } catch (e) {} }
        }
        if (el.maxLength > 0) it.max = el.maxLength;
        if (el.inputMode) it.im = el.inputMode;
        push(it);
        continue;
      }

      if (tag === 'A' && el.hasAttribute('href') && !isButtonLike(el)) {
        const t = norm(el.innerText || el.getAttribute('aria-label') || el.title || el.querySelector('img')?.alt).slice(0, 160);
        if (t) {
          push({ k: 'a', id: reg(el), t, href: el.href.slice(0, 300) });
          continue;
        }
      }
      if (isButtonLike(el)) {
        const t = norm(el.innerText || el.value || el.getAttribute('aria-label') || el.title || el.querySelector('img')?.alt).slice(0, 120);
        if (t) {
          const it = { k: 'btn', id: reg(el), t };
          const role = el.getAttribute('role');
          if (role && role !== 'button') it.role = role;
          if (el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true') it.on = true;
          if (el.type === 'submit' || (tag === 'BUTTON' && !el.getAttribute('type') && el.form)) it.submit = true;
          push(it);
          continue;
        }
      }
      if (/^H[1-6]$/.test(tag)) {
        const t = norm(el.innerText).slice(0, 200);
        if (t) push({ k: 'h', lvl: Number(tag[1]), t });
        continue;
      }
      if (tag === 'IMG') {
        const alt = norm(el.alt);
        const r = el.getBoundingClientRect();
        if (alt && r.width > 60 && r.height > 40) push({ k: 'img', t: alt.slice(0, 120) });
        continue;
      }
      if (tag === 'HR') { push({ k: 'hr' }); continue; }
      if (tag === 'BR') continue;
      // Clickable divs (onclick handlers / cursor:pointer with short text) — common in SPAs
      if ((el.onclick || el.getAttribute('onclick') || el.tabIndex === 0) && !el.querySelector('a,button,input,select,textarea,[role="button"]')) {
        const t = norm(el.innerText).slice(0, 120);
        if (t && t.length < 120) {
          push({ k: 'btn', id: reg(el), t });
          continue;
        }
      }
      if (el.shadowRoot) walk(el.shadowRoot, doc, frameDepth);
      walk(el, doc, frameDepth);
    }
  };
  if (document.body) walk(document.body, document, 0);

  // Merge tiny adjacent paragraph fragments, drop internal markers
  const out = [];
  for (const it of items) {
    delete it._p;
    const prev = out[out.length - 1];
    if (it.k === 'p' && prev && prev.k === 'p' && (prev.t.length < 40 || it.t.length < 25) && prev.t.length + it.t.length < 400) {
      prev.t += ' ' + it.t;
      continue;
    }
    out.push(it);
  }
  const de = document.scrollingElement || document.documentElement;
  return {
    url: location.href,
    title: document.title || '',
    gen: S.gen,
    truncated: items.length >= maxItems || textBudget <= 0,
    scroll: { y: Math.round(de.scrollTop), h: Math.round(de.scrollHeight), vh: window.innerHeight },
    focusId: S.els.indexOf(document.activeElement),
    items: out
  };
}

// Resolve an element by id and return its viewport-centre coordinates (accounting for iframe offsets).
function __ashLitePrep(id, gen) {
  const S = window.__ashLite;
  if (!S || S.gen !== gen) return { ok: false, stale: true };
  const el = S.els[id];
  if (!el || !el.isConnected) return { ok: false, stale: true };
  try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
  const r = el.getBoundingClientRect();
  let x = r.left + r.width / 2;
  let y = r.top + r.height / 2;
  let win = el.ownerDocument.defaultView;
  while (win && win !== window && win.frameElement) {
    const fr = win.frameElement.getBoundingClientRect();
    x += fr.left;
    y += fr.top;
    win = win.parent;
  }
  const onScreen = r.width > 0 && r.height > 0 && x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight;
  return { ok: true, x, y, onScreen, tag: el.tagName, type: (el.type || '').toLowerCase(), editable: !!el.isContentEditable };
}

// Resolves when the DOM has been quiet for quietMs (or maxMs passes).
function __ashLiteSettle(quietMs, maxMs) {
  return new Promise((resolve) => {
    let t;
    const start = Date.now();
    const done = () => {
      try { mo.disconnect(); } catch {}
      resolve({ ready: document.readyState, ms: Date.now() - start });
    };
    const mo = new MutationObserver(() => {
      clearTimeout(t);
      t = setTimeout(done, quietMs);
    });
    try { mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); } catch {}
    t = setTimeout(done, quietMs);
    setTimeout(done, maxMs);
  });
}

// ---------------------------------------------------------------------------------------------
// Node side
// ---------------------------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function openCdp(wsUrl, openTimeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    let closed = false;
    const pending = new Map();
    const openTimer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('CDP open timed out'));
    }, openTimeoutMs);
    const failAll = (err) => {
      closed = true;
      for (const p of pending.values()) {
        clearTimeout(p.t);
        p.reject(err);
      }
      pending.clear();
    };
    const send = (method, params = {}, timeoutMs = 6000) => {
      if (closed || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP socket not open'));
      return new Promise((res, rej) => {
        const id = nextId++;
        const t = setTimeout(() => {
          pending.delete(id);
          rej(new Error(`CDP ${method} timed out`));
        }, timeoutMs);
        pending.set(id, { resolve: res, reject: rej, t });
        try {
          ws.send(JSON.stringify({ id, method, params }));
        } catch (err) {
          clearTimeout(t);
          pending.delete(id);
          rej(err);
        }
      });
    };
    ws.addEventListener('open', () => {
      clearTimeout(openTimer);
      resolve({
        send,
        close: () => {
          if (closed) return;
          failAll(new Error('CDP closed'));
          try { ws.close(); } catch {}
        },
        isOpen: () => !closed && ws.readyState === WebSocket.OPEN
      });
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(p.t);
        if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'));
        else p.resolve(msg.result || {});
      }
    });
    ws.addEventListener('error', () => {
      clearTimeout(openTimer);
      failAll(new Error('CDP WebSocket error'));
      reject(new Error('CDP WebSocket error'));
    });
    ws.addEventListener('close', () => {
      clearTimeout(openTimer);
      failAll(new Error('CDP WebSocket closed'));
    });
  });
}

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 }
};

export function createLiteBrowser({ cdpUrl }) {
  const pool = new Map(); // tabId -> { conn, timer }
  const lastHash = new Map(); // tabId -> hash of last snapshot

  async function listTabs() {
    const res = await fetch(`${cdpUrl}/json/list`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`Chrome CDP HTTP ${res.status}`);
    const targets = await res.json();
    return (Array.isArray(targets) ? targets : [])
      .filter((t) => t && t.type === 'page' && t.webSocketDebuggerUrl)
      .map((t) => ({
        id: t.id,
        url: t.url,
        title: t.title,
        ws: t.webSocketDebuggerUrl,
        internal: /^(chrome|chrome-extension|edge|devtools|about):/.test(t.url || '')
      }));
  }

  async function pickTab(tabId) {
    const tabs = await listTabs();
    if (!tabs.length) throw new Error('No browser tab is open on the PC (is Chrome running with remote debugging?)');
    if (tabId) {
      const t = tabs.find((x) => x.id === tabId);
      if (t) return t;
    }
    return tabs.find((t) => !t.internal) || tabs[0];
  }

  async function conn(tab) {
    let entry = pool.get(tab.id);
    if (!entry || !entry.conn.isOpen()) {
      try { entry?.conn.close(); } catch {}
      entry = { conn: await openCdp(tab.ws), timer: null };
      pool.set(tab.id, entry);
    }
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      try { entry.conn.close(); } catch {}
      pool.delete(tab.id);
    }, 60000);
    return entry.conn;
  }

  async function evalIn(c, fn, args = [], { timeoutMs = 6000, awaitPromise = false } = {}) {
    const expression = `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`;
    const r = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }, timeoutMs);
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text || 'Page script error');
    return r?.result?.value;
  }

  async function settle(c, { quietMs = 300, maxMs = 3500 } = {}) {
    // Survives navigations: a destroyed execution context just means "try again on the new page".
    const deadline = Date.now() + maxMs + 2500;
    while (Date.now() < deadline) {
      try {
        const r = await evalIn(c, __ashLiteSettle, [quietMs, maxMs], { timeoutMs: maxMs + 1500, awaitPromise: true });
        if (!r || r.ready !== 'loading') return;
      } catch {}
      await sleep(250);
    }
  }

  function hashOf(snap) {
    const s = JSON.stringify([snap.url, snap.title, snap.items]);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36) + ':' + s.length.toString(36);
  }

  async function snapshot({ tabId, since } = {}) {
    const tab = await pickTab(tabId);
    const c = await conn(tab);
    let snap;
    for (let i = 0; i < 3; i++) {
      try {
        snap = await evalIn(c, __ashLiteSnapshot, [SNAPSHOT_MAX_ITEMS, SNAPSHOT_MAX_TEXT], { timeoutMs: 8000 });
        break;
      } catch (e) {
        if (i === 2) throw e;
        await sleep(300);
      }
    }
    const hash = hashOf(snap);
    lastHash.set(tab.id, hash);
    if (since && since === hash) return { ok: true, same: true, hash, tabId: tab.id, gen: snap.gen };
    return { ok: true, tabId: tab.id, hash, ...snap };
  }

  async function mouseClick(c, x, y, { count = 1, button = 'left' } = {}) {
    await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
    for (let n = 1; n <= count; n++) {
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'right' ? 2 : 1, clickCount: n });
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: n });
    }
  }

  // fx/fy are fractions of the visible page (what the phone's screen picture shows).
  async function toPagePoint(c, fx, fy) {
    const vp = await evalIn(c, () => ({ w: window.innerWidth, h: window.innerHeight }));
    return {
      x: Math.max(0, Math.min(1, Number(fx) || 0)) * vp.w,
      y: Math.max(0, Math.min(1, Number(fy) || 0)) * vp.h
    };
  }

  // Trackpad-style screen control: quick, no page snapshot afterwards.
  async function pointer(body = {}) {
    const tab = await pickTab(body.tabId);
    const c = await conn(tab);
    const { x, y } = await toPagePoint(c, body.fx, body.fy);
    switch (body.type) {
      case 'move':
        await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
        break;
      case 'click': {
        const button = body.button === 'right' ? 'right' : 'left';
        if (body.second) {
          // Second tap of a double-tap: the first click was already sent, so add only the
          // press/release that carries clickCount 2 (that's what fires dblclick).
          await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: 1, clickCount: 2 });
          await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 2 });
        } else {
          await mouseClick(c, x, y, { button });
        }
        break;
      }
      case 'wheel':
        await c.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel', x, y, button: 'none',
          deltaX: Math.max(-3000, Math.min(3000, Number(body.dx) || 0)),
          deltaY: Math.max(-3000, Math.min(3000, Number(body.dy) || 0))
        });
        break;
      case 'text':
        if (body.text) await c.send('Input.insertText', { text: String(body.text).slice(0, 2000) });
        break;
      case 'key':
        await pressKey(c, String(body.key));
        break;
      default:
        throw new Error(`Unknown pointer action: ${body.type}`);
    }
    return { ok: true, tabId: tab.id };
  }

  async function pressKey(c, name) {
    const k = KEYS[name];
    if (!k) throw new Error(`Unsupported key: ${name}`);
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode };
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  async function clickId(c, id, gen) {
    const p = await evalIn(c, __ashLitePrep, [id, gen]);
    if (!p?.ok) throw Object.assign(new Error('That item changed on the page — refreshed.'), { stale: true });
    if (p.onScreen) await mouseClick(c, p.x, p.y);
    else {
      await evalIn(c, (i) => window.__ashLite.els[i].click(), [id]);
    }
  }

  async function fillId(c, id, gen, value) {
    const p = await evalIn(c, __ashLitePrep, [id, gen]);
    if (!p?.ok) throw Object.assign(new Error('A field changed on the page — refreshed.'), { stale: true });
    if (p.type === 'checkbox' || p.type === 'radio') {
      const cur = await evalIn(c, (i) => !!window.__ashLite.els[i].checked, [id]);
      if (cur !== !!value) {
        if (p.onScreen) await mouseClick(c, p.x, p.y);
        else await evalIn(c, (i) => window.__ashLite.els[i].click(), [id]);
      }
      return;
    }
    if (p.tag === 'SELECT') {
      await evalIn(c, (i, v) => {
        const el = window.__ashLite.els[i];
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, [id, String(value ?? '')]);
      return;
    }
    // Text: focus with a real click (sites listen for it), clear, then type with trusted input events.
    if (p.onScreen) await mouseClick(c, p.x, p.y);
    await evalIn(c, (i) => {
      const el = window.__ashLite.els[i];
      el.focus();
      if (el.isContentEditable && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') {
        const r = document.createRange();
        r.selectNodeContents(el);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
      } else if (typeof el.select === 'function') {
        el.select();
      }
    }, [id]);
    const v = String(value ?? '');
    if (v) await c.send('Input.insertText', { text: v });
    else await pressKey(c, 'Backspace');
    // Safety net for frameworks that ignore insertText on some inputs
    await evalIn(c, (i, val) => {
      const el = window.__ashLite.els[i];
      if (el.isContentEditable || el.value === val) return;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter ? setter.call(el, val) : (el.value = val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, [id, v]);
  }

  function normalizeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) throw new Error('Empty URL');
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return s;
    if (/^[^\s]+\.[^\s]+$/.test(s)) return `https://${s}`;
    return `https://www.google.com/search?q=${encodeURIComponent(s)}`;
  }

  // One request does everything the user queued on the phone, then returns the new page.
  async function act(body = {}) {
    const tab = await pickTab(body.tabId);
    const c = await conn(tab);
    const gen = Number(body.gen);
    let note = '';
    try {
      switch (body.type) {
        case 'navigate':
          await c.send('Page.navigate', { url: normalizeUrl(body.url) }, 10000);
          break;
        case 'back':
        case 'forward': {
          const h = await c.send('Page.getNavigationHistory');
          const idx = h.currentIndex + (body.type === 'back' ? -1 : 1);
          if (h.entries?.[idx]) await c.send('Page.navigateToHistoryEntry', { entryId: h.entries[idx].id });
          break;
        }
        case 'reload':
          await c.send('Page.reload', {});
          break;
        case 'key':
          await pressKey(c, String(body.key));
          break;
        case 'scroll': {
          const dir = body.dir === 'up' ? -1 : body.dir === 'top' ? -1e6 : 1;
          await evalIn(c, (d) => {
            const de = document.scrollingElement || document.documentElement;
            if (Math.abs(d) > 1000) de.scrollTop = 0;
            else window.scrollBy(0, d * window.innerHeight * 1.5);
          }, [dir]);
          break;
        }
        case 'tap': {
          // Tap on the screenshot: x/y are fractions of the viewport.
          const vp = await evalIn(c, () => ({ w: window.innerWidth, h: window.innerHeight }));
          const x = Math.max(0, Math.min(1, Number(body.fx))) * vp.w;
          const y = Math.max(0, Math.min(1, Number(body.fy))) * vp.h;
          await mouseClick(c, x, y);
          break;
        }
        case 'type':
          // Free typing into whatever is focused (used after tapping the screenshot).
          if (body.text) await c.send('Input.insertText', { text: String(body.text) });
          if (body.enter) await pressKey(c, 'Enter');
          break;
        case 'submit':
        case 'click':
        case 'fill': {
          const fields = Array.isArray(body.fields) ? body.fields.slice(0, 40) : [];
          for (const f of fields) await fillId(c, Number(f.id), gen, f.value);
          if (Number.isInteger(body.clickId)) await clickId(c, body.clickId, gen);
          else if (body.enter) await pressKey(c, 'Enter');
          break;
        }
        default:
          throw new Error(`Unknown action: ${body.type}`);
      }
    } catch (e) {
      if (!e.stale) throw e;
      note = e.message;
    }
    if (body.type !== 'scroll') await settle(c);
    const snap = await snapshot({ tabId: tab.id });
    return note ? { ...snap, note } : snap;
  }

  async function screenshot({ tabId, quality = 55, width = 0 } = {}) {
    const tab = await pickTab(tabId);
    const c = await conn(tab);
    const params = { format: 'jpeg', quality: Math.max(20, Math.min(90, quality)) };
    // Optional downscale to the phone's width: far fewer bytes per frame over the tunnel.
    const w = Math.max(0, Math.min(2000, Number(width) || 0));
    if (w) {
      const vp = await evalIn(c, () => ({ w: window.innerWidth, h: window.innerHeight }));
      if (vp.w > w) params.clip = { x: 0, y: 0, width: vp.w, height: vp.h, scale: w / vp.w };
    }
    const r = await c.send('Page.captureScreenshot', params, 10000);
    return Buffer.from(r.data, 'base64');
  }

  async function newTab(url) {
    const target = url ? normalizeUrl(url) : 'about:blank';
    const res = await fetch(`${cdpUrl}/json/new?${encodeURIComponent(target)}`, { method: 'PUT', signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`Could not open tab (HTTP ${res.status})`);
    const t = await res.json();
    return { id: t.id };
  }

  async function activateTab(tabId) {
    await fetch(`${cdpUrl}/json/activate/${encodeURIComponent(tabId)}`, { signal: AbortSignal.timeout(3000) });
  }

  return {
    async tabs() {
      return (await listTabs()).filter((t) => !t.internal).map(({ id, url, title }) => ({ id, url, title }));
    },
    snapshot,
    act,
    pointer,
    screenshot,
    newTab,
    activateTab
  };
}

// Exported for tests
export const __inPage = { __ashLiteSnapshot, __ashLitePrep, __ashLiteSettle };
