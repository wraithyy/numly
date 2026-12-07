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
  import { LENS, GRID_SIZE, GRID_LEN, par, startBudget, refund, randomCode, bestKey } from '../../shared/practice.js';
  import { judge } from '../../shared/week.js';

  const DIGITS = '0123456789ABCDEF';
  const CHEVRON = { up: 'M3 10l8-7 8 7', down: 'M3 2l8 7 8-7' };
  const SWIPE_STEP = 22;
  const t = $derived(ui.t);

  let set = $state(load('numly-practice', { mode: 'free', len: 5, hex: false }));
  let best = $state(load('numly-practice-best', {}));
  let free = $state(load('numly-practice-free', { won: 0, sum: 0 }));
  const grid = $derived(Boolean(set.grid)); // the 5x5 wall: row and column hits, cells can be locked
  const len = $derived(grid ? GRID_LEN : set.len);
  const base = $derived(set.hex && !grid ? 16 : 10);
  const survival = $derived(set.mode === 'survival');

  let code = $state('');
  let tries = $state([]);
  let digits = $state([]);
  let locks = $state({}); // grid cells the player is sure of ({ index: char }): they stay filled between tries
  let locking = $state(false); // while on, a tap locks or releases a cell instead of editing it
  let leds = $state(0);
  let newest = $state(false); // the last line feeds out of the tape printer, not on a fresh safe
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

  const record = $derived(best[bestKey(len, base)] ?? 0);
  const canEdit = () => !busy && !open && !run.over;
  const locked = i => locks[i] !== undefined;
  const blank = () => Array.from({ length: len }, (_, i) => locks[i] ?? '');

  function toggleLock(i) {
    if (!canEdit() || (!locked(i) && !digits[i])) return;
    const { [i]: was, ...rest } = locks;
    locks = was === undefined ? { ...rest, [i]: digits[i] } : rest;
    restartAnimation(cells[i], 'tap');
    sfx.toggle();
    vibrate(8);
  }
  const isChar = c => DIGITS.slice(0, base).includes(c.toUpperCase());

  function newSafe() {
    // The win sequence leaves its reels and retracted bolts behind; the daily safe never closes again, this one does.
    vault?.querySelectorAll('.reel').forEach(el => el.remove());
    vault?.getAnimations({ subtree: true }).forEach(a => a.cancel());
    code = randomCode(len, base);
    tries = [];
    newest = false;
    locks = {};
    locking = false;
    digits = blank();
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
    run = { opened: 0, budget: startBudget(len, base), over: false, gained: 0 };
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
    if (!canEdit() || locked(i)) return;
    const value = digits[i];
    const current = value === '' ? (delta > 0 ? -1 : base) : DIGITS.indexOf(value);
    digits[i] = DIGITS[(current + delta + base) % base];
    restartAnimation(cells[i], delta > 0 ? 'roll-up' : 'roll-down');
    sfx.roll();
    vibrate(5);
  }

  function fillFrom(i, chars) {
    if (!canEdit()) return;
    // Typing and pasting flow around the locked cells.
    const skip = at => { while (at < len && locked(at)) at++; return at; };
    let at = skip(i);
    for (const ch of chars) {
      if (at >= len) break;
      digits[at] = ch.toUpperCase();
      restartAnimation(cells[at], 'tap');
      at = skip(at + 1);
    }
    cells[Math.min(at, len - 1)]?.focus();
    sfx.type();
  }

  function setGuess(guess) {
    if (!canEdit()) return;
    digits = [...guess].map((c, i) => locks[i] ?? c);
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
      if (!locked(i - 1)) digits[i - 1] = '';
      cells[i - 1].focus();
    } else if (move >= 0 && move < len) {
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
      fillFrom(firstEmpty < 0 ? len - 1 : firstEmpty, e.key);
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
    if (guess.length !== len) return shake(t('weekMissing', { len }));
    // A grid try also carries its hits per row and column, judged exactly like the weekly wall.
    const marks = grid ? judge({ type: 'grid', size: GRID_SIZE, mods: [] }, null, guess, code) : null;
    const hits = scoreOf(guess, code);
    const solved = guess === code;
    busy = true;
    tries = [...tries, { guess, hits, ...(marks && { rows: marks.rows, cols: marks.cols }) }];
    newest = true;
    sfx.print();
    if (survival) run = { ...run, budget: run.budget - 1 };
    wheel += 360 + hits * 45;
    digits = blank();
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
      msg = t('weekHits', { n: hits, len });
      cells[Math.max(0, digits.indexOf(''))]?.focus();
    };
    if (hits === 0) return setTimeout(() => { sfx.miss(); done(); }, 400);
    for (let k = 0; k < hits; k++) {
      setTimeout(() => {
        leds = k + 1;
        sfx.click();
        vibrate(18);
        if (k === hits - 1) done();
      }, 380 + k * Math.min(160, 1500 / hits)); // a grid can light 25: keep the reveal short
    }
  }

  async function win(guess) {
    msg = '';
    const p = par(len, base);
    tier = tierOf(tries.length, false, [p, Math.round(1.4 * p), 2 * p]);
    if (survival) {
      const opened = run.opened + 1;
      const gained = refund(len, base, opened);
      run = { ...run, opened, gained, budget: run.budget + gained };
      if (opened > record) {
        best = { ...best, [bestKey(len, base)]: opened };
        store('numly-practice-best', best);
      }
    } else {
      free = { won: free.won + 1, sum: free.sum + tries.length };
      store('numly-practice-free', free);
    }
    await winSequence({
      vault, door, cells: cells.slice(0, len), code: guess, base, sfx,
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

  const last = $derived(tries.at(-1));
  const rows = $derived(tries.map((x, i) => ({ ...x, i })).reverse());
  const bestHits = $derived(Math.max(0, ...tries.map(x => x.hits)));
  const avg = $derived(free.won ? (Math.round((10 * free.sum) / free.won) / 10).toLocaleString(ui.lang) : '–');
</script>

<svelte:document onkeydown={onDocKeydown} />

<main>
  <Header meta={t('prMeta')} streak={survival ? run.opened : null} here="practice" />

  <section class="weekcard practice">
    <div class="seg" role="group">
      <button type="button" aria-pressed={!survival} onclick={() => change({ mode: 'free' })}>{t('prFree')}</button>
      <button type="button" aria-pressed={survival} onclick={() => change({ mode: 'survival' })}>{t('prSurvival')}</button>
    </div>
    <p>{t(survival ? 'prSurvD' : 'prFreeD')}</p>
    <div class="prset">
      <span>{t('prLen')}</span>
      <div class="lens" role="group" aria-label={t('prLen')}>
        {#each LENS as n (n)}<button type="button" aria-pressed={!grid && set.len === n} onclick={() => change({ len: n, grid: false })}>{n}</button>{/each}
        <button type="button" id="prGrid" aria-pressed={grid} onclick={() => change({ grid: true })}>{GRID_SIZE}×{GRID_SIZE}</button>
      </div>
      <button type="button" class="hexbtn" aria-pressed={set.hex && !grid} disabled={grid} onclick={() => change({ hex: !set.hex })}>{t('prHex')}</button>
    </div>
  </section>

  <div class="vault" data-tier={tier} class:fresh={!instant} bind:this={vault}>
    <div class="inside" aria-live="polite">
      {#if open}
        <HideCode />
        <div>
          <p class="eyebrow">{t('opened')}</p>
          <p class="loot long" class:wall={grid}>{#each grid ? code.match(/.{5}/g) : [code] as line, i (i)}<span style:--i={i}>{mask(line)}</span>{/each}</p>
          <p>{t('weekSolved', { n: tries.length })}{#if survival} · <b>{t('prRefund', { n: run.gained })}</b>{/if}</p>
          <div class="actions"><button class="btn gold" onclick={newSafe}>{t('prNext')}</button></div>
        </div>
      {/if}
    </div>
    <div class="leak"></div>
    <form class="door" id="door" class:open class:instant bind:this={door} onsubmit={e => { e.preventDefault(); submit(); }}>
      <div class="top">
        <span class="label">{survival ? t('label', { d: run.opened + 1 }) : t('prLabel')}</span>
        {#if grid}
          <span class="gridtools">
            <button type="button" class="lockmode" aria-pressed={locking} aria-label={t('lockMode')} title={t('lockMode')} disabled={open || run.over} onclick={() => (locking = !locking)}>
              <svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2" /><path d={locking ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V8a4 4 0 0 1 7.5-2'} /></svg>
            </button>
            <span class="gridscore" class:on={leds > 0}>{leds}/{len}</span>
          </span>
        {:else}
          <div class="leds" class:win={ledsWin} role="img" aria-label={t('leds')}>
            {#each { length: len } as _, i (i)}<span class="led small" class:on={i < leds}></span>{/each}
          </div>
        {/if}
      </div>
      {#if grid && locking}<p class="near">{t('lockHint')}</p>{/if}
      {#if grid}
        <!-- the last try's hits per row (right) and per column (bottom), as on the weekly wall -->
        <div class="wall" style:grid-template-columns="repeat({GRID_SIZE}, minmax(0, 1fr)) 1.6em">
          {#each { length: GRID_SIZE } as _, r (r)}
            {#each { length: GRID_SIZE } as _, c (c)}{@render cell(r * GRID_SIZE + c)}{/each}
            <span class="hit">{last?.rows?.[r] ?? '·'}</span>
          {/each}
          {#each { length: GRID_SIZE } as _, c (c)}<span class="hit">{last?.cols?.[c] ?? '·'}</span>{/each}
        </div>
      {:else}
        <div class="otp long" style:grid-template-columns="repeat({len}, minmax(0, 1fr))">
          {#each { length: len } as _, i (i)}
            <div class="slot">
              {@render nudge('up', i)}
              {@render cell(i)}
              {@render nudge('down', i)}
            </div>
          {/each}
        </div>
      {/if}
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
  {#if rows.length}
  <section class="logplate">
  <div class="printer"><span class="label">{t('tries', { n: rows.length })}</span><span class="hint">{t('logHint')}</span></div>
  <ol class="log week">
    {#each rows as r (r.i)}
      <li class:new={newest && r.i === tries.length - 1}>
        <button type="button" class="row {r.hits === bestHits && bestHits > 0 ? 'best' : ''}" aria-label={t('row', { g: r.guess, s: r.hits })} onclick={() => setGuess(r.guess)}>
          <span class="n">#{String(r.i + 1).padStart(2, '0')}</span>
          {#if r.rows}
            <span class="g mini">{#each r.guess.match(/.{5}/g) as line, k (k)}<span>{mask(line)}</span><b>{r.rows[k]}</b>{/each}<b>{r.cols.join('')}</b></span>
          {:else}
            <span class="g">{mask(r.guess)}</span>
            <span class="pins">{#each { length: len } as _, k (k)}<span class="pin" class:on={k < r.hits}></span>{/each}</span>
          {/if}
          <span class="k">{r.hits}/{len}</span>
        </button>
      </li>
    {/each}
  </ol>
  </section>
  {/if}
</main>

<canvas id="fx" bind:this={fx}></canvas>

{#snippet cell(i)}
  <input
    bind:this={cells[i]}
    value={digits[i]}
    disabled={open || run.over}
    class:locked={locks[i] !== undefined}
    readonly={locking || locks[i] !== undefined}
    inputmode={base === 16 ? 'text' : 'numeric'}
    autocapitalize="characters"
    autocomplete="off"
    enterkeyhint="go"
    aria-label={t('digit', { n: i + 1 })}
    onclick={() => locking && toggleLock(i)}
    onfocus={e => e.currentTarget.select()}
    oninput={e => onInput(e, i)}
    onkeydown={e => onKeydown(e, i)}
    onpointerdown={swipeStart}
    onpointermove={e => swipeMove(e, i)}
    onpointerup={swipeEnd}
    onpointercancel={swipeEnd}
  />
{/snippet}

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
