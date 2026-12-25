// Made-up chats and a stand-in for the engine, for the loose-ends tests.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createLooseEnds } from '../loose-ends.mjs';

export const H = 3600e3;
export const DAY = 24 * H;
export const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c)).on('end', async () => {
      const [status, data] = await handler(req, chunks.length ? JSON.parse(Buffer.concat(chunks)) : null);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    });
  }).listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
});

export function messagesDb(dir) {
  const db = new DatabaseSync(path.join(dir, 'messages.db'));
  db.exec('create table messages(thread_id text not null, id text not null, at integer not null, role text not null, kind text not null, text text, json text not null, search_text text, primary key(thread_id, id)); create index messages_thread_at on messages(thread_id, at)');
  let n = 0;
  const add = (thread, at, role, kind, text, json = {}) => db.prepare('insert into messages(thread_id, id, at, role, kind, text, json) values(?,?,?,?,?,?,?)').run(thread, `m${++n}`, at, role, kind, text, JSON.stringify(json));
  return {
    db,
    add,
    ask: (thread, at, text) => add(thread, at, 'user', 'text', text, { sendId: `s${n}` }),
    say: (thread, at, text, ok = true) => { add(thread, at, 'bot', 'text', text, { turnTerminal: true, turnSucceeded: ok }); add(thread, at + 1, 'bot', 'digest', '', { turnSucceeded: ok }); }
  };
}

/** A clock that can be moved, a fake engine, and the real loose-ends module on top of them. */
export async function setup(startAt) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loose-'));
  const w = { dir, now: startAt, chats: messagesDb(dir), bots: [{ id: 'bot-1', name: 'Comet', tasks: [] }], alerts: [], reminders: [], posts: [], acked: [], told: [], engineDown: false };
  const engine = await listen((req, body) => {
    if (w.engineDown) return [503, { error: 'starting' }];
    if (req.method === 'POST') {
      const [, bot] = /^\/api\/bots\/([^/]+)\/messages$/.exec(req.url);
      if (w.posts.some((p) => p.sendId === body.sendId)) return [200, { ok: true }];
      w.posts.push({ bot, ...body });
      w.chats.add(body.threadId, w.now, 'user', 'text', body.text, { sendId: body.sendId });
      return [200, { ok: true }];
    }
    return [200, { bots: w.bots }];
  });
  w.chat = (id, title = id, extra = {}) => { w.bots[0].tasks.push({ threadId: id, title, ...extra }); return id; };
  w.create = () => {
    w.loose = createLooseEnds({
      ombPort: engine.port, dataDir: dir, file: path.join(dir, 'loose-ends.json'), gatewayUrl: 'https://hub.example', clock: () => w.now,
      sendToBot: async (botId, threadId, text, sendId = `test-send-${w.posts.length}-0000`) => {
        const res = await fetch(`http://127.0.0.1:${engine.port}/api/bots/${botId}/messages`, { method: 'POST', body: JSON.stringify({ text, threadId, sendId }) });
        if (!res.ok) throw Object.assign(new Error('refused'), { status: res.status });
      },
      attention: {
        list: () => ({ lastRun: { at: 'x' }, items: w.alerts.filter((a) => !w.acked.includes(a.key)) }),
        ack: (keys) => w.acked.push(...keys), told: (keys) => w.told.push(...keys)
      },
      reminders: { load: () => structuredClone(w.reminders), save: (list) => { w.reminders = list; } }
    });
    return w.loose;
  };
  w.create();
  /** What Telegram would get now; takes it unless told otherwise. */
  w.poll = async (accept = true) => {
    const notes = await w.loose.outbox();
    if (accept) for (const n of notes) await w.loose.act('told', { id: n.id });
    return notes;
  };
  w.close = () => { engine.server.closeAllConnections(); engine.server.close(); w.chats.db.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return w;
}

export const buttons = (note) => note.buttons.flat().map((b) => b.text);
export const data = (note, text) => note.buttons.flat().find((b) => b.text.startsWith(text)).callback_data.split(':');
