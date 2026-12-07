// Pure game rules, shared by the browser and the Worker.

export const LEN = 5;
const DAY_MS = 864e5;

/**
 * The daily safe changes at each player's own midnight; a date names the same code everywhere.
 * GAME_TZ is the server's own calendar: the weekly game, clean-up, and anyone who does not say which day they are on.
 */
export const GAME_TZ = 'Europe/Prague';
export const gameDay = (now = Date.now()) => new Date(now).toLocaleDateString('sv', { timeZone: GAME_TZ });

/** The calendar date on this device: the day its player is on. */
export const localDay = (now = new Date()) => new Date(now).toLocaleDateString('sv');
/** Milliseconds until this device's midnight, when the next daily safe arrives. */
export function msUntilLocalMidnight(now = new Date()) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) - d;
}

/** Every date that is "today" somewhere right now, oldest first: timezones run from UTC-12 to UTC+14. */
export function liveDays(now = Date.now()) {
  const utc = ms => new Date(ms).toISOString().slice(0, 10);
  const days = [];
  for (let day = utc(now - 12 * 3600e3); day <= utc(now + 14 * 3600e3); day = shiftDay(day, 1)) days.push(day);
  return days;
}
export const isLiveDay = (day, now = Date.now()) => liveDays(now).includes(day);

