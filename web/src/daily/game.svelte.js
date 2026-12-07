// Daily game state and actions. Components render this state; the timing of the reveal
// (tumbler clicks, LEDs, the door) is driven from here.
import { GOALS, LEN, RULES, archiveDays, consistentCodes, goalHue, goalOf, ruleOf, dayNumber, digitCounts, localDay, nextStats, tierOf, upgradeStats } from '../../../shared/logic.js';
import { load, store } from '../lib/storage.js';
import { restartAnimation, vibrate } from '../lib/dom.js';
import { payoff, winSequence } from '../lib/reveal.js';
import { player, sfx, ui } from '../lib/app.svelte.js';
import { onRemoteStats, syncProfile } from '../lib/profile.js';
import { mergeDay } from '../../../shared/sync.js';

export const today = localDay(); // each player's own date; the server accepts any day that is today somewhere
// `/?day=YYYY-MM-DD` replays a past safe from the archive; anything else is today's.
const asked = new URLSearchParams(location.search).get('day');
export const archived = archiveDays(today).includes(asked);
export const day = archived ? asked : today;
export const dayNo = String(dayNumber(day)).padStart(3, '0');
/** Public twists of the day (shared/logic.js): a rule the code obeys and an optional badge. */
export const rule = ruleOf(day);
export const goal = goalOf(day);
export const gemHue = goalHue(goal);
const obeys = RULES[rule] ?? (() => true);

// The code itself lives only on the server; we keep each guess and the hit count it returned.
const GAME_KEY = `numly2-${day}`;
const PAD_USED_KEY = `numly-pad-used-${day}`;
const PAD_ON_KEY = `numly-pad-on-${day}`; // per game: a new day starts with the notepad off
const saved = load(GAME_KEY, { guesses: [], hits: {} });

/** Solved games still on this device, to rebuild stats saved before reward tiers existed. */
function savedGames() {
  try {
    return Object.keys(localStorage).flatMap(key => {
      const d = /^numly2-(\d{4}-\d{2}-\d{2})$/.exec(key)?.[1];
      const { guesses = [], hits = {} } = d ? load(key, {}) : {};
      return guesses.length && hits[guesses.at(-1)] === LEN ? [{ tries: guesses.length, pad: load(`numly-pad-used-${d}`, false) }] : [];
    });
  } catch {
    return [];
  }
}

function loadStats() {
  const stats = load('numly-stats', { won: 0, streak: 0, best: 0, last: null, hist: {} });
  if (stats.tiers) return stats;
  const next = upgradeStats(stats, savedGames());
  store('numly-stats', next);
  return next;
}

export const game = $state({
  guesses: saved.guesses,
  hits: saved.hits,
  rank: saved.rank ?? null, // { beaten, peers } from the server when the safe opened
  start: saved.start ?? null, // ms of the first guess and of the solve, for the timed badge
  end: saved.end ?? null,
  stats: loadStats(),
  padOn: load(PAD_ON_KEY, false),
  padUsed: load(PAD_USED_KEY, false),
  digits: Array(LEN).fill(''),
  leds: 0,
  ledsWin: false,
  wheel: 0,
  misses: 0, // guesses with no hit: the wheel catches on them
  msg: '',
  stamp: '',
  open: false,
  instant: false,
  tier: null, // the reward shown inside once open: see tierOf
  newest: false, // highlight the newest history row (not on page load)
  busy: false,
});

/** Elements the reveal animates directly. */
export const refs = { cells: [], door: null, stamp: null, left: null, vault: null, fx: null };

export const score = guess => game.hits[guess] ?? 0;
export const won = () => game.guesses.length > 0 && score(game.guesses.at(-1)) === LEN;

/** Whether the solved game earned today's badge. Games saved before timing existed miss the timed ones. */
export const goalMet = () =>
  Boolean(goal && won() && GOALS[goal]({ guesses: game.guesses, hits: game.hits, pad: game.padUsed, start: game.start, end: game.end }));

/** Codes still consistent with today's results, computed only while the notepad is on. */
const padState = $derived.by(() => {
  if (!game.padOn) return null;
  const left = consistentCodes(game.guesses.map(g => [g, score(g)])).filter(obeys);
  return { left: left.length, counts: digitCounts(left) };
});
export const pad = () => padState;

