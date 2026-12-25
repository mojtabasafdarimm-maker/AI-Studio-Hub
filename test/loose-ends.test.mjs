import test from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ = 'America/Toronto';
const { findChats, safeToFinish } = await import('../loose-ends.mjs');
const { H, DAY, setup, buttons, data } = await import('./loose-ends-fixture.mjs');

const NOON = new Date(2030, 0, 15, 12).getTime(); // a Tuesday
const at = (day, hour, minute = 0) => new Date(2030, 0, 15 + day, hour, minute).getTime();

test('which chats count as unfinished', async (t) => {
  const w = await setup(NOON);
  t.after(w.close);
  const want = {};
  const chat = (name, why, rows, extra) => {
    w.chat(name, name, extra);
    want[name] = why;
    for (const [hours, role, kind, text, json] of rows) w.chats.add(name, NOON - hours * H, role, kind, text, role === 'user' ? { sendId: 'x' } : json);
  };
  const ask = (h, text = 'do it') => [h, 'user', 'text', text];
  const say = (h, text, ok = true) => [h, 'bot', 'text', text, { turnTerminal: true, turnSucceeded: ok }];
  chat('question', 'question', [ask(50), say(49, 'I found two.\n**Which day do you want?**')]);
  chat('persian', 'question', [ask(50), say(49, 'کدام روز؟')]);
  chat('promise', 'promise', [ask(50), say(49, "Part 1 is done. I'll do part 2 next.")]);
  chat('finished', undefined, [ask(50), say(49, 'Done. The file is saved.')]);
  chat('optional extra', undefined, [ask(50), say(49, 'Saved. Would you like me to also make a chart?')]);
  chat('fresh question', undefined, [ask(3), say(2, 'Which one?')]);
  chat('error', 'broke', [ask(5), say(4, 'Working on it', false)]);
  chat('silent', 'silent', [ask(5)]);
  chat('stopped by the person', undefined, [ask(50), [49, 'bot', 'activity', '', { tool: { name: 'stopped: You stopped this.', ok: true } }], [49, 'bot', 'digest', '', { turnSucceeded: false }]]);
  chat('answered later', undefined, [ask(50), say(49, 'Which one?'), ask(40, 'the red one'), say(39, 'Done, the red one.')]);
  chat('question card', 'question', [ask(50), [49, 'bot', 'options', '', { card: { requestId: 'r', title: 'Which file?' } }]]);
  chat('approval card', 'approval', [ask(50), [49, 'bot', 'options', '', { card: { requestId: 'r', requestType: 'permission', title: 'Run it?' } }]]);
  chat('answered card', undefined, [ask(50), [49, 'bot', 'options', '', { card: { requestId: 'r', answered: 'a' } }], say(48, 'Done.')]);
  chat('goal blocked', 'goal', [ask(50), say(49, 'I stopped here.'), [49, 'bot', 'goal.run', '', { goalRun: { status: 'blocked' } }]]);
  chat('busy', undefined, [ask(50)], { busy: true });
  chat('archived', undefined, [ask(50)], { archivedAt: 1 });
  chat('from a routine', undefined, [ask(50)], { routineRunId: 'r' });
  chat('armed', undefined, [ask(50)]);
  chat('too old', undefined, [ask(20 * 24)]);
  w.bots.push({ id: 'bot-2', name: 'Parlez', tasks: [{ threadId: 'question', title: 'x' }] });
  const got = Object.fromEntries(findChats({ bots: w.bots, db: w.chats.db, armed: new Set(['armed']), from: NOON - 14 * DAY, now: NOON }).map((c) => [c.title, c]));
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]?.why])), want);
  assert.equal(got.question.last, 'Which day do you want?');
  assert.equal(got.x, undefined, 'practice chats are left alone');
  assert.equal(got['approval card'].canFinish, false);
});

test('"Finish it" is only for work that cannot send, pay, publish or delete', () => {
  for (const ok of ['Write a summary of the report', 'Compare these two laptops for me', 'What is the plan for the garden']) assert.equal(safeToFinish([ok]), true, ok);
  for (const no of ['Book the flight to Montreal', 'Email the landlord', 'Pay the phone bill', 'Clean up my files', 'Delete the old photos', 'Post this on the site',
    'Reply to Sam for me', 'Order the blue one', 'Fill in the application', 'بلیط را بخر', 'ok']) assert.equal(safeToFinish([no]), false, no);
  assert.equal(safeToFinish(['the garden plan', 'I can send it to them if you like']), false);
});

