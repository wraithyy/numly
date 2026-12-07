// The social graph and daily results in one SQLite-backed Durable Object.
// Friendships are mutual: opening someone's link sends a request they accept or decline,
// and only friends see each other's results. Tries are counted from real guesses on the server.
import { MAX_FRIENDS, cleanName, compareRows, isPlayer, isPub, publicId, topOf } from '../shared/friends.js';
import { GOALS, clockIn, dayNumber, gameDay, goalOf, isLiveDay, isTimeZone, shiftDay } from '../shared/logic.js';
import { WEEK_MIGRATIONS, WEEK_SCHEMA, Weekly } from './weekly.js';
import { isoWeek } from '../shared/week.js';
import { isPushEndpoint, sendPush } from './push.js';
import { LIMITS, MAX_LIVE_TRANSFERS, MAX_TRANSFER, TRANSFER_MS, newCode } from '../shared/transfer.js';

const MAX_PENDING = 50;
const MIN_RANK_PEERS = 3; // below this, a percentage of a handful of players says nothing
const KEEP_DAYS = 3;
const DAY_MS = 864e5;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS players (pub TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS requests (from_pub TEXT NOT NULL, to_pub TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (from_pub, to_pub))`,
  // Each friendship is stored in both directions so "friends of X" is a single indexed lookup.
  `CREATE TABLE IF NOT EXISTS friends (a TEXT NOT NULL, b TEXT NOT NULL, PRIMARY KEY (a, b))`,
  `CREATE TABLE IF NOT EXISTS results (
     day TEXT NOT NULL, pub TEXT NOT NULL,
     tries INTEGER NOT NULL DEFAULT 0, solved INTEGER NOT NULL DEFAULT 0, pad INTEGER NOT NULL DEFAULT 0, solved_at INTEGER,
     PRIMARY KEY (day, pub))`,
  // Reminders. The weekly one needs only the push endpoint; see MIGRATIONS for what the daily one adds.
  `CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  // Profile snapshots waiting for another device to claim them (shared/transfer.js). Gone once claimed or expired.
  `CREATE TABLE IF NOT EXISTS transfers (code TEXT PRIMARY KEY, player TEXT NOT NULL, data TEXT NOT NULL, expires INTEGER NOT NULL)`,
  // Return rate. Per player only the first and the latest day played; everything else is a count per cohort.
  `CREATE TABLE IF NOT EXISTS seen (pub TEXT PRIMARY KEY, first TEXT NOT NULL, last TEXT NOT NULL)`,
  // ponytail: one row per (first day, days since), kept for good; prune old cohorts if the table ever matters
  `CREATE TABLE IF NOT EXISTS cohorts (first TEXT NOT NULL, age INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (first, age))`,
  // A player's stats, so every device that plays as them shows the same streak. Opaque JSON from the app.
  `CREATE TABLE IF NOT EXISTS profiles (pub TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)`,
];
const MAX_PROFILE = 8192; // bytes of JSON; real stats are well under 1 KB

// Columns added after launch; re-running one only reports a duplicate column.
const MIGRATIONS = [
  `ALTER TABLE results ADD COLUMN log TEXT`, // JSON [[guess, hits], ...] up to the solve, to judge the jewel
  `ALTER TABLE results ADD COLUMN first_at INTEGER`,
  `ALTER TABLE results ADD COLUMN jewel INTEGER NOT NULL DEFAULT 0`, // the day's goal met, judged here so it cannot be claimed
  // Reminders on the subscriber's own clock; the daily one needs to know whose streak it is about.
  `ALTER TABLE push_subs ADD COLUMN pub TEXT`,
  `ALTER TABLE push_subs ADD COLUMN tz TEXT`,
  `ALTER TABLE push_subs ADD COLUMN weekly INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE push_subs ADD COLUMN daily INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE push_subs ADD COLUMN sent_week TEXT`,
  `ALTER TABLE push_subs ADD COLUMN sent_day TEXT`,
  `ALTER TABLE push_subs ADD COLUMN last_kind TEXT`, // 'week' | 'day': a push carries no text, so the service worker asks
];

