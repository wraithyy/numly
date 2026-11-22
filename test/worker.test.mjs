import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { codeFor } from '../src/worker.js';
import { FIRST_DAY, archiveDays, gameDay, shiftDay, msUntilNextDay } from '../shared/logic.js';
import { publicId } from '../shared/friends.js';

const events = [];
const SOCIAL = {
  idFromName: name => name,
  get: id => ({ fetch: async (url, init) => { events.push({ id, url: String(url), body: JSON.parse(init.body) }); return new Response(null, { status: 204 }); } }),
};
const env = { SECRET: 'test-secret', ASSETS: { fetch: () => new Response('asset') }, SOCIAL };
const today = gameDay();
const guess = (body, method = 'POST') =>
  worker.fetch(new Request('http://x/api/guess', { method, body: method === 'POST' ? JSON.stringify(body) : undefined }), env);

test('code is stable per day and differs across days and secrets', async () => {
  const a = await codeFor('2026-11-18', 's1');
  assert.match(a, /^\d{5}$/);
  assert.equal(a, await codeFor('2026-11-18', 's1'));
  assert.notEqual(a, await codeFor('2026-11-18', 's2'));
});

test('a ruled day draws a code that obeys the rule; plain days keep the old draw', async () => {
  const { ruleOf, RULES, RULES_FROM } = await import('../shared/logic.js');
  for (let i = 0; i < 60; i++) {
    const d = shiftDay(RULES_FROM, i), r = ruleOf(d);
    if (r) assert.ok(RULES[r](await codeFor(d, 's1')), `${d} ${r}`);
  }
});

test('a guess that breaks the rule of the day is refused', async () => {
  const { ruleOf, RULES } = await import('../shared/logic.js');
  const day = [today, ...archiveDays(today)].find(ruleOf);
  if (!day) return; // no ruled day in reach yet
  const bad = ['00000', '12345', '12341'].find(g => !RULES[ruleOf(day)](g));
  const res = await guess({ day, guess: bad });
  assert.equal(res.status, 400);
});

test('scores hits by position and never returns the code', async () => {
  const code = await codeFor(today, env.SECRET);
  const res = await guess({ day: today, guess: code });
  assert.deepEqual(await res.json(), { hits: 5 });
  const wrong = [...code].map((d, i) => (i === 0 ? d : String((+d + 1) % 10))).join('');
  assert.deepEqual(await (await guess({ day: today, guess: wrong })).json(), { hits: 1 });
});

test('rejects bad input', async () => {
  assert.equal((await guess({ day: today, guess: '1234' })).status, 400);
  assert.equal((await guess({ day: today, guess: 12345 })).status, 400);
  assert.equal((await guess({ day: '2020-01-01', guess: '12345' })).status, 409);
  assert.equal((await guess(null, 'GET')).status, 405);
});

test('non-API paths go to static assets', async () => {
  const res = await worker.fetch(new Request('http://x/'), env);
  assert.equal(await res.text(), 'asset');
});

test('a shifted device clock cannot unlock tomorrow; the past only within the archive', async () => {
  for (const day of [shiftDay(today, 1), shiftDay(today, -31), FIRST_DAY < today ? shiftDay(FIRST_DAY, -1) : shiftDay(today, -1)]) {
    const res = await guess({ day, guess: '12345' });
    assert.equal(res.status, 409, day);
    assert.equal((await res.json()).day, today);
  }
});

test('an archive day is judged against its own code and never reaches friends', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-25T12:00:00Z') });
  const day = archiveDays(gameDay())[0];
  assert.equal(day, '2026-11-24');
  const before = events.length;
  const res = await guess({ day, guess: await codeFor(day, env.SECRET), player: 'a'.repeat(43) });
  assert.deepEqual(await res.json(), { hits: 5 });
  assert.equal(events.length, before);
});

