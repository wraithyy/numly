<script>
  // Moving from numly.jkvapil.cz to numly.cc. localStorage belongs to one origin, so the profile travels
  // as a transfer code (lib/transfer.svelte.js). In a browser the code rides along in the link; an installed
  // app cannot carry it into a new install, so it shows the code to type in there.
  import { formatCode } from '../../shared/transfer.js';
  import { player, ui } from './lib/app.svelte.js';
  import { load, store } from './lib/storage.js';
  import { transfer, createCode, localWins } from './lib/transfer.svelte.js';

  // e2e sets numlyHost and numlyNewOrigin to play both sides on 127.0.0.1
  const NEW_ORIGIN = globalThis.numlyNewOrigin ?? 'https://numly.cc';
  const host = globalThis.numlyHost ?? location.hostname;
  const oldHost = host === 'numly.jkvapil.cz';
  const newHost = host === 'numly.cc';
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  const t = $derived(ui.t);
  let made = $state(null);
  let error = $state('');
  let busy = $state(false);
  let hint = $state(newHost && localWins() === 0 && !load('numly-move-hint-off', false));

  async function code() {
    busy = true;
    error = '';
    try {
      return (await createCode(player)).code;
    } catch (err) {
      console.error('Move code failed:', err);
      error = t(err.message === 'trLimited' ? 'trLimited' : 'offline');
      return null;
    } finally {
      busy = false;
    }
  }

  async function move() {
    const c = await code();
    if (c) location.href = `${NEW_ORIGIN}/#transfer=${c}`;
  }

  async function showCode() {
    const c = await code();
    if (c) made = formatCode(c);
  }

  function dismiss() {
    hint = false;
    store('numly-move-hint-off', true);
  }
</script>

{#if oldHost}
  <section class="move" aria-labelledby="moveTitle">
    <h2 id="moveTitle">{t('mvTitle')}</h2>
    {#if standalone}
      <ol>
        <li>{t('mvApp1')} <a href={NEW_ORIGIN} target="_blank" rel="noopener">numly.cc</a></li>
        <li>{t('mvApp2')}</li>
        <li>{t('mvApp3')}</li>
      </ol>
      {#if made}
        <p class="trcode" aria-live="polite">{made}</p>
        <p class="note">{t('mvValid')}</p>
      {:else}
        <button type="button" class="btn gold" disabled={busy} onclick={showCode}>{t('trCreate')}</button>
      {/if}
    {:else}
      <p>{t('mvText')}</p>
      <button type="button" class="btn gold" disabled={busy} onclick={move}>{t('mvGo')}</button>
    {/if}
    <p class="note">{t('mvPush')}</p>
    {#if error}<p class="note bad" role="alert">{error}</p>{/if}
  </section>
{:else if hint}
  <section class="move small">
    <p>{t('mvHint')}</p>
    <div class="ask">
      <button type="button" class="btn" onclick={dismiss}>{t('mvNew')}</button>
      <button type="button" class="btn gold" onclick={() => (transfer.open = true)}>{t('mvHave')}</button>
    </div>
  </section>
{/if}
