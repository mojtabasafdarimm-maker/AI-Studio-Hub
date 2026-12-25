// The quota guard's last-resort accounts, run through the real watchdog against a stand-in Hub and engine.
// node --test test/last-resort.test.mjs
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const CLAUDE = 'claude-4555334c-65b2-45bf-b8ac-49bb946b7364';
const GOOGLE = 'antigravity-803cef99-77bf-4686-b428-149233bd1050';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-guard-test-'));
let bots, accounts, stale;

const json = (res, body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    if (req.method === 'PATCH') {
      bots.find((b) => req.url.endsWith(b.id)).modelSelection = JSON.parse(body).modelSelection;
      return json(res, {});
    }
    if (req.url === '/api/bots') return json(res, { bots });
    if (req.url.startsWith('/api/hub/allowances')) return json(res, { ok: true, stale, accounts });
    json(res, { items: [] });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = String(server.address().port);
Object.assign(process.env, { AI_STUDIO_HUB_DATA_DIR: dir, AI_STUDIO_HUB_OMB_DATA_DIR: path.join(dir, 'omb'), HUB_PORT: port, OMB_PORT: port, LOCALAPPDATA: dir });
const { runWatchdogOnce, getAttention, getWatchdogStatus, setBotMode } = await import('../hub-watchdog.mjs');
after(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });

const account = (instanceId, displayName, driver, left, models, extra) => ({
  instanceId, displayName, driver, authenticated: true, enabled: true, access: 'subscription',
  fiveHour: { remainingPercent: left, hoursUntilReset: 4 }, weekly: { remainingPercent: left, hoursUntilReset: 90 },
  models: [], availableModels: models.map((id) => ({ id })), assignedBots: [], ...extra
});
const setLeft = (id, left) => { const a = accounts.find((x) => x.instanceId === id); a.fiveHour.remainingPercent = left; a.weekly.remainingPercent = left; };
const bot = (name, instanceId, model) => { const b = { id: `id-${name}`, name, threadId: `t-${name}`, modelSelection: { instanceId, model } }; bots.push(b); return b; };
const block = (on) => on ? fs.writeFileSync(path.join(dir, 'GEMINI_BLOCKED'), '') : fs.rmSync(path.join(dir, 'GEMINI_BLOCKED'), { force: true });
const run = async () => { const r = await runWatchdogOnce(); assert.equal(r.error, null); };
const on = (b) => `${b.modelSelection.instanceId === CLAUDE ? 'claude' : b.modelSelection.instanceId}/${b.modelSelection.model}`;
const titles = () => getAttention().items.map((i) => i.title).join('\n');
// Pretend the last move was an hour ago, so the 30-minute wait before going home is over.
const anHourLater = () => {
  const f = path.join(dir, 'watchdog-state.json');
  const s = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const m of Object.values(s.moves)) m.at -= 3600e3;
  fs.writeFileSync(f, JSON.stringify(s));
};

beforeEach(() => {
  for (const f of ['watchdog-state.json', 'watchdog-config.json', 'hub-account-policy.json']) fs.rmSync(path.join(dir, f), { force: true });
  block(true);
  stale = false;
  bots = [];
  accounts = [
    account(GOOGLE, 'Mojtaba.mm', 'antigravity', 3, ['gemini-pro-orchestrator-neon', 'gemini-4-neon', 'gemini-3.8-flash']),
    account(CLAUDE, 'Claude', 'claudeAgent', 70, ['claude-opus-5-5', 'claude-sonnet-5-5']),
    account('codex', 'Codex', 'codex', 90, ['gpt-6.2-sol', 'gpt-6-luna']),
    account('claudeApi', 'Claude API', 'claudeAgent', 100, ['claude-opus-5-5', 'claude-sonnet-5-5'], { access: 'api' })
  ];
});

test('a bot that has run out moves to Claude, on a model as strong as its own', async () => {
  const heavy = bot('GlenTween', GOOGLE, 'gemini-pro-orchestrator-neon');
  const light = bot('Grader', GOOGLE, 'gemini-3.8-flash');
  await run();
  assert.equal(on(heavy), 'claude/claude-opus-5-5');
  assert.equal(on(light), 'claude/claude-sonnet-5-5');
  assert.match(titles(), /Moved Grader to Claude \(last resort\)/);
});

test('nothing is borrowed while Gemini is allowed', async () => {
  block(false);
  const b = bot('Grader', GOOGLE, 'gemini-3.8-flash');
  await run();
  assert.equal(on(b), `${GOOGLE}/gemini-3.8-flash`);
  assert.match(titles(), /no other account has room/);
});

test('a bot with quota left is not moved', async () => {
  setLeft(GOOGLE, 30);
  const b = bot('Grader', GOOGLE, 'gemini-3.8-flash');
  await run();
  assert.equal(on(b), `${GOOGLE}/gemini-3.8-flash`);
});

