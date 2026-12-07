import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPushEndpoint, publicKeyOf, vapidAuth } from '../src/push.js';
import { Social } from '../src/social.js';
import { fakeCtx } from './helpers/fake-ctx.mjs';

const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
const FCM = 'https://fcm.googleapis.com/fcm/send/abc';
const MOZ = 'https://updates.push.services.mozilla.com/wpush/v2/xyz';
const MON = Date.parse('2026-11-23T00:10:00+01:00'); // Monday 00:10 in Prague
const req = body => new Request('https://social/push', { method: 'POST', body: JSON.stringify(body) });
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

test('only real push services are accepted as endpoints', () => {
  assert.ok(isPushEndpoint(FCM));
  assert.ok(isPushEndpoint(MOZ));
  assert.ok(isPushEndpoint('https://web.push.apple.com/QGf'));
  assert.ok(isPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=1'));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.example/x', 'https://127.0.0.1/', 'nope', 42, 'https://fcm.googleapis.com/' + 'a'.repeat(1100)]) {
    assert.ok(!isPushEndpoint(bad), String(bad).slice(0, 60));
  }
});

test('the VAPID header carries a valid ES256 token for the push service', async () => {
  const header = await vapidAuth(FCM, jwk, 'https://numly.jkvapil.cz', 1_000_000_000_000);
  const [, token, key] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(key, publicKeyOf(jwk));
  assert.equal(unb64(key).length, 65);
  const [head, body, sig] = token.split('.');
  const claims = JSON.parse(new TextDecoder().decode(unb64(body)));
  assert.deepEqual(claims, { aud: 'https://fcm.googleapis.com', exp: 1_000_000_000 + 12 * 3600, sub: 'https://numly.jkvapil.cz' });
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, keyPair.publicKey, unb64(sig), new TextEncoder().encode(`${head}.${body}`));
  assert.ok(ok);
});

test('subscriptions: validated, stored once, removable', async () => {
  const s = new Social(fakeCtx(), { VAPID_KEY: JSON.stringify(jwk) });
  assert.equal((await s.pushRequest(req({ action: 'subscribe', endpoint: 'https://evil.example/x' }))).status, 400);
  assert.equal((await s.pushRequest(req({ action: 'nope', endpoint: FCM }))).status, 400);
  assert.equal((await s.pushRequest(req({ action: 'subscribe', endpoint: FCM }))).status, 204);
  assert.equal((await s.pushRequest(req({ action: 'subscribe', endpoint: FCM }))).status, 204);
  assert.deepEqual(s.q(`SELECT endpoint FROM push_subs`), [{ endpoint: FCM }]);
  await s.pushRequest(req({ action: 'unsubscribe', endpoint: FCM }));
  assert.equal(s.q(`SELECT * FROM push_subs`).length, 0);
});

test('the Monday reminder goes out once per week and drops dead subscriptions', async () => {
  const s = new Social(fakeCtx(), { VAPID_KEY: JSON.stringify(jwk) });
  await s.pushRequest(req({ action: 'subscribe', endpoint: FCM }));
  await s.pushRequest(req({ action: 'subscribe', endpoint: MOZ }));
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    return new Response(null, { status: url === MOZ ? 410 : 201 });
  };
  assert.equal(await s.pushTick(MON - 3600e3, fetchFn), 0, 'still Sunday in Prague');
  assert.equal(calls.length, 0);
  assert.equal(await s.pushTick(MON, fetchFn), 1);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.auth.startsWith('vapid t=')));
  assert.deepEqual(s.q(`SELECT endpoint FROM push_subs`), [{ endpoint: FCM }], 'gone subscription removed');
  assert.equal(await s.pushTick(MON + 3600e3, fetchFn), 0, 'second cron run the same week');
  assert.equal(calls.length, 2);
});

test('the daily reminder: 19:00 on the player\'s own clock, only while a streak is at stake', async () => {
  const s = new Social(fakeCtx(), { VAPID_KEY: JSON.stringify(jwk) });
  const P = 'aaaaaaaaaaaaaaaa';
  await s.pushRequest(req({ action: 'subscribe', endpoint: FCM, pub: P, tz: 'America/New_York', weekly: false, daily: true }));
  const calls = [];
  const fetchFn = async (url, init) => { calls.push(init.headers.TTL); return new Response(null, { status: 201 }); };
  const at = hhmm => Date.parse(`2026-12-09T${hhmm}:00-05:00`); // a Wednesday in New York

  assert.equal(await s.pushTick(at('19:05'), fetchFn), 0, 'never played: nothing to lose');
  s.recordGuess({ pub: P, hits: 5, at: 0 }, '2026-12-07');
  assert.equal(await s.pushTick(at('19:05'), fetchFn), 0, 'last played two days ago: the streak is already gone');
  s.recordGuess({ pub: P, hits: 5, at: 0 }, '2026-12-08');
  assert.equal(await s.pushTick(at('18:05'), fetchFn), 0, 'not evening yet');
  assert.equal(await s.pushTick(at('19:05'), fetchFn), 1);
  assert.equal(await s.pushTick(at('19:40'), fetchFn), 0, 'once a day');
  assert.deepEqual(await (await s.pushRequest(req({ action: 'kind', endpoint: FCM }))).json(), { kind: 'day' });
  assert.deepEqual(await (await s.pushRequest(req({ action: 'kind', endpoint: MOZ }))).json(), { kind: 'week' }, 'unknown: the older reminder');
  assert.ok(Number(calls[0]) <= 4 * 3600, 'a stale reminder is dropped, not delivered the next morning');

  const s2 = new Social(fakeCtx(), { VAPID_KEY: JSON.stringify(jwk) });
  await s2.pushRequest(req({ action: 'subscribe', endpoint: FCM, pub: P, tz: 'America/New_York', weekly: false, daily: true }));
  s2.recordGuess({ pub: P, hits: 5, at: 0 }, '2026-12-08');
  s2.recordGuess({ pub: P, hits: 1, at: 0 }, '2026-12-09');
  assert.equal(await s2.pushTick(at('19:05'), fetchFn), 0, 'already played today');
});

test('a subscription keeps its player, timezone and what to remind about; a bad timezone is dropped', async () => {
  const s = new Social(fakeCtx(), { VAPID_KEY: JSON.stringify(jwk) });
  await s.pushRequest(req({ action: 'subscribe', endpoint: FCM }));
  assert.deepEqual(s.q(`SELECT pub, tz, weekly, daily FROM push_subs`), [{ pub: null, tz: null, weekly: 1, daily: 0 }]);
  await s.pushRequest(req({ action: 'subscribe', endpoint: FCM, pub: 'aaaaaaaaaaaaaaaa', tz: 'Mars/Olympus', weekly: false, daily: true }));
  assert.deepEqual(s.q(`SELECT pub, tz, weekly, daily FROM push_subs`), [{ pub: 'aaaaaaaaaaaaaaaa', tz: null, weekly: 0, daily: 1 }]);
});

test('the weekly reminder follows the subscriber\'s own Monday', async () => {
  const s = new Social(fakeCtx(), { VAPID_KEY: JSON.stringify(jwk) });
  await s.pushRequest(req({ action: 'subscribe', endpoint: FCM, tz: 'America/New_York' }));
  const fetchFn = async () => new Response(null, { status: 201 });
  assert.equal(await s.pushTick(MON, fetchFn), 0, 'Monday in Prague is still Sunday evening in New York');
  assert.equal(await s.pushTick(Date.parse('2026-11-23T00:10:00-05:00'), fetchFn), 1);
});