test('the first look sends one message, then day 2, day 7 and a weekly line', async (t) => {
  const w = await setup(at(0, 10));
  t.after(w.close);
  for (let i = 1; i <= 5; i++) { w.chats.ask(w.chat(`c${i}`, `Plan ${i}`), w.now - i * DAY - H, 'make the plan'); w.chats.say(`c${i}`, w.now - i * DAY, 'Which of the two?'); }
  w.chats.ask(w.chat('c6', 'Ancient'), w.now - 20 * DAY, 'make the plan');

  const first = await w.poll();
  assert.equal(first.length, 1);
  assert.match(first[0].text, /^Unfinished work from the last 2 weeks:\n\n1\. "Plan 1" \(Comet, 24 hours ago\)\. It asked: "Which of the two\?"/);
  assert.match(first[0].text, /2 older ones are open too\.$/);
  assert.doesNotMatch(first[0].text, /Ancient|Plan 4/);
  assert.deepEqual(buttons(first[0]), ['1 · Plan 1', '2 · Plan 2', '3 · Plan 3', 'Show 2 older', 'Drop 2 older']);
  for (w.now = at(0, 10, 1); w.now < at(2, 17, 59); w.now += H) assert.deepEqual(await w.poll(), [], new Date(w.now).toString());

  w.now = at(2, 18, 1);
  const second = await w.poll();
  assert.deepEqual(second.map((n) => n.text.match(/Plan \d/)[0]), ['Plan 1', 'Plan 2', 'Plan 3']);
  assert.match(second[0].text, /^Unfinished: "Plan 1" .*\nReply to this message to answer, or:$/);
  assert.deepEqual(second[0].buttons.at(-1).at(-1), { text: 'Open', url: 'https://hub.example/?thread=c1&bot=bot-1' });
  w.now = at(3, 18, 1);
  assert.deepEqual(await w.poll(), []);

  w.now = at(7, 18, 1);
  const third = await w.poll();
  assert.equal(third.length, 4);
  assert.equal(third[3].text, '2 older things are still open.');
  w.now = at(8, 18, 1);
  assert.deepEqual(await w.poll(), []);
  w.now = at(14, 18, 1);
  assert.deepEqual((await w.poll()).map((n) => n.text), ['5 older things are still open.']);

  // "Show" lists them; "Drop all" makes them quiet.
  w.now = at(21, 18, 1);
  const [week] = await w.poll();
  const shown = await w.loose.act('list', { id: data(week, 'Show')[2] });
  assert.match(shown.messages[0].text, /^Still open:\n\n1\. "Plan 1"/);
  assert.equal((await w.loose.act('drop-all', { id: data(week, 'Drop all')[2] })).text, 'Dropped 5. The chats are still in the Hub.');
  w.now = at(28, 18, 1);
  assert.deepEqual(await w.poll(), []);
  assert.equal((await w.loose.list()).items.length, 0);
});

test('at most three a day, never at night, and later if the PC was off at six', async (t) => {
  const w = await setup(at(0, 10));
  t.after(w.close);
  assert.deepEqual(await w.poll(), []); // nothing yet: the first look is over
  for (let i = 1; i <= 5; i++) w.chats.ask(w.chat(`c${i}`, `Plan ${i}`), at(0, 10 + i), 'make the plan');
  w.now = at(0, 23);
  assert.deepEqual(await w.poll(), []);
  w.now = at(1, 7, 30);
  assert.deepEqual(await w.poll(), []);
  w.now = at(1, 8, 5);
  assert.equal((await w.poll()).length, 3);
  assert.equal((await w.poll()).length, 0);
  w.now = at(1, 18, 5);
  assert.deepEqual((await w.poll()).map((n) => n.text.match(/Plan \d/)[0]), ['Plan 2', 'Plan 1']);
});

