// Reminders: Monday's for the weekly game and an evening one for the daily streak. One push subscription
// carries both; which of them are on is kept here and sent along with it. Needs the service worker
// (production builds only) and, on iOS, the installed app. The language lives in a cache the service worker can read.
import { player, ui } from './app.svelte.js';
import { load, store } from './storage.js';

const PREFS_KEY = 'numly-push';
export const push = $state({ ready: false, weekly: false, daily: false, denied: false, busy: false });

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const registration = () => navigator.serviceWorker.getRegistration();
const api = body => fetch('/api/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
/** The subscription with everything the server needs to time a reminder: whose streak, which timezone, which kinds. */
const subscribe = (endpoint, { weekly, daily }) =>
  api({ action: 'subscribe', endpoint, player, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, weekly, daily });

async function saveLang(lang) {
  if (!('caches' in window)) return;
  try {
    await (await caches.open('numly-prefs')).put('/lang', new Response(lang));
  } catch (err) {
    console.error('Saving the language for reminders failed:', err);
  }
}

let serverKey = null;
let started = false;

export async function initPush() {
  if (started || !supported() || !(await registration())) return;
  started = true;
  try {
    const res = await fetch('/api/push');
    if (!res.ok) return; // reminders not configured on this server
    serverKey = (await res.json()).key;
  } catch {
    started = false;
    return; // offline: no toggle until the next visit
  }
  const sub = await (await registration()).pushManager.getSubscription();
  // A subscription from before the daily reminder existed is a weekly one.
  const prefs = sub ? load(PREFS_KEY, { weekly: true, daily: false }) : { weekly: false, daily: false };
  Object.assign(push, { ready: true, ...prefs, denied: Notification.permission === 'denied' });
  // Keeps the timezone current after a trip, and tells the server who an older subscription belongs to.
  if (sub) subscribe(sub.endpoint, prefs).catch(err => console.error('Refreshing the reminder failed:', err));
}

// While reminders are on, the service worker follows every language switch.
$effect.root(() => {
  $effect(() => {
    if (push.weekly || push.daily) saveLang(ui.lang);
  });
});

/** Switches one reminder ('weekly' | 'daily'); the subscription goes away with the last of them. */
export async function togglePush(kind) {
  if (push.busy) return;
  push.busy = true;
  const next = { weekly: push.weekly, daily: push.daily, [kind]: !push[kind] };
  try {
    const reg = await registration();
    const current = await reg.pushManager.getSubscription();
    if (!next.weekly && !next.daily) {
      if (current) {
        await api({ action: 'unsubscribe', endpoint: current.endpoint });
        await current.unsubscribe();
      }
    } else {
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permission !== 'granted') {
        push.denied = Notification.permission === 'denied';
        return;
      }
      const applicationServerKey = Uint8Array.from(atob(serverKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      const sub = current ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }));
      const res = await subscribe(sub.endpoint, next);
      if (!res.ok) {
        if (!current) await sub.unsubscribe();
        throw new Error(`subscribe failed: HTTP ${res.status}`);
      }
    }
    Object.assign(push, next);
    store(PREFS_KEY, next);
  } catch (err) {
    console.error('Reminder toggle failed:', err);
  } finally {
    push.busy = false;
  }
}
