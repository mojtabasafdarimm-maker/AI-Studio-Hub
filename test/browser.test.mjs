import assert from 'node:assert/strict';
import test from 'node:test';
import { matchTabs } from '../browser-help.mjs';
import { createChromeKeeper, profileFromShortcut } from '../chrome-keeper.mjs';

test('the page a bot is stuck on is matched by exact address first, then by site', () => {
  const tabs = [{ url: 'https://a.com/other' }, { url: 'https://a.com/login' }, { url: 'https://b.com/' }, { url: 'about:blank' }];
  assert.deepEqual(matchTabs(tabs, 'https://a.com/login'), [tabs[1]]);
  assert.deepEqual(matchTabs(tabs, 'https://a.com/gone'), [tabs[0], tabs[1]]);
  assert.deepEqual(matchTabs(tabs, 'https://c.com/'), []);
  assert.deepEqual(matchTabs(tabs, ''), []);
});

test('the Chrome profile folder is read from the desktop shortcut', () => {
  const dir = 'C:\\Users\\Some One\\AppData\\Local\\AIStudioHub\\chrome-ai-hub';
  assert.equal(profileFromShortcut(`--remote-debugging-port=9222 --user-data-dir="${dir}" --no-first-run`, '9222'), dir);
  assert.equal(profileFromShortcut(`"--user-data-dir=${dir}" --remote-debugging-port=9222`, '9222'), dir);
  assert.equal(profileFromShortcut('--remote-debugging-port=9222 --user-data-dir=C:\\hub', '9222'), 'C:\\hub');
  assert.equal(profileFromShortcut('--remote-debugging-port=92220 --user-data-dir=C:\\hub', '9222'), '');
  assert.equal(profileFromShortcut('--profile-directory=Default', '9222'), '');
});

test('a closed Chrome gives a plain reason and is not started by a background check', async () => {
  const keeper = createChromeKeeper({ cdpUrl: 'http://127.0.0.1:9', dataDir: '/nonexistent' });
  await assert.rejects(keeper.ensure({ start: false }), /not running on your PC/);
});
