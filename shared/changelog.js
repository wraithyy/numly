// Reads CHANGELOG.md as release-please writes it, for the changelog page in the app.

/** Markdown links and commit references become plain text: players read what changed, not the hashes. */
const plain = s =>
  s
    .replace(/\s*\(\[[0-9a-f]{6,40}\]\([^)]*\)\)/g, '') // ([abc1234](…commit/abc1234))
    .replace(/\s*\(\[#\d+\]\([^)]*\)\)/g, '') // ([#12](…pull/12))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim();

/** [{ version, date, intro, sections: [{ title, items }] }], newest first, as in the file. */
export function parseChangelog(md) {
  const releases = [];
  let release = null;
  let section = null;
  for (const line of md.split('\n')) {
    const head = /^##\s+\[?([\d.]+)\]?(?:\([^)]*\))?\s*\((\d{4}-\d{2}-\d{2})\)/.exec(line);
    if (head) {
      release = { version: head[1], date: head[2], intro: '', sections: [] };
      releases.push(release);
      section = null;
    } else if (!release) {
      continue;
    } else if (/^###\s+/.test(line)) {
      section = { title: line.replace(/^###\s+/, '').trim(), items: [] };
      release.sections.push(section);
    } else if (/^\s*[*-]\s+/.test(line) && section) {
      section.items.push(plain(line.replace(/^\s*[*-]\s+/, '')));
    } else if (line.trim() && !section) {
      release.intro = [release.intro, plain(line)].filter(Boolean).join(' ');
    }
  }
  return releases;
}
