// hub-mcp.mjs — Stdio MCP server exposing AI Studio Hub superpowers to every OpenMausBot agent:
// • hub_stalled_tasks: Unfinished/stalled tasks across Antigravity, Codex, and VS Code
// • hub_search_conversations: Full-text search across all native chats
// • hub_read_conversation: Read recent turns from any native Antigravity/Codex/VS Code chat
// • hub_quota_status: What is left on every account, one line each; hub_account_allowances has the details
// • hub_calendar_and_reminders: Check upcoming calendar events & reminders, or add a reminder
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import {
  HUB_BASE_URL,
  OMB_DATA_DIR,
  buildStalledRadar,
  findAgyBin,
  getAutoPilotRecommendation,
  getBestCodexBin,
  getUnifiedAccountAllowances,
  loadMuseState,
  readNativeTranscript,
  saveMuseState,
  searchNativeConversations,
  syncHubCalendars
} from './hub-core.mjs';
import { applyRoute, routeTask } from './hub-router.mjs';

const TOOLS = [
  {
    name: 'hub_stalled_tasks',
    description: 'Find work left unfinished in the other AI apps on this PC (Antigravity, Codex, VS Code): up to 12 chats, each with the reason it looks unfinished. Then use hub_read_conversation with its id. For stuck or failed work of the bots in this Hub, use hub_attention instead.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'hub_search_conversations',
    description: 'Search past chats in the other AI apps on this PC (Antigravity, Codex, VS Code) by keywords, English or Persian. Returns ids, titles and snippets, best match first. Not for chats with bots in this Hub: those are in session_search.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords or topic to search for (e.g. "VCWG", "external examiners", "cloudflare")' },
        limit: { type: 'number', description: 'Max results to return (default 8)' }
      },
      required: ['query']
    }
  },
  {
    name: 'hub_read_conversation',
    description: 'Read the latest messages of one Antigravity, Codex or VS Code chat. Long messages are shortened, the newest two least. Get the id from hub_search_conversations or hub_stalled_tasks first.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: 'Thread ID returned by hub_search_conversations or hub_stalled_tasks' },
        maxMessages: { type: 'number', description: 'How many of the latest messages to read (default 20, most 40). Ask for 1 to 3 to get them nearly in full.' }
      },
      required: ['threadId']
    }
  },
  {
    name: 'hub_send_prompt',
    description: 'Continue an existing Antigravity, Codex or VS Code chat: runs that app on this PC with full access to its files, waits up to 5 minutes and returns the reply. Use it only when Moji asked for that chat to go on. To give work to a bot in this Hub use coordinate_bots. If it reports a time-out the work may be half done: read the chat before sending again.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: 'Thread ID (e.g. agy-... or codex-... or vscode-...) from hub_search_conversations' },
        prompt: { type: 'string', description: 'What to do next, complete enough to act on without any other context' }
      },
      required: ['threadId', 'prompt']
    }
  },
  {
    name: 'hub_quota_status',
    description: 'How much AI quota is left: one short line per connected account (Claude, Codex, Google) with 5-hour and weekly percent left, when each resets, and which account is best now. Start here. For model names, per-model limits or which bots use an account, use hub_account_allowances.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: 'Ask the providers for fresh numbers (default true, takes up to 25 s); false = numbers up to a minute old' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'hub_attention',
    description: 'AI Studio Hub attention feed from the free background watchdog: things that need Moji (bots waiting for his answer, stuck or failed hand-offs, failed runs, failed or missed routines, automatic quota account moves, empty accounts) plus a compact allowance summary. Use mode "new" in alert routines (returns only items not yet reported and marks them reported, so each item is told once). Use mode "summary" for a morning health line. Use mode "ack" with keys to dismiss items Moji has handled.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['new', 'summary', 'all', 'ack'], description: 'new = unreported items only (marks them reported); summary = open items + accounts; all = everything incl. dismissed; ack = dismiss keys' },
        keys: { type: 'array', items: { type: 'string' }, description: 'Item keys to dismiss (mode "ack")' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'hub_account_allowances',
    description: 'Full details of every connected account: percent left and reset times, separate per-model limits, the exact model ids it offers, the bots on it, and whether Moji turned it off. Use it before hub_switch_bot_account. For a quick "how much is left", hub_quota_status is shorter.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: 'Ask the providers for fresh numbers (default true, takes up to 25 s); false = numbers up to a minute old' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'hub_switch_bot_account',
    description: 'Move a bot in this Hub to another account and model, and keep it there. Only when Moji asks, or when a bot keeps failing because its account ran out: the Hub already moves bots by itself when quota is low and moves them back later. Codex is reserved for GlenNeely. Take the account and model id from hub_account_allowances.',
    inputSchema: {
      type: 'object',
      properties: {
        botName: { type: 'string', description: 'Bot name (e.g. "Grader", "Parlez", "GlenNeely", "khadang") or botId' },
        account: { type: 'string', description: 'Target account email (e.g. "mojtaba.safdari.mm@gmail.com", "mojtaba.safdari.ms@gmail.com", "mina.khoshbazmf@gmail.com"), displayName (e.g. "Mojtaba.mm", "mojtaba", "Codex"), or instanceId' },
        model: { type: 'string', description: 'Optional model ID (e.g. "gemini-3.8-flash", "gemini-4-neon", "gpt-6.2-sol", "gpt-6-luna"). Defaults to the account default model.' },
        effort: { type: 'string', description: 'Optional Codex effort level (low, medium, high)' },
        variant: { type: 'string', description: 'Optional Antigravity model variant (low, medium, high)' }
      },
      required: ['botName', 'account']
    }
  },
  {
    name: 'hub_route_task',
    description: 'Suggest which account and model suits a piece of work, from how hard it is, what quota is left and price. The Hub already does this for every message Moji sends, so use it only when asked which model to use or when setting up a bot. It only suggests; apply=true also moves the bot, so set that only if asked.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The work to be done, in a sentence or two' },
        botName: { type: 'string', description: 'The bot that will do it (e.g. "khadang", "Grader"). Needed for apply=true.' },
        tier: { type: 'string', enum: ['light', 'standard', 'heavy'], description: 'Optional override for task complexity tier' },
        apply: { type: 'boolean', description: 'If true, immediately switch botName to the recommended account and model (default false)' }
      },
      required: ['text']
    }
  },
  {
    name: 'hub_calendar_and_reminders',
    description: 'List upcoming calendar events and personal reminders, or add a reminder. A reminder with a dueAt is sent to Telegram at that time, with Done and Tomorrow buttons.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add_reminder'], description: 'Action to perform (default list)' },
        title: { type: 'string', description: 'Reminder title when action is add_reminder' },
        dueAt: { type: 'string', description: 'When to send the reminder, ISO-8601 with UTC offset (without one, the PC\'s own time). Without dueAt it is only listed, never sent.' }
      }
    }
  },
  {
    name: 'hub_outlook_emails',
    description: 'Moji\'s work/university email, through the Outlook app on this PC. list or search returns short previews with an entryId and whether it was answered; read needs that entryId and returns the text; audit_open_loops finds unanswered people, peer reviews and sent emails still waiting for a reply. draft saves a new email in Drafts for Moji to check. send goes out at once and cannot be undone: use it only when Moji said to send this email, otherwise draft. Both write a new email, not a reply in the same thread.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'search', 'read', 'draft', 'send', 'audit_open_loops'], description: 'Action to perform (default list)' },
        folder: { type: 'string', enum: ['inbox', 'sent', 'drafts'], description: 'Outlook folder for list/search (default inbox)' },
        query: { type: 'string', description: 'Search text for subject, sender, or body (for action=search)' },
        days: { type: 'number', description: 'Lookback window in days (1-90; default 30 for audit_open_loops; optional date restriction for list/search)' },
        unrepliedOnly: { type: 'boolean', description: 'For inbox list/search: return only emails with no reply sent yet' },
        entryId: { type: 'string', description: 'The entryId from list, search or audit_open_loops (needed for action=read)' },
        to: { type: 'string', description: 'Recipient email address(es), semicolon-separated (for draft/send)' },
        from: { type: 'string', description: 'Optional sender email address (e.g. msafdari@uoguelph.ca) to explicitly pick the Outlook sending account' },
        subject: { type: 'string', description: 'Email subject (for draft/send)' },
        body: { type: 'string', description: 'Email body text (for draft/send)' },
        limit: { type: 'number', description: 'Max emails to return for list/search (default 15, max 50; max 30 per bucket for audit_open_loops)' }
      }
    }
  },
  {
    name: 'hub_outlook_calendar',
    description: 'Moji\'s work/university calendar, through the Outlook app on this PC: list the coming days, or create an event. For personal calendars and reminders use hub_calendar_and_reminders.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'create'], description: 'Action to perform (default list)' },
        days: { type: 'number', description: 'Number of days ahead to list (default 7)' },
        subject: { type: 'string', description: 'Event title (for action=create)' },
        start: { type: 'string', description: 'Start in this PC\'s local time, e.g. "2027-01-15 14:00" (for action=create)' },
        end: { type: 'string', description: 'End, same form (for action=create; default one hour after start)' },
        location: { type: 'string', description: 'Optional event location' },
        body: { type: 'string', description: 'Optional event description' }
      }
    }
  }
];