test('Codex comes second, and only with 50% or more left', async () => {
  setLeft(CLAUDE, 10);
  const b = bot('GlenTween', GOOGLE, 'gemini-pro-orchestrator-neon');
  setLeft('codex', 49);
  await run();
  assert.equal(on(b), `${GOOGLE}/gemini-pro-orchestrator-neon`);
  setLeft('codex', 50);
  await run();
  assert.equal(on(b), 'codex/gpt-6.2-sol');
});

test('Codex is given back when it drops under 50%', async () => {
  setLeft(CLAUDE, 10);
  const b = bot('Grader', GOOGLE, 'gemini-3.8-flash');
  await run();
  assert.equal(on(b), 'codex/gpt-6-luna');
  setLeft('codex', 49);
  await run();
  assert.equal(on(b), 'claude/claude-sonnet-5-5'); // waits there even though Claude is low: Gemini is blocked
  // and a bot whose own account is not Google goes home
  const k = bot('khadang', CLAUDE, 'claude-sonnet-5-5');
  setLeft(CLAUDE, 2); setLeft('codex', 80);
  await run();
  assert.equal(on(k), 'codex/gpt-6-luna');
  setLeft('codex', 20);
  await run();
  assert.equal(on(k), 'claude/claude-sonnet-5-5');
});

test('only a model the account really offers is used', async () => {
  accounts[1].availableModels = [{ id: 'claude-sonnet-5-5' }];
  const b = bot('GlenTween', GOOGLE, 'gemini-pro-orchestrator-neon');
  await run();
  assert.equal(on(b), 'claude/claude-sonnet-5-5');
  accounts[1].availableModels = [];
  accounts[2].availableModels = [{ id: 'gpt-5.5' }];
  const c = bot('Grader', GOOGLE, 'gemini-3.8-flash');
  await run();
  assert.equal(on(c), `${GOOGLE}/gemini-3.8-flash`);
});

test('accounts that are off, signed out or pay-per-use are never used, nor are old quota numbers', async () => {
  const cfg = getWatchdogStatus().config;
  fs.writeFileSync(path.join(dir, 'watchdog-config.json'), JSON.stringify({ ...cfg,
    lastResort: [...cfg.lastResort, { instanceId: 'claudeApi', models: { light: ['claude-sonnet-5-5'] } }] }));
  fs.writeFileSync(path.join(dir, 'hub-account-policy.json'), JSON.stringify([CLAUDE]));
  accounts[2].authenticated = false;
  const b = bot('Grader', GOOGLE, 'gemini-3.8-flash');
  await run();
  assert.equal(on(b), `${GOOGLE}/gemini-3.8-flash`);
  fs.rmSync(path.join(dir, 'hub-account-policy.json'));
  stale = true;
  await run();
  assert.equal(on(b), `${GOOGLE}/gemini-3.8-flash`);
  stale = false;
  await run();
  assert.equal(on(b), 'claude/claude-sonnet-5-5');
});

test('the bot goes home once Gemini is allowed and its account has recovered, not before', async () => {
  const b = bot('Grader', GOOGLE, 'gemini-3.8-flash');
  await run();
  setLeft(GOOGLE, 90);
  anHourLater();
  await run();
  assert.equal(on(b), 'claude/claude-sonnet-5-5'); // still blocked
  await setBotMode(b.id, 'auto');
  block(false);
  await run();
  assert.equal(on(b), `${GOOGLE}/gemini-3.8-flash`);
  assert.deepEqual(getWatchdogStatus().moves, {});
});

test('a moved bot moves on when its new account runs out too, and still remembers home', async () => {
  const b = bot('Grader', GOOGLE, 'gemini-3.8-flash');
  await run();
  setLeft(CLAUDE, 4);
  await run();
  assert.equal(on(b), 'codex/gpt-6-luna');
  assert.equal(getWatchdogStatus().moves[b.id].from.instanceId, GOOGLE);
});

test('GlenNeely keeps Codex until it is truly empty, and fixed bots never move', async () => {
  setLeft('codex', 5);
  const g = bot('GlenNeely', 'codex', 'gpt-6.2-sol');
  const f = bot('Parlez', GOOGLE, 'gemini-3.8-flash');
  await setBotMode(f.id, 'fixed');
  await run();
  assert.equal(on(g), 'codex/gpt-6.2-sol');
  setLeft('codex', 1);
  await run();
  assert.equal(on(g), 'claude/claude-opus-5-5');
  assert.equal(on(f), `${GOOGLE}/gemini-3.8-flash`);
});

test('a settings file saved before this existed still gets the last-resort accounts', async () => {
  fs.writeFileSync(path.join(dir, 'watchdog-config.json'), JSON.stringify({ lowPercent: 8 }));
  const b = bot('Grader', GOOGLE, 'gemini-3.8-flash');
  await run();
  assert.equal(on(b), 'claude/claude-sonnet-5-5');
});
