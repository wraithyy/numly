// Practice mode: local safes with a random code, nothing goes to the server.
// Survival: a shared budget of tries; every safe opened refunds some, a little less each time.

export const LENS = [3, 4, 5, 6, 7];
export const GRID_SIZE = 5; // the weekly wall of boxes, as a practice safe
export const GRID_LEN = GRID_SIZE * GRID_SIZE;
// ponytail: a guess; row and column hits say far more than one total, so far fewer tries than 25 digits in a row. Retune from play
const GRID_PAR = 20;
const DIGITS = '0123456789ABCDEF';

/** Roughly how many tries a decent player needs for one safe. */
// ponytail: hand-tuned, a little above the daily norm (11-14 for 5 digits) since practice has no notepad; retune from play
export const par = (len, base) => (len === GRID_LEN ? GRID_PAR : Math.round(len * (base === 16 ? 3.6 : 2.6)));

export const startBudget = (len, base) => 2 * par(len, base);

/** Tries refunded for the n-th safe opened in a run (1-based): par at first, shrinking to half par. */
export const refund = (len, base, n) => Math.max(Math.ceil(par(len, base) / 2), par(len, base) - (n - 1));

export function randomCode(len, base, random = Math.random) {
  return Array.from({ length: len }, () => DIGITS[Math.floor(random() * base)]).join('');
}

/** Settings key for the per-setting best run. */
export const bestKey = (len, base) => `${len}${base === 16 ? 'h' : ''}`;
