// loose-ends.mjs — brings back what was started and then forgotten.
//
// A chat that simply stops (the bot asked something, said "I'll do that next", hit an error or never
// answered) used to stay silent for ever. This module finds those chats, adds the failures and
// questions from hub-watchdog.mjs and the reminders bots save, and decides what to say and when:
//   - a new failure or question: at the next chance, but never at night
//   - an unfinished chat: at 6 pm, at most three a day, again after 2 and 7 days, then one weekly line
//   - a reminder: at its time
// telegram-bridge.mjs fetches outbox(), sends it, and reports back with told(). Nothing counts as
// told before Telegram took it. The Hub's own pages use list() and the same buttons.
//
// It makes no model calls. "Finish it" and answers cost one normal turn of that bot.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const MIN = 60e3;
const H = 60 * MIN;
const DAY = 24 * H;
const FIRST_DAYS = 14;        // how far back the very first look goes
const GAPS = [0, 2, 5];       // days before telling it the 1st, 2nd and 3rd time (day 0, 2 and 7)
const MAX_AT_ONCE = 3;
const LIST_MAX = 8;
const DAILY_HOUR = 18;
const MORNING = 8;
const NIGHT = 22;
const SCAN_MS = 5 * MIN;
const QUIET_BOTS = ['Parlez']; // practice chats end in a question on purpose
const FINISH = 'Finish this. If something is missing, make the sensible choice and tell me; ask only if you truly can\'t. '
  + 'Never make up facts about me. Do not send, submit, buy, publish or delete anything without asking me first.';

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const hash = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 10);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const fail = (status, message) => Object.assign(new Error(message), { status });
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** The app opens a chat only from these two; it ignores a chat in the path and shows the newest one. */
const chatUrl = (threadId, botId) => {
  const q = new URLSearchParams({ ...(threadId ? { thread: threadId } : {}), ...(botId ? { bot: botId } : {}) }).toString();
  return q ? `/?${q}` : '/';
};
/** Bot text without its formatting marks, on one line. */
const plain = (s) => String(s || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^[ \t]*(#+|[-*>]|\d+\.)[ \t]+/gm, '').replace(/\*{1,3}|`{1,3}|__/g, '').replace(/\s+/g, ' ').trim();

// ---------- time (the PC's own clock) ----------
const awake = (t) => { const h = new Date(t).getHours(); return h >= MORNING && h < NIGHT; };
/** The latest 6 pm that has already passed, so a PC that was off then catches up when it is back. */
const lastDaily = (now) => {
  const d = new Date(now);
  d.setHours(DAILY_HOUR, 0, 0, 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  return d.getTime();
};
const tomorrow = (now) => { const d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); };
const ago = (ms) => (ms < 5 * MIN ? 'just now' : ms < H ? `${Math.round(ms / MIN)} minutes ago`
  : ms < 36 * H ? `${count(Math.round(ms / H), 'hour', 'hours')} ago` : `${Math.round(ms / DAY)} days ago`);

// ---------- reading a chat ----------
const LAST_ASK = `select at, text from messages where thread_id = ? and role = 'user' and kind = 'text'
  and json_extract(json, '$.sendId') is not null and json_extract(json, '$.peerAsk') is null
  and json_extract(json, '$.relayed') is null order by at desc limit 1`;
const AFTER = `select at, kind, text, json_extract(json, '$.turnSucceeded') ok, json_extract(json, '$.tool.name') like 'stopped: You stopped%' stopped,
  json_extract(json, '$.goalRun.status') goal, json_extract(json, '$.card') card
  from messages where thread_id = ? and at >= ? and role = 'bot'
  and kind in ('text', 'error', 'options', 'goal.run', 'digest', 'activity') order by at desc, rowid desc limit 40`;
const RECENT = "select role, text from messages where thread_id = ? and kind in ('text', 'options') order by at desc limit 6";

const PROMISE = /\b(i['’]ll|i will|i['’]m going to|next,? i\b|still (running|working)|in the background|in progress|not (yet )?(done|finished|complete)|remaining (step|part|item)s?|next steps?:)/i;
const NOT_PROMISE = /\b(i['’]ll|i will) (be here|wait|remember|keep (that|this|it) in mind|stop)\b/i;
const OFFER = /\b(would you like|do you want|want me to|shall i|should i|let me know if|anything else|happy to)\b/i;
const EXTRA = /\b(also|another|anything else|else|more|further|instead)\b/i;
const hasEnded = (r) => r.kind === 'digest' || r.kind === 'error' || (r.kind === 'activity' && r.ok === 0) || (r.kind === 'text' && r.ok != null);

/** Why a chat is unfinished, from its bot messages since the person last wrote (newest first), or null. */
export function classify(rows) {
  if (rows.some((r) => r.stopped)) return null; // the person pressed Stop
  const goal = rows.find((r) => r.goal)?.goal;
  const last = rows.find((r) => r.kind === 'text' && String(r.text || '').trim());
  const ended = rows.find(hasEnded);
  for (const r of rows) {
    const card = r.kind === 'options' ? parse(r.card) : null;
    if (!card?.requestId || card.answered || card.dismissed) continue;
    const said = plain([card.title, card.subtitle].filter(Boolean).join(' ') || r.text);
    // Typing in the chat answers a question, but never an approval.
    return { why: card.requestType === 'permission' || card.tool ? 'approval' : 'question', at: r.at, last: said, minH: 3 };
  }
  const line = (last ? String(last.text) : '').trim().split('\n').filter((s) => s.trim()).at(-1) || '';
  const quote = plain(line);
  if (ended && (ended.kind === 'error' || ended.ok === 0)) return { why: 'broke', at: ended.at, last: '', minH: 1 };
  if (['paused', 'blocked', 'limit-reached', 'needs-input', 'failed'].includes(goal)) return { why: 'goal', at: rows[0].at, last: quote, minH: 3 };
  if (!last) return { why: 'silent', at: null, last: '', minH: 1 };
  if (/[?？؟]["'”)]*$/.test(quote)) {
    const sentence = quote.split(/(?<=[.!])\s+/).at(-1);
    return OFFER.test(sentence) && EXTRA.test(sentence) ? null : { why: 'question', at: last.at, last: quote, minH: 18 };
  }
  const end = String(last.text).trim().slice(-400);
  return PROMISE.test(end) && !NOT_PROMISE.test(end) ? { why: 'promise', at: last.at, last: quote, minH: 18 } : null;
}

// "Finish it" lets a bot carry on without asking, so it is only offered when nothing in the recent
// talk hints at an action that reaches other people, costs money or can't be undone.
const RISKY = /\b(sen[dt]|sending|e-?mail|mail|messag|text (him|her|them)|whatsapp|sms|repl(y|ies)|respond|forward|post(s|ed|ing)?\b|publish|tweet|shar(e|ing)|submit|upload|invit|book|reserv|buy|bought|order|purchas|pay|paid|checkout|subscri|unsubscri|renew|donat|transfer|refund|bank|invoice|bid|sell|trade|apply|application|regist|sign(ing)? up|enrol|vote|delet|remov|eras|wip(e|ing)|clean|clear|empty|trash|overwrit|replac|reset|format|uninstall|cancel|mov(e|ing)|renam|deploy|push|merg|releas|install|restart|shut|call(ing)?\b|phone|schedul|appointment|calendar|approv|confirm|accept)/i;
const ENGLISH = /\b(the|and|for|with|this|that|you|your|my|please|what|which|how|is|are|of|to)\b/i;
export function safeToFinish(texts) {
  const all = texts.map((t) => String(t || '').slice(0, 1500)).join('\n');
  // Not English: this list can't judge it, so don't offer.
  if ((all.match(/[^\u0000-\u024f\u2000-\u2fff\ufe00-\ufeff\u{1f000}-\u{1faff}]/gu) || []).length > 3 || !ENGLISH.test(all)) return false;
  return !RISKY.test(all);
}

const isBusy = (t) => t.busy === true || t.activity === 'running' || Boolean(t.waitingForTeammates);

/** Chats the person started that stopped without finishing. Never looks at chats asked before `from`. */
export function findChats({ bots, db, armed = new Set(), quietBots = QUIET_BOTS, from = 0, now = Date.now() }) {
  const ask = db.prepare(LAST_ASK);
  const after = db.prepare(AFTER);
  const recent = db.prepare(RECENT);
  const out = [];
  for (const bot of bots) {
    if (quietBots.includes(bot.name)) continue;
    for (const t of bot.tasks || []) {
      if (t.routineRunId || t.archivedAt || t.closedBy || t.openedBy || isBusy(t) || armed.has(t.threadId)) continue;
      if (t.snoozedUntil === 0 || t.snoozedUntil > now) continue;
      const a = ask.get(t.threadId);
      if (!a || a.at < from) continue;
      const c = classify(after.all(t.threadId, a.at));
      if (!c || now - (c.at ?? a.at) < c.minH * H) continue;
      out.push({
        id: hash(t.threadId), botId: bot.id, bot: bot.name, threadId: t.threadId, stamp: a.at, at: c.at ?? a.at,
        title: clip(plain(t.title) || plain(a.text), 80), why: c.why, last: c.last, alerts: [],
        canReply: c.why !== 'approval',
        canFinish: c.why !== 'approval' && safeToFinish([t.title, ...recent.all(t.threadId).map((r) => r.text)])
      });
    }
  }
  return out;
}

const REASON = {
  question: (i) => `It asked: "${clip(i.last, 300)}"`,
  approval: (i) => `It needs your OK before it can go on${i.last ? `: "${clip(i.last, 200)}"` : '.'}`,
  promise: (i) => `It stopped after saying: "${clip(i.last, 250)}"`,
  goal: (i) => `Its goal stopped before the end${i.last ? `: "${clip(i.last, 200)}"` : '.'}`,
  broke: () => 'It stopped with an error.',
  silent: () => 'It never answered you.'
};

const ALERTS = {
  stuck: (a) => a.title.replace(/^.*? has been/, 'It has been'),
  failed: () => 'It could not finish',
  'run-failed': () => 'It stopped with an error',
  'needs-you': (a) => (a.key.startsWith('browser:') ? 'It stopped waiting for you in the browser' : 'It asked')
};

export function createLooseEnds({ ombPort, dataDir, file, getToken = () => '', gatewayUrl = '', sendToBot, attention, reminders, clock = Date.now }) {
  const born = clock();
  let ledger = null;
  let saved = '';
  let bots = [];
  let chatsCache = { at: 0, data: [], alerts: '' };
  let telegramAt = 0;

  // ---------- what was already said ----------
  // items[id]: stamp (when the person last wrote there), tells, toldAt, alerts (keys already told),
  // later (Tomorrow was pressed), closed (dropped or handed back to the bot), n (makes every note unique)
  function led() {
    if (!ledger) {
      try { saved = fs.readFileSync(file, 'utf8'); } catch {}
      ledger = { items: {}, groups: {}, watch: {}, ...parse(saved) };
    }
    return ledger;
  }
  function save() {
    const now = clock();
    for (const [id, e] of Object.entries(ledger.items)) if (now - e.seen > 60 * DAY) delete ledger.items[id];
    for (const [id, g] of Object.entries(ledger.groups)) if (now - g.at > 60 * DAY) delete ledger.groups[id];
    const text = JSON.stringify(ledger, null, 1);
    if (text === saved) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, text);
    fs.renameSync(`${file}.tmp`, file);
    saved = text;
  }

  // ---------- finding ----------
  async function loadBots() {
    const token = getToken();
    const res = await fetch(`http://127.0.0.1:${ombPort}/api/bots`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    bots = (await res.json()).bots || [];
  }

  function withDb(fn) {
    const db = new DatabaseSync(path.join(dataDir, 'messages.db'), { readOnly: true, timeout: 2000 });
    try { return fn(db); } finally { db.close(); }
  }

  /** Chats a bot will come back to by itself. */
  function armed() {
    const read = (name, key) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8'))[key] || []; } catch { return []; } };
    return new Set([...read('check-backs.json', 'checkBacks'), ...read('waits.json', 'waits')].map((x) => x?.threadId).filter(Boolean));
  }

  async function chats(now) {
    const news = alerts().map((a) => a.key).join();
    if (now - chatsCache.at >= SCAN_MS || news !== chatsCache.alerts) {
      await loadBots();
      chatsCache = { at: now, alerts: news, data: withDb((db) => findChats({ bots, db, armed: armed(), from: led().from, now })) };
    }
    return chatsCache.data.map((c) => ({ ...c, alerts: [] }));
  }

  /** One item per chat, however many things went wrong in it; a routine counts as one too. */
  const isRoutine = (a) => a.key.startsWith('routine:');
  const alertId = (a) => hash(isRoutine(a) ? a.key.split(':', 2).join(':') : (a.botId && a.threadId) || a.key);
  // A browser step that is still open has its own message, sent at once (browserAlerts in telegram-bridge.mjs).
  const alerts = () => attention.list().items.filter((a) => (ALERTS[a.kind] || isRoutine(a)) && !/^browser:.*:waiting$/.test(a.key));

  /** Failures and questions from the watchdog, joined to the chat they belong to. */
  function addAlerts(items, db) {
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const a of alerts()) {
      const bot = bots.find((b) => b.id === a.botId);
      const chat = (!isRoutine(a) && a.botId && a.threadId) || null;
      const task = chat && (bot?.tasks || []).find((t) => t.threadId === chat);
      const stamp = (chat && db.prepare(LAST_ASK).get(chat)?.at) || 0;
      const at = a.at || a.firstSeen;
      if (task?.archivedAt || (stamp > at && a.kind !== 'stuck')) continue; // put away, or answered since
      const id = alertId(a);
      const old = byId.get(id);
      if (old) { old.alerts.push(a.key); old.newsAt = Math.max(old.newsAt || 0, at); continue; }
      const detail = plain(String(a.detail || '').replace(/ ?Open \/lite\?help=.*$/, '').replace(/^Task: /, '').replace(/^"|"$/g, ''));
      const card = chat ? classify(db.prepare(AFTER).all(chat, 0)) : null;
      const texts = chat ? db.prepare(RECENT).all(chat).map((r) => r.text) : [];
      const help = /^browser:(.+):expired$/.exec(a.key)?.[1];
      const open = Boolean(chat && bot) && !help && card?.why !== 'approval' && a.kind !== 'stuck';
      const it = {
        id, botId: a.botId || null, bot: bot?.name || '', threadId: chat, alerts: [a.key], newsAt: at, alert: true, stamp, at,
        title: chat ? clip(plain(task?.title) || detail || 'Hand-off', 80) : plain(a.title),
        why: a.kind, last: detail, canReply: open, canFinish: open && safeToFinish([task?.title, detail, ...texts]),
        reason: chat ? `${ALERTS[a.kind](a)}${a.kind === 'stuck' || !detail || detail.startsWith('A hand-off') ? '.' : `: "${clip(detail, 250)}"`}` : detail,
        url: help ? `/lite?help=${encodeURIComponent(help)}` : chatUrl(a.threadId, a.botId)
      };
      byId.set(id, it);
      items.push(it);
    }
  }

  /** Everything open now, newest first, each with its ledger entry. */
  async function open(now) {
    const L = led();
    L.from ??= now - FIRST_DAYS * DAY;
    const items = await chats(now);
    withDb((db) => addAlerts(items, db));
    const out = [];
    for (const i of items.sort((a, b) => b.at - a.at)) {
      i.reason ??= REASON[i.why](i);
      i.url ??= chatUrl(i.threadId, i.botId);
      let e = L.items[i.id];
      if (e?.stamp !== i.stamp) e = L.items[i.id] = { stamp: i.stamp, tells: 0, n: 0, alerts: e?.alerts || [] };
      Object.assign(e, { seen: now - (e.seen || 0) > DAY ? now : e.seen, botId: i.botId, bot: i.bot, threadId: i.threadId, title: i.title });
      // Something new went wrong since the last message about this chat.
      const fresh = i.newsAt > (e.toldAt || 0) && i.alerts.some((k) => !e.alerts.includes(k));
      if (e.closed && !fresh) continue;
      if (e.closed) { delete e.closed; e.tells = 0; }
      if (fresh && e.later) delete e.later;
      i.e = e;
      i.later = e.later > now;
      // A bot that keeps retrying can fail several times in a row: at most one message an hour.
      i.soon = !i.later && ((fresh && now - (e.toldAt || 0) >= H) || Boolean(e.later));
      out.push(i);
    }
    return out;
  }

  // ---------- wording ----------
  const link = (url) => (/^https:/.test(gatewayUrl) ? { text: 'Open', url: gatewayUrl + url } : null); // Telegram refuses local addresses
  const press = (text, step, id) => ({ text, callback_data: `l:${step}:${id}` });
  const line = (i, now) => (i.threadId ? `"${i.title}" (${[i.bot, ago(now - i.at)].filter(Boolean).join(', ')}). ${i.reason}`
    : `${i.title} (${ago(now - i.at)}). ${i.reason}`);

  function card(i, now, id = `item:${i.id}:${i.stamp.toString(36)}-${i.e.n}`) {
    const can = i.canReply ? '\nReply to this message to answer, or:' : '';
    return {
      id, item: i.id, threadId: i.threadId, text: `${i.alert ? '' : 'Unfinished: '}${line(i, now)}${can}`,
      buttons: [
        [...(i.canFinish ? [press('Finish it', 'finish', i.id)] : []), press('Tomorrow', 'tomorrow', i.id)],
        [press('Drop it', 'drop', i.id), link(i.url)].filter(Boolean)
      ]
    };
  }

  function group(ids, extra) {
    const id = hash(ids.join());
    const old = led().groups[id];
    led().groups[id] = { ...old, at: clock() - (old?.at || 0) > DAY ? clock() : old.at, ids, ...extra };
    return id;
  }

  /** One message for several: the first `top` in words with a button each, the rest as a number. */
  function many(type, items, heading, now, top = LIST_MAX) {
    const shown = items.slice(0, top);
    const rest = items.slice(top);
    const all = group(items.map((i) => i.id), { top });
    const buttons = shown.map((i, n) => [press(`${n + 1} · ${clip(i.title, 40)}`, 'show', i.id)]);
    let tail = '';
    if (rest.length) {
      const g = group(rest.map((i) => i.id));
      tail = `\n\n${count(rest.length, 'older one is', 'older ones are')} open too.`;
      buttons.push([press(`Show ${rest.length} older`, 'list', g), press(`Drop ${rest.length} older`, 'drop-all', g)]);
    } else if (type === 'list') buttons.push([press('Drop all of these', 'drop-all', all)]);
    return {
      id: type === 'list' ? '' : `${type}:${all}:${items.reduce((n, i) => n + i.e.n, 0)}`, buttons,
      text: `${heading}\n\n${shown.map((i, n) => `${n + 1}. ${line(i, now)}`).join('\n\n')}${tail}`.slice(0, 4000)
    };
  }

  // ---------- reminders ----------
  const dueOf = (r) => Date.parse(r.dueAt || '') || 0;
  const pending = () => reminders.load().filter((r) => !r.completed);
  function reminderCard(r, now, id = `rem:${r.id}:${dueOf(r).toString(36)}`) {
    const due = dueOf(r);
    const was = due && now - due > H ? ` (was for ${new Date(due).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })})` : '';
    return { id, text: `Reminder: ${r.title}${was}`, buttons: [[press('Done', 'done', r.id), press('Tomorrow', 'tomorrow', r.id)]] };
  }
  function reminderList(list, id) {
    const g = group(list.map((r) => r.id), { reminders: true });
    const day = (r) => (dueOf(r) ? ` (${new Date(dueOf(r)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})` : '');
    const more = list.length > 15 ? `\nand ${list.length - 15} more` : '';
    return {
      id: id ?? `rems:${g}:${list.reduce((n, r) => n + dueOf(r), 0).toString(36)}`,
      text: `${list.length} reminders that never reached you:\n\n${list.slice(0, 15).map((r) => `• ${clip(String(r.title), 120)}${day(r)}`).join('\n')}${more}`,
      buttons: [[press('Show one by one', 'list', g), press('Clear all', 'drop-all', g)]]
    };
  }
  function dueReminders(now) {
    const L = led();
    // Reminders saved without a time never come up by themselves; the first message includes the old ones.
    const due = pending().filter((r) => !r.notified && (dueOf(r) ? dueOf(r) <= now : !L.reminders));
    // One the person set for tonight arrives tonight. Older ones wait for the morning.
    const ready = due.filter((r) => awake(now) || (dueOf(r) && now - dueOf(r) < H));
    if (!due.length && !L.reminders) L.reminders = now;
    const old = ready.filter((r) => now - dueOf(r) > DAY);
    const several = ready.length > MAX_AT_ONCE ? ready : old.length > 1 ? old : [];
    return [...(several.length ? [reminderList(several)] : []), ...ready.filter((r) => !several.includes(r)).map((r) => reminderCard(r, now))];
  }
  function setReminders(ids, change) {
    const list = reminders.load();
    const hit = list.filter((r) => ids.includes(r.id));
    for (const r of hit) Object.assign(r, change);
    if (hit.length) reminders.save(list);
    return hit.length;
  }

  // ---------- after "Finish it" or an answer ----------
  /** Bring the bot's answer back, so the person doesn't have to go and look. */
  function answers(now) {
    const L = led();
    const out = [];
    for (const [threadId, w] of Object.entries(L.watch)) {
      const task = bots.find((b) => b.id === w.botId)?.tasks?.find((t) => t.threadId === threadId);
      if (!task || now - w.since > 3 * DAY) { delete L.watch[threadId]; continue; }
      if (isBusy(task) || (!awake(now) && now - w.since > H)) continue;
      const rows = withDb((db) => db.prepare(AFTER).all(threadId, w.since));
      if (rows.some((r) => r.stopped)) { delete L.watch[threadId]; continue; }
      const c = classify(rows);
      if (!rows.some(hasEnded) && !['question', 'approval'].includes(c?.why)) continue;
      const said = String(rows.find((r) => r.kind === 'text' && String(r.text || '').trim())?.text || '').trim();
      const body = c?.why === 'broke' || c?.why === 'approval' || !said ? REASON[c?.why || 'broke'](c || {})
        : said.length > 1500 ? `…${said.slice(-1500)}` : said;
      out.push({
        id: `back:${threadId}:${w.since.toString(36)}`, item: hash(threadId), threadId,
        text: `${w.bot} on "${w.title}":\n\n${body}${c?.why === 'question' ? '\n\nReply to this message to answer.' : ''}`,
        buttons: [[link(chatUrl(threadId, w.botId))].filter(Boolean)].filter((r) => r.length)
      });
    }
    return out;
  }

  // ---------- for telegram-bridge.mjs ----------
  /** What to send now. The same note keeps the same id until told() is called with it. */
  async function outbox() {
    const now = clock();
    const L = led();
    telegramAt = now;
    const out = dueReminders(now);
    try {
      if (Object.keys(L.watch).length) {
        await loadBots();
        out.push(...answers(now));
      }
      const items = (await open(now)).filter((i) => !i.later);
      if (!awake(now)) return out;
      if (!L.startedAt) {
        // The very first time everything goes into one message, so wait for the watchdog's first look.
        if (!attention.list().lastRun?.at && now - born < 10 * MIN) return out;
        if (!items.length) L.startedAt = now;
        else {
          out.push(items.length === 1 ? card(items[0], now, `first:${group([items[0].id], { top: 1 })}:0`)
            : many('first', items, 'Unfinished work from the last 2 weeks:', now, MAX_AT_ONCE));
        }
        return out;
      }
      const soon = items.filter((i) => i.soon);
      if (soon.length > MAX_AT_ONCE) out.push(many('now', soon, `${soon.length} things need you:`, now));
      else out.push(...soon.map((i) => card(i, now)));

      const slot = lastDaily(now);
      const rest = items.filter((i) => !i.soon);
      if (L.day?.slot !== slot) {
        const due = rest.filter(({ e }) => e.tells < GAPS.length && (!e.tells || now - e.toldAt >= GAPS[e.tells] * DAY - 12 * H));
        const old = rest.filter(({ e }) => e.tells >= GAPS.length);
        const week = old.some(({ e }) => now - e.toldAt >= 7 * DAY - 12 * H) && now - (L.weekAt || 0) >= 7 * DAY - 12 * H;
        L.day = { slot, notes: due.slice(0, MAX_AT_ONCE).map((i) => [i.id, i.e.n]), old: week ? old.map((i) => i.id) : [] };
      }
      out.push(...rest.filter((i) => L.day.notes.some(([id, n]) => id === i.id && n === i.e.n)).map((i) => card(i, now)));
      const old = rest.filter((i) => L.day.old.includes(i.id));
      if (old.length) {
        const g = group(old.map((i) => i.id));
        out.push({
          id: `week:${g}:${slot.toString(36)}`, text: `${count(old.length, 'older thing is', 'older things are')} still open.`,
          buttons: [[press('Show', 'list', g), press(old.length > 1 ? 'Drop all' : 'Drop it', 'drop-all', g)]]
        });
      }
    } catch (e) {
      console.warn('[Loose ends]', e.message);
    } finally {
      save();
    }
    return out;
  }

  /** Telegram accepted this note. */
  function told(noteId) {
    const now = clock();
    const L = led();
    const [type, ref] = String(noteId).split(':');
    const g = L.groups[ref];
    if (type === 'rem' || type === 'rems') {
      setReminders(type === 'rem' ? [ref] : g?.ids || [], { notified: true, notifiedAt: new Date(now).toISOString() });
      L.reminders ??= now;
    } else if (type === 'back') {
      const w = L.watch[ref];
      delete L.watch[ref];
      const at = w && withDb((db) => db.prepare(LAST_ASK).get(ref)?.at);
      if (at) L.items[hash(ref)] = { stamp: at, tells: 1, n: 1, alerts: [], toldAt: now, seen: now, botId: w.botId, bot: w.bot, threadId: ref, title: w.title };
    } else {
      const open = alerts();
      (type === 'item' ? [ref] : g?.ids || []).forEach((id, n) => {
        const e = L.items[id];
        if (!e) return;
        const keys = open.filter((a) => alertId(a) === id).map((a) => a.key);
        const back = e.later <= now; // "Tomorrow" was pressed and has come
        // Older ones from the first look go straight to the weekly line.
        e.tells = type === 'first' ? (n < g.top ? 1 : GAPS.length) : back ? 1 : e.tells + 1;
        e.n += 1;
        e.toldAt = now;
        if (back) delete e.later;
        if (keys.length) { know(e, keys); attention.told(keys); }
      });
      if (type === 'first') Object.assign(L, { startedAt: now, weekAt: now, day: { slot: lastDaily(now), notes: [], old: [] } });
      if (type === 'week') { L.weekAt = now; L.day.old = []; }
    }
    save();
    return { ok: true };
  }
  const know = (e, keys) => { e.alerts = [...new Set([...e.alerts, ...keys])].slice(-50); };

  // ---------- the buttons ----------
  async function find(id) {
    const i = (await open(clock())).find((x) => x.id === id);
    if (!i) throw fail(409, 'That is already dealt with.');
    return i;
  }
  /** Quiet from now on, until the person writes in that chat again or something new goes wrong there. */
  function close(i) {
    i.e.closed = clock();
    delete i.e.later;
    know(i.e, i.alerts);
    if (i.alerts.length) attention.ack(i.alerts);
  }
  async function tell(e, text, sendId) {
    const since = clock();
    await sendToBot(e.botId, e.threadId, text, sendId);
    led().watch[e.threadId] = { botId: e.botId, bot: e.bot, title: e.title, since };
    chatsCache.at = 0;
    return telegramOn() ? ' Its answer will come to Telegram.' : '';
  }

  const steps = {
    async finish({ id }) {
      const i = await find(id);
      if (!i.canFinish) throw fail(409, 'Open the chat for this one, so you can see what it does.');
      const more = await tell(i.e, FINISH, `loose-end-${i.id}-${i.stamp.toString(36)}-${i.e.n}`);
      close(i);
      return { text: `Told ${i.bot} to finish it.${more}` };
    },
    async answer({ id, text, sendId }) {
      const said = String(text || '').trim();
      if (!said || said.length > 8000) throw fail(400, 'Write an answer first.');
      const e = led().items[id];
      if (!e?.threadId || !e.botId) throw fail(409, 'I no longer know which chat that belongs to.');
      const more = await tell(e, said, /^[\w-]{16,80}$/.test(sendId || '') ? sendId : undefined);
      const i = (await open(clock()).catch(() => [])).find((x) => x.id === id);
      if (i) close(i);
      return { text: `Passed on to ${e.bot}.${more}` };
    },
    async tomorrow({ id }) {
      const later = tomorrow(clock());
      if (setReminders([id], { dueAt: new Date(later).toISOString(), notified: false, completed: false })) return { text: 'I\'ll remind you tomorrow at 9.' };
      const i = await find(id);
      i.e.later = later;
      know(i.e, i.alerts);
      return { text: 'I\'ll bring it back tomorrow at 9.' };
    },
    async drop({ id }) {
      close(await find(id));
      return { text: 'Dropped. The chat is still in the Hub.' };
    },
    async done({ id }) {
      if (!setReminders([id], { completed: true })) throw fail(409, 'That reminder is gone.');
      return { text: 'Done.' };
    },
    async show({ id }) {
      return { text: '', messages: [card(await find(id), clock(), '')] };
    },
    async list({ id }) {
      const now = clock();
      const g = led().groups[id];
      if (!g) throw fail(409, 'That list is too old. Open the Hub to see everything.');
      if (g.reminders) {
        const left = pending().filter((r) => g.ids.includes(r.id));
        const rest = left.slice(LIST_MAX);
        return { text: left.length ? '' : 'Nothing is left there.', messages: [...left.slice(0, LIST_MAX).map((r) => reminderCard(r, now, '')), ...(rest.length ? [reminderList(rest, '')] : [])] };
      }
      const items = (await open(now)).filter((i) => g.ids.includes(i.id));
      return { text: items.length ? '' : 'Nothing is left there.', messages: items.length ? [many('list', items, 'Still open:', now)] : [] };
    },
    async 'drop-all'({ id }) {
      const g = led().groups[id];
      if (!g) throw fail(409, 'That list is too old. Open the Hub to see everything.');
      if (g.reminders) return { text: `Cleared ${count(setReminders(g.ids, { completed: true }), 'reminder', 'reminders')}.` };
      const items = (await open(clock())).filter((i) => g.ids.includes(i.id));
      for (const i of items) close(i);
      return { text: `Dropped ${items.length}. The chats are still in the Hub.` };
    },
    async told({ id }) { return told(id); }
  };

  async function act(step, body = {}) {
    if (!Object.hasOwn(steps, step)) throw fail(404, 'Unknown step');
    try { return { ok: true, ...(await steps[step]({ ...body, id: String(body?.id || '') })) }; } finally { save(); }
  }

  /** For the Hub's own pages. */
  async function list() {
    const now = clock();
    const items = await open(now);
    save();
    return {
      ok: true, gatewayUrl,
      items: items.filter((i) => !i.later).map((i) => ({
        id: i.id, bot: i.bot, botId: i.botId, threadId: i.threadId, title: i.title, at: i.at, age: ago(now - i.at),
        why: i.why, reason: i.reason, last: i.last, url: i.url, canFinish: i.canFinish, canReply: i.canReply
      })),
      later: items.filter((i) => i.later).length,
      reminders: pending().filter((r) => dueOf(r)).sort((a, b) => dueOf(a) - dueOf(b))
        .map((r) => ({ id: r.id, title: String(r.title), at: dueOf(r), overdue: dueOf(r) <= now }))
    };
  }

  /** True while Telegram messages get through; then the watchdog's news goes out from here. */
  const telegramOn = () => clock() - telegramAt < 10 * MIN;

  return { list, act, outbox, telegramOn };
}
