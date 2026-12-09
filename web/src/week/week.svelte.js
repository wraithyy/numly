// Weekly game state. The server holds everything (tries, limits, the code); this mirrors its view
// and runs the reveal. Tries are stored server-side, so the week continues on any device.
import { tick } from 'svelte';
import { localDay, msUntilLocalMidnight } from '../../../shared/logic.js';
import { restartAnimation, vibrate } from '../lib/dom.js';
import { payoff, winSequence } from '../lib/reveal.js';
import { load, store } from '../lib/storage.js';
import { player, sfx, ui } from '../lib/app.svelte.js';
import { onRemoteStats, syncProfile } from '../lib/profile.js';
import { friends } from '../lib/friends.svelte.js';
import { nextWeekStats, padAllowed, weekTier } from '../../../shared/week.js';

const DIGITS = '0123456789ABCDEF';

export const wk = $state({
  view: null, // { week, spec, tries, solved, todayLeft, last }
  error: null,
  digits: [],
  locks: {}, // grid cells the player is sure of ({ index: char }): they stay filled between tries
  leds: 0,
  near: null,
  wheel: 0,
  misses: 0, // guesses with no hit: the wheel catches on them
  msg: '',
  open: false,
  instant: false,
  tier: null, // the reward shown inside once open: see weekTier
  ledsWin: false,
  newest: false,
  busy: false,
  stats: load('numly-week-stats', { won: 0, streak: 0, best: 0, last: null, hist: {} }),
  padOn: false, // the automatic notepad, per week: a new week starts with it off
  padUsed: false, // sticky for the week once switched on: every later try carries it
});

export const refs = { cells: [], door: null, vault: null, fx: null };

/** Remembered per week so the daily page can show a dot until the week is solved. */
export const weekDoneKey = week => `numly-week-done-${week}`;
const padUsedKey = week => `numly-week-pad-used-${week}`;
const padOnKey = week => `numly-week-pad-on-${week}`;
const locksKey = week => `numly-week-locks-${week}`;

async function api(body) {
  const res = await fetch('/api/week', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ player, name: friends.name || undefined, pad: wk.padUsed, day: localDay(), ...body }),
  });
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

function apply(view, instant) {
  wk.view = view;
  wk.padUsed = load(padUsedKey(view.week), false) || Boolean(view.padUsed);
  wk.padOn = load(padOnKey(view.week), false);
  markPadUsed();
  wk.locks = view.solved ? {} : load(locksKey(view.week), {});
  wk.digits = blank();
  const lastTry = view.tries.at(-1);
  wk.leds = lastTry?.hits ?? 0;
  wk.near = lastTry?.near ?? null;
  if (view.solved) {
    wk.tier = weekTier(view.spec, view.tries.length, wk.padUsed);
    wk.open = true;
    wk.instant = instant;
    store(weekDoneKey(view.week), true);
    // Also counts a week solved on another device: tries live on the server.
    const next = nextWeekStats(wk.stats, view.week, view.tries.length);
    if (next !== wk.stats) {
      wk.stats = next;
      store('numly-week-stats', wk.stats);
      syncProfile();
    }
  }
}

