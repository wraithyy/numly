<script>
  // Once, right after a win: the evening reminder lives in the settings, where few players look,
  // and a streak that has just grown is the moment it is worth something.
  import { ui } from '../lib/app.svelte.js';
  import { load, store } from '../lib/storage.js';
  import { push, togglePush } from '../lib/push.svelte.js';

  const KEY = 'numly-remind-offered';
  let answered = $state(load(KEY, false));
  const t = $derived(ui.t);
  const answer = async on => {
    answered = true;
    store(KEY, true);
    if (on) await togglePush('daily');
  };
</script>

{#if push.ready && !push.daily && !push.denied && !answered}
  <div class="remindoffer" role="group" aria-label={t('pushDaily')}>
    <p>{t('remindOffer')}</p>
    <div class="actions">
      <button class="btn gold sm" disabled={push.busy} onclick={() => answer(true)}>{t('remindYes')}</button>
      <button class="btn sm" onclick={() => answer(false)}>{t('remindNo')}</button>
    </div>
  </div>
{/if}
