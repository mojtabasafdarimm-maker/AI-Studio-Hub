import { disabledHubAccounts } from './openmausbot/dist-server/hub-account-policy.mjs';
// hub-router.mjs — Subscription-aware AI task router for AI Studio Hub.
//
// Fits your exact setup: bots run on *accounts* (Codex, 3x Google/Antigravity) instead of per-token APIs.
// Flow when a prompt is sent to any bot:
//   1. Fast zero-cost bypasses: short continuations ("ok", "next", "ادامه بده") keep the chat's model unless
//      quota < 12% or the work before them was clearly hard; scheduled routines stay on Flash.
//      A bot set to "Fixed" on the dashboard is never re-routed.
//   2. Context-rich AI judge (~1s, ~700 tokens, zero agent/MCP overhead): calls gemini-2.5-flash-lite directly
//      via Antigravity OAuth using: bot role + thread's FIRST message (goal) + last 12 text/digest messages + prompt.
//   3. Account + online-price optimizer: combines the AI's tier with live /api/hub/allowances headroom and
//      cached OpenRouter $/1M pricing, then automatically switches the bot/thread before its turn starts.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, HUB_ACCOUNT_POLICY_FILE, OMB_DATA_DIR, HUB_BASE_URL as HUB, OMB_BASE_URL as OMB } from './hub-core.mjs';

const POLICY_FILE = path.join(DATA_DIR, 'router-policy.json');
const CATALOG_FILE = path.join(DATA_DIR, 'model-catalog.json');
const STATE_FILE = path.join(DATA_DIR, 'router-state.json');
const CATALOG_TTL_MS = 24 * 3600 * 1000;

// GEMINI BAN (Moji, 2026-12-06): while the file <DATA_DIR>/GEMINI_BLOCKED exists, the Hub never routes to,
// judges with, moves to, or restores onto any Gemini model or Google/Antigravity account.
// To re-allow Gemini later: delete that file (and restore the *.bak-gemini-* backups if wanted).
export const GEMINI_BLOCK_FILE = path.join(DATA_DIR, 'GEMINI_BLOCKED');
export const geminiBlocked = () => fs.existsSync(GEMINI_BLOCK_FILE);
export const isGeminiSel = (instanceId, model) => /^antigravity/i.test(String(instanceId || '')) || /gemini|orchestrator|neon|hydrogen|helium/i.test(String(model || ''));

const TIER = { light: 0, standard: 1, heavy: 2 };

export const DEFAULT_POLICY = {
  minHeadroomPercent: 12,
  modelTiers: [
    { match: 'opus|neon|orchestrator|argon|gpt-6\\.2-sol|gpt-5\\.5|sol$', tier: 'heavy' },
    { match: 'sonnet|gpt-oss|gpt-6-luna|luna|pro', tier: 'standard' },
    { match: 'flash|helium|hydrogen|mini|lite', tier: 'light' }
  ],
  avoidModels: ['argon', 'carbon', 'haiku', 'hydrogen', 'gpt-oss'], // Never assign Argon, Carbon, Haiku, retired Hydrogen, or low-capacity/128k gpt-oss
  avoidInstances: ['claudeApi'], // Never spend pay-per-token API credits automatically; use subscriptions only
  reserveAccounts: { codex: ['GlenNeely'] },
  fallbackPricePerM: { light: 0.4, standard: 4, heavy: 12 },
  heavyKeywords: [
    'refactor', 'implement', 'regression', 'debug', 'architecture', 'prove', 'derive',
    'migrate', 'design', 'optimi[sz]e', 'multi-step', 'write code', 'fix the bug',
    'full test', 'end-to-end', 'thesis', 'proof'
  ],
  lightKeywords: [
    'check', 'status', 'summari[sz]e', 'list\\b', 'remind', 'triage', 'nothing new',
    'watch\\b', 'lookup', 'look up', 'look into', 'look in\\b', 'search\\b', 'find\\b', 'see if\\b',
    'scan\\b', 'cited\\b', 'citation', 'papers?\\b', 'forward\\b', 'reply yes', 'usage', 'quota',
    'inbox', 'add\\b', 'put\\b', 'show\\b', 'open\\b', 'read\\b'
  ]
};

export function loadPolicy() {
  try {
    if (!fs.existsSync(POLICY_FILE)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(POLICY_FILE, JSON.stringify(DEFAULT_POLICY, null, 2), 'utf8');
      return DEFAULT_POLICY;
    }
    const loaded = JSON.parse(fs.readFileSync(POLICY_FILE, 'utf8'));
    const avoidModels = [...new Set([...(DEFAULT_POLICY.avoidModels || []), ...(loaded.avoidModels || [])])];
    return { ...DEFAULT_POLICY, ...loaded, avoidModels };
  } catch {
    return DEFAULT_POLICY;
  }
}

