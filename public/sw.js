const CACHE_NAME = 'pillmate-v2';

const NAVIGATION_TIMEOUT_MS = 6000;
const STALE_DOSE_MS = 12 * 60 * 60 * 1000;

async function cacheShell() {
  const cache = await caches.open(CACHE_NAME);
  const response = await fetch('/', { cache: 'no-store' });
  if (!response.ok) return;
  const html = await response.clone().text();
  await cache.put('/', response);
  await cache.addAll([...new Set(html.match(/\/_expo\/[^"' ]+\.(?:js|css)/g) || [])]);
}

async function navigateNetworkFirst(event) {
  const network = fetch(event.request);
  event.waitUntil(network.then(async (response) => {
    if (!response.ok || !(response.headers.get('content-type') || '').includes('text/html')) return;
    const copy = response.clone();
    await (await caches.open(CACHE_NAME)).put('/', copy);
  }).catch(() => {}));
  const cached = await caches.match('/');
  if (!cached) return network;
  const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), NAVIGATION_TIMEOUT_MS));
  return Promise.race([network.catch(() => cached), timeout]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(cacheShell().catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigateNetworkFirst(event));
    return;
  }

  // Build output under these paths has a content hash in its name, so it never goes stale.
  if (url.pathname.startsWith('/_expo/') || url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)));
        }
        return response;
      }))
    );
  }
});

self.addEventListener('push', (event) => {
  const data = event.data.json();
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    tag: data.tag,
    renotify: true,
    requireInteraction: true,
    vibrate: [300, 150, 300, 150, 300],
    icon: '/assets/images/icon.png',
    data: { url: data.url, dose: data.dose },
    actions: data.dose ? [{ action: 'taken', title: '먹었어요' }] : [],
  }));
});

async function recordDose(dose) {
  for (const medicationId of dose.medicationIds) {
    const response = await fetch('/api/dose-logs', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ medicationId, scheduledTime: dose.scheduledTime, date: dose.date }),
    });
    if (!response.ok) throw new Error(`dose log failed: ${response.status}`);
  }
}

async function openApp(path) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (windows.length) {
    try {
      await windows[0].focus();
      return await windows[0].navigate(path);
    } catch {
      // A window this worker does not control cannot be navigated.
    }
  }
  return self.clients.openWindow(path);
}

self.addEventListener('notificationclick', (event) => {
  const { url, dose } = event.notification.data;
  event.notification.close();
  // An alert left in the tray since yesterday must not be recorded by one tap.
  const isStale = dose && Date.now() - new Date(`${dose.date}T${dose.scheduledTime}:00`) > STALE_DOSE_MS;
  if (event.action !== 'taken' || isStale) {
    event.waitUntil(openApp(url));
    return;
  }
  event.waitUntil(
    recordDose(dose).then(
      () => self.registration.showNotification('기록했어요 ✅', {
        body: `${dose.scheduledTime} 약을 드신 것으로 기록했어요.`,
        tag: event.notification.tag,
        silent: true,
        icon: '/assets/images/icon.png',
        data: { url: '/' },
      }),
      () => self.registration.showNotification('기록하지 못했어요', {
        body: '눌러서 앱을 열고 다시 기록해 주세요.',
        tag: event.notification.tag,
        requireInteraction: true,
        icon: '/assets/images/icon.png',
        data: { url: '/' },
      })
    )
  );
});