// Read by the model together with the tool list.
const INSTRUCTIONS = 'Tools of AI Studio Hub, which runs on Moji\'s Windows PC. hub_attention: what needs Moji and what is stuck in this Hub. ' +
  'hub_quota_status: how much AI quota is left. hub_outlook_*: work/university email and calendar. ' +
  'hub_stalled_tasks, hub_search_conversations, hub_read_conversation: chats in the other AI apps (Antigravity, Codex, VS Code), not chats in this Hub. ' +
  'When a tool returns an error, it says what to do next; do that instead of calling it again unchanged.';

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const reply = (data) => ({ content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }] });
const fail = (text) => ({ ...reply(text), isError: true });
const HUB_DOWN = 'Wait a minute and try once more. If it fails again, tell Moji the Hub is not answering and stop.';

function clip(text, max) {
  const s = String(text || '');
  return s.length <= max ? s : `${s.slice(0, Math.ceil(max * 0.7))}\n[… ${s.length - max} characters left out …]\n${s.slice(-Math.floor(max * 0.3))}`;
}

const chatLine = ({ id, origin, title, projectName, projectPath, hoursIdle, updatedAt, severity, reason, snippet }) =>
  ({ id, app: origin, title, project: projectPath || projectName, ...(hoursIdle === undefined ? { updatedAt } : { hoursIdle }), severity, reason, snippet });

async function readAllowances(refresh) {
  try {
    const res = await fetch(`${HUB_BASE_URL}/api/hub/allowances?refresh=${refresh ? '1' : '0'}`, { signal: AbortSignal.timeout(26000) });
    const data = res.ok ? await res.json() : null;
    if (data?.accounts?.length || data?.disconnected?.length) return data;
  } catch {}
  let authHeaders = {};
  try {
    const token = fs.readFileSync(path.join(OMB_DATA_DIR, 'master-token.txt'), 'utf8').trim();
    if (token) authHeaders = { Authorization: `Bearer ${token}` };
  } catch {}
  return getUnifiedAccountAllowances({ refresh, authHeaders });
}

const left = (name, w) => w && Number.isFinite(w.remainingPercent)
  ? `${name} ${Math.round(w.remainingPercent)}% left${w.resetsInHuman ? ` (resets in ${w.resetsInHuman}, ${w.resetsAtEastern})` : ''}` : null;

function accountSummary(a) {
  return {
    account: a.displayName, instanceId: a.instanceId, email: a.email || undefined, plan: a.plan || undefined,
    usable: a.hubAllowed !== false && a.authenticated !== false,
    note: a.hubAllowed === false ? 'turned off by Moji in Hub Allowances' : a.authenticated === false ? 'needs Moji to sign in again' : a.statusLabel,
    left: [left('5-hour', a.fiveHour), left('week', a.weekly)].filter(Boolean).join('; ') || 'unknown'
  };
}

