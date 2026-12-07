import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseChangelog } from '../shared/changelog.js';

test('release-please entries: version, date, sections, items without commit links', () => {
  const md = `# Changelog

## [1.1.0](https://github.com/x/y/compare/v1.0.0...v1.1.0) (2026-12-09)


### Features

* **week:** a new safe type ([abc1234](https://github.com/x/y/commit/abc1234))
* tap a line to reuse it ([#12](https://github.com/x/y/pull/12)) ([def5678](https://github.com/x/y/commit/def5678))

### Bug Fixes

* the [tape](https://numly.cc) feeds smoothly ([0123456](https://github.com/x/y/commit/0123456))

## [1.0.0](https://github.com/x/y/releases/tag/v1.0.0) (2026-12-07)

The first numbered release.

### Features

* daily safe
`;
  assert.deepEqual(parseChangelog(md), [
    { version: '1.1.0', date: '2026-12-09', intro: '', sections: [
      { title: 'Features', items: ['week: a new safe type', 'tap a line to reuse it'] },
      { title: 'Bug Fixes', items: ['the tape feeds smoothly'] },
    ] },
    { version: '1.0.0', date: '2026-12-07', intro: 'The first numbered release.', sections: [{ title: 'Features', items: ['daily safe'] }] },
  ]);
});

test('the shipped CHANGELOG.md parses into at least one release with items', () => {
  const releases = parseChangelog(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'));
  assert.ok(releases.length >= 1);
  assert.ok(releases.every(r => /^\d+\.\d+\.\d+$/.test(r.version) && r.sections.some(s => s.items.length)));
});
