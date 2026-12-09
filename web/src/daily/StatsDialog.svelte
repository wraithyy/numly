<script>
  import { openDialog } from '../lib/dom.js';
  import { LEN, archiveDays, avgTries, dayNumber, streakNow } from '../../../shared/logic.js';
  import { ui } from '../lib/app.svelte.js';
  import { load } from '../lib/storage.js';
  import { transfer } from '../lib/transfer.svelte.js';
  import { friends } from '../lib/friends.svelte.js';
  import { game, today, day, archived, won } from './game.svelte.js';

  let dialog, days = $state([]);
  export const show = () => {
    days = archiveDays(today).map(d => ({ d, ...dayState(d) })); // fresh on every open: other tabs may have played
    openDialog(dialog);
  };
  const t = $derived(ui.t);

  // One bar per reward tier, as the safe shows it once open.
  const TIER_ROWS = [['pink', '≤10'], ['gold', '11–14'], ['purple', '15–20'], ['blue', '21+'], ['silver', null]];
  const tiers = $derived(game.stats.tiers || {});
  const max = $derived(Math.max(1, ...TIER_ROWS.map(([k]) => tiers[k] || 0)));
  const todays = $derived(!archived && won() ? game.tier : null);
  const avg = $derived(avgTries(game.stats));

  function dayState(d) {
    const { guesses, hits } = load(`numly2-${d}`, { guesses: [], hits: {} });
    const solved = guesses.length > 0 && hits[guesses.at(-1)] === LEN;
    return { solved, tries: guesses.length };
  }
  const date = d => new Date(d).toLocaleDateString(ui.lang, { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
</script>

<dialog id="stats" bind:this={dialog}>
  <h2>{t('statsTitle')}</h2>
  <div class="tiles four">
    <div><b>{game.stats.won}</b><span>{t('sWon')}</span></div>
    <div><b>{streakNow(game.stats, today)}</b><span>{t('sStreak')}</span></div>
    <div><b>{avg == null ? '–' : avg.toLocaleString(ui.lang)}</b><span>{t('sAvg')}</span></div>
    <div><b>{game.stats.min ?? '–'}</b><span>{t('sFewest')}</span></div>
  </div>
  {#if game.stats.badges}<p class="badgecount">{t('badges', { n: game.stats.badges })}</p>{/if}
  <div class="hist tierhist" title={t('tiers')}>
    {#each TIER_ROWS as [k, label] (k)}
      {@const v = tiers[k] || 0}
      <div class="bar {k}" class:today={k === todays}><span><em class="dot"></em>{label ?? t('padMark')}</span><i style:width="{(v / max) * 100}%">{v}</i></div>
    {/each}
  </div>

  <h3 class="subtitle">{t('archiveTitle')}</h3>
  <p class="note">{days.length ? t('archiveNote') : t('archiveEmpty')}</p>
  {#if days.length}
    <ul class="archive">
      {#each days as a (a.d)}
        <li class:solved={a.solved} class:current={a.d === day}>
          <a href="/?day={a.d}"><b>#{String(dayNumber(a.d)).padStart(3, '0')}</b> <span>{date(a.d)}</span>
            <em>{a.solved ? `${t('arcSolved')} · ${a.tries}` : a.tries ? `${t('arcPlaying')} · ${a.tries}` : t('arcNone')}</em></a>
        </li>
      {/each}
    </ul>
  {/if}
  <!-- the public top lives with the friends, where a nickname puts the player on it by name -->
  <button type="button" class="linkbtn toplink" onclick={() => (friends.open = 'day')}>{t('topOpen')}</button>
  <button type="button" class="linkbtn transferlink" onclick={() => (transfer.open = true)}>{t('trOpen')}</button>
  <form method="dialog"><button class="btn gold wide">{t('close')}</button></form>
</dialog>
