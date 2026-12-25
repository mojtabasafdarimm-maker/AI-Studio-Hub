// node --test test/bot-rules.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FINISH_RULE, rememberFinishRule, withFinishRule } from '../hub-bot-rules.mjs';

const dirs = [];
const fresh = () => dirs[dirs.push(fs.mkdtempSync(path.join(os.tmpdir(), 'hub-rules-test-'))) - 1];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
/** One Hub start: read the rules, add ours if due, save. */
const start = (rules, dir) => { const next = withFinishRule(rules, dir); rememberFinishRule(next, dir); return next; };

test('the rule goes after the owner\'s text, which is not touched', () => {
  const own = 'Always answer in English.\n- Call me Moji.';
  assert.equal(start(own, fresh()), `${own}\n\n${FINISH_RULE}`);
  assert.equal(start('', fresh()), FINISH_RULE);
});

test('it is added once, and stays edited or deleted if the owner does that', () => {
  const dir = fresh();
  const first = start('Mine.', dir);
  assert.equal(start(first, dir), first);
  assert.equal(start('Mine.', dir), 'Mine.');
  assert.equal(start('Mine.\n\nHUB-FINISH: shorter.', dir), 'Mine.\n\nHUB-FINISH: shorter.');
});

test('it is left out rather than pushing the rules past what the app accepts', () => {
  const long = 'x'.repeat(23900);
  assert.equal(start(long, fresh()), long);
});