export async function loadWeek() {
  try {
    const { ok, data } = await api({ action: 'view' });
    if (!ok) throw new Error(data.error);
    // First load only: the placeholder door glides to where the real safe lands, below the week's card.
    if (wk.view || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply(data, true);
    await globalThis.numlyReveal?.finished;
    const vt = document.startViewTransition({
      update: async () => {
        apply(data, true);
        await tick();
      },
      types: ['fade'],
    });
    vt.ready.catch(() => {}); // skipped by a dialog opening meanwhile: the data still lands
    await vt.updateCallbackDone;
  } catch (err) {
    console.error('Week view failed:', err);
    wk.error = 'offline';
  }
}

// ---------------------------------------------------------------- input

const base = () => wk.view?.spec.base ?? 10;
const canEdit = () => wk.view && !wk.busy && !wk.view.solved;
const locked = i => wk.locks[i] !== undefined;
/** An empty guess: only the locked cells are filled. */
const blank = () => Array.from({ length: wk.view.spec.len }, (_, i) => wk.locks[i] ?? '');

/** Lock the cell on its current character, or release it. An empty cell has nothing to lock. */
export function toggleLock(index) {
  if (!canEdit() || (!locked(index) && !wk.digits[index])) return;
  const { [index]: was, ...rest } = wk.locks;
  wk.locks = was === undefined ? { ...rest, [index]: wk.digits[index] } : rest;
  store(locksKey(wk.view.week), wk.locks);
  restartAnimation(refs.cells[index], 'tap');
  sfx.toggle();
  vibrate(8);
}

export const isChar = c => DIGITS.slice(0, base()).includes(c.toUpperCase());

export function stepChar(index, delta) {
  if (!canEdit() || locked(index)) return;
  const b = base();
  const value = wk.digits[index];
  const current = value === '' ? (delta > 0 ? -1 : b) : DIGITS.indexOf(value);
  wk.digits[index] = DIGITS[(current + delta + b) % b];
  restartAnimation(refs.cells[index], delta > 0 ? 'roll-up' : 'roll-down');
  sfx.roll();
  vibrate(5);
}

export function fillFrom(index, chars, sound = 'type') {
  if (!canEdit()) return;
  const len = wk.view.spec.len;
  // Typing and pasting flow around the locked cells.
  const skip = at => { while (at < len && locked(at)) at++; return at; };
  let at = skip(index);
  for (const ch of chars) {
    if (at >= len) break;
    wk.digits[at] = ch.toUpperCase();
    restartAnimation(refs.cells[at], 'tap');
    at = skip(at + 1);
  }
  refs.cells[Math.min(at, len - 1)]?.focus();
  sfx[sound]();
}

export function setGuess(guess) {
  if (!canEdit()) return;
  wk.digits = [...guess].map((c, i) => wk.locks[i] ?? c);
  refs.cells.forEach(c => restartAnimation(c, 'tap'));
  refs.cells.at(-1)?.focus({ preventScroll: true });
  sfx.type();
}

/** Switching the notepad on before the week is solved marks it, even if it is switched off again. */
function markPadUsed() {
  if (!wk.padOn || wk.padUsed || !wk.view || wk.view.solved || !padAllowed(wk.view.spec)) return;
  wk.padUsed = true;
  store(padUsedKey(wk.view.week), true);
}

export function togglePad() {
  wk.padOn = !wk.padOn;
  store(padOnKey(wk.view.week), wk.padOn);
  markPadUsed();
  sfx.toggle();
}

// ---------------------------------------------------------------- a turn

function shake(message) {
  wk.msg = message;
  restartAnimation(refs.door, 'shake');
  sfx.error();
  vibrate([30, 40, 30]);
}

export async function submit() {
  if (!canEdit()) return;
  const t = ui.t;
  const { spec, week } = wk.view;
  const guess = wk.digits.join('');
  if (guess.length !== spec.len) {
    shake(t('weekMissing', { len: spec.len }));
    return;
  }
  if (wk.view.todayLeft === 0) return shake(t('noneToday'));

  wk.busy = true;
  wk.msg = t('listen');
  let res;
  try {
    res = await api({ action: 'guess', week, guess });
  } catch (err) {
    console.error('Week guess failed:', err);
    wk.busy = false;
    return shake(t('offline'));
  }
  if (!res.ok) {
    wk.busy = false;
    if (res.status === 429) {
      wk.view = { ...wk.view, ...res.data };
      return shake(t('noneToday'));
    }
    if (res.status === 409 && res.data.error === 'solved') return loadWeek(); // solved on another device
    return shake(t(res.status === 409 && res.data.error === 'wrong week' ? 'wrongWeek' : 'offline'));
  }

  const { result, ...view } = res.data;
  wk.wheel += 360 + result.hits * 45;
  if (!result.solved) sfx.wheel(); // a win spins the code reels instead
  if (result.hits === 0 && !result.solved) wk.misses++;
  wk.digits = blank();
  wk.leds = 0;
  wk.near = null;
  const reveal = () => {
    wk.view = view;
    wk.near = result.near ?? null;
    if (result.solved) return win(view, guess);
    wk.newest = true;
    sfx.print();
    if (result.opened) {
      // Heist: one safe down, the chain moves on to the next.
      wk.msg = t('safeOpened', { s: safeLetter(result.safe) });
      wk.leds = 0;
      sfx.record();
      vibrate([20, 60, 20]);
      wk.busy = false;
      refs.cells[0]?.focus();
      return;
    }
    const near = result.near ? ` ${t('weekNear', { n: result.near })}.` : '';
    wk.msg = t('weekHits', { n: result.hits, len: spec.len }) + near;
    wk.busy = false;
    refs.cells[Math.max(0, wk.digits.indexOf(''))]?.focus();
  };
  if (result.solved) return reveal(); // the win sequence lights the LEDs itself
  if (result.hits === 0) return setTimeout(() => { sfx.miss(); reveal(); }, 400);
  for (let k = 0; k < result.hits; k++) {
    setTimeout(() => {
      wk.leds = k + 1;
      sfx.click();
      vibrate(18);
      if (k === result.hits - 1) reveal();
    }, 380 + k * Math.min(160, 1500 / result.hits)); // a grid can light 25: keep the reveal short
  }
}

async function win(view, code) {
  wk.newest = true;
  wk.msg = '';
  store(weekDoneKey(view.week), true);
  wk.tier = weekTier(view.spec, view.tries.length, wk.padUsed);
  // The cells of the safe just opened: for the heist that is the last one in the chain.
  const cells = refs.cells.slice(0, code.length);
  await winSequence({
    vault: refs.vault, door: refs.door, cells, code, base: view.spec.base, sfx, stuck: true,
    onLock: i => (wk.leds = i + 1),
    onLocked: () => (wk.ledsWin = true),
  });
  apply(view, false);
  sfx.door();
  setTimeout(() => {
    payoff({ vault: refs.vault, fx: refs.fx, tier: wk.tier, sfx });
    wk.busy = false;
  }, 900);
}

/** Milliseconds until Monday 00:00 on this device. Off by an hour across a DST switch; fine for a countdown. */
export function msUntilNextWeek(now = new Date()) {
  const dow = (new Date(now).getDay() + 6) % 7; // Monday = 0
  return msUntilLocalMidnight(now) + (6 - dow) * 864e5;
}

export const weekDone = week => load(weekDoneKey(week), false);

export const safeLetter = i => String.fromCharCode(65 + i);

// Another device of this player opened more weekly safes: show its stats here too.
onRemoteStats('week', stats => (wk.stats = stats));