const MAX_PUSH_SUBS = 10000; // a cap, so a flood of fake subscriptions cannot grow storage without bound
const PUSH_SUBJECT = 'https://numly.jkvapil.cz';
const PUSH_BATCH = 20;
const DAILY_HOUR = 19; // the daily reminder: early enough to still play, late enough to have had the chance

export class Social {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    for (const stmt of [...SCHEMA, ...WEEK_SCHEMA]) ctx.storage.sql.exec(stmt);
    for (const stmt of [...MIGRATIONS, ...WEEK_MIGRATIONS]) {
      try {
        ctx.storage.sql.exec(stmt);
      } catch (err) {
        if (!/duplicate column/i.test(String(err?.message))) throw err; // already migrated
      }
    }
    this.weekly = new Weekly(this, env);
  }

  q(query, ...params) {
    return this.ctx.storage.sql.exec(query, ...params).toArray();
  }

  // ------------------------------------------------------------ writes

  touch(pub, name) {
    if (name) this.q(`INSERT INTO players (pub, name) VALUES (?, ?) ON CONFLICT(pub) DO UPDATE SET name = excluded.name`, pub, name);
    else this.q(`INSERT OR IGNORE INTO players (pub) VALUES (?)`, pub);
  }

  /** Count one guess. Right-hand sides in an UPDATE see the old row, so a solved day stops counting. */
  recordGuess({ pub, name, pad, hits, at, guess }, day = gameDay(at)) {
    this.touch(pub, name);
    this.countActive(pub, day);
    const solved = hits === 5 ? 1 : 0;
    const row = this.q(`SELECT solved, log FROM results WHERE day = ? AND pub = ?`, day, pub)[0];
    if (row?.solved) return; // a solved day stops counting
    const log = [...JSON.parse(row?.log || '[]'), [guess, hits]];
    this.q(
      `INSERT INTO results (day, pub, tries, solved, pad, solved_at, log, first_at) VALUES (?, ?, 1, ?, ?, ?, ?, ?)
       ON CONFLICT(day, pub) DO UPDATE SET
         tries = tries + 1, pad = MAX(pad, excluded.pad), solved = excluded.solved,
         solved_at = excluded.solved_at, log = excluded.log, first_at = COALESCE(first_at, excluded.first_at)`,
      day, pub, solved, pad ? 1 : 0, solved ? at : null, JSON.stringify(log), at,
    );
    if (solved) this.judgeJewel(pub, day);
  }

  /** Whether the solve met the day's goal (shared/logic.js GOALS), from what the server itself saw. */
  /** A player's first guess of a day adds one to their cohort: those who started on the same day. */
  countActive(pub, day) {
    const [row] = this.q(`SELECT first, last FROM seen WHERE pub = ?`, pub);
    if (row?.last === day) return;
    const first = row?.first ?? day;
    this.q(`INSERT INTO seen (pub, first, last) VALUES (?, ?, ?) ON CONFLICT(pub) DO UPDATE SET last = excluded.last`, pub, first, day);
    this.q(
      `INSERT INTO cohorts (first, age, n) VALUES (?, ?, 1) ON CONFLICT(first, age) DO UPDATE SET n = n + 1`,
      first, dayNumber(day) - dayNumber(first),
    );
  }

  /** Daily players and how many of each day's newcomers came back, by days since their first game. */
  retention() {
    const active = new Map();
    const cohorts = new Map();
    for (const { first, age, n } of this.q(`SELECT first, age, n FROM cohorts ORDER BY first, age`)) {
      const day = shiftDay(first, age);
      const prev = active.get(day) ?? { day, active: 0, new: 0 };
      active.set(day, { ...prev, active: prev.active + n, new: prev.new + (age === 0 ? n : 0) });
      const cohort = cohorts.get(first) ?? { first, size: 0, back: {} };
      cohorts.set(first, age === 0 ? { ...cohort, size: n } : { ...cohort, back: { ...cohort.back, [age]: n } });
    }
    return { days: [...active.values()].sort((a, b) => a.day.localeCompare(b.day)), cohorts: [...cohorts.values()] };
  }

  /** A day as the server recorded it, for another device of the same player to continue; null if not played. */
  dayLog(pub, day) {
    const r = this.q(`SELECT log, pad, first_at, solved_at FROM results WHERE day = ? AND pub = ?`, day, pub)[0];
    const log = JSON.parse(r?.log || '[]').filter(([g]) => typeof g === 'string');
    if (!log.length) return null;
    return { guesses: log.map(([g]) => g), hits: Object.fromEntries(log), pad: Boolean(r.pad), start: r.first_at, end: r.solved_at };
  }

  profile(pub) {
    const r = this.q(`SELECT data FROM profiles WHERE pub = ?`, pub)[0];
    return r ? JSON.parse(r.data) : null;
  }

  saveProfile(pub, data, at = Date.now()) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    const json = JSON.stringify(data);
    if (json.length > MAX_PROFILE) return false;
    this.q(`INSERT INTO profiles (pub, data, at) VALUES (?, ?, ?) ON CONFLICT(pub) DO UPDATE SET data = excluded.data, at = excluded.at`, pub, json, at);
    return true;
  }

  judgeJewel(pub, day) {
    const goal = goalOf(day);
    const r = this.q(`SELECT log, pad, first_at, solved_at FROM results WHERE day = ? AND pub = ?`, day, pub)[0];
    const log = JSON.parse(r.log || '[]');
    // A row started before guesses were logged cannot be judged fairly, so it earns nothing.
    if (!goal || log.length === 0 || log.some(([g]) => typeof g !== 'string')) return;
    const game = { guesses: log.map(([g]) => g), hits: Object.fromEntries(log), pad: Boolean(r.pad), start: r.first_at, end: r.solved_at };
    if (GOALS[goal](game)) this.q(`UPDATE results SET jewel = 1 WHERE day = ? AND pub = ?`, day, pub);
  }

  /**
   * How a solved day compares with everyone else who solved it: the share of them who needed more
   * tries (ties do not count as beaten). Null until enough others have solved the day.
   */
  rankOf(pub, day = gameDay()) {
    const me = this.q(`SELECT tries FROM results WHERE day = ? AND pub = ? AND solved = 1`, day, pub)[0];
    if (!me) return null;
    const { peers, beaten } = this.q(
      `SELECT COUNT(*) AS peers, COALESCE(SUM(tries > ?), 0) AS beaten FROM results WHERE day = ? AND solved = 1 AND pub <> ?`,
      me.tries, day, pub,
    )[0];
    return peers < MIN_RANK_PEERS ? null : { beaten: Math.round((100 * beaten) / peers), peers };
  }

  markPad(pub, day = gameDay()) {
    this.q(`INSERT INTO results (day, pub, pad) VALUES (?, ?, 1) ON CONFLICT(day, pub) DO UPDATE SET pad = 1`, day, pub);
  }

  friendCount(pub) {
    return this.q(`SELECT COUNT(*) AS n FROM friends WHERE a = ?`, pub)[0].n;
  }

  /** Returns 'sent' | 'accepted' | 'friends' | 'self' | 'unknown' | 'full'. */
  request(from, to, at = Date.now()) {
    if (from === to) return 'self';
    if (!this.q(`SELECT 1 FROM players WHERE pub = ?`, to).length) return 'unknown';
    if (this.q(`SELECT 1 FROM friends WHERE a = ? AND b = ?`, from, to).length) return 'friends';
    // They already asked us: opening their link counts as accepting.
    if (this.q(`SELECT 1 FROM requests WHERE from_pub = ? AND to_pub = ?`, to, from).length) {
      return this.accept(from, to) ? 'accepted' : 'full';
    }
    const pending = this.q(`SELECT COUNT(*) AS n FROM requests WHERE to_pub = ?`, to)[0].n;
    if (this.friendCount(from) >= MAX_FRIENDS || pending >= MAX_PENDING) return 'full';
    this.q(`INSERT OR IGNORE INTO requests (from_pub, to_pub, at) VALUES (?, ?, ?)`, from, to, at);
    return 'sent';
  }

  /** `me` accepts the request `from` sent. */
  accept(me, from) {
    if (!this.q(`SELECT 1 FROM requests WHERE from_pub = ? AND to_pub = ?`, from, me).length) return false;
    this.q(`DELETE FROM requests WHERE (from_pub = ? AND to_pub = ?) OR (from_pub = ? AND to_pub = ?)`, from, me, me, from);
    if (this.friendCount(me) >= MAX_FRIENDS || this.friendCount(from) >= MAX_FRIENDS) return false;
    this.q(`INSERT OR IGNORE INTO friends (a, b) VALUES (?, ?), (?, ?)`, me, from, from, me);
    return true;
  }

  reject(me, from) {
    this.q(`DELETE FROM requests WHERE from_pub = ? AND to_pub = ?`, from, me);
  }

  cancel(me, to) {
    this.q(`DELETE FROM requests WHERE from_pub = ? AND to_pub = ?`, me, to);
  }

  unfriend(me, other) {
    this.q(`DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)`, me, other, other, me);
  }

  // ------------------------------------------------------------ reads

  nameOf(pub) {
    return this.q(`SELECT name FROM players WHERE pub = ?`, pub)[0]?.name ?? '';
  }

  /** Everyone whose view changes when `pub` changes: themselves, friends and pending counterparts. */
  related(pub) {
    const rows = this.q(
      `SELECT b AS p FROM friends WHERE a = ?
       UNION SELECT to_pub FROM requests WHERE from_pub = ?
       UNION SELECT from_pub FROM requests WHERE to_pub = ?`,
      pub, pub, pub,
    );
    return [pub, ...rows.map(r => r.p)];
  }

  state(pub, day = gameDay()) {
    const rows = this.q(
      `SELECT p.pub, p.name, COALESCE(r.tries, 0) AS tries, COALESCE(r.solved, 0) AS solved,
              COALESCE(r.pad, 0) AS pad, r.first_at AS firstAt, r.solved_at AS solvedAt, COALESCE(r.jewel, 0) AS jewel
       FROM players p LEFT JOIN results r ON r.pub = p.pub AND r.day = ?
       WHERE p.pub = ? OR p.pub IN (SELECT b FROM friends WHERE a = ?)`,
      day, pub, pub,
    )
      .map(r => ({ ...r, solved: Boolean(r.solved), pad: Boolean(r.pad), jewel: Boolean(r.jewel) }))
      .sort(compareRows);
    const incoming = this.q(
      `SELECT p.pub, p.name FROM requests q JOIN players p ON p.pub = q.from_pub WHERE q.to_pub = ? ORDER BY q.at`,
      pub,
    );
    const outgoing = this.q(
      `SELECT p.pub, p.name FROM requests q JOIN players p ON p.pub = q.to_pub WHERE q.from_pub = ? ORDER BY q.at`,
      pub,
    );
    return { type: 'state', rows, incoming, outgoing, week: this.weekly.board(pub, isoWeek(day)) };
  }

  /**
   * Everyone who opened today's safe, best first, plus the weekly equivalent.
   * ponytail: sorts every solver on each request; precompute per day if solvers reach the tens of thousands.
   */
  top(pub, day = gameDay()) {
    const rows = this.q(
      `SELECT r.pub, COALESCE(p.name, '') AS name, r.tries, 1 AS solved, r.pad, r.first_at AS firstAt, r.solved_at AS solvedAt, r.jewel
       FROM results r LEFT JOIN players p ON p.pub = r.pub WHERE r.day = ? AND r.solved = 1`,
      day,
    ).sort(compareRows);
    return { day: topOf(rows, pub), week: this.weekly.top(pub, isoWeek(day)) };
  }

  // ------------------------------------------------------------ transport

  notify(pubs) {
    const wanted = new Set(pubs);
    for (const ws of this.ctx.getWebSockets()) {
      const { pub, day } = ws.deserializeAttachment() ?? {};
      if (!pub || !wanted.has(pub)) continue;
      try {
        ws.send(JSON.stringify(this.state(pub, this.dayOf(day))));
      } catch {
        // Socket already closing; the runtime cleans it up.
      }
    }
  }

  /** The day a socket's player is on: the one they said hello with while it is still live, else the server's. */
  dayOf(day) {
    return isLiveDay(day) ? day : gameDay();
  }

  async ensureCleanup() {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
  }

  async alarm() {
    this.q(`DELETE FROM results WHERE day < ?`, shiftDay(gameDay(), -KEEP_DAYS));
    this.weekly.cleanup();
    this.purgeTransfers(Date.now());
    await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
  }

  // ------------------------------------------------------------ weekly reminders

  /** { action: 'subscribe' | 'unsubscribe', endpoint }. The service worker knows the player's language. */
  async pushRequest(req) {
    const { action, endpoint, pub, tz, weekly, daily } = await req.json();
    if (!isPushEndpoint(endpoint)) return Response.json({ error: 'invalid endpoint' }, { status: 400 });
    if (action === 'unsubscribe') {
      this.q(`DELETE FROM push_subs WHERE endpoint = ?`, endpoint);
      return new Response(null, { status: 204 });
    }
    if (action === 'kind') return Response.json({ kind: this.q(`SELECT last_kind FROM push_subs WHERE endpoint = ?`, endpoint)[0]?.last_kind ?? 'week' });
    if (action !== 'subscribe') return Response.json({ error: 'invalid request' }, { status: 400 });
    const known = this.q(`SELECT 1 FROM push_subs WHERE endpoint = ?`, endpoint).length > 0;
    if (!known && this.q(`SELECT COUNT(*) AS n FROM push_subs`)[0].n >= MAX_PUSH_SUBS) return Response.json({ error: 'full' }, { status: 503 });
    // An older app sends the endpoint alone: the Monday reminder, on the server's calendar.
    this.q(
      `INSERT INTO push_subs (endpoint, at, pub, tz, weekly, daily) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET pub = excluded.pub, tz = excluded.tz, weekly = excluded.weekly, daily = excluded.daily`,
      endpoint, Date.now(), isPub(pub) ? pub : null, isTimeZone(tz) ? tz : null, weekly === false ? 0 : 1, daily === true ? 1 : 0,
    );
    return new Response(null, { status: 204 });
  }

  /**
   * Reminders, from an hourly cron, each on the subscriber's own clock. Returns how many were sent.
   * Weekly: once their Monday has begun. Daily: at DAILY_HOUR, only to a player who opened yesterday's safe
   * and not yet today's, so it is sent while a streak is at stake and never to someone who has moved on.
   * A push carries no text, so the service worker asks which kind it was (`kind`). Neither outlives the part
   * of the day it is about (TTL): a reminder delivered the next morning would be wrong.
   */
  async pushTick(now = Date.now(), fetchFn = fetch) {
    if (!this.env?.VAPID_KEY) return 0;
    const legacyWeek = this.q(`SELECT v FROM kv WHERE k = 'pushed'`)[0]?.v; // sent before reminders were per subscriber
    const due = [];
    for (const s of this.q(`SELECT endpoint, pub, tz, weekly, daily, sent_week, sent_day FROM push_subs`)) {
      const { day, hour } = clockIn(s.tz, now);
      const week = isoWeek(day);
      const monday = new Date(`${day}T00:00:00Z`).getUTCDay() === 1;
      if (s.weekly && monday && hour < 12 && (s.sent_week ?? legacyWeek) !== week) {
        this.q(`UPDATE push_subs SET sent_week = ?, last_kind = 'week' WHERE endpoint = ?`, week, s.endpoint);
        due.push({ endpoint: s.endpoint, ttl: (12 - hour) * 3600 });
      } else if (s.daily && s.pub && hour === DAILY_HOUR && s.sent_day !== day && this.streakAtStake(s.pub, day)) {
        this.q(`UPDATE push_subs SET sent_day = ?, last_kind = 'day' WHERE endpoint = ?`, day, s.endpoint);
        due.push({ endpoint: s.endpoint, ttl: (24 - DAILY_HOUR - 1) * 3600 });
      }
    }
    const jwk = JSON.parse(this.env.VAPID_KEY);
    let sent = 0;
    for (let i = 0; i < due.length; i += PUSH_BATCH) {
      const results = await Promise.allSettled(due.slice(i, i + PUSH_BATCH).map(d => sendPush(d.endpoint, jwk, PUSH_SUBJECT, fetchFn, d.ttl)));
      results.forEach((r, k) => {
        if (r.status === 'fulfilled' && (r.value === 404 || r.value === 410)) this.q(`DELETE FROM push_subs WHERE endpoint = ?`, due[i + k].endpoint);
        else if (r.status === 'fulfilled' && r.value < 300) sent++;
        else console.error('Push failed:', r.status === 'fulfilled' ? r.value : r.reason);
      });
    }
    return sent;
  }

  /** Played yesterday, not yet today: one more missed day ends the streak. */
  streakAtStake(pub, day) {
    return this.q(`SELECT last FROM seen WHERE pub = ?`, pub)[0]?.last === shiftDay(day, -1);
  }

  /** Internal weekly API: { action: 'view' | 'guess', pub, name, week, guess }. */
  async weekRequest(req) {
    const { action, pub, name, week, guess, pad, day } = await req.json();
    const today = this.dayOf(day); // the player's own date: their week and their daily ration follow it
    await this.ensureCleanup();
    // Just looking creates no player row; the first try does.
    if (action === 'view') return Response.json(await this.weekly.view(pub, isoWeek(today), today));
    this.touch(pub, name);
    const { status, body } = await this.weekly.guess(pub, week, guess, Date.now(), pad, today);
    if (status === 200) this.notify(this.related(pub));
    return Response.json(body, { status });
  }

  // ------------------------------------------------------------ profile transfer

  /** Counts one event for `key` this minute; true once the count is past `max`. Kept in memory: a restart only forgives. */
  over(key, max, now) {
    const minute = Math.floor(now / 60_000);
    this.counts ??= new Map();
    if (this.counts.size > 10_000) this.counts.clear();
    const c = this.counts.get(key);
    const n = c?.minute === minute ? c.n : 0;
    return n >= max;
  }

  count(key, now) {
    const minute = Math.floor(now / 60_000);
    this.counts ??= new Map();
    const c = this.counts.get(key);
    this.counts.set(key, { minute, n: (c?.minute === minute ? c.n : 0) + 1 });
  }

  purgeTransfers(now) {
    this.q(`DELETE FROM transfers WHERE expires < ?`, now);
  }

  createTransfer(player, data, now = Date.now(), ip = '') {
    this.purgeTransfers(now);
    if (this.over(`create:${ip}`, LIMITS.create, now)) return { limited: true };
    this.count(`create:${ip}`, now);
    if (data.length > MAX_TRANSFER) return { error: 'too large' };
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'invalid' };
    this.q(`DELETE FROM transfers WHERE player = ?`, player); // one live code per player
    if (this.q(`SELECT COUNT(*) AS n FROM transfers`)[0].n >= MAX_LIVE_TRANSFERS) return { error: 'busy' };
    let code;
    do code = newCode();
    while (this.q(`SELECT 1 FROM transfers WHERE code = ?`, code).length);
    const expires = now + TRANSFER_MS;
    this.q(`INSERT INTO transfers (code, player, data, expires) VALUES (?, ?, ?, ?)`, code, player, data, expires);
    return { code, expires };
  }

  /** One claim per code. Wrong codes are counted per address, so a guesser only locks themselves out. */
  claimTransfer(code, now = Date.now(), ip = '') {
    this.purgeTransfers(now);
    if (this.over(`fail:${ip}`, LIMITS.fail, now) || this.over('fail:*', LIMITS.failAll, now)) return { limited: true };
    const row = this.q(`SELECT player, data FROM transfers WHERE code = ?`, code)[0];
    if (!row) {
      this.count(`fail:${ip}`, now);
      this.count('fail:*', now);
      return { error: 'not found' };
    }
    this.q(`DELETE FROM transfers WHERE code = ?`, code);
    return { player: row.player, data: row.data };
  }

  async transferRequest(req) {
    const { action, player, data, code, ip } = await req.json();
    const res = action === 'create' ? this.createTransfer(player, data, Date.now(), ip) : this.claimTransfer(code, Date.now(), ip);
    const status = res.limited ? 429 : { 'too large': 413, invalid: 400, busy: 503, 'not found': 404 }[res.error] ?? 200;
    return Response.json(res, { status });
  }

  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === '/transfer' && req.method === 'POST') return this.transferRequest(req);
    if (pathname === '/week' && req.method === 'POST') return this.weekRequest(req);
    if (pathname === '/push' && req.method === 'POST') return this.pushRequest(req);
    if (pathname === '/top' && req.method === 'POST') {
      const { pub, day } = await req.json();
      return Response.json(this.top(pub, day));
    }
    if (pathname === '/stats') return Response.json(this.retention());
    if (pathname === '/day' && req.method === 'POST') {
      const { pub, day } = await req.json();
      return Response.json(this.dayLog(pub, day));
    }
    if (pathname === '/profile' && req.method === 'POST') {
      const { pub, action, data } = await req.json();
      if (action === 'get') return Response.json(this.profile(pub));
      return this.saveProfile(pub, data) ? new Response(null, { status: 204 }) : Response.json({ error: 'invalid profile' }, { status: 400 });
    }
    if (pathname === '/push-tick' && req.method === 'POST') return Response.json({ sent: await this.pushTick() });
    // Internal: a guess scored by the Worker.
    if (pathname === '/guess' && req.method === 'POST') {
      const event = await req.json();
      const day = event.day ?? gameDay(event.at);
      this.recordGuess(event, day);
      await this.ensureCleanup();
      this.notify(this.related(event.pub));
      return Response.json({ rank: event.hits === 5 ? this.rankOf(event.pub, day) : null });
    }
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // Client messages (all but hello need a prior hello on the socket):
  //   { type: 'hello', player, name, pad, day }  identify, set nickname, report notepad use and the player's date
  //   { type: 'request', to } | { type: 'accept', from } | { type: 'reject', from }
  //   { type: 'cancel', to }  | { type: 'unfriend', pub } | { type: 'pad' }
  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'hello') {
      if (!isPlayer(msg.player)) return;
      const pub = await publicId(msg.player);
      const day = isLiveDay(msg.day) ? msg.day : undefined;
      ws.serializeAttachment({ pub, day });
      this.touch(pub, cleanName(msg.name));
      if (msg.pad === true) this.markPad(pub, this.dayOf(day));
      this.notify(this.related(pub));
      return;
    }

    const { pub: me, day } = ws.deserializeAttachment() ?? {};
    if (!me) return;
    const other = msg.to ?? msg.from ?? msg.pub;
    if (msg.type === 'pad') {
      this.markPad(me, this.dayOf(day));
      this.notify(this.related(me));
      return;
    }
    if (!isPub(other)) return;

    if (msg.type === 'request') {
      const result = this.request(me, other);
      ws.send(JSON.stringify({ type: 'ack', action: 'request', result, name: this.nameOf(other) }));
    } else if (msg.type === 'accept') {
      if (this.accept(me, other)) ws.send(JSON.stringify({ type: 'ack', action: 'accept', result: 'accepted', name: this.nameOf(other) }));
    } else if (msg.type === 'reject') {
      this.reject(me, other);
    } else if (msg.type === 'cancel') {
      this.cancel(me, other);
    } else if (msg.type === 'unfriend') {
      this.unfriend(me, other);
    } else {
      return;
    }
    this.notify([me, other]);
  }

  webSocketClose(ws, code) {
    try {
      ws.close(code, 'closing');
    } catch {
      // Already closed.
    }
  }
}
