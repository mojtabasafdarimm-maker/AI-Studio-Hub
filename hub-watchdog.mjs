import { disabledHubAccounts } from './openmausbot/dist-server/hub-account-policy.mjs';
// hub-watchdog.mjs — Free (no model calls) background guard for AI Studio Hub.
//
// Every few minutes it:
//   1. Quota guard: moves a bot off an account that is nearly empty (<= lowPercent) onto the best
//      fallback account, remembers where it came from, and moves it back once the original account
//      has recovered (>= restorePercent). Respects the model policy (Neon for heavy work, Flash for light,
//      never Argon, never pay-per-use API accounts, Codex reserved for GlenNeely).
//      Last resort (approved by Moji): only while Gemini is blocked and every normal fallback is out, a bot
//      may move to the Claude subscription, then to Codex while Codex still has 50% or more. It leaves
//      Codex again as soon as Codex drops below that, and goes home when its own account recovers.
//   2. Attention feed: collects things that need Moji (questions waiting on him, stuck or failed hand-offs,
//      failed runs, failed routines, quota moves, empty accounts) with stable keys so each item is
//      reported once. Failures and questions stay until they are answered or dismissed. loose-ends.mjs
//      sends them to Telegram; without Telegram, khadang's alert routine reads them (hub_attention).
//   3. Dashboard data for /dashboard (phone-friendly bot cards).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, HUB_ACCOUNT_POLICY_FILE, OMB_DATA_DIR, HUB_PORT, OMB_PORT } from './hub-core.mjs';
import { loadPolicy, geminiBlocked, isGeminiSel, modelTier } from './hub-router.mjs';
import { openBrowserRequests } from './browser-help.mjs';

const STATE_FILE = path.join(DATA_DIR, 'watchdog-state.json');
const CONFIG_FILE = path.join(DATA_DIR, 'watchdog-config.json');

export const DEFAULT_WATCHDOG_CONFIG = {
  enabled: true,
  quotaGuard: true,
  intervalMinutes: 5,
  lowPercent: 8,          // move a bot when its account/model window is at or below this
  restorePercent: 40,     // move it back when the original account is at or above this
  minTargetPercent: 25,   // only move onto accounts with at least this much left
  minMinutesBeforeRestore: 30,
  resetSoonMinutes: 45,  // don't move a bot if the low window refills within this many minutes
  stuckHours: 2,          // a hand-off still "running" after this long is flagged
  excludeBots: [],        // bot names or ids the quota guard must never touch
  fixedBots: [],          // bot ids pinned to their chosen model (mode "fixed"); every other bot is "auto"
  // Fallback chains per tier. Only subscription accounts; Claude and Codex are in lastResort below.
  fallbacks: {
    heavy: [
      { instanceId: 'antigravity-803cef99-77bf-4686-b428-149233bd1050', model: 'gemini-pro-orchestrator-neon' },
      { instanceId: 'antigravity', model: 'gemini-4-neon' },
      { instanceId: 'antigravity-78fdf303-92f9-41a2-bc00-5fc57f32c39c', model: 'gemini-3.8-flash' }
    ],
    standard: [
      { instanceId: 'antigravity-803cef99-77bf-4686-b428-149233bd1050', model: 'gemini-4-neon' },
      { instanceId: 'antigravity', model: 'gemini-4-neon' },
      { instanceId: 'antigravity-78fdf303-92f9-41a2-bc00-5fc57f32c39c', model: 'gemini-helium' }
    ],
    light: [
      { instanceId: 'antigravity-803cef99-77bf-4686-b428-149233bd1050', model: 'gemini-3.8-flash' },
      { instanceId: 'antigravity', model: 'gemini-3.8-flash' },
      { instanceId: 'antigravity-78fdf303-92f9-41a2-bc00-5fc57f32c39c', model: 'gemini-3.8-flash' }
    ]
  },
  // Tried in order, only while Gemini is blocked and no fallback above has room. The first listed model
  // the account really offers is used. minPercent: stay off, and leave, an account below this. [] = off.
  lastResort: [
    {
      instanceId: 'claude-4555334c-65b2-45bf-b8ac-49bb946b7364',
      models: {
        heavy: ['claude-opus-5-5', 'claude-sonnet-5-5'],
        standard: ['claude-sonnet-5-5', 'claude-sonnet-5'],
        light: ['claude-sonnet-5-5', 'claude-sonnet-5']
      }
    },
    {
      instanceId: 'codex', // GlenNeely's account: borrowed only while plenty is left
      minPercent: 50,
      models: { heavy: ['gpt-6.2-sol'], standard: ['gpt-6-luna'], light: ['gpt-6-luna'] }
    }
  ]
};

