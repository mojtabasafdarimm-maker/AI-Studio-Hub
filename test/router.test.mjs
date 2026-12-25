// node --test test/router.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNTS, RANK, loadRouter, place } from './router-harness.mjs';
import { MESSAGES } from './router-messages.mjs';

const { router, dir, close } = await loadRouter();
after(close);
const blockFile = path.join(dir, 'GEMINI_BLOCKED');

test('messages in the owner\'s style reach a model that suits them', async () => {
  const wrong = [];
  for (const m of MESSAGES) {
    const r = await place(router, m);
    if (r.problem) wrong.push(`${r.problem}: "${r.text.slice(0, 60)}" -> ${r.model} (${r.reason})`);
  }
  assert.deepEqual(wrong, []);
});

test('with Gemini blocked, hard work gets a strong model and small things never burn one', async () => {
  fs.writeFileSync(blockFile, '');
  try {
    for (const m of MESSAGES) {
      const r = await place(router, m);
      assert.match(r.model, /^claude-/, m[0]);
      if (m[1] === 'heavy') assert.equal(r.got, 'heavy', m[0]);
      if (m[2] !== 'heavy') assert.notEqual(r.got, 'heavy', `${m[0]} -> ${r.model}`);
    }
  } finally { fs.rmSync(blockFile); }
});

test('the dearest models are never picked for ordinary work, even without a price list', () => {
  const policy = router.DEFAULT_POLICY;
  assert.equal(router.modelTier({ id: 'claude-fable-5-1' }, policy), 'heavy');
  assert.equal(router.modelTier({ id: 'gpt-6.2-astra' }, policy), 'heavy');
  assert.equal(router.modelTier({ id: 'claude-sonnet-5-5' }, policy), 'standard');
});

test('Codex stays with GlenNeely and the pay-per-use account is never used', async () => {
  for (const m of MESSAGES.slice(0, 40)) {
    const r = await place(router, m, ACCOUNTS().filter((a) => ['codex', 'claudeApi'].includes(a.instanceId)));
    assert.equal(r.model, null, m[0]);
  }
});

test('a bot set to Fixed is left on its model', async () => {
  const file = path.join(dir, 'watchdog-config.json');
  fs.writeFileSync(file, JSON.stringify({ fixedBots: ['b-fresh'] }));
  try {
    const r = await place(router, ['prove this theorem', 'heavy', 'heavy']);
    assert.match(r.problem, /Fixed/);
  } finally { fs.rmSync(file); }
});

test('misspelled words are understood and real words are left alone', () => {
  const tier = (t) => router.classifyTask(t, router.DEFAULT_POLICY).tier;
  for (const t of ['refacter the parser', 'debuging the parser', 'migrat the data to postgres', 'optimise the simulaton code']) assert.equal(tier(t), 'heavy', t);
  assert.notEqual(tier('tell me about reactor cooling'), 'heavy');
});

test('a chat that keeps failing moves up, never down', () => {
  const chat = { recentTurns: ['[user/text] draft the lab email', '[bot/text] Done.'], currentTier: 'standard' };
  const first = router.classifyInChat({ ...chat, prompt: 'the date is wrong' }, router.DEFAULT_POLICY);
  const second = router.classifyInChat({ ...chat, prompt: 'still wrong' }, router.DEFAULT_POLICY);
  assert.equal(first.tier, 'standard');
  assert.equal(second.tier, 'heavy');
  assert.ok(RANK[second.tier] > RANK[first.tier]);
});

test('odd input does not break or slow the router', () => {
  const started = Date.now();
  for (const t of ['', ' ', '👍', '؟', 'go '.repeat(3000), 'a'.repeat(200000), 'write '.repeat(20000), null, undefined]) {
    assert.ok(router.classifyTask(t, router.DEFAULT_POLICY).tier in RANK);
    assert.ok(router.classifyInChat({ prompt: t, recentTurns: ['[user/text] hi'] }, router.DEFAULT_POLICY).tier in RANK);
  }
  assert.ok(Date.now() - started < 3000);
});
