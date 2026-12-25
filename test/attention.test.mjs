import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attention-'));
Object.assign(process.env, { AI_STUDIO_HUB_DATA_DIR: dir, AI_STUDIO_HUB_OMB_DATA_DIR: path.join(dir, 'omb') });
const { H, DAY, listen, messagesDb } = await import('./loose-ends-fixture.mjs');
const { startWatchdog, runWatchdogOnce, getAttention, acknowledgeAttention } = await import('../hub-watchdog.mjs');

const omb = path.join(dir, 'omb');
const chats = messagesDb(omb);
const jobs = new DatabaseSync(path.join(omb, 'runtime.db'));
jobs.exec('create table assignments(id text primary key, status text, assignee_bot_id text, assignee_thread_id text, created_at integer, finished_at integer, json text)');
const job = (id, status, created, finished, json = {}, thread = id) => jobs.prepare('insert into assignments values(?,?,?,?,?,?,?)').run(id, status, 'bot-1', thread, created, finished, JSON.stringify(json));
const T0 = Date.now();
let now = T0;
let needsYou = [];
let needsYouWorks = true;
let allowancesWork = true;
let duringRun = () => {};
const bots = [{ id: 'bot-1', name: 'Comet', tasks: [{ threadId: 'work', title: 'Read the notes' }, { threadId: 'inbox', title: 'Inbox' }] }];
const { server, port } = await listen((req) => {
  if (req.url === '/api/bots') return [200, { bots }];
  if (req.url === '/api/needs-you') { duringRun(); return needsYouWorks ? [200, { items: needsYou }] : [500, {}]; }
  return allowancesWork ? [200, { accounts: [] }] : [500, {}];
});
fs.writeFileSync(path.join(dir, 'watchdog-config.json'), JSON.stringify({ enabled: false, quotaGuard: false }));
startWatchdog({ hubPort: port, ombPort: port });
const realNow = Date.now;
Date.now = () => now;
test.after(() => { Date.now = realNow; server.closeAllConnections(); server.close(); chats.db.close(); jobs.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const look = async () => { const r = await runWatchdogOnce(); return { ...r, keys: getAttention().items.map((i) => i.key).sort() }; };

test('a run\'s age counts from when it started, not from when it was queued', async () => {
  job('young', 'running', T0 - 5 * H, null, { startedAt: T0 - 60e3 });
  job('old', 'running', T0 - 9 * H, null, { startedAt: T0 - 3 * H });
  job('waits', 'waiting', T0 - 9 * H, null, { lastActivityAt: T0 - 8 * H });
  job('forgotten', 'queued', T0 - 40 * H, null, {});
  assert.deepEqual((await look()).keys, ['stuck:forgotten', 'stuck:old']);
  const title = Object.fromEntries(getAttention().items.map((i) => [i.key, i.title]));
  assert.equal(title['stuck:old'], 'Comet has been working for 3h without finishing');
  assert.equal(title['stuck:forgotten'], 'Comet has been waiting for 40h without finishing');
  jobs.exec('delete from assignments');
  assert.deepEqual((await look()).keys, []);
});

test('failures stay until answered or dismissed, even without the allowances', async () => {
  allowancesWork = false;
  job('f1', 'failed', T0 - 2 * H, T0 - H, { origin: { quote: 'read the notes' } }, 'work');
  job('f2', 'failed', T0 - 2 * H, T0 - H);
  job('f3', 'failed', T0 - 2 * H, T0 - H);
  const report = 'x\nComet\'s run in its thread #Read the notes failed: "it broke". Decide: call retry_thread with bot_id "bot-1" and thread_id "work" to resume';
  chats.add('inbox', T0 - H, 'user', 'text', `[From OpenMausBot · incident report] ${report}`, {});
  const first = await look();
  assert.match(first.error, /allowances/);
  assert.equal(first.keys.length, 4);
  const incident = getAttention().items.find((i) => i.kind === 'run-failed');
  assert.equal(incident.threadId, 'work', 'points at the chat that failed');

  now = T0 + 5 * DAY;
  assert.equal((await look()).keys.length, 4);
  acknowledgeAttention(['failed:f2']);
  chats.ask('work', now, 'try again'); // answers f1 and the incident
  now += 60e3;
  assert.deepEqual((await look()).keys, ['failed:f3']);
  job('f3b', 'completed', now, now + 1, {}, 'f3');
  now += 60e3;
  assert.deepEqual((await look()).keys, []);
  assert.deepEqual((await look()).keys, [], 'and they do not come back');
  jobs.exec('delete from assignments');
  chats.db.exec('delete from messages');
  now = T0;
  allowancesWork = true;
});

test('a routine that works again settles its earlier failures', async () => {
  const ledger = path.join(omb, 'routines.ledger.jsonl');
  const run = (state, dueAt) => fs.appendFileSync(ledger, `${JSON.stringify({ o: { routineId: 'r1', state, dueAt } })}\n`);
  run('ran', T0 - 3 * H);
  run('failed', T0 - 2 * H);
  assert.deepEqual((await look()).keys, [`routine:r1:${T0 - 2 * H}:failed`]);
  run('ran', T0 - H);
  assert.deepEqual((await look()).keys, []);
});

test('questions survive a failed look, and what was dismissed during one stays dismissed', async () => {
  needsYou = [{ id: 'q1', botId: 'bot-1', threadId: 'work', at: T0 - H, text: 'Which one?' }, { id: 'q2', botId: 'bot-1', threadId: 'inbox', at: T0 - H, text: 'And this?' }];
  assert.deepEqual((await look()).keys, ['needs:q1', 'needs:q2']);
  acknowledgeAttention(['needs:q1'], 'notifiedAt');
  needsYouWorks = false;
  assert.deepEqual((await look()).keys, ['needs:q1', 'needs:q2']);
  needsYouWorks = true;
  await look();
  assert.deepEqual(getAttention({ unnotified: true }).items.map((i) => i.key), ['needs:q2'], 'not announced a second time');
  assert.deepEqual(getAttention({ unnotified: true, viaTelegram: true }).items, []);
  duringRun = () => acknowledgeAttention(['needs:q2']);
  assert.deepEqual((await look()).keys, ['needs:q1']);
  duringRun = () => {};
  needsYou = [];
  assert.deepEqual((await look()).keys, []);
});