let friendsHook = { markPad() {}, guessInfo: () => ({}) };
export const connectFriends = hooks => (friendsHook = hooks);

/** Turning the notepad on before the safe is open marks today's result, even if it is switched off again. */
export function markPadUsed() {
  if (!game.padOn || game.padUsed || won()) return;
  game.padUsed = true;
  store(PAD_USED_KEY, true);
  if (!archived) friendsHook.markPad(); // friends see it right away, not only with the next guess
}

export function togglePad() {
  game.padOn = !game.padOn;
  store(PAD_ON_KEY, game.padOn);
  markPadUsed();
  sfx.toggle();
}

async function askSafe(guess) {
  const res = await fetch('/api/guess', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day, guess, pad: game.padUsed, archive: archived || undefined, ...friendsHook.guessInfo() }),
  });
  const body = await res.json();
  if (!res.ok || !Number.isInteger(body.hits)) {
    throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { wrongDay: res.status === 409 });
  }
  return body;
}

// ---------------------------------------------------------------- input

const canEdit = () => !game.busy && !won();

/** Roll a digit like a combination lock: up from empty starts at 0, down from empty at 9. */
export function stepDigit(index, delta) {
  if (!canEdit()) return;
  const value = game.digits[index];
  const current = value === '' ? (delta > 0 ? -1 : 10) : Number(value);
  game.digits[index] = String((current + delta + 10) % 10);
  restartAnimation(refs.cells[index], delta > 0 ? 'roll-up' : 'roll-down');
  sfx.roll();
  vibrate(5);
}

/** Typing or pasting spreads digits from `index` onwards. */
export function fillFrom(index, digits) {
  let k = 0;
  for (; k < digits.length && index + k < LEN; k++) {
    game.digits[index + k] = digits[k];
    restartAnimation(refs.cells[index + k], 'tap');
  }
  refs.cells[Math.min(index + k, LEN - 1)]?.focus();
  sfx.type();
}

/** Put a whole earlier guess back into the safe (history row). */
export function setGuess(guess) {
  if (!canEdit()) return;
  [...guess].forEach((d, i) => {
    game.digits[i] = d;
    restartAnimation(refs.cells[i], 'tap');
  });
  refs.cells[LEN - 1]?.focus({ preventScroll: true });
  sfx.type();
}

/** One digit from the notepad. No focus: it would scroll back up and pop up the phone keyboard. */
export function setDigit(index, digit) {
  if (!canEdit()) return;
  game.digits[index] = digit;
  restartAnimation(refs.cells[index], 'tap');
  sfx.pad();
  vibrate(8);
}

// ---------------------------------------------------------------- a turn

function shake(message) {
  game.msg = message;
  restartAnimation(refs.door, 'shake');
  sfx.error();
  vibrate([30, 40, 30]);
}

export async function submit() {
  if (!canEdit()) return;
  const t = ui.t;
  const guess = game.digits.join('');
  if (!/^\d{5}$/.test(guess)) {
    shake(t('missing'));
    (refs.cells.find((_, i) => !game.digits[i]) || refs.cells[0])?.focus();
    return;
  }
  if (!obeys(guess)) {
    shake(t(`rule_${rule}`)); // not sent: it could not be the code, so it must not cost a try
    return;
  }

  game.busy = true;
  game.msg = t('listen');
  let hits, rank;
  try {
    ({ hits, rank = null } = await askSafe(guess));
  } catch (err) {
    console.error('Guess request failed:', err);
    game.busy = false;
    shake(t(err.wrongDay ? 'wrongDay' : 'offline'));
    return;
  }

  const previousBest = Math.max(0, ...game.guesses.map(score));
  // Saved right away, but shown (history, notepad, loot) only once the tumblers have clicked.
  game.hits[guess] = hits;
  game.start ??= Date.now();
  if (hits === LEN) [game.rank, game.end] = [rank, Date.now()];
  store(GAME_KEY, { guesses: [...game.guesses, guess], hits: game.hits, rank: game.rank, start: game.start, end: game.end });
  const reveal = () => game.guesses.push(guess);

  game.wheel += 360 + hits * 72;
  if (hits < LEN) sfx.wheel(); // a win spins the code reels instead
  game.digits = Array(LEN).fill('');
  game.leds = 0;

  if (hits === 0) {
    game.misses++;
    setTimeout(() => {
      sfx.miss();
      reveal();
      endTurn(t('zero'));
    }, 400);
    return;
  }
  if (hits === LEN) {
    reveal();
    return win(guess);
  }
  // Light the tumblers one by one, each with its own click.
  for (let k = 0; k < hits; k++) {
    setTimeout(() => {
      game.leds = k + 1;
      sfx.click();
      vibrate(18);
      if (k === hits - 1) {
        reveal();
        revealResult(hits, previousBest);
      }
    }, 380 + k * 210);
  }
}

