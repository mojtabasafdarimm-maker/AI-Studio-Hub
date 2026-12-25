// browser-help.mjs — "your bot needs you in the browser", from anywhere, in one tap.
//
// OpenMausBot already lets a bot ask for a sign-in (a card in that bot's chat, which expires after
// 30 minutes) and lets a person take the browser over. What was missing is everything around it:
//   - the request only showed inside that one chat, and Lite mode knew nothing about it
//   - Lite mode opened whichever tab came first and never paused the bot
//   - a bot that was refused while a person had control ended its turn, and handing the browser
//     back did not wake it, so the work stalled
// This module lists open requests across all bots, finds the bot's page, holds the browser while
// the person uses it, and always gets the bot going again afterwards.
//
// Never logs page contents or anything the person types.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DAY_MS = 24 * 3600e3;
const AWAY_MS = 5 * 60e3;    // the phone stopped looking at the page
const IDLE_MS = 12 * 60e3;   // still looking, but nothing tapped or typed
const KEEP_MS = 60e3;        // renew the engine's own 5-minute hold clock at most this often

const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

/**
 * Sign-in / "do this step for me" cards from the last 24 hours that still need the person.
 * status "waiting": the bot is waiting. status "expired": it gave up, and nobody has written in
 * that chat since, so the work is still sitting there.
 */
