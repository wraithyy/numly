<script>
  import { openDialog } from './lib/dom.js';
  // How to add the game to the home screen where the browser offers no install prompt (Safari on iOS above all).
  // On iPhone the home screen app gets its own storage, so a profile already played here goes along as a code.
  import { formatCode } from '../../shared/transfer.js';
  import { player, ui } from './lib/app.svelte.js';
  import { load } from './lib/storage.js';
  import { createCode, localWins } from './lib/transfer.svelte.js';

  let dialog;
  export const show = () => openDialog(dialog);
  const t = $derived(ui.t);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const hasProfile = localWins() > 0 || Boolean(load('numly-name', ''));

  let code = $state('');
  let error = $state('');
  let busy = $state(false);
  async function make() {
    busy = true;
    error = '';
    try {
      code = formatCode((await createCode(player)).code);
    } catch (err) {
      console.error('Install code failed:', err);
      error = t(err.message === 'trLimited' ? 'trLimited' : 'offline');
    } finally {
      busy = false;
    }
  }
</script>

<dialog class="installdlg" bind:this={dialog}>
  <h2>{t('inTitle')}</h2>
  <ol class="steps">{@html t(ios ? 'inIos' : 'inOther')}</ol>
  {#if ios && hasProfile}
    <p class="note">{t('inCode')}</p>
    {#if code}
      <p class="trcode" aria-live="polite">{code}</p>
      <p class="note">{t('mvValid')}</p>
    {:else}
      <button type="button" class="btn wide" disabled={busy} onclick={make}>{t('trCreate')}</button>
    {/if}
    {#if error}<p class="note bad" role="alert">{error}</p>{/if}
  {/if}
  <p class="note">{t('inWhy')}</p>
  <form method="dialog"><button class="btn gold wide">{t('close')}</button></form>
</dialog>