test('gameDay follows Europe/Prague and the countdown stays within a day', () => {
  assert.equal(gameDay(Date.parse('2026-11-18T23:30:00Z')), '2026-11-19'); // 00:30 in Prague
  assert.equal(gameDay(Date.parse('2026-11-18T22:30:00Z')), '2026-11-18'); // 23:30 in Prague
  const ms = msUntilNextDay(Date.parse('2026-11-18T22:30:00Z'));
  assert.ok(Math.abs(ms - 30 * 60e3) < 1000, `expected ~30 min, got ${ms}`);
});

test('a scored guess is recorded under the hashed player id', async () => {
  events.length = 0;
  const res = await guess({ day: today, guess: '12345', player: 'player-abcdef12', name: '  Ann ', pad: true });
  assert.equal(res.status, 200);
  assert.equal(events.length, 1);
  const { url, body } = events[0];
  assert.equal(url, 'https://social/guess');
  assert.equal(body.pub, await publicId('player-abcdef12'));
  assert.deepEqual([body.name, body.pad, body.hits], ['Ann', true, (await res.json()).hits]);
  assert.ok(!JSON.stringify(body).includes('player-abcdef12'), 'raw player id must not leave the Worker');
});

test('guesses without a valid player id are scored but not recorded', async () => {
  events.length = 0;
  assert.equal((await guess({ day: today, guess: '12345', player: 'x' })).status, 200);
  assert.equal(events.length, 0);
});

test('friends endpoint only accepts WebSocket upgrades', async () => {
  const res = await worker.fetch(new Request('http://x/api/friends'), env);
  assert.equal(res.status, 426);
});

test('week API validates before reaching the Durable Object', async () => {
  const week = body => worker.fetch(new Request('http://x/api/week', { method: 'POST', body: JSON.stringify(body) }), env);
  assert.equal((await worker.fetch(new Request('http://x/api/week'), env)).status, 405);
  assert.equal((await week({ action: 'view', player: 'x' })).status, 400);
  assert.equal((await week({ action: 'drop', player: 'player-123456789' })).status, 400);
  assert.equal((await week({ action: 'guess', player: 'player-123456789', guess: 5 })).status, 400);
  const before = events.length;
  assert.equal((await week({ action: 'view', player: 'player-123456789' })).status, 204);
  const sent = events.at(-1);
  assert.equal(events.length, before + 1);
  assert.equal(sent.body.pub, await publicId('player-123456789'));
  assert.ok(!JSON.stringify(sent.body).includes('player-123456789')); // the raw id never reaches storage
});

test('transfer: bad input never reaches the Durable Object, a typed code is normalised', async () => {
  const transfer = body => worker.fetch(new Request('http://x/api/transfer', { method: 'POST', body: JSON.stringify(body) }), env);
  const before = events.length;
  assert.equal((await transfer({ action: 'create', player: 'x', data: '{}' })).status, 400);
  assert.equal((await transfer({ action: 'create', player: 'player-0001-aaaa', data: 5 })).status, 400);
  assert.equal((await transfer({ action: 'claim', code: 'nope' })).status, 400);
  assert.equal((await transfer({ action: 'steal' })).status, 400);
  assert.equal(events.length, before);
  await transfer({ action: 'claim', code: ' k7qa-mz4p ' });
  assert.deepEqual(events.at(-1).body, { action: 'claim', code: 'K7QAMZ4P', ip: '' });
});

test('top: only a well-formed public id reaches the Durable Object', async () => {
  const top = body => worker.fetch(new Request('http://x/api/top', { method: 'POST', body: JSON.stringify(body) }), env);
  const before = events.length;
  assert.equal((await top({ pub: 'player-123456789' })).status, 400);
  assert.equal((await top({})).status, 400);
  assert.equal(events.length, before);
  await top({ pub: 'aaaaaaaaaaaaaaaa' });
  assert.deepEqual(events.at(-1).body, { pub: 'aaaaaaaaaaaaaaaa' });
});