export function loadWatchdogConfig() {
  try {
    if (!fs.existsSync(CONFIG_FILE)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_WATCHDOG_CONFIG, null, 2), 'utf8');
      return DEFAULT_WATCHDOG_CONFIG;
    }
    return { ...DEFAULT_WATCHDOG_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) };
  } catch {
    return DEFAULT_WATCHDOG_CONFIG;
  }
}

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return { moves: {}, items: {}, log: [], ...s };
  } catch {
    return { moves: {}, items: {}, log: [] };
  }
}

function saveState(state) {
  state.log = (state.log || []).slice(-200);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

let ctx = { hubPort: HUB_PORT, ombPort: OMB_PORT, getToken: () => '' };
let timer = null;
let lastRun = { at: null, ms: null, error: null, moved: 0, restored: 0 };
let running = false;

const authHeaders = () => {
  const t = ctx.getToken();
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
};

/** A run takes a while; keep what the person dismissed, or was told, in the meantime. */
function keepMarks(state) {
  for (const [k, now] of Object.entries(loadState().items)) {
    for (const mark of ['ackedAt', 'notifiedAt']) if (now[mark] && state.items[k]) state.items[k][mark] = now[mark];
  }
}

async function getJson(url, ms = 30000) {
  const res = await fetch(url, { headers: authHeaders(), signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

// ---------- quota helpers ----------
function windowsMin(ws) {
  const v = ws.map((w) => w?.remainingPercent).filter((n) => typeof n === 'number' && Number.isFinite(n));
  return v.length ? Math.min(...v) : null;
}

export function headroomFor(account, model = '') {
  if (!account) return null;
  if (account.driver === 'antigravity' && /claude|gpt/i.test(model)) {
    const shared = (account.models || []).find((m) => /claude|gpt/i.test(m.name || ''));
    if (shared) return windowsMin(shared.windows || []);
  }
  return windowsMin([account.fiveHour, account.weekly]);
}

/** The first last-resort account with room for this tier, or null. Never an API, disabled or signed-out account. */
export function pickLastResort({ tier, currentInstanceId, accounts, cfg, policy, stale = false }) {
  if (stale || !geminiBlocked()) return null; // old quota numbers are not good enough to borrow Codex
  const avoid = (policy.avoidModels || []).map((m) => String(m).toLowerCase());
  for (const c of cfg.lastResort || []) {
    const acct = accounts.get(c.instanceId);
    if (!acct || c.instanceId === currentInstanceId || acct.access === 'api' || (policy.avoidInstances || []).includes(c.instanceId)) continue;
    if (acct.authenticated === false || acct.enabled === false || (acct.providerState && acct.providerState !== 'available')) continue;
    const offered = new Set((acct.availableModels || []).map((m) => m.id));
    const model = (c.models?.[tier] || c.models?.standard || []).find((m) =>
      offered.has(m) && !isGeminiSel(c.instanceId, m) && !avoid.some((a) => m.toLowerCase().includes(a)));
    const head = model ? headroomFor(acct, model) : null;
    if (head !== null && head >= Math.max(c.minPercent || 0, cfg.minTargetPercent)) {
      return { instanceId: c.instanceId, model, head, lastResort: true };
    }
  }
  return null;
}

const sameSel = (a, b) => a && b && a.instanceId === b.instanceId && a.model === b.model;

async function patchBotModel(bot, modelSelection) {
  const res = await fetch(`http://127.0.0.1:${ctx.ombPort}/api/bots/${encodeURIComponent(bot.id)}`, {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify({ threadId: bot.threadId, modelSelection }),
    signal: AbortSignal.timeout(45000)
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error || `HTTP ${res.status}`);
  }
}

async function quotaGuard(state, cfg, bots, allowances, policy) {
  const disabledAccounts = new Set(disabledHubAccounts(HUB_ACCOUNT_POLICY_FILE));
  const accounts = new Map((allowances.accounts || [])
    .filter(a => !disabledAccounts.has(a.instanceId))
    .map(a => [a.instanceId, a]));
  const excluded = new Set((cfg.excludeBots || []).map((s) => String(s).toLowerCase()));
  const reserve = policy.reserveAccounts || {};
  const now = Date.now();
  let moved = 0;
  let restored = 0;

  for (const bot of bots) {
    if (!bot?.modelSelection?.instanceId || !bot.threadId) continue;
    if (excluded.has(String(bot.name || '').toLowerCase()) || excluded.has(bot.id)) continue;
    if ((cfg.fixedBots || []).includes(bot.id)) continue; // fixed: never auto-moved
    const sel = bot.modelSelection;
    const rec = state.moves[bot.id];

    // Someone changed the bot by hand since we moved it: respect that and forget the move.
    if (rec && !sameSel(sel, rec.to)) {
      delete state.moves[bot.id];
      state.log.push({ at: now, bot: bot.name, event: 'manual-change-detected', note: 'restore cancelled' });
      continue;
    }

    // Never restore back onto a retired/blocked model (e.g. Carbon or Haiku). A last-resort move out of
    // blocked Gemini keeps its record, so the bot can go home once Gemini is allowed again.
    const homeBlocked = Boolean(rec && geminiBlocked() && isGeminiSel(rec.from?.instanceId, rec.from?.model));
    if (rec && (/carbon|haiku|hydrogen/i.test(rec.from?.model || '') || rec.from?.model === 'gemini-pro-orchestrator' || (homeBlocked && !rec.lastResort))) {
      delete state.moves[bot.id];
      continue;
    }

    // Restore when the original account has recovered.
    if (rec && !homeBlocked) {
      const origHead = headroomFor(accounts.get(rec.from.instanceId), rec.from.model);
      if (origHead !== null && origHead >= cfg.restorePercent && now - rec.at >= cfg.minMinutesBeforeRestore * 60000) {
        try {
          await patchBotModel(bot, rec.from);
          delete state.moves[bot.id];
          restored++;
          const label = accounts.get(rec.from.instanceId)?.displayName || rec.from.instanceId;
          state.log.push({ at: now, bot: bot.name, event: 'restored', to: rec.from, headroom: origHead });
          upsertItem(state, `restore:${bot.id}:${rec.at}`, {
            kind: 'quota-restored', severity: 'info', botId: bot.id, threadId: bot.threadId,
            title: `${bot.name} is back on ${label}`,
            detail: `${label} recovered to ${Math.round(origHead)}%, so ${bot.name} returned to ${rec.from.model}.`
          });
        } catch (e) {
          state.log.push({ at: now, bot: bot.name, event: 'restore-failed', error: e.message });
        }
        continue;
      }
    }

    const acct = accounts.get(sel.instanceId);
    if (!acct) continue; // API-key / unknown instances are not metered here
    const head = headroomFor(acct, sel.model);
    // A bot borrowing Codex gives it back as soon as Codex is under its limit.
    const borrowLimit = rec?.lastResort ? (cfg.lastResort || []).find((c) => c.instanceId === sel.instanceId)?.minPercent || 0 : 0;
    const giveBack = head !== null && !allowances.stale && head < borrowLimit;
    if (head === null || (head > cfg.lowPercent && !giveBack)) continue;
    // Only the 5-hour window is low and it refills very soon: wait instead of churning.
    const weeklyOk = (acct.weekly?.remainingPercent ?? 100) > cfg.lowPercent;
    const fiveResetMin = typeof acct.fiveHour?.hoursUntilReset === 'number' ? acct.fiveHour.hoursUntilReset * 60 : null;
    if (!giveBack && weeklyOk && fiveResetMin !== null && fiveResetMin <= cfg.resetSoonMinutes && !(acct.driver === 'antigravity' && /claude|gpt/i.test(sel.model))) continue;

    // GlenNeely keeps Codex unless Codex is truly empty.
    const reservedHere = (reserve[sel.instanceId] || []).some((n) => String(n).toLowerCase() === String(bot.name || '').toLowerCase());
    if (reservedHere && head > 2) continue;

    const tier = modelTier({ id: rec?.from?.model || sel.model }, policy); // a moved bot keeps its home tier
    const chain = (cfg.fallbacks?.[tier] || cfg.fallbacks?.standard || []).filter((c) => c.instanceId !== sel.instanceId);
    const avoid = (policy.avoidModels || []).map((m) => String(m).toLowerCase());
    let target = chain
      .filter((c) => !(geminiBlocked() && isGeminiSel(c.instanceId, c.model)) && !/carbon|haiku|hydrogen/i.test(c.model) && c.model !== 'gemini-pro-orchestrator' && !avoid.some((a) => c.model.toLowerCase().includes(a)))
      .map((c) => ({ ...c, head: headroomFor(accounts.get(c.instanceId), c.model) }))
      .find((c) => c.head !== null && c.head >= cfg.minTargetPercent && accounts.get(c.instanceId)?.authenticated !== false)
      || pickLastResort({ tier, currentInstanceId: sel.instanceId, accounts, cfg, policy, stale: allowances.stale });

    const key = `low:${bot.id}:${sel.instanceId}`;
    // Codex must be given back even with nowhere good to go: home, or wait on another last-resort account.
    if (!target && giveBack) {
      const wait = (cfg.lastResort || []).find((c) => c.instanceId !== sel.instanceId && accounts.has(c.instanceId));
      const model = wait && (wait.models?.[tier] || []).find((m) => (accounts.get(wait.instanceId).availableModels || []).some((a) => a.id === m));
      if (!homeBlocked && accounts.has(rec.from.instanceId)) target = { ...rec.from };
      else if (model) target = { instanceId: wait.instanceId, model, lastResort: true };
      if (target) target.head = headroomFor(accounts.get(target.instanceId), target.model);
    }
    if (!target) {
      upsertItem(state, key, {
        kind: 'quota-stuck', severity: 'urgent', botId: bot.id, threadId: bot.threadId,
        title: `${bot.name} is nearly out of quota and no other account has room`,
        detail: `${acct.displayName} has ${Math.round(head)}% left. Every fallback account is also low; ${bot.name} will fail until a reset.`
      });
      continue;
    }

    const to = { instanceId: target.instanceId, model: target.model };
    const home = rec?.from || { ...sel };
    const homeLabel = accounts.get(home.instanceId)?.displayName || home.instanceId;
    try {
      await patchBotModel(bot, sameSel(to, home) ? home : to);
      if (sameSel(to, home)) delete state.moves[bot.id];
      else state.moves[bot.id] = { at: now, from: home, to, reason: `${acct.displayName} at ${Math.round(head)}%`, ...(target.lastResort && { lastResort: true }) };
      moved++;
      const tLabel = accounts.get(target.instanceId)?.displayName || target.instanceId;
      state.log.push({ at: now, bot: bot.name, event: 'moved', from: sel, to, headroom: head });
      upsertItem(state, `move:${bot.id}:${now}`, {
        kind: 'quota-moved', severity: 'normal', botId: bot.id, threadId: bot.threadId,
        title: `Moved ${bot.name} to ${tLabel}${target.lastResort ? ' (last resort)' : ''}`,
        detail: `${acct.displayName} was down to ${Math.round(head)}%${target.lastResort ? ' and no Google account can be used' : ''}. ${bot.name} now uses ${target.model} on ${tLabel} (${Math.round(target.head ?? 0)}% left)${sameSel(to, home) ? '.' : ` and moves back automatically when ${homeLabel} recovers${geminiBlocked() && isGeminiSel(home.instanceId, home.model) ? ' and Gemini is allowed again' : ''}.`}`
      });
    } catch (e) {
      state.log.push({ at: now, bot: bot.name, event: 'move-failed', error: e.message });
      upsertItem(state, key, {
        kind: 'quota-stuck', severity: 'urgent', botId: bot.id, threadId: bot.threadId,
        title: `Could not move ${bot.name} off a nearly empty account`,
        detail: `${acct.displayName} has ${Math.round(head)}% left; switching failed: ${e.message}`
      });
    }
  }
  return { moved, restored };
}

// ---------- attention feed ----------
const LOOK_BACK_MS = 3 * 24 * 3600e3; // long enough for a PC that was off over a weekend

function upsertItem(state, key, item) {
  const now = Date.now();
  const prev = state.items[key];
  state.items[key] = { ...prev, ...item, key, firstSeen: prev?.firstSeen || now, lastSeen: now, seenThisRun: true };
}

function openDb(file) {
  try { return new DatabaseSync(file, { readOnly: true }); } catch { return null; }
}

function collectFromRuntime(state, cfg, botNames) {
  const db = openDb(path.join(OMB_DATA_DIR, 'runtime.db'));
  if (!db) return;
  try {
    const now = Date.now();
    const stuck = db.prepare("select id, assignee_bot_id b, assignee_thread_id t, status s, created_at c, json from assignments where status in ('running', 'waiting', 'queued') and created_at < ?").all(now - cfg.stuckHours * 3600e3);
    for (const r of stuck) {
      let job = {};
      try { job = JSON.parse(r.json) || {}; } catch {}
      const quote = job.origin?.quote || '';
      // A job can wait its turn for hours, so count from when this run started. One that is only
      // waiting is normal for a while; after a day it is forgotten.
      const since = r.s === 'running' ? job.startedAt || r.c : job.lastActivityAt || r.c;
      if (now - since < (r.s === 'running' ? cfg.stuckHours : 24) * 3600e3) continue;
      const hrs = Math.round((now - since) / 3600e3);
      upsertItem(state, `stuck:${r.id}`, {
        kind: 'stuck', severity: 'normal', botId: r.b, threadId: r.t, at: since,
        title: `${botNames.get(r.b) || 'A bot'} has been ${r.s === 'running' ? 'working' : 'waiting'} for ${hrs}h without finishing`,
        detail: quote ? `Task: "${String(quote).slice(0, 140)}"` : 'A hand-off is still marked running.'
      });
    }
    const failed = db.prepare("select id, assignee_bot_id b, assignee_thread_id t, created_at c, finished_at f, json from assignments where status='failed' and coalesce(finished_at, created_at) > ?").all(now - LOOK_BACK_MS);
    for (const r of failed) {
      let quote = '';
      try { quote = JSON.parse(r.json)?.origin?.quote || ''; } catch {}
      upsertItem(state, `failed:${r.id}`, {
        kind: 'failed', severity: 'normal', botId: r.b, threadId: r.t, at: r.f || r.c,
        title: `${botNames.get(r.b) || 'A bot'} failed a task`,
        detail: quote ? `Task: "${String(quote).slice(0, 140)}"` : 'A hand-off ended as failed.'
      });
    }
  } catch {} finally { try { db.close(); } catch {} }
}

function collectIncidents(state, bots) {
  const db = openDb(path.join(OMB_DATA_DIR, 'messages.db'));
  if (!db) return;
  try {
    const rows = db.prepare("select id, thread_id, at, text from messages where at > ? and text like '[From OpenMausBot · incident report%' order by at desc limit 50").all(Date.now() - LOOK_BACK_MS);
    for (const r of rows) {
      const body = String(r.text || '').split('\n').slice(1).join(' ').replace(/\s+/g, ' ').trim();
      const m = body.match(/^(.+?)'s run in its thread #(.+?) failed: "(.{0,220})/);
      // The report goes to another chat than the one that failed. Point at the one that failed.
      const at = body.match(/bot_id "([^"]+)" and thread_id "([^"]+)"/);
      const chats = bots.flatMap((b) => (b.tasks || []).filter((t) => (at ? t.threadId === at[2] : m && b.name === m[1] && t.title === m[2])).map((t) => ({ botId: b.id, threadId: t.threadId })));
      upsertItem(state, `incident:${r.id}`, {
        kind: 'run-failed', severity: /usage limit|quota/i.test(body) ? 'normal' : 'urgent', at: r.at,
        ...(chats.length === 1 ? chats[0] : { threadId: r.thread_id }),
        title: m ? `${m[1]}'s run failed (#${m[2].slice(0, 60)})` : 'A bot run failed',
        detail: m ? m[3].replace(/"$/, '') : body.slice(0, 220)
      });
    }
  } catch {} finally { try { db.close(); } catch {} }
}

function collectRoutineFailures(state) {
  try {
    const file = path.join(OMB_DATA_DIR, 'routines.ledger.jsonl');
    const stat = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    const len = Math.min(stat.size, 400000);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, stat.size - len);
    fs.closeSync(fd);
    let routines = [];
    try {
      const r = JSON.parse(fs.readFileSync(path.join(OMB_DATA_DIR, 'routines.json'), 'utf8'));
      routines = Array.isArray(r) ? r : r.routines || [];
    } catch {}
    const names = new Map(routines.map((r) => [r.id, r]));
    const since = Date.now() - LOOK_BACK_MS;
    const worked = new Map(); // routine -> its latest run that went well
    const runs = buf.toString('utf8').split('\n').map((line) => { try { return JSON.parse(line)?.o; } catch { return null; } }).filter(Boolean);
    for (const o of runs) if (o.state === 'ran') worked.set(o.routineId, Math.max(worked.get(o.routineId) || 0, o.dueAt || 0));
    for (const o of runs) {
      if (!['failed', 'missed'].includes(o.state) || o.dueAt < worked.get(o.routineId)) continue;
      const at = o.endedAt || o.dueAt || 0;
      if (at < since) continue;
      const rt = names.get(o.routineId);
      upsertItem(state, `routine:${o.routineId}:${o.dueAt}:${o.state}`, {
        kind: 'routine-' + o.state, severity: 'normal', botId: rt?.botId, at,
        title: `Routine "${rt?.name || o.routineId}" ${o.state === 'failed' ? 'failed' : 'was missed'}`,
        detail: `Scheduled for ${new Date(o.dueAt).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET.`
      });
    }
    for (const it of Object.values(state.items)) {
      const [type, id, dueAt] = it.key.split(':');
      if (type === 'routine' && Number(dueAt) < worked.get(id)) it.settledAt ||= Date.now();
    }
  } catch {}
}

/** Failures stay until the person writes in that chat, or the same chat does a later job well. */
function settleFailures(state) {
  const items = Object.values(state.items).filter((i) => /^(failed|incident):/.test(i.key) && i.threadId && !i.settledAt);
  if (!items.length) return;
  const msgs = openDb(path.join(OMB_DATA_DIR, 'messages.db'));
  const rt = openDb(path.join(OMB_DATA_DIR, 'runtime.db'));
  try {
    const wrote = msgs?.prepare("select 1 from messages where thread_id = ? and at > ? and role = 'user' and json_extract(json, '$.sendId') is not null limit 1");
    const wentWell = msgs?.prepare("select 1 from messages where thread_id = ? and at > ? and role = 'bot' and json_extract(json, '$.turnSucceeded') = 1 limit 1");
    const didJob = rt?.prepare("select 1 from assignments where assignee_thread_id = ? and status = 'completed' and finished_at > ? limit 1");
    for (const i of items) {
      const at = i.at || i.firstSeen;
      const later = i.key.startsWith('failed:') ? didJob : i.botId ? wentWell : null;
      if (wrote?.get(i.threadId, at) || later?.get(i.threadId, at)) i.settledAt = Date.now();
    }
  } catch {} finally {
    try { msgs?.close(); } catch {}
    try { rt?.close(); } catch {}
  }
}

// A browser step expires after 30 minutes, so it can't wait for the 30-minute rule below. One that
// has run out stays listed too: the work behind it is still sitting there.
function collectBrowserRequests(state, bots) {
  for (const r of openBrowserRequests(path.join(OMB_DATA_DIR, 'messages.db'))) {
    const bot = bots.find((b) => b.threadId === r.threadId || (b.tasks || []).some((t) => t.threadId === r.threadId));
    if (!bot) continue;
    upsertItem(state, `browser:${r.id}:${r.status}`, {
      kind: 'needs-you', severity: 'urgent', botId: bot.id, threadId: r.threadId, at: r.at,
      title: r.status === 'waiting' ? `${bot.name} needs you in the browser` : `${bot.name} stopped waiting for you in the browser`,
      detail: `${r.text} Open /lite?help=${r.id}`
    });
  }
}

/** Returns false when the app could not be asked, so its earlier questions are kept. */
async function collectNeedsYou(state, botNames) {
  try {
    const data = await getJson(`http://127.0.0.1:${ctx.ombPort}/api/needs-you`, 15000);
    for (const it of data.items || []) {
      const ageMin = (Date.now() - (it.at || Date.now())) / 60000;
      if (ageMin < 30) continue; // the app already pushes fresh questions to the phone
      upsertItem(state, `needs:${it.id}`, {
        kind: 'needs-you', severity: 'normal', botId: it.botId, threadId: it.threadId, at: it.at,
        title: `${botNames.get(it.botId) || 'A bot'} is waiting for your answer`,
        detail: String(it.text || '').slice(0, 220)
      });
    }
    return true;
  } catch {
    return false;
  }
}

function collectLowAccounts(state, allowances) {
  for (const a of allowances.accounts || []) {
    const head = headroomFor(a);
    const bots = a.assignedBots || [];
    if (head === null || head > 8 || !bots.length) continue;
    const resetAt = a.weekly?.remainingPercent <= 8 ? a.weekly?.resetsAtEastern : a.fiveHour?.resetsAtEastern;
    upsertItem(state, `acct-low:${a.instanceId}:${a.weekly?.resetsAt || a.fiveHour?.resetsAt || 'x'}`, {
      kind: 'account-low', severity: 'info',
      title: `${a.displayName} is at ${Math.round(head)}%`,
      detail: `Bots on it: ${bots.map((b) => b.name).join(', ')}.${resetAt ? ` Resets ${resetAt}.` : ''}`
    });
  }
}

// ---------- main loop ----------
export async function runWatchdogOnce() {
  if (running) return lastRun;
  running = true;
  const started = Date.now();
  const cfg = loadWatchdogConfig();
  const state = loadState();
  for (const it of Object.values(state.items)) it.seenThisRun = false;
  let moved = 0;
  let restored = 0;
  try {
    // Without the allowances the quota guard has to wait, but failures and questions must not.
    let error = null;
    const [botsData, allowances] = await Promise.all([
      getJson(`http://127.0.0.1:${ctx.ombPort}/api/bots`),
      getJson(`http://127.0.0.1:${ctx.hubPort}/api/hub/allowances`, 60000).catch((e) => { error = e.message; return null; })
    ]);
    const bots = botsData.bots || [];
    const botNames = new Map(bots.map((b) => [b.id, b.name]));
    const policy = loadPolicy();
    if (cfg.quotaGuard && allowances) ({ moved, restored } = await quotaGuard(state, cfg, bots, allowances, policy));
    collectFromRuntime(state, cfg, botNames);
    collectIncidents(state, bots);
    collectRoutineFailures(state);
    collectBrowserRequests(state, bots);
    const asked = await collectNeedsYou(state, botNames);
    if (allowances) collectLowAccounts(state, allowances);
    settleFailures(state);
    keepMarks(state);

    // Moves and restores stay 24h as history. Failures stay until they are dealt with. Everything
    // else resolves itself once it is no longer true, unless this run could not look.
    const now = Date.now();
    for (const [k, it] of Object.entries(state.items)) {
      const drop = /^(move|restore):/.test(k) ? now - it.firstSeen > 24 * 3600e3
        : it.seenThisRun ? false
          : /^(incident|routine|failed):/.test(k) ? Boolean(it.ackedAt || it.settledAt)
            : k.startsWith('needs:') ? asked : k.startsWith('acct-low:') ? Boolean(allowances) : true;
      if (drop) delete state.items[k];
    }
    if (allowances) state.lastAllowanceSummary = (allowances.accounts || []).map((a) => ({
      displayName: a.displayName, instanceId: a.instanceId, headroom: headroomFor(a),
      fiveHour: a.fiveHour?.remainingPercent ?? null, weekly: a.weekly?.remainingPercent ?? null,
      weeklyResets: a.weekly?.resetsAtEastern || null, bots: (a.assignedBots || []).map((b) => b.name)
    }));
    saveState(state);
    lastRun = { at: new Date().toISOString(), ms: Date.now() - started, error, moved, restored };
  } catch (e) {
    lastRun = { at: new Date().toISOString(), ms: Date.now() - started, error: e.message, moved, restored };
    try { keepMarks(state); saveState(state); } catch {}
  } finally {
    running = false;
  }
  return lastRun;
}

export function startWatchdog(options = {}) {
  ctx = { ...ctx, ...options };
  const cfg = loadWatchdogConfig();
  if (!cfg.enabled || timer) return;
  setTimeout(() => runWatchdogOnce().catch(() => {}), 90 * 1000);
  timer = setInterval(() => runWatchdogOnce().catch(() => {}), Math.max(2, cfg.intervalMinutes) * 60000);
  console.log(`[Watchdog] started (every ${cfg.intervalMinutes} min, quota guard ${cfg.quotaGuard ? 'on' : 'off'})`);
}

export function getWatchdogStatus() {
  const state = loadState();
  return { ok: true, config: loadWatchdogConfig(), lastRun, moves: state.moves, log: (state.log || []).slice(-30) };
}

const SEV = { urgent: 0, normal: 1, info: 2 };

/**
 * @param {{unnotified?: boolean, markNotified?: boolean, includeAcked?: boolean, viaTelegram?: boolean}} opts
 *   viaTelegram: the Hub sends new items to Telegram itself, so there is nothing left for a bot to report.
 */
export function getAttention(opts = {}) {
  const state = loadState();
  let items = Object.values(state.items).filter((i) => opts.includeAcked || !(i.ackedAt || i.settledAt));
  if (opts.unnotified) items = items.filter((i) => !opts.viaTelegram && !i.notifiedAt && i.severity !== 'info');
  items.sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3) || b.lastSeen - a.lastSeen);
  if (opts.markNotified && items.length) {
    const now = Date.now();
    for (const i of items) state.items[i.key].notifiedAt = now;
    saveState(state);
  }
  return {
    ok: true,
    lastRun,
    ...(opts.unnotified && opts.viaTelegram ? { note: 'New items go to Telegram by themselves now. There is nothing to report.' } : {}),
    counts: items.reduce((m, i) => ((m[i.severity] = (m[i.severity] || 0) + 1), m), {}),
    items: items.map(({ seenThisRun, ...rest }) => rest),
    accounts: state.lastAllowanceSummary || [],
    activeMoves: Object.entries(state.moves).map(([botId, m]) => ({ botId, ...m }))
  };
}

/** @param {'ackedAt'|'notifiedAt'} mark notifiedAt: the person was told, but it is not dealt with yet. */
export function acknowledgeAttention(keys = [], mark = 'ackedAt') {
  const state = loadState();
  const now = Date.now();
  let n = 0;
  for (const k of keys === 'all' ? Object.keys(state.items) : keys) {
    if (state.items[k]) { state.items[k][mark] = now; n++; }
  }
  saveState(state);
  return { ok: true, acknowledged: n };
}

// ---------- dashboard ----------
export async function getDashboard() {
  const [botsData, allowances] = await Promise.all([
    getJson(`http://127.0.0.1:${ctx.ombPort}/api/bots`),
    getJson(`http://127.0.0.1:${ctx.hubPort}/api/hub/allowances`, 60000).catch(() => ({ accounts: [] }))
  ]);
  const bots = botsData.bots || [];
  const accounts = new Map((allowances.accounts || []).map((a) => [a.instanceId, a]));
  const rt = openDb(path.join(OMB_DATA_DIR, 'runtime.db'));
  const msgs = openDb(path.join(OMB_DATA_DIR, 'messages.db'));
  const latestAssign = rt?.prepare("select status, assignee_thread_id t, created_at c, finished_at f, json from assignments where assignee_bot_id=? order by created_at desc limit 1");
  const runningCount = rt?.prepare("select count(*) n from assignments where assignee_bot_id=? and status='running'");
  const lastText = msgs?.prepare("select at, text from messages where thread_id=? and role='bot' and kind='text' order by at desc limit 1");
  const attention = getAttention();
  const out = bots.map((b) => {
    const sel = b.modelSelection || {};
    const acct = accounts.get(sel.instanceId);
    let latest = null;
    let reply = null;
    try { latest = latestAssign?.get(b.id) || null; } catch {}
    const threadId = latest?.t || b.threadId;
    try { reply = lastText?.get(threadId) || (threadId !== b.threadId ? lastText?.get(b.threadId) : null) || null; } catch {}
    let task = '';
    try { task = JSON.parse(latest?.json || '{}')?.origin?.quote || ''; } catch {}
    const isRunning = (() => { try { return (runningCount?.get(b.id)?.n || 0) > 0; } catch { return false; } })();
    return {
      id: b.id,
      name: b.name,
      description: b.description || '',
      threadId,
      mainThreadId: b.threadId,
      model: sel.model || null,
      account: acct?.displayName || sel.instanceId || null,
      headroom: headroomFor(acct, sel.model || ''),
      status: isRunning ? 'running' : latest?.status === 'failed' ? 'failed' : latest?.status === 'needs_input' ? 'needs-you' : 'idle',
      lastTask: String(task).slice(0, 160),
      lastActivityAt: Math.max(latest?.f || latest?.c || 0, reply?.at || 0) || null,
      lastReply: reply ? String(reply.text || '').replace(/\s+/g, ' ').slice(0, 280) : '',
      attention: attention.items.filter((i) => i.botId === b.id).length,
      mode: (loadWatchdogConfig().fixedBots || []).includes(b.id) ? 'fixed' : 'auto',
      movedByWatchdog: Boolean(loadState().moves[b.id])
    };
  });
  try { rt?.close(); } catch {}
  try { msgs?.close(); } catch {}
  const disabledSet = new Set(disabledHubAccounts(HUB_ACCOUNT_POLICY_FILE));
  const dashAccounts = (attention.accounts?.length ? attention.accounts : (allowances.accounts || []).map((a) => ({
    displayName: a.displayName, instanceId: a.instanceId, headroom: headroomFor(a),
    fiveHour: a.fiveHour?.remainingPercent ?? null, weekly: a.weekly?.remainingPercent ?? null,
    weeklyResets: a.weekly?.resetsAtEastern || null, bots: (a.assignedBots || []).map((b) => b.name)
  }))).map((a) => ({ ...a, hubAllowed: !disabledSet.has(a.instanceId) }));
  return { ok: true, at: new Date().toISOString(), bots: out, attention, accounts: dashAccounts, disabledAccounts: [...disabledSet] };
}

/** Retry: post a short follow-up into the bot's thread, exactly like typing it in the app. */
export async function retryBotThread(botId, threadId, text = 'Please pick up where you left off and retry the last step that failed or stalled.', sendId = `hub-retry-${Date.now()}`) {
  const res = await fetch(`http://127.0.0.1:${ctx.ombPort}/api/bots/${encodeURIComponent(botId)}/messages`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ text, threadId, sendId }),
    signal: AbortSignal.timeout(30000)
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error || `HTTP ${res.status}`), { status: res.status });
  return { ok: true };
}

