<script>
  // Practice: local safes with a random code. Free play has no limits; survival shares one budget of tries
  // across a run of safes. Nothing is sent to the server or counted in the daily stats.
  import { tick } from 'svelte';
  import Header from './Header.svelte';
  import Wheel from './Wheel.svelte';
  import HideCode from './HideCode.svelte';
  import { mask, sfx, ui } from './lib/app.svelte.js';
  import { load, store } from './lib/storage.js';
  import { restartAnimation, vibrate } from './lib/dom.js';
  import { payoff, winSequence } from './lib/reveal.js';
  import { scoreOf, tierOf } from '../../shared/logic.js';
  import { LENS, par, startBudget, refund, randomCode, bestKey } from '../../shared/practice.js';

  const DIGITS = '0123456789ABCDEF';
  const CHEVRON = { up: 'M3 10l8-7 8 7', down: 'M3 2l8 7 8-7' };
  const SWIPE_STEP = 22;
  const t = $derived(ui.t);

  let set = $state(load('numly-practice', { mode: 'free', len: 5, hex: false }));
  let best = $state(load('numly-practice-best', {}));
  let free = $state(load('numly-practice-free', { won: 0, sum: 0 }));
  const base = $derived(set.hex ? 16 : 10);
  const survival = $derived(set.mode === 'survival');

  let code = $state('');
  let tries = $state([]);
  let digits = $state([]);
  let leds = $state(0);
  let ledsWin = $state(false);
  let wheel = $state(0);
  let misses = $state(0);
  let msg = $state('');
  let open = $state(false);
  let instant = $state(true);
  let busy = $state(false);
  let tier = $state(null);
  let run = $state({ opened: 0, budget: 0, over: false, gained: 0 });

  const cells = [];
  let door, vault, fx;

  const record = $derived(best[bestKey(set.len, base)] ?? 0);
  const canEdit = () => !busy && !open && !run.over;
  const isChar = c => DIGITS.slice(0, base).includes(c.toUpperCase());

  function newSafe() {
    // The win sequence leaves its reels and retracted bolts behind; the daily safe never closes again, this one does.
    vault?.querySelectorAll('.reel').forEach(el => el.remove());
    vault?.getAnimations({ subtree: true }).forEach(a => a.cancel());
    code = randomCode(set.len, base);
    tries = [];
    digits = Array(set.len).fill('');
    leds = 0;
    ledsWin = false;
    misses = 0;
    tier = null;
    instant = true;
    open = false;
    msg = '';
    tick().then(() => cells[0]?.focus({ preventScroll: true })); // after the inputs are enabled again
  }

  function newRun() {
    run = { opened: 0, budget: startBudget(set.len, base), over: false, gained: 0 };
    newSafe();
  }

  function change(patch) {
    set = { ...set, ...patch };
    store('numly-practice', set);
    sfx.toggle();
    newRun();
  }

  newRun();

  // ---------------------------------------------------------------- input (as on the weekly safe)

  function stepChar(i, delta) {
    if (!canEdit()) return;
    const value = digits[i];
    const current = value === '' ? (delta > 0 ? -1 : base) : DIGITS.indexOf(value);
    digits[i] = DIGITS[(current + delta + base) % base];
    restartAnimation(cells[i], delta > 0 ? 'roll-up' : 'roll-down');
    sfx.roll();
    vibrate(5);
  }

  function fillFrom(i, chars) {
    if (!canEdit()) return;
    let k = 0;
    for (; k < chars.length && i + k < set.len; k++) {
      digits[i + k] = chars[k].toUpperCase();
      restartAnimation(cells[i + k], 'tap');
    }
    cells[Math.min(i + k, set.len - 1)]?.focus();
    sfx.type();
  }

  function setGuess(guess) {
    if (!canEdit()) return;
    digits = [...guess];
    cells.at(-1)?.focus({ preventScroll: true });
    sfx.type();
  }

  function onInput(e, i) {
    const cell = e.currentTarget;
    const chars = [...(e.inputType === 'insertText' ? e.data || '' : cell.value)].filter(isChar).join('');
    if (chars) fillFrom(i, chars);
    else digits[i] = '';
    cell.value = digits[i];
  }

  function onKeydown(e, i) {
    const move = { ArrowLeft: i - 1, ArrowRight: i + 1 }[e.key];
    const roll = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (roll) {
      e.preventDefault();
      stepChar(i, roll);
    } else if (e.key === 'Backspace' && !digits[i] && i > 0) {
      e.preventDefault();
      digits[i - 1] = '';
      cells[i - 1].focus();
    } else if (move >= 0 && move < set.len) {
      e.preventDefault();
      cells[move].focus();
    }
  }

  function onDocKeydown(e) {
    if (e.target !== document.body || e.metaKey || e.ctrlKey) return;
    if (e.key === 'Enter' && (open || run.over)) {
      e.preventDefault();
      return run.over ? newRun() : newSafe();
    }
    if (!canEdit()) return;
    if (e.key.length === 1 && isChar(e.key)) {
      e.preventDefault();
      const firstEmpty = digits.findIndex(d => !d);
      fillFrom(firstEmpty < 0 ? set.len - 1 : firstEmpty, e.key);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  }

  let swipeY = null;
  const swipeStart = e => { if (e.pointerType !== 'mouse') swipeY = e.clientY; };
  function swipeMove(e, i) {
    if (swipeY === null) return;
    const dy = swipeY - e.clientY;
    if (Math.abs(dy) < SWIPE_STEP) return;
    stepChar(i, dy > 0 ? 1 : -1);
    swipeY = e.clientY;
  }
  const swipeEnd = () => (swipeY = null);

  // ---------------------------------------------------------------- a turn

  function shake(message) {
    msg = message;
    restartAnimation(door, 'shake');
    sfx.error();
    vibrate([30, 40, 30]);
  }

  function submit() {
    if (!canEdit()) return;
    const guess = digits.join('');
    if (guess.length !== set.len) return shake(t('weekMissing', { len: set.len }));
    const hits = scoreOf(guess, code);
    const solved = guess === code;
    busy = true;
    tries = [...tries, { guess, hits }];
    if (survival) run = { ...run, budget: run.budget - 1 };
    wheel += 360 + hits * 45;
    digits = Array(set.len).fill('');
    leds = 0;
    if (solved) return win(guess);
    sfx.wheel();
    if (hits === 0) misses++;
    const done = () => {
      busy = false;
      if (survival && run.budget <= 0) {
        run = { ...run, over: true };
        msg = t('prOver', { code });
        return shake(msg);
      }
      msg = t('weekHits', { n: hits, len: set.len });
      cells[0]?.focus();
    };
    if (hits === 0) return setTimeout(() => { sfx.miss(); done(); }, 400);
    for (let k = 0; k < hits; k++) {
      setTimeout(() => {
        leds = k + 1;
        sfx.click();
        vibrate(18);
        if (k === hits - 1) done();
      }, 380 + k * 160);
    }
  }

  async function win(guess) {
    msg = '';
    const p = par(set.len, base);
    tier = tierOf(tries.length, false, [p, Math.round(1.4 * p), 2 * p]);
    if (survival) {
      const opened = run.opened + 1;
      const gained = refund(set.len, base, opened);
      run = { ...run, opened, gained, budget: run.budget + gained };
      if (opened > record) {
        best = { ...best, [bestKey(set.len, base)]: opened };
        store('numly-practice-best', best);
      }
    } else {
      free = { won: free.won + 1, sum: free.sum + tries.length };
      store('numly-practice-free', free);
    }
    await winSequence({
      vault, door, cells: cells.slice(0, set.len), code: guess, base, sfx,
      onLock: i => (leds = i + 1),
      onLocked: () => (ledsWin = true),
    });
    instant = false;
    open = true;
    sfx.door();
    setTimeout(() => {
      payoff({ vault, fx, tier, sfx });
      busy = false;
    }, 900);
  }

  const rows = $derived(tries.map((x, i) => ({ ...x, i })).reverse());
  const bestHits = $derived(Math.max(0, ...tries.map(x => x.hits)));
  const avg = $derived(free.won ? (Math.round((10 * free.sum) / free.won) / 10).toLocaleString(ui.lang) : '–');
</script>

<svelte:document onkeydown={onDocKeydown} />

<main>
  <Header meta={t('prMeta')} streak={survival ? run.opened : null} nav={{ href: '/', label: t('dailyBtn') }} />

  <section class="weekcard practice">
    <div class="seg" role="group">
      <button type="button" aria-pressed={!survival} onclick={() => change({ mode: 'free' })}>{t('prFree')}</button>
      <button type="button" aria-pressed={survival} onclick={() => change({ mode: 'survival' })}>{t('prSurvival')}</button>
    </div>
    <p>{t(survival ? 'prSurvD' : 'prFreeD')}</p>
    <div class="prset">
      <span>{t('prLen')}</span>
      <div class="lens" role="group" aria-label={t('prLen')}>
        {#each LENS as n (n)}<button type="button" aria-pressed={set.len === n} onclick={() => change({ len: n })}>{n}</button>{/each}
      </div>
      <button type="button" class="hexbtn" aria-pressed={set.hex} onclick={() => change({ hex: !set.hex })}>{t('prHex')}</button>
    </div>
  </section>

  <div class="vault" data-tier={tier} class:fresh={!instant} bind:this={vault}>
    <div class="inside" aria-live="polite">
      {#if open}
        <HideCode />
        <div>
          <p class="eyebrow">{t('opened')}</p>
          <p class="loot long"><span>{mask(code)}</span></p>
          <p>{t('weekSolved', { n: tries.length })}{#if survival} · <b>{t('prRefund', { n: run.gained })}</b>{/if}</p>
          <div class="actions"><button class="btn gold" onclick={newSafe}>{t('prNext')}</button></div>
        </div>
      {/if}
    </div>
    <div class="leak"></div>
    <form class="door" id="door" class:open class:instant bind:this={door} onsubmit={e => { e.preventDefault(); submit(); }}>
      <div class="top">
        <span class="label">{survival ? t('label', { d: run.opened + 1 }) : t('prLabel')}</span>
        <div class="leds" class:win={ledsWin} role="img" aria-label={t('leds')}>
          {#each { length: set.len } as _, i (i)}<span class="led small" class:on={i < leds}></span>{/each}
        </div>
      </div>
      <div class="otp long" style:grid-template-columns="repeat({set.len}, minmax(0, 1fr))">
        {#each { length: set.len } as _, i (i)}
          <div class="slot">
            {@render nudge('up', i)}
            <input
              bind:this={cells[i]}
              value={digits[i]}
              disabled={open || run.over}
              inputmode={base === 16 ? 'text' : 'numeric'}
              autocapitalize="characters"
              autocomplete="off"
              enterkeyhint="go"
              aria-label={t('digit', { n: i + 1 })}
              onfocus={e => e.currentTarget.select()}
              oninput={e => onInput(e, i)}
              onkeydown={e => onKeydown(e, i)}
              onpointerdown={swipeStart}
              onpointermove={e => swipeMove(e, i)}
              onpointerup={swipeEnd}
              onpointercancel={swipeEnd}
            />
            {@render nudge('down', i)}
          </div>
        {/each}
      </div>
      <div class="base">
        <Wheel angle={wheel} {misses} disabled={open || run.over} label={t('wheel')} />
        <span class="hint">{t('turn')} · ENTER</span>
      </div>
      <i class="bolt"></i><i class="bolt"></i><i class="bolt"></i>
    </form>
  </div>

  <p id="msg" role="status">{msg}</p>
  <p class="limits">
    {#if survival}
      <span class:out={run.budget <= 3}>{t('prLeft', { n: run.budget })}</span>
      <span>{t('prBest', { n: record })}</span>
    {:else}
      <span>{t('prStats', { n: free.won, a: avg })}</span>
    {/if}
  </p>
  <div class="actions">
    {#if run.over}
      <button class="btn gold" onclick={newRun}>{t('prAgain')}</button>
    {:else if !survival && !open}
      <button class="btn sm" onclick={newSafe}>{t('prNew')}</button>
    {/if}
  </div>

  {#if tries.length && !open}<div class="logbar"><HideCode /></div>{/if}
  <ol class="log week">
    {#each rows as r (r.i)}
      <li>
        <button type="button" class="row {r.hits === bestHits && bestHits > 0 ? 'best' : ''}" aria-label={t('row', { g: r.guess, s: r.hits })} onclick={() => setGuess(r.guess)}>
          <span class="n">#{String(r.i + 1).padStart(2, '0')}</span>
          <span class="g">{mask(r.guess)}</span>
          <span class="pins">{#each { length: set.len } as _, k (k)}<span class="pin" class:on={k < r.hits}></span>{/each}</span>
          <span class="k">{r.hits}/{set.len}</span>
        </button>
      </li>
    {/each}
  </ol>
</main>

<canvas id="fx" bind:this={fx}></canvas>

{#snippet nudge(dir, i)}
  <button
    type="button"
    class="nudge {dir}"
    tabindex="-1"
    aria-label={t(dir === 'up' ? 'incr' : 'decr', { n: i + 1 })}
    onpointerdown={e => e.preventDefault()}
    onclick={() => stepChar(i, dir === 'up' ? 1 : -1)}
  >
    <svg viewBox="0 0 22 12"><path d={CHEVRON[dir]} /></svg>
  </button>
{/snippet}
