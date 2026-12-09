import { codeFor } from '../src/worker.js';
import { gameDay, shiftDay } from '../shared/logic.js';
import { browser, check, sleep } from './lib.mjs';

const cells = `[...document.querySelectorAll('.otp input')].map(c => c.value).join('')`;

export async function daily({ base, env }) {
  const day = gameDay();
  const code = await codeFor(day, env.SECRET);
  const wrong = [...code].map((d, i) => (i < 2 ? d : String((+d + 1) % 10))).join(''); // 2 hits
  const p = await browser(base, 9301);
  try {
    await p.go('/', 800);
    await p.ev(`localStorage.clear(); localStorage.setItem('numly-lang','"cs"')`);
    await p.go('/');
    check('help opens on first visit', await p.ev(`document.getElementById('help').open`));
    await p.ev(`document.querySelector('#help form button').click()`);
    check('header', (await p.text('.meta')).startsWith('Denní trezor'));

    await p.ev(`document.querySelector('.otp input').focus()`);
    for (const d of '12') await p.send('Input.insertText', { text: d });
    await p.ev(`document.getElementById('door').requestSubmit()`);
    await sleep(300);
    check('missing digits', (await p.text('#msg')).includes('Chybí'));
    await p.ev(`[...document.querySelectorAll('.otp input')].forEach(c => { c.value = ''; c.dispatchEvent(new InputEvent('input', { bubbles: true })); })`);

    await p.type(wrong);
    check('2 hits reported', (await p.text('#msg')).includes('2 z 5'));
    check('2 leds on', (await p.ev(`document.querySelectorAll('.leds .led.on').length`)) === 2);
    check('log row', (await p.text('.log .row .g')) === wrong);

    await p.ev(`document.getElementById('padBtn').click()`);
    await sleep(400); // the dialog opens at the end of its view transition
    check('switching the notepad on asks first', await p.ev(`document.querySelector('.pad dialog').open`));
    await p.ev(`document.querySelector('.pad dialog .btn:not(.gold)').click()`);
    await sleep(200);
    check('declining leaves it off', await p.ev(`document.getElementById('padBtn').getAttribute('aria-pressed') === 'false' && localStorage.getItem('numly-pad-used-${day}') !== 'true'`));
    await p.ev(`document.getElementById('padBtn').click(); document.querySelector('.pad dialog .btn.gold').click()`);
    await sleep(300);
    check('notepad grid', (await p.ev(`document.querySelectorAll('#pad .pc').length`)) === 50);
    check('notepad marks the day', await p.ev(`localStorage.getItem('numly-pad-used-${day}') === 'true'`));
    await p.ev(`document.querySelector('.log .row').click()`);
    check('history row refills the safe', (await p.ev(cells)) === wrong);
    await p.ev(`[...document.querySelectorAll('.otp input')].forEach(c => { c.value = ''; c.dispatchEvent(new InputEvent('input', { bubbles: true })); })`);

    // Three other players open today's safe in six tries each, so two tries beat all of them.
    for (const n of [1, 2, 3]) {
      const player = String(n).repeat(43);
      for (const g of [...Array(5).fill(wrong), code]) {
        await fetch(base + '/api/guess', { method: 'POST', body: JSON.stringify({ day, guess: g, player }) });
      }
    }
    await p.type(code, 7500); // reels, rumble, bolts, then the door
    check('door opens with the code', (await p.text('.loot')) === code && (await p.ev(`document.getElementById('door').classList.contains('open')`)));
    check('used the notepad: the reward is silver', (await p.ev(`document.querySelector('.vault').dataset.tier`)) === 'silver');
    check('rank among today\'s solvers', (await p.text('.rank-line'))?.includes('100 % z 3 hráčů'), await p.text('.rank-line'));
    check('notepad badge', await p.ev(`!!document.querySelector('.padbadge')`));
    check('countdown', /\d\d:\d\d:\d\d/.test(await p.text('.next b')));

    await p.go('/');
    check('reload keeps the open door and the rank', await p.ev(`document.getElementById('door').classList.contains('instant') && !!document.querySelector('.rank-line')`));
    check('streak', (await p.ev(`[...document.querySelectorAll('.plate')].map(x => x.textContent).join('|')`)).includes('SÉRIE 1'));
    await p.ev(`document.getElementById('statsBtn').click()`);
    await sleep(200);
    check('stats', (await p.text('#stats .tiles b')) === '1' && (await p.ev(`document.querySelector('#stats .bar.today')?.classList.contains('silver')`)) && (await p.text('#stats .tiles div:nth-child(4) b')) === '2');
    await p.ev(`document.querySelector('#stats .toplink').click()`);
    await sleep(1200);
    const scopeOn = () => p.ev(`document.querySelector('#scope [aria-pressed="true"]')?.textContent.trim()`);
    check('stats link opens everyone\'s leaderboard, with me on it', (await scopeOn()) === 'Všichni' && (await p.ev(`!!document.querySelector('#topRanks .rank.me')`)), await scopeOn());
    await p.ev(`document.getElementById('friends').close(); document.getElementById('stats').close()`);
    await p.ev(`document.getElementById('friendsBtn').click()`);
    await sleep(400);
    check('without a nickname the leaderboard opens on everyone', (await scopeOn()) === 'Všichni');
    await p.ev(`document.getElementById('friends').close()`);
    await p.ev(`(() => { const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(100);
    check('language switch', (await p.text('.meta')).startsWith('Daily safe'));
    check('no page errors', !p.errors.length, p.errors.join(' | '));
  } finally {
    p.close();
  }
}

/** The archive list and an archive day, seen by a browser whose clock runs three days ahead. */
export async function archive({ base }) {
  const ahead = shiftDay(gameDay(), 3);
  const clock = `{const D = Date, off = D.parse('${ahead}T10:00:00Z') - D.now(); globalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + off])); } static now() { return D.now() + off; } };}`;
  const p = await browser(base, 9302, { width: 390, height: 844, mobile: true, init: clock });
  const solvedDay = shiftDay(ahead, -2);
  try {
    await p.reset();
    await p.ev(`localStorage.setItem('numly2-${solvedDay}', JSON.stringify({ guesses: ['11111', '13579'], hits: { 11111: 1, 13579: 5 } }))`);
    await p.go('/');
    await p.ev(`document.getElementById('statsBtn').click()`);
    await sleep(300);
    const rows = await p.ev(`[...document.querySelectorAll('.archive li')].map(l => l.textContent.replace(/\\s+/g, ' ').trim())`);
    check('archive lists past days, newest first', rows.length >= 3 && rows[1].includes('otevřeno · 2'), JSON.stringify(rows.slice(0, 3)));
    await p.ev(`document.querySelector('.archive li:nth-child(2) a').click()`);
    await sleep(1800);
    check('archive day opens', (await p.ev('location.search')) === `?day=${solvedDay}` && (await p.text('.meta')).startsWith('Archiv'));
    check('archive door open, no countdown', await p.ev(`document.getElementById('door').classList.contains('open') && !document.querySelector('.next')`));
    check('back link to today', await p.ev(`(el => el.getAttribute('href') === '/' && !el.hasAttribute('aria-current'))(document.querySelector('#tabDay'))`));
    check('no overflow at 390px', (await p.ev('document.documentElement.scrollWidth')) === 390);
    check('no page errors', !p.errors.length, p.errors.join(' | '));
  } finally {
    p.close();
  }
}

export async function friends({ base }) {
  const ann = await browser(base, 9303);
  const bob = await browser(base, 9304);
  const rows = b => b.ev(`[...document.querySelectorAll('#friendRanks li.rank')].map(li => li.textContent.replace(/\\s+/g, ' ').trim())`);
  try {
    await ann.reset('Ann');
    await bob.reset();
    await bob.go(`/?f=${await ann.pubOf()}&n=Ann`);
    check('a link without a nickname asks for one', await bob.ev(`document.getElementById('friends').open && document.getElementById('nameForm').getClientRects().length > 0`));
    await bob.ev(`const n = document.getElementById('nameInput'); n.value = 'Bob'; n.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('nameForm').requestSubmit()`);
    await sleep(1500);
    check('request sent', (await bob.ev(`[...document.querySelectorAll('#outgoing li .who')].map(e => e.textContent).join()`)).includes('Ann'));
    check('Ann gets a badge', (await ann.text('#friendsBadge')) === '1');
    await ann.ev(`document.getElementById('friendsBtn').click()`);
    await sleep(300);
    await ann.ev(`[...document.querySelectorAll('#incoming .btn')].find(b => b.textContent === 'Přijmout').click()`);
    await sleep(1200);
    check('friends on both sides', (await rows(ann)).some(r => r.includes('Bob')) && (await rows(bob)).some(r => r.includes('Ann')));

    await bob.ev(`document.getElementById('friends').close(); document.getElementById('padBtn').click(); document.querySelector('.pad dialog .btn.gold').click()`);
    await bob.type('11234', 3000);
    check('Ann sees Bob play live, with the notepad tag', (await rows(ann)).some(r => r.includes('Bob') && r.includes('blok')), JSON.stringify(await rows(ann)));
    await ann.ev(`[...document.querySelectorAll('#friendRanks .x')].find(x => !x.hidden).click()`);
    await sleep(1200);
    check('unfriend removes both sides', !(await rows(bob)).some(r => r.includes('Ann')));
    check('no page errors', !ann.errors.length && !bob.errors.length, [...ann.errors, ...bob.errors].join(' | '));
  } finally {
    ann.close();
    bob.close();
  }
}

/**
 * Both play first and become friends afterwards: each must see the other's game so far.
 * The guesses obey every rule of the day (no zero, a repeated digit, different ends), so this passes on any date.
 */
export async function friendsLate({ base }) {
  const ann = await browser(base, 9307);
  const bob = await browser(base, 9308);
  const rows = b => b.ev(`[...document.querySelectorAll('#friendRanks li.rank')].map(li => li.textContent.replace(/\\s+/g, ' ').trim())`);
  try {
    await ann.reset('Ann');
    await bob.reset('Bob');
    await ann.type('11234', 3000);
    await ann.type('56778', 3000);
    await bob.type('11112', 3000);
    // Bob plays in an installed app, so he pastes Ann's link instead of opening it.
    await bob.ev(`document.getElementById('friendsBtn').click()`);
    await sleep(300);
    await bob.ev(`{ const i = document.getElementById('pasteInput'); i.value = 'garbage'; i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit() }`);
    await sleep(200);
    check('a pasted non-link is refused', (await bob.text('#friendsNote'))?.includes('není odkaz'), await bob.text('#friendsNote'));
    await bob.ev(`{ const i = document.getElementById('pasteInput'); i.value = location.origin + '/?f=${await ann.pubOf()}&n=Ann'; i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit() }`);
    await sleep(1200);
    check('a pasted link sends the request', (await bob.ev(`[...document.querySelectorAll('#outgoing li .who')].map(e => e.textContent).join()`)).includes('Ann'), (await bob.text('#friendsNote')) + ' / ' + (await bob.ev(`document.getElementById('pasteInput').value`)));
    await bob.ev(`document.getElementById('friends').close()`);
    await ann.ev(`document.getElementById('friendsBtn').click()`);
    await sleep(300);
    await ann.ev(`[...document.querySelectorAll('#incoming .btn')].find(b => b.textContent === 'Přijmout').click()`);
    await sleep(1500);
    check('Ann sees Bob\'s earlier try', (await rows(ann)).some(r => r.includes('Bob') && r.includes('1')), JSON.stringify(await rows(ann)));
    check('Bob sees Ann\'s earlier tries', (await rows(bob)).some(r => r.includes('Ann') && r.includes('2')), JSON.stringify(await rows(bob)));
    await bob.go('/', 1500);
    await bob.ev(`document.getElementById('friendsBtn').click()`);
    await sleep(500);
    check('still there after a reload', (await rows(bob)).some(r => r.includes('Ann') && r.includes('2')), JSON.stringify(await rows(bob)));
    await bob.ev(`document.querySelector('#scope button:last-child').click()`);
    await sleep(200);
    check('nobody opened yet: the public top says so', (await bob.text('#topRanks'))?.includes('nikdo'), await bob.text('#topRanks'));
  } finally {
    ann.close();
    bob.close();
  }
}

/** Moving a profile: Ann's old phone makes a code, her new phone (which has a game of its own) takes it over. */
export async function transfer({ base }) {
  const old = await browser(base, 9305);
  const neu = await browser(base, 9306, { width: 390, height: 844, mobile: true });
  try {
    for (const p of [old, neu]) {
      await p.go('/', 800);
      await p.ev(`localStorage.clear(); localStorage.setItem('numly-lang','"cs"'); localStorage.setItem('numly-seen','true')`);
    }
    await old.ev(`localStorage.setItem('numly-stats', JSON.stringify({ won: 7, streak: 3, best: 5, last: null, hist: { 4: 7 } })); localStorage.setItem('numly-name', '"Ann"')`);
    await neu.ev(`localStorage.setItem('numly-stats', JSON.stringify({ won: 1, streak: 1, best: 1, last: null, hist: { 9: 1 } }))`);
    await old.go('/');
    await neu.go('/');
    const oldPlayer = await old.ev(`JSON.parse(localStorage.getItem('numly-player'))`);
    const newPlayer = await neu.ev(`JSON.parse(localStorage.getItem('numly-player'))`);

    await old.ev(`document.getElementById('settingsBtn').click()`);
    await old.ev(`document.querySelector('.transferlink').click()`);
    await sleep(200);
    check('transfer dialog opens from the settings', await old.ev(`document.querySelector('.transferdlg').open`));
    await old.ev(`document.querySelector('.transferdlg .btn.gold').click()`);
    await sleep(800);
    const code = await old.text('.trcode');
    check('a code to type on the other device', /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code ?? ''), code);

    await neu.go(`/?from=link#transfer=${code.toLowerCase()}`); // a query too, so this is a real load, not a hash change
    await sleep(1100);
    check('a transfer link opens the dialog and claims the code at once', await neu.ev(`document.querySelector('.transferdlg').open && !!document.querySelector('.trwho') && location.hash === ''`));
    check('shows whose profile it is before taking it', (await neu.text('.trwho'))?.includes('Ann') && (await neu.text('.trwho')).includes('7'));
    check('warns that this device\'s progress gets replaced', (await neu.text('.transferdlg .note'))?.includes('(1)'));
    await neu.ev(`document.querySelector('.transferdlg .ask .btn.gold').click()`);
    await sleep(1500);
    check('the new device is now the same player', (await neu.ev(`JSON.parse(localStorage.getItem('numly-player'))`)) === oldPlayer);
    check('stats came along', (await neu.ev(`JSON.parse(localStorage.getItem('numly-stats')).won`)) === 7 && (await neu.ev(`JSON.parse(localStorage.getItem('numly-name'))`)) === 'Ann');
    check('the replaced profile is kept as a backup', (await neu.ev(`JSON.parse(JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.startsWith('numly-backup-'))))['numly-stats']).won`)) === 1);

    await neu.ev(`document.getElementById('settingsBtn').click(); document.querySelector('.transferlink').click()`);
    await sleep(200);
    await neu.ev(`(() => { const i = document.getElementById('trInput'); i.value = '${code}'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.transferdlg .nameform button').click(); })()`);
    await sleep(800);
    check('a code works only once', (await neu.text('.transferdlg .note.bad'))?.includes('neplatí'));
    await neu.ev(`document.querySelector('.trrestore').click()`);
    await sleep(1500);
    check('the replaced profile can be restored', (await neu.ev(`JSON.parse(localStorage.getItem('numly-player'))`)) === newPlayer && (await neu.ev(`JSON.parse(localStorage.getItem('numly-stats')).won`)) === 1);
    check('no page errors', !old.errors.length && !neu.errors.length, [...old.errors, ...neu.errors].join(' | '));
  } finally {
    old.close();
    neu.close();
  }
}