function revealResult(hits, previousBest) {
  const t = ui.t;
  const isRecord = hits > previousBest && game.guesses.length > 1;
  if (isRecord) {
    setTimeout(() => {
      game.stamp = t('record', { n: hits });
      restartAnimation(refs.stamp, 'show');
      sfx.record();
      vibrate([20, 60, 20]);
    }, 250);
  }
  endTurn(t('hits', { n: hits }) + (isRecord ? ` ${t('recordMsg')}` : ''));
}

function endTurn(message) {
  game.newest = true;
  sfx.print();
  restartAnimation(refs.left, 'pulse');
  game.msg = padState?.left === 1 ? `${message} ${ui.t('oneLeft')}` : message;
  game.busy = false;
  refs.cells[0]?.focus();
}

async function win(code) {
  if (!archived) {
    if (game.stats.last !== today && goalMet()) game.stats = { ...game.stats, badges: (game.stats.badges || 0) + 1 };
    game.stats = nextStats(game.stats, today, game.guesses.length, game.padUsed);
    store('numly-stats', game.stats);
    syncProfile();
  }
  game.newest = true;
  game.msg = '';
  game.tier = tierOf(game.guesses.length, game.padUsed);
  await winSequence({
    vault: refs.vault, door: refs.door, cells: refs.cells, code, sfx,
    onLock: i => (game.leds = i + 1),
    onLocked: () => (game.ledsWin = true),
  });
  game.open = true;
  sfx.door();
  setTimeout(() => {
    payoff({ vault: refs.vault, fx: refs.fx, tier: game.tier, sfx });
    game.busy = false;
  }, 900);
}

// ---------------------------------------------------------------- boot

/** Shows the saved game as it stands: the door already open if it was solved, else the last try's lamps. */
function showSaved() {
  if (won()) {
    game.tier = tierOf(game.guesses.length, game.padUsed);
    game.leds = LEN;
    game.open = true;
    game.instant = true;
  } else {
    game.leds = game.guesses.length ? score(game.guesses.at(-1)) : 0;
  }
}
showSaved();

/**
 * Today's game as the server recorded it, with guesses made on the player's other devices: what was
 * started on the phone can be finished on the computer. Never while a guess of this device is in flight.
 */
async function catchUp() {
  if (archived || game.busy || !navigator.onLine) return;
  let remote;
  try {
    const res = await fetch('/api/day', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ player, day }) });
    remote = res.ok ? await res.json() : null;
  } catch {
    return; // offline or a hiccup: this device's own record still stands
  }
  const merged = mergeDay({ guesses: game.guesses, hits: game.hits, pad: game.padUsed, start: game.start, end: game.end }, remote);
  if (!merged || game.busy) return;
  Object.assign(game, { guesses: merged.guesses, hits: merged.hits, start: merged.start, end: merged.end });
  store(GAME_KEY, { guesses: game.guesses, hits: game.hits, rank: game.rank, start: game.start, end: game.end });
  if (merged.pad && !game.padUsed) {
    game.padUsed = true;
    store(PAD_USED_KEY, true);
  }
  if (won() && game.stats.last !== today) {
    if (goalMet()) game.stats = { ...game.stats, badges: (game.stats.badges || 0) + 1 };
    game.stats = nextStats(game.stats, today, game.guesses.length, game.padUsed);
    store('numly-stats', game.stats);
    syncProfile();
  }
  showSaved();
}
catchUp();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') catchUp(); });
onRemoteStats('day', stats => (game.stats = stats));
