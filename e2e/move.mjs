import { browser, check, sleep } from './lib.mjs';

/** The move to numly.cc: the old address hands the profile over in a link, the new one claims it. */
export async function move({ base }) {
  const old = await browser(base, 9351, { init: `globalThis.numlyHost = 'numly.jkvapil.cz'; globalThis.numlyNewOrigin = '${base}';` });
  const neu = await browser(base, 9352, { init: `globalThis.numlyHost = 'numly.cc';` });
  try {
    await old.reset('Ann');
    await old.ev(`localStorage.setItem('numly-stats', JSON.stringify({ won: 3, streak: 2, best: 2, last: null, hist: {}, sum: 30, min: 8, tiers: { gold: 3 } }))`);
    await old.go('/');
    check('move: old address shows the banner', (await old.text('#moveTitle'))?.includes('numly.cc'));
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
    check('move: no page errors', !old.errors.length && !neu.errors.length, [...old.errors, ...neu.errors].join(' | '));
  } finally {
    old.close();
    neu.close();
  }
}
