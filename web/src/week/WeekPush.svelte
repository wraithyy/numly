<script>
  import { onMount } from 'svelte';
  import { ui } from '../lib/app.svelte.js';
  import { push, initPush, togglePush } from '../lib/push.svelte.js';

  /** kind: 'weekly' (Monday, the new weekly safe) or 'daily' (evening, a streak about to end). */
  let { kind = 'weekly' } = $props();
  const t = $derived(ui.t);
  onMount(initPush);
</script>

<!-- blocked notifications: one note for both switches, under the first -->
{#if push.ready && !(push.denied && kind === 'weekly' && !push.weekly)}
  <section class="weekpush">
    {#if push.denied && !push[kind]}
      <p class="note">{t('pushDenied')}</p>
    {:else}
      <button class="toggle" aria-pressed={push[kind]} disabled={push.busy} onclick={() => togglePush(kind)}><span class="sw"></span><span>{t(kind === 'daily' ? 'pushDaily' : 'pushToggle')}</span></button>
    {/if}
  </section>
{/if}
