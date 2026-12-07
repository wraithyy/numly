import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Social } from '../src/social.js';
import { fakeCtx } from './helpers/fake-ctx.mjs';
import { shiftDay as shiftDayFrom } from '../shared/logic.js';

const DAY = '2026-11-18';
const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const C = 'cccccccccccccccc';

function setup() {
  const s = new Social(fakeCtx());
  s.touch(A, 'Ann');
  s.touch(B, 'Bob');
  s.touch(C, 'Cy');
  return s;
}

test('a request needs approval before results are shared', () => {
  const s = setup();
  assert.equal(s.request(B, A), 'sent');
  assert.deepEqual(s.state(A, DAY).incoming, [{ pub: B, name: 'Bob' }]);
  assert.deepEqual(s.state(B, DAY).outgoing, [{ pub: A, name: 'Ann' }]);
  assert.deepEqual(s.state(A, DAY).rows.map(r => r.pub), [A]); // not friends yet

  assert.equal(s.accept(A, B), true);
  assert.deepEqual(s.state(A, DAY).rows.map(r => r.name).sort(), ['Ann', 'Bob']);
  assert.deepEqual(s.state(B, DAY).rows.map(r => r.name).sort(), ['Ann', 'Bob']);
  assert.deepEqual(s.state(A, DAY).incoming, []);
});

test('declined and cancelled requests disappear without a friendship', () => {
  const s = setup();
  s.request(B, A);
  s.reject(A, B);
  assert.deepEqual(s.state(A, DAY).incoming, []);
  assert.equal(s.accept(A, B), false);
  s.request(C, A);
  s.cancel(C, A);
  assert.deepEqual(s.state(A, DAY).incoming, []);
  assert.deepEqual(s.state(A, DAY).rows.map(r => r.pub), [A]);
});

test('requesting someone who already asked you makes you friends at once', () => {
  const s = setup();
  s.request(A, B);
  assert.equal(s.request(B, A), 'accepted');
  assert.equal(s.request(B, A), 'friends');
  assert.equal(s.state(A, DAY).outgoing.length, 0);
});

test('self, unknown and duplicate requests are handled', () => {
  const s = setup();
  assert.equal(s.request(A, A), 'self');
  assert.equal(s.request(A, 'dddddddddddddddd'), 'unknown');
  assert.equal(s.request(A, B), 'sent');
  assert.equal(s.request(A, B), 'sent');
  assert.equal(s.state(B, DAY).incoming.length, 1);
});

test('unfriending is mutual', () => {
  const s = setup();
  s.request(A, B);
  s.accept(B, A);
  s.unfriend(B, A);
  assert.deepEqual(s.state(A, DAY).rows.map(r => r.pub), [A]);
  assert.deepEqual(s.state(B, DAY).rows.map(r => r.pub), [B]);
});

test('guesses count tries until solved, the notepad flag sticks, results are per day', () => {
  const s = setup();
  s.request(A, B);
  s.accept(B, A);
  s.recordGuess({ pub: B, hits: 1, at: 1 }, DAY);
  s.markPad(B, DAY);
  s.recordGuess({ pub: B, hits: 5, at: 2 }, DAY);
  s.recordGuess({ pub: B, hits: 0, at: 3 }, DAY);
  s.recordGuess({ pub: A, name: 'Annie', hits: 2, at: 4 }, DAY);

  const rows = s.state(A, DAY).rows;
  assert.deepEqual(rows[0], { pub: B, name: 'Bob', tries: 2, solved: true, pad: true, firstAt: 1, solvedAt: 2, jewel: false });
  assert.deepEqual(rows[1], { pub: A, name: 'Annie', tries: 1, solved: false, pad: false, firstAt: 4, solvedAt: null, jewel: false });
  assert.equal(s.state(A, '2026-11-19').rows.every(r => r.tries === 0), true);
});

test('related covers friends and both sides of pending requests', () => {
  const s = setup();
  s.request(A, B);
  s.accept(B, A);
  s.request(C, A);
  assert.deepEqual(s.related(A).sort(), [A, B, C].sort());
});