export function loadRouterState() {
  try {
    if (!fs.existsSync(STATE_FILE)) {
      const init = { enabled: true, recentRoutes: [] };
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STATE_FILE, JSON.stringify(init, null, 2), 'utf8');
      return init;
    }
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return {
      enabled: parsed.enabled !== false,
      recentRoutes: Array.isArray(parsed.recentRoutes) ? parsed.recentRoutes : []
    };
  } catch {
    return { enabled: true, recentRoutes: [] };
  }
}

export function saveRouterState(next) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const out = {
      enabled: next.enabled !== false,
      recentRoutes: (next.recentRoutes || []).slice(0, 20)
    };
    fs.writeFileSync(STATE_FILE, JSON.stringify(out, null, 2), 'utf8');
    return out;
  } catch {
    return next;
  }
}

export function setRouterEnabled(enabled) {
  const cur = loadRouterState();
  cur.enabled = !!enabled;
  return saveRouterState(cur);
}

function recordRoute(entry) {
  const cur = loadRouterState();
  cur.recentRoutes.unshift({ at: new Date().toISOString(), ...entry });
  cur.recentRoutes = cur.recentRoutes.slice(0, 20);
  saveRouterState(cur);
}

const slug = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '');

export async function loadCatalog(force = false) {
  try {
    if (!force && fs.existsSync(CATALOG_FILE)) {
      const cached = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
      if (Date.now() - cached.fetchedAt < CATALOG_TTL_MS) return cached;
    }
  } catch {}
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const models = {};
    for (const m of json.data || []) {
      if (m.id.includes(':')) continue;
      const p = Number(m.pricing?.prompt) * 1e6;
      const c = Number(m.pricing?.completion) * 1e6;
      if (!Number.isFinite(p) || !Number.isFinite(c)) continue;
      models[slug(m.id.split('/').pop())] = {
        id: m.id,
        promptPerM: p,
        completionPerM: c,
        blendedPerM: (3 * p + c) / 4,
        ctx: m.context_length
      };
    }
    const out = { fetchedAt: Date.now(), source: 'openrouter', models };
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CATALOG_FILE, JSON.stringify(out), 'utf8');
    return out;
  } catch {
    try { return JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8')); } catch { return { fetchedAt: 0, models: {} }; }
  }
}

function priceFor(model, tier, catalog, policy) {
  const hit = catalog.models?.[slug(model.id)] || catalog.models?.[slug(model.label)];
  if (hit) return { perM: hit.blendedPerM, source: `openrouter:${hit.id}` };
  const premium = PREMIUM_RE.test(`${model.id} ${model.label || ''}`) ? 3 : 1;
  return { perM: (policy.fallbackPricePerM[tier] ?? 4) * premium, source: 'tier-default' };
}

// -----------------------------------------------------------------------------
// Reading a message (local, no model call). These rules live in code, not in router-policy.json, because
// that file is written once and then kept, so new defaults there would never reach an existing PC.
// -----------------------------------------------------------------------------
const words = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
// Words worth recognising when they are misspelled.
const SPELLING = ['analyze', 'architecture', 'calendar', 'compare', 'debugging', 'diagnose', 'implement', 'improve',
  'investigate', 'migrate', 'optimize', 'proceed', 'continue', 'refactor', 'refactoring', 'remind', 'research',
  'rewrite', 'schedule', 'simulation', 'summarize', 'synthesize', 'thesis', 'tomorrow', 'translate'];
const REAL_WORDS = new Set(['reactor', 'rewind']); // one letter away from the list above, but meant