/** The changelog page lists the releases from CHANGELOG.md, and the footer links to it with the version. */
export async function changelog({ base }) {
  const p = await browser(base, 9320);
  try {
    await p.reset();
    const link = await p.ev(`document.querySelector('.footlinks a[href="/changelog"]')?.textContent`);
    check('footer links to the changelog with the version', /v\d+\.\d+\.\d+/.test(link ?? ''), link);
    await p.go('/changelog');
    check('changelog page lists a release', /^\d+\.\d+\.\d+/.test((await p.text('.changelog h2')) ?? '') && (await p.ev(`document.querySelectorAll('.changelog li').length`)) > 0);
    check('no page errors', !p.errors.length, p.errors.join(' | '));
  } finally {
    p.close();
  }
}

/** One player on two devices: a game started on one is finished on the other, and both end up with the win. */
export async function linked({ base, env }) {
  const a = await browser(base, 9318);
  const b = await browser(base, 9319);
  try {
    await a.reset('Ann');
    // Guesses that obey every rule of the day, so this passes on any date.
    await a.type('11234', 3000);
    await a.type('56778', 3000);
    // The second device plays as the same player, as after "play on another device".
    const player = await a.ev(`localStorage.getItem('numly-player')`);
    await b.reset('Ann');
    await b.ev(`localStorage.setItem('numly-player', ${JSON.stringify(player)})`);
    await b.go('/', 2500);
    const rowsB = await b.ev(`[...document.querySelectorAll('.log .row .g')].map(g => g.textContent)`);
    check('the other device continues today\'s game', JSON.stringify(rowsB) === JSON.stringify(['56778', '11234']), JSON.stringify(rowsB));
    await b.type(await codeFor(gameDay(), env.SECRET), 12000);
    check('it opens the safe there', await b.ev(`document.getElementById('door').classList.contains('open')`));
    // Back on the first device: coming back to the screen picks up the win and the stats.
    await a.ev(`document.dispatchEvent(new Event('visibilitychange'))`);
    await sleep(2500);
    check('the first device shows the safe open', await a.ev(`document.getElementById('door').classList.contains('open')`));
    check('and counts the win once', (await a.ev(`JSON.parse(localStorage.getItem('numly-stats')).won`)) === 1, await a.ev(`localStorage.getItem('numly-stats')`));
    check('the stats agree on both devices', (await b.ev(`JSON.parse(localStorage.getItem('numly-stats')).won`)) === 1);
    check('no page errors', !a.errors.length && !b.errors.length, [...a.errors, ...b.errors].join(' | '));
  } finally {
    a.close();
    b.close();
  }
}
