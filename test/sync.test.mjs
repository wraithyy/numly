import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ahead, mergeDay } from '../shared/sync.js';

test('stats: more safes opened win, then the later last game; nothing beats missing stats wrongly', () => {
  assert.equal(ahead({ won: 4, last: '2026-12-01' }, { won: 3, last: '2026-12-07' }), true);
  assert.equal(ahead({ won: 3, last: '2026-12-07' }, { won: 3, last: '2026-12-06' }), true);
  assert.equal(ahead({ won: 3, last: '2026-12-07' }, { won: 3, last: '2026-12-07' }), false);
  assert.equal(ahead({ won: 1, last: '2026-W50' }, null), true);
  assert.equal(ahead(null, { won: 0 }), false);
  assert.equal(ahead('junk', { won: 0 }), false);
});

test('a day: the server fills in guesses made on another device, in its order', () => {
  const local = { guesses: ['11234'], hits: { 11234: 1 }, pad: false, start: 5, end: null };
  const remote = { guesses: ['11234', '56778', '72020'], hits: { 11234: 1, 56778: 0, 72020: 5 }, pad: false, start: 5, end: 30 };
  assert.deepEqual(mergeDay(local, remote), { guesses: ['11234', '56778', '72020'], hits: { 11234: 1, 56778: 0, 72020: 5 }, pad: false, start: 5, end: 30 });
});

test('a day: nothing to add means no change; a guess only this device knows is kept at the end', () => {
  const local = { guesses: ['11234', '99887'], hits: { 11234: 1, 99887: 0 }, pad: false };
  assert.equal(mergeDay(local, { guesses: ['11234'], hits: { 11234: 1 }, pad: false }), null);
  assert.equal(mergeDay(local, null), null);
  const merged = mergeDay(local, { guesses: ['11234', '56778'], hits: { 11234: 1, 56778: 2 }, pad: true });
  assert.deepEqual(merged.guesses, ['11234', '56778', '99887']);
  assert.equal(merged.pad, true);
});
