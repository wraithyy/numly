// Weekly game rules, shared by the Worker, the browser and the tests.
// A week = one game type + 0-2 modifiers, all drawn from secret bytes (HMAC of the week), so the
// draw is random but identical for everyone. The spec is public; the secret stays on the server.
import { LEN, gameDay, localDay, shiftDay, tierOf } from './logic.js';
import { makeCipher } from './cipher.js';

export const TYPES = ['big', 'cipher', 'grid', 'heist'];
// The draw still picks from the original pools and drops retired modifiers afterwards, so every
// other week keeps exactly the draw it always had. Liar: players could not tell a lie from their
// own mistake. Cipher timer: the clues can be solved on paper before the clock ever starts.
const POOL_MODS = ['hex', 'liar', 'sum', 'mastermind', 'alarm', 'timer'];
const POOL = { big: POOL_MODS, cipher: ['sum', 'timer'], grid: ['alarm', 'timer'], heist: POOL_MODS };
const RETIRED = { big: ['liar'], cipher: ['timer'], grid: [], heist: ['liar'] };
export const MODS = POOL_MODS.filter(m => m !== 'liar');
export const ALLOWED = Object.fromEntries(TYPES.map(type => [type, POOL[type].filter(m => !RETIRED[type].includes(m))]));
/**
 * The week each type joins the draw. A running week must never change its draw, so a new type
 * only enters from a future week; ISO week strings compare correctly as plain strings.
 */
export const READY_FROM = { big: '2026-W47', cipher: '2026-W48', grid: '2026-W48', heist: '2026-W48' };
export const readyTypes = week => {
  const ready = Object.keys(READY_FROM).filter(type => READY_FROM[type] <= week);
  return ready.length ? ready : ['big'];
};

const MAX_MODS = 2;
// The weekly game never locks: it is rationed per day so it is worth coming back to.
// Simulated: a methodical player needs ~12 tries for 6 digits and ~45 for a whole heist, a casual
// one about 2.5 times that, so the ration lets the first finish in a few days and the second by
// Sunday. Alarm tightens it; a hex heist gets half as many again.
const PER_DAY = { big: 10, grid: 8, heist: 24, cipher: 1 }; // cipher: the clues decide it
const ALARM_PER_DAY = { big: 7, grid: 6, heist: 16 };
// Cipher clues come out from Monday to Thursday, so a strong solver cannot finish on day one.
const CLUE_DAYS = 4;
const GRID_SIZE = 5;
const HEIST_SAFES = 5;
const HEIST_LEN = 4;
const DIGITS = '0123456789ABCDEF';

// ---------------------------------------------------------------- calendar

