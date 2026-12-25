// Runs the real telegram-bridge.mjs against a stand-in for Telegram on this PC. Nothing leaves it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
process.env.TZ = 'America/Toronto';
const { H, DAY, listen, setup, data } = await import('./loose-ends-fixture.mjs');

const OWNER = 42;
const BRIDGE = fileURLToPath(new URL('../telegram-bridge.mjs', import.meta.url));
const until = async (what, check, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) { const v = await check(); if (v) return v; }
  assert.fail(`timed out: ${what}`);
};

async function start(t, startAt) {
  const w = await setup(startAt);
  const tg = { sent: [], edits: [], toasts: [], updates: [], refuse: null, tries: 0 };
  let nextId = 100;
  let nextUpdate = 1;
  const telegram = await listen(async (req, body) => {
    const method = req.url.split('/').at(-1);
    const ok = (result) => [200, { ok: true, result }];
    if (method === 'getUpdates') {
      assert.deepEqual(body.allowed_updates, ['message', 'callback_query']);
      const got = tg.updates.filter((u) => u.update_id >= body.offset);
      if (!got.length) await new Promise((r) => setTimeout(r, 50));
      return ok(got);
    }
    if (method === 'sendMessage') {
      tg.tries++;
      if (tg.refuse?.(body)) return [400, { ok: false, description: 'Bad Request: made up' }];
      const m = { message_id: nextId++, text: body.text, reply_markup: body.reply_markup, chat: { id: OWNER, type: 'private' } };
      tg.sent.push(m);
      return ok(m);
    }
    if (method === 'answerCallbackQuery') tg.toasts.push(body.text);
    if (method === 'editMessageText') tg.edits.push(body);
    return ok(true);
  });
  tg.press = (message, callback, from = OWNER) => tg.updates.push({ update_id: nextUpdate++, callback_query: { id: 'q', from: { id: from }, data: callback, message } });
  tg.type = (text, reply, from = OWNER) => tg.updates.push({ update_id: nextUpdate++, message: { message_id: nextId++, from: { id: from }, chat: { id: from, type: 'private' }, text, reply_to_message: reply } });

  const hubSays = { down: false, tellFails: 0 };
  const hub = await listen(async (req, body) => {
    const step = req.url.replace('/api/hub/loose-ends/', '');
    if (hubSays.down) return [502, { error: 'down' }];
    if (step === 'told' && hubSays.tellFails > 0) { hubSays.tellFails--; return [502, { error: 'restarting' }]; }
    try {
      return step === 'outbox' ? [200, { ok: true, messages: await w.loose.outbox() }] : [200, await w.loose.act(step, body)];
    } catch (e) { return [e.status || 502, { error: e.message }]; }
  });

  const dir = path.join(w.dir, 'AIStudioHub', 'telegram');
  const config = path.join(dir, 'config.json');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ token: 'made-up', ownerId: OWNER, botId: 'bot-1', threadId: 'tg', since: 0, browserAlerts: false, lockPort: 20000 + process.pid % 20000 + Math.floor(Math.random() * 20000) }));
  let child;
  const run = () => {
    child = spawn(process.execPath, [BRIDGE], {
      env: { ...process.env, LOCALAPPDATA: w.dir, TELEGRAM_API: `http://127.0.0.1:${telegram.port}`, HUB_PORT: String(hub.port), OMB_PORT: '1', RELAY_POLL_MS: '60', NODE_NO_WARNINGS: '1' },
      stdio: process.env.SHOW_RELAY ? 'inherit' : 'ignore'
    });
  };
  const stop = () => new Promise((r) => { child.once('exit', r); child.kill(); });
  run();
  t.after(async () => { await stop(); for (const s of [telegram, hub]) { s.server.closeAllConnections(); s.server.close(); } w.close(); });
  return { w, tg, hubSays, config: () => JSON.parse(fs.readFileSync(config, 'utf8')), setConfig: (c) => fs.writeFileSync(config, JSON.stringify(c)), restart: async (between) => { await stop(); await between?.(); run(); } };
}

const SIX = new Date(2030, 0, 15, 18, 5).getTime();
const unfinished = (w, id, title) => { w.chats.ask(w.chat(id, title), w.now - 2 * DAY, 'make the plan'); w.chats.say(id, w.now - 2 * DAY + H, 'Which day do you want?'); };
const settle = () => new Promise((r) => setTimeout(r, 300));

test('buttons and answers from Telegram reach the right chat, and only from the owner', async (t) => {
  const { w, tg } = await start(t, SIX);
  unfinished(w, 'a', 'Garden plan');
  const note = await until('the note', () => tg.sent[0]);
  assert.equal(note.text, 'Unfinished: "Garden plan" (Comet, 2 days ago). It asked: "Which day do you want?"\nReply to this message to answer, or:');
  assert.deepEqual(note.reply_markup.inline_keyboard.map((r) => r.map((b) => b.text)), [['Finish it', 'Tomorrow'], ['Drop it', 'Open']]);
  for (const b of note.reply_markup.inline_keyboard.flat()) if (b.callback_data) assert.ok(Buffer.byteLength(b.callback_data) <= 64);

  const finish = data({ buttons: note.reply_markup.inline_keyboard }, 'Finish it').join(':');
  tg.press(note, finish, 666);
  tg.type('Buy it all', note, 666);
  await settle();
  assert.deepEqual([w.posts, tg.edits, tg.toasts, tg.sent.length], [[], [], [], 1], 'someone else gets nothing, not even an answer');

  tg.type('Friday', note);
  await until('the answer', () => w.posts[0]);
  assert.deepEqual([w.posts[0].threadId, w.posts[0].text], ['a', 'Friday']);
  await until('the confirmation', () => tg.sent.some((m) => m.text === 'Passed on to Comet. Its answer will come to Telegram.'));

  w.chats.say('a', w.now + 1000, 'Friday it is. Morning or evening?');
  w.now += 60e3;
  const back = await until('the bot\'s reply', () => tg.sent.find((m) => m.text.startsWith('Comet on "Garden plan"')));
  tg.type('Morning', back);
  await until('the second answer', () => w.posts[1]?.text === 'Morning');
});