async function quotaTool(refresh, details) {
  const data = await readAllowances(refresh);
  const accounts = [...(data.accounts || []), ...(data.disconnected || [])];
  if (!accounts.length) return fail('No account numbers are available right now. Try once more in a minute; if there are still none, say so and carry on without them.');
  return reply({
    fetchedAt: data.fetchedAt,
    ...(data.stale && { warning: 'Old numbers: the providers did not answer. Do not make account changes based on these.' }),
    advice: data.routingAdvice?.summary || undefined,
    accounts: details
      ? accounts.map((a) => ({
        ...accountSummary(a),
        separateLimits: (a.models || []).map((m) => `${m.name}: ${(m.windows || []).map((w) => left(w.label, w)).filter(Boolean).join('; ')}`),
        models: (a.availableModels || []).map((m) => m.id),
        bots: (a.assignedBots || []).map((b) => `${b.name} (${b.model})`)
      }))
      : accounts.map((a) => { const s = accountSummary(a); return `${s.account}: ${s.left}${s.usable ? '' : ` - ${s.note}`}`; }),
    ...(details && data.unmetered?.length && { noQuotaInfo: data.unmetered.map((u) => u.displayName || u.instanceId) })
  });
}

const NO_SUCH_CHAT = (id) => `No chat with id "${id || ''}". Ids look like agy-…, codex-… or vscode-…: get one from hub_search_conversations or hub_stalled_tasks.`;

