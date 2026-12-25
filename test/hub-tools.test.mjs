// The tools every bot gets from the Hub, called the way a bot calls them, on made-up chats and accounts.
// node --test test/hub-tools.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { DatabaseSync } from 'node:sqlite';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-tools-test-'));
const account = (n, extra = {}) => ({
  instanceId: `acct-${n}`, displayName: `Account ${n}`, driver: 'codex', email: `a${n}@example.com`, authenticated: true, hubAllowed: true,
  statusLabel: 'Plenty Left', routingScore: 50, availableModels: Array.from({ length: 14 }, (_, i) => ({ id: `model-${i}`, label: `Model number ${i}` })),
  fiveHour: { label: '5-hour', remainingPercent: 70.4, usedPercent: 29.6, resetsAt: '2027-01-01T10:00:00.000Z', resetsInHuman: '2h 5m', resetsAtEastern: 'Jan 1, 5:00 AM ET', hoursUntilReset: 2.08, modelsIncluded: Array.from({ length: 14 }, (_, i) => `Model number ${i}`) },
  weekly: { label: 'Weekly', remainingPercent: 40, usedPercent: 60, resetsInHuman: '3d 2h', resetsAtEastern: 'Jan 4, 9:00 AM ET', hoursUntilReset: 74 },
  models: [{ name: 'Big model', windows: [{ label: 'Weekly', remainingPercent: 12, resetsInHuman: '3d 2h', resetsAtEastern: 'Jan 4, 9:00 AM ET' }] }],
  assignedBots: [{ id: `b${n}`, name: `Bot ${n}`, model: 'model-1' }], ...extra
});
const allowances = { ok: true, fetchedAt: '2027-01-01T08:00:00Z', routingAdvice: { summary: 'Best right now: Account 1.' },
  accounts: [account(1), account(2, { hubAllowed: false }), ...Array.from({ length: 6 }, (_, i) => account(i + 3))],
  disconnected: [account(9, { authenticated: false })] };
const switched = [];
let hubUp = true;
const hub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    if (!hubUp) return req.socket.destroy();
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/api/hub/allowances')) return res.end(JSON.stringify(allowances));
    const b = JSON.parse(body);
    if (b.botName !== 'Bot 1') { res.statusCode = 404; return res.end(JSON.stringify({ error: `Bot not found: ${b.botName}` })); }
    switched.push(b);
    res.end(JSON.stringify({ ok: true, bot: { name: b.botName }, account: { displayName: b.account }, modelSelection: { model: b.model } }));
  });
});
await new Promise((r) => hub.listen(0, '127.0.0.1', r));