export function openBrowserRequests(dbFile, now = Date.now()) {
  let db;
  try { db = new DatabaseSync(dbFile, { readOnly: true, timeout: 2000 }); } catch { return []; }
  try {
    // The IN (...) list matches the engine's partial index messages_cards_at.
    const rows = db.prepare(
      "select id, thread_id, at, json from messages where kind in ('secret', 'signin', 'connector') and at > ? order by at desc limit 200"
    ).all(now - DAY_MS);
    const wroteSince = db.prepare("select 1 from messages where thread_id = ? and role = 'user' and at > ? limit 1");
    const seenThreads = new Set();
    const out = [];
    for (const row of rows) {
      const msg = parse(row.json);
      const card = msg?.signIn;
      if (msg?.kind !== 'signin' || !card || (card.place || 'browser') !== 'browser') continue;
      if (seenThreads.has(row.thread_id)) continue; // only the newest request of a chat counts
      seenThreads.add(row.thread_id);
      if (card.done || card.cancelled || card.superseded || card.answeredInChat || card.stopped) continue;
      const expired = card.expired === true || (card.expiresAt && card.expiresAt <= now);
      if (expired && wroteSince.get(row.thread_id, row.at)) continue;
      out.push({
        id: String(row.id),
        threadId: String(row.thread_id),
        at: Number(row.at),
        expiresAt: Number(card.expiresAt) || null,
        status: expired ? 'expired' : 'waiting',
        need: card.need || 'sign_in',
        text: String(card.instruction || `Sign in to ${card.site || 'the site'}`).slice(0, 300),
        site: String(card.site || hostOf(card.url)),
        url: String(card.url || '')
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    try { db.close(); } catch {}
  }
}

/** Tabs showing an address: the exact page if there is one, otherwise the same site. */
export function matchTabs(tabs, url) {
  if (!url) return [];
  const exact = tabs.filter((t) => t.url === url);
  return exact.length ? exact : tabs.filter((t) => hostOf(t.url) && hostOf(t.url) === hostOf(url));
}

export function createBrowserHelp({ ombPort, dataDir, getToken = () => '', liteBrowser, sendToBot }) {
  const base = `http://127.0.0.1:${ombPort}`;
  const holds = new Map(); // threadId -> hold
  const lost = new Map(); // threadId -> hold whose view closed by itself, so "hand back" still wakes the bot
  const dismissed = new Set(); // expired requests the person waved away
  let botsCache = { at: 0, data: [] };

  const headers = () => {
    const t = getToken();
    return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
  };

  async function call(method, url, body, ms = 12000) {
    const res = await fetch(base + url, {
      method,
      headers: headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(ms)
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data, error: typeof data.error === 'string' ? data.error : `HTTP ${res.status}` };
  }

  async function bots(maxAgeMs) {
    if (Date.now() - botsCache.at > maxAgeMs) {
      const r = await call('GET', '/api/bots');
      if (!r.ok) throw new Error(r.error);
      botsCache = { at: Date.now(), data: r.data.bots || [] };
    }
    return botsCache.data;
  }

  /** Profile ids that are the PC's own Chrome, the only browser Lite mode can show. */
  function chromeProfiles() {
    const cfg = parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8').replace(/^\uFEFF/, '')) || {};
    return new Set((cfg.browserProfiles || []).filter((p) => p?.browser === 'chrome').map((p) => p.id));
  }
  const usesChrome = (bot) => { try { return chromeProfiles().has(bot?.browserProfile); } catch { return false; } };

  const ownerOf = (list, threadId) =>
    list.find((b) => b.threadId === threadId || b.mainThreadId === threadId || (b.tasks || []).some((t) => t.threadId === threadId));
  const isBusy = (bot, threadId) => {
    const task = (bot?.tasks || []).find((t) => t.threadId === threadId);
    return !!task && (task.busy === true || task.activity === 'running');
  };

  function requests() {
    return openBrowserRequests(path.join(dataDir, 'messages.db')).filter((r) => !dismissed.has(r.id));
  }

  /** @param {{working?: boolean}} opts working: also list bots that are busy right now (Lite mode only). */
  async function list({ working = false } = {}) {
    const open = requests();
    const all = open.length || working || holds.size ? await bots(working ? 3000 : 15000) : [];
    const items = open.map((r) => {
      const bot = ownerOf(all, r.threadId);
      return { ...r, botId: bot?.id || null, bot: bot?.name || 'A bot', inLite: usesChrome(bot) };
    }).filter((r) => r.botId);
    const held = [...holds.values()].map((h) => ({ botId: h.botId, threadId: h.threadId, bot: h.bot }));
    const out = { ok: true, requests: items, held };
    if (working) {
      out.working = all.filter(usesChrome).flatMap((b) => (b.tasks || [])
        .filter((t) => isBusy(b, t.threadId) && !holds.has(t.threadId))
        .map((t) => ({ botId: b.id, threadId: t.threadId, bot: b.name, task: String(t.title || '') })));
    }
    return out;
  }

  // ---------- holding the browser ----------
  const action = (h, body) => call('POST', `/api/bots/${encodeURIComponent(h.botId)}/browser/action?threadId=${encodeURIComponent(h.threadId)}`,
    { viewerId: h.viewerId, ...body });

  function drop(h) {
    if (holds.get(h.threadId) === h) holds.delete(h.threadId);
    h.closed = true;
    clearInterval(h.timer);
    h.abort.abort();
  }

  /** Follow the engine's live view: it carries the viewer id and the bot's current tab. */
  async function follow(h, ready) {
    // No width/height: asking for a size would resize the person's real Chrome window.
    const res = await fetch(`${base}/api/bots/${encodeURIComponent(h.botId)}/browser/live?threadId=${encodeURIComponent(h.threadId)}`,
      { headers: headers(), signal: h.abort.signal });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`);
    }
    let buf = '';
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const data = buf.slice(0, i).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n');
        buf = buf.slice(i + 2);
        const m = parse(data);
        if (!m) continue;
        if (m.viewerId) { h.viewerId = m.viewerId; ready(); }
        if (Array.isArray(m.tabs)) h.tabs = m.tabs;
        // Unacknowledged pictures make the engine close the view, and with it the hold.
        if (m.data && m.seq !== undefined) action(h, { type: 'ack', seq: m.seq }).catch(() => {});
        if (m.type === 'error' && !h.viewerId) throw new Error(m.message || 'The browser view could not open.');
      }
    }
  }

  async function take(bot, threadId) {
    const old = holds.get(threadId);
    if (old) { touch(true); return old; }
    const h = {
      botId: bot.id, bot: bot.name, threadId, viewerId: null, tabs: null, botTab: null, abort: new AbortController(), closed: false,
      wasBusy: isBusy(bot, threadId), present: Date.now(), used: Date.now(), renewed: Date.now(), timer: null
    };
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('The bot\'s browser did not answer. Try again.')), 12000);
      follow(h, () => { clearTimeout(t); resolve(); })
        .then(() => { throw new Error('The browser view closed.'); })
        .catch((e) => { clearTimeout(t); reject(e); if (!h.closed) { if (holds.has(threadId)) lost.set(threadId, h); drop(h); } });
    });
    const r = await action(h, { type: 'take' });
    if (!r.ok) { drop(h); throw new Error(r.error); }
    holds.set(threadId, h);
    lost.delete(threadId);
    h.timer = setInterval(() => {
      const now = Date.now();
      if (now - h.present > AWAY_MS || now - h.used > IDLE_MS) handBack(threadId, { auto: true }).catch(() => {});
    }, 15000);
    h.timer.unref?.();
    return h;
  }

  /** Called for every Lite request, so the hold lasts exactly as long as the person is there. */
  function touch(used) {
    const now = Date.now();
    for (const h of holds.values()) {
      h.present = now;
      if (used) h.used = now;
      if (now - h.renewed > KEEP_MS) {
        h.renewed = now;
        action(h, { type: 'take' }).catch(() => {});
      }
    }
  }

  async function waitFor(check, ms = 2000) {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (check()) return true;
    return false;
  }

  /**
   * Put the bot on its own tab. The engine follows every new tab in the shared Chrome, so a page
   * the person opens for themselves would otherwise become the bot's page. It does not always
   * report that, so this never trusts "already there". A closed tab just makes this do nothing.
   */
  async function onBotTab(h) {
    if (!h.botTab || h.closed) return;
    const r = await action(h, { type: 'tab-select', tabId: h.botTab }).catch(() => null);
    if (r?.ok) await waitFor(() => h.closed || h.tabs?.some((t) => t.tabId === h.botTab && t.active));
  }

  /** Give the browser back. A bot that was stopped by the pause is told to carry on. */
  async function handBack(threadId, { auto = false } = {}) {
    const h = holds.get(threadId) || lost.get(threadId);
    if (!h) return { ok: true, resumed: false };
    lost.delete(threadId);
    await onBotTab(h);
    if (!h.closed) await action(h, { type: 'release' }).catch(() => {});
    drop(h);
    if (!h.wasBusy) return { ok: true, resumed: false };
    // A request that is still open has its own way back (the card); don't answer it from here.
    if (requests().some((r) => r.threadId === threadId && r.status === 'waiting')) return { ok: true, resumed: false };
    const bot = ownerOf(await bots(0), threadId);
    if (!bot || isBusy(bot, threadId)) return { ok: true, resumed: false };
    await sendToBot(h.botId, threadId, auto
      ? 'I have stepped away from the browser and it is yours again. Take a fresh look at the page and carry on with what you were doing.'
      : 'I am finished in the browser and it is yours again. Take a fresh look at the page and carry on with what you were doing.');
    return { ok: true, resumed: true };
  }

  // ---------- what the phone can do with a request ----------
  async function find(id) {
    const item = (await list()).requests.find((r) => r.id === id);
    if (!item) throw Object.assign(new Error('That request is already finished.'), { status: 409 });
    return item;
  }

  /** Bring up the page the bot is on, or was on when it asked (url), and return its Chrome tab. */
  async function showTab(h, url) {
    if (h) {
      await waitFor(() => h.tabs?.length);
      const mine = url ? matchTabs(h.tabs || [], url) : (h.tabs || []);
      h.botTab = (mine.find((t) => t.active) || mine.at(-1))?.tabId || h.botTab;
      await onBotTab(h);
      url = h.tabs?.find((t) => t.tabId === h.botTab)?.url || url;
    }
    // Chrome lists the most recently used tab first, which settles two tabs on the same address.
    const tab = matchTabs(await liteBrowser.tabs(), url)[0] || (url ? await liteBrowser.newTab(url) : null);
    if (tab) await liteBrowser.activateTab(tab.id).catch(() => {});
    return tab?.id || null;
  }

  /** Pause the bot and return the tab it is stuck on. */
  async function open(id) {
    const item = await find(id);
    if (!item.inLite) return { ok: true, request: item, tabId: null, held: false };
    let h = null;
    let note = '';
    try { h = await take(ownerOf(await bots(15000), item.threadId), item.threadId); } catch (e) { note = e.message; }
    return { ok: true, request: item, tabId: await showTab(h, item.url), held: !!h, note };
  }

  /** Take the browser over while a bot is working, for a quick step. */
  async function takeOver(threadId) {
    const bot = ownerOf(await bots(0), threadId);
    if (!bot) throw Object.assign(new Error('That chat no longer exists.'), { status: 404 });
    if (!usesChrome(bot)) throw Object.assign(new Error(`${bot.name} uses its own separate browser, which this page can't show.`), { status: 409 });
    const h = await take(bot, threadId);
    return { ok: true, held: true, bot: bot.name, tabId: await showTab(h, '') };
  }

  async function finish(id, { skip = false, note = '' } = {}) {
    const item = await find(id);
    const said = String(note || '').trim().slice(0, 500);
    const h = holds.get(item.threadId);
    if (h) await onBotTab(h);
    if (item.status === 'waiting') {
      const extra = skip ? said : [said, item.need === 'sign_in' ? 'If the page still looks signed out, reload it.' : ''].filter(Boolean).join(' ');
      const r = await call('POST', `/api/bots/${encodeURIComponent(item.botId)}/sign-in-cards/${encodeURIComponent(id)}/${skip ? 'cancel' : 'done'}`,
        { threadId: item.threadId, note: extra });
      if (r.ok) {
        // Settling the card hands the browser back in the engine and wakes the bot.
        if (h) drop(h);
        return { ok: true, resumed: r.data.resumed !== false };
      }
      if (r.status !== 409) throw new Error(r.error);
      // It ran out in this very moment: carry on below as an expired request.
    }
    if (h) { await action(h, { type: 'release' }).catch(() => {}); drop(h); }
    dismissed.add(id);
    if (skip) return { ok: true, resumed: false };
    try {
      await sendToBot(item.botId, item.threadId,
        `You were waiting for me: "${item.text}" That is done now.${said ? ` ${said}` : ''} Reload the page, check it worked, and carry on with the task.`);
    } catch (e) {
      dismissed.delete(id);
      throw e;
    }
    return { ok: true, resumed: true };
  }

  return { list, open, takeOver, handBack, finish, touch };
}
