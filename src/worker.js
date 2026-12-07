// Numly API. The daily code is derived from a server-only secret, so it never ships to the browser;
// clients only ever learn how many digits of a guess are in the right place.
import { LEN, RULES, archiveDays, isLiveDay, liveDays, ruleOf, scoreOf, gameDay } from '../shared/logic.js';
import { cleanName, isPlayer, isPub, publicId } from '../shared/friends.js';
import { publicKeyOf } from './push.js';
import { normalizeCode } from '../shared/transfer.js';

export { Social } from './social.js';

const enc = new TextEncoder();

/**
 * Daily code = HMAC-SHA256(secret, date), reduced to LEN digits. Same for everyone, unguessable without the secret.
 * On a day with a rule, `date:1`, `date:2`, ... are tried until the code obeys it; days without one keep the plain draw.
 */
export async function codeFor(day, secret) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const ok = RULES[ruleOf(day)] ?? (() => true);
  for (let n = 0; ; n++) {
    const mac = new DataView(await crypto.subtle.sign('HMAC', key, enc.encode(n ? `${day}:${n}` : day)));
    const code = String(mac.getUint32(0) % 10 ** LEN).padStart(LEN, '0');
    if (ok(code)) return code; // every rule accepts over half of all codes, so this ends after a couple of rounds
  }
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

// The whole social graph is small enough for a single Durable Object instance.
const social = env => env.SOCIAL.get(env.SOCIAL.idFromName('global'));

async function handleGuess(req, env) {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!env.SECRET) return json({ error: 'server not configured' }, 500);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }
  const { day, guess, player, name, pad, archive } = body ?? {};
  if (typeof guess !== 'string' || !/^\d{5}$/.test(guess)) return json({ error: 'guess must be 5 digits' }, 400);

  // Each player is on their own calendar date, so a day is live while it is today anywhere on Earth;
  // a phone's clock moved further ahead than that unlocks nothing.
  // Past days come from the archive: playable, but friends only ever see the day a player is on.
  const now = Date.now();
  const live = isLiveDay(day, now);
  const replayable = live || archiveDays(liveDays(now).at(-1)).includes(day);
  if (!replayable) return json({ error: 'wrong day', day: gameDay(now) }, 409);
  // Yesterday stays live for the far side of the world, so the app says when it opened a day from the archive.
  const archived = !live || archive === true;

  // The browser blocks these before asking; refusing here keeps a jewel from being won with an impossible guess.
  const rule = ruleOf(day);
  if (rule && !RULES[rule](guess)) return json({ error: 'guess breaks the rule of the day' }, 400);

  const hits = scoreOf(guess, await codeFor(day, env.SECRET));
  let rank = null; // on a solve: how this player compares with everyone who solved today

  // Count the try for friends' views. A board hiccup must never cost the player their answer.
  if (!archived && env.SOCIAL && isPlayer(player)) {
    const event = {
      pub: await publicId(player),
      name: cleanName(name) || undefined,
      pad: pad === true,
      hits,
      guess,
      day,
      at: now,
    };
    try {
      const res = await social(env).fetch('https://social/guess', { method: 'POST', body: JSON.stringify(event) });
      if (hits === LEN) rank = (await res.json()).rank ?? null;
    } catch (err) {
      console.error('Friends update failed:', err);
    }
  }
  return json(rank ? { hits, rank } : { hits });
}

// Weekly game: the Durable Object draws the week, enforces try limits and judges guesses.
async function handleWeek(req, env) {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!env.SECRET) return json({ error: 'server not configured' }, 500);
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }
  const { action, player, name, week, guess, pad, day } = body ?? {};
  if (!isPlayer(player)) return json({ error: 'invalid player' }, 400);
  if (action !== 'view' && action !== 'guess') return json({ error: 'invalid action' }, 400);
  if (action === 'guess' && (typeof guess !== 'string' || typeof week !== 'string')) return json({ error: 'invalid guess' }, 400);

  const forward = { action, pub: await publicId(player), name: cleanName(name) || undefined, week, guess, pad: pad === true, day: isLiveDay(day) ? day : undefined };
  const res = await social(env).fetch('https://social/week', { method: 'POST', body: JSON.stringify(forward) });
  return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

