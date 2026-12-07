// Runs every scenario against its own throwaway Worker: `npm run e2e` (builds first).
// Pick scenarios by name: `npm run e2e -- heist friends`.
import { cleanup, failed, startServer } from './lib.mjs';
import { archive, changelog, daily, friends, friendsLate, linked, transfer } from './daily.mjs';
import { practice } from './practice.mjs';
import { move } from './move.mjs';
import { big, cipher, grid, heist, reminders } from './week.mjs';

const SCENARIOS = [
  ['daily', daily, null],
  ['archive', archive, null],
  ['friends', friends, null],
  ['friendsLate', friendsLate, null],
  ['transfer', transfer, null],
  ['linked', linked, null],
  ['changelog', changelog, null],
  ['big', big, { type: 'big', mods: ['mastermind', 'timer'] }],
  ['cipher', cipher, { type: 'cipher', mods: [] }],
  ['grid', grid, { type: 'grid', mods: [] }],
  ['heist', heist, { type: 'heist', mods: ['sum'] }],
  ['reminders', reminders, null],
  ['practice', practice, null],
  ['move', move, null],
];

const only = process.argv.slice(2);
let port = 8811;
for (const [name, run, spec] of SCENARIOS) {
  if (only.length && !only.includes(name)) continue;
  console.log(name);
  const server = await startServer(port++, spec);
  try {
    await run(server);
  } catch (err) {
    console.log(`  FAIL crashed: ${err.stack}`);
    process.exitCode = 1;
  } finally {
    server.stop();
  }
}
cleanup();
if (failed()) process.exitCode = 1;
console.log(failed() ? `\n${failed()} check(s) failed` : '\nall checks passed');
