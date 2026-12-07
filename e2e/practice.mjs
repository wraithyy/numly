import { browser, check } from './lib.mjs';

// Math.random pinned to 0 makes every practice code all zeros.
export async function practice({ base }) {
  const p = await browser(base, 9341, { init: 'Math.random = () => 0;' });
  const left = () => p.ev(`document.querySelector('.limits span')?.textContent`);
  try {
    await p.go('/', 800);
    await p.ev(`localStorage.clear(); localStorage.setItem('numly-lang','"cs"'); localStorage.setItem('numly-seen','true')`);
    check('practice: header tab on the daily page', Boolean(await p.ev(`document.querySelector('#tabPractice[href="/practice"]:not([aria-current])')`)));
    await p.go('/practice');
    check('practice: free mode by default, no friends button', await p.ev(`!document.querySelector('#friendsBtn') && document.querySelector('.seg [aria-pressed="true"]').textContent === 'Volně'`));
    await p.type('01111');
    check('practice: one hit reported', (await p.text('#msg')).includes('1 z 5'));
    check('practice: the new line feeds out of the tape printer', await p.ev(`!!document.querySelector('.log li.new')`));
    await p.type('00000', 6000);
    check('practice: safe opens', await p.ev(`document.querySelector('.door').classList.contains('open')`));
    check('practice: free stats kept', JSON.parse(await p.ev(`localStorage.getItem('numly-practice-free')`)).won === 1);
    await p.ev(`document.querySelector('.inside .btn').click()`);
    check('practice: next safe closes the door', await p.ev(`!document.querySelector('.door').classList.contains('open')`));

    await p.ev(`document.querySelectorAll('.seg button')[1].click()`);
    await p.ev(`[...document.querySelectorAll('.lens button')].find(b => b.textContent === '3').click()`);
    check('practice: survival 3 digits starts with 16 tries', (await left()).includes('16'), await left());
    await p.type('111');
    await p.type('000', 6000);
    check('practice: opening refunds tries and counts the run', (await left()).includes('22') && (await p.text('.badges')).includes('1'), await left() + ' / ' + await p.text('.badges'));
    check('practice: best run stored', JSON.parse(await p.ev(`localStorage.getItem('numly-practice-best')`))['3'] === 1);
    await p.ev(`document.querySelector('.inside .btn').click()`);
    for (let i = 0; i < 22; i++) await p.type('111', 700); // exactly the 22 tries left: one more Enter starts a new run
    check('practice: run ends when tries run out', (await p.text('#msg')).includes('000') && Boolean(await p.ev(`document.querySelector('.actions .btn.gold')`)), await p.text('#msg') + ' / ' + await left());

    // The 5x5 wall: Math.random is pinned to 0, so the code is 25 zeros.
    await p.ev(`document.getElementById('prGrid').click()`);
    check('practice grid: 25 cells', (await p.ev(`document.querySelectorAll('.wall input').length`)) === 25);
    const lastCell = `document.querySelectorAll('.wall input')[24]`;
    await p.ev(`${lastCell}.focus()`);
    await p.send('Input.insertText', { text: '0' });
    await p.ev(`document.querySelector('.lockmode').click()`);
    await p.ev(`${lastCell}.click()`);
    await p.ev(`document.querySelector('.lockmode').click()`);
    await p.type('00000' + '1'.repeat(19));
    check('practice grid: row and column hits', (await p.ev(`[...document.querySelectorAll('.wall .hit')].map(e => e.textContent).join(',')`)) === '5,0,0,0,1,1,1,1,1,2');
    check('practice grid: log shows rows and columns', (await p.ev(`[...document.querySelectorAll('.log .mini b')].map(e => e.textContent).join(',')`)) === '5,0,0,0,1,11112');
    check('practice grid: locked cell stays filled', (await p.ev(`${lastCell}.value + ${lastCell}.classList.contains('locked')`)) === '0true');
    await p.type('0'.repeat(24), 10000);
    check('practice grid: wall opens', await p.ev(`document.querySelector('.door').classList.contains('open')`));
    check('practice: no page errors', !p.errors.length, p.errors.join(' | '));
  } finally {
    p.close();
  }
}
