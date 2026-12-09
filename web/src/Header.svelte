<script>
  import { LANGS, I18N } from './lib/i18n.js';
  import { ui, setLang, toggleMute, sfx } from './lib/app.svelte.js';
  import { friends } from './lib/friends.svelte.js';
  import { transfer } from './lib/transfer.svelte.js';
  import InstallDialog from './InstallDialog.svelte';
  import WeekPush from './week/WeekPush.svelte';
  import { onOldHost } from './lib/host.js';

  /** meta: subtitle under the logo; streak: current streak or null to hide it. */
  /** here: which game this page is ('day' | 'week' | 'practice'); archived: a past day, so "today" leads back. */
  /** weekDot: this week's safe is still unsolved; onFriends/onHelp/onStats are optional. */
  let { meta, streak = null, here, archived = false, weekDot = false, onFriends, onHelp, onStats } = $props();

  let settings;
  const closeSettings = e => { if (settings?.open && !settings.contains(e.target)) settings.open = false; };

  let installPrompt = $state(null);
  $effect(() => {
    const onPrompt = e => {
      e.preventDefault(); // show our own button instead of the browser's mini-infobar
      installPrompt = e;
    };
    const onInstalled = () => (installPrompt = null);
    addEventListener('beforeinstallprompt', onPrompt);
    addEventListener('appinstalled', onInstalled);
    return () => {
      removeEventListener('beforeinstallprompt', onPrompt);
      removeEventListener('appinstalled', onInstalled);
    };
  });

  // No prompt (Safari on iOS, Firefox): a touch device outside the installed app gets the steps instead.
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const manual = !installed && matchMedia('(pointer: coarse)').matches;
  let installHelp;

  async function install() {
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
  }

  const t = $derived(ui.t);
</script>

<svelte:document onclick={closeSettings} />

<p class="offline" role="status" hidden={ui.online}>{t('offlineBanner')}</p>
<header>
  <div class="lead">
    <h1>NUMLY</h1>
    <div class="badges">
    <!-- the old address must not get installed again: its banner points to numly.cc instead -->
    {#if onOldHost}{:else if installPrompt}
      <button class="plate hot" onclick={install}>{t('install')}</button>
    {:else if manual}
      <button class="plate hot" id="installHelp" onclick={() => installHelp.show()}>{t('install')}</button>
    {/if}
    {#if streak !== null}
      <span class="plate" class:hot={streak > 0} title={t('streakTitle')}>{t('streak', { n: streak })}</span>
    {/if}
    </div>
  </div>
  <div class="sub">
    <p class="meta">{meta}</p>
    <div class="tools">
    {#if onFriends}
    <!-- the leaderboard: friends and everyone; the badge counts friend requests waiting there -->
    <button class="icon" id="friendsBtn" aria-label={t('boardTitle')} title={t('boardTitle')} onclick={onFriends}>
      <svg viewBox="0 0 24 24"><path d="M3 20v-6h6v6M9 20V8h6v12M15 20v-9h6v9M2 20h20M12 2.5l.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2L9.1 4.6l2-.3z" /></svg>
      {#if friends.incoming.length}<span class="badge" id="friendsBadge">{friends.incoming.length}</span>{/if}
    </button>
    {/if}
    {#if onStats}
    <button class="icon" id="statsBtn" aria-label={t('stats')} title={t('stats')} onclick={onStats}>
      <svg viewBox="0 0 24 24"><path d="M5 20V11M12 20V4M19 20v-6" /></svg>
    </button>
    {/if}
    {#if onHelp}
    <button class="icon" id="helpBtn" aria-label={t('help')} title={t('help')} onclick={onHelp}>
      <svg viewBox="0 0 24 24"><path d="M9.2 9a3 3 0 1 1 4.3 2.7c-.9.4-1.5 1.2-1.5 2.2v.6M12 18h.01" /></svg>
    </button>
    {/if}
    <!-- Set once and forgotten, so sound and language share one button instead of a place in the row each. -->
    <details class="settings" bind:this={settings}>
      <summary class="icon" id="settingsBtn" aria-label="{t('sound')} · {t('language')}" title="{t('sound')} · {t('language')}">
        <svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" /></svg>
      </summary>
      <div class="panel">
        <button class="toggle" id="muteBtn" aria-pressed={!ui.muted} onclick={() => { toggleMute(); sfx.toggle(); }}><span class="sw"></span><span>{t('sound')}</span></button>
        <label>
          <span>{t('language')}</span>
          <select class="lang" id="lang" value={ui.lang} onchange={e => setLang(e.currentTarget.value)}>
            {#each LANGS as l (l)}<option value={l}>{l.toUpperCase()} · {I18N[l].langName}</option>{/each}
          </select>
        </label>
        <!-- reminders sit with the other set-once switches; each hides itself where push is unavailable -->
        <WeekPush kind="daily" />
        <WeekPush kind="weekly" />
        <!-- moving the game to another device belongs with the player's own setup, not the numbers -->
        <button type="button" class="linkbtn transferlink" onclick={() => (transfer.open = true)}>{t('trOpen')}</button>
      </div>
    </details>
    </div>
  </div>
  <nav class="seg games">
    <!-- the lit plate is its own element so the page transition can slide it to the next tab -->
    <span class="plate" style:--i={['day', 'week', 'practice'].indexOf(here)}></span>
    <a id="tabDay" href="/" class:on={here === 'day'} aria-current={here === 'day' && !archived ? 'page' : undefined}>{t('tabDay')}</a>
    <a id="tabWeek" href="/week" class:on={here === 'week'} aria-current={here === 'week' ? 'page' : undefined}>
      {t('tabWeek')}{#if weekDot && here !== 'week'}<span class="dot"></span>{/if}
    </a>
    <a id="tabPractice" href="/practice" class:on={here === 'practice'} aria-current={here === 'practice' ? 'page' : undefined}>{t('prMeta')}</a>
  </nav>
</header>

<InstallDialog bind:this={installHelp} />
