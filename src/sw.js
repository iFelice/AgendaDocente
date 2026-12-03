import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

// Workbox injects the production shell here. User data remains in IndexedDB,
// outside every precache and cleanup operation.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), {
  denylist: [/^\/api(?:\/|$)/],
}));

self.skipWaiting();
clientsClaim();

function safeBadgeCount(value) {
  return Number.isInteger(value) && value >= 0 && value <= 99_999 ? value : null;
}

async function updateIconBadge(count, enabled) {
  const badgeHosts = [self.navigator, self.registration];
  try {
    if (!enabled || count === 0) {
      for (const host of badgeHosts) await host?.clearAppBadge?.();
    } else if (count !== null) {
      for (const host of badgeHosts) await host?.setAppBadge?.(count);
    }
  } catch {
    // Badging is optional and must never prevent delivery of the visible push.
  }
}

self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }

  // Never trust a payload for personal copy. Even if a future sender accidentally
  // includes event fields, the lock-screen text remains deliberately generic.
  const isTest = payload.kind === 'test';
  const isDeadline = payload.kind === 'deadline';
  const title = 'Agenda Docente';
  const body = isTest
    ? 'Notifica di prova.'
    : isDeadline
      ? 'Hai una scadenza da verificare.'
      : 'Hai un impegno in agenda da verificare.';
  const badgeCount = safeBadgeCount(payload.badgeCount);
  const badgeEnabled = payload.badgeEnabled === true;
  const tag = typeof payload.tag === 'string' && /^[a-f0-9]{32}$/.test(payload.tag)
    ? payload.tag
    : isTest ? 'agenda-docente-test' : 'agenda-docente-reminder';

  event.waitUntil((async () => {
    await self.registration.showNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/favicon.ico',
      tag,
      renotify: false,
      data: { url: '/' },
    });
    await updateIconBadge(badgeCount, badgeEnabled);
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      if ('navigate' in client) await client.navigate('/');
      await client.focus();
      return;
    }
    await self.clients.openWindow('/');
  })());
});