/** One letter missing, extra or wrong, or two swapped. */
function oneSlip(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return a === b;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) ||
    (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

function tidy(text) {
  return String(text || '').toLowerCase()
    .replace(/[\u2018\u2019']/g, '')
    .replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, ' ')
    .replace(/[a-z]{6,}/g, (w) => (!REAL_WORDS.has(w) && SPELLING.find((k) => k[0] === w[0] && oneSlip(w, k))) || w)
    .replace(/\s+/g, ' ').trim();
}

const REMIND_RE = /^(?:please |pls |can you |could you )?(?:remind me|set (?:a |me a )?reminder)\b|^(?:لطفا )?(?:یادم بنداز|یادم بیار|یادآوری کن)/;
const HARD_RE = [
  words('debug|debugging|refactor|refactoring|redesign|migrate|diagnose|prove|derive|race condition|deadlock|memory leak|deep research|deep dive|(?:literature|systematic) review|think (?:hard|deeply)|دیباگ|ریفکتور|اثبات کن'),
  /\b(?:fix|find|trace|investigate|reproduce)\b.{0,70}\b(?:bug|race condition|regression|crash|deadlock|memory leak|intermittent failure)\b/,
  /\b(?:reconcile|synthesize|critically (?:evaluate|compare))\b.{0,100}\b(?:studies|papers|evidence|findings|sources)\b/,
  /\b(?:design|architect|build|develop|implement)\b.{0,60}\b(?:system|database|schema|architecture|engine|pipeline|api|app|application|platform|backend)\b/,
  /\b(?:write|rewrite|draft|revise|edit|finish|restructure)\b.{0,40}\b(?:thesis|dissertation|manuscript|chapter)\b/,
  /\b(?:optimize|optimise|speed up)\b.{0,40}\b(?:code|simulation|model|engine|algorithm|solver|strategy|query|script)\b/,
  /(?:پایان ?نامه|رساله).{0,60}(?:بنویس|بازنویسی|ویرایش|کامل کن|اصلاح)|(?:بنویس|بازنویسی|ویرایش).{0,60}(?:پایان ?نامه|رساله)|کد.{0,60}(?:باگ|کرش)/
];
const TROUBLE_RE = words('error|errors|bug|bugs|broken|breaks|crash|crashes|crashed|crashing|fail|fails|failed|failing|fix|wrong|stuck|slow|freezes|not working|(?:isnt|doesnt|didnt|dont|wont|cant) work|not (?:answering|responding|loading)|keeps|خطا|باگ|کرش|کار نمیکنه|کار نمی کنه|خراب|درست کن');
const WORK_RE = words('analyze|analyse|apply|book|build|buy|calculate|cancel|clean|compare|convert|create|design|draft|edit|email (?:him|her|them|to)|explain|fill|grade|implement|improve|investigate|make|optimize|optimise|order|organi[sz]e|pay|plan|prepare|proofread|register|rebook|reply|research|reschedule|respond|review|revise|rewrite|run|set up|sign up|solve|submit|translate|upload|why|write|code|بنویس|بازنویسی|ترجمه|تحقیق|مقایسه|تحلیل|حساب کن|رزرو|بخر|بساز|آماده کن|اصلاح|ویرایش|چرا');
const SMALL_TALK_RE = /^(?:hi|hello|hey|salam|good (?:morning|night|evening)|thanks|thank you|thx|great|perfect|nice|cool|good job|well done|merci|mamnoon|سلام|مرسی|ممنون|خوبی|دمت گرم|عالی|خسته نباشی|صبح بخیر|شب بخیر)(?![\p{L}\p{N}])/u;
const ASK_RE = /^(?:(?:please|pls|hey|ok|so|and|can (?:you|u)|could you) )*(?:what|whats|when|whens|where|wheres|who|whos|which|how (?:much|many|long)|is|are|did|do i|does|has|have|any|check|show|list|open|read|reed|see|tell me|give me|send me|get me|add|put|mark)\b/;
const LOOKUP_RE = words('weather|temperature|time|dates?|days?|price|cost|rate|score|status|quota|usage|left|emails?|e-?mails?|mail|inbox|messages?|calendar|meetings?|appointments?|reminders?|events?|news|bots?|list|files?|folder|today|todays|tonight|tomorrow|yesterday|up|online|offline|running|done|finished');
const FA_LOOKUP_RE = /چک کن|نشون بده|نشان بده|چنده|چند شد|ساعت چند|چه ساعتی|کی هست|چه جلسه|هوا|چه خبر|لیست/;

// Words a "carry on" message is made of. A message with only these words means "keep doing what you were doing".
const GO_WORDS = new Set(('go going ahead continue proceed resume next nxt yes yep yeah yup ya sure ok okay okey k start send approved approve agreed finish retry ' +
  'do run carry keep both all ادامه برو بله آره اره باشه اوکی اوکیه بعدی انجام انجامش تمومش همه edame boro bale bashe badi').split(' '));
const FILLER_WORDS = new Set(('it that this them the rest one two three first second last other option number step part task item please pls plz now then and of for ' +
  'me you can lets just on with to again try email no nope thing looks sounds good great fine a b c done thanks thank so well i بده بدید کن کنید رو را خب خوب لطفا حالا مورد گزینه مرحله bede kon').split(' '));

function isCarryOn(t) {
  const list = t.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!list.length || list.length > 8) return false;
  if (GO_WORDS.has(list[0]) && GO_WORDS.has(list[1])) return true; // "yes go ahead with your plan"
  return list.some((w) => GO_WORDS.has(w)) && list.every((w) => GO_WORDS.has(w) || FILLER_WORDS.has(w) || /^\p{N}+$/u.test(w));
}

export function classifyTask(text, policy = loadPolicy()) {
  const raw = String(text || '');
  const tag = raw.match(/(?:^|\s)#(light|standard|heavy)\b/i);
  if (tag) return { tier: tag[1].toLowerCase(), score: null, reasons: ['explicit tier'], confident: true };
  const full = tidy(raw);
  // In a long paste, the request itself is at the start or the end.
  const t = full.length > 1500 ? `${full.slice(0, 500)} … ${full.slice(-500)}` : full;
  const work = WORK_RE.test(t);
  const trouble = TROUBLE_RE.test(t);

  if (REMIND_RE.test(t)) return { tier: 'light', score: null, reasons: ['reminder'], confident: true };
  if (HARD_RE.some((re) => re.test(t))) return { tier: 'heavy', score: null, reasons: ['engineering, proof or deep research'], confident: true };
  if (trouble && /```|\b(?:function|class|def|import) |\.(?:py|mjs|js|ts)\b/.test(raw)) {
    return { tier: 'heavy', score: null, reasons: ['code that fails'], confident: true };
  }
  if (t.length < 160 && !work && !trouble) {
    if (SMALL_TALK_RE.test(t) && t.length < 60) return { tier: 'light', score: null, reasons: ['small talk'], confident: true, smallTalk: true };
    if ((ASK_RE.test(t) && LOOKUP_RE.test(t)) || FA_LOOKUP_RE.test(t)) {
      return { tier: 'light', score: null, reasons: ['simple lookup'], confident: true };
    }
  }

  const hits = (list) => (list || []).filter((k) => new RegExp(`\\b${k}`, 'i').test(t));
  const heavyHits = hits(policy.heavyKeywords);
  const lightHits = hits(policy.lightKeywords);
  if (heavyHits.length > 1) return { tier: 'heavy', score: null, reasons: [`heavy: ${heavyHits.join(', ')}`] };
  if (raw.length > 2500 && !/\b(?:summari[sz]e|translate|reply|respond|draft|rewrite|proofread|forward|email)\b/.test(t)) {
    return { tier: 'heavy', score: null, reasons: ['long, detailed request'] };
  }
  if (trouble) return { tier: 'standard', score: null, reasons: ['something is not working'], trouble: true };
  if (work || heavyHits.length) return { tier: 'standard', score: null, reasons: [heavyHits.length ? `heavy: ${heavyHits.join(', ')}` : 'writing, analysis or an errand'] };
  if (lightHits.length) return { tier: 'light', score: null, reasons: [`light: ${lightHits.join(', ')}`] };
  // Nothing says how hard this is: a middle model is safer than a weak one.
  return { tier: 'standard', score: null, reasons: ['no clear sign, playing safe'], vague: true };
}

// The dearest, scarcest model families. Saved policy files don't list them, which made them look ordinary.
const PREMIUM_RE = /fable|astra/i;

export function modelTier(model, policy) {
  const hay = `${model.id} ${model.label || ''}`.toLowerCase();
  if (PREMIUM_RE.test(hay)) return 'heavy';
  for (const rule of policy.modelTiers) {
    if (new RegExp(rule.match, 'i').test(hay)) return rule.tier;
  }
  return 'standard';
}

function headroomFor(account, model) {
  const poolVals = [];
  const labelKey = String(model.label || model.id).trim().toLowerCase();
  for (const pool of account.models || []) {
    if ((pool.modelsIncluded || []).some((label) => label.toLowerCase() === labelKey)) {
      for (const w of pool.windows || []) {
        if (w && Number.isFinite(w.remainingPercent)) poolVals.push(w);
      }
    }
  }
  if (poolVals.length) {
    for (const window of [account.fiveHour, account.weekly]) {
      if (Number.isFinite(window?.remainingPercent) && (!window.modelsIncluded?.length ||
          window.modelsIncluded.some((label) => label.toLowerCase() === labelKey))) poolVals.push(window);
    }
    const weekly = poolVals.find((w) => /week/i.test(w.label || '')) || account.weekly || null;
    return { percent: Math.min(...poolVals.map((w) => w.remainingPercent)), weekly };
  }
  const vals = [account.fiveHour, account.weekly].filter((w) => w && Number.isFinite(w.remainingPercent));
  if (!vals.length) return { percent: account.routingScore ?? 50, weekly: null };
  return {
    percent: Math.min(...vals.map((w) => w.remainingPercent)),
    weekly: account.weekly || null
  };
}

// -----------------------------------------------------------------------------
// Thread Context Reader (First Goal + Last 12 Substantive Turns from messages.db)
// -----------------------------------------------------------------------------
function getBotSnapshot(botId) {
  try {
    const bots = JSON.parse(fs.readFileSync(path.join(OMB_DATA_DIR, 'bots.json'), 'utf8'));
    return bots.find((b) => b.id === botId || String(b.name || '').toLowerCase() === String(botId || '').toLowerCase()) || null;
  } catch {
    return null;
  }
}

export function getThreadContext(threadId, botId) {
  const bot = getBotSnapshot(botId);
  const taskSnap = bot?.tasks?.find((t) => t.threadId === (threadId || bot.threadId));
  const effectiveModelSel = taskSnap?.modelSelection || bot?.modelSelection || null;
  const contextTokens = Number(taskSnap?.usage?.context?.tokens || 0);
  const botInfo = bot
    ? { id: bot.id, name: bot.name, title: bot.title || '', description: bot.description || '', threadId: threadId || bot.threadId, modelSelection: effectiveModelSel }
    : { id: botId, name: String(botId || 'bot'), title: '', description: '', threadId, modelSelection: null };

  const tid = threadId || bot?.threadId;
  if (!tid) return { botInfo, firstGoal: '', recentTurns: [], lastTurnFailed: false, contextTokens };

  try {
    const dbPath = path.join(OMB_DATA_DIR, 'messages.db');
    if (!fs.existsSync(dbPath)) return { botInfo, firstGoal: '', recentTurns: [], lastTurnFailed: false, contextTokens };
    const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
    const first = db.prepare(`
      SELECT text FROM messages
      WHERE thread_id = ? AND role = 'user' AND text IS NOT NULL AND trim(text) != ''
      ORDER BY at ASC LIMIT 1
    `).get(tid);
    const recent = db.prepare(`
      SELECT role, kind, text, json FROM messages
      WHERE thread_id = ? AND kind IN ('text', 'digest') AND text IS NOT NULL AND trim(text) != ''
      ORDER BY at DESC LIMIT 12
    `).all(tid);
    db.close();

    let lastTurnFailed = false;
    const lastBot = recent.find((r) => r.role === 'bot');
    if (lastBot) {
      try {
        const meta = JSON.parse(lastBot.json || '{}');
        if (meta.turnSucceeded === false) lastTurnFailed = true;
      } catch {}
      if (!lastTurnFailed && /\bno capacity available\b|\bquota reached\b|\brate.?limit\b|\bcontext.?length\b|\btoo many tokens\b/i.test(lastBot.text || '')) {
        lastTurnFailed = true;
      }
    }

    const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
    return {
      botInfo,
      firstGoal: first ? clip(first.text, 320) : '',
      recentTurns: recent.reverse().map((r) => `[${r.role}/${r.kind}] ${clip(r.text, 240)}`),
      lastTurnFailed,
      contextTokens
    };
  } catch {
    return { botInfo, firstGoal: '', recentTurns: [], lastTurnFailed: false, contextTokens };
  }
}

// -----------------------------------------------------------------------------
// Fast Direct Flash AI Judge (gemini-2.5-flash-lite via Antigravity OAuth, ~0.7s)
// -----------------------------------------------------------------------------
const oauthCache = new Map();

function listAntigravityTokens() {
  const dir = path.join(OMB_DATA_DIR, 'providers', 'antigravity');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const sub of fs.readdirSync(dir)) {
    const p = path.join(dir, sub, 'antigravity-acp', 'acp_token.json');
    if (fs.existsSync(p)) out.push(p);
  }
  return out;
}

async function getAccessTokenForFile(tokenFile, signal) {
  const cached = oauthCache.get(tokenFile);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached;
  const creds = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: creds.client_id,
      client_secret: creds.client_secret,
      refresh_token: creds.refresh_token
    }),
    signal
  });
  if (!res.ok) throw new Error(`OAuth HTTP ${res.status}`);
  const tok = await res.json();
  if (!tok.access_token) throw new Error('No access_token');
  const entry = {
    accessToken: tok.access_token,
    projectId: creds.project_id,
    expiresAt: Date.now() + (Number(tok.expires_in) || 3500) * 1000
  };
  oauthCache.set(tokenFile, entry);
  return entry;
}

export async function aiJudgeTask({ botInfo, firstGoal, recentTurns, prompt }) {
  const signal = AbortSignal.timeout(1500);
  if (geminiBlocked() || disabledHubAccounts(HUB_ACCOUNT_POLICY_FILE).some(id => /^antigravity/i.test(id))) return null;
  const tokens = listAntigravityTokens();
  if (!tokens.length) return null;

  const sysPrompt = [
    'You are a fast model-tier router for an AI agent hub. Choose the lowest tier that will succeed cleanly:',
    '- "light": searching/scanning local files, papers, citations, or spreadsheets; finding names/references; adding items to a list/table; quick inbox/calendar checks; simple lookups; status updates; short replies; reminders; summarizing text.',
    '- "standard": normal writing/drafting emails or reports, multi-step web/form automation, moderate data analysis, standard scripts or small code edits.',
    '- "heavy": complex coding/debugging/refactoring, multi-file engineering, test regressions, mathematical proofs, deep thesis/research synthesis.',
    'The user often writes short, misspelled messages, sometimes in Persian: judge the work asked for, not the length or spelling.',
    'Use the thread history (especially the original goal and recent turns) so short follow-ups like "do the next part" inherit the true task difficulty.',
    'Reply ONLY with JSON: {"tier":"light|standard|heavy","reason":"<=10 words"}.'
  ].join('\n');

  const userContent = [
    `Bot: ${botInfo.name}${botInfo.title ? ` (${botInfo.title})` : ''}`,
    botInfo.description ? `Role: ${botInfo.description.slice(0, 180)}` : '',
    firstGoal ? `Thread original goal: ${firstGoal}` : '',
    recentTurns.length ? `Recent thread turns:\n${recentTurns.join('\n')}` : 'Recent thread turns: (new thread)',
    `New user prompt: ${String(prompt || '').slice(0, 1200)}`
  ].filter(Boolean).join('\n\n');

  for (const tf of tokens) {
    try {
      if (signal.aborted) break;
      const auth = await getAccessTokenForFile(tf, signal);
      const res = await fetch('https://daily-cloudcode-pa.googleapis.com/v1internal:generateContent', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          'User-Agent': `antigravity/hub/2.24.0 (aidev_client; os_type=${process.platform}; arch=${process.arch}; cl=963137146)`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          project: auth.projectId,
          model: 'gemini-2.5-flash-lite',
          request: {
            contents: [{ role: 'user', parts: [{ text: `${sysPrompt}\n\n---\n${userContent}` }] }],
            generationConfig: { temperature: 0, maxOutputTokens: 120, responseMimeType: 'application/json' }
          }
        }),
        signal
      });
      if (!res.ok) continue;
      const data = await res.json();
      const parts = data?.response?.candidates?.[0]?.content?.parts || [];
      const rawText = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('').trim();
      const parsed = JSON.parse(rawText);
      if (parsed && ['light', 'standard', 'heavy'].includes(parsed.tier)) {
        return {
          tier: parsed.tier,
          reason: String(parsed.reason || 'AI context judge').slice(0, 80),
          judge: 'ai:gemini-2.5-flash-lite'
        };
      }
    } catch {}
  }
  return null;
}

// -----------------------------------------------------------------------------
// Core Routing Engine
// -----------------------------------------------------------------------------
let pricingRefresh;
function cachedCatalog() {
  let catalog;
  try { catalog = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8')); } catch {}
  if (!pricingRefresh && !(Date.now() - catalog?.fetchedAt < CATALOG_TTL_MS)) {
    pricingRefresh = loadCatalog(true).finally(() => { pricingRefresh = null; });
  }
  return catalog || { models: {} };
}

async function currentAllowances() {
  try {
    const res = await fetch(HUB + '/api/hub/allowances', { signal: AbortSignal.timeout(2200) });
    if (!res.ok) throw new Error('Quota check returned HTTP ' + res.status);
    return await res.json();
  } catch (error) {
    let cached;
    try { cached = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'allowances-cache.json'), 'utf8')); } catch {}
    if (cached?.observedAt && Date.now() - cached.observedAt < 120000) return cached;
    throw error;
  }
}

export async function routeTask({ text, botName, tier: forcedTier, allowances, catalog, policy, contextTokens = 0, current, retry = false, continueChat = false } = {}) {
  policy = policy || loadPolicy();
  catalog ||= cachedCatalog();
  allowances ||= await currentAllowances();
  const cls = forcedTier ? { tier: forcedTier, score: null, reasons: ['forced tier'] } : classifyTask(text, policy);
  const need = TIER[cls.tier];
  const candidates = [];

  const disabledAccounts = new Set(disabledHubAccounts(HUB_ACCOUNT_POLICY_FILE));
  for (const acct of allowances.accounts || []) {
    if (disabledAccounts.has(acct.instanceId)) continue;
    if (allowances.stale || acct.instanceObserved === false || acct.authenticated !== true || acct.enabled === false ||
        (acct.providerState && acct.providerState !== 'available')) continue;
    if (/sign in again|not (?:signed in|authenticated)|unauthenticated|invalid_grant|token.{0,24}expired/i.test([acct.error, acct.aiTestError].join(' '))) continue;
    if ((policy.avoidInstances || []).includes(acct.instanceId) || acct.access === 'api') continue;
    if (geminiBlocked() && (acct.driver === 'antigravity' || isGeminiSel(acct.instanceId, ''))) continue;
    const key = `${acct.displayName} ${acct.instanceId} ${acct.email || ''}`.toLowerCase();
    let reserved = false;
    for (const [who, bots] of Object.entries(policy.reserveAccounts || {})) {
      if (key.includes(who.toLowerCase()) && !bots.map((b) => b.toLowerCase()).includes(String(botName || '').toLowerCase())) {
        reserved = true;
      }
    }
    if (reserved) continue;

    for (const m of acct.availableModels || []) {
      if (geminiBlocked() && isGeminiSel('', `${m.id} ${m.label}`)) continue;
      if (m.id === 'gemini-pro-orchestrator' || policy.avoidModels.some((a) => `${m.id} ${m.label}`.toLowerCase().includes(a))) continue;
      if (contextTokens > 0) {
        const catHit = catalog.models?.[slug(m.id)] || catalog.models?.[slug(m.label)];
        if (catHit?.ctx && catHit.ctx < contextTokens + Math.max(4096, Math.ceil(String(text || '').length / 3))) continue;
      }
      const mt = modelTier(m, policy);
      // Light tasks -> any tier; Standard -> standard/heavy; Heavy -> standard (e.g. Sonnet) or heavy (only pure light/mini models excluded)
      if (need === TIER.standard && TIER[mt] < TIER.standard) continue;
      if (need === TIER.heavy && TIER[mt] < TIER.standard) continue;
      const hr = headroomFor(acct, m);
      if (hr.percent < policy.minHeadroomPercent) continue;
      // Use-it-or-lose-it: quota that resets within 36h with >=25% left is wasted if unused.
      const expiringSoon = !!(hr.weekly && hr.weekly.hoursUntilReset != null &&
        hr.weekly.hoursUntilReset <= 36 && hr.weekly.remainingPercent >= 25);
      const price = priceFor(m, mt, catalog, policy);

      // Score driven by Moji's 3 parameters: (1) Allowance %, (2) Reset time, (3) Online $/1M Price
      let score = hr.percent;
      if (acct.aiTest === 'failed') score -= 25;
      if (acct.aiTest === 'passed') score += 8;
      if (current?.instanceId === acct.instanceId && current.model === m.id) score += 4;

      // 2. Reset time: boost expiring 5h/weekly quotas ("use it or lose it"), pace long-resetting low pools
      const fiveH = acct.fiveHour;
      if (fiveH && fiveH.hoursUntilReset != null && fiveH.hoursUntilReset <= 3 && fiveH.remainingPercent >= 25) {
        score += 12;
      }
      if (hr.weekly && hr.weekly.hoursUntilReset != null) {
        if (hr.weekly.hoursUntilReset <= 36 && hr.weekly.remainingPercent >= 25) {
          score += 18;
        } else if (hr.weekly.hoursUntilReset > 96 && hr.weekly.remainingPercent < 55) {
          score -= 10;
        }
      }

      // 3. Price: stronger cost sensitivity on light/standard tasks, gentler on heavy tasks so affordable Sonnet beats pricey Opus
      const priceWeight = need === TIER.light ? 24 : need === TIER.standard ? 16 : 10;
      score -= Math.log10(price.perM + 1) * priceWeight;
      // Small quality tie-breaker on heavy tasks only if allowance & price are close
      if (need === TIER.heavy && mt === 'heavy') score += 4;

      candidates.push({
        account: acct.displayName,
        instanceId: acct.instanceId,
        email: acct.email,
        model: m.id,
        modelLabel: m.label,
        modelTier: mt,
        replyTest: acct.aiTest || null,
        headroomPercent: Number(hr.percent.toFixed(1)),
        pricePerMTokens: Number(price.perM.toFixed(3)),
        priceSource: price.source,
        score: Number(score.toFixed(1)),
        expiringSoon,
        // A bigger-than-needed model on expiring quota beats a right-sized model on quota that would be saved
        useBeforeReset: expiringSoon && TIER[mt] >= need
      });
    }
  }

  const sameModel = (c) => c.instanceId === current?.instanceId && c.model === current?.model;
  const keepCurrent = (c) => continueChat && !retry && sameModel(c) && c.replyTest !== 'failed';
  const tierDistance = (c) => Math.abs(need - TIER[c.modelTier]);
  candidates.sort((a, b) =>
    (retry ? Number(sameModel(a)) - Number(sameModel(b)) : 0) ||
    Number(b.useBeforeReset) - Number(a.useBeforeReset) ||
    tierDistance(a) - tierDistance(b) ||
    Number(a.replyTest === 'failed') - Number(b.replyTest === 'failed') ||
    Number(keepCurrent(b)) - Number(keepCurrent(a)) || b.score - a.score);
  return {
    ok: candidates.length > 0,
    classification: cls,
    recommendation: candidates[0] || null,
    alternatives: candidates.slice(1, 4),
    catalog: {
      source: catalog.source || 'none',
      ageHours: catalog.fetchedAt ? Number(((Date.now() - catalog.fetchedAt) / 3600000).toFixed(1)) : null,
      models: Object.keys(catalog.models || {}).length
    },
    note: candidates.length ? undefined : 'No eligible account and model for the requested tier, context and quota.'
  };
}

export async function applyRoute(botNameOrId, rec, threadId) {
  const bot = getBotSnapshot(botNameOrId);
  if (bot) {
    const tid = threadId || bot.threadId;
    const res = await fetch(`${OMB}/api/bots/${encodeURIComponent(bot.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(tid ? { threadId: tid } : {}),
        modelSelection: { instanceId: rec.instanceId, model: rec.model }
      }),
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) return { ok: true, botId: bot.id, threadId: tid, modelSelection: { instanceId: rec.instanceId, model: rec.model } };
  }
  const res = await fetch(`${HUB}/api/hub/switch-bot-account`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ botName: botNameOrId, account: rec.instanceId, model: rec.model }),
    signal: AbortSignal.timeout(8000)
  });
  return res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
}

