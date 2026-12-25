// hub-overlay.js — Calm-by-Default AI Studio Hub Drawer + Cloudflare-Proof Live Event Stream
(() => {
  if (window.__AI_STUDIO_HUB_OVERLAY__) return;
  window.__AI_STUDIO_HUB_OVERLAY__ = true;

  // ---------------------------------------------------------------------------
  // 0. Cloudflare-Proof JSON-Polled EventSource for /api/events
  //    Cloudflare Quick Tunnels buffer chunked text/event-stream responses in
  //    128KB blocks and cancel idle HTTP/2 streams on mobile. By routing
  //    /api/events through fast 800ms JSON polling (/api/hub/events-poll),
  //    every runtime, tool, and message frame arrives on mobile in real time!
  // ---------------------------------------------------------------------------
  const origFetch = window.fetch.bind(window);
  const NativeEventSource = window.EventSource;
  const activeEventSources = new Set();
  const runtimeVersion = document.currentScript?.dataset.hubRuntime || '0.1.165';
  const isPreview = document.currentScript?.dataset.hubPreview === 'true';
  const hubTitle = isPreview ? 'AI Studio Hub Preview' : 'AI Studio Hub';
  const legacyLayout = runtimeVersion === '0.1.165';
  const patchedModules = legacyLayout ? [
    ['/assets/App-CZ0Jr5zI.js', 'hub-layout-2'],
    ['/assets/BrowserPanel-BR0i_LEz.js', 'hub-input-1']
  ] : runtimeVersion === '0.1.215' ? [
    ['/assets/LiveDesktop-D-IzezDN.js', 'hub-input-1']
  ] : runtimeVersion === '0.1.201' ? [
    ['/assets/LiveDesktop-CjMvuZ6A.js', 'hub-input-1']
  ] : [];
  if (patchedModules.length) {
    const imports = {};
    for (const [url, revision] of patchedModules) {
      imports[url] = url + '?' + revision;
      if (legacyLayout) imports[url + '?mobilebrowser-20261124e'] = imports[url];
    }
    const modules = document.createElement('script');
    modules.type = 'importmap';
    modules.textContent = JSON.stringify({ imports });
    document.head.append(modules);
  }
  function brandTitle() {
    const title = document.querySelector('title');
    if (!title) return;
    const brand = () => {
      const branded = title.textContent.replace(/(?:Open)?MausBot/g, hubTitle);
      if (branded !== title.textContent) title.textContent = branded;
    };
    new MutationObserver(brand).observe(title, { childList: true, characterData: true, subtree: true });
    brand();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', brandTitle, { once: true });
  } else brandTitle();
  let onLiveBotEvent = null;

  class HubPolledEventSource {
    constructor(url) {
      this.url = url;
      this.readyState = 0; // CONNECTING
      this.onopen = null;
      this.onerror = null;
      this.onmessage = null;
      this._closed = false;
      this._seq = null;
      this._timer = null;
      this._inFlight = false;
      this._consecutiveFailures = 0;
      activeEventSources.add(this);
      this._start();
    }

    async _poll() {
      if (this._closed || this._inFlight) return;
      if (document.hidden) return;
      this._inFlight = true;
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const abortTimer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch {} }, 8000) : null;
      try {
        const q = this._seq === null ? '' : `?since=${this._seq}`;
        const res = await origFetch(`/api/hub/events-poll${q}`, {
          cache: 'no-store',
          credentials: 'include',
          ...(ctrl ? { signal: ctrl.signal } : {})
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const payload = await res.json();
        if (this._closed) return;
        this._consecutiveFailures = 0;

        if (this.readyState === 0) {
          this.readyState = 1; // OPEN
          if (typeof this.onopen === 'function') {
            this.onopen(new Event('open'));
          }
        }

        this._seq = payload.seq;
        const events = payload.events || [];
        if (events.length > 0) {
          let hasBotEv = false;
          for (const ev of events) {
            if (this._closed) return;
            const dStr = String(ev.data || '');
            if (
              dStr.includes('"bot"') ||
              dStr.includes('"runtime"') ||
              dStr.includes('"modelSelection"') ||
              dStr.includes('"message"') ||
              dStr.includes('"activity"') ||
              dStr.includes('"busy"')
            ) {
              hasBotEv = true;
            }
            if (typeof this.onmessage === 'function') {
              this.onmessage({ data: ev.data, lastEventId: ev.id || '' });
            }
          }
          if (hasBotEv && typeof onLiveBotEvent === 'function') {
            onLiveBotEvent(false);
          }
        } else if (typeof this.onmessage === 'function') {
          // Keep OpenMausBot's 40s stale timer alive
          this.onmessage({ data: '{"kind":"ping"}', lastEventId: '' });
        }
      } catch {
        this._consecutiveFailures += 1;
        // Tolerate brief mobile hiccups (1-2 failed polls) before triggering OpenMausBot's "Reconnecting..." UI
        if (this._consecutiveFailures >= 3 && !this._closed && typeof this.onerror === 'function') {
          this.onerror(new Event('error'));
        }
      } finally {
        if (abortTimer) clearTimeout(abortTimer);
        this._inFlight = false;
      }
    }

    _start() {
      setTimeout(() => this._poll(), 5);
      this._timer = setInterval(() => this._poll(), 1200);
    }

    close() {
      this._closed = true;
      this.readyState = 2; // CLOSED
      activeEventSources.delete(this);
      if (this._timer) {
        clearInterval(this._timer);
        this._timer = null;
      }
    }

    addEventListener() {}
    removeEventListener() {}
  }

  window.EventSource = function(url, opts) {
    if (String(url || '').includes('/api/events')) {
      return new HubPolledEventSource(url);
    }
    return new NativeEventSource(url, opts);
  };
  window.EventSource.CONNECTING = 0;
  window.EventSource.OPEN = 1;
  window.EventSource.CLOSED = 2;

  function nudgeAllEventSources() {
    for (const es of activeEventSources) {
      es._poll();
    }
  }

  let lastBlankPopupBlocked = false;
  const origWindowOpen = window.open.bind(window);

  function showAuthLinkBanner(authUrl) {
    if (!authUrl || !document.body) return;
    let banner = document.getElementById('ash-auth-banner');
    if (banner) banner.remove();
    banner = document.createElement('div');
    banner.id = 'ash-auth-banner';
    banner.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:99999;background:#0f172a;color:#f8fafc;border:1px solid #38bdf8;border-radius:14px;padding:12px 16px;box-shadow:0 12px 32px rgba(0,0,0,0.55);display:flex;align-items:center;gap:10px;max-width:min(92vw,420px);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:13px;';
    banner.innerHTML = `
      <div style="flex:1;min-width:0;">
        <div style="font-weight:700;color:#38bdf8;margin-bottom:2px;">🔗 Browser blocked pop-up</div>
        <div style="font-size:11.5px;color:#cbd5e1;">Tap below to open the sign-in page:</div>
      </div>
      <a href="${String(authUrl).replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer" id="ash-auth-open-link" style="padding:7px 12px;border-radius:8px;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;font-weight:700;text-decoration:none;white-space:nowrap;">Sign In ↗</a>
      <button id="ash-auth-dismiss" style="padding:6px 9px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:transparent;color:#94a3b8;cursor:pointer;">✕</button>
    `;
    document.body.appendChild(banner);
    banner.querySelector('#ash-auth-open-link')?.addEventListener('click', () => {
      setTimeout(() => banner.remove(), 400);
    });
    banner.querySelector('#ash-auth-dismiss')?.addEventListener('click', () => banner.remove());
  }

  window.open = function(url, target, features) {
    const win = origWindowOpen(url, target, features);
    const u = String(url || '').trim();
    if (!win) {
      if (!u || u === 'about:blank') {
        lastBlankPopupBlocked = true;
      } else if (/^https?:\/\//i.test(u)) {
        showAuthLinkBanner(u);
      }
    } else {
      lastBlankPopupBlocked = false;
    }
    return win;
  };

  window.fetch = async function(...args) {
    const url = String(args[0] || '');
    const opts = args[1] || {};
    const method = String(opts.method || 'GET').toUpperCase();
    const p = origFetch.apply(this, args);
    if (
      (method === 'POST' && (url.includes('/messages') || url.includes('/tasks') || url.includes('/turns'))) ||
      (method === 'PATCH' && url.includes('/api/bots/'))
    ) {
      p.then(() => {
        nudgeAllEventSources();
        setTimeout(nudgeAllEventSources, 250);
        setTimeout(nudgeAllEventSources, 600);
        if (typeof onLiveBotEvent === 'function') {
          onLiveBotEvent(true);
        }
      }).catch(() => {});
    }
    if (method === 'POST' && (url.includes('/authorize') || url.includes('/auth/start'))) {
      p.then(async (res) => {
        if (!res.ok) return;
        const data = await res.clone().json().catch(() => null);
        const authUrl = data?.url || data?.authorizationUrl || data?.auth?.authorizationUrl;
        if (authUrl && lastBlankPopupBlocked) {
          lastBlankPopupBlocked = false;
          showAuthLinkBanner(authUrl);
        }
      }).catch(() => {});
    }
    return p;
  };

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) nudgeAllEventSources();
  });
  window.addEventListener('focus', () => nudgeAllEventSources());

  function mountHubOverlayDom() {
    if (!document.body) return;

    const style = document.createElement('style');
  style.textContent = `
    #ash-pill, #ash-shortcuts {
      display:flex; align-items:center; flex-wrap:wrap; gap:2px; color:var(--color-ink-secondary, inherit);
    }
    #ash-pill {padding:4px 0;border-top:1px solid var(--color-hairline,currentColor)}
    #ash-shortcuts {justify-content:flex-end; position:relative; padding:0 4px}
    .ash-pill-seg {border:0;background:transparent;color:inherit;font:inherit;font-size:12px;
      line-height:1.3;border-radius:6px;cursor:pointer;padding:6px 8px}
    .ash-pill-seg:hover,.ash-pill-seg:focus-visible {background:var(--color-inset,rgba(128,128,128,.12))}
    .ash-pill-seg:disabled {opacity:.6}
    ash-turn-model {display:block;text-align:center;color:var(--color-ink-secondary);font-size:12px;
      line-height:1.4;padding:0 12px 4px;overflow-wrap:anywhere}
    ash-turn-model:empty, body:has(.ash-inline-model) ash-turn-model[data-busy="yes"] {display:none}
    .ash-inline-model {color:var(--color-ink-secondary);font-size:12px;line-height:1.4;
      flex:0 1 auto;min-width:0;overflow-wrap:anywhere}
    @media(max-width:768px){.ash-pill-seg {min-height:34px}}
    .ash-allowances { width:100%; border-collapse:collapse; font-size:13px; }
    .ash-allowances th, .ash-allowances td { padding:10px 6px; border-bottom:1px solid rgba(148,163,184,.22); }
    .ash-allowances th { text-align:left; }
    .ash-allowances td, .ash-allowances thead th:not(:first-child) { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
    .ash-allowances tbody th { overflow-wrap:anywhere; }
    .ash-allowances .ash-reset { font-size:11px; color:var(--color-ink-secondary,#94a3b8); font-weight:400; line-height:1.35; margin-top:3px; white-space:normal; }
    .ash-allowances tr.ash-account-off th, .ash-allowances tr.ash-account-off td:not(:last-child) { opacity:0.52; }
    .ash-off-tag { display:inline-block; margin-left:6px; padding:1px 6px; border-radius:999px; font-size:10px; font-weight:600; background:rgba(248,113,113,.18); color:#fca5a5; vertical-align:middle; }
    .ash-switch { position:relative; display:inline-flex; align-items:center; cursor:pointer; vertical-align:middle; }
    .ash-switch input { position:absolute; opacity:0; width:1px; height:1px; }
    .ash-switch-track { width:36px; height:20px; border-radius:999px; background:rgba(148,163,184,.35); position:relative; transition:background .15s ease; display:inline-block; }
    .ash-switch-track::after { content:''; position:absolute; top:2px; left:2px; width:16px; height:16px; border-radius:50%; background:#fff; transition:transform .15s ease; box-shadow:0 1px 2px rgba(0,0,0,.35); }
    .ash-switch input:checked + .ash-switch-track { background:#10b981; }
    .ash-switch input:checked + .ash-switch-track::after { transform:translateX(16px); }
    .ash-switch input:focus-visible + .ash-switch-track { outline:2px solid #38bdf8; outline-offset:2px; }
    .ash-switch input:disabled + .ash-switch-track { opacity:.45; cursor:not-allowed; }
    .ash-access-status { font-size:12px; color:#94a3b8; margin:0 0 8px; padding:6px 10px; border-radius:8px; background:rgba(148,163,184,.12); }
    .ash-access-status:empty { display:none; }
    .ash-access-status.error { color:#fca5a5; background:rgba(248,113,113,.15); }
    .ash-earned-resets { margin:14px 6px 4px; font-size:12px; line-height:1.5; overflow-wrap:anywhere; }
    .ash-earned-resets h3 { font-size:13px; margin:0 0 6px; }
    .ash-earned-resets p { margin:5px 0; }
    .ash-earned-resets ul { padding-left:20px; margin:4px 0 9px; }
    #ash-backdrop {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: rgba(2, 6, 23, 0.45);
      backdrop-filter: blur(3px);
      display: none;
      justify-content: flex-end;
    }
    #ash-backdrop.open {
      display: flex;
    }
    #ash-drawer {
      width: min(440px, 100vw);
      height: 100%;
      background: #0f172a;
      color: #f1f5f9;
      border-left: 1px solid rgba(148, 163, 184, 0.18);
      display: flex;
      flex-direction: column;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      box-shadow: -8px 0 32px rgba(0, 0, 0, 0.45);
    }
    .ash-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 16px;
      border-bottom: 1px solid rgba(148, 163, 184, 0.14);
    }
    .ash-tabs {
      display: flex;
      gap: 4px;
      padding: 8px 12px;
      border-bottom: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(15, 23, 42, 0.6);
    }
    .ash-tab {
      flex: 1;
      padding: 6px 8px;
      border-radius: 8px;
      border: none;
      background: transparent;
      color: #94a3b8;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .ash-tab-link {
      flex: 1;
      padding: 6px 8px;
      border-radius: 8px;
      color: #94a3b8;
      font-size: 12px;
      font-weight: 600;
      text-align: center;
      text-decoration: none;
    }
    .ash-tab-link:hover { color: #e2e8f0; }
    .ash-tab.active {
      background: rgba(139, 92, 246, 0.22);
      color: #e2e8f0;
    }
    .ash-body {
      flex: 1;
      overflow-y: auto;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .ash-card {
      background: rgba(30, 41, 59, 0.7);
      border: 1px solid rgba(148, 163, 184, 0.16);
      border-radius: 12px;
      padding: 11px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ash-btn {
      padding: 6px 11px;
      border-radius: 8px;
      border: 1px solid rgba(148, 163, 184, 0.24);
      background: rgba(51, 65, 85, 0.7);
      color: #f8fafc;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .ash-btn.primary {
      background: linear-gradient(135deg, #6366f1, #8b5cf6);
      border-color: transparent;
    }
    .ash-btn:disabled {
      opacity: 0.55;
      cursor: default;
    }
    .ash-badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 700;
      background: rgba(148, 163, 184, 0.16);
      color: #cbd5e1;
    }
    .ash-bar-bg {
      height: 7px;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.16);
      overflow: hidden;
    }
    .ash-bar-fill {
      height: 100%;
      border-radius: 999px;
      background: #10b981;
      transition: width 0.25s;
    }
    .ash-input {
      width: 100%;
      box-sizing: border-box;
      padding: 8px 11px;
      border-radius: 9px;
      border: 1px solid rgba(148, 163, 184, 0.24);
      background: rgba(15, 23, 42, 0.9);
      color: #f8fafc;
      font-size: 13px;
      outline: none;
    }
    .ash-input:focus {
      border-color: #8b5cf6;
    }
    ${legacyLayout ? `
    /* Wide, colorful, scannable AI response layout (desktop + mobile) */
    :root {
      --chat-bubble-max: 54rem !important;
      --chat-bubble-pct: 92% !important;
      --chat-card-pct: 95% !important;
      --chat-prose-max: 56rem !important;
      --chat-column-max: 68rem !important;
    }
    [data-look="message-bot"] [data-look="bot-bubble"],
    [data-look="message-bot"] [data-reply-bubble],
    [data-look="message-bot"] [data-reply-segment],
    [data-look="message-bot"] [data-conversational-reply],
    [data-look="message-bot"] [data-reply-blocks] {
      max-width: min(56rem, 94%) !important;
      box-sizing: border-box !important;
    }
    [data-look="message-bot"] [data-reply-bubble] > div:not([data-reply-table]) {
      max-width: 100% !important;
    }
    :root:not([data-skin="daylight"]) [data-look="bot-bubble"]:not(:has([data-reply-segment], [data-reply-bubble])),
    :root:not([data-skin="daylight"]) [data-reply-bubble],
    :root:not([data-skin="daylight"]) [data-reply-segment] {
      background: linear-gradient(180deg, rgba(30, 41, 59, 0.72), rgba(15, 23, 42, 0.78)) !important;
      border: 1px solid rgba(148, 163, 184, 0.16) !important;
      border-left: 3px solid rgba(99, 102, 241, 0.72) !important;
      border-radius: 14px !important;
      padding: 12px 15px !important;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md {
      color: #e2e8f0;
      line-height: 1.64 !important;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md > .md-heading:first-child,
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md > div.font-semibold:first-child {
      margin-top: 0 !important;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md .md-heading,
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md h2 {
      color: #a5b4fc !important;
      font-weight: 700 !important;
      border-bottom: 1px solid rgba(165, 180, 252, 0.20);
      padding-bottom: 3px;
      margin-top: 14px !important;
      margin-bottom: 6px !important;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md .md-heading.text-\[20px\],
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md h1 {
      color: #7dd3fc !important;
      border-bottom-color: rgba(56, 189, 248, 0.28);
      padding-bottom: 4px;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md > div.font-semibold:not(.md-heading),
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md h3,
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md h4 {
      color: #6ee7b7 !important;
      font-weight: 700 !important;
      font-size: 15.5px;
      margin-top: 12px !important;
      margin-bottom: 4px !important;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md :is(strong, b) {
      color: #f8fafc !important;
      font-weight: 700 !important;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md li > strong:first-child,
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md li > p:first-child > strong:first-child {
      color: #bae6fd !important;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md ul {
      list-style-type: disc !important;
      padding-inline-start: 1.35em !important;
      margin: 8px 0 !important;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md ol {
      list-style-type: decimal !important;
      padding-inline-start: 1.45em !important;
      margin: 8px 0 !important;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md ul > li::marker {
      color: #38bdf8;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md ol > li::marker {
      color: #a78bfa;
      font-weight: 700;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md li + li {
      margin-top: 6px;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md :not(pre) > code {
      background: rgba(56, 189, 248, 0.13) !important;
      color: #7dd3fc !important;
      border: 1px solid rgba(56, 189, 248, 0.22);
      border-radius: 6px;
      padding: 1px 5px;
      font-size: 0.87em;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md pre {
      background: rgba(2, 6, 23, 0.78) !important;
      border: 1px solid rgba(148, 163, 184, 0.22) !important;
      border-radius: 10px !important;
      padding: 10px 12px !important;
      overflow-x: auto;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md blockquote {
      border-inline-start: 3px solid #8b5cf6 !important;
      background: rgba(139, 92, 246, 0.09);
      border-radius: 0 10px 10px 0;
      padding: 8px 12px !important;
      margin: 10px 0 !important;
      color: #cbd5e1 !important;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md table {
      width: 100%;
      border-collapse: collapse;
      margin: 10px 0;
      font-size: 13.5px;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md thead th {
      background: rgba(99, 102, 241, 0.16);
      color: #c7d2fe;
      font-weight: 700;
      border-bottom: 1px solid rgba(129, 140, 248, 0.35);
      padding: 7px 10px;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md tbody tr:nth-child(even) {
      background: rgba(148, 163, 184, 0.05);
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md tbody td {
      border-bottom: 1px solid rgba(148, 163, 184, 0.14);
      padding: 7px 10px;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md hr {
      border: none;
      border-top: 1px solid rgba(148, 163, 184, 0.22);
      margin: 12px 0;
    }
    :root:not([data-skin="daylight"]) [data-look="message-bot"] .chat-md a {
      color: #38bdf8 !important;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .glass-scroller-content {
      padding-top: 26px !important;
    }
    @media (max-width: 768px) {
      :root {
        --chat-bubble-max: 100% !important;
        --chat-bubble-pct: 100% !important;
        --chat-card-pct: 100% !important;
        --chat-prose-max: 100% !important;
        --chat-column-max: 100% !important;
      }
      .glass-scroller {
        padding-left: 10px !important;
        padding-right: 10px !important;
      }
      [data-look="message-bot"] > .flex > span.opacity-0,
      [data-look="message-bot"] > .flex > div.opacity-0 {
        display: none !important;
      }
      [data-look="message-bot"] > .flex > [data-look="bot-bubble"] {
        flex: 1 1 100% !important;
        min-width: 0 !important;
      }
      [data-look="message-bot"] [data-look="bot-bubble"],
      [data-look="message-bot"] [data-reply-bubble],
      [data-look="message-bot"] [data-reply-segment],
      [data-look="message-bot"] [data-conversational-reply],
      [data-look="message-bot"] [data-reply-blocks] {
        max-width: 100% !important;
        width: 100% !important;
        min-width: 0 !important;
      }
      [data-look="message-user"] [data-look="user-bubble"] {
        max-width: 88% !important;
      }
    }
    ` : ''}
    @media (max-width: 768px) {
      .ash-mob-input {
        font-size: 16px !important;
      }
    }
    @media (hover: none) and (pointer: coarse) {
      [data-look="composer"] textarea {
        font-size: 16px !important;
      }
    }
    html.ash-chat-keyboard #root {
      height: var(--ash-chat-viewport-height);
      padding-bottom: 0;
    }
    @keyframes ash-tap-ripple {
      0% { transform: translate(-50%, -50%) scale(0.35); opacity: 0.95; }
      100% { transform: translate(-50%, -50%) scale(1.55); opacity: 0; }
    }
    .ash-mb-btn {
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      user-select: none;
      -webkit-user-select: none;
    }
    #ash-chief-status {
      width: calc(100% - 28px);
      max-width: 320px;
      margin: 4px auto 0;
      padding: 6px 11px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(148, 163, 184, 0.14);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      cursor: pointer;
      box-sizing: border-box;
      text-align: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      transition: background 0.15s, border-color 0.15s;
    }
    #ash-chief-status:hover {
      background: rgba(255, 255, 255, 0.07);
    }
    #ash-chief-status.working {
      background: rgba(34, 197, 94, 0.09);
      border-color: rgba(34, 197, 94, 0.28);
    }
    #ash-chief-status.waiting {
      background: rgba(245, 158, 11, 0.09);
      border-color: rgba(245, 158, 11, 0.28);
    }
    #ash-chief-status .ash-cs-top {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      max-width: 100%;
      font-size: 11.5px;
      line-height: 1.3;
      font-weight: 600;
      color: #cbd5e1;
    }
    #ash-chief-status.working .ash-cs-top {
      color: #86efac;
    }
    #ash-chief-status.waiting .ash-cs-top {
      color: #fde68a;
    }
    #ash-chief-status .ash-cs-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #64748b;
      flex-shrink: 0;
    }
    #ash-chief-status.working .ash-cs-dot {
      background: #22c55e;
      box-shadow: 0 0 7px rgba(34, 197, 94, 0.8);
      animation: ash-pulse 1.4s ease-in-out infinite;
    }
    #ash-chief-status.waiting .ash-cs-dot {
      background: #f59e0b;
      box-shadow: 0 0 6px rgba(245, 158, 11, 0.7);
    }
    #ash-chief-status.unread .ash-cs-dot {
      background: #38bdf8;
      box-shadow: 0 0 6px rgba(56, 189, 248, 0.75);
    }
    #ash-chief-status .ash-cs-state {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    #ash-chief-status .ash-cs-time {
      color: #94a3b8;
      font-weight: 500;
      font-size: 10.5px;
      flex-shrink: 0;
    }
    #ash-chief-status .ash-cs-preview {
      width: 100%;
      font-size: 11.5px;
      line-height: 1.35;
      color: #94a3b8;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    #ash-chief-status .ash-cs-preview.warn {
      color: #fbbf24;
    }
    #ash-lite-link {
      display: none; position: fixed; z-index: 2147483000; right: 12px;
      bottom: calc(84px + env(safe-area-inset-bottom)); padding: 10px 14px; border-radius: 999px;
      background: #2f6df6; color: #fff; font: 600 14px/1 system-ui, -apple-system, sans-serif;
      text-decoration: none; box-shadow: 0 4px 14px rgba(0,0,0,.25);
    }
    body:has([data-browser-surface]) #ash-lite-link { display: block; }
    #ash-help {
      position: fixed; z-index: 2147483000; left: 8px; right: 8px; top: calc(8px + env(safe-area-inset-top)); margin: 0 auto; max-width: 560px;
      display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 14px; border-radius: 12px;
      background: #1d4ed8; color: #fff; font: 500 14px/1.35 system-ui, sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.3);
    }
    #ash-help[hidden] { display: none; }
    #ash-help span { flex: 1; min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    #ash-help a { flex: none; display: grid; place-items: center; min-height: 40px; padding: 0 16px; border-radius: 9px; background: #fff; color: #1d4ed8; font-weight: 700; text-decoration: none; }
    #ash-help button { flex: none; width: 36px; height: 40px; border: 0; background: none; color: inherit; font-size: 15px; }
    #ash-screen-link {
      display: none; position: fixed; z-index: 2147483000; right: 12px;
      bottom: calc(136px + env(safe-area-inset-bottom)); padding: 10px 14px; border-radius: 999px;
      background: #0f766e; color: #fff; font: 600 14px/1 system-ui, -apple-system, sans-serif;
      text-decoration: none; box-shadow: 0 4px 14px rgba(0,0,0,.25);
    }
    body:has([data-browser-surface]) #ash-screen-link { display: block; }
  `;
  document.head.appendChild(style);

  // iOS can keep the layout viewport tall while the keyboard shrinks the visible one.
  // Size the chat to the visible height during typing and restore the page after dismissal.
  const viewport = window.visualViewport;
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS && viewport) {
    const root = document.documentElement;
    let chatKeyboard = false;
    const syncChatViewport = () => {
      const atDefaultScale = Math.abs(viewport.scale - 1) < 0.01;
      const composerFocused = document.activeElement?.matches('[data-look="composer"] textarea');
      const keyboardVisible = atDefaultScale && window.innerHeight - viewport.height > 100;
      if (keyboardVisible && (composerFocused || chatKeyboard)) {
        chatKeyboard = true;
        root.style.setProperty('--ash-chat-viewport-height', Math.round(viewport.height) + 'px');
        root.classList.add('ash-chat-keyboard');
      } else if (chatKeyboard) {
        chatKeyboard = false;
        root.classList.remove('ash-chat-keyboard');
        root.style.removeProperty('--ash-chat-viewport-height');
        if (atDefaultScale && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
      }
    };
    viewport.addEventListener('resize', syncChatViewport);
    document.addEventListener('focusin', syncChatViewport);
    window.addEventListener('resize', syncChatViewport);
    window.addEventListener('pageshow', syncChatViewport);
  }


  // Fast text-mode alternative to the streamed browser view (see /lite, lite-browser.mjs)
  const liteLink = document.createElement('a');
  liteLink.id = 'ash-lite-link';
  liteLink.href = '/lite';
  liteLink.textContent = '⚡ Lite mode';
  liteLink.title = 'Faster phone view: page as text and native fields instead of video';
  document.body.appendChild(liteLink);
  // Same PC screen, with a trackpad-style mouse pointer that clicks reliably (see /lite#screen)
  const screenLink = document.createElement('a');
  screenLink.id = 'ash-screen-link';
  screenLink.href = '/lite#screen';
  screenLink.textContent = '🖱 Screen';
  screenLink.title = 'Live PC screen with a mouse pointer: drag to move it, tap to click';
  document.body.appendChild(screenLink);

  // A bot in any chat is waiting for a step in the browser (see browser-help.mjs).
  const helpBar = document.createElement('div');
  helpBar.id = 'ash-help';
  helpBar.setAttribute('role', 'status');
  helpBar.hidden = true;
  const helpText = document.createElement('span');
  const helpOpen = document.createElement('a');
  const helpHide = document.createElement('button');
  helpHide.type = 'button';
  helpHide.textContent = '✕';
  helpHide.setAttribute('aria-label', 'Hide');
  helpBar.append(helpText, helpOpen, helpHide);
  document.body.appendChild(helpBar);
  const helpHidden = new Set();
  let helpShown = '';
  helpHide.onclick = () => { helpHidden.add(helpShown); helpBar.hidden = true; };
  async function refreshHelp() {
    if (document.hidden) return;
    try {
      const res = await fetch('/api/hub/browser-help', { cache: 'no-store' });
      if (!res.ok) return;
      const open = ((await res.json()).requests || []).filter((r) => !helpHidden.has(r.id + r.status));
      const r = open.find((x) => x.status === 'waiting') || open[0];
      helpBar.hidden = !r;
      if (!r) return;
      helpShown = r.id + r.status;
      helpText.textContent = (r.status === 'waiting' ? `${r.bot} needs you: ` : `${r.bot} stopped waiting: `) + r.text;
      helpOpen.textContent = 'Open';
      helpOpen.href = '/lite?help=' + encodeURIComponent(r.id);
    } catch {}
  }
  setInterval(refreshHelp, 15000);
  document.addEventListener('visibilitychange', refreshHelp);
  refreshHelp();

  const pill = document.createElement('div');
  pill.id = 'ash-pill';
  pill.setAttribute('aria-label','Hub tools');
  pill.setAttribute('role','navigation');
  pill.innerHTML = '<button type="button" class="ash-pill-seg" id="ash-btn-hub">Hub</button><button type="button" class="ash-pill-seg" id="ash-btn-allowances">Allowances</button><button type="button" class="ash-pill-seg" id="ash-btn-auto">Auto</button>';
  const shortcuts = document.createElement('div');
  shortcuts.id = 'ash-shortcuts';
  shortcuts.innerHTML = '<button type="button" class="ash-pill-seg" id="ash-btn-go" title="Send Go">Go</button><button type="button" class="ash-pill-seg" id="ash-btn-next" title="Ask for the next step">Next</button>';
  function mountControls(){
    const visible = selector => [...document.querySelectorAll(selector)].find(el=>el.getClientRects().length && el.offsetWidth);
    const footer = visible('[data-sidebar-footer]') || visible('[data-sidebar-phone-bar]') || visible('[data-sidebar-rail-footer]') || visible('aside[data-sidebar]');
    if(footer && pill.parentElement !== footer){ footer.prepend(pill); syncAutoBtn(); }
    const composer = findVisibleComposer()?.ta.closest('[data-look="composer"]');
    if(composer && composer.nextElementSibling !== shortcuts) composer.after(shortcuts);
    if(!composer) shortcuts.remove();
  }
  const backdrop = document.createElement('div');
  backdrop.id = 'ash-backdrop';
  backdrop.innerHTML = `
    <div id="ash-drawer" onclick="event.stopPropagation()">
      <div class="ash-head">
        <div>
          <div style="font-weight:800; font-size:14px;">⚡ ${hubTitle}</div>
          <div style="font-size:11px; color:#94a3b8;">OpenMausBot + Antigravity / Codex Bridge</div>
        </div>
        <div style="display:flex; gap:6px;">
          <button id="ash-refresh-btn" class="ash-btn">↻</button>
          <button id="ash-close-btn" class="ash-btn">✕</button>
        </div>
      </div>
      <div class="ash-tabs">
        <button class="ash-tab active" data-tab="quotas">📊 Allowances</button>
        <button class="ash-tab" data-tab="radar">📡 Radar</button>
        <button class="ash-tab" data-tab="chats">🔍 Chats</button>
        <button class="ash-tab" data-tab="remote">📱 Remote</button>
        <a class="ash-tab-link" href="/dashboard" target="_blank" rel="noopener" title="Phone dashboard: what needs you, every bot, every account">🩺 Dashboard</a>
      </div>
      <div id="ash-body" class="ash-body"></div>
    </div>
  `;
  document.body.appendChild(backdrop);

  let activeTab = 'quotas';
  let hubState = null;
  let searchResults = [];
  let searchQuery = '';
  let pairInfo = null;
  let allowancesRefreshing = false;
  let accountAccessSaving = false;
  let accountAccessMessage = '';
  let accountAccessError = false;
  const resetBalanceUrl = "/C:/Users/msafdari/AppData/Local/AIStudioHub/openmausbot-data/hub-codex-reset-meters.json";
  let resetBalances = null;
  let balanceRequest = null;
  let balanceCheckedAt = 0;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const earnedDateFormatter = new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric',
    minute: '2-digit', timeZone: 'America/Toronto', timeZoneName: 'short',
  });

  function readableEarnedDate(value) {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? earnedDateFormatter.format(timestamp) : null;
  }

  function loadEarnedResets(force = false) {
    if (!resetBalanceUrl.startsWith('/') || balanceRequest || (!force && Date.now() - balanceCheckedAt < 60000)) return;
    balanceCheckedAt = Date.now();
    balanceRequest = fetch(resetBalanceUrl, { cache: 'no-store', signal: AbortSignal.timeout(5500) })
      .then(response => response.ok ? response.json() : null)
      .then(result => { resetBalances = result; })
      .catch(() => {})
      .finally(() => {
        balanceRequest = null;
        if (backdrop.classList.contains('open') && activeTab === 'quotas') renderBody();
      });
  }

  function renderEarnedResets(accounts) {
    const data = resetBalances;
    const recent = Number.isFinite(data?.observedAt) && Math.abs(Date.now() - data.observedAt) < 20 * 60 * 1000;
    const rows = recent ? accounts.flatMap(account => {
      const balance = data.accounts?.[account.instanceId];
      if (!balance) return [];
      const name = esc(account.displayName || account.instanceId);
      if (balance.status !== 'reported' || !Number.isSafeInteger(balance.availableCount) || balance.availableCount < 0) {
        return ['<p><strong>' + name + '</strong> · Balance unavailable</p>'];
      }
      const heading = '<p><strong>' + name + '</strong> · ' + balance.availableCount + ' available</p>';
      const details = Array.isArray(balance.details) ? balance.details : [];
      const dated = details.map(credit => {
        const granted = readableEarnedDate(credit.grantedAt);
        const expires = readableEarnedDate(credit.expiresAt);
        const parts = [granted && 'Earned ' + esc(granted), expires && 'Expires ' + esc(expires)].filter(Boolean);
        return parts.length ? '<li>' + parts.join(' · ') + '</li>' : '';
      }).filter(Boolean);
      if (dated.length && dated.length < balance.availableCount) dated.push('<li>Dates unavailable for the other resets</li>');
      if (!dated.length && balance.availableCount > 0) return [heading + '<p>Reset dates unavailable</p>'];
      return [heading + (dated.length ? '<ul>' + dated.join('') + '</ul>' : '')];
    }) : [];
    const status = balanceRequest ? 'Checking reset balances…' : 'Earned reset balances are unavailable.';
    return '<section class="ash-earned-resets" aria-label="Earned Codex resets"><h3>Earned Codex resets</h3>' +
      (rows.length ? rows.join('') : '<p>' + status + '</p>') + '</section>';
  }

  function originPill(origin) {
    const o = String(origin || '').toLowerCase();
    if (o === 'antigravity') return '<span class="ash-badge" style="background:rgba(139,92,246,0.22); color:#c4b5fd;">🚀 Antigravity</span>';
    if (o === 'vscode') return '<span class="ash-badge" style="background:rgba(56,189,248,0.22); color:#7dd3fc;">💻 VS Code</span>';
    return '<span class="ash-badge" style="background:rgba(16,185,129,0.22); color:#6ee7b7;">⚡ Codex</span>';
  }

  function switchTab(tabName) {
    activeTab = tabName;
    backdrop.querySelectorAll('.ash-tab').forEach((t) => t.classList.toggle('active', t.getAttribute('data-tab') === tabName));
    renderBody();
    if (tabName === 'quotas') loadEarnedResets();
  }

  let routerState = null;

  function syncAutoBtn() {
    const autoBtn = document.getElementById('ash-btn-auto');
    if (!autoBtn) return;
    const on = routerState ? !!routerState.enabled : true;
    autoBtn.setAttribute('aria-pressed', String(on));
    autoBtn.textContent = on ? 'Auto on' : 'Auto off';
    autoBtn.title = on ? 'AI Auto-Router: ON (click to pause)' : 'AI Auto-Router: OFF (click to enable)';
  }

  async function loadRouterState() {
    try {
      const r = await fetch('/api/hub/router');
      if (r.ok) {
        routerState = await r.json();
        syncAutoBtn();
        if (backdrop.classList.contains('open') && activeTab === 'quotas') renderBody();
      }
    } catch {}
  }

  async function toggleAutoRouter() {
    const autoBtn = document.getElementById('ash-btn-auto');
    if (autoBtn) autoBtn.disabled = true;
    try {
      const r = await fetch('/api/hub/router/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !(routerState ? routerState.enabled : true) })
      });
      if (r.ok) {
        routerState = await r.json();
        syncAutoBtn();
        if (backdrop.classList.contains('open') && activeTab === 'quotas') renderBody();
      }
    } catch {} finally {
      if (autoBtn) autoBtn.disabled = false;
    }
  }

  async function loadHubState(force = false) {
    try {
      if (force) {
        allowancesRefreshing = true;
        if (backdrop.classList.contains('open') && activeTab === 'quotas') renderBody();
      }
      const res = await fetch('/api/hub/state' + (force ? '?force=1' : ''));
      if (!res.ok) return;
      hubState = await res.json();
      // Also works while the running Hub still has the previous server code loaded.
      if (activeTab === 'quotas' && hubState.allowances && !hubState.allowances.includesPlanAccounts) {
        const instances = await fetch('/api/instances', { signal: AbortSignal.timeout(5000) })
          .then(response => response.ok ? response.json() : null).catch(() => null);
        const accounts = hubState.allowances.accounts || [];
        const listed = new Set(accounts.map(account => account.instanceId));
        for (const instance of instances?.instances || []) {
          if (instance.snapshot?.chatgptPlan && instance.snapshot.authenticated &&
              instance.enabled !== false && !listed.has(instance.instanceId)) {
            accounts.push({ instanceId: instance.instanceId, displayName: instance.displayName });
          }
        }
        hubState.allowances.accounts = accounts;
      }
      const dot = document.getElementById('ash-pill-dot');
      if (dot) {
        dot.style.display = (hubState?.radar?.stalledTasks?.length || 0) > 0 ? 'inline-block' : 'none';
      }
      const allowDot = document.getElementById('ash-allow-dot');
      if (allowDot) {
        const warns = hubState?.allowances?.routingAdvice?.conserveWarnings || [];
        allowDot.style.background = warns.length > 0 ? '#f59e0b' : '#10b981';
      }
    } catch {} finally {
      allowancesRefreshing = false;
      if (backdrop.classList.contains('open')) renderBody();
      if (backdrop.classList.contains('open') && activeTab === 'quotas') loadEarnedResets(force);
    }
  }

  async function continueInOmb(threadId, btn) {
    if (!threadId) return;
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Sending...';
    }
    try {
      const res = await fetch('/api/hub/continue-in-omb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadId })
      });
      const data = await res.json();
      if (data.ok) {
        if (btn) btn.textContent = '✓ Opened in OpenMausBot!';
        setTimeout(() => {
          backdrop.classList.remove('open');
          window.location.reload();
        }, 700);
      } else if (btn) {
        btn.disabled = false;
        btn.textContent = data.error || 'Error';
      }
    } catch {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Retry';
      }
    }
  }

  function renderBody() {
    const body = document.getElementById('ash-body');
    if (!body) return;
    if (!hubState) {
      body.innerHTML = '<div style="color:#94a3b8; font-size:13px;">Loading AI Studio Hub bridge...</div>';
      return;
    }

    if (activeTab === 'radar') {
      const stalled = hubState.radar?.stalledTasks || [];
      if (stalled.length === 0) {
        body.innerHTML = '<div class="ash-card"><div style="font-size:13px; color:#94a3b8;">✨ No unfinished or stalled tasks detected across Antigravity, Codex, or VS Code.</div></div>';
        return;
      }
      body.innerHTML = stalled.map((item) => `
        <div class="ash-card">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
            <div style="display:flex; gap:6px; align-items:center;">${originPill(item.origin)}<span style="font-size:11px; color:#94a3b8;">${item.hoursIdle}h ago</span></div>
            <span style="font-size:11px; color:#94a3b8;">${esc(item.projectName)}</span>
          </div>
          <div style="font-weight:700; font-size:13px;">${esc(item.title)}</div>
          <div style="font-size:12px; color:#fbbf24;">⚠️ ${esc(item.reason)}</div>
          <div style="display:flex; gap:6px; margin-top:4px;">
            <button class="ash-btn primary" data-continue="${esc(item.id)}">↗ Continue in OpenMausBot</button>
            <button class="ash-btn" data-dismiss="${esc(item.id)}">Dismiss</button>
          </div>
        </div>
      `).join('');

      body.querySelectorAll('[data-continue]').forEach((b) => {
        b.addEventListener('click', () => continueInOmb(b.getAttribute('data-continue'), b));
      });
      body.querySelectorAll('[data-dismiss]').forEach((b) => {
        b.addEventListener('click', async () => {
          const tid = b.getAttribute('data-dismiss');
          await fetch('/api/hub/dismiss-stalled', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ threadId: tid })
          });
          await loadHubState(true);
        });
      });
      return;
    }

    if (activeTab === 'chats') {
      const items = searchQuery ? searchResults : (hubState.recentNative || []);
      body.innerHTML = `
        <input id="ash-search-inp" class="ash-input" type="text" placeholder="Search Antigravity, Codex & VS Code chats..." value="${esc(searchQuery)}" />
        <div style="font-size:11.5px; color:#94a3b8;">${searchQuery ? `Matches for "${esc(searchQuery)}"` : 'Recent native conversations across all models:'}</div>
        ${items.length === 0 ? '<div class="ash-card" style="color:#94a3b8; font-size:12.5px;">No matching conversations found.</div>' : items.map((t) => `
          <div class="ash-card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              ${originPill(t.origin)}
              <span style="font-size:11px; color:#94a3b8;">${esc(t.projectName)}</span>
            </div>
            <div style="font-weight:700; font-size:13px;">${esc(t.title)}</div>
            ${t.snippet ? `<div style="font-size:11.5px; color:#cbd5e1;">${esc(t.snippet)}</div>` : ''}
            <button class="ash-btn primary" style="align-self:flex-start;" data-continue="${esc(t.id)}">↗ Continue in OpenMausBot</button>
          </div>
        `).join('')}
      `;
      const inp = document.getElementById('ash-search-inp');
      let timer = null;
      inp?.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        clearTimeout(timer);
        timer = setTimeout(async () => {
          if (!searchQuery.trim()) {
            searchResults = [];
            renderBody();
            return;
          }
          const r = await fetch('/api/hub/search?q=' + encodeURIComponent(searchQuery));
          const d = await r.json();
          searchResults = d.matches || [];
          renderBody();
          const inp2 = document.getElementById('ash-search-inp');
          if (inp2) { inp2.focus(); inp2.setSelectionRange(searchQuery.length, searchQuery.length); }
        }, 220);
      });
      body.querySelectorAll('[data-continue]').forEach((b) => {
        b.addEventListener('click', () => continueInOmb(b.getAttribute('data-continue'), b));
      });
      return;
    }

    if (activeTab === 'quotas') {
      const allowances = hubState.allowances || {};
      const disabledAccounts = new Set(allowances.disabledAccounts || []);
      const isCustomId = (id) => /-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));
      const seenIds = new Set();
      const extraDisconnected = (allowances.disconnected || []).filter((a) =>
        Boolean(a.email) || (a.assignedBots && a.assignedBots.length > 0) || isCustomId(a.instanceId) || disabledAccounts.has(a.instanceId)
      );
      const accounts = [...(allowances.accounts || []), ...(allowances.unmetered || []), ...extraDisconnected].filter((a) => {
        if (!a?.instanceId || seenIds.has(a.instanceId)) return false;
        seenIds.add(a.instanceId);
        return true;
      });
      window.__ashLastQuota = window.__ashLastQuota || {};
      const cellFor = (ck, w) => {
        const cache = window.__ashLastQuota;
        let stale = false;
        if (Number.isFinite(w?.remainingPercent)) cache[ck] = { w, at: Date.now() };
        else if (cache[ck] && (!cache[ck].w.resetsAt || Date.parse(cache[ck].w.resetsAt) > Date.now())) { w = cache[ck].w; stale = true; }
        if (!Number.isFinite(w?.remainingPercent)) return '<span aria-label="Not reported">\u2014</span>';
        const pct = Math.round(w.remainingPercent * 10) / 10 + '%' + (stale ? '*' : '');
        const reset = w.resetsAtEastern
          ? '<div class="ash-reset">Resets ' + esc(w.resetsAtEastern) + '</div>'
          : '';
        return pct + reset;
      };
      const cell = (account, key) => cellFor(account.instanceId + ':' + key, account[key]);
      const label = (name, email) => esc(name) + (email && /@/.test(email) ? '<div class="ash-reset">' + esc(email) + '</div>' : '');
      const rows = accounts.map(account => {
        const name = account.displayName || account.instanceId;
        const isAgy = account.driver === 'antigravity' || /^antigravity/.test(String(account.instanceId || ''));
        const isOff = disabledAccounts.has(account.instanceId);
        const offBadge = isOff ? '<span class="ash-off-tag">Off for Hub</span>' : '';
        let html = '<tr' + (isOff ? ' class="ash-account-off"' : '') + '><th scope="row">' + label(isAgy ? name + ' \u00b7 Gemini' : name, account.email) + offBadge +
          '</th><td>' + cell(account, 'fiveHour') + '</td><td>' + cell(account, 'weekly') +
          '</td><td><label class="ash-switch" title="' + (isOff ? 'Turn Hub access on' : 'Turn Hub access off (keeps account signed in)') + '">' +
          '<input type="checkbox" data-hub-account="' + esc(account.instanceId) +
          '" aria-label="Allow Hub to use ' + esc(name) + '"' +
          (isOff ? '' : ' checked') +
          (accountAccessSaving || !Array.isArray(allowances.disabledAccounts) ? ' disabled' : '') +
          '><span class="ash-switch-track"></span></label></td></tr>';
        // Antigravity reports Claude & GPT as a separate pool from Gemini; show it so the account is not read as fully used up.
        for (const pool of Array.isArray(account.models) ? account.models : []) {
          const wins = Array.isArray(pool.windows) ? pool.windows : [];
          if (!wins.length) continue;
          const five = wins.find(w => /5-hour|pool/i.test(String(w.label || '')));
          const week = wins.find(w => /weekly/i.test(String(w.label || '')));
          const key = account.instanceId + ':pool:' + pool.name;
          html += '<tr' + (isOff ? ' class="ash-account-off"' : '') + '><th scope="row" style="padding-left:18px; font-weight:500;">' + esc(name + ' \u00b7 ' + pool.name) +
            '</th><td>' + cellFor(key + ':5h', five) + '</td><td>' + cellFor(key + ':wk', week) + '</td><td></td></tr>';
        }
        return html;
      });
      body.innerHTML = '<div role="status" class="ash-access-status' + (accountAccessError ? ' error' : '') + '">' + esc(accountAccessMessage) + '</div>' +
        (accounts.length ? '<table class="ash-allowances" aria-label="Allowance remaining">' +
        '<thead><tr><th scope="col">Account</th><th scope="col">5-hour left</th><th scope="col">Weekly left</th><th scope="col">Allow Hub</th></tr></thead><tbody>' +
        rows.join('') +
        '</tbody></table>' + renderEarnedResets(accounts) : '<p>No allowances available.</p>');
      return;
    }

    if (activeTab === 'remote') {
      const tun = hubState.tunnel || {};
      body.innerHTML = `
        <div class="ash-card">
          <div style="font-weight:700; font-size:13px;">🌟 Permanent Gateway</div>
          <div style="font-size:12px; color:#38bdf8; word-break:break-all;">${esc(tun.gatewayUrl || 'https://ai-studio-hub.mojtaba-safdari-mm.workers.dev')}</div>
          <div style="font-size:11.5px; color:#94a3b8;">Tunnel status: <b>${esc(tun.status || 'starting')}</b> ${tun.url ? `(${esc(tun.url)})` : ''}</div>
        </div>
        <div class="ash-card">
          <div style="font-weight:700; font-size:13px;">📱 Pair Phone or Browser</div>
          <div style="font-size:12px; color:#cbd5e1;">Generate a single-use pairing link to sign in to OpenMausBot from your phone via the Permanent Gateway:</div>
          <button id="ash-pair-btn" class="ash-btn primary">Generate 1-Tap Pairing Link</button>
          ${pairInfo ? `<div style="margin-top:8px; padding:10px; border-radius:8px; background:rgba(15,23,42,0.85); font-size:12px; border:1px solid rgba(56,189,248,0.3);">
            ${pairInfo.code ? `<div style="margin-bottom:6px;"><span style="color:#94a3b8; font-size:11px; text-transform:uppercase; letter-spacing:0.05em;">Pairing Code (24h):</span> <code style="font-size:16px; font-weight:800; color:#38bdf8; background:rgba(56,189,248,0.15); padding:2px 8px; border-radius:4px; letter-spacing:0.1em;">${esc(pairInfo.code)}</code></div>` : ''}
            ${pairInfo.link ? `<div style="word-break:break-all;"><span style="color:#94a3b8; font-size:11px;">1-Tap Link:</span> <a href="${esc(pairInfo.link)}" target="_blank" style="color:#38bdf8; text-decoration:underline;">${esc(pairInfo.link)}</a></div>` : esc(pairInfo.raw || pairInfo.error)}
          </div>` : ''}
        </div>
      `;
      document.getElementById('ash-pair-btn')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        b.textContent = 'Generating...';
        try {
          const r = await fetch('/api/hub/pair-link', { method: 'POST' });
          pairInfo = await r.json();
        } catch (err) {
          pairInfo = { error: err.message };
        }
        renderBody();
      });
    }
  }

  let promptSending = false;
  const promptFlashTimers = new Map();

  function flashPromptBtn(btn, label, cls, ms = 1100, defaultHtml = '<span>Go</span>') {
    if (!btn) return;
    const prev = promptFlashTimers.get(btn);
    if (prev) {
      clearTimeout(prev);
      promptFlashTimers.delete(btn);
    }
    btn.classList.remove('sent', 'warn');
    if (cls) btn.classList.add(cls);
    btn.textContent = label;
    btn.disabled = true;
    const tid = setTimeout(() => {
      promptFlashTimers.delete(btn);
      btn.classList.remove('sent', 'warn');
      btn.innerHTML = defaultHtml;
      btn.disabled = false;
    }, ms);
    promptFlashTimers.set(btn, tid);
  }

  function findVisibleComposer() {
    const visibleActions = Array.from(document.querySelectorAll('[data-composer-actions]'))
      .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().width > 0);
    visibleActions.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
    for (const actionsEl of visibleActions) {
      let root = actionsEl.parentElement;
      for (let i = 0; i < 4 && root; i++) {
        const ta = Array.from(root.querySelectorAll('textarea')).find(
          (el) => el.offsetParent !== null && el.getBoundingClientRect().width > 0
        );
        if (ta) return { actionsEl, ta };
        root = root.parentElement;
      }
    }
    return null;
  }

  function findComposerSendButton(actionsEl) {
    if (!actionsEl) return null;
    const followUp = actionsEl.querySelector('[data-composer-follow-up]');
    if (followUp) {
      const followBtns = Array.from(followUp.querySelectorAll('button'));
      const sendBtn = followBtns[followBtns.length - 1] || null;
      if (sendBtn && !sendBtn.disabled) return sendBtn;
    }
    const candidates = Array.from(actionsEl.querySelectorAll('button')).filter((b) => {
      if (b.disabled) return false;
      if (b.hasAttribute('data-composer-stop') || b.hasAttribute('aria-haspopup')) return false;
      const aria = String(b.getAttribute('aria-label') || '');
      const title = String(b.getAttribute('title') || '');
      if (/stop|dictat|voice|record|mic/i.test(aria) || /^stop\b|interrupt/i.test(title)) return false;
      return true;
    });
    return candidates[candidates.length - 1] || null;
  }

  function triggerQuickPrompt(btn, promptText, defaultHtml) {
    if (promptSending) return;
    const found = findVisibleComposer();
    if (!found || !found.ta) {
      flashPromptBtn(btn, 'No chat', 'warn', 1100, defaultHtml);
      return;
    }
    const { actionsEl, ta } = found;
    if (ta.disabled) {
      flashPromptBtn(btn, 'Busy', 'warn', 1100, defaultHtml);
      return;
    }
    const current = String(ta.value || '').trim();
    if (current.length > 0 && current.toLowerCase() !== promptText.toLowerCase()) {
      flashPromptBtn(btn, 'Clear box', 'warn', 1300, defaultHtml);
      return;
    }

    promptSending = true;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(ta, promptText);
    else ta.value = promptText;
    ta.dispatchEvent(new Event('input', { bubbles: true }));

    let frames = 0;
    const maxFrames = 12;
    const trySend = () => {
      const sendBtn = findComposerSendButton(actionsEl);
      if (sendBtn && !sendBtn.disabled) {
        sendBtn.click();
        promptSending = false;
        flashPromptBtn(btn, '✓ Sent', 'sent', 950, defaultHtml);
        nudgeAllEventSources();
        return;
      }
      frames++;
      if (frames < maxFrames) {
        requestAnimationFrame(trySend);
        return;
      }
      ta.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
      }));
      setTimeout(() => {
        promptSending = false;
        if (String(ta.value || '').trim() === '') {
          flashPromptBtn(btn, '✓ Sent', 'sent', 950, defaultHtml);
          nudgeAllEventSources();
        } else {
          flashPromptBtn(btn, 'Retry', 'warn', 1200, defaultHtml);
        }
      }, 100);
    };
    requestAnimationFrame(trySend);
  }

  function triggerQuickGo(btn) {
    return triggerQuickPrompt(btn, 'Go', '<span>Go</span>');
  }

  function handleHubAction(e) {
    const autoBtn = e.target?.closest?.('#ash-btn-auto');
    if (autoBtn) {
      e.preventDefault();
      e.stopPropagation();
      toggleAutoRouter();
      return;
    }
    const nextBtn = e.target?.closest?.('#ash-btn-next');
    if (nextBtn) {
      e.preventDefault();
      e.stopPropagation();
      triggerQuickPrompt(nextBtn, 'So what is the next step?', '<span>Next</span>');
      return;
    }
    const goBtn = e.target?.closest?.('#ash-btn-go');
    if (goBtn) {
      e.preventDefault();
      e.stopPropagation();
      triggerQuickGo(goBtn);
      return;
    }
    const clickedAllowances = !!e.target?.closest?.('#ash-btn-allowances');
    if (clickedAllowances) {
      switchTab('quotas');
    } else if (e.target?.closest?.('#ash-btn-hub')) {
      switchTab(activeTab || 'quotas');
    }
    backdrop.classList.add('open');
    loadHubState(true);
  }
  backdrop.addEventListener('change', async event => {
    const input = event.target.closest('input[data-hub-account]');
    if (!input || accountAccessSaving) return;
    const instanceId = input.dataset.hubAccount;
    const allowed = input.checked;
    accountAccessSaving = true;
    accountAccessError = false;
    accountAccessMessage = 'Saving account access\u2026';
    renderBody();
    try {
      const response = await fetch('/api/hub/account-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instanceId, allowed }),
        signal: AbortSignal.timeout(12000)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save account access.');
      if (hubState?.allowances) {
        if (Array.isArray(result.disabledAccounts)) {
          hubState.allowances.disabledAccounts = result.disabledAccounts;
        } else {
          const disabled = new Set(hubState.allowances.disabledAccounts || []);
          if (allowed) disabled.delete(instanceId);
          else disabled.add(instanceId);
          hubState.allowances.disabledAccounts = [...disabled];
        }
      }
      accountAccessError = false;
      accountAccessMessage = allowed
        ? 'Hub access turned on for this account.'
        : 'Hub access turned off for new runs (account stays signed in).';
      loadRouterState();
    } catch (error) {
      accountAccessError = true;
      accountAccessMessage = error.message;
    } finally {
      accountAccessSaving = false;
      if (activeTab === 'quotas') renderBody();
    }
  });
  pill.addEventListener('click',handleHubAction);
  shortcuts.addEventListener('click',handleHubAction);
  backdrop.addEventListener('click', () => backdrop.classList.remove('open'));
  document.getElementById('ash-close-btn')?.addEventListener('click', () => backdrop.classList.remove('open'));
  document.getElementById('ash-refresh-btn')?.addEventListener('click', () => loadHubState(true));
  backdrop.querySelectorAll('.ash-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      switchTab(tabBtn.getAttribute('data-tab'));
    });
  });

  setTimeout(() => { loadHubState(false); loadRouterState(); }, 1500);
  setInterval(() => { loadHubState(false); loadRouterState(); }, 60000);
  let botsCache = [];
  let lastBotsFetchAt = 0;
  let botsFetchInFlight = null;
  let wasRunning = false;
  let lastRunNoteHtml = '';
  let liveBotTimer = null;

  async function refreshBotsCache(force = false, maxAgeMs = 8000) {
    if (!force && botsCache.length > 0 && Date.now() - lastBotsFetchAt < maxAgeMs) return botsCache;
    if (botsFetchInFlight) return botsFetchInFlight;
    lastBotsFetchAt = Date.now();
    botsFetchInFlight = (async () => {
      try {
        const r = await fetch('/api/hub/bots-meta', { credentials: 'include' });
        if (r.ok) {
          const d = await r.json();
          const list = Array.isArray(d) ? d : (Array.isArray(d?.bots) ? d.bots : null);
          if (list) botsCache = list;
        }
      } catch {}
      return botsCache;
    })();
    try {
      return await botsFetchInFlight;
    } finally {
      botsFetchInFlight = null;
    }
  }

  function formatModelLabel(modelId) {
    const id = String(modelId || '').trim();
    if (!id) return '';
    const map = {
      'claude-opus-5-6': 'Claude Opus 5.6',
      'claude-sonnet-5-6': 'Claude Sonnet 5.6',
      'claude-opus-5-5': 'Claude Opus 5.5',
      'claude-sonnet-5-5': 'Claude Sonnet 5.5',
      'claude-haiku-5-5': 'Claude Haiku 5.5',
      'gemini-pro-orchestrator-neon': 'Orchestrator Neon',
      'gemini-pro-orchestrator-argon': 'Orchestrator Argon',
      'gemini-3.8-flash': 'Gemini 3.8 Flash',
      'gemini-4-neon': 'Gemini 4 Neon',
      'gemini-helium': 'Gemini Helium',
      'gpt-6.2-sol': 'GPT-6.2 Sol',
      'gpt-6-luna': 'GPT-6 Luna',
      'gpt-oss-120b-medium': 'GPT-OSS 120B'
    };
    if (map[id]) return map[id];
    let pretty = id
      .replace(/^claude-([a-z]+)-(\d+)-(\d+)$/i, (_, f, a, b) => `Claude ${f[0].toUpperCase()}${f.slice(1)} ${a}.${b}`)
      .replace(/^gpt-oss-(\d+[a-z]*)(?:-.+)?$/i, (_, sz) => `GPT-OSS ${sz.toUpperCase()}`)
      .replace(/^gpt-([0-9.]+)-([a-z]+)$/i, (_, ver, tag) => `GPT-${ver} ${tag[0].toUpperCase()}${tag.slice(1)}`)
      .replace(/^gemini-([0-9.]+)-([a-z]+)$/i, (_, ver, tag) => `Gemini ${ver} ${tag[0].toUpperCase()}${tag.slice(1)}`);
    if (pretty === id) {
      pretty = id.split('-').map((p) => (/^[0-9.]+$/.test(p) ? p : (p[0] ? p[0].toUpperCase() + p.slice(1) : p))).join(' ');
    }
    return pretty;
  }

  const lastModels = new Map();
  async function readTurn(thread,turn,at){
    const key = thread + '~' + turn;
    if(lastModels.has(key)) return lastModels.get(key);
    const request = (async()=>{
      const url = '/api/usage/traces/'+encodeURIComponent(key)+'?at='+encodeURIComponent(at);
      const response = await fetch(url, {signal:AbortSignal.timeout(8000)});
      if(!response.ok) return '';
      const pending = [...((await response.json()).turns || [])];
      while(pending.length){
        const item=pending.pop();
        if(item.threadId===thread && item.turnId===turn && !item.running) return item.model || '';
        pending.push(...(item.children || []));
      }
      return '';
    })().catch(()=>'');
    lastModels.set(key,request);
    if(lastModels.size>80) lastModels.delete(lastModels.keys().next().value);
    if(!await request) setTimeout(()=>{if(lastModels.get(key)===request)lastModels.delete(key)},15000);
    return request;
  }

  async function updateRunningModelNote(){
    mountControls();
    const modelNotes = document.querySelectorAll('ash-turn-model');
    if (!modelNotes.length) document.querySelector('.ash-inline-model')?.remove();
    for(const el of modelNotes){
      const {thread,turn,at,busy,running}=el.dataset;
      const key=JSON.stringify([thread,turn,at,busy,running]);
      if (el.dataset.shown !== key) {
        document.querySelector('.ash-inline-model')?.remove();
        el.textContent = '';
        el.dataset.shown = key;
      }
      let model=running;
      if(busy==='yes' && !model){
        const bots=await refreshBotsCache(false,1800);
        model=bots.flatMap(bot=>bot.tasks||[]).find(task=>task.threadId===thread)?.runningModel?.model;
      }else if(busy!=='yes'){
        model=turn && await readTurn(thread,turn,at);
      }
      if(!el.isConnected || el.dataset.thread!==thread || el.dataset.turn!==turn || el.dataset.busy!==busy || el.dataset.running!==running)continue;
      const value=busy==='yes' ? (model?'Running · '+formatModelLabel(model):'Starting · awaiting model') :
        (model?'Last prompt · '+formatModelLabel(model):turn?'Last prompt · model unavailable':'');
      if(el.textContent!==value) el.textContent=value;
      const status = busy === 'yes' ? document.querySelector('.turn-presence [data-turn-status]') : null;
      const anchor = status?.closest('.turn-now-toggle') || status;
      let note = document.querySelector('.ash-inline-model');
      if (!anchor) {
        note?.remove();
        continue;
      }
      if (!note) {
        note = document.createElement('span');
        note.className = 'ash-inline-model';
      }
      const inlineValue = model ? formatModelLabel(model) : 'Identifying model?';
      if (note.textContent !== inlineValue) note.textContent = inlineValue;
      if (anchor.nextElementSibling !== note) anchor.after(note);
    }
  }
  const watchHeader=new MutationObserver(()=>updateRunningModelNote());
  watchHeader.observe(document.body,{attributes:true,subtree:true,attributeFilter:['data-thread','data-turn','data-busy','data-running']});
  // Swipe left or right on a bot answer to quote it into the message box as a reply.
  function quoteBotAnswerIntoComposer(msgEl) {
    const found = findVisibleComposer();
    if (!found || !found.ta) return;
    const raw = String(msgEl.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    if (!raw) return;
    const excerpt = raw.length > 500 ? raw.slice(0, 500).trimEnd() + ' …' : raw;
    const quoted = excerpt.split('\n').map((l) => `> ${l}`).join('\n') + '\n\n';
    const ta = found.ta;
    const next = quoted + (ta.value || '');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(ta, next); else ta.value = next;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
    try { ta.setSelectionRange(next.length, next.length); } catch {}
  }

  function installSwipeReply() {
    let start = null;
    document.addEventListener('touchstart', (e) => {
      const msg = e.target?.closest?.('[data-look="message-bot"]');
      if (!msg || e.touches.length !== 1) { start = null; return; }
      const t = e.touches[0];
      start = { msg, x: t.clientX, y: t.clientY, time: Date.now() };
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if (!start) return;
      const t = e.touches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dy) > 30 && Math.abs(dy) > Math.abs(dx)) start = null; // vertical scroll, not a swipe
    }, { passive: true });
    document.addEventListener('touchend', (e) => {
      if (!start) return;
      const s = start;
      start = null;
      const t = e.changedTouches[0];
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;
      if (Math.abs(dx) < 70 || Math.abs(dy) > 40 || Date.now() - s.time > 700) return;
      quoteBotAnswerIntoComposer(s.msg);
    }, { passive: true });
  }

  function formatShortTime(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    try {
      const dt = new Date(n);
      const now = new Date();
      if (
        dt.getFullYear() === now.getFullYear() &&
        dt.getMonth() === now.getMonth() &&
        dt.getDate() === now.getDate()
      ) {
        return dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      }
      return dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
    } catch {
      return '';
    }
  }

  function cleanPreviewText(raw) {
    const s = String(raw || '')
      .replace(/```[\s\S]*?```/g, ' [code] ')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}[#>]+\s*/gm, ' ')
      .replace(/(\*\*|__|~~|[`*])/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return s.length > 140 ? s.slice(0, 139) + '…' : s;
  }

  function summarizeChiefBot(bot) {
    const msgs = Array.isArray(bot?.messages) ? bot.messages : [];
    const tasks = Array.isArray(bot?.tasks) ? bot.tasks : [];
    const activeTasks = tasks.filter((t) => t && (t.busy || t.activity === 'working'));
    const working = !!(bot?.busy || bot?.activity === 'working' || activeTasks.length > 0);
    const waiting = !working && !!bot?.waitingForTeammates;
    const unread = !working && !waiting && !!bot?.unread;

    let lastReply = null;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (!m || m.role !== 'bot') continue;
      if (m.kind === 'text' && typeof m.text === 'string' && m.text.trim()) {
        lastReply = m;
        break;
      }
    }

    let activeStep = '';
    let activeAt = 0;
    if (working) {
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (!m) continue;
        if (m.role === 'user') break;
        if (m.kind === 'activity' && m.tool) {
          const spoken = String(m.tool.spoken || '').trim();
          const label = spoken
            ? spoken.charAt(0).toUpperCase() + spoken.slice(1)
            : (m.tool.name ? `Running ${m.tool.name}` : 'Working…');
          activeStep = label;
          activeAt = m.at || 0;
          if (m.tool.ok === undefined) break;
        }
      }
      if (!activeStep && activeTasks.length > 0) {
        const tTitle = String(activeTasks[0].title || '').trim();
        activeStep = tTitle ? `Working · ${tTitle}` : 'Working…';
        activeAt = activeTasks[0].updatedAt || 0;
      }
      if (!activeStep) activeStep = 'Working…';
    }

    const lastMsgAt = (msgs.length > 0 ? msgs[msgs.length - 1]?.at : 0) || 0;
    const ts = activeAt || lastReply?.at || lastMsgAt || 0;
    const preview = lastReply ? cleanPreviewText(lastReply.text) : '';
    const isWarn = /^⚠|quota reached|error:/i.test(preview);
    const statusText = working
      ? activeStep
      : waiting
        ? 'Waiting on teammate'
        : unread
          ? 'New reply'
          : 'Idle';

    return {
      working,
      waiting,
      unread,
      statusText,
      timeLabel: formatShortTime(ts),
      preview,
      isWarn
    };
  }

  async function updateChiefStatusCard(forceRefresh = false) {
    const heroBtn = document.querySelector('button[data-sidebar-hero]');
    if (!heroBtn || heroBtn.offsetParent === null || !heroBtn.parentElement) return;
    const heroRect = heroBtn.getBoundingClientRect();
    if (heroRect.width <= 0 || heroRect.height <= 0) return;

    const heroId = heroBtn.getAttribute('data-sidebar-hero') || '';
    const cachedChief = botsCache.find((b) => b && (b.id === heroId || b.chiefOfStaff));
    const maxAgeMs = cachedChief?.busy ? 2500 : 8000;
    await refreshBotsCache(forceRefresh || botsCache.length === 0, maxAgeMs);

    const bot = botsCache.find((b) => b && (b.id === heroId || b.chiefOfStaff));
    if (!bot) return;

    const info = summarizeChiefBot(bot);
    let card = heroBtn.parentElement.querySelector('#ash-chief-status');
    if (!card) {
      card = document.createElement('div');
      card.id = 'ash-chief-status';
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `${bot.name || 'Chief of Staff'} status`);
      card.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const btn = document.querySelector(`button[data-sidebar-hero="${heroId}"]`) || heroBtn;
        btn?.click?.();
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const btn = document.querySelector(`button[data-sidebar-hero="${heroId}"]`) || heroBtn;
          btn?.click?.();
        }
      });
      heroBtn.parentElement.appendChild(card);
    }

    const modeCls = info.working ? 'working' : info.waiting ? 'waiting' : info.unread ? 'unread' : '';
    const html = `
      <div class="ash-cs-top">
        <span class="ash-cs-dot"></span>
        <span class="ash-cs-state">${esc(info.statusText)}</span>
        ${info.timeLabel ? `<span class="ash-cs-time">· ${esc(info.timeLabel)}</span>` : ''}
      </div>
      ${info.preview ? `<div class="ash-cs-preview${info.isWarn ? ' warn' : ''}">${esc(info.preview)}</div>` : ''}
    `;

    const key = `${modeCls}|${html}`;
    if (card.dataset.ashKey !== key) {
      card.dataset.ashKey = key;
      card.className = modeCls;
      card.innerHTML = html;
      card.title = info.preview ? `${info.statusText} — ${info.preview}` : info.statusText;
    }
  }

  onLiveBotEvent = (force) => {
    if (liveBotTimer) clearTimeout(liveBotTimer);
    liveBotTimer = setTimeout(() => {
      liveBotTimer = null;
      updateRunningModelNote(!!force);
      updateChiefStatusCard(!!force);
    }, 250);
  };

  installSwipeReply();
  setTimeout(() => { updateRunningModelNote(true); updateChiefStatusCard(true); }, 250);
  setInterval(() => { updateRunningModelNote(false); updateChiefStatusCard(false); }, 900);
  }

  if (document.body) {
    mountHubOverlayDom();
  } else {
    window.addEventListener('DOMContentLoaded', mountHubOverlayDom, { once: true });
  }
})();