async function handleToolCall(name, args = {}) {
  if (name === 'hub_stalled_tasks') {
    const radar = buildStalledRadar();
    if (!radar.totalScanned) return reply('No Antigravity, Codex or VS Code chats were found on this PC, so nothing is unfinished there.');
    return reply({
      chatsChecked: radar.totalScanned,
      unfinished: radar.stalledTasks.map(chatLine),
      alsoActiveInLastTwoDays: radar.activeToday.filter((t) => !radar.stalledTasks.some((s) => s.id === t.id)).map((t) => `${t.title} (${t.id})`)
    });
  }
  if (name === 'hub_search_conversations') {
    const query = String(args.query || '').trim();
    if (!query) return fail('query is empty. Pass one to four keywords from the topic.');
    const matches = searchNativeConversations(query, Math.max(1, Math.min(20, Number(args.limit) || 8)));
    if (!matches.length) return reply(`No Antigravity, Codex or VS Code chat mentions "${query}". Try fewer or different words once. If it was a chat with a bot in this Hub, use session_search.`);
    return reply({ query, matches: matches.map(chatLine) });
  }
  if (name === 'hub_read_conversation') {
    const conv = readNativeTranscript(args.threadId || '', Math.max(1, Math.min(40, Number(args.maxMessages) || 20)));
    if (!conv) return fail(NO_SUCH_CHAT(args.threadId));
    // Newest first gets the room: agent chats hold very long messages, and one could fill the whole context.
    let room = 36000;
    const few = conv.messages.length <= 3;
    const messages = [];
    for (const m of [...conv.messages].reverse()) {
      if (room < 200) break;
      const content = clip(m.content, Math.min(room, few ? 30000 : messages.length < 2 ? 12000 : 3000));
      room -= content.length;
      messages.unshift({ role: m.role, at: m.timestamp || undefined, content });
    }
    return reply({ ...chatLine(conv), messages, ...(messages.length < conv.messages.length && { olderMessagesLeftOut: conv.messages.length - messages.length }) });
  }
  if (name === 'hub_send_prompt') {
    const threadId = String(args.threadId || '').trim();
    const prompt = String(args.prompt || '').trim();
    if (!threadId || !prompt) {
      return fail('Both threadId and prompt are needed. Get the id from hub_search_conversations or hub_stalled_tasks.');
    }
    const conv = readNativeTranscript(threadId, 16);
    if (!conv) {
      return fail(NO_SUCH_CHAT(threadId));
    }
    const cwd = conv.projectPath && fs.existsSync(conv.projectPath) ? conv.projectPath : process.cwd();
    const isAgy = conv.origin === 'antigravity';
    const bin = isAgy ? findAgyBin() : getBestCodexBin();
    const cliArgs = isAgy
      ? ['--conversation', conv.nativeId, '--print', prompt, '--dangerously-skip-permissions']
      : ['exec', 'resume', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', conv.nativeId, prompt];

    const runCli = (exe, args) => new Promise((resolve, reject) => {
      execFile(
        exe,
        args,
        { cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
        (err, stdout, stderr) => {
          const out = (stdout || '').trim();
          const errText = (stderr || err?.message || '').trim();
          // Never start over after a time-out: the first run may already have changed files.
          if (err?.killed && err.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return reject(Object.assign(new Error('timed out'), { timedOut: true, partial: out }));
          if (err && !out) return reject(new Error(errText || 'CLI execution failed'));
          resolve(out || errText);
        }
      );
    });

    const finished = (mode, output) => reply({ ok: true, mode, app: conv.origin, threadId: conv.id, title: conv.title, reply: clip(output, 16000) });
    const timedOut = (e) => fail(`"${conv.title}" was still working after 5 minutes and was stopped, so the work may be half done. ` +
      `Read it with hub_read_conversation (${conv.id}) before sending anything else, and tell Moji where it stands.${e.partial ? `\nLast output:\n${clip(e.partial, 2000)}` : ''}`);
    try {
      return finished('direct-resume', await runCli(bin, cliArgs));
    } catch (firstErr) {
      if (firstErr.timedOut) return timedOut(firstErr);
      // Antigravity IDE conversations (.db) cannot always be attached directly via `agy --conversation`.
      // Fall back to continuing with the conversation's recent transcript in the exact project workspace.
      const historyText = (conv.messages || [])
        .slice(-12)
        .map((m) => `[${m.role.toUpperCase()}]: ${String(m.content || '').slice(0, 800)}`)
        .join('\n\n');
      const continuationPrompt = [
        `Continue this ${conv.origin.toUpperCase()} conversation ("${conv.title}", workspace: ${cwd}).`,
        historyText ? `\nRecent conversation context:\n${historyText}` : '',
        `\nNew user instruction to execute now:\n${prompt}`
      ].filter(Boolean).join('\n');
      const codexArgs = ['exec', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', continuationPrompt];
      try {
        return finished('context-continuation', await runCli(bin, isAgy ? ['--print', continuationPrompt, '--dangerously-skip-permissions'] : codexArgs));
      } catch (secondErr) {
        if (secondErr.timedOut) return timedOut(secondErr);
        // Final fallback to Codex CLI if agy CLI is unavailable or errored
        try {
          return finished('codex-continuation', await runCli(getBestCodexBin(), codexArgs));
        } catch (thirdErr) {
          if (thirdErr.timedOut) return timedOut(thirdErr);
          return fail(`"${conv.title}" could not be continued: ${clip(thirdErr.message, 600)}\nDo not retry. Do the work yourself in ${cwd} if you can, or tell Moji to open the chat in ${conv.origin}.`);
        }
      }
    }
  }
  if (name === 'hub_attention') {
    const mode = String(args.mode || 'summary');
    try {
      let res;
      if (mode === 'ack') {
        res = await fetch('http://127.0.0.1:4747/api/hub/attention/ack', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ keys: Array.isArray(args.keys) ? args.keys : [] }), signal: AbortSignal.timeout(15000)
        });
      } else {
        const q = mode === 'new' ? '?unnotified=1&mark=1' : mode === 'all' ? '?all=1' : '';
        res = await fetch(`http://127.0.0.1:4747/api/hub/attention${q}`, { signal: AbortSignal.timeout(15000) });
      }
      const data = await res.json().catch(() => ({}));
      if (mode === 'summary' && data.accounts) {
        data.healthLine = data.accounts
          .filter((a) => a.bots?.length || (a.headroom ?? 100) < 50)
          .map((a) => `${a.displayName} ${a.headroom === null ? '?' : Math.round(a.headroom) + '%'}`)
          .join(' · ');
      }
      return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError: !res.ok };
    } catch (e) {
      return { content: [{ type: 'text', text: `Hub watchdog unavailable: ${e.message}` }], isError: true };
    }
  }
  if (name === 'hub_quota_status' || name === 'hub_account_allowances') {
    return quotaTool(args.refresh !== false, name === 'hub_account_allowances');
  }
  if (name === 'hub_switch_bot_account') {
    const { accounts = [], disconnected = [] } = await readAllowances(false).catch(() => ({}));
    const wanted = String(args.account || '').trim().toLowerCase();
    const target = accounts.find((a) => [a.instanceId, a.displayName, a.email].some((v) => String(v || '').toLowerCase() === wanted));
    const names = accounts.filter((a) => a.hubAllowed !== false).map((a) => a.displayName).join(', ');
    if (!target && disconnected.some((a) => [a.instanceId, a.displayName, a.email].some((v) => String(v || '').toLowerCase() === wanted))) {
      return fail(`${args.account} needs Moji to sign in again, so nothing was changed. Accounts that work now: ${names}.`);
    }
    const models = (target?.availableModels || []).map((m) => m.id);
    if (args.model && models.length && !models.includes(args.model)) {
      return fail(`${target.displayName} has no model "${args.model}", so nothing was changed. Use one of: ${models.join(', ')}.`);
    }
    const res = await fetch(`${HUB_BASE_URL}/api/hub/switch-bot-account`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botName: args.botName, account: args.account, model: args.model, effort: args.effort, variant: args.variant }),
      signal: AbortSignal.timeout(60000)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return reply({ ok: true, bot: data.bot?.name, account: data.account?.displayName, model: data.modelSelection?.model, note: 'Takes effect from the bot\'s next message.' });
    const bots = accounts.flatMap((a) => (a.assignedBots || []).map((b) => b.name)).join(', ');
    return fail(`Nothing was changed: ${data.error || `HTTP ${res.status}`}${res.status === 404 && names ? `. Accounts: ${names}. Bots: ${bots}.` : ''}`);
  }
  if (name === 'hub_route_task') {
    const result = await routeTask({ text: args.text, botName: args.botName, tier: args.tier });
    const short = (c) => ({ account: c.account, model: c.model, percentLeft: c.headroomPercent });
    if (!result.ok) return fail(`No account can take this ${result.classification.tier} work right now. Use hub_quota_status to see what resets first, and tell Moji.`);
    const rec = result.recommendation;
    const out = { difficulty: result.classification.tier, why: result.classification.reasons.join(', '), use: short(rec), otherwise: result.alternatives.map(short), applied: false };
    if (!args.apply) return reply(out);
    if (!args.botName) return fail('apply=true needs botName. Nothing was changed.');
    const applied = await applyRoute(args.botName, rec);
    return applied?.ok ? reply({ ...out, applied: true }) : fail(`Nothing was changed: ${applied?.error || 'the switch was refused'}.`);
  }
  if (name === 'hub_calendar_and_reminders') {
    if (args.action === 'add_reminder' && args.title) {
      // A day without a time would mean midnight in London; nine in the morning here is what people expect.
      const due = args.dueAt ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(args.dueAt) ? `${args.dueAt}T09:00:00` : args.dueAt) : null;
      if (due && Number.isNaN(due.getTime())) return { content: [{ type: 'text', text: 'dueAt is not a date I can read. Use ISO-8601, for example 2030-01-31T09:00:00-05:00.' }], isError: true };
      const state = loadMuseState();
      const rem = {
        id: `rem_${Date.now().toString(36)}`,
        title: String(args.title).trim(),
        dueAt: due ? due.toISOString() : null,
        completed: false,
        notified: false,
        createdAt: new Date().toISOString()
      };
      state.reminders.unshift(rem);
      saveMuseState({ reminders: state.reminders });
      return { content: [{ type: 'text', text: `Added reminder: ${JSON.stringify(rem)}\n${due ? `If Telegram is connected, it arrives there on ${due.toLocaleString('en-US')} (this PC's time).` : 'It has no time, so it will not be sent. Ask when it should arrive if that matters.'}` }] };
    }
    const events = await syncHubCalendars(false);
    const state = loadMuseState();
    const now = Date.now();
    const upcoming = (events || []).filter((e) => (e.endMs || 0) >= now - 1800000).slice(0, 15);
    return { content: [{ type: 'text', text: JSON.stringify({ upcomingEvents: upcoming, reminders: state.reminders || [] }, null, 2) }] };
  }
  if (name === 'hub_outlook_emails' || name === 'hub_outlook_calendar') {
    const action = String(args.action || 'list');
    const missing = ({ read: ['entryId'], search: ['query'], draft: ['to', 'subject', 'body'], send: ['to', 'subject', 'body'], create: ['subject', 'start'] }[action] || [])
      .filter((k) => !String(args[k] || '').trim());
    if (missing.length) return fail(`action "${action}" also needs ${missing.join(', ')}. Nothing was done.${missing[0] === 'entryId' ? ' Use action "list" or "search" to get the entryId.' : ''}`);
    const payloadB64 = Buffer.from(JSON.stringify(args), 'utf8').toString('base64');
    const psHeader = `
$ErrorActionPreference = 'Stop'
$rawJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${payloadB64}'))
$argsObj = $rawJson | ConvertFrom-Json
try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch { $ol = New-Object -ComObject Outlook.Application }
$ns = $ol.GetNamespace('MAPI')
`;
    const psBody = name === 'hub_outlook_emails' ? `
function Get-SmtpAddress($it) {
  $addr = [string]$it.SenderEmailAddress
  try {
    if ([string]$it.SenderEmailType -eq 'EX' -and $it.Sender) {
      $ex = $it.Sender.GetExchangeUser()
      if ($ex -and $ex.PrimarySmtpAddress) { return [string]$ex.PrimarySmtpAddress }
    }
  } catch {}
  return $addr
}
function Get-VerbCode($it) {
  try {
    $v = $it.PropertyAccessor.GetProperty('http://schemas.microsoft.com/mapi/proptag/0x10810003')
    if ($null -ne $v) { return [int]$v }
  } catch {}
  return 0
}
function Get-SentConvData($ns, [int]$lookbackDays, [bool]$collectHuman) {
  $sentFolder = $ns.GetDefaultFolder(5)
  $cutoffStr = (Get-Date).AddDays(-$lookbackDays).ToString('g')
  $sitems = $sentFolder.Items.Restrict("[SentOn] >= '$cutoffStr'")
  $sitems.Sort('[SentOn]', $true)
  $convMap = @{}
  $humanList = @()
  foreach ($sit in $sitems) {
    if ($sit.Class -ne 43) { continue }
    $cid = [string]$sit.ConversationID
    $sentOn = $sit.SentOn
    if ($cid -and $sentOn) {
      if (-not $convMap.ContainsKey($cid) -or $sentOn -gt $convMap[$cid]) {
        $convMap[$cid] = $sentOn
      }
    }
    if ($collectHuman -and $sentOn) {
      $humanList += [PSCustomObject]@{
        conversationId = $cid
        subject = [string]$sit.Subject
        to = [string]$sit.To
        sentOn = $sentOn
        body = [string]$sit.Body
      }
    }
  }
  return @{ convMap = $convMap; humanList = $humanList }
}

$act = if ($argsObj.action) { [string]$argsObj.action } else { 'list' }
if ($act -eq 'read') {
  $item = $ns.GetItemFromID([string]$argsObj.entryId)
  $verb = Get-VerbCode $item
  $lastVerb = switch ($verb) { 102 { 'replied' } 103 { 'replied_all' } 104 { 'forwarded' } default { $null } }
  $out = [ordered]@{
    entryId = $item.EntryID
    subject = [string]$item.Subject
    from = [string]$item.SenderName
    fromEmail = (Get-SmtpAddress $item)
    to = [string]$item.To
    receivedAt = if ($item.ReceivedTime) { $item.ReceivedTime.ToString('o') } else { $null }
    unread = [bool]$item.UnRead
    conversationId = [string]$item.ConversationID
    flagStatus = [int]$item.FlagStatus
    lastVerb = $lastVerb
    replied = ($verb -in @(102, 103))
    body = [string]$item.Body
  }
  $out | ConvertTo-Json -Depth 4
} elseif ($act -eq 'draft' -or $act -eq 'send') {
  $mail = $ol.CreateItem(0)
  $targetFrom = if ($argsObj.from) { [string]$argsObj.from } else { '' }
  $chosenAcct = $null
  foreach ($acct in $ns.Accounts) {
    if ($targetFrom -and $acct.SmtpAddress -ieq $targetFrom) { $chosenAcct = $acct; break }
    if (-not $targetFrom -and -not $chosenAcct) { $chosenAcct = $acct }
  }
  if ($targetFrom -and -not $chosenAcct) {
    throw "Outlook account '$targetFrom' not found. Available: $(($ns.Accounts | ForEach-Object { $_.SmtpAddress }) -join ', ')"
  }
  if ($chosenAcct) { $mail.SendUsingAccount = $chosenAcct }
  $mail.To = [string]$argsObj.to
  $mail.Subject = [string]$argsObj.subject
  $mail.Body = [string]$argsObj.body
  $fromAddr = if ($chosenAcct) { $chosenAcct.SmtpAddress } else { ($ns.Accounts | Select-Object -First 1).SmtpAddress }
  if ($act -eq 'send') { $mail.Send(); $status = 'sent' } else { $mail.Save(); $status = 'saved_draft' }
  [ordered]@{ ok = $true; status = $status; from = $fromAddr; to = [string]$argsObj.to; subject = [string]$argsObj.subject } | ConvertTo-Json
} elseif ($act -eq 'audit_open_loops') {
  $now = Get-Date
  $days = if ($argsObj.days) { [Math]::Min(90, [Math]::Max(7, [int]$argsObj.days)) } else { 30 }
  $cap = if ($argsObj.limit) { [Math]::Min(30, [Math]::Max(5, [int]$argsObj.limit)) } else { 25 }
  $inbox = $ns.GetDefaultFolder(6)
  $cutoffStr = $now.AddDays(-$days).ToString('g')
  $items = $inbox.Items.Restrict("[ReceivedTime] >= '$cutoffStr'")
  $items.Sort('[ReceivedTime]', $true)

  $sentData = Get-SentConvData $ns ($days + 14) $true
  $sentConvLatest = $sentData.convMap
  $sentHumanList = $sentData.humanList
  $inboundConvLatest = @{}
  $seenInboundConvs = @{}
  $submittedManuscripts = @{}
  $peerReviews = @()
  $unrepliedHumanLoops = @()

  $prSenderRe = '(?i)(editorialmanager\\.com|manuscriptcentral\\.com|scholarone|eesmail|editorialexpress|reviewerhub|elsevier|springer|wiley|mdpi|tandf|sagepub|frontiersin|ieee|asme|ashrae)'
  $prTextRe = '(?i)(review for |inviting you to review|invitation to review|agree to review|peer review|referee|manuscript number|submit your review|pending assignments|review due|reviewer assignment|thank you for (?:submitting|completing) your review|thank you for reviewing)'
  $prNoiseRe = '(?i)(newsletter|author connect|call for papers|read the first articles|confirm co-authorship|verify your email|frontiers science news|google maps|walmart|purchase|prospectus|job alert|ashrae toronto chapter|defense announcement|listserv\\.uoguelph\\.ca|fasrjobs@uoguelph\\.ca)'
  $noiseSenderRe = '(?i)(no-?reply|noreply|do-?not-?reply|listserv\\.uoguelph\\.ca|fasrjobs@uoguelph\\.ca|newsletter|marketing|notifications?@|updates-noreply|jobalerts|scholaralerts|walmart|homedepot|communauto|editorialmanager\\.com|manuscriptcentral\\.com|scholarone|microsoft|teams|zoom|coursera|linkedin|google\\.com|github\\.com|vercel\\.com|rbc\\.com|wealthsimple|alectra|uhip|cowan|registrar|servicerequest|ithelp|postmaster|mailer-daemon)'
  $noiseSubjRe = '(?i)(confirmation of receipt|defense announcement|newsletter|digest|estatement|order #|verify your email|new sign-in|shared some google account data|sent a message|automatic reply|out of office|accepted:|declined:|canceled:)'
  $humanQuestionRe = '\\?|\\b(help|tutor|fluid|quiz|lab|grade|mark|recommend|meeting|syllabus|extension|transfer|question|clarification|available|availability|schedule|advice|reference|thesis|defense|review)\\b'

  foreach ($it in $items) {
    if ($it.Class -ne 43) { continue }
    $subj = [string]$it.Subject
    $sndr = [string]$it.SenderName
    $rawEmail = [string]$it.SenderEmailAddress
    $cid = [string]$it.ConversationID
    $recvDt = $it.ReceivedTime

    $isFirstForConv = $true
    if ($cid) {
      if ($seenInboundConvs.ContainsKey($cid)) {
        $isFirstForConv = $false
      } else {
        $seenInboundConvs[$cid] = $true
        if ($recvDt) { $inboundConvLatest[$cid] = $recvDt }
      }
    }

    $body = [string]$it.Body
    if ($body.Length -gt 4000) { $bodyHead = $body.Substring(0, 4000) } else { $bodyHead = $body }

    # 1. Peer review detection (across both read & unread)
    $isPrMatch = ($sndr -match $prSenderRe -or $rawEmail -match $prSenderRe -or $subj -match $prTextRe -or $bodyHead -match $prTextRe)
    if ($isPrMatch -and -not ($sndr -match $prNoiseRe -or $rawEmail -match $prNoiseRe -or $subj -match $prNoiseRe)) {
      $msId = $null
      if ($bodyHead -match '(?i)(?:Manuscript(?:\\s+Number|\\s+ID)?\\s*[:#]\\s*)([A-Z0-9][A-Z0-9._-]{3,30})') {
        $msId = $matches[1].Trim()
      } elseif ($bodyHead -match '\\b([A-Z]{2,8}-[A-Z0-9]{1,4}-\\d{2,4}-\\d{3,7}(?:R\\d+)?)\\b') {
        $msId = $matches[1].Trim()
      }
      $dueText = $null
      if ($bodyHead -match '(?i)(?:submit your review by|due(?:\\s+date)?(?:\\s+is|\\s*:)?|review by|deadline(?:\\s+is|\\s*:)?)[\\s:]*([A-Z][a-z]{2,8}\\.?\\s+\\d{1,2},?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\s+[A-Z][a-z]{2,8}\\s+\\d{4})') {
        $dueText = $matches[1].Trim()
      }
      $prStatus = 'review_notice'
      if ($subj -match '(?i)(thank you for (?:submitting|completing) your review|review (?:has been )?submitted|review received|thank you for reviewing)' -or $bodyHead -match '(?i)(thank you for (?:submitting|completing) your review|review (?:has been )?submitted|review received|thank you for reviewing)') {
        $prStatus = 'submitted_confirmation'
        if ($msId) { $submittedManuscripts[$msId] = $true }
      } elseif ($subj -match '(?i)(next steps|thank you(?: very much)? for agreeing|pending assignments|agreed to review)' -or $bodyHead -match '(?i)(thank you(?: very much)? for agreeing|pending assignments|submit your review by)') {
        $prStatus = 'accepted_active'
      } elseif ($subj -match '(?i)(inviting you to review|invitation to review|agree to review)' -or $bodyHead -match '(?i)(inviting you to review|invitation to review|agree to review)') {
        $prStatus = 'invitation'
      }
      $prSmtp = Get-SmtpAddress $it
      $prPreview = ($bodyHead -replace '\\s+', ' ').Trim()
      if ($prPreview.Length -gt 220) { $prPreview = $prPreview.Substring(0, 220) + '...' }
      $peerReviews += [ordered]@{
        entryId = $it.EntryID
        subject = $subj
        from = $sndr
        fromEmail = $prSmtp
        receivedAt = if ($recvDt) { $recvDt.ToString('o') } else { $null }
        unread = [bool]$it.UnRead
        status = $prStatus
        manuscriptId = $msId
        dueDateText = $dueText
        submissionConfirmed = $false
        conversationId = $cid
        preview = $prPreview
      }
    }

    # 2. Unreplied human/student correspondence loops (latest inbound per conversation, read & unread)
    if (-not $isFirstForConv) { continue }
    if ($unrepliedHumanLoops.Count -ge $cap) { continue }
    if ($sndr -match $noiseSenderRe -or $rawEmail -match $noiseSenderRe -or $subj -match $noiseSubjRe) { continue }

    $verb = Get-VerbCode $it
    $lastSent = if ($cid -and $sentConvLatest.ContainsKey($cid)) { $sentConvLatest[$cid] } else { $null }
    $sentAfter = ($null -ne $lastSent -and $recvDt -and $lastSent -gt $recvDt)
    $replied = ($verb -in @(102, 103) -or $sentAfter)
    if ($replied) { continue }

    $isExchange = ([string]$it.SenderEmailType -eq 'EX')
    $isHumanText = ($subj -match $humanQuestionRe -or $bodyHead -match $humanQuestionRe)
    if (-not ($isExchange -or $rawEmail -match '(?i)@uoguelph\\.ca$' -or $isHumanText)) { continue }

    $smtp = Get-SmtpAddress $it
    if ($smtp -match $noiseSenderRe) { continue }

    $ageHrs = if ($recvDt) { [Math]::Round(($now - $recvDt).TotalHours, 1) } else { $null }
    $ageDays = if ($recvDt) { [Math]::Round(($now - $recvDt).TotalDays, 1) } else { $null }
    $preview = ($bodyHead -replace '\\s+', ' ').Trim()
    if ($preview.Length -gt 220) { $preview = $preview.Substring(0, 220) + '...' }
    $unrepliedHumanLoops += [ordered]@{
      entryId = $it.EntryID
      subject = $subj
      from = $sndr
      fromEmail = $smtp
      receivedAt = if ($recvDt) { $recvDt.ToString('o') } else { $null }
      unread = [bool]$it.UnRead
      ageHours = $ageHrs
      ageDays = $ageDays
      flagStatus = [int]$it.FlagStatus
      conversationId = $cid
      lastSentInThread = if ($lastSent) { $lastSent.ToString('o') } else { $null }
      preview = $preview
    }
  }

  foreach ($pr in $peerReviews) {
    if ($pr.manuscriptId -and $submittedManuscripts.ContainsKey($pr.manuscriptId)) {
      $pr.submissionConfirmed = $true
    }
  }
  if ($peerReviews.Count -gt $cap) { $peerReviews = @($peerReviews[0..($cap - 1)]) }

  # 3. Sent follow-ups awaiting their reply
  $sentAwaitingTheirReply = @()
  $seenSentConvs = @{}
  $sentCut = $now.AddDays(-$days)
  $sentFollowRe = '(?i)(schedule|meeting|weekly|follow up|let me know|send me|syllabus|availability|fluid|tutor|recommend|next week|draft)'
  foreach ($sit in $sentHumanList) {
    if ($sit.sentOn -lt $sentCut) { continue }
    $cid = $sit.conversationId
    if ($cid) {
      if ($seenSentConvs.ContainsKey($cid)) { continue }
      $seenSentConvs[$cid] = $true
      if ($inboundConvLatest.ContainsKey($cid) -and $inboundConvLatest[$cid] -ge $sit.sentOn) { continue }
    }
    $toStr = $sit.to
    if ($toStr -match '(?i)(no-?reply|noreply|do-?not-?reply|listserv|notifications?@)') { continue }
    $sBody = if ($sit.body.Length -gt 2000) { $sit.body.Substring(0, 2000) } else { $sit.body }
    if ($sit.subject -notmatch $sentFollowRe -and $sBody -notmatch $sentFollowRe) { continue }
    $sPreview = ($sBody -replace '\\s+', ' ').Trim()
    if ($sPreview.Length -gt 180) { $sPreview = $sPreview.Substring(0, 180) + '...' }
    $sentAwaitingTheirReply += [ordered]@{
      subject = $sit.subject
      to = $toStr
      sentAt = $sit.sentOn.ToString('o')
      ageDays = [Math]::Round(($now - $sit.sentOn).TotalDays, 1)
      conversationId = $cid
      preview = $sPreview
    }
    if ($sentAwaitingTheirReply.Count -ge 10) { break }
  }

  [ordered]@{
    account = ($ns.Accounts | ForEach-Object { $_.SmtpAddress }) -join ', '
    offline = [bool]$ns.Offline
    connectionMode = [int]$ns.ExchangeConnectionMode
    daysScanned = $days
    peerReviewCount = $peerReviews.Count
    peerReviews = @($peerReviews)
    unrepliedHumanLoopCount = $unrepliedHumanLoops.Count
    unrepliedHumanLoops = @($unrepliedHumanLoops)
    sentAwaitingTheirReplyCount = $sentAwaitingTheirReply.Count
    sentAwaitingTheirReply = @($sentAwaitingTheirReply)
  } | ConvertTo-Json -Depth 5
} else {
  $folderName = if ($argsObj.folder) { ([string]$argsObj.folder).ToLower() } else { 'inbox' }
  if ($folderName -eq 'sent') {
    $folderObj = $ns.GetDefaultFolder(5)
    $dateField = 'SentOn'
  } elseif ($folderName -eq 'drafts') {
    $folderObj = $ns.GetDefaultFolder(16)
    $dateField = 'LastModificationTime'
  } else {
    $folderName = 'inbox'
    $folderObj = $ns.GetDefaultFolder(6)
    $dateField = 'ReceivedTime'
  }
  $limit = if ($argsObj.limit) { [Math]::Min(50, [Math]::Max(1, [int]$argsObj.limit)) } else { 15 }
  $items = $folderObj.Items
  $hasDays = ($null -ne $argsObj.days -and [int]$argsObj.days -gt 0)
  $daysVal = if ($hasDays) { [Math]::Min(90, [Math]::Max(1, [int]$argsObj.days)) } else { 30 }
  if ($hasDays -and $folderName -ne 'drafts') {
    $cutoffStr = (Get-Date).AddDays(-$daysVal).ToString('g')
    $items = $items.Restrict("[$dateField] >= '$cutoffStr'")
  }
  $items.Sort("[$dateField]", $true)
  $q = if ($argsObj.query) { [string]$argsObj.query } else { '' }
  $unrepliedOnly = [bool]$argsObj.unrepliedOnly
  $sentConvLatest = @{}
  if ($folderName -eq 'inbox') {
    $sentData = Get-SentConvData $ns ([Math]::Max($daysVal, 30) + 14) $false
    $sentConvLatest = $sentData.convMap
  }
  $maxScan = if ($hasDays) { 1000 } else { 800 }
  $res = @()
  $scanned = 0
  foreach ($it in $items) {
    if ($scanned -ge $maxScan -and ($q -or $unrepliedOnly)) { break }
    $scanned++
    if ($it.Class -ne 43) { continue }
    $subj = [string]$it.Subject
    $bodyText = [string]$it.Body
    if ($folderName -eq 'inbox') {
      $sndr = [string]$it.SenderName
      $rawEmail = [string]$it.SenderEmailAddress
      if ($q) {
        if ($subj -notmatch [regex]::Escape($q) -and $sndr -notmatch [regex]::Escape($q) -and $rawEmail -notmatch [regex]::Escape($q) -and $bodyText -notmatch [regex]::Escape($q)) {
          continue
        }
      }
      $cid = [string]$it.ConversationID
      $verb = Get-VerbCode $it
      $lastSent = if ($cid -and $sentConvLatest.ContainsKey($cid)) { $sentConvLatest[$cid] } else { $null }
      $sentAfter = ($null -ne $lastSent -and $it.ReceivedTime -and $lastSent -gt $it.ReceivedTime)
      $replied = ($verb -in @(102, 103) -or $sentAfter)
      if ($unrepliedOnly -and $replied) { continue }
      $smtp = Get-SmtpAddress $it
      $preview = ($bodyText -replace '\\s+', ' ').Trim()
      if ($preview.Length -gt 220) { $preview = $preview.Substring(0, 220) + '...' }
      $res += [ordered]@{
        entryId = $it.EntryID
        subject = $subj
        from = $sndr
        fromEmail = $smtp
        receivedAt = if ($it.ReceivedTime) { $it.ReceivedTime.ToString('o') } else { $null }
        unread = [bool]$it.UnRead
        replied = $replied
        forwarded = ($verb -eq 104)
        lastSentInThread = if ($lastSent) { $lastSent.ToString('o') } else { $null }
        flagStatus = [int]$it.FlagStatus
        conversationId = $cid
        preview = $preview
      }
    } else {
      $toStr = [string]$it.To
      if ($q) {
        if ($subj -notmatch [regex]::Escape($q) -and $toStr -notmatch [regex]::Escape($q) -and $bodyText -notmatch [regex]::Escape($q)) {
          continue
        }
      }
      $preview = ($bodyText -replace '\\s+', ' ').Trim()
      if ($preview.Length -gt 220) { $preview = $preview.Substring(0, 220) + '...' }
      if ($folderName -eq 'sent') {
        $res += [ordered]@{
          entryId = $it.EntryID
          subject = $subj
          to = $toStr
          sentAt = if ($it.SentOn) { $it.SentOn.ToString('o') } else { $null }
          conversationId = [string]$it.ConversationID
          preview = $preview
        }
      } else {
        $res += [ordered]@{
          entryId = $it.EntryID
          subject = $subj
          to = $toStr
          modifiedAt = if ($it.LastModificationTime) { $it.LastModificationTime.ToString('o') } else { $null }
          conversationId = [string]$it.ConversationID
          preview = $preview
        }
      }
    }
    if ($res.Count -ge $limit) { break }
  }
  [ordered]@{ account = ($ns.Accounts | ForEach-Object { $_.SmtpAddress }) -join ', '; folder = $folderName; offline = [bool]$ns.Offline; connectionMode = [int]$ns.ExchangeConnectionMode; count = $res.Count; emails = @($res) } | ConvertTo-Json -Depth 4
}
` : `
$cal = $ns.GetDefaultFolder(9)
$act = if ($argsObj.action) { [string]$argsObj.action } else { 'list' }
if ($act -eq 'create') {
  $appt = $ol.CreateItem(1)
  $appt.Subject = [string]$argsObj.subject
  $appt.Start = [datetime]::Parse([string]$argsObj.start)
  $appt.End = if ($argsObj.end) { [datetime]::Parse([string]$argsObj.end) } else { $appt.Start.AddHours(1) }
  if ($argsObj.location) { $appt.Location = [string]$argsObj.location }
  if ($argsObj.body) { $appt.Body = [string]$argsObj.body }
  $appt.Save()
  [ordered]@{ ok = $true; subject = $appt.Subject; start = $appt.Start.ToString('o'); end = $appt.End.ToString('o') } | ConvertTo-Json
} else {
  $days = if ($argsObj.days) { [Math]::Min(60, [Math]::Max(1, [int]$argsObj.days)) } else { 7 }
  $now = Get-Date
  $endDt = $now.AddDays($days)
  $items = $cal.Items
  $items.IncludeRecurrences = $true
  $items.Sort('[Start]')
  $filter = "[Start] >= '" + $now.AddHours(-2).ToString('g') + "' AND [Start] <= '" + $endDt.ToString('g') + "'"
  $restricted = $items.Restrict($filter)
  $evts = @()
  foreach ($e in $restricted) {
    if ($e.Class -ne 26) { continue }
    $evts += [ordered]@{
      subject = [string]$e.Subject
      start = $e.Start.ToString('o')
      end = $e.End.ToString('o')
      location = [string]$e.Location
      organizer = [string]$e.Organizer
    }
    if ($evts.Count -ge 40) { break }
  }
  [ordered]@{ account = ($ns.Accounts | ForEach-Object { $_.SmtpAddress }) -join ', '; count = $evts.Count; events = @($evts) } | ConvertTo-Json -Depth 4
}
`;
    const encodedUtf8 = Buffer.from(psHeader + '\n' + psBody, 'utf8').toString('base64');
    try {
      const out = await new Promise((resolve, reject) => {
        const psCmd = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $b=[Console]::In.ReadToEnd(); Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b.Trim())))';
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe']
        });
        let stdout = '';
        let stderr = '';
        let totalBytes = 0;
        let settled = false;
        const maxBytes = 4 * 1024 * 1024;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { child.kill(); } catch {}
          reject(new Error('PowerShell execution timed out after 45000ms'));
        }, 45000);
        child.stdout.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes <= maxBytes) stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString('utf8');
        });
        child.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        });
        child.on('close', (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (code !== 0 && !stdout.trim()) {
            return reject(new Error(stderr.trim() || `PowerShell exited with code ${code}`));
          }
          resolve(stdout.trim());
        });
        child.stdin.end(encodedUtf8);
      });
      if (action !== 'read') return reply(out || '{}');
      let mail;
      try { mail = JSON.parse(out); } catch { return reply(clip(out, 24000)); }
      return reply({ ...mail, body: clip(mail.body, 20000) });
    } catch (err) {
      return fail(`Outlook did not answer: ${clip(err.message, 500)}\n` + (action === 'send'
        ? 'Do not send again yet: check action "list" with folder "sent" first, because the email may have gone out.'
        : 'Try once more. If it fails again, tell Moji: "Please open the classic Outlook app on the PC", and carry on with anything that does not need it.'));
    }
  }
  return fail(`There is no tool "${name}". Tools: ${TOOLS.map((t) => t.name).join(', ')}.`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (id === undefined) return; // notification

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'ai-studio-hub', version: '1.0.0' },
          instructions: INSTRUCTIONS
        }
      });
    } else if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    } else if (method === 'tools/call') {
      const result = await handleToolCall(params?.name, params?.arguments).catch((err) =>
        fail(`${params?.name} did not work: ${err?.message || err}. ${HUB_DOWN}`));
      send({ jsonrpc: '2.0', id, result });
    } else if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
    } else {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    send({ jsonrpc: '2.0', id, error: { code: -32000, message: err?.message || String(err) } });
  }
});