/** Set one bot to "auto" (watchdog may move it on low quota) or "fixed" (stays on its chosen model).
 *  Switching to fixed puts a bot the watchdog had moved back on its original model. */
export async function setBotMode(botId, mode) {
  if (!['auto', 'fixed'].includes(mode)) throw new Error('mode must be "auto" or "fixed"');
  const cfg = loadWatchdogConfig();
  const fixed = new Set(cfg.fixedBots || []);
  if (mode === 'fixed') fixed.add(botId); else fixed.delete(botId);
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ ...cfg, fixedBots: [...fixed] }, null, 2), 'utf8');
  let restored = false;
  if (mode === 'fixed') {
    const state = loadState();
    const rec = state.moves[botId];
    if (rec) {
      const bots = (await getJson(`http://127.0.0.1:${ctx.ombPort}/api/bots`)).bots || [];
      const bot = bots.find((b) => b.id === botId);
      const disabledSet = new Set(disabledHubAccounts(HUB_ACCOUNT_POLICY_FILE));
      const homeBlocked = geminiBlocked() && isGeminiSel(rec.from?.instanceId, rec.from?.model);
      if (bot && !homeBlocked && !disabledSet.has(rec.from?.instanceId)) { await patchBotModel(bot, rec.from); restored = true; }
      delete state.moves[botId];
      saveState(state);
    }
  }
  return { ok: true, botId, mode, restoredOriginalModel: restored };
}