/** The date and hour on the wall clock of `tz` (an IANA name); GAME_TZ when it is missing. */
export function clockIn(tz, now = Date.now()) {
  const wall = new Date(now).toLocaleString('sv', { timeZone: tz || GAME_TZ }); // "2026-12-07 19:05:00"
  return { day: wall.slice(0, 10), hour: Number(wall.slice(11, 13)) };
}
/** A timezone name the runtime knows, as a browser reports it. */
export function isTimeZone(tz) {
  if (typeof tz !== 'string' || tz.length > 64) return false;
  try {
    new Date(0).toLocaleString('sv', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Milliseconds until midnight in GAME_TZ. */
export function msUntilNextDay(now = Date.now()) {
  // A Date whose local fields read as wall-clock time in GAME_TZ; good enough for a countdown.
  const wall = new Date(new Date(now).toLocaleString('en-US', { timeZone: GAME_TZ }));
  return new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() + 1) - wall;
}

/**
 * Some days the code obeys one public rule. It is picked from the date alone (not the secret), so the
 * browser can show it before the first guess. Each rule rules out at most ~40% of codes, worth half a
 * try at most, so the day feels different without getting much easier.
 */
// Same as GOALS below: changing this list reshuffles every published day.
export const RULES = {
  nozero: c => !c.includes('0'),
  pair: c => new Set(c).size < c.length,
  ends: c => c[0] !== c.at(-1),
};
const RULE_NAMES = Object.keys(RULES);
/** Days before this keep their original codes. */
export const RULES_FROM = '2026-11-23';

// murmur3 finalizer: consecutive day numbers land far apart, so the schedule shows no pattern.
function mix(n) {
  let h = n;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The rule for `day` or null; a bit over two days a week have one. */
export const ruleOf = day => (day < RULES_FROM ? null : RULE_NAMES[mix(dayNumber(day)) % 8] ?? null);

/**
 * An optional jewel (the UI name) for solving the day a certain way. One per day, the same for everyone; it never
 * changes the tier or the streak. `g` = { guesses, hits, pad, start, end } with ms timestamps of the
 * first guess and the solve. Rules about every guess skip the winning one: it has to be the code.
 */
const hitsOf = g => g.guesses.map(x => g.hits[x] ?? 0);
const before = g => g.guesses.slice(0, -1);
const first = g => g.guesses[0] ?? '';
const changed = (a, b) => [...a].filter((d, i) => d !== b[i]).length;
const steps = g => g.guesses.slice(1).map((x, i) => changed(x, g.guesses[i]));
const minutes = g => (g.start != null && g.end != null ? (g.end - g.start) / 60e3 : Infinity);
const hourAt = ms => (ms == null ? null : Number(new Date(ms).toLocaleString('en-GB', { timeZone: GAME_TZ, hour: '2-digit', hour12: false })) % 24);
// Do not edit, reorder or append in place: every day's draw (and gem colour) depends on this list, so a
// change reshuffles days players already saw. A new list must start from a future date (see the schedule test).
export const GOALS = {
  tries7: g => g.guesses.length <= 7,
  tries5: g => g.guesses.length <= 5,
  six: g => g.guesses.length === 6,
  fast: g => minutes(g) <= 3,
  calm: g => minutes(g) <= 10,
  early: g => hourAt(g.end) != null && hourAt(g.end) < 9,
  owl: g => hourAt(g.end) >= 22,
  nopad: g => !g.pad,
  onequiet: g => hitsOf(g).filter(h => h === 0).length <= 1,
  climb: g => hitsOf(g).every((h, i, a) => !i || h >= a[i - 1]),
  records: g => hitsOf(g).filter((h, i, a) => h > Math.max(0, ...a.slice(0, i))).length >= 3,
  careful: g => steps(g).every(n => n <= 2),
  bold: g => steps(g).every(n => n >= 3),
  distinct: g => before(g).every(x => new Set(x).size === x.length),
  heads: g => new Set(before(g).map(x => x[0])).size === before(g).length,
  nozero: g => before(g).every(x => !x.includes('0')),
  seven: g => before(g).every(x => x.includes('7')),
  evens: g => /^[02468]+$/.test(first(g)),
  odds: g => /^[13579]+$/.test(first(g)),
  mono: g => /^(\d)\1+$/.test(first(g)),
  palin: g => first(g) !== '' && first(g) === [...first(g)].reverse().join(''),
  rising: g => /^\d+$/.test(first(g)) && [...first(g)].every((d, i, a) => !i || d > a[i - 1]),
  sum20: g => first(g) !== '' && [...first(g)].reduce((t, d) => t + Number(d), 0) === 20,
};
// A badge the day's rule makes free (nozero) or impossible is not drawn that day. Every guess has to obey the
// rule, so `pair` rules out a guess of distinct or rising digits, and `ends` a first guess that reads the same
// from both ends. The longer list only applies from GOAL_SKIP_FROM: earlier days keep the draw players saw.
const GOAL_SKIP_OLD = { nozero: ['nozero'] };
const GOAL_SKIP = { nozero: ['nozero'], pair: ['distinct', 'rising'], ends: ['mono', 'palin'] };
export const GOAL_SKIP_FROM = '2026-12-08';
const GOAL_NAMES = Object.keys(GOALS);
/** Each goal has its own gem colour: a hue turn of the pink gem drawn in app.css. */
export const goalHue = goal => (goal ? `${(GOAL_NAMES.indexOf(goal) * 137) % 360}deg` : null);
/** Never the same badge two days running: each day draws from the ones yesterday did not use. */
export function goalOf(day) {
  if (day < RULES_FROM) return null;
  let goal = null;
  // ponytail: walks from RULES_FROM, a few hundred steps per call; cache if it ever shows in a profile
  for (let n = dayNumber(RULES_FROM); n <= dayNumber(day); n++) {
    const d = shiftDay(FIRST_DAY, n - 1);
    const skip = (d < GOAL_SKIP_FROM ? GOAL_SKIP_OLD : GOAL_SKIP)[ruleOf(d)] ?? [];
    const pool = GOAL_NAMES.filter(g => g !== goal && !skip.includes(g));
    goal = pool[mix(n + 0x9e3779b9) % pool.length];
  }
  return goal;
}

/** Number of digits that match the code exactly by position. */
export const scoreOf = (guess, code) => [...guess].filter((d, i) => d === code[i]).length;

/** Shift a YYYY-MM-DD date string by n days (UTC-based, so DST never skews it). */
export const shiftDay = (day, n) => new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);

/** Add one won game to the totals: try sum, fewest tries and the reward tier it earned. */
const addGame = (stats, tries, pad) => {
  const tier = tierOf(tries, pad);
  return {
    ...stats,
    sum: (stats.sum || 0) + tries,
    min: stats.min == null ? tries : Math.min(stats.min, tries),
    tiers: { ...stats.tiers, [tier]: (stats.tiers?.[tier] || 0) + 1 },
  };
};

/** Record a win for `day` solved in `tries` attempts. Returns the same object if the day already counted. */
export function nextStats(stats, day, tries, pad = false) {
  if (stats.last === day) return stats;
  const streak = stats.last === shiftDay(day, -1) ? stats.streak + 1 : 1;
  return addGame({ ...stats, won: stats.won + 1, streak, best: Math.max(stats.best, streak), last: day }, tries, pad);
}

/**
 * Stats saved before tiers existed only kept a 1..10 / 11+ histogram. Rebuild the totals from it,
 * taking exact tries and notepad use from `saved` games still on the device where one matches.
 */
export function upgradeStats(stats, saved = []) {
  if (stats.tiers) return stats;
  const pool = [...saved];
  const take = match => { const i = pool.findIndex(match); return i < 0 ? null : pool.splice(i, 1)[0]; };
  let next = { ...stats, sum: 0, min: null, tiers: {} };
  for (const [k, n] of Object.entries(stats.hist || {})) {
    const over = k === '11+';
    for (let j = 0; j < n; j++) {
      const g = take(over ? x => x.tries > 10 : x => x.tries === Number(k)) ?? { tries: over ? 11 : Number(k), pad: false };
      next = addGame(next, g.tries, g.pad);
    }
  }
  return next;
}

/** Average tries per won game, one decimal; null before the first win. */
export const avgTries = stats => (stats.won ? Math.round((10 * (stats.sum || 0)) / stats.won) / 10 : null);

/** The streak as it should be displayed today: it lapses once a whole day is skipped. */
export const streakNow = (stats, day) => (stats.last === day || stats.last === shiftDay(day, -1) ? stats.streak : 0);

/**
 * Every code consistent with all `[guess, hits]` pairs.
 * Brute force over all 10^5 codes; takes a few milliseconds, cheaper than anything clever.
 */
export function consistentCodes(known) {
  const left = [];
  for (let i = 0; i < 10 ** LEN; i++) {
    const code = String(i).padStart(LEN, '0');
    if (known.every(([guess, hits]) => scoreOf(guess, code) === hits)) left.push(code);
  }
  return left;
}

/** For each slot, how many of `codes` have each digit there: counts[slot][digit]. */
export function digitCounts(codes) {
  const counts = Array.from({ length: LEN }, () => Array(10).fill(0));
  for (const code of codes) for (let p = 0; p < LEN; p++) counts[p][code[p]]++;
  return counts;
}

/** The day the game launched: day #001, and the oldest day the archive offers. */
export const FIRST_DAY = '2026-11-18';
const ARCHIVE_DAYS = 30;

export const dayNumber = day => Math.round((Date.parse(day) - Date.parse(FIRST_DAY)) / DAY_MS) + 1;

/** Past days that can still be replayed, newest first. They never count toward the streak or stats. */
export function archiveDays(today) {
  const days = [];
  for (let n = 1; n <= ARCHIVE_DAYS; n++) {
    const day = shiftDay(today, -n);
    if (day < FIRST_DAY) break;
    days.push(day);
  }
  return days;
}

/**
 * The reward a solved safe shows (glow colour and what lies inside): fewer tries, richer safe.
 * `limits` are the inclusive try counts for pink, gold and purple; above them it is blue.
 * The automatic notepad always earns silver.
 */
export const TIERS = ['pink', 'gold', 'purple', 'blue'];
export function tierOf(tries, pad, limits = [10, 14, 20]) {
  if (pad) return 'silver';
  const i = limits.findIndex(l => tries <= l);
  return TIERS[i < 0 ? TIERS.length - 1 : i];
}
