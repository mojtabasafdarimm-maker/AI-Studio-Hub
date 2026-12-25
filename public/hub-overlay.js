// hub-overlay.js — Calm-by-Default AI Studio Hub Drawer + Cloudflare-Proof Live Event Stream
(() => {
  if (window.__AI_STUDIO_HUB_OVERLAY__) return;
  window.__AI_STUDIO_HUB_OVERLAY__ = true;

  // ---------------------------------------------------------------------------
  // The Hub panel: what needs you, what is running, what finished, how much each account has left.
  // One copy of the code, shown in the drawer over the chats and full-screen on /dashboard.
  // ---------------------------------------------------------------------------
  const PANEL_CSS = `
    .ash-panel { --p-bg: var(--color-panel, #f2f1ee); --p-card: var(--color-app, #fff); --p-ink: var(--color-ink, #0b0b0c); --p-ink2: var(--color-ink-secondary, #55555a);
      --p-line: color-mix(in srgb, var(--p-ink) 13%, transparent); --p-soft: color-mix(in srgb, var(--p-ink) 8%, transparent);
      --p-accent: var(--color-accent, #126fd4); --p-ok: var(--color-success, #007a44); --p-warn: var(--color-warning, #9c5b00); --p-bad: var(--color-danger, #cd2834);
      display: flex; flex-direction: column; background: var(--p-bg); color: var(--p-ink); font: 400 15px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-text-size-adjust: 100%; }
    .ash-panel * { box-sizing: border-box; }
    .ash-panel button, .ash-panel a { font: inherit; color: inherit; text-decoration: none; -webkit-tap-highlight-color: transparent; touch-action: manipulation; cursor: pointer; }
    .ash-panel button { border: 0; background: none; padding: 0; }
    .ash-panel :focus-visible { outline: 2px solid var(--p-accent); outline-offset: 2px; }
    .ash-p-head { display: flex; align-items: center; justify-content: space-between; padding: calc(6px + env(safe-area-inset-top)) 6px 6px 16px; min-height: 56px; }
    .ash-p-head h1 { font-size: 20px; font-weight: 700; margin: 0; }
    .ash-p-head > :last-child { display: grid; place-items: center; min-width: 44px; height: 44px; padding: 0 12px; border-radius: 12px; font-weight: 600; }
    .ash-p-head > a:last-child { color: var(--p-accent); }
    .ash-p-tabs { display: flex; gap: 2px; margin: 0 16px 8px; padding: 3px; border-radius: 13px; background: var(--p-soft); }
    .ash-panel .ash-p-tabs button { flex: 1; min-height: 44px; border-radius: 10px; font-size: 14px; font-weight: 600; color: var(--p-ink2); }
    .ash-panel .ash-p-tabs button[aria-selected=true] { background: var(--p-card); color: var(--p-ink); box-shadow: 0 1px 3px rgba(0,0,0,.14); }
    .ash-p-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 4px max(16px, env(safe-area-inset-right)) calc(24px + env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); }
    .ash-p-body > * { max-width: 640px; margin-inline: auto !important; }
    .ash-p-body h2 { font-size: 15px; font-weight: 700; margin: 18px auto 8px; }
    .ash-p-body h2 span { color: var(--p-ink2); font-weight: 500; }
    .ash-p-list { background: var(--p-card); border: 1px solid var(--p-line); border-radius: 14px; overflow: hidden; }
    .ash-p-list + .ash-p-list { margin-top: 10px; }
    .ash-p-row { display: flex; align-items: flex-start; gap: 10px; width: 100%; min-height: 56px; padding: 10px 14px; text-align: left; }
    .ash-p-row + .ash-p-row { border-top: 1px solid var(--p-line); }
    a.ash-p-row:active { background: var(--p-soft); }
    .ash-p-row > div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .ash-p-row b { font-weight: 600; }
    .ash-p-row p, .ash-p-note { margin: 1px 0 0; color: var(--p-ink2); font-size: 14px; }
    .ash-p-row p { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .ash-p-row time { flex: none; color: var(--p-ink2); font-size: 12.5px; line-height: 21px; }
    .ash-p-late { color: var(--p-warn) !important; }
    .ash-p-dot { flex: none; width: 9px; height: 9px; margin-top: 6px; border-radius: 50%; background: var(--p-accent); }
    .ash-p-dot.need { background: var(--p-warn); } .ash-p-dot.run { background: var(--p-ok); animation: ash-p-pulse 1.6s ease-in-out infinite; }
    @keyframes ash-p-pulse { 50% { opacity: .35; } }
    @media (prefers-reduced-motion: reduce) { .ash-p-dot.run { animation: none; } }
    .ash-p-btns { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 14px 12px 33px; }
    .ash-p-beside { display: flex; align-items: center; } .ash-p-beside .ash-p-row { flex: 1; min-width: 0; padding-right: 4px; } .ash-p-beside .ash-p-btns { padding: 10px 14px 10px 0; }
    .ash-panel .ash-p-btn { display: inline-grid; place-items: center; min-height: 44px; padding: 0 16px; border-radius: 11px; background: var(--p-soft); font-size: 14px; font-weight: 600; }
    .ash-panel .ash-p-btn.go { background: var(--p-accent); color: var(--color-accent-ink, #fff); }
    .ash-panel .ash-p-btn.wide { display: grid; width: 100%; margin-top: 10px; }
    @media (max-width: 360px) { .ash-p-btns { padding-left: 14px; } .ash-panel .ash-p-btn { padding: 0 12px; } }
    .ash-panel :is(button, input):disabled { opacity: .55; cursor: default; }
    .ash-p-state { padding: 26px 18px; text-align: center; color: var(--p-ink2); background: var(--p-card); border: 1px solid var(--p-line); border-radius: 14px; margin-top: 8px; }
    .ash-p-state b { display: block; color: var(--p-ink); font-size: 16px; margin-bottom: 4px; }
    .ash-p-state .ash-p-btn { margin-top: 14px; }
    .ash-p-stale { display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; margin-bottom: 10px; border-radius: 12px; background: color-mix(in srgb, var(--p-warn) 14%, transparent); font-size: 14px; }
    .ash-p-stale span { flex: 1; }
    .ash-panel summary { display: flex; align-items: center; min-height: 48px; font-weight: 600; font-size: 14px; color: var(--p-ink2); cursor: pointer; margin-top: 8px; }
    .ash-panel summary::before { content: '›'; font-size: 20px; width: 18px; transition: transform .15s; } .ash-panel details[open] > summary::before { transform: rotate(90deg) translateY(-2px); } .ash-panel summary::-webkit-details-marker { display: none; }
    .ash-p-acct { padding: 12px 14px; }
    .ash-p-acct > header, .ash-p-set { display: flex; align-items: center; gap: 12px; min-height: 44px; }
    .ash-p-acct > header div, .ash-p-set div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .ash-p-acct small, .ash-p-set small { display: block; color: var(--p-ink2); font-size: 12.5px; font-weight: 400; }
    .ash-p-acct.off .ash-p-meters { opacity: .5; }
    .ash-p-meters { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; margin-top: 8px; }
    .ash-p-meters h3 { grid-column: 1 / -1; margin: 6px 0 0; font-size: 12.5px; font-weight: 600; color: var(--p-ink2); }
    .ash-p-meter { font-size: 13px; color: var(--p-ink2); } .ash-p-meter b { font-size: 16px; color: var(--p-ink); font-variant-numeric: tabular-nums; }
    .ash-p-meter i { display: block; height: 6px; margin: 3px 0; border-radius: 3px; background: var(--p-soft); overflow: hidden; } .ash-p-meter i::after { content: ''; display: block; height: 100%; width: var(--v); border-radius: 3px; background: var(--c); }
    .ash-p-switch { flex: none; position: relative; width: 52px; height: 44px; display: grid; place-items: center; cursor: pointer; }
    .ash-p-switch input { position: absolute; inset: 0; margin: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
    .ash-p-switch i { width: 48px; height: 28px; border-radius: 14px; background: color-mix(in srgb, var(--p-ink) 25%, transparent); transition: background .15s; } .ash-p-switch i::after { content: ''; display: block; width: 24px; height: 24px; margin: 2px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.35); transition: transform .15s; }
    .ash-p-switch input:checked + i { background: var(--p-ok); } .ash-p-switch input:checked + i::after { transform: translateX(20px); } .ash-p-switch input:focus-visible + i { outline: 2px solid var(--p-accent); outline-offset: 2px; }
    .ash-p-find { width: 100%; height: 46px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--p-line); background: var(--p-card); color: var(--p-ink); font: inherit; font-size: 16px; }
    .ash-p-code { font: 700 26px/1.3 ui-monospace, Menlo, monospace; letter-spacing: .08em; }
    .ash-p-toast { position: absolute; left: 50%; bottom: calc(20px + env(safe-area-inset-bottom)); transform: translateX(-50%); width: max-content; max-width: 88%; padding: 10px 16px; border-radius: 12px; background: var(--p-ink); color: var(--p-bg); font-size: 14px; font-weight: 500; opacity: 0; transition: opacity .2s; pointer-events: none; }
    .ash-p-toast.on { opacity: 1; }
  `;
  const chatUrl = (botId, threadId) => threadId ? `/?thread=${encodeURIComponent(threadId)}${botId ? `&bot=${encodeURIComponent(botId)}` : ''}` : '/';
  const NO_ANSWER = "Can't reach your PC. It may be asleep, restarting or offline.";

  function createHubPanel(root, { page = false, openChat = null, onClose = null, onNow = null } = {}) {
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const css = document.createElement('style');
    css.textContent = PANEL_CSS;
    document.head.append(css);
    root.classList.add('ash-panel');
    root.innerHTML = `<div class="ash-p-head"><h1>Hub</h1>${page ? '<a href="/">Open chats</a>' : '<button type="button" data-act="close" aria-label="Close">✕</button>'}</div>
      <div class="ash-p-tabs" role="tablist"><button type="button" role="tab" data-tab="now">Now</button><button type="button" role="tab" data-tab="allowances">Allowances</button><button type="button" role="tab" data-tab="chats">PC chats</button></div>
      <div class="ash-p-body" tabindex="-1"></div><div class="ash-p-toast" role="status"></div>`;
    const body = root.querySelector('.ash-p-body');
    const toastEl = root.querySelector('.ash-p-toast');
    const toast = (msg) => { toastEl.textContent = msg; toastEl.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.classList.remove('on'), 3200); };

    // Every request ends: with an answer, or with a sentence the owner can act on.
    async function ask(url, { ms = 12000, body: send, ...opts } = {}) {
      let res;
      try {
        res = await window.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(ms), ...(send ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(send) } : {}), ...opts });
      } catch { throw new Error(NO_ANSWER); }
      if (res.status === 401) throw new Error('This device is signed out. Get a new sign-in link from the Hub on your PC.');
      const j = await res.json().catch(() => null);
      if (!res.ok || !j || j.ok === false) throw Object.assign(new Error(j?.error || NO_ANSWER), { status: res.status });
      return j;
    }

    const views = {
      now: { url: '/api/hub/now', ms: 12000, render: renderNow },
      allowances: { url: '/api/hub/allowances', ms: 25000, render: renderAllowances },
      chats: { url: '/api/hub/state?only=chats', ms: 20000, render: renderChats },
      devices: { url: '/api/hub/health', ms: 8000, render: renderDevices }
    };
    let tab = 'now';
    let shown = page;
    let painted = null;
    const more = new Set();

    async function load(name, extra = '') {
      const v = views[name];
      if (v.busy) return v.busy;
      v.slow = setTimeout(() => { v.waiting = true; paint(name); }, 4000);
      v.busy = (async () => {
        try { v.data = await ask(v.url + extra, { ms: v.ms }); v.at = Date.now(); v.error = ''; }
        catch (e) { v.error = e.message; }
        clearTimeout(v.slow);
        v.busy = null; v.waiting = false;
        const done = () => { if (name === 'now') onNow?.(v.data && withUnfinished(v.data), v.error); paint(name); };
        done();
        if (name === 'now' && !v.error && await loadUnfinished()) done();
      })();
      paint(name);
      return v.busy;
    }

    // Work that was started and dropped (hub loose-ends). Asked at most once a minute; without it the section is simply not there.
    let unfinished = null;
    let unfinishedAt = 0;
    async function loadUnfinished(force) {
      if (!force && Date.now() - unfinishedAt < 60000) return;
      unfinishedAt = Date.now();
      try { unfinished = await ask('/api/hub/loose-ends', { ms: 8000 }); }
      catch (e) { if (e.status === 404) unfinished = null; }
      return true;
    }
    const ASKS = new Set(['question', 'approval', 'needs-you']);
    const WATCHED = /^(failed|run-failed|stuck|routine-failed|routine-missed|needs-you)$/;
    /** One card per chat: what is live wins, then the unfinished list, which replaces the older watchdog items. */
    function withUnfinished(d) {
      if (!unfinished) return { ...d, unfinished: [], reminders: [] };
      const has = new Set(unfinished.items.map((i) => i.threadId).filter(Boolean));
      const live = d.needsYou.filter((n) => !(n.hide && WATCHED.test(n.kind)) && !(n.kind === 'failed' && has.has(n.threadId)));
      const covered = new Set(live.map((n) => n.threadId).filter(Boolean));
      const extra = unfinished.items.filter((i) => !covered.has(i.threadId));
      const busy = new Set(d.working.map((w) => w.threadId));
      const items = extra.filter((i) => !busy.has(i.threadId) || i.why === 'stuck').map((i) => ({ ...i, step: true, ...(/^\/lite\?/.test(i.url || '') ? { href: i.url } : {}) }));
      for (const i of items) covered.add(i.threadId);
      const rest = (list) => list.filter((r) => !covered.has(r.threadId));
      return { ...d, needsYou: [...live, ...items.filter((i) => ASKS.has(i.why))], unfinished: items.filter((i) => !ASKS.has(i.why)), reminders: unfinished.reminders || [], later: unfinished.later || 0, working: rest(d.working), finished: rest(d.finished) };
    }

    const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const ago = (ms) => {
      const m = Math.round((Date.now() - ms) / 60000);
      if (!ms) return '';
      return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 24 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
    };

    function paint(name = tab) {
      if (name !== tab || !shown) return;
      const v = views[name];
      let html;
      if (v.data) {
        html = (v.error ? `<div class="ash-p-stale"><span>${esc(v.error)} This is from ${clock(v.at)}.</span><button type="button" class="ash-p-btn" data-act="again">Try again</button></div>` : '') + v.render(v.data);
      } else if (v.error) {
        html = `<div class="ash-p-state" role="alert"><b>No answer</b>${esc(v.error)}<br><button type="button" class="ash-p-btn go" data-act="again">Try again</button></div>`;
      } else {
        html = `<div class="ash-p-state" role="status">${v.waiting ? '<b>Still waiting</b>Your PC is slow to answer. This stops by itself if it can\'t be reached.' : 'Checking…'}</div>`;
      }
      if (html === painted) return;
      painted = html;
      const target = name === 'chats' && v.data ? chatsList() : body;
      const top = body.scrollTop;
      target.innerHTML = html;
      body.scrollTop = top;
    }

    // ---- Now
    function link(row, cls, inner) {
      return `<a class="${cls}" href="${esc(row.href || chatUrl(row.botId, row.threadId))}"${row.href ? '' : ` data-bot="${esc(row.botId)}" data-thread="${esc(row.threadId)}"${row.current ? ' data-current' : ''}`}>${inner}</a>`;
    }
    function rows(list, key, line) {
      const all = more.has(key) || list.length <= 6;
      return `<div class="ash-p-list">${(all ? list : list.slice(0, 5)).map(line).join('')}</div>${all ? '' : `<button type="button" class="ash-p-btn wide" data-act="more" data-key="${key}">Show all ${list.length}</button>`}`;
    }
    function stepCard(i) {
      const step = (name, label, go) => `<button type="button" class="ash-p-btn${go ? ' go' : ''}" data-act="step" data-step="${name}" data-key="${esc(i.id)}">${label}</button>`;
      const open = i.threadId || i.href;
      const text = `<span class="ash-p-dot need"></span><div><b>${esc(i.bot)}${i.title ? `: ${esc(i.title)}` : ''}</b><p>${esc(i.reason)}</p></div><time>${ago(i.at)}</time>`;
      return `<div class="ash-p-list">${open ? link(i, 'ash-p-row', text) : `<div class="ash-p-row">${text}</div>`}<div class="ash-p-btns">${i.canFinish ? step('finish', 'Finish it', true) : open ? link(i, 'ash-p-btn go', i.href ? 'Open browser' : ASKS.has(i.why) ? 'Answer' : 'Open chat') : ''}${step('tomorrow', 'Tomorrow')}${step('drop', 'Drop it')}</div></div>`;
    }
    function renderNow(live) {
      const d = withUnfinished(live);
      const head = (t, n) => `<h2>${t} <span>${n}</span></h2>`;
      const need = (i) => {
        if (i.step) return stepCard(i);
        const opens = i.threadId || i.href;
        const buttons = [
          opens && link(i, 'ash-p-btn go', i.href ? 'Open browser' : i.kind === 'question' ? 'Answer' : 'Open chat'),
          i.retry && i.botId && i.threadId && `<button type="button" class="ash-p-btn" data-act="retry" data-bot="${esc(i.botId)}" data-thread="${esc(i.threadId)}">Try again</button>`,
          i.hide && `<button type="button" class="ash-p-btn" data-act="hide" data-key="${esc(i.hide)}">Hide</button>`
        ].filter(Boolean);
        const beside = buttons.length === 1; // a lone button fits next to the text
        const text = `<span class="ash-p-dot need"></span><div><b>${esc(i.title)}</b><p>${esc(i.text)}</p></div>${beside ? '' : `<time>${ago(i.at)}</time>`}`;
        return `<div class="ash-p-list${beside ? ' ash-p-beside' : ''}">${opens ? link(i, 'ash-p-row', text) : `<div class="ash-p-row">${text}</div>`}<div class="ash-p-btns">${buttons.join('')}</div></div>`;
      };
      const needs = more.has('needs') || d.needsYou.length <= 4 ? d.needsYou : d.needsYou.slice(0, 3);
      return (d.needsYou.length
        ? head('Needs you', d.needsYou.length) + needs.map(need).join('') + (needs.length < d.needsYou.length ? `<button type="button" class="ash-p-btn wide" data-act="more" data-key="needs">Show all ${d.needsYou.length}</button>` : '')
        : `<div class="ash-p-state"><b>Nothing needs you</b>${d.working.length ? '' : 'No bot is working right now.'}</div>`)
        + (d.working.length ? head('Working', d.working.length) + rows(d.working, 'working', (w) => link(w, 'ash-p-row', `<span class="ash-p-dot run"></span><div><b>${esc(w.name)}</b><p>${esc(w.text || 'Working on it')}</p>${w.quietSince ? `<p class="ash-p-late">Nothing new for ${ago(w.quietSince)}. It may be stuck.</p>` : ''}</div><time>${ago(w.at)}</time>`)) : '')
        + (d.finished.length ? head('Finished, not read yet', d.finished.length) + rows(d.finished, 'finished', (f) => link(f, 'ash-p-row', `<span class="ash-p-dot"></span><div><b>${esc(f.name)}</b><p>${esc(f.text)}</p></div><time>${ago(f.at)}</time>`)) : '')
        + (d.unfinished.length ? head('Left unfinished', d.unfinished.length) + (more.has('unfinished') || d.unfinished.length <= 4 ? d.unfinished : d.unfinished.slice(0, 3)).map(stepCard).join('') + (more.has('unfinished') || d.unfinished.length <= 4 ? '' : `<button type="button" class="ash-p-btn wide" data-act="more" data-key="unfinished">Show all ${d.unfinished.length}</button>`) : '')
        + (d.later ? `<p class="ash-p-note" style="margin-top:8px">${d.later} put off until later.</p>` : '')
        + (d.reminders.length ? head('Reminders', d.reminders.length) + d.reminders.map((m) => `<div class="ash-p-list"><div class="ash-p-row"><div><b>${esc(m.title)}</b><p${m.overdue ? ' class="ash-p-late"' : ''}>${m.overdue ? 'Was due ' : ''}${esc(new Date(m.at).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</p></div></div><div class="ash-p-btns" style="padding-left:14px"><button type="button" class="ash-p-btn go" data-act="step" data-step="done" data-key="${esc(m.id)}">Done</button><button type="button" class="ash-p-btn" data-act="step" data-step="tomorrow" data-key="${esc(m.id)}">Tomorrow</button></div></div>`).join('') : '')
        + (d.goodToKnow.length ? `<details${more.has('fyi') ? ' open' : ''} data-key="fyi"><summary>Good to know, nothing to do (${d.goodToKnow.length})</summary><div class="ash-p-list">${d.goodToKnow.map((g) => `<div class="ash-p-row"><div><b>${esc(g.title)}</b><p>${esc(g.text)}</p></div><time>${ago(g.at)}</time></div>`).join('')}</div></details>` : '')
        + '<button type="button" class="ash-p-btn wide" data-act="devices" style="margin-top:22px">Add another phone or computer</button>';
    }

    // ---- Allowances
    let router = null;
    let resets = null;
    let modes = null;
    let saving = false;
    const lastKnown = {};
    const resetBalanceUrl = "/C:/Users/msafdari/AppData/Local/AIStudioHub/openmausbot-data/hub-codex-reset-meters.json";
    const refill = (iso) => {
      const ms = Date.parse(iso) - Date.now();
      if (!(ms > 0)) return '';
      if (ms < 3600e3) return `refills in ${Math.max(1, Math.round(ms / 60000))} min`;
      return ms < 20 * 3600e3 ? `refills in ${Math.round(ms / 3600e3)} h` : `refills ${new Date(Date.parse(iso)).toLocaleString([], { weekday: 'short', hour: 'numeric' })}`;
    };
    function meter(key, label, w) {
      // An account that stops reporting for a moment keeps its last number until that window resets.
      let old = false;
      if (Number.isFinite(w?.remainingPercent)) lastKnown[key] = w;
      else if (lastKnown[key] && !(Date.parse(lastKnown[key].resetsAt) < Date.now())) { w = lastKnown[key]; old = true; }
      if (!Number.isFinite(w?.remainingPercent)) return `<div class="ash-p-meter"><b>?</b> ${label}<i style="--v:0"></i>not reported</div>`;
      const p = Math.max(0, Math.min(100, Math.round(w.remainingPercent)));
      const note = [refill(w.resetsAt), old ? 'last known' : ''].filter(Boolean).join(', ');
      return `<div class="ash-p-meter"><b>${p}%</b> ${label}<i style="--v:${p}%;--c:var(--p-${p <= 10 ? 'bad' : p <= 30 ? 'warn' : 'ok'})"></i>${esc(note)}</div>`;
    }
    const toggle = (attrs, on, label) => `<label class="ash-p-switch"><input type="checkbox" ${attrs}${on ? ' checked' : ''}${saving ? ' disabled' : ''} aria-label="${esc(label)}"><i></i></label>`;
    const left = (a) => { const n = [a.fiveHour, a.weekly].map((w) => w?.remainingPercent).filter(Number.isFinite); return n.length ? Math.min(...n) : null; };
    function accountsOf(d) {
      const off = new Set(d.disabledAccounts || []);
      const custom = (id) => /-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));
      const signedOut = (d.disconnected || []).filter((a) => a.email || a.assignedBots?.length || custom(a.instanceId) || off.has(a.instanceId)).map((a) => ({ ...a, signedOut: true }));
      const seen = new Set();
      return [...(d.accounts || []), ...(d.unmetered || []), ...signedOut].filter((a) => a?.instanceId && !seen.has(a.instanceId) && seen.add(a.instanceId)).map((a) => ({ ...a, off: off.has(a.instanceId), name: a.displayName || a.instanceId }));
    }
    function renderResets(accounts) {
      if (!Number.isFinite(resets?.observedAt) || Math.abs(Date.now() - resets.observedAt) > 20 * 60e3) return '';
      const day = (v) => Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric' }) : '';
      const lines = accounts.flatMap((a) => {
        const b = resets.accounts?.[a.instanceId];
        if (b?.status !== 'reported' || !Number.isSafeInteger(b.availableCount) || b.availableCount < 1) return [];
        const ends = (Array.isArray(b.details) ? b.details : []).map((c) => day(c.expiresAt)).filter(Boolean);
        return [`<div class="ash-p-row"><div><b>${esc(a.name)}</b><p>${b.availableCount} to use${ends.length ? `, expires ${esc(ends.join(' and '))}` : ''}</p></div></div>`];
      });
      return lines.length ? `<h2>Earned Codex resets</h2><div class="ash-p-list">${lines.join('')}</div>` : '';
    }
    function renderAllowances(d) {
      const accounts = accountsOf(d);
      const low = accounts.filter((a) => !a.off && left(a) !== null && left(a) <= 10);
      const card = (a) => {
        const pools = (Array.isArray(a.models) ? a.models : []).filter((p) => p.windows?.length);
        const gemini = a.driver === 'antigravity' || /^antigravity/.test(a.instanceId);
        return `<div class="ash-p-list ash-p-acct${a.off ? ' off' : ''}"><header><div><b>${esc(a.name)}</b>${/@/.test(a.email || '') ? `<small>${esc(a.email)}</small>` : ''}${a.off ? '<small>Off: bots leave this account alone</small>' : ''}</div>${toggle(`data-account="${esc(a.instanceId)}"`, !a.off, `Bots may use ${a.name}`)}</header>
          ${a.signedOut ? '<p class="ash-p-note">Signed out. Sign in again on your PC.</p>' : a.fiveHour || a.weekly || pools.length || lastKnown[a.instanceId + ':5'] ? `<div class="ash-p-meters">${gemini && pools.length ? '<h3>Gemini</h3>' : ''}${meter(a.instanceId + ':5', '5-hour', a.fiveHour)}${meter(a.instanceId + ':w', 'week', a.weekly)}${pools.map((p) => `<h3>${esc(p.name)}</h3>`
            + meter(`${a.instanceId}:${p.name}:5`, '5-hour', p.windows.find((w) => /5-hour|pool/i.test(w.label || ''))) + meter(`${a.instanceId}:${p.name}:w`, 'week', p.windows.find((w) => /weekly/i.test(w.label || '')))).join('')}</div>` : '<p class="ash-p-note">This account does not say how much is left.</p>'}</div>`;
      };
      return `<p class="ash-p-note" style="margin:6px auto 12px">${low.length ? `<b class="ash-p-late">Almost empty: ${esc(low.map((a) => a.name).join(', '))}.</b> ` : ''}${accounts.length ? 'How much is left on each account. The switch decides if bots may use it.' : ''}</p>
        ${accounts.map(card).join('') || '<div class="ash-p-state">No AI accounts are signed in yet.</div>'}
        <button type="button" class="ash-p-btn wide" data-act="recheck"${views.allowances.busy ? ' disabled' : ''}>${views.allowances.busy ? 'Checking…' : `Checked ${clock(d.observedAt || views.allowances.at)}. Check again`}</button>
        ${renderResets(accounts)}
        <h2>Choosing the AI</h2><div class="ash-p-list"><div class="ash-p-row ash-p-set"><div><b>Pick the best AI for each message</b><small>${router?.enabled === false ? 'Off: every bot stays on the AI you gave it.' : 'On: the Hub matches the AI to the job.'}</small></div>${router ? toggle('data-router', router.enabled, 'Pick the best AI for each message') : ''}</div></div>
        <details${more.has('modes') ? ' open' : ''} data-key="modes"><summary>Bots that must stay on one account</summary>${modes ? `<p class="ash-p-note" style="margin:0 auto 8px">When an account is nearly empty the Hub moves its bots to another one, and back later. Switch a bot off here to keep it where it is.</p><div class="ash-p-list">${modes.map((b) => `<div class="ash-p-row ash-p-set"><div><b>${esc(b.name)}</b><small>${esc(b.account || '')}</small></div>${toggle(`data-mode="${esc(b.id)}"`, b.mode !== 'fixed', `Hub may move ${b.name}`)}</div>`).join('')}</div>` : `<p class="ash-p-note">${esc(views.allowances.modesError || 'Checking…')}</p>`}</details>`;
    }
    async function loadAllowances() {
      ask('/api/hub/router').then((r) => { router = r; paint('allowances'); }).catch(() => {});
      window.fetch(resetBalanceUrl, { cache: 'no-store', signal: AbortSignal.timeout(5500) }).then((r) => r.ok ? r.json() : null).then((r) => { resets = r; paint('allowances'); }).catch(() => {});
      await load('allowances');
      const d = views.allowances.data;
      if (d && Date.now() - (d.observedAt || 0) > 3 * 60e3) load('allowances', '?refresh=1');
    }
    function loadModes() {
      if (modes) return;
      ask('/api/hub/dashboard-data', { ms: 30000 }).then((d) => { modes = d.bots; }).catch((e) => { views.allowances.modesError = e.message; }).finally(() => paint('allowances'));
    }

    // ---- PC chats
    let query = '';
    let found = null;
    let findTimer = null;
    const source = (o) => ({ antigravity: 'Antigravity', vscode: 'VS Code' }[String(o || '').toLowerCase()] || 'Codex');
    function chatsList() {
      let list = body.querySelector('.ash-p-results');
      if (!list) {
        body.innerHTML = `<input class="ash-p-find" type="search" placeholder="Find an old chat on your PC" aria-label="Find an old chat on your PC" enterkeyhint="search" value="${esc(query)}"><div class="ash-p-results"></div>`;
        list = body.querySelector('.ash-p-results');
      }
      return list;
    }
    function renderChats(d) {
      const chat = (c, open) => `<div class="ash-p-list"><div class="ash-p-row"><div><b>${esc(c.title)}</b><p>${esc(open ? String(c.reason || '').replace(/^(Paused mid-task|Open CHECKPOINT\.md item): /, 'Last: ').replace(/^Unanswered prompt: /, 'Never answered: ') : c.snippet || '')}</p><p>${esc([source(c.origin), c.projectName].filter(Boolean).join(' · '))}</p></div><time>${ago(c.updatedMs || (c.hoursIdle ? Date.now() - c.hoursIdle * 3600e3 : 0))}</time></div>
        <div class="ash-p-btns" style="padding-left:14px"><button type="button" class="ash-p-btn go" data-act="continue" data-key="${esc(c.id)}">Continue here</button>${open ? `<button type="button" class="ash-p-btn" data-act="drop" data-key="${esc(c.id)}">Hide</button>` : ''}</div></div>`;
      if (query) {
        if (found?.q !== query) return '<div class="ash-p-state" role="status">Looking…</div>';
        return found.error ? `<div class="ash-p-state">${esc(found.error)}</div>` : found.list.length ? `<h2>Found <span>${found.list.length}</span></h2>${found.list.map((c) => chat(c)).join('')}` : `<div class="ash-p-state">No old chat mentions “${esc(query)}”.</div>`;
      }
      const open = d.radar?.stalledTasks || [];
      const some = more.has('open') || open.length <= 6 ? open : open.slice(0, 5);
      const ids = new Set(open.map((c) => c.id));
      const recent = (d.recentNative || []).filter((c) => !ids.has(c.id));
      return (open.length ? `<h2>Left unfinished <span>${open.length}</span></h2>${some.map((c) => chat(c, true)).join('')}${some.length < open.length ? `<button type="button" class="ash-p-btn wide" data-act="more" data-key="open">Show all ${open.length}</button>` : ''}` : '')
        + (recent.length ? `<h2>Recent</h2>${recent.map((c) => chat(c)).join('')}` : open.length ? '' : '<div class="ash-p-state">Chats you had in Antigravity, Codex or VS Code on your PC show up here, so a bot can carry them on.</div>');
    }
    function find() {
      clearTimeout(findTimer);
      const q = query;
      if (!q) { paint('chats'); return; }
      findTimer = setTimeout(async () => {
        let next;
        try { next = { q, list: (await ask('/api/hub/search?q=' + encodeURIComponent(q), { ms: 15000 })).matches || [] }; }
        catch (e) { next = { q, error: e.message }; }
        if (q === query) { found = next; paint('chats'); }
      }, 350);
      paint('chats');
    }

    // ---- Add a device
    let pair = null;
    function renderDevices(d) {
      return `<h2>Add another phone or computer</h2><div class="ash-p-list ash-p-acct">${pair
        ? `<p class="ash-p-note">Open this link on the other device. It works once, within 24 hours.</p><p class="ash-p-code">${esc(pair.code)}</p><p class="ash-p-note" style="word-break:break-all">${esc(pair.link)}</p><button type="button" class="ash-p-btn go wide" data-act="share">${navigator.share ? 'Send the link' : 'Copy the link'}</button>`
        : '<p class="ash-p-note">You get a private link. Whoever opens it can use your Hub, so only send it to your own devices.</p><button type="button" class="ash-p-btn go wide" data-act="pair">Make a sign-in link</button>'}</div>
        <p class="ash-p-note" style="margin-top:14px">${d.tunnelStatus === 'active' ? 'Your Hub can be reached from outside your home.' : 'Your Hub can only be reached from your PC right now. It keeps trying to connect by itself.'}</p>
        ${d.gatewayUrl ? `<p class="ash-p-note" style="word-break:break-all">Its address: ${esc(d.gatewayUrl)}</p>` : ''}`;
    }

    // ---- wiring
    function show(name) {
      tab = name;
      painted = null;
      root.querySelectorAll('[role=tab]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
      body.innerHTML = '';
      body.scrollTop = 0;
      views[name].error = '';
      paint();
      if (name === 'allowances') loadAllowances(); else load(name);
    }
    async function press(btn, doing, work, done) {
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = doing;
      try { await work(); if (done) toast(done); }
      catch (e) { toast(e.message); btn.disabled = false; btn.textContent = label; }
    }
    const acts = {
      close: () => onClose?.(),
      again: () => { views[tab].error = ''; unfinishedAt = 0; tab === 'allowances' ? loadAllowances() : load(tab); },
      more: (b) => { more.add(b.dataset.key); paint(); },
      devices: () => show('devices'),
      recheck: () => load('allowances', '?refresh=1'),
      retry: (b) => press(b, 'Sending…', async () => { await ask('/api/hub/retry', { ms: 30000, body: { botId: b.dataset.bot, threadId: b.dataset.thread } }); setTimeout(() => load('now'), 3000); }, 'Sent. The bot is trying again.'),
      hide: (b) => press(b, 'Hiding…', async () => { await ask('/api/hub/attention/ack', { body: { keys: [b.dataset.key] } }); await load('now'); }),
      step: (b) => press(b, 'One moment…', async () => {
        const again = async () => { await loadUnfinished(true); painted = null; paint('now'); };
        try { toast((await ask(`/api/hub/loose-ends/${b.dataset.step}`, { ms: 30000, body: { id: b.dataset.key } })).text); await again(); }
        catch (e) { if (e.status === 409) await again(); throw e; }
      }),
      drop: (b) => press(b, 'Hiding…', async () => { await ask('/api/hub/dismiss-stalled', { body: { threadId: b.dataset.key } }); const r = views.chats.data.radar; r.stalledTasks = r.stalledTasks.filter((c) => c.id !== b.dataset.key); paint('chats'); }),
      continue: (b) => press(b, 'Starting…', async () => { const r = await ask('/api/hub/continue-in-omb', { ms: 30000, body: { threadId: b.dataset.key } }); go(r.botId, r.threadId); }),
      pair: (b) => press(b, 'Making a link…', async () => { pair = await ask('/api/hub/pair-link', { method: 'POST' }); paint('devices'); }),
      share: async () => {
        try { if (navigator.share) await navigator.share({ url: pair.link }); else { await navigator.clipboard.writeText(pair.link); toast('Copied'); } }
        catch (e) { if (e.name !== 'AbortError') toast('Press and hold the link to copy it.'); }
      }
    };
    const go = (botId, threadId, current) => openChat ? openChat(botId, threadId, current) : location.assign(chatUrl(botId, threadId));
    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-tab], [data-act], a[data-thread]');
      if (!t || t.disabled) return;
      if (t.dataset.tab) show(t.dataset.tab);
      else if (t.dataset.act) acts[t.dataset.act](t);
      else if (openChat && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go(t.dataset.bot, t.dataset.thread, t.dataset.current !== undefined); }
    });
    root.addEventListener('toggle', (e) => {
      const key = e.target.dataset?.key;
      if (!key) return;
      if (e.target.open) more.add(key); else more.delete(key);
      if (key === 'modes' && e.target.open) loadModes();
    }, true);
    root.addEventListener('input', (e) => { if (e.target.matches('.ash-p-find')) { query = e.target.value.trim(); find(); } });
    root.addEventListener('change', async (e) => {
      const { account, router: isRouter, mode } = e.target.dataset;
      const on = e.target.checked;
      if (account === undefined && isRouter === undefined && mode === undefined) return;
      saving = true;
      try {
        if (account !== undefined) {
          const r = await ask('/api/hub/account-access', { body: { instanceId: account, allowed: on } });
          views.allowances.data.disabledAccounts = r.disabledAccounts;
          toast(on ? 'Bots may use this account again.' : 'Bots will leave this account alone. It stays signed in.');
        } else if (mode !== undefined) {
          await ask('/api/hub/bot-mode', { ms: 50000, body: { botId: mode, mode: on ? 'auto' : 'fixed' } });
          modes.find((b) => b.id === mode).mode = on ? 'auto' : 'fixed';
        } else router = await ask('/api/hub/router/toggle', { body: { enabled: on } });
      } catch (err) { toast(err.message); }
      saving = false;
      painted = null;
      paint();
    });
    setInterval(() => { if (shown && !document.hidden && tab === 'now') load('now'); }, 20000);
    document.addEventListener('visibilitychange', () => { if (shown && !document.hidden && tab === 'now') load('now'); });
    if (page) show('now');
    return {
      open(name = 'now') { shown = true; show(name); },
      close() { shown = false; },
      get isOpen() { return shown; },
      refreshNow: () => load('now')
    };
  }

  if (document.currentScript?.dataset.hubPage !== undefined) { // /dashboard: just the panel, without the chats around it
    createHubPanel(document.getElementById('hub'), { page: true });
    return;
  }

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
  let lastEventAt = Date.now();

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
      this._ctrl = null; // the request on its way, if any
      this._consecutiveFailures = 0;
      activeEventSources.add(this);
      this._start();
    }

    async _poll() {
      if (this._closed || this._ctrl || document.hidden) return;
      const ctrl = this._ctrl = new AbortController();
      const abortTimer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const q = this._seq === null ? '' : `?since=${this._seq}`;
        const res = await origFetch(`/api/hub/events-poll${q}`, {
          cache: 'no-store',
          credentials: 'include',
          signal: ctrl.signal
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const payload = await res.json();
        if (this._closed || this._ctrl !== ctrl) return;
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
          if (q) lastEventAt = Date.now();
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
        if (this._ctrl !== ctrl) return; // given up on purpose after the phone woke up
        this._consecutiveFailures += 1;
        // Tolerate brief mobile hiccups (1-2 failed polls) before triggering OpenMausBot's "Reconnecting..." UI
        if (this._consecutiveFailures >= 3 && !this._closed && typeof this.onerror === 'function') {
          this.onerror(new Event('error'));
        }
      } finally {
        clearTimeout(abortTimer);
        if (this._ctrl === ctrl) this._ctrl = null;
      }
    }

    // Quick while something is happening, slower after a minute of silence, nothing while the phone is locked.
    _start(delay = 5) {
      this._timer = setTimeout(async () => {
        await this._poll();
        if (!this._closed) this._start(Date.now() - lastEventAt < 60000 ? 1200 : 3500);
      }, delay);
    }

    // A request sent before the phone was locked may never come back: drop it and ask again now.
    wake() {
      this._ctrl?.abort();
      this._ctrl = null;
      this._poll();
    }

    close() {
      this._closed = true;
      this.readyState = 2; // CLOSED
      activeEventSources.delete(this);
      if (this._timer) {
        clearTimeout(this._timer);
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
    lastEventAt = Date.now();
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
    banner.style.cssText = 'position:fixed;top:calc(16px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:99999;background:#0f172a;color:#f8fafc;border:1px solid #38bdf8;border-radius:14px;padding:12px 16px;box-shadow:0 12px 32px rgba(0,0,0,0.55);display:flex;align-items:center;gap:10px;max-width:min(92vw,420px);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:13px;';
    banner.innerHTML = `
      <div style="flex:1;min-width:0;">
        <div style="font-weight:700;color:#38bdf8;margin-bottom:2px;">One more tap</div>
        <div style="font-size:11.5px;color:#cbd5e1;">The sign-in page could not open by itself.</div>
      </div>
      <a href="${String(authUrl).replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer" id="ash-auth-open-link" style="display:grid;place-items:center;min-height:44px;padding:0 14px;border-radius:10px;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;font-weight:700;text-decoration:none;white-space:nowrap;">Open</a>
      <button id="ash-auth-dismiss" aria-label="Close" style="min-width:44px;height:44px;border-radius:10px;border:1px solid rgba(148,163,184,0.3);background:transparent;color:#94a3b8;cursor:pointer;">✕</button>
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
    if (document.hidden) return;
    lastEventAt = Date.now();
    for (const es of activeEventSources) es.wake();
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
    .ash-pill-seg {display:inline-flex;align-items:center;gap:6px;border:0;background:transparent;color:inherit;font:inherit;font-size:14px;
      line-height:1.3;border-radius:10px;cursor:pointer;padding:4px 12px;min-height:36px;text-decoration:none;touch-action:manipulation}
    .ash-pill-seg:hover,.ash-pill-seg:focus-visible {background:var(--color-inset,rgba(128,128,128,.12))}
    .ash-pill-seg:disabled {opacity:.6}
    #ash-shortcuts .ash-pill-seg {font-size:13px}
    html[data-ash-needs] #ash-btn-hub::after, html[data-ash-needs] button[aria-label="Open bot list"]::after {
      content:var(--ash-needs); min-width:18px; height:18px; padding:0 5px; box-sizing:border-box; border-radius:9px;
      background:var(--color-warning,#9c5b00); color:var(--color-app,#fff); font:700 11px/18px system-ui,sans-serif; text-align:center }
    html[data-ash-needs] button[aria-label="Open bot list"]::after {position:absolute; top:-3px; right:-3px; pointer-events:none}
    #ash-summary {display:block; min-height:44px; margin:0 auto; padding:4px 14px; border:0; border-radius:12px; background:none;
      color:var(--color-ink-secondary,inherit); font-family:inherit; font-size:14px; font-weight:500; line-height:1.35; cursor:pointer; touch-action:manipulation}
    #ash-summary:hover,#ash-summary:focus-visible {background:var(--color-inset,rgba(128,128,128,.12))}
    #ash-summary b {font-weight:600; color:var(--color-warning,#9c5b00)}
    ash-turn-model {display:block;text-align:center;color:var(--color-ink-secondary);font-size:12px;
      line-height:1.4;padding:0 12px 4px;overflow-wrap:anywhere}
    ash-turn-model:empty, body:has(.ash-inline-model) ash-turn-model[data-busy="yes"] {display:none}
    .ash-inline-model {color:var(--color-ink-secondary);font-size:12px;line-height:1.4;
      flex:0 1 auto;min-width:0;overflow-wrap:anywhere}
    @media(max-width:768px),(pointer:coarse){.ash-pill-seg {min-height:44px} html.ash-chat-keyboard #ash-shortcuts {display:none}}
    #ash-backdrop {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: rgba(0, 0, 0, 0.4);
      display: none;
      justify-content: flex-end;
    }
    #ash-backdrop.open {
      display: flex;
    }
    #ash-drawer { position: relative; width: min(440px, 100vw); height: 100%; box-shadow: -8px 0 32px rgba(0, 0, 0, 0.3); }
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
    @media (hover: none) and (pointer: coarse) {
      [data-look="composer"] textarea {
        font-size: 16px !important;
      }
    }
    html.ash-chat-keyboard #root {
      height: var(--ash-chat-viewport-height);
      padding-bottom: 0;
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
  pill.innerHTML = '<button type="button" class="ash-pill-seg" id="ash-btn-hub">Hub</button><button type="button" class="ash-pill-seg" id="ash-btn-allowances">Allowances</button>';
  const shortcuts = document.createElement('div');
  shortcuts.id = 'ash-shortcuts';
  shortcuts.innerHTML = '<button type="button" class="ash-pill-seg" id="ash-btn-go" title="Send Go">Go</button><button type="button" class="ash-pill-seg" id="ash-btn-next" title="Ask for the next step">Next</button>';
  function mountControls(){
    const visible = selector => [...document.querySelectorAll(selector)].find(el=>el.getClientRects().length && el.offsetWidth);
    const footer = visible('[data-sidebar-footer]') || visible('[data-sidebar-phone-bar]') || visible('[data-sidebar-rail-footer]') || visible('aside[data-sidebar]');
    if(footer && pill.parentElement !== footer){ footer.prepend(pill); }
    const composer = findVisibleComposer()?.ta.closest('[data-look="composer"]');
    if(composer && composer.nextElementSibling !== shortcuts) composer.after(shortcuts);
    if(!composer) shortcuts.remove();
  }
  const backdrop = document.createElement('div');
  backdrop.id = 'ash-backdrop';
  backdrop.innerHTML = '<div id="ash-drawer" role="dialog" aria-modal="true" aria-label="Hub"></div>';
  document.body.appendChild(backdrop);
  const closeHub = () => { backdrop.classList.remove('open'); panel.close(); };
  const panel = createHubPanel(backdrop.firstChild, { onClose: closeHub, onNow: showNow, openChat });
  function openHub(tab) { backdrop.classList.add('open'); panel.open(tab); }
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeHub(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel.isOpen) closeHub(); });

  // Go to a chat. Its row in the bot list switches at once; only a bot's other chats need a page load.
  function openChat(botId, threadId, current) {
    const row = current && document.querySelector(`[data-sidebar-bot-row="${CSS.escape(botId || '')}"]`);
    if (!row) { location.assign(chatUrl(botId, threadId)); return; }
    closeHub();
    row.click();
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
    if (e.target?.closest?.('#ash-btn-allowances')) openHub('allowances');
    else if (e.target?.closest?.('#ash-btn-hub')) openHub('now');
  }
  pill.addEventListener('click',handleHubAction);
  shortcuts.addEventListener('click',handleHubAction);

  let botsCache = [];
  let lastBotsFetchAt = 0;
  let botsFetchInFlight = null;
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
  if (legacyLayout) new MutationObserver(()=>updateRunningModelNote()).observe(document.body,{attributes:true,subtree:true,attributeFilter:['data-thread','data-turn','data-busy','data-running']});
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
      // Swiping back from the screen edge, or sideways through a wide table or code, is not a reply.
      let wide = t.clientX < 28 || t.clientX > window.innerWidth - 28;
      for (let el = e.target; el && el !== msg && !wide; el = el.parentElement) wide = el.scrollWidth > el.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(el).overflowX);
      if (wide) { start = null; return; }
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

  // One line under the main bot (and a number on Hub and on the back arrow) for all bots together.
  const summary = document.createElement('button');
  summary.type = 'button';
  summary.id = 'ash-summary';
  summary.textContent = 'Checking your bots…';
  summary.addEventListener('click', (e) => { e.stopPropagation(); openHub('now'); });
  function showNow(d, error) {
    const needs = error ? 0 : d.needsYou.length;
    const html = error ? "Can't reach your PC" : [
      needs && `<b>${needs === 1 ? '1 thing needs you' : `${needs} things need you`}</b>`,
      d.working.length && `${d.working.length} working`,
      d.finished.length && `${d.finished.length} finished`,
      d.unfinished.length && `${d.unfinished.length} left unfinished`
    ].filter(Boolean).join(' · ') || 'Nothing needs you';
    if (summary.innerHTML !== html) summary.innerHTML = html;
    summary.classList.toggle('needs', needs > 0);
    if (needs) document.documentElement.style.setProperty('--ash-needs', `"${needs > 9 ? '9+' : needs}"`);
    document.documentElement.toggleAttribute('data-ash-needs', needs > 0);
  }
  function mountSummary() {
    const hero = document.querySelector('button[data-sidebar-hero]')?.parentElement;
    if (hero && summary.parentElement !== hero) hero.appendChild(summary);
  }
  let nowAt = 0;
  function refreshNow(gap = 0) {
    if (document.hidden || Date.now() - nowAt < gap) return;
    nowAt = Date.now();
    panel.refreshNow();
  }

  // While bots are busy events never stop, so refresh at a calm pace, but always once after the last one.
  onLiveBotEvent = () => {
    if (legacyLayout) updateRunningModelNote();
    liveBotTimer ||= setTimeout(() => { liveBotTimer = null; refreshNow(); }, Math.max(1200, nowAt + (panel.isOpen ? 4000 : 12000) - Date.now()));
  };

  installSwipeReply();
  const tick = () => {
    if (document.hidden) return;
    mountControls();
    mountSummary();
    refreshNow(45000);
    if (legacyLayout) updateRunningModelNote();
  };
  setTimeout(tick, 250);
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => refreshNow(3000));
  }

  if (document.body) {
    mountHubOverlayDom();
  } else {
    window.addEventListener('DOMContentLoaded', mountHubOverlayDom, { once: true });
  }
})();