test('pressing a button says what happened and takes the buttons away', async (t) => {
  const { w, tg, hubSays } = await start(t, SIX);
  unfinished(w, 'a', 'Garden plan');
  const note = await until('the note', () => tg.sent[0]);
  const drop = data({ buttons: note.reply_markup.inline_keyboard }, 'Drop it').join(':');
  hubSays.down = true;
  tg.press(note, drop);
  await until('the toast', () => tg.toasts[0]);
  assert.equal(tg.toasts[0], 'The Hub did not answer. Try again in a minute.');
  assert.deepEqual(tg.edits, []);
  hubSays.down = false;
  tg.press(note, drop);
  const edit = await until('the edit', () => tg.edits[0]);
  assert.match(edit.text, /or:\n\n→ Dropped\. The chat is still in the Hub\.$/);
  assert.deepEqual(edit.reply_markup.inline_keyboard.flat().map((b) => b.text), ['Open']);
  tg.press(note, drop);
  await until('the second toast', () => tg.toasts.includes('That is already dealt with.'));
});

test('the first summary opens one item at a time', async (t) => {
  const { w, tg } = await start(t, SIX);
  await until('the relay', () => w.loose.telegramOn());
  await settle();
  tg.sent.length = 0;
  for (let i = 0; i < 5; i++) unfinished(w, `c${i}`, `Plan ${i}`);
  // A fresh ledger, as on the very first day.
  fs.rmSync(path.join(w.dir, 'loose-ends.json'), { force: true });
  w.create();
  const note = await until('the summary', () => tg.sent.find((m) => m.text.startsWith('Unfinished work')));
  await settle();
  assert.equal(tg.sent.length, 1);
  tg.type('the second', note);
  await until('a hint', () => tg.sent.some((m) => m.text === 'Tap the one you mean first, then reply to that message.'));
  tg.press(note, note.reply_markup.inline_keyboard[1][0].callback_data);
  const card = await until('one item', () => tg.sent.find((m) => m.text.startsWith('Unfinished: ')));
  tg.type('Friday', card);
  await until('the answer', () => w.posts[0]?.text === 'Friday');
  tg.press(note, note.reply_markup.inline_keyboard[3][1].callback_data);
  const edit = await until('the edit', () => tg.edits[0]);
  assert.match(edit.text, /→ Dropped 2\./);
  assert.equal(edit.reply_markup.inline_keyboard.length, 3, 'the three on top keep their buttons');
});

test('a message Telegram refuses is not counted as told, and does not hold up the others', async (t) => {
  const { w, tg, restart } = await start(t, SIX);
  await until('the relay', () => w.loose.telegramOn());
  await settle();
  tg.refuse = (b) => /Job 1/.test(b.text);
  for (const n of [1, 2]) w.alerts.push({ key: `failed:${n}`, kind: 'failed', botId: 'bot-1', threadId: w.chat(`h${n}`, `Job ${n}`), at: w.now, detail: '' });
  await until('the other one', () => tg.sent.some((m) => /Job 2/.test(m.text)));
  await settle();
  assert.deepEqual(w.told, ['failed:2']);
  assert.equal(tg.tries, 2, 'it is not tried again and again');
  tg.refuse = null;
  await restart();
  await until('the refused one', () => tg.sent.some((m) => /Job 1/.test(m.text)));
  await until('told', () => w.told.includes('failed:1'));
});

test('a restart between sending and reporting neither repeats nor loses a message', async (t) => {
  const { w, tg, hubSays, config, setConfig, restart } = await start(t, SIX);
  await until('the relay', () => w.loose.telegramOn());
  await settle();
  hubSays.tellFails = 1e6;
  w.reminders = [{ id: 'rem_1', title: 'Water the plants', dueAt: new Date(w.now - 1000).toISOString() }];
  await until('the reminder', () => tg.sent.length);
  await settle();
  await restart(() => { hubSays.tellFails = 0; w.create(); });
  await until('told', () => w.reminders[0].notified);
  await settle();
  assert.equal(tg.sent.length, 1);

  // Killed before it could even save what it sent: it comes twice, but the first copy still works.
  unfinished(w, 'a', 'Garden plan');
  w.alerts.push({ key: 'needs:1', kind: 'needs-you', botId: 'bot-1', threadId: 'a', at: w.now - DAY, detail: 'Which day do you want?' });
  hubSays.tellFails = 1e6;
  const first = await until('the note', () => tg.sent.find((m) => /Garden plan/.test(m.text)));
  await restart(() => { hubSays.tellFails = 0; setConfig({ ...config(), notes: [] }); });
  await until('told', () => w.told.includes('needs:1'));
  await settle();
  assert.equal(tg.sent.filter((m) => /Garden plan/.test(m.text)).length, 2);
  tg.type('Friday', first);
  await until('the answer', () => w.posts[0]?.threadId === 'a');
});