// -----------------------------------------------------------------------------
// Automatic Pre-Turn Router (called by server.js on POST /api/bots/:id/messages)
// -----------------------------------------------------------------------------
const SAY_AGAIN_RE = words('still|again|same (?:thing|error|problem)|هنوز|دوباره|بازم');

/** Bots Moji set to "Fixed" on the dashboard stay on their model. */
function isFixedBot(botId) {
  try {
    return (JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'watchdog-config.json'), 'utf8')).fixedBots || []).includes(botId);
  } catch { return false; }
}

const higher = (...tiers) => tiers.filter(Boolean).sort((a, b) => TIER[b] - TIER[a])[0];

/**
 * How hard a message is, given the chat it arrives in. A short follow-up ("go", "next", "still not working")
 * says nothing by itself, so it takes its difficulty from the work it follows.
 */
export function classifyInChat({ prompt, firstGoal = '', recentTurns = [], lastTurnFailed = false, currentTier }, policy = loadPolicy()) {
  const own = classifyTask(prompt, policy);
  const t = tidy(prompt);
  const carryOn = !own.confident && isCarryOn(t);
  const said = recentTurns.filter((l) => l.startsWith('[user/')).map((l) => l.replace(/^\[[^\]]+\]\s*/, ''));
  if (own.reasons[0] === 'explicit tier') return own;
  if (!said.length) return own.vague ? { ...own, tier: higher(own.tier, currentTier) } : own;
  if (own.smallTalk) return { ...own, tier: currentTier || own.tier, continueChat: true, reasons: ['continue this chat'] };
  // The hardest of the last few real requests: "go" after a quick question still belongs to the big job before it.
  const jobs = said.filter((l) => !isCarryOn(tidy(l))).slice(-4).map((l) => classifyTask(l, policy)).filter((c) => !c.vague);
  if (!jobs.length && firstGoal) jobs.push(classifyTask(firstGoal, policy));
  const work = higher(...jobs.filter((c) => c.confident || lastTurnFailed).map((c) => c.tier));
  if (carryOn) {
    return { tier: higher(currentTier || own.tier, work), score: null, confident: true, continueChat: true,
      retry: lastTurnFailed, reasons: [lastTurnFailed ? 'retry after failed turn' : 'continue this chat'] };
  }
  if (own.trouble && t.length < 200) {
    const base = higher(currentTier, work, 'standard');
    const stronger = SAY_AGAIN_RE.test(t) || lastTurnFailed; // it already failed once at this strength
    return { ...own, tier: stronger ? 'heavy' : base, continueChat: !stronger, retry: lastTurnFailed,
      reasons: [stronger ? 'still not working, so a stronger model' : 'fixing the work in this chat'] };
  }
  const slight = own.vague || (own.tier === 'light' && !own.confident); // "make it shorter", "add one more"
  if (slight && t.length < 200) return { ...own, tier: higher(currentTier || own.tier, work), continueChat: true, reasons: ['follow-up in this chat'] };
  return own;
}

