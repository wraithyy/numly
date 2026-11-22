import { browser, check, sleep } from './lib.mjs';

/** The move to numly.cc: the old address hands the profile over in a link, the new one claims it. */
export async function move({ base }) {
  const old = await browser(base, 9351, { init: `globalThis.numlyHost = 'numly.jkvapil.cz'; globalThis.numlyNewOrigin = '${base}';` });
  // Headless Chrome offers its own install prompt; Safari never does, so swallow it to get the manual steps.
  const neu = await browser(base, 9352, { init: `globalThis.numlyHost = 'numly.cc'; addEventListener('beforeinstallprompt', e => e.stopImmediatePropagation(), true);` });
  try {
    await old.reset('Ann');
    await old.ev(`localStorage.setItem('numly-stats', JSON.stringify({ won: 3, streak: 2, best: 2, last: null, hist: {}, sum: 30, min: 8, tiers: { gold: 3 } }))`);
    await old.go('/');
    check('move: old address shows the banner', (await old.text('#moveTitle'))?.includes('numly.cc'));
    check('move: old address offers no install of itself', !(await old.ev(`document.querySelector('.badges button')`)));
    await old.ev(`document.querySelector('.move .btn').click()`);
    await sleep(1500);
    const link = await old.ev(`location.href`);
    check('move: button opens the new address with a code', /\/#transfer=[A-Z0-9]{8}$/.test(link), link);

    await neu.reset();
    check('move: new address offers the code to newcomers', Boolean(await neu.ev(`document.querySelector('.move.small')`)));
    await neu.go(`/practice`, 800); // a hash-only change would stay in the same document
    await neu.go(`/#transfer=${link.split("=")[1]}`, 2500);
    check('move: link claims at once and asks to confirm', (await neu.text('.trwho'))?.includes('Ann'), await neu.text('.trwho'));
    await neu.ev(`document.querySelector('.transferdlg .ask .btn.gold').click()`);
    await sleep(2000);
    const stats = JSON.parse(await neu.ev(`localStorage.getItem('numly-stats')`));
    check('move: profile arrives with its stats', stats?.won === 3);
    check('move: same player on both addresses', (await neu.ev(`localStorage.getItem('numly-player')`)) === (await old.ev(`localStorage.getItem('numly-player')`)));
    check('move: newcomer hint gone after the move', !(await neu.ev(`document.querySelector('.move')`)));
    // Safari on an iPhone has no install prompt: the header offers the steps instead.
    await neu.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await neu.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    await neu.go('/');
    await neu.ev(`document.getElementById('installHelp')?.click()`);
    await neu.ev(`document.querySelector('.installdlg > .btn').click()`);
    await sleep(800);
    check('install: a profile played in Safari gets a code for the home screen app', /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test((await neu.text('.installdlg .trcode')) ?? ''), await neu.text('.installdlg .trcode'));
    check('install: iPhone gets the Safari steps', (await neu.ev(`document.querySelector('.installdlg').open`)) && (await neu.text('.installdlg .steps'))?.includes('Sdílet'), await neu.text('.installdlg .steps'));
    check('move: no page errors', !old.errors.length && !neu.errors.length, [...old.errors, ...neu.errors].join(' | '));
  } finally {
    old.close();
    neu.close();
  }
}
