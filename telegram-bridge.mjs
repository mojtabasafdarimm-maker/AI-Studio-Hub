// Telegram <-> AI Hub relay. Only the paired Telegram account is accepted.
// Secrets and state live outside the repo: %LOCALAPPDATA%\AIStudioHub\telegram\config.json
// Started and kept alive by hub-keepalive.ps1.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { createHash } from 'node:crypto';

// Optional first argument names another relay, e.g. "khadang" uses ...\AIStudioHub\telegram-khadang\config.json
const NAME = process.argv[2];
const DIR = path.join(process.env.LOCALAPPDATA, 'AIStudioHub', NAME ? `telegram-${NAME}` : 'telegram');
const CONFIG = path.join(DIR, 'config.json');
const INBOX = path.join(DIR, 'inbox');
const API = process.env.TELEGRAM_API || 'https://api.telegram.org'; // another address only for tests
const HUB = `http://127.0.0.1:${process.env.OMB_PORT || 8799}`;
const STUDIO = `http://127.0.0.1:${process.env.HUB_PORT || 4747}`;
const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const LOCK_PORT = cfg.lockPort || 4749;
const save = () => {
  fs.writeFileSync(CONFIG + '.tmp', JSON.stringify(cfg, null, 2));
  fs.renameSync(CONFIG + '.tmp', CONFIG);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let telegramOkAt = 0;
const log = (...a) => console.log(new Date().toISOString(), a.join(' ').split(cfg.token).join('<token>'));

async function tg(method, body = {}) {
  const res = await fetch(`${API}/bot${cfg.token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(70000),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`telegram ${method}: ${json.description}`);
  telegramOkAt = Date.now();
  return json.result;
}

async function hub(method, url, body, base = HUB) {
  const res = await fetch(base + url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`hub ${res.status}: ${json.error || url}`), { status: res.status, reason: json.error });
  return json;
}

const say = async (text) => {
  for (let i = 0; i < text.length; i += 4000) {
    await tg('sendMessage', { chat_id: cfg.ownerId, text: text.slice(i, i + 4000) });
  }
};

async function task() {
  const data = await hub('GET', '/api/bots');
  const bot = (data.bots || data).find((b) => b.id === cfg.botId);
  if (!bot) throw new Error('bot not found');
  return (bot.tasks || []).find((t) => t.threadId === cfg.threadId);
}

async function ensureThread() {
  if (cfg.threadId && (await task())) return;
  const made = await hub('POST', `/api/bots/${cfg.botId}/tasks`, { title: 'Telegram', select: false });
  const threadId = made.task?.threadId || made.threadId;
  if (!threadId) throw new Error('could not create the Telegram chat');
  cfg.threadId = threadId;
  cfg.since = Date.now();
  cfg.sent = [];
  save();
}

const sendIdFor = (updateId) => {
  const h = createHash('sha256').update(`telegram-${cfg.botId}-${updateId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

async function saveFile(msg) {
  const file = msg.document || msg.voice || msg.audio || msg.video || msg.video_note || msg.photo?.at(-1);
  if (!file) return null;
  if (file.file_size > 20 * 1024 * 1024) {
    await say('That file is over 20 MB, which Telegram does not let me download. Put it in Google Drive and send me its name.');
    return null;
  }
  const info = await tg('getFile', { file_id: file.file_id });
  const res = await fetch(`${API}/file/bot${cfg.token}/${info.file_path}`, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`telegram file download ${res.status}`);
  const base = path.basename(file.file_name || info.file_path).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(-100);
  fs.mkdirSync(INBOX, { recursive: true });
  const target = path.join(INBOX, `${msg.message_id}-${base}`);
  fs.writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  return target;
}

async function handle(update) {
  if (update.callback_query) return pressed(update.callback_query);
  const msg = update.message;
  if (!msg || msg.chat.type !== 'private') return;
  if (!cfg.ownerId) {
    if (msg.text !== `/start ${cfg.pairCode}`) return;
    cfg.ownerId = msg.from.id;
    delete cfg.pairCode;
    save();
    await say('Connected. Send me text, photos or files and I will pass them to AI Hub.');
    return;
  }
  if (msg.from.id !== cfg.ownerId) return;
  if (msg.text?.startsWith('/start')) return say('Already connected. Just type your message.');
  const saved = await saveFile(msg);
  let text = (msg.text || msg.caption || '').trim();
  if (saved) text = `${text}\n\nFile sent from Telegram, saved at: ${saved}`.trim();
  if (!text) return;
  const note = noteFor(msg.reply_to_message);
  if (note?.item) {
    const { text: said } = await hub('POST', '/api/hub/loose-ends/answer', { id: note.item, text, sendId: sendIdFor(update.update_id) }, STUDIO);
    return say(said);
  }
  if (note?.list) return say('Tap the one you mean first, then reply to that message.');
  await ensureThread();
  await hub('POST', `/api/bots/${cfg.botId}/messages`, { text, threadId: cfg.threadId, sendId: sendIdFor(update.update_id) });
  await tg('sendChatAction', { chat_id: cfg.ownerId, action: 'typing' });
}

async function incoming() {
  for (;;) {
    try {
      const updates = await tg('getUpdates', { offset: cfg.offset || 0, timeout: 50, allowed_updates: ['message', 'callback_query'] });
      for (const update of updates) {
        try {
          await handle(update);
        } catch (e) {
          // Hub down or restarting: keep the message and try again. Refusals are reported and skipped.
          if (!(e.status >= 400 && e.status < 500)) throw e;
          await say(`I could not pass that on: ${e.message}`);
        }
        cfg.offset = update.update_id + 1;
        save();
      }
    } catch (e) {
      log(e.message);
      await sleep(5000);
    }
  }
}

async function outgoing() {
  for (;;) {
    await sleep(3000);
    try {
      if (!cfg.ownerId || !cfg.threadId) continue;
      const current = await task();
      if (!current) continue;
      const { messages = [] } = await hub('GET', `/api/threads/${cfg.threadId}/messages?limit=100`);
      const sent = new Set(cfg.sent || []);
      for (const [i, m] of messages.entries()) {
        if (m.role !== 'bot' || m.at < cfg.since || sent.has(m.id)) continue;
        // The newest line of a running turn may still be growing.
        if (current.busy && i === messages.length - 1 && m.kind === 'text') continue;
        let out = '';
        if (m.kind === 'text' || m.kind === 'error') out = (m.text || '').trim();
        else if (m.card?.requestId && !m.card.answered && !m.card.dismissed) {
          out = `Waiting for you in the Hub (chat "Telegram"): ${m.card.title || ''} ${m.card.subtitle || ''}`.trim();
        }
        if (!out) continue;
        await say(out);
        cfg.sent = [...(cfg.sent || []), m.id].slice(-300);
        save();
      }
      if (current.busy) await tg('sendChatAction', { chat_id: cfg.ownerId, action: 'typing' });
    } catch (e) {
      log(e.message);
      await sleep(5000);
    }
  }
}

// A bot in any chat is waiting for a step in the browser: say so here at once, with a link that
// opens that page, and once more shortly before the bot gives up. See browser-help.mjs.
const HELP_REMIND_MS = 10 * 60e3;
async function browserAlerts() {
  // With two relays, only the main one sends these.
  const main = path.join(process.env.LOCALAPPDATA, 'AIStudioHub', 'telegram', 'config.json');
  if (cfg.browserAlerts === false || (NAME && fs.existsSync(main))) return;
  for (;;) {
    await sleep(10000);
    try {
      if (!cfg.ownerId) continue;
      const res = await fetch('http://127.0.0.1:4747/api/hub/browser-help', { signal: AbortSignal.timeout(20000) });
      if (!res.ok) continue;
      const { requests = [], gatewayUrl } = await res.json();
      for (const r of requests) {
        if (r.status !== 'waiting') continue;
        const last = r.expiresAt && r.expiresAt - Date.now() < HELP_REMIND_MS;
        const key = `${r.id}${last ? ':last' : ''}`;
        const told = cfg.helpSent || [];
        if (told.includes(key)) continue;
        const until = r.expiresAt ? new Date(r.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
        const where = r.inLite ? `${gatewayUrl}/lite?help=${encodeURIComponent(r.id)}` : gatewayUrl;
        await say(`${last ? 'Still waiting: ' : ''}${r.bot} needs you: ${r.text}\n${until ? `It waits until ${until}.\n` : ''}${where}`);
        // The last call also covers the first one, for a request found late.
        cfg.helpSent = [...told, key, ...(last ? [r.id] : [])].slice(-200);
        save();
      }
    } catch (e) {
      log(e.message);
    }
  }
}

// Unfinished chats, failures and reminders. The Hub decides what to say and when (loose-ends.mjs);
// here it is only sent, and the Hub is told once Telegram has taken it.
async function sendNote(m) {
  const sent = await tg('sendMessage', {
    chat_id: cfg.ownerId, text: m.text, link_preview_options: { is_disabled: true },
    ...(m.buttons?.length ? { reply_markup: { inline_keyboard: m.buttons } } : {}),
  });
  // Saved at once: after a restart this note is reported, not sent again.
  cfg.notes = [...(cfg.notes || []), { id: m.id, item: m.item, messageId: sent.message_id }].slice(-300);
  save();
}

/** The note a message replies to. Its own buttons say so too, should the list above have missed it. */
function noteFor(msg) {
  if (!msg) return null;
  const note = (cfg.notes || []).find((n) => n.messageId === msg.message_id);
  const data = (msg.reply_markup?.inline_keyboard || []).flat().map((b) => b.callback_data || '');
  return {
    item: note?.item || data.map((d) => /^l:drop:(.+)$/.exec(d)?.[1]).find(Boolean),
    list: data.some((d) => d.startsWith('l:show:')) || /^(first|now|week):/.test(note?.id || ''),
  };
}

async function pressed(q) {
  if (!cfg.ownerId || q.from.id !== cfg.ownerId) return;
  const [, step, id] = /^l:([a-z-]+):(.+)$/.exec(q.data || '') || [];
  if (!step) return;
  let done = {};
  let error = '';
  try {
    done = await hub('POST', `/api/hub/loose-ends/${step}`, { id }, STUDIO);
  } catch (e) {
    log(e.message);
    error = e.status >= 400 && e.status < 500 ? e.reason : 'The Hub did not answer. Try again in a minute.';
  }
  await tg('answerCallbackQuery', { callback_query_id: q.id, text: (error || done.text || '').slice(0, 200) }).catch((e) => log(e.message));
  for (const m of done.messages || []) await sendNote(m);
  if (error || !done.text || !q.message?.text) return;
  // Say what happened in the message itself and take away the buttons that no longer do anything.
  const left = (q.message.reply_markup?.inline_keyboard || [])
    .map((row) => row.filter((b) => !b.callback_data?.endsWith(`:${id}`))).filter((row) => row.length);
  await tg('editMessageText', {
    chat_id: cfg.ownerId, message_id: q.message.message_id, text: `${q.message.text}\n\n→ ${done.text}`.slice(-4096),
    link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: left },
  }).catch((e) => log(e.message));
}

async function looseEnds() {
  // With two relays, only the main one sends these.
  const main = path.join(process.env.LOCALAPPDATA, 'AIStudioHub', 'telegram', 'config.json');
  if (cfg.looseEnds === false || (NAME && fs.existsSync(main))) return;
  const refused = new Map(); // note -> how often Telegram said no, and when to try again
  for (;;) {
    await sleep(Number(process.env.RELAY_POLL_MS) || 20000);
    try {
      // While Telegram is out of reach, the Hub must not think it is being told anything.
      if (!cfg.ownerId || Date.now() - telegramOkAt > 5 * 60e3) continue;
      const { messages = [] } = await hub('GET', '/api/hub/loose-ends/outbox', undefined, STUDIO);
      for (const m of messages) {
        const no = refused.get(m.id);
        if (no && Date.now() < no.until) continue;
        // An answer in the "Telegram" chat arrives by itself (see outgoing).
        const mirrored = m.id.startsWith('back:') && m.threadId === cfg.threadId;
        if (!mirrored && !(cfg.notes || []).some((n) => n.id === m.id)) {
          try {
            await sendNote(m);
          } catch (e) {
            const times = (no?.times || 0) + 1;
            refused.set(m.id, { times, until: Date.now() + Math.min(60, 2 ** (times - 1)) * 60e3 });
            log(e.message);
            continue;
          }
        }
        await hub('POST', '/api/hub/loose-ends/told', { id: m.id }, STUDIO);
      }
    } catch (e) {
      log(e.message);
    }
  }
}

// Only one copy may poll Telegram.
net.createServer()
  .once('error', () => process.exit(0))
  .listen(LOCK_PORT, '127.0.0.1', () => {
    log('telegram relay running');
    incoming();
    outgoing();
    browserAlerts();
    looseEnds();
  });
