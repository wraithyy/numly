<script>
  import Daily from './daily/Daily.svelte';
  import WeekPage from './week/WeekPage.svelte';
  import TransferDialog from './TransferDialog.svelte';
  import Privacy from './Privacy.svelte';
  import Changelog from './Changelog.svelte';
  import Practice from './Practice.svelte';
  import MoveBanner from './MoveBanner.svelte';
  import { ui } from './lib/app.svelte.js';

  $effect(() => {
    document.documentElement.lang = ui.lang;
  });
  // Hiding the code covers the safe's own cells too, like a password field: the 5x5 grid keeps a whole try in them.
  $effect(() => {
    document.documentElement.classList.toggle('hide-code', ui.hideCode);
  });
</script>

<MoveBanner />
<!-- Plain pages, plain links between them; the Worker serves index.html for /week. -->
{#if location.pathname === '/week'}
  <WeekPage />
{:else if location.pathname === '/practice'}
  <Practice />
{:else if location.pathname === '/privacy'}
  <Privacy />
{:else if location.pathname === '/changelog'}
  <Changelog />
{:else}
  <Daily />
{/if}
<TransferDialog />

<footer class="credits">
  <a href="https://buymeacoffee.com/wraithyy" target="_blank" rel="noopener noreferrer">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3c0 1.5 1.5 1.5 1.5 3M12 3c0 1.5 1.5 1.5 1.5 3" /></svg>
    <span>{ui.t('coffee')}</span>
  </a>
  <a class="madeby" href="https://github.com/wraithyy" target="_blank" rel="noopener noreferrer">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" /></svg>
    <span>{ui.t('madeBy')} wraithyy</span>
  </a>
  <span class="footlinks"><a class="privacylink" href="/changelog">{ui.t('changelog')} · v{__VERSION__}</a><a class="privacylink" href="/privacy">{ui.t('privacy')}</a></span>
</footer>