test('nothing counts as told until Telegram took it, also after a restart', async (t) => {
  const w = await setup(at(0, 10));
  t.after(w.close);
  await w.poll();
  w.chats.ask(w.chat('c1', 'Plan'), at(0, 11), 'make the plan');
  w.alerts.push({ key: 'failed:1', kind: 'failed', botId: 'bot-1', threadId: w.chat('h1', 'Hand-off'), at: at(0, 11), detail: 'Task: "read the notes"' });
  w.now = at(0, 18, 5);
  const one = await w.poll(false);
  assert.equal(one.length, 2);
  assert.deepEqual(w.told, []);
  w.create();
  const two = await w.poll(false);
  assert.deepEqual(two.map((n) => n.id), one.map((n) => n.id));
  for (const n of two) await w.loose.act('told', { id: n.id });
  assert.deepEqual(w.told, ['failed:1']);
  w.create();
  assert.deepEqual(await w.poll(), []);
});

test('Finish it, an answer, Tomorrow and Drop it', async (t) => {
  const w = await setup(at(0, 10));
  t.after(w.close);
  await w.poll();
  for (const c of ['a', 'b', 'c', 'd']) { w.chats.ask(w.chat(c, `Plan ${c}`), at(0, 11), c === 'd' ? 'pay the bill' : 'make the plan'); }
  w.now = at(0, 15);
  await w.poll();
  const items = Object.fromEntries((await w.loose.list()).items.map((i) => [i.threadId, i]));
  assert.equal(items.a.canFinish, true);
  assert.equal(items.d.canFinish, false);

  await assert.rejects(w.loose.act('finish', { id: items.d.id }), { status: 409 });
  assert.equal((await w.loose.act('finish', { id: items.a.id })).text, 'Told Comet to finish it. Its answer will come to Telegram.');
  assert.match(w.posts[0].text, /^Finish this\./);
  assert.equal(w.posts[0].threadId, 'a');
  await assert.rejects(w.loose.act('finish', { id: items.a.id }), { status: 409 }, 'a second tap does nothing');
  assert.equal(w.posts.length, 1);

  await w.loose.act('answer', { id: items.b.id, text: 'The blue one', sendId: 'telegram-update-0001' });
  await w.loose.act('answer', { id: items.b.id, text: 'The blue one', sendId: 'telegram-update-0001' }); // delivered twice
  assert.deepEqual(w.posts.slice(1), [{ bot: 'bot-1', text: 'The blue one', threadId: 'b', sendId: 'telegram-update-0001' }]);

  await w.loose.act('tomorrow', { id: items.c.id });
  await w.loose.act('drop', { id: items.d.id });
  assert.deepEqual({ open: (await w.loose.list()).items.length, later: (await w.loose.list()).later }, { open: 0, later: 1 });

  // The bots' answers come back by themselves.
  w.chats.say('a', w.now + 1000, 'The plan is ready.');
  w.now += 5 * 60e3;
  const back = await w.poll();
  assert.deepEqual(back.map((n) => n.text), ['Comet on "Plan a":\n\nThe plan is ready.']);
  assert.equal(back[0].buttons[0][0].url, 'https://hub.example/?thread=a&bot=bot-1');
  w.chats.say('b', w.now + 1000, 'Blue it is. Large or small?');
  w.now += 5 * 60e3;
  assert.match((await w.poll())[0].text, /Large or small\?\n\nReply to this message to answer\.$/);
  w.now = at(0, 18, 5);
  assert.deepEqual(await w.poll(), []);

  w.now = at(1, 9, 1);
  assert.deepEqual((await w.poll()).map((n) => n.text.match(/Plan \w/)[0]), ['Plan c']);
  // The dropped one stays quiet until the person writes there again.
  w.now = at(9, 18, 5);
  assert.ok(!(await w.poll()).some((n) => /Plan d/.test(n.text)));
  w.chats.ask('d', w.now, 'and now?');
  w.now += DAY;
  assert.ok((await w.poll()).some((n) => /Plan d/.test(n.text)));
});