test('rank: share of other solvers who needed more tries, once enough have solved', () => {
  const s = new Social(fakeCtx());
  const day = '2026-11-20';
  const solve = (pub, tries) => {
    for (let i = 1; i < tries; i++) s.recordGuess({ pub, hits: 1, at: 0 }, day);
    s.recordGuess({ pub, hits: 5, at: 0 }, day);
  };
  solve(A, 4);
  solve(B, 6);
  solve(C, 4); // a tie is not beaten
  assert.equal(s.rankOf(A, day), null, 'too few others yet');
  solve('dddddddddddddddd', 9);
  s.recordGuess({ pub: 'eeeeeeeeeeeeeeee', hits: 2, at: 0 }, day); // still playing: not compared
  assert.deepEqual(s.rankOf(A, day), { beaten: 67, peers: 3 });
  assert.deepEqual(s.rankOf(B, day), { beaten: 33, peers: 3 });
  assert.equal(s.rankOf('eeeeeeeeeeeeeeee', day), null, 'not solved');
});

test('results played before becoming friends show up once the request is accepted', () => {
  const s = new Social(fakeCtx());
  // Neither has a nickname yet while guessing: the guess alone creates the player.
  s.recordGuess({ pub: A, hits: 2, at: 1 }, DAY);
  s.recordGuess({ pub: B, hits: 5, at: 2 }, DAY);
  s.touch(A, 'Ann');
  s.touch(B, 'Bob');
  s.request(A, B);
  s.accept(B, A);
  const rows = s.state(A, DAY).rows;
  assert.deepEqual(rows.map(r => [r.pub, r.tries, r.solved]), [[B, 1, true], [A, 1, false]]);
});

test('the daily top lists the best solvers of the day and the asking player\'s place', () => {
  const s = setup();
  // Ann and Cy both need three tries; Cy takes less time over them, so Cy ranks higher though Ann started later.
  for (const [pub, tries, at, took] of [[A, 3, 30, 9], [B, 2, 20, 1], [C, 3, 10, 2]]) {
    for (let i = 1; i < tries; i++) s.recordGuess({ pub, hits: 1, at }, DAY);
    s.recordGuess({ pub, hits: 5, at: at + took }, DAY);
  }
  s.recordGuess({ pub: 'dddddddddddddddd', hits: 2, at: 5 }, DAY);
  const { day } = s.top(A, DAY);
  assert.deepEqual(day.top.map(r => [r.name, r.tries, r.me]), [['Bob', 2, false], ['Cy', 3, false], ['Ann', 3, true]]);
  assert.deepEqual([day.total, day.pos, s.top('dddddddddddddddd', DAY).day.pos], [3, 3, null]);
});

test('the server judges the jewel from the guesses it saw', async () => {
  const { goalOf, GOALS, RULES_FROM, shiftDay } = await import('../shared/logic.js');
  // The first day with the "within 7 tries" goal, so the test does not depend on the draw.
  let day = RULES_FROM;
  while (goalOf(day) !== 'tries7') day = shiftDay(day, 1);
  assert.ok(GOALS.tries7);
  const s = setup();
  s.request(A, B);
  s.accept(B, A);
  ['12345', '23456', '34567'].forEach((guess, i) => s.recordGuess({ pub: A, hits: i === 2 ? 5 : 1, at: i, guess }, day));
  for (let i = 0; i < 8; i++) s.recordGuess({ pub: B, hits: i === 7 ? 5 : 1, at: i, guess: `1234${i}` }, day);
  s.recordGuess({ pub: B, hits: 1, at: 9, guess: '99999' }, day); // after the solve: ignored
  const rows = Object.fromEntries(s.state(A, day).rows.map(r => [r.pub, r]));
  assert.equal(rows[A].jewel, true);
  assert.equal(rows[B].jewel, false);
  assert.equal(rows[B].tries, 8);
  assert.deepEqual(s.top(A, day).day.top.map(r => r.jewel), [true, false]);
});

