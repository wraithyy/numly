import { test } from 'node:test';
import assert from 'node:assert/strict';
import { par, startBudget, refund, randomCode, bestKey } from '../shared/practice.js';

test('par grows with length and hex', () => {
  assert.equal(par(5, 10), 13);
  assert.ok(par(7, 10) > par(3, 10));
  assert.ok(par(5, 16) > par(5, 10));
  assert.equal(startBudget(5, 10), 26);
  assert.ok(par(25, 10) < par(7, 10) * 2, 'the grid has its own par, not 25 digits in a row');
});

test('refund shrinks per safe but never below half par', () => {
  assert.equal(refund(5, 10, 1), 13);
  assert.equal(refund(5, 10, 3), 11);
  assert.equal(refund(5, 10, 50), 7);
});

test('randomCode respects length and base', () => {
  let i = 0;
  const seq = [0, 0.99, 0.5];
  const next = () => seq[i++ % seq.length];
  assert.equal(randomCode(3, 10, next), '095');
  assert.equal(randomCode(3, 16, next), '0F8');
  assert.match(randomCode(7, 16), /^[0-9A-F]{7}$/);
  assert.equal(bestKey(5, 16), '5h');
});
