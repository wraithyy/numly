import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreOf, nextStats, streakNow, consistentCodes, digitCounts, tierOf, upgradeStats, avgTries } from '../shared/logic.js';
import { I18N, LANGS, detectLang, translator } from '../web/src/lib/i18n.js';

test('scoreOf counts exact positional matches only', () => {
  assert.equal(scoreOf('12345', '12345'), 5);
  assert.equal(scoreOf('12345', '54321'), 1);
  assert.equal(scoreOf('00000', '10000'), 4);
  assert.equal(scoreOf('98765', '12345'), 1);
});

test('nextStats builds streaks, counts a day once and resets after a gap', () => {
  let s = { won: 0, streak: 0, best: 0, last: null, hist: {} };
  s = nextStats(s, '2026-11-18', 3);
  assert.deepEqual([s.won, s.streak, s.tiers.pink], [1, 1, 1]);
  s = nextStats(s, '2026-11-19', 12);
  assert.deepEqual([s.streak, s.best, s.tiers.gold], [2, 2, 1]);
  assert.equal(nextStats(s, '2026-11-19', 4), s);
  s = nextStats(s, '2026-11-21', 17, true);
  assert.deepEqual([s.won, s.streak, s.best, s.tiers.silver, s.min, s.sum], [3, 1, 2, 1, 3, 32]);
  assert.equal(avgTries(s), 10.7);
});

test('upgradeStats rebuilds tiers from the old histogram, using saved games where they match', () => {
  const old = { won: 3, streak: 1, best: 2, last: '2026-11-20', hist: { 9: 1, '11+': 2 } };
  const s = upgradeStats(old, [{ tries: 16, pad: false }, { tries: 9, pad: true }]);
  assert.deepEqual(s.tiers, { silver: 1, purple: 1, gold: 1 }); // the unmatched 11+ counts as 11
  assert.deepEqual([s.sum, s.min, s.won], [36, 9, 3]);
  assert.equal(upgradeStats(s), s);
  assert.equal(avgTries({ won: 0 }), null);
});

test('streakNow lapses after a skipped day', () => {
  const s = { won: 1, streak: 4, best: 4, last: '2026-11-21', hist: {} };
  assert.equal(streakNow(s, '2026-11-22'), 4);
  assert.equal(streakNow(s, '2026-11-23'), 0);
});

test('consistentCodes narrows to codes matching every result', () => {
  const secret = '85822';
  const known = ['51221', '12235', '21258', '52335', '95448'].map(g => [g, scoreOf(g, secret)]);
  const left = consistentCodes(known);
  assert.ok(left.includes(secret));
  assert.ok(left.every(c => known.every(([g, h]) => scoreOf(g, c) === h)));
  assert.equal(consistentCodes([]).length, 100000);
});

test('digitCounts marks certain and impossible digits', () => {
  const counts = digitCounts(['12345', '12999']);
  assert.equal(counts[0][1], 2); // slot 1 is certainly 1
  assert.equal(counts[2][3], 1);
  assert.equal(counts[4][0], 0); // 0 is impossible in slot 5
});

test('every language has every key and covers its plural forms', () => {
  for (const lang of LANGS) {
    for (const key of Object.keys(I18N.en)) assert.ok(key in I18N[lang], `${lang}.${key} missing`);
    const t = translator(lang);
    for (const n of [1, 2, 5, 21, 2023]) assert.ok(t.codes(n), `${lang} plural for ${n}`);
  }
  assert.equal(detectLang(['de-AT', 'en']), 'de');
  assert.equal(detectLang(['ja']), 'en');
  assert.equal(translator('cs')('hits', { n: 3 }), 'Zapadlo 3 z 5 západek.');
});

test('the archive offers up to 30 past days, never before launch', async () => {
  const { archiveDays, dayNumber, FIRST_DAY } = await import('../shared/logic.js');
  assert.deepEqual(archiveDays(FIRST_DAY), []);
  assert.deepEqual(archiveDays('2026-11-20'), ['2026-11-19', '2026-11-18']);
  const late = archiveDays('2027-03-01');
  assert.equal(late.length, 30);
  assert.equal(late[0], '2027-02-28');
  assert.ok(!late.includes('2027-03-01'));
  assert.equal(dayNumber(FIRST_DAY), 1);
  assert.equal(dayNumber('2026-11-20'), 3);
});