test('retention: each cohort counts who came back, once per player per day', () => {
  const s = new Social(fakeCtx());
  const d = n => shiftDayFrom(DAY, n);
  for (const pub of [A, B, C]) s.recordGuess({ pub, hits: 0, at: 0 }, d(0));
  s.recordGuess({ pub: A, hits: 1, at: 1 }, d(0)); // a second try the same day counts nobody twice
  s.recordGuess({ pub: A, hits: 0, at: 2 }, d(1));
  s.recordGuess({ pub: B, hits: 0, at: 3 }, d(1));
  s.recordGuess({ pub: A, hits: 0, at: 4 }, d(7));
  s.recordGuess({ pub: 'dddddddddddddddd', hits: 0, at: 5 }, d(7)); // a newcomer starts a cohort of their own

  const { days, cohorts } = s.retention();
  assert.deepEqual(days, [{ day: d(0), active: 3, new: 3 }, { day: d(1), active: 2, new: 0 }, { day: d(7), active: 2, new: 1 }]);
  assert.deepEqual(cohorts, [
    { first: d(0), size: 3, back: { 1: 2, 7: 1 } },
    { first: d(7), size: 1, back: {} },
  ]);
});

test('friends see each other on the day the viewer is on, whatever the timezone', () => {
  const s = setup();
  s.request(B, A);
  s.accept(A, B);
  const next = shiftDayFrom(DAY, 1);
  s.recordGuess({ pub: B, hits: 5, at: 1, guess: '11234' }, DAY);
  s.recordGuess({ pub: B, hits: 1, at: 2, guess: '11234' }, next); // Bob is already past midnight
  const bobOn = day => s.state(A, day).rows.find(r => r.pub === B);
  assert.deepEqual([bobOn(DAY).tries, bobOn(DAY).solved], [1, true]);
  assert.deepEqual([bobOn(next).tries, bobOn(next).solved], [1, false]);
});

test('a socket keeps the day its player said hello with, if that day is live', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-07T10:00:00Z') });
  const s = new Social(fakeCtx());
  const socket = () => { let att = null; const sent = []; return { sent, serializeAttachment: a => (att = a), deserializeAttachment: () => att, send: m => sent.push(JSON.parse(m)) }; };
  const far = socket();
  await s.webSocketMessage(far, JSON.stringify({ type: 'hello', player: 'player-abcdef12', name: 'Kiwi', day: '2026-12-08' }));
  assert.equal(far.deserializeAttachment().day, '2026-12-08');
  const odd = socket();
  await s.webSocketMessage(odd, JSON.stringify({ type: 'hello', player: 'player-abcdef13', name: 'Odd', day: '2027-01-01' }));
  assert.equal(odd.deserializeAttachment().day, undefined); // falls back to the server's day
});

test('a day as the server saw it: guesses in order, hits, notepad and timing, for another device to pick up', () => {
  const s = setup();
  assert.equal(s.dayLog(A, DAY), null);
  s.recordGuess({ pub: A, hits: 1, at: 10, guess: '11234' }, DAY);
  s.markPad(A, DAY);
  s.recordGuess({ pub: A, hits: 5, at: 20, guess: '72020' }, DAY);
  assert.deepEqual(s.dayLog(A, DAY), { guesses: ['11234', '72020'], hits: { 11234: 1, 72020: 5 }, pad: true, start: 10, end: 20 });
  assert.equal(s.dayLog(B, DAY), null);
});

test('a profile is kept per player: stored, read back, size-capped and only as an object', () => {
  const s = setup();
  assert.deepEqual(s.profile(A), null);
  assert.equal(s.saveProfile(A, { day: { won: 3 } }), true);
  assert.deepEqual(s.profile(A), { day: { won: 3 } });
  assert.equal(s.saveProfile(A, 'nope'), false);
  assert.equal(s.saveProfile(A, { day: 'x'.repeat(20000) }), false);
  assert.deepEqual(s.profile(A), { day: { won: 3 } });
  assert.equal(s.profile(B), null);
});