export async function autoRouteMessage({ botId, threadId, text, allowances } = {}) {
  const t0 = Date.now();
  const state = loadRouterState();
  if (!state.enabled) return { skipped: true, reason: 'auto-route off' };

  const prompt = String(text || '').trim();
  if (!prompt) return { skipped: true, reason: 'empty prompt' };

  const ctx = getThreadContext(threadId, botId);
  const botName = ctx.botInfo.name;
  if (isFixedBot(ctx.botInfo.id)) return { skipped: true, reason: 'bot is set to Fixed' };

  const policy = loadPolicy();
  const current = ctx.botInfo.modelSelection;
  const currentTier = current?.model && modelTier({ id: current.model, label: current.model }, policy);
  const local = classifyInChat({ ...ctx, prompt, currentTier }, policy);
  let decided;
  if (local.confident || /^\[Scheduled routine\b/i.test(prompt)) {
    decided = { tier: local.tier, reason: local.reasons.join(', '), judge: local.continueChat ? 'thread' : 'local' };
  }
  const [availability, judgment] = await Promise.all([
    allowances || currentAllowances(),
    decided || aiJudgeTask({ ...ctx, prompt })
  ]);
  decided = judgment || { tier: local.tier, reason: local.reasons.join(', ') || 'normal task', judge: 'local' };
  const routed = await routeTask({
    text: prompt, botName, tier: decided.tier, allowances: availability, policy,
    contextTokens: ctx.contextTokens, current, retry: Boolean(local.retry), continueChat: Boolean(local.continueChat)
  });
  if (!routed.ok) return { skipped: true, reason: routed.note };
  const rec = routed.recommendation;
  const alreadyOnTarget = current?.instanceId === rec.instanceId && current?.model === rec.model;
  if (!alreadyOnTarget) {
    const tid = ctx.botInfo.threadId;
    if (!tid) return { skipped: true, reason: 'chat not found' };
    const target = HUB + '/api/bots/' + encodeURIComponent(ctx.botInfo.id) + '/tasks/' + encodeURIComponent(tid);
    const res = await fetch(target, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelSelection: { instanceId: rec.instanceId, model: rec.model }, updateBotDefault: false, requireAvailableModel: true }),
      signal: AbortSignal.timeout(2500)
    });
    if (!res.ok) return { skipped: true, reason: 'chat model switch returned HTTP ' + res.status };
  }

  const summary = {
    botId: ctx.botInfo.id,
    botName,
    tier: decided?.tier || routed.classification.tier,
    reason: decided?.reason || routed.classification.reasons.join(', ') || 'classified',
    judge: decided?.judge || 'heuristic',
    account: rec.account,
    instanceId: rec.instanceId,
    model: rec.model,
    modelLabel: rec.modelLabel,
    headroomPercent: rec.headroomPercent,
    pricePerMTokens: rec.pricePerMTokens,
    switched: !alreadyOnTarget,
    ms: Date.now() - t0
  };
  recordRoute(summary);
  return { ok: true, ...summary };
}