test('tierOf: fewer tries, richer safe; the automatic notepad always gets silver', () => {
  assert.deepEqual([1, 10, 11, 14, 15, 20, 21, 60].map(n => tierOf(n, false)), ['pink', 'pink', 'gold', 'gold', 'purple', 'purple', 'blue', 'blue']);
  assert.equal(tierOf(3, true), 'silver');
});

test('daily rules and goals come from the date alone and start at RULES_FROM', async () => {
  const { ruleOf, goalOf, RULES, GOALS, RULES_FROM, shiftDay } = await import('../shared/logic.js');
  assert.equal(ruleOf(shiftDay(RULES_FROM, -1)), null);
  assert.equal(goalOf(shiftDay(RULES_FROM, -1)), null);
  const year = Array.from({ length: 365 }, (_, i) => shiftDay(RULES_FROM, i));
  const ruled = year.filter(ruleOf).length;
  assert.ok(ruled > 100 && ruled < 180, `rule days ${ruled}`);
  assert.deepEqual(new Set(year.map(ruleOf).filter(Boolean)), new Set(Object.keys(RULES)));
  assert.deepEqual(new Set(year.map(goalOf)), new Set(Object.keys(GOALS)));
  assert.equal(ruleOf('2026-12-14'), ruleOf('2026-12-14'));
});

test('rules accept and reject codes', async () => {
  const { RULES } = await import('../shared/logic.js');
  assert.ok(RULES.nozero('12345') && !RULES.nozero('10345'));
  assert.ok(RULES.pair('12145') && !RULES.pair('12345'));
  assert.ok(RULES.ends('12345') && !RULES.ends('12341'));
});

test('goals judge a finished game', async () => {
  const { GOALS } = await import('../shared/logic.js');
  const at = h => Date.parse(`2026-12-01T${String(h - 1).padStart(2, '0')}:00:00Z`); // Prague is UTC+1 in winter
  const game = (guesses, hits, extra = {}) => ({ guesses, hits: Object.fromEntries(guesses.map((x, i) => [x, hits[i]])), pad: false, start: at(8), end: at(8) + 60e3, ...extra });
  const good = game(['24680', '35791', '12345'], [1, 2, 5]);
  for (const k of ['tries7', 'tries5', 'fast', 'calm', 'early', 'nopad', 'onequiet', 'climb', 'records', 'bold', 'distinct', 'heads', 'evens', 'sum20']) assert.ok(GOALS[k](good), k);
  for (const k of ['six', 'owl', 'careful', 'nozero', 'seven', 'odds', 'mono', 'palin', 'rising']) assert.ok(!GOALS[k](good), k);

  const other = game(['13579', '13571', '13771', '13777', '73777', '73770'], [0, 1, 2, 3, 0, 5], { pad: true, start: null, end: at(23) });
  for (const k of ['six', 'owl', 'records', 'careful', 'nozero', 'seven', 'odds', 'rising']) assert.ok(GOALS[k](other), k);
  for (const k of ['tries5', 'fast', 'calm', 'early', 'nopad', 'climb', 'bold', 'distinct', 'heads']) assert.ok(!GOALS[k](other), k);
  assert.ok(!GOALS.onequiet(game(['11111', '22222', '12345'], [0, 0, 5])));
  assert.ok(GOALS.seven(game(['17777', '72345', '12345'], [1, 3, 5])), 'the winning guess may lack a 7');
  for (const [k, x] of [['mono', '44444'], ['palin', '12321'], ['sum20', '55505']]) assert.ok(GOALS[k](game([x, '12345'], [0, 5])), k);
});

