// Offline shell: app files (fonts included, they are self-hosted) are fetched network-first, so a
// deploy shows up immediately, and cached as the offline fallback. The API is never cached: the code
// lives on the server, so guesses and the live board need the network.

const CACHE = 'numly-v5'; // v5: fonts moved from Google to our own files
// Filled in by the build (vite.config.js) with the hashed app files.
const SHELL = self.__SHELL;
// The page keeps the player's language here, so a payload-free push can still speak it.
const PREFS = 'numly-prefs';
const PUSH_TEXT = {
  week: {
    cs: ['Nový týdenní trezor', 'Je pondělí a čeká tě nový trezor.'],
    en: ['A new weekly safe', 'It is Monday and a new safe is waiting.'],
    sk: ['Nový týždenný trezor', 'Je pondelok a čaká ťa nový trezor.'],
    de: ['Ein neuer Wochentresor', 'Es ist Montag und ein neuer Tresor wartet.'],
    pl: ['Nowy sejf tygodnia', 'Jest poniedziałek i czeka nowy sejf.'],
    es: ['Nueva caja semanal', 'Es lunes y te espera una nueva caja.'],
    fr: ['Nouveau coffre de la semaine', 'C’est lundi, un nouveau coffre t’attend.'],
    it: ['Nuova cassaforte settimanale', 'È lunedì e ti aspetta una nuova cassaforte.'],
    pt: ['Novo cofre semanal', 'É segunda e um novo cofre espera por você.'],
  },
  day: {
    cs: ['Dnešní trezor čeká', 'Ještě není otevřený. O půlnoci ti skončí série.'],
    en: ['Today’s safe is waiting', 'You have not opened it yet. Your streak ends at midnight.'],
    sk: ['Dnešný trezor čaká', 'Ešte nie je otvorený. O polnoci ti skončí séria.'],
    de: ['Der heutige Tresor wartet', 'Du hast ihn noch nicht geöffnet. Um Mitternacht endet deine Serie.'],
    pl: ['Dzisiejszy sejf czeka', 'Jeszcze go nie otwarto. O północy seria się skończy.'],
    es: ['La caja de hoy te espera', 'Aún no la has abierto. Tu racha termina a medianoche.'],
    fr: ['Le coffre du jour t’attend', 'Tu ne l’as pas encore ouvert. Ta série s’arrête à minuit.'],
    it: ['La cassaforte di oggi ti aspetta', 'Non l’hai ancora aperta. La tua serie finisce a mezzanotte.'],
    pt: ['O cofre de hoje espera por você', 'Você ainda não o abriu. Sua sequência termina à meia-noite.'],
  },
};
const PUSH_PAGE = { week: '/week', day: '/' };

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== PREFS).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;
  if (request.method !== 'GET') return;
  if (sameOrigin && url.pathname.startsWith('/api/')) return;
  if (!sameOrigin) return;

  event.respondWith(networkFirst(request, url));
});

async function networkFirst(request, url) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(url.pathname, response.clone());
    return response;
  } catch (err) {
    // Offline. Invite links (/?g=…, /?f=…) must open too, so the lookup ignores the query string.
    const cached = await cache.match(url.pathname, { ignoreSearch: true });
    if (cached) return cached;
    // Client-side routes (/week) are the same app shell.
    if (request.mode === 'navigate') {
      const shell = await cache.match('/');
      if (shell) return shell;
    }
    throw err;
  }
}

/** Which reminder just arrived: the server knows what it sent to this subscription. */
async function pushKind() {
  try {
    const sub = await self.registration.pushManager.getSubscription();
    if (!sub) return 'week';
    const res = await fetch('/api/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'kind', endpoint: sub.endpoint }) });
    if (res.ok) return (await res.json()).kind === 'day' ? 'day' : 'week';
  } catch (err) {
    console.error('Asking which reminder arrived failed:', err);
  }
  // No answer: the weekly one goes out on Monday morning, the daily one in the evening.
  const now = new Date();
  return now.getDay() === 1 && now.getHours() < 12 ? 'week' : 'day';
}

self.addEventListener('push', event => {
  event.waitUntil(
    (async () => {
      const [kind, lang] = await Promise.all([pushKind(), caches.open(PREFS).then(c => c.match('/lang')).then(r => r?.text())]);
      const [title, body] = PUSH_TEXT[kind][lang] ?? PUSH_TEXT[kind].en;
      await self.registration.showNotification(title, { body, icon: '/icons/icon-192.png', tag: `numly-${kind}`, data: PUSH_PAGE[kind] });
    })(),
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data ?? '/week'));
});
