// hub-now.mjs — One short answer for the phone: what needs the owner, what is running, what just finished.
//
// Merges the engine's live bots and questions with the watchdog's attention feed, once per chat, so the
// Hub panel, the bot-list line and /dashboard all say the same thing from one small request.

import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const HISTORY_MS = 7 * 24 * 3600e3; // unread replies older than this are not news
const QUIET_MS = 20 * 60e3;         // a run with no new step for this long is pointed out
const FYI = new Set(['quota-moved', 'quota-restored', 'account-low']); // nothing to do about these

const NEED_TITLES = {
  question: (bot) => `${bot} is asking you`,
  message: (bot) => `${bot} has a message for you`,
  'usage-limit': (bot) => `${bot} hit its usage limit`,
  'out-of-credit': (bot) => `${bot} is out of credit`,
  'signed-out': (bot) => `${bot} was signed out of its AI account`,
  connection: (bot) => `${bot} lost the connection to an app`,
  place: (bot) => `${bot} can't reach a computer it needs`
};

/** Chat text as one plain line. */
export function plainLine(raw, max = 180) {
  const s = String(raw || '')
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#+|>+|[-*+]|\d+\.)\s+/gm, '')
    .replace(/(\*\*|__|~~|[`*])/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

const plainError = (raw) => plainLine(String(raw || '').replace(/^error:\s*/i, '').replace(/^upstream HTTP \d+:\s*/i, ''));

/** The part of the open chat that matters: what was asked, the last answer, and whether the run broke. */
function readChat(messages = []) {
  let asked = '';
  let reply = '';
  let failed = '';
  let lastAt = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m) continue;
    lastAt = Math.max(lastAt, m.at || 0);
    if (m.role === 'bot' && !asked) {
      if (!reply && m.kind === 'text' && m.text) reply = plainLine(m.text);
      if (!reply && !failed && m.tool?.terminal && m.tool.ok === false) failed = plainError(m.tool.name) || 'It stopped with an error.';
    }
    // "[From OpenMausBot · …" lines are the engine talking to the bot, not the owner's request.
    if (m.role === 'user' && m.kind === 'text' && !/^\[From /.test(m.text || '')) { asked = plainLine(m.text, 120); break; }
  }
  return { asked, reply, failed, lastAt };
}

export function summarizeNow({ bots = [], needs = [], attention = [], readThread = () => [], now = Date.now() }) {
  const threads = new Map();
  for (const bot of bots) {
    if (!bot || bot.hidden) continue;
    const tasks = (bot.tasks?.length ? bot.tasks : [{ ...bot, title: '' }]).filter((t) => t?.threadId && !t.archivedAt);
    for (const t of tasks) {
      // The engine only sends the messages of the chat a bot has open; read the end of the others when they have news.
      const recent = now - (t.updatedAt || 0) < HISTORY_MS;
      const chat = readChat(t.threadId === bot.threadId ? bot.messages : t.unread && recent ? readThread(t.threadId) : []);
      threads.set(t.threadId, {
        bot, busy: !!t.busy, activity: t.activity, unread: !!t.unread, teammates: !!t.waitingForTeammates,
        since: t.turnStartedAt || t.updatedAt || 0,
        only: tasks.length === 1,
        at: Math.max(t.updatedAt || 0, chat.lastAt),
        title: /^main$/i.test(t.title || '') ? '' : plainLine(t.title, 60),
        asked: chat.asked, reply: chat.reply, failed: chat.failed
      });
    }
  }

  const needsYou = [];
  const goodToKnow = [];
  const covered = new Set(); // chats that already have a card
  const addNeed = (item) => { needsYou.push(item); if (item.threadId) covered.add(item.threadId); };

  // A browser step comes first: it has its own page to finish it on.
  const browserSteps = attention.filter((i) => /^browser:/.test(i.key || ''));
  for (const i of browserSteps) {
    const link = String(i.detail || '').match(/\/lite\?help=[\w-]+/)?.[0];
    if (i.threadId && threads.get(i.threadId)?.activity !== 'waiting-on-you' && /:waiting$/.test(i.key)) continue; // already answered
    addNeed({ id: i.key, kind: 'browser', title: i.title, text: String(i.detail || '').replace(/\s*Open \/lite\?help=\S+/, ''), botId: i.botId, threadId: i.threadId, at: i.firstSeen, ...(link ? { href: link } : {}), hide: i.key });
  }

  for (const n of needs) {
    const t = threads.get(n.threadId);
    const bot = t?.bot || bots.find((b) => b.id === (n.botId || n.botIds?.[0]));
    if (covered.has(n.threadId)) continue;
    // A limit or a sign-out stays in the engine's list for a day; once its chat was opened it is not news.
    if (!['question', 'message'].includes(n.kind) && t && !t.unread) continue;
    addNeed({
      id: `needs:${n.id}`, kind: n.kind, title: (NEED_TITLES[n.kind] || ((b) => `${b} needs you`))(bot?.name || 'A bot'),
      text: plainError(n.text), botId: bot?.id, threadId: n.threadId, at: n.at,
      retry: n.kind === 'usage-limit' || n.kind === 'signed-out'
    });
  }

  for (const [threadId, t] of threads) {
    if (covered.has(threadId)) continue;
    if (t.activity === 'waiting-on-you') {
      addNeed({ id: `wait:${threadId}`, kind: 'question', title: `${t.bot.name} is waiting for you`, text: t.asked || t.title, botId: t.bot.id, threadId, at: t.at });
    } else if (!t.busy && t.failed && t.unread) {
      addNeed({ id: `broke:${threadId}`, kind: 'failed', title: `${t.bot.name} stopped before finishing`, text: t.failed, botId: t.bot.id, threadId, at: t.at, retry: true });
    }
  }

  for (const i of attention) {
    if (browserSteps.includes(i) || (i.threadId && covered.has(i.threadId))) continue;
    if (/^needs:/.test(i.key || '')) continue; // the live list above is newer
    const t = threads.get(i.threadId);
    // Failed earlier but the chat has moved on since: nothing left to do.
    if (/failed/.test(i.kind || '') && t && (t.busy || (t.reply && !t.failed && t.at > (i.firstSeen || 0)))) continue;
    const item = { id: i.key, kind: i.kind, title: i.title, text: i.detail || '', botId: i.botId, threadId: i.threadId, at: i.firstSeen || i.lastSeen, hide: i.key };
    if (FYI.has(i.kind) || i.severity === 'info') goodToKnow.push(item);
    else addNeed({ ...item, retry: Boolean(i.botId && i.threadId && /stuck$|failed/.test(i.kind || '') && i.kind !== 'quota-stuck') });
  }

  const working = [];
  const finished = [];
  for (const [threadId, t] of threads) {
    if (covered.has(threadId)) continue;
    const row = { botId: t.bot.id, threadId, name: t.only || !t.title ? t.bot.name : `${t.bot.name}: ${t.title}` };
    if (t.busy || t.activity === 'working') {
      const quiet = t.at && now - t.at > QUIET_MS;
      working.push({ ...row, text: t.teammates ? 'Waiting for another bot' : t.asked || t.title, at: t.since, ...(quiet ? { quietSince: t.at } : {}) });
    } else if (t.unread && now - t.at < HISTORY_MS) {
      finished.push({ ...row, text: t.reply || 'New reply', at: t.at });
    }
  }
  // With a single chat the bot's row in the list always opens the right one; otherwise the app needs the full link.
  for (const row of [...needsYou, ...working, ...finished]) if (threads.get(row.threadId)?.only) row.current = true;
  const newest = (a, b) => (b.at || 0) - (a.at || 0);
  return {
    needsYou: needsYou.sort((a, b) => (b.kind === 'question' || b.kind === 'browser') - (a.kind === 'question' || a.kind === 'browser') || newest(a, b)),
    working: working.sort(newest), finished: finished.sort(newest), goodToKnow: goodToKnow.sort(newest)
  };
}

function threadReader(dbFile) {
  let db = null;
  try { db = new DatabaseSync(dbFile, { readOnly: true }); } catch { return { read: () => [], close() {} }; }
  const last = db.prepare('select json from messages where thread_id = ? order by at desc limit 12');
  return {
    read(threadId) { try { return last.all(threadId).reverse().map((r) => JSON.parse(r.json)); } catch { return []; } },
    close() { try { db.close(); } catch {} }
  };
}

let engine = { at: 0, read: null };

/** Every open screen shares one engine read for 2.5 seconds. */
export async function getNow({ ombPort, token, dataDir, getAttention }) {
  if (!engine.read || Date.now() - engine.at > 2500) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const get = async (path, ms) => {
      const r = await fetch(`http://127.0.0.1:${ombPort}${path}`, { headers, signal: AbortSignal.timeout(ms) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    };
    engine = { at: Date.now(), read: Promise.all([get('/api/bots', 8000), get('/api/needs-you', 5000).catch(() => ({ items: [] }))]) };
    engine.read.catch(() => { engine.read = null; });
  }
  const [bots, needs] = await engine.read;
  let attention = [];
  try { attention = getAttention().items; } catch {}
  const chats = threadReader(path.join(dataDir, 'messages.db'));
  try { return { ok: true, at: Date.now(), ...summarizeNow({ bots: bots.bots, needs: needs.items, attention, readThread: chats.read }) }; }
  finally { chats.close(); }
}
