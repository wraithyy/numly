<script>
  import { openDialog } from './lib/dom.js';
  import { ui } from './lib/app.svelte.js';
  import { clockText, solveTime } from '../../shared/week.js';
  import { goalHue, goalOf, localDay } from '../../shared/logic.js';
  const goal = goalOf(localDay());
  const hue = goalHue(goal);
  import { friends, setName, accept, reject, cancel, unfriend, friendLink, requestFrom, refresh } from './lib/friends.svelte.js';

  /** game: the page's own game ('day' | 'week'), which the dialog opens on. */
  let { game = 'day' } = $props();
  let dialog;
  let nameInput = $state();
  let editing = $state(false);
  let draft = $state(friends.name);
  let linkLabel = $state(null);
  let pasted = $state('');
  function addPasted(e) {
    e.preventDefault();
    if (requestFrom(pasted)) pasted = '';
  }

  export function show() {
    tab = game;
    // Without a nickname there are no friends yet (the invite link carries it): everyone first.
    scope = friends.name ? 'friends' : 'all';
    friends.notice = null;
    openDialog(dialog);
    refresh();
    loadTop();
  }

  // Which game (today or this week) and whose results: the player's friends or everyone.
  let tab = $state('day');
  let scope = $state('friends');
  let top = $state(null);
  const TOP_N = 10;
  async function loadTop() {
    if (!friends.myPub) return;
    try {
      const res = await fetch('/api/top', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pub: friends.myPub, day: localDay() }) });
      top = res.ok ? await res.json() : null;
    } catch (err) {
      console.error('Leaderboard request failed:', err);
      top = null;
    }
  }
  const week = $derived(tab === 'week' && friends.week);
  const rows = $derived(week ? friends.week.rows : friends.rows);
  const board = $derived(tab === 'week' ? top?.week : top?.day);

  // A friend link arrived: open right away so the player sees what happens with it.
  $effect(() => {
    if (friends.open && dialog && !dialog.open) {
      // A friend link lands on the friends; the stats ask for everyone on one game.
      const fromStats = typeof friends.open === 'string';
      tab = fromStats ? friends.open : game;
      scope = fromStats ? 'all' : 'friends';
      friends.open = false;
      openDialog(dialog);
      loadTop();
    }
  });

  const t = $derived(ui.t);
  const ready = $derived(Boolean(friends.name) && !editing);
  const note = $derived(friends.notice ? t(friends.notice.key, friends.notice.vars) : t(ready ? 'friendsIntro' : 'nameIntro'));
  const liveLabel = $derived(t({ on: 'live', connecting: 'connecting', off: 'offlineTag' }[friends.status]));

  function saveName(e) {
    e.preventDefault();
    if (!setName(draft)) return nameInput.focus();
    editing = false;
  }

  function rename() {
    editing = true;
    friends.notice = null;
    draft = friends.name;
    queueMicrotask(() => nameInput?.focus());
  }

  async function shareLink() {
    const url = friendLink();
    const text = t('friendLinkText');
    try {
      if (navigator.share) await navigator.share({ title: 'Numly', text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        linkLabel = t('inviteCopied');
      }
    } catch (err) {
      if (err.name !== 'AbortError') console.error('Share failed:', err);
    }
  }

  const timeText = ms => (ms == null ? '' : ` · ${clockText(ms, t('weekDays'))}`);
  const what = p => (p.solved ? t('solved', { n: p.tries }) + (week && week.mods.includes('timer') ? timeText(solveTime(p)) : '')
    : !p.tries ? t('idle')
    : week ? `${t('playing', { n: p.tries })} · ${t('weekProgress', { n: p.progress })}`
    : t('playing', { n: p.tries }));
</script>

<!-- Today's jewel (shared/logic.js GOALS), judged by the server; same gem and colour as on the safe. -->
{#snippet jewel()}<i class="gem" style:--gem-hue={hue} title={t('goalDay', { g: t(`goal_${goal}`) })} aria-label={t('goalDay', { g: t(`goal_${goal}`) })}></i>{/snippet}

<dialog id="friends" class="friendsdlg" bind:this={dialog}>
  <div class="teambar">
    <h2>{t('boardTitle')}</h2>
    {#if friends.name && scope === 'friends'}<span class="live {friends.status}" id="live">{liveLabel}</span>{/if}
  </div>

  <div class="boardtabs">
    {#if friends.week || top?.week}
      <div class="seg" role="group">
        <button type="button" aria-pressed={tab === 'day'} onclick={() => (tab = 'day')}>{t('tabDay')}</button>
        <button type="button" aria-pressed={tab === 'week'} onclick={() => (tab = 'week')}>{t('tabWeek')}</button>
      </div>
    {/if}
    <div class="seg" role="group" id="scope">
      <button type="button" aria-pressed={scope === 'friends'} onclick={() => (scope = 'friends')}>
        {t('scopeFriends')}{#if friends.incoming.length}<span class="dot"></span>{/if}
      </button>
      <button type="button" aria-pressed={scope === 'all'} onclick={() => (scope = 'all')}>{t('topTitle')}</button>
    </div>
  </div>

  {#if scope === 'all'}
    {#if board}
      <ol class="ranks" class:jewels={tab !== 'week'} id="topRanks">
        {#each board.top as r, i (i)}
          <li class="rank solved" class:me={r.me}>
            <span class="pos">{i + 1}</span>
            <span class="who">{r.name || t('anon')}{#if r.me}<small>{t('you')}</small>{/if}</span>
            <span class="what">{t('solved', { n: r.tries })}{timeText(r.time)}</span>
            <span class="marks">{#if r.pad}<span class="tag">{t('padMark')}</span>{/if}{#if tab !== 'week' && r.jewel}{@render jewel()}{/if}</span>
          </li>
        {/each}
        {#if !board.top.length}<li class="empty">{t('topEmpty')}</li>{/if}
      </ol>
      {#if board.pos > TOP_N}<p class="note topme">{t('topYou', { p: board.pos, n: board.total })}</p>
      {:else if !board.pos && board.total}<p class="note topme">{t('topNotYet', { n: board.total })}</p>{/if}
    {:else if !ui.online}
      <p class="note">{t('offlineBanner')}</p>
    {/if}
    {#if !friends.name}
      <!-- without a nickname the player's own line reads "anonymous": the friends side is where it is set -->
      <p class="note">{t('anonHint')} <button type="button" class="linkbtn" onclick={() => (scope = 'friends')}>{t('namePh')}</button></p>
    {/if}
  {:else}
    <p class="note" class:ok={friends.notice?.ok} id="friendsNote">{note}</p>
    {#if !ready}
      <form class="nameform" id="nameForm" onsubmit={saveName}>
        <input id="nameInput" bind:this={nameInput} bind:value={draft} maxlength="20" autocomplete="nickname" enterkeyhint="done" placeholder={t('namePh')} aria-label={t('namePh')} />
        <button class="btn gold" id="nameBtn">{t(editing ? 'saveName' : 'proceed')}</button>
      </form>
    {:else}
      <div id="friendsBody">
        {#if friends.incoming.length}
          <h3 class="subtitle">{t('requestsTitle')}</h3>
          <ul class="reqs" id="incoming">
            {#each friends.incoming as p (p.pub)}
              <li class="req in">
                <span class="who">{p.name || '?'}</span>
                <button type="button" class="btn sm gold" onclick={() => accept(p.pub)}>{t('accept')}</button>
                <button type="button" class="btn sm" onclick={() => reject(p.pub)}>{t('reject')}</button>
              </li>
            {/each}
          </ul>
        {/if}

        {#key friends.rev}
        <ol class="ranks" class:jewels={!week} id="friendRanks">
          {#each rows as p, i (p.pub)}
            {@const isMe = p.pub === friends.myPub}
            <li class="rank has-x" class:solved={p.solved} class:me={isMe} class:flash={friends.changed.has(p.pub)}>
              <span class="pos">{p.solved ? i + 1 : '–'}</span>
              <span class="who">{p.name || '?'}{#if isMe}<small>{t('you')}</small>{/if}</span>
              <span class="what">{what(p)}</span>
              <span class="marks">{#if p.pad}<span class="tag">{t('padMark')}</span>{/if}{#if !week && p.jewel}{@render jewel()}{/if}</span>
              {#if isMe}<span></span>{:else}
                <button type="button" class="x" aria-label={t('remove', { name: p.name })} onclick={() => unfriend(p.pub)}>×</button>
              {/if}
            </li>
          {/each}
          {#if rows.length < 2}<li class="empty">{t('noFriends')}</li>{/if}
        </ol>
        {/key}

        {#if friends.outgoing.length}
          <h3 class="subtitle">{t('pendingTitle')}</h3>
          <ul class="reqs" id="outgoing">
            {#each friends.outgoing as p (p.pub)}
              <li class="req">
                <span class="who">{p.name || '?'}</span>
                <button type="button" class="btn sm" onclick={() => cancel(p.pub)}>{t('cancel')}</button>
              </li>
            {/each}
          </ul>
        {/if}

        <div class="teamactions">
          <button class="btn gold" id="friendLinkBtn" onclick={shareLink}>{linkLabel ?? t('myLink')}</button>
          <button class="linkbtn" id="renameBtn" onclick={rename}>{t('rename')}</button>
        </div>
        <form class="nameform addform" onsubmit={addPasted}>
          <input id="pasteInput" bind:value={pasted} autocomplete="off" enterkeyhint="send" placeholder={t('pastePh')} aria-label={t('pastePh')} />
          <button class="btn" disabled={!pasted.trim()}>{t('pasteAdd')}</button>
        </form>
        <p class="note pastehint">{t('pasteHint')}</p>
      </div>
    {/if}
  {/if}
  <form method="dialog"><button class="btn wide">{t('close')}</button></form>
</dialog>
