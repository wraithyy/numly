<script>
  // Once, right after a win: the reminders live in the settings, where few players look, and a safe
  // just opened is the moment one is worth something. kind: 'daily' (evening) or 'weekly' (Monday).
  import { ui } from '../lib/app.svelte.js';
  import { load, store } from '../lib/storage.js';
  import { push, togglePush } from '../lib/push.svelte.js';

  let { kind = 'daily' } = $props();
  const key = `numly-remind-offered${kind === 'weekly' ? '-week' : ''}`;
  let answered = $state(load(key, false));
  const t = $derived(ui.t);
  const answer = async on => {
    answered = true;
    store(key, true);
    if (on) await togglePush(kind);
  };
</script>

{#if push.ready && !push[kind] && !push.denied && !answered}
  <div class="remindoffer" role="group" aria-label={t(kind === 'weekly' ? 'pushToggle' : 'pushDaily')}>
    <p>{t(kind === 'weekly' ? 'remindOfferWeek' : 'remindOffer')}</p>
    <div class="actions">
      <button class="btn gold sm" disabled={push.busy} onclick={() => answer(true)}>{t('remindYes')}</button>
      <button class="btn sm" onclick={() => answer(false)}>{t('remindNo')}</button>
    </div>
  </div>
{/if}
