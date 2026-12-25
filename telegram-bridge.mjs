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
const HUB = 'http://127.0.0.1:8799';
const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const LOCK_PORT = cfg.lockPort || 4749;
const save = () => {
  fs.writeFileSync(CONFIG + '.tmp', JSON.stringify(cfg, null, 2));
  fs.renameSync(CONFIG + '.tmp', CONFIG);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), a.join(' ').split(cfg.token).join('<token>'));

async function tg(method, body = {}) {
  const res = await fetch(`https://api.telegram.org/bot${cfg.token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(70000),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`telegram ${method}: ${json.description}`);
  return json.result;
}

async function hub(method, url, body) {
  const res = await fetch(HUB + url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`hub ${res.status}: ${json.error || url}`), { status: res.status });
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
  const res = await fetch(`https://api.telegram.org/file/bot${cfg.token}/${info.file_path}`, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`telegram file download ${res.status}`);
  const base = path.basename(file.file_name || info.file_path).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(-100);
  fs.mkdirSync(INBOX, { recursive: true });
  const target = path.join(INBOX, `${msg.message_id}-${base}`);
  fs.writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  return target;
}

async function handle(update) {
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
  await ensureThread();
  await hub('POST', `/api/bots/${cfg.botId}/messages`, { text, threadId: cfg.threadId, sendId: sendIdFor(update.update_id) });
  await tg('sendChatAction', { chat_id: cfg.ownerId, action: 'typing' });
}

async function incoming() {
  for (;;) {
    try {
      const updates = await tg('getUpdates', { offset: cfg.offset || 0, timeout: 50, allowed_updates: ['message'] });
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

// Only one copy may poll Telegram.
net.createServer()
  .once('error', () => process.exit(0))
  .listen(LOCK_PORT, '127.0.0.1', () => {
    log('telegram relay running');
    incoming();
    outgoing();
    browserAlerts();
  });
