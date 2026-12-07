<script>
  // What changed in each release, read from CHANGELOG.md, which release-please writes from the commits.
  import changelog from '../../CHANGELOG.md?raw';
  import { parseChangelog } from '../../shared/changelog.js';
  import { ui } from './lib/app.svelte.js';

  const releases = parseChangelog(changelog);
  const t = $derived(ui.t);
  const TITLES = { Features: 'clFeatures', 'Bug Fixes': 'clFixes', Performance: 'clPerf' };
  const date = d => new Date(`${d}T12:00:00Z`).toLocaleDateString(ui.lang, { day: 'numeric', month: 'long', year: 'numeric' });
</script>

<main class="privacy changelog">
  <a class="back" href="/">← Numly</a>
  <h1>{t('changelog')}</h1>
  {#if t('clEnglish')}<p class="note">{t('clEnglish')}</p>{/if}
  {#each releases as r (r.version)}
    <section>
      <h2>{r.version} <span class="date">{date(r.date)}</span></h2>
      {#if r.intro}<p>{r.intro}</p>{/if}
      {#each r.sections as s (s.title)}
        <h3>{TITLES[s.title] ? t(TITLES[s.title]) : s.title}</h3>
        <ul>{#each s.items as item, i (i)}<li>{item}</li>{/each}</ul>
      {/each}
    </section>
  {/each}
</main>