// Two made-up Antigravity chats, one with an enormous message.
const agy = path.join(home, '.gemini', 'antigravity');
fs.mkdirSync(agy, { recursive: true });
const db = new DatabaseSync(path.join(agy, 'conversation_summaries.db'));
db.exec('create table conversation_summaries (conversation_id text, title text, preview text, step_count integer, last_modified_time text, workspace_uris text, nesting_depth integer)');
const chat = (id, title, hoursAgo, msgs) => {
  const logs = path.join(agy, 'brain', id, '.system_generated', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  fs.writeFileSync(path.join(logs, 'transcript.jsonl'), msgs.map(([role, content]) => JSON.stringify({ type: role === 'user' ? 'USER_INPUT' : 'PLANNER_RESPONSE', content })).join('\n'));
  db.prepare('insert into conversation_summaries values (?,?,?,?,?,?,0)').run(id, title, '', msgs.length, new Date(Date.now() - hoursAgo * 3600e3).toISOString(), '[]');
};
chat('big', 'Heat pump model', 5, [...Array.from({ length: 12 }, (_, i) => ['user', `old ${i} ${'x'.repeat(9000)}`]), ['bot', `log ${'y'.repeat(90000)} the very end`], ['user', 'now plot the results']]);
chat('fa', 'Notes', 90, [['user', 'مقاله درباره پمپ حرارتی را خلاصه کن'], ['bot', 'انجام شد']]);
db.close();

const child = spawn(process.execPath, [new URL('../hub-mcp.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')], {
  env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: home, AI_STUDIO_HUB_DATA_DIR: path.join(home, 'hub'), AI_STUDIO_HUB_OMB_DATA_DIR: path.join(home, 'omb'), HUB_PORT: String(hub.address().port), OMB_PORT: '9', NODE_NO_WARNINGS: '1' },
  stdio: ['pipe', 'pipe', 'inherit']
});
after(() => { child.kill(); hub.close(); hub.closeAllConnections(); fs.rmSync(home, { recursive: true, force: true }); });
const waiting = new Map();
readline.createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); });
let n = 0;
const rpc = (method, params) => new Promise((resolve) => { waiting.set(++n, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
const call = async (name, args = {}) => {
  const { result } = await rpc('tools/call', { name, arguments: args });
  return { text: result.content[0].text, error: Boolean(result.isError) };
};

test('every tool has a clear, short description', async () => {
  const init = (await rpc('initialize', {})).result;
  assert.match(init.instructions, /hub_attention/);
  const { tools } = (await rpc('tools/list')).result;
  assert.ok(tools.length >= 12);
  for (const t of tools) assert.ok(t.description.length > 40 && t.description.length < 800, `${t.name}: ${t.description.length}`);
});

test('quota answers are short, and the details list what a switch needs', async () => {
  const quick = await call('hub_quota_status', { refresh: false });
  assert.match(quick.text, /Account 1: 5-hour 70% left \(resets in 2h 5m/);
  assert.match(quick.text, /Account 2.*turned off by Moji/);
  assert.match(quick.text, /Account 9.*sign in again/);
  assert.ok(quick.text.length < 1800, String(quick.text.length));
  const full = JSON.parse((await call('hub_account_allowances', { refresh: false })).text);
  assert.ok(full.accounts[0].models.includes('model-3'));
  assert.deepEqual(full.accounts[0].bots, ['Bot 1 (model-1)']);
  assert.match(full.accounts[0].separateLimits[0], /Big model: Weekly 12% left/);
  assert.ok(JSON.stringify(full).length < JSON.stringify(allowances).length / 2);
});

test('a switch to a model the account does not have is refused with the real choices', async () => {
  const bad = await call('hub_switch_bot_account', { botName: 'Bot 1', account: 'Account 1', model: 'made-up' });
  assert.ok(bad.error);
  assert.match(bad.text, /model-0, model-1/);
  const lost = await call('hub_switch_bot_account', { botName: 'Nobody', account: 'Account 1', model: 'model-1' });
  assert.match(lost.text, /Bot not found: Nobody.*Bots: Bot 1/);
  assert.match((await call('hub_switch_bot_account', { botName: 'Bot 1', account: 'a9@example.com' })).text, /sign in again/);
  assert.equal(switched.length, 0);
  const good = await call('hub_switch_bot_account', { botName: 'Bot 1', account: 'Account 1', model: 'model-1' });
  assert.equal(good.error, false);
  assert.equal(switched.length, 1);
});

test('a huge chat comes back readable: newest whole, long ones shortened', async () => {
  const r = await call('hub_read_conversation', { threadId: 'agy-big' });
  assert.ok(r.text.length < 45000, String(r.text.length));
  const conv = JSON.parse(r.text);
  assert.equal(conv.messages.at(-1).content, 'now plot the results');
  assert.match(conv.messages.at(-2).content, /characters left out[\s\S]*the very end$/);
  assert.ok(conv.olderMessagesLeftOut > 0);
});

test('search works in Persian and says what to try when nothing matches', async () => {
  assert.match((await call('hub_search_conversations', { query: 'پمپ حرارتی' })).text, /agy-fa/);
  const none = await call('hub_search_conversations', { query: 'zebra' });
  assert.match(none.text, /session_search/);
  assert.match((await call('hub_stalled_tasks')).text, /agy-big/);
});

test('mistakes are answered with the next step', async () => {
  assert.match((await call('hub_read_conversation', { threadId: 'nope' })).text, /hub_search_conversations/);
  assert.match((await call('hub_outlook_emails', { action: 'read' })).text, /needs entryId.*list/);
  assert.match((await call('hub_outlook_emails', { action: 'send', to: 'a@example.com' })).text, /needs subject, body\. Nothing was done/);
  assert.match((await call('hub_nope')).text, /Tools: hub_stalled_tasks/);
  hubUp = false;
  const down = await call('hub_switch_bot_account', { botName: 'Bot 1', account: 'Account 1' });
  hubUp = true;
  assert.ok(down.error);
  assert.match(down.text, /tell Moji/);
});
