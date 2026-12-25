// Runs messages through the real pre-turn router against made-up accounts and chats. No network, no real data.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CHATS } from './router-messages.mjs';

export const RANK = { light: 0, standard: 1, heavy: 2 };
const STRENGTH = [[/flash|helium/, 'light'], [/sonnet|luna/, 'standard'], [/opus|fable|neon|sol/, 'heavy']];
export const strengthOf = (model) => STRENGTH.find(([re]) => re.test(model))[1];

const win = (remainingPercent, hoursUntilReset) => ({ remainingPercent, hoursUntilReset });
const account = (instanceId, displayName, driver, left, models, extra = {}) => ({
  instanceId, displayName, driver, authenticated: true, enabled: true, instanceObserved: true, providerState: 'available',
  access: 'subscription', fiveHour: win(left, 4), weekly: win(left, 90), models: [],
  availableModels: models.map((id) => ({ id, label: id })), ...extra
});
export const ACCOUNTS = () => [
  account('claude-4555334c-65b2-45bf-b8ac-49bb946b7364', 'Claude', 'claudeAgent', 70,
    ['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5']),
  account('antigravity-803cef99-77bf-4686-b428-149233bd1050', 'Mojtaba.mm', 'antigravity', 70,
    ['gemini-pro-orchestrator-neon', 'gemini-4-neon', 'gemini-helium', 'gemini-3.8-flash']),
  account('codex', 'Codex', 'codex', 90, ['gpt-6.2-sol', 'gpt-6-luna']),
  account('claudeApi', 'Claude API', 'claudeAgent', 100, ['claude-opus-5-5'], { access: 'api' })
];

// Rough $ per million tokens, only so that dearer models look dearer.
const PRICES = { claudefable51: 20, claudeopus55: 10, claudesonnet55: 6, claudesonnet5: 6, gemini4neon: 5, geminihelium: 1, gemini38flash: 0.4 };

/** Point the Hub at a throw-away data folder and a stand-in Hub port, then load the router. */
export async function loadRouter({ modulePath = new URL('../hub-router.mjs', import.meta.url).href, prices = PRICES } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-router-test-'));
  const hub = http.createServer((req, res) => { req.resume(); res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  await new Promise((r) => hub.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    AI_STUDIO_HUB_DATA_DIR: dir, AI_STUDIO_HUB_OMB_DATA_DIR: path.join(dir, 'omb'), HUB_PORT: String(hub.address().port), LOCALAPPDATA: dir
  });
  fs.mkdirSync(path.join(dir, 'omb'));
  // A fresh price list keeps the router from looking prices up online.
  const models = Object.fromEntries(Object.entries(prices).map(([k, blendedPerM]) => [k, { id: k, blendedPerM }]));
  fs.writeFileSync(path.join(dir, 'model-catalog.json'), JSON.stringify({ fetchedAt: Date.now(), source: 'test', models }));
  const db = new DatabaseSync(path.join(dir, 'omb', 'messages.db'));
  db.exec('create table messages (id text, thread_id text, at integer, role text, kind text, text text, json text)');
  const bots = [];
  for (const [name, chat] of Object.entries({ fresh: { model: 'gemini-3.8-flash', turns: [] }, ...CHATS })) {
    chat.turns.forEach(([role, text], i) =>
      db.prepare('insert into messages values (?,?,?,?,?,?,?)').run(`${name}${i}`, `t-${name}`, i + 1, role, 'text', text, '{}'));
    const owner = ACCOUNTS().find((a) => a.availableModels.some((m) => m.id === chat.model));
    bots.push({ id: `b-${name}`, name: `Bot ${name}`, threadId: `t-${name}`, modelSelection: { instanceId: owner.instanceId, model: chat.model }, tasks: [] });
  }
  db.close();
  fs.writeFileSync(path.join(dir, 'omb', 'bots.json'), JSON.stringify(bots));
  const router = await import(modulePath);
  return { router, dir, close: () => { hub.close(); hub.closeAllConnections?.(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

/** Where one message lands: the model, its strength, and "too weak" / "too strong" / "" against what suits it. */
export async function place(router, [text, weakest, strongest, chat = 'fresh'], accounts = ACCOUNTS()) {
  const r = await router.autoRouteMessage({ botId: `b-${chat}`, threadId: `t-${chat}`, text, allowances: { ok: true, accounts } });
  if (!r.ok) return { text, chat, model: null, got: null, problem: `not routed: ${r.reason}` };
  const got = strengthOf(r.model);
  const problem = RANK[got] < RANK[weakest] ? 'too weak' : RANK[got] > RANK[strongest] ? 'too strong' : '';
  return { text, chat, model: r.model, tier: r.tier, reason: r.reason, got, problem };
}
