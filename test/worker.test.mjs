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
  // A day without a rule, so the shifted guess below may contain any digit.
  const { ruleOf } = await import('../shared/logic.js');
  const day = [today, ...archiveDays(today)].find(d => !ruleOf(d));
  const code = await codeFor(day, env.SECRET);
  const res = await guess({ day, guess: code });
  assert.deepEqual(await res.json(), { hits: 5 });
  const wrong = [...code].map((d, i) => (i === 0 ? d : String((+d + 1) % 10))).join('');
  assert.deepEqual(await (await guess({ day, guess: wrong })).json(), { hits: 1 });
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

test('a day is playable while it is today somewhere on Earth; the past only within the archive', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-07T10:00:00Z') });
  // 10:00 UTC: still the 6th at UTC-12, already the 8th at UTC+14.
  for (const day of ['2026-12-06', '2026-12-07', '2026-12-08']) assert.equal((await guess({ day, guess: '11234' })).status, 200, day);
  for (const day of ['2026-12-09', '2026-11-07', shiftDay(FIRST_DAY, -1), 'nonsense', undefined]) {
    const res = await guess({ day, guess: '11234' });
    assert.equal(res.status, 409, String(day));
    assert.equal((await res.json()).day, '2026-12-07');
  }
});

test('a guess is recorded under the day the player is on, unless it is an archive replay', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-07T10:00:00Z') });
  events.length = 0;
  await guess({ day: '2026-12-08', guess: '11234', player: 'player-abcdef12' }); // past midnight in Auckland
  assert.equal(events.at(-1).body.day, '2026-12-08');
  // Yesterday is still someone's today, but this player opened it from the archive.
  const res = await guess({ day: '2026-12-06', guess: '11234', player: 'player-abcdef12', archive: true });
  assert.equal(res.status, 200);
  assert.equal(events.length, 1);
});

test('an archive day is judged against its own code and never reaches friends', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-25T12:00:00Z') });
  const day = archiveDays(gameDay())[0];
  assert.equal(day, '2026-11-24');
  const before = events.length;
  const res = await guess({ day, guess: await codeFor(day, env.SECRET), player: 'a'.repeat(43), archive: true });
  assert.deepEqual(await res.json(), { hits: 5 });
  assert.equal(events.length, before);
});

test('gameDay follows Europe/Prague and the countdown stays within a day', () => {
  assert.equal(gameDay(Date.parse('2026-11-18T23:30:00Z')), '2026-11-19'); // 00:30 in Prague
  assert.equal(gameDay(Date.parse('2026-11-18T22:30:00Z')), '2026-11-18'); // 23:30 in Prague
  const ms = msUntilNextDay(Date.parse('2026-11-18T22:30:00Z'));
  assert.ok(Math.abs(ms - 30 * 60e3) < 1000, `expected ~30 min, got ${ms}`);
});

// 11234 obeys every rule of the day, so these pass on any date.
test('a scored guess is recorded under the hashed player id', async () => {
  events.length = 0;
  const res = await guess({ day: today, guess: '11234', player: 'player-abcdef12', name: '  Ann ', pad: true });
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
  assert.equal((await guess({ day: today, guess: '11234', player: 'x' })).status, 200);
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
  assert.deepEqual(events.at(-1).body, { pub: 'aaaaaaaaaaaaaaaa', day: today });
  await top({ pub: 'aaaaaaaaaaaaaaaa', day: '1999-01-01' }); // not today anywhere: the server's day instead
  assert.equal(events.at(-1).body.day, today);
});

test('stats: hidden without the key, and from anyone who does not hold it', async () => {
  const stats = (key, e = env) => worker.fetch(new Request('https://numly.test/api/stats', key ? { headers: { Authorization: `Bearer ${key}` } } : {}), e);
  assert.equal((await stats('anything')).status, 404); // no STATS_KEY configured
  const keyed = { ...env, STATS_KEY: 'k', SOCIAL: { idFromName: () => 'id', get: () => ({ fetch: async () => Response.json({ days: [] }) }) } };
  assert.equal((await stats(null, keyed)).status, 404);
  assert.equal((await stats('wrong', keyed)).status, 404);
  assert.deepEqual(await (await stats('k', keyed)).json(), { days: [] });
});

test('day and profile: only a valid player and a live day reach the Durable Object, under the hashed id', async () => {
  const call = (path, body) => worker.fetch(new Request(`http://x/api/${path}`, { method: 'POST', body: JSON.stringify(body) }), env);
  events.length = 0;
  assert.equal((await call('day', { player: 'x', day: today })).status, 400);
  assert.equal((await call('day', { player: 'player-abcdef12', day: '1999-01-01' })).status, 400);
  assert.equal((await call('profile', { player: 'player-abcdef12', action: 'nope' })).status, 400);
  assert.equal(events.length, 0);
  await call('day', { player: 'player-abcdef12', day: today });
  assert.deepEqual(events.at(-1).body, { pub: await publicId('player-abcdef12'), day: today });
  await call('profile', { player: 'player-abcdef12', action: 'put', data: { day: { won: 1 } } });
  assert.deepEqual(events.at(-1).body, { pub: await publicId('player-abcdef12'), action: 'put', data: { day: { won: 1 } } });
});