test('failures and questions come at once, in one message when there are many', async (t) => {
  const w = await setup(at(0, 10));
  t.after(w.close);
  await w.poll();
  const alert = (n, more = {}) => ({ key: `failed:${n}`, kind: 'failed', botId: 'bot-1', threadId: w.chat(`h${n}`, `Job ${n}`), at: w.now, detail: 'Task: "read the notes"', ...more });
  w.alerts.push(alert(1), { key: 'routine:r1:5:missed', kind: 'routine-missed', title: 'Routine "Brief" was missed', at: w.now, detail: 'Scheduled for 9.' },
    { key: 'browser:9:waiting', kind: 'needs-you', botId: 'bot-1', threadId: 'x', at: w.now, title: '', detail: 'Sign in' }, { key: 'acct-low:1', kind: 'account-low', at: w.now, title: '', detail: '' });
  w.now += 60e3;
  const notes = await w.poll();
  assert.deepEqual(notes.map((n) => n.text.split('\n')[0]), ['"Job 1" (Comet, just now). It could not finish: "read the notes"', 'Routine "Brief" was missed (just now). Scheduled for 9.']);
  assert.deepEqual(buttons(notes[1]), ['Tomorrow', 'Drop it', 'Open']);
  assert.deepEqual(notes.map((n) => n.buttons.at(-1).at(-1).url), ['https://hub.example/?thread=h1&bot=bot-1', 'https://hub.example/']);
  assert.equal((await w.loose.list()).items[0].url, '/?thread=h1&bot=bot-1');
  assert.deepEqual(await w.poll(), []);
  // Still there days later, and again when something new fails in a chat that was dropped.
  w.now = at(2, 18, 5);
  assert.equal((await w.poll()).length, 2);
  await w.loose.act('drop', { id: notes[0].item });
  assert.deepEqual(w.acked, ['failed:1']);
  w.now += 60e3;
  w.alerts.push({ ...alert(1), key: 'failed:1b' });
  assert.deepEqual(await w.poll(), [], 'at most one message an hour about one chat');
  w.now += H;
  assert.equal((await w.poll()).length, 1);
  w.alerts.push(alert(2), alert(3), alert(4), alert(5));
  w.now = at(3, 2);
  assert.deepEqual(await w.poll(), [], 'not at night');
  w.now = at(3, 8, 1);
  const [many, ...rest] = await w.poll();
  assert.equal(rest.length, 0);
  assert.match(many.text, /^4 things need you:/);
});

test('reminders arrive, and the old ones come in one message', async (t) => {
  const w = await setup(at(0, 10));
  t.after(w.close);
  const rem = (id, title, due, more) => ({ id, title, dueAt: due && new Date(due).toISOString(), completed: false, notified: false, ...more });
  w.reminders = [rem('rem_1', 'Call the bank', at(-40, 9)), rem('rem_2', 'No time given', null), rem('rem_3', 'Finished', at(-3, 9), { completed: true }), rem('rem_4', 'Water the plants', at(0, 23, 30)), rem('rem_5', 'Bins', at(0, 9, 58))];
  const first = await w.poll();
  assert.match(first[0].text, /^2 reminders that never reached you:\n\n• Call the bank \(Dec 6\)\n• No time given$/);
  assert.equal(first[1].text, 'Reminder: Bins');
  assert.equal((await w.loose.act('drop-all', { id: data(first[0], 'Clear all')[2] })).text, 'Cleared 2 reminders.');
  assert.deepEqual(await w.poll(), []);

  w.now = at(0, 23, 31); // set for tonight, so it comes tonight
  const [plants] = await w.poll();
  assert.equal(plants.text, 'Reminder: Water the plants');
  await w.loose.act('tomorrow', { id: 'rem_4' });
  assert.deepEqual(await w.poll(), []);
  w.now = at(1, 9, 1);
  assert.equal((await w.poll()).length, 1);
  await w.loose.act('done', { id: 'rem_4' });
  assert.equal(w.reminders.find((r) => r.id === 'rem_4').completed, true);

  // The PC slept through this one: it waits for the morning, and an engine that is down is no obstacle.
  w.reminders.push(rem('rem_6', 'Late', at(1, 22)));
  w.now = at(2, 3);
  assert.deepEqual(await w.poll(), []);
  w.now = at(2, 8, 1);
  w.engineDown = true;
  assert.equal((await w.poll())[0].text, 'Reminder: Late (was for Wednesday, January 16 at 10:00 PM)');
});