// Public leaderboards for today and this week, with the asking player's own position.
async function handleTop(req, env) {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  let pub, day;
  try {
    ({ pub, day } = await req.json());
  } catch {
    return json({ error: 'invalid json' }, 400);
  }
  if (!isPub(pub)) return json({ error: 'invalid player' }, 400);
  const res = await social(env).fetch('https://social/top', { method: 'POST', body: JSON.stringify({ pub, day: isLiveDay(day) ? day : gameDay() }) });
  return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

// Moving a profile to another device: { action: 'create', player, data } or { action: 'claim', code }.
async function handleTransfer(req, env) {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }
  const { action, player, data } = body ?? {};
  let forward;
  if (action === 'create') {
    if (!isPlayer(player) || typeof data !== 'string') return json({ error: 'invalid profile' }, 400);
    forward = { action, player, data, ip: req.headers.get('CF-Connecting-IP') ?? '' };
  } else if (action === 'claim') {
    const code = normalizeCode(body.code);
    if (!code) return json({ error: 'invalid code' }, 400);
    forward = { action, code, ip: req.headers.get('CF-Connecting-IP') ?? '' };
  } else {
    return json({ error: 'invalid action' }, 400);
  }
  const res = await social(env).fetch('https://social/transfer', { method: 'POST', body: JSON.stringify(forward) });
  return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

// Reminders. GET: the key a browser subscribes with; POST: { action, endpoint, player, tz, weekly, daily }.
async function handlePush(req, env) {
  if (!env.VAPID_KEY) return json({ error: 'push not configured' }, 503);
  if (req.method === 'GET') return json({ key: publicKeyOf(JSON.parse(env.VAPID_KEY)) });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }
  const { action, endpoint, player, tz, weekly, daily } = body ?? {};
  // The daily reminder is about one player's streak, so their public id travels with the subscription.
  const pub = isPlayer(player) ? await publicId(player) : undefined;
  return social(env).fetch('https://social/push', { method: 'POST', body: JSON.stringify({ action, endpoint, pub, tz, weekly, daily }) });
}

// Another device of the same player: today's game as the server recorded it. { player, day }
async function handleDay(req, env) {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }
  const { player, day } = body ?? {};
  if (!isPlayer(player) || !isLiveDay(day)) return json({ error: 'invalid request' }, 400);
  const res = await social(env).fetch('https://social/day', { method: 'POST', body: JSON.stringify({ pub: await publicId(player), day }) });
  return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

// A player's stats shared by their devices: { player, action: 'get' } or { player, action: 'put', data }.
async function handleProfile(req, env) {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }
  const { player, action, data } = body ?? {};
  if (!isPlayer(player) || (action !== 'get' && action !== 'put')) return json({ error: 'invalid request' }, 400);
  const forward = { pub: await publicId(player), action, ...(action === 'put' && { data }) };
  const res = await social(env).fetch('https://social/profile', { method: 'POST', body: JSON.stringify(forward) });
  return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

// Daily players and return rate, for the owner only: `Authorization: Bearer <STATS_KEY>`. Without the secret set it does not exist.
function handleStats(req, env) {
  if (!env.STATS_KEY || req.headers.get('Authorization') !== `Bearer ${env.STATS_KEY}`) return json({ error: 'not found' }, 404);
  return social(env).fetch('https://social/stats');
}

// Live friends feed and friend requests over one WebSocket.
function handleFriends(req, env) {
  if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'expected websocket' }, 426);
  return social(env).fetch(new Request('https://social/ws', req));
}

export default {
  fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === '/api/guess') return handleGuess(req, env);
    if (pathname === '/api/friends') return handleFriends(req, env);
    if (pathname === '/api/week') return handleWeek(req, env);
    if (pathname === '/api/push') return handlePush(req, env);
    if (pathname === '/api/transfer') return handleTransfer(req, env);
    if (pathname === '/api/top') return handleTop(req, env);
    if (pathname === '/api/stats') return handleStats(req, env);
    if (pathname === '/api/day') return handleDay(req, env);
    if (pathname === '/api/profile') return handleProfile(req, env);
    return env.ASSETS.fetch(req);
  },
  // Hourly cron: the Durable Object sends each reminder when it is due on its subscriber's own clock.
  scheduled(event, env, ctx) {
    ctx.waitUntil(social(env).fetch('https://social/push-tick', { method: 'POST' }));
  },
};
