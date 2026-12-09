<script>
  import { onMount } from 'svelte';
  import Header from '../Header.svelte';
  import FriendsDialog from '../FriendsDialog.svelte';
  import WeekVault from './WeekVault.svelte';
  import Wheel from '../Wheel.svelte';
  import WeekLog from './WeekLog.svelte';
  import HideCode from '../HideCode.svelte';
  import RemindOffer from '../daily/RemindOffer.svelte';
  import WeekBoard from './WeekBoard.svelte';
  import Clues from './Clues.svelte';
  import Heist from './Heist.svelte';
  import WeekHelp from './WeekHelp.svelte';
  import WeekStats from './WeekStats.svelte';
  import WeekNotes from './WeekNotes.svelte';
  import { load } from '../lib/storage.js';
  import { ui } from '../lib/app.svelte.js';
  import { startFriends } from '../lib/friends.svelte.js';
  import { wk, refs, loadWeek, fillFrom, submit, isChar } from './week.svelte.js';
  import { clockText, difficulty } from '../../../shared/week.js';

  let friendsDlg, help, stats;
  startFriends({ padUsed: () => false });
  onMount(() => {
    loadWeek();
    if (!load('numly-week-seen', false)) help.show();
    // Tries live on the server: back on screen, show the ones made meanwhile on another device.
    const refresh = () => { if (document.visibilityState === 'visible' && !wk.busy) loadWeek(); };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  });

  const t = $derived(ui.t);
  const newbie = !load('numly-stats', { won: 0 }).won; // never opened a daily safe
  const spec = $derived(wk.view?.spec);
  const weekNo = $derived(wk.view ? String(Number(wk.view.week.split('-W')[1])) : '');
  const modText = m => t(`mod_${m}_d`, { sum: spec.sum ?? spec.sums?.join(' · '), per: spec.perDay }) + (m === 'sum' && spec.base === 16 ? ' (A=10 … F=15)' : '');

  // Timer weeks: the clock runs from the first try to the solve, as the board ranks it.
  let now = $state(Date.now());
  $effect(() => {
    const c = wk.view?.clock;
    if (!c?.start || c.end) return;
    const id = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(id);
  });
  const clock = $derived(wk.view?.clock ? clockText(wk.view.clock.start ? now - wk.view.clock.start : 0, t('weekDays')) : null); // shown only until solved

  // Type straight away without clicking a cell first.
  function onKeydown(e) {
    if (e.target !== document.body || !wk.view || wk.view.solved || e.metaKey || e.ctrlKey || document.querySelector('dialog[open]')) return;
    if (e.key.length === 1 && isChar(e.key)) {
      e.preventDefault();
      const firstEmpty = wk.digits.findIndex(d => !d);
      fillFrom(firstEmpty < 0 ? spec.len - 1 : firstEmpty, e.key);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  }
</script>

<svelte:document onkeydown={onKeydown} />

<main>
  <Header
    meta={t('weekMeta', { w: weekNo })}
    here="week"
    onFriends={() => friendsDlg.show()}
    onHelp={() => help.show()}
    onStats={() => stats.show()}
  />

  {#if !wk.view}
    <!-- An empty door holds the safe's place, so the page transition has a safe to carry over while /api/week answers. -->
    {#if !wk.error}
      <!-- built like the real door (tray, empty cells, dial, bolts) so its height matches and nothing in it can be used -->
      <div class="vault" aria-hidden="true" inert>
        <div class="door skeleton">
          <div class="top"></div>
          <div class="otp long">
            {#each { length: 5 } as _, i (i)}<div class="slot"><i class="nudge"></i><input disabled /><i class="nudge"></i></div>{/each}
          </div>
          <div class="base"><Wheel angle={0} disabled label="" /><span class="hint">&nbsp;</span></div>
          <i class="bolt"></i><i class="bolt"></i><i class="bolt"></i>
        </div>
      </div>
    {/if}
    <p id="msg" role="status">{wk.error ? t('offline') : t('loading')}</p>
  {:else}
    <section class="weekcard">
      <div class="cardhead"><h2>{t(`type_${spec.type}`)}</h2><span class="diff {difficulty(spec)}">{t(`diff_${difficulty(spec)}`)}</span></div>
      <p>{t(`type_${spec.type}_d`, { len: spec.len })} {t('perDay', { per: spec.perDay })}</p>
      {#if spec.mods.length}
        <ul class="mods">
          {#each spec.mods as m (m)}<li><b>{t(`mod_${m}`)}</b> {modText(m)}</li>{/each}
        </ul>
      {/if}
    </section>

    {#if newbie}<p class="newbie"><a href="/">{t('newbie')}</a></p>{/if}
    {#if spec.clues}<Clues clues={spec.clues} len={spec.len} total={spec.cluesTotal} />{/if}
    {#if wk.view.heist}<Heist />{/if}
    <WeekVault {weekNo} />
    <p id="msg" role="status">{wk.msg}</p>
    {#if wk.view.solved && wk.open}<RemindOffer kind="weekly" />{/if}
    {#if !wk.view.solved}
      <p class="limits">
        <span class:out={wk.view.todayLeft === 0}>{t('todayLeft', { n: wk.view.todayLeft })}</span>
        {#if clock}<span class="clock">{t('weekClock', { t: clock })}</span>{/if}
      </p>
    {/if}
    {#if spec.type !== 'grid'}<WeekNotes />{/if}
    {#if wk.view.tries.length && !wk.view.solved}<div class="logbar"><HideCode /></div>{/if}
    <WeekLog />
    <WeekBoard />

    <section class="lastweek">
      <h3 class="subtitle">{t('lastWeek')}</h3>
      <p><code>{wk.view.last.code}</code> · {[t(`type_${wk.view.last.spec.type}`), ...wk.view.last.spec.mods.map(m => t(`mod_${m}`))].join(' · ')}</p>
    </section>
  {/if}
</main>

<FriendsDialog bind:this={friendsDlg} game="week" />
<WeekHelp bind:this={help} />
<WeekStats bind:this={stats} />
<canvas id="fx" bind:this={refs.fx}></canvas>