/** ISO week ('2026-W47') of a YYYY-MM-DD day. */
export function isoWeek(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7)); // the week's Thursday decides the year
  const year = d.getUTCFullYear();
  const week = 1 + Math.floor((d - Date.UTC(year, 0, 1)) / 864e5 / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** The game week, decided like the game day: by the clock in Europe/Prague. */
export const gameWeek = (now = Date.now()) => isoWeek(gameDay(now));
/** The week on this device's calendar: the one its player is in. */
export const localWeek = (now = new Date()) => isoWeek(localDay(now));

/** Monday (YYYY-MM-DD) of an ISO week. */
export function weekStartDay(week) {
  const [year, w] = week.split('-W').map(Number);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const monday = Date.UTC(year, 0, 4 - ((jan4.getUTCDay() + 6) % 7) + (w - 1) * 7);
  return new Date(monday).toISOString().slice(0, 10);
}

export const previousWeek = week => isoWeek(shiftDay(weekStartDay(week), -7));

// ---------------------------------------------------------------- stats (kept in the browser, like the daily ones)

export const WEEK_BUCKETS = ['1–5', '6–10', '11–15', '16–20', '21+'];
export const weekBucket = tries => (tries > 20 ? '21+' : WEEK_BUCKETS[Math.floor((tries - 1) / 5)]);

/** Record a solved week. Returns the same object if the week already counted. */
export function nextWeekStats(stats, week, tries) {
  if (stats.last === week) return stats;
  const streak = stats.last === previousWeek(week) ? stats.streak + 1 : 1;
  const bucket = weekBucket(tries);
  return {
    won: stats.won + 1,
    streak,
    best: Math.max(stats.best, streak),
    last: week,
    hist: { ...stats.hist, [bucket]: (stats.hist[bucket] || 0) + 1 },
  };
}

/** The weekly streak as shown now: it lapses once a whole week is skipped. */
export const weekStreakNow = (stats, week) => (stats.last === week || stats.last === previousWeek(week) ? stats.streak : 0);

// ---------------------------------------------------------------- the draw

/** sfc32 seeded with 128 bits of the secret bytes: deterministic, and unguessable without them. */
export function rngFrom(bytes) {
  let [a, b, c, d] = [0, 4, 8, 12].map(i => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0);
  return () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
}

const pick = (rng, list) => list[rng() % list.length];

function drawMods(rng, type) {
  const pool = [...POOL[type]];
  const count = rng() % (MAX_MODS + 1);
  const mods = [];
  for (let i = 0; i < count; i++) mods.push(...pool.splice(rng() % pool.length, 1));
  return mods.filter(m => ALLOWED[type].includes(m)).sort((x, y) => MODS.indexOf(x) - MODS.indexOf(y));
}

const randomCode = (rng, len, base) => Array.from({ length: len }, () => DIGITS[rng() % base]).join('');
const digitSum = code => [...code].reduce((s, c) => s + parseInt(c, 16), 0);

/** Type and modifiers only: cheap, so the draw itself can be tested over many seeds. */
export function drawRules(rng, ready) {
  const type = pick(rng, ready);
  return { type, mods: drawMods(rng, type) };
}

/**
 * The week's game from its secret bytes. `force` ({ type, mods }) pins the draw for local testing.
 * Returns { spec, secret }: spec is safe to publish (see publicSpec), secret never leaves the server.
 */
export function makeWeek(bytes, ready = ['big'], force = null) {
  const rng = rngFrom(bytes);
  const { type, mods } = force ?? drawRules(rng, ready);
  const has = m => mods.includes(m);

  if (type === 'cipher') {
    const code = randomCode(rng, LEN, 10); // cipher.js searches codes of the daily length
    const sum = has('sum') ? { sum: digitSum(code) } : {};
    const clues = makeCipher(rng, code, has('sum'));
    return { spec: { type, mods, len: LEN, base: 10, perDay: PER_DAY.cipher, clues, ...sum }, secret: { code } };
  }

  if (type === 'grid') {
    const code = randomCode(rng, GRID_SIZE * GRID_SIZE, 10);
    const spec = { type, mods, len: code.length, base: 10, size: GRID_SIZE, ...limits(type, has('alarm')) };
    return { spec, secret: { code } };
  }

  if (type === 'heist') return makeHeist(rng, type, mods);

  const base = has('hex') ? 16 : 10;
  const len = base === 16 ? 5 : 6; // eight digits proved too many to hold in your head
  const code = randomCode(rng, len, base);
  const spec = {
    type,
    mods,
    len,
    base,
    ...limits(type, has('alarm')),
    ...(has('sum') && { sum: digitSum(code) }),
  };
  return { spec, secret: { code } };
}

const limits = (type, alarm, hex = false) => {
  const perDay = (alarm ? ALARM_PER_DAY : PER_DAY)[type];
  return { perDay: hex ? perDay * 1.5 : perDay };
};

/**
 * A chain of safes. Each safe shares one character with the previous one; that link is part of the
 * secret and is shown to a player only once they open the earlier safe.
 */
function makeHeist(rng, type, mods) {
  const has = m => mods.includes(m);
  const base = has('hex') ? 16 : 10;
  const codes = [randomCode(rng, HEIST_LEN, base)];
  const links = [];
  for (let i = 1; i < HEIST_SAFES; i++) {
    const at = rng() % HEIST_LEN;
    const from = rng() % HEIST_LEN;
    const chars = [...randomCode(rng, HEIST_LEN, base)];
    chars[at] = codes[i - 1][from];
    codes.push(chars.join(''));
    links.push({ at, from });
  }
  const spec = {
    type,
    mods,
    len: HEIST_LEN,
    base,
    safes: HEIST_SAFES,
    ...limits(type, has('alarm'), has('hex')),
    ...(has('sum') && { sums: codes.map(digitSum) }),
  };
  return { spec, secret: { codes, links } };
}

/** How many of `total` cipher clues are out on day `dayIndex` of the week (0 = Monday). */
export const cluesOut = (total, dayIndex) => Math.min(total, Math.ceil((total * (dayIndex + 1)) / CLUE_DAYS));

/** The spec as players see it on day `dayIndex` of its week: a cipher shows only the clues out so far. */
export const publicSpec = (spec, dayIndex = 6) =>
  spec.clues ? { ...spec, clues: spec.clues.slice(0, cluesOut(spec.clues.length, dayIndex)), cluesTotal: spec.clues.length } : { ...spec };

/** Day of the week (0 = Monday) of a game day. */
export const weekDayIndex = (week, day) => Math.round((Date.parse(day) - Date.parse(weekStartDay(week))) / 864e5);

/** A rough label for the week's card, from the simulated try counts: easy, medium or hard. */
export function difficulty(spec) {
  const has = m => spec.mods.includes(m);
  const score = { big: 1, cipher: 1, grid: 2, heist: 1 }[spec.type] + has('hex') + has('alarm') - (has('sum') || has('mastermind'));
  return score <= 0 ? 'easy' : score === 1 ? 'medium' : 'hard';
}

// ---------------------------------------------------------------- a guess

export function isGuess(spec, guess) {
  if (typeof guess !== 'string' || guess.length !== spec.len) return false;
  const allowed = DIGITS.slice(0, spec.base ?? 10);
  return [...guess].every(c => allowed.includes(c));
}

/** Matches by multiset, regardless of position. */
function common(a, b) {
  const counts = {};
  for (const c of a) counts[c] = (counts[c] || 0) + 1;
  let n = 0;
  for (const c of b) if (counts[c] > 0) { counts[c]--; n++; }
  return n;
}

/**
 * Feedback for a guess against `code` (for a heist: the safe being cracked).
 * A grid also reports hits per row and column.
 */
export function judge(spec, secret, guess, code = secret.code) {
  const solved = guess === code;
  const exact = [...guess].map((c, i) => c === code[i]);
  const hits = exact.filter(Boolean).length;
  if (spec.type === 'grid') {
    const rows = Array(spec.size).fill(0);
    const cols = Array(spec.size).fill(0);
    exact.forEach((hit, i) => {
      if (!hit) return;
      rows[Math.floor(i / spec.size)]++;
      cols[i % spec.size]++;
    });
    return { hits, rows, cols, solved };
  }
  if (spec.mods.includes('mastermind')) return { hits, near: common(guess, code) - hits, solved };
  return { hits, solved };
}

// ---------------------------------------------------------------- ranking

/**
 * Friends board order. Solved first: fewest tries, then earliest solve; with `timer`, the
 * shortest first-try-to-solve duration wins and tries break ties. Unsolved: playing before idle, then most progress.
 */
export const compareWeek = spec => (a, b) => {
  if (a.solved !== b.solved) return a.solved ? -1 : 1;
  if (!a.solved) return Number(b.tries > 0) - Number(a.tries > 0) || (b.progress ?? 0) - (a.progress ?? 0) || a.tries - b.tries;
  if (spec.mods.includes('timer')) return a.solvedAt - a.firstAt - (b.solvedAt - b.firstAt) || a.tries - b.tries;
  return a.tries - b.tries || a.solvedAt - b.solvedAt;
};

// ---------------------------------------------------------------- automatic notepad

const PAD_MAX_CODES = 2 ** 21; // a 6-digit or 5-hex safe; 8 digits would freeze the phone

/** The automatic notepad: not for a grid (too big) or a cipher (it would solve the clues). */
export const padAllowed = spec => (spec.type === 'big' || spec.type === 'heist') && spec.base ** spec.len <= PAD_MAX_CODES;

/**
 * Codes still consistent with the tries: { left, counts[slot][char index] }.
 * `sum` is the published digit sum; `fixed` ({ at, char }) a heist link already revealed.
 */
export function candidates(spec, tries, { sum = null, fixed = null } = {}) {
  const { len, base } = spec;
  const mastermind = spec.mods.includes('mastermind');
  const counts = Array.from({ length: len }, () => Array(base).fill(0));
  let left = 0;
  for (let n = 0; n < base ** len; n++) {
    const code = n.toString(base).toUpperCase().padStart(len, '0');
    if (fixed && code[fixed.at] !== fixed.char) continue;
    if (sum !== null && digitSum(code) !== sum) continue;
    const fits = tries.every(t => {
      let hits = 0;
      for (let i = 0; i < len; i++) if (t.guess[i] === code[i]) hits++;
      return hits === t.hits && (!mastermind || common(t.guess, code) - hits === t.near);
    });
    if (!fits) continue;
    left++;
    for (let i = 0; i < len; i++) counts[i][DIGITS.indexOf(code[i])]++;
  }
  return { left, counts };
}

/** The weekly reward tier, counted in days of the daily ration: within 1, 2, 4 days, or later. */
export const weekTier = (spec, tries, pad) => tierOf(tries, pad, [1, 2, 4].map(d => d * spec.perDay));

// ---------------------------------------------------------------- timer

/** Time from a player's first try to the solving one (timer weeks rank by it). */
export const solveTime = r => (r.solvedAt != null && r.firstAt != null ? r.solvedAt - r.firstAt : null);

/** 0:42, 12:05, 3:04:05, or 2d 03:04:05 with a localized day unit. */
export function clockText(ms, dayUnit = 'd') {
  const s = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(s / 86400);
  const [h, m, sec] = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60];
  const two = n => String(n).padStart(2, '0');
  if (days) return `${days}${dayUnit} ${two(h)}:${two(m)}:${two(sec)}`;
  return h ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}
