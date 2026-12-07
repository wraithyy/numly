// Stats shared by every device that plays as this player. The server keeps one copy of each part
// (daily and weekly); a device takes a part when the server's is further along (shared/sync.js) and
// sends its own when it is the one ahead, e.g. after a win.
import { ahead } from '../../../shared/sync.js';
import { player } from './app.svelte.js';
import { load, store } from './storage.js';

const PARTS = { day: 'numly-stats', week: 'numly-week-stats' };
const listeners = {}; // part -> fn(stats): a page showing those stats takes the newer copy

const api = body =>
  fetch('/api/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ player, ...body }) });

let remote = null;
const fetchRemote = () =>
  (remote ??= api({ action: 'get' })
    .then(res => (res.ok ? res.json() : null))
    .catch(() => null));

/** `fn` receives a part's stats whenever another device's copy replaces this one's. */
export function onRemoteStats(part, fn) {
  listeners[part] = fn;
}

/**
 * Takes what the server has that is newer, then sends back whatever this device has that is newer.
 * `fresh` asks the server again, for when the game returns to the screen and another device may have played.
 */
export async function syncProfile(fresh = false) {
  if (!navigator.onLine) return;
  if (fresh) remote = null;
  const server = (await fetchRemote()) ?? {};
  const merged = {};
  let pushBack = false;
  for (const [part, key] of Object.entries(PARTS)) {
    const local = load(key, null);
    if (ahead(server[part], local)) {
      store(key, server[part]);
      listeners[part]?.(server[part]);
      merged[part] = server[part];
    } else {
      merged[part] = local;
      pushBack ||= ahead(local, server[part]);
    }
  }
  if (pushBack) {
    remote = Promise.resolve(merged);
    api({ action: 'put', data: merged }).catch(err => console.error('Saving stats to the server failed:', err));
  }
}