// Every guess has to obey the day's rule, so a jewel about the shape of a guess must leave such a guess.
test('a jewel the rule makes impossible is never drawn', async () => {
  const { goalOf, ruleOf, RULES, GOALS, GOAL_SKIP_FROM, shiftDay } = await import('../shared/logic.js');
  const shapes = ['distinct', 'heads', 'nozero', 'seven', 'evens', 'odds', 'mono', 'palin', 'rising', 'sum20'];
  const all = Array.from({ length: 1e5 }, (_, i) => String(i).padStart(5, '0'));
  const fits = {}; // per rule and jewel: some rule-abiding guess that earns it, followed by a rule-abiding code
  for (let i = 0; i < 800; i++) {
    const d = shiftDay(GOAL_SKIP_FROM, i);
    const [rule, goal] = [ruleOf(d), goalOf(d)];
    if (!rule || !shapes.includes(goal)) continue;
    const ok = RULES[rule];
    const code = all.findLast(ok);
    fits[`${rule}:${goal}`] ??= all.some(x => x !== code && ok(x) && GOALS[goal]({ guesses: [x, code], hits: { [x]: 0, [code]: 5 }, pad: false }));
    assert.ok(fits[`${rule}:${goal}`], `${d}: ${goal} cannot be earned under ${rule}`);
  }
});

test('a badge the rule makes free is never drawn that day', async () => {
  const { goalOf, ruleOf, RULES_FROM, shiftDay } = await import('../shared/logic.js');
  for (let i = 0; i < 400; i++) {
    const d = shiftDay(RULES_FROM, i);
    if (ruleOf(d) === 'nozero') assert.notEqual(goalOf(d), 'nozero', d);
  }
});

test('the badge never repeats on the next day', async () => {
  const { goalOf, RULES_FROM, shiftDay } = await import('../shared/logic.js');
  for (let i = 1; i < 400; i++) assert.notEqual(goalOf(shiftDay(RULES_FROM, i)), goalOf(shiftDay(RULES_FROM, i - 1)));
});

test('every rule and badge has a text in every language', async () => {
  const { RULES, GOALS } = await import('../shared/logic.js');
  const { DAY_I18N } = await import('../web/src/lib/i18n-day.js');
  const keys = [...Object.keys(RULES).map(k => `rule_${k}`), ...Object.keys(GOALS).map(k => `goal_${k}`), 'goalDay', 'badges', 'dayNote'];
  for (const [lang, strings] of Object.entries(DAY_I18N)) for (const k of keys) assert.ok(strings[k], `${lang} ${k}`);
  assert.equal(Object.keys(DAY_I18N).length, 9);
});

// Players see these days live: changing RULES, GOALS (even appending) or the draw reshuffles them.
// If this fails on purpose, start the new list from a future date instead of rewriting the past.
test('the published schedule of rules and jewels stays put', async () => {
  const { ruleOf, goalOf, RULES_FROM, shiftDay } = await import('../shared/logic.js');
  const days = Array.from({ length: 30 }, (_, i) => shiftDay(RULES_FROM, i));
  assert.equal(
    days.map(d => `${ruleOf(d) ?? '-'}:${goalOf(d)}`).join(' '),
    'nozero:mono -:tries5 -:calm -:distinct nozero:nopad -:climb -:bold ends:odds pair:bold -:early -:seven nozero:distinct -:evens -:fast pair:rising -:onequiet -:nopad -:tries5 -:mono ends:distinct -:fast nozero:nopad nozero:seven ends:sum20 -:distinct -:mono nozero:evens ends:tries7 -:early ends:tries5',
  );
});

test('local day: the calendar date on the device, and the wait until its midnight', async () => {
  const { localDay, msUntilLocalMidnight } = await import('../shared/logic.js');
  assert.equal(localDay(new Date(2026, 11, 7, 23, 59)), '2026-12-07');
  assert.equal(localDay(new Date(2026, 0, 3, 0, 0)), '2026-01-03');
  assert.equal(msUntilLocalMidnight(new Date(2026, 11, 7, 23, 30)), 30 * 60e3);
});

test('live days: every date that is today in some timezone', async () => {
  const { liveDays, isLiveDay } = await import('../shared/logic.js');
  assert.deepEqual(liveDays(Date.parse('2026-12-07T10:00:00Z')), ['2026-12-06', '2026-12-07', '2026-12-08']);
  assert.deepEqual(liveDays(Date.parse('2026-12-07T13:00:00Z')), ['2026-12-07', '2026-12-08']);
  assert.equal(isLiveDay('2026-12-08', Date.parse('2026-12-07T09:59:00Z')), false); // 23:59 on the 7th at UTC+14
  assert.equal(isLiveDay(undefined), false);
});
