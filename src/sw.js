/* PitStop Sports Service Worker — Offline Shell Precaching + Network-First APIs + Preservação de rally-offline-tiles-v1 */
const APP_SHELL_CACHE = 'pitstop-app-shell-v2';
const STATIC_ASSET_CACHE = 'pitstop-static-v2';
const FONT_CACHE = 'pitstop-fonts-v1';
const OFFLINE_TILES_CACHE = 'rally-offline-tiles-v1';

const ESSENTIAL_RELATIVE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './favicon.svg',
  './pitstop-hero-3333.webp',
  './sql-wasm.wasm',
];

function getScopeBase() {
  return self.registration?.scope || `${self.location.origin}/`;
}

function toScopedUrl(relOrAbs) {
  try {
    return new URL(relOrAbs, getScopeBase()).toString();
  } catch {
    return null;
  }
}

function extractEntryAssetsFromHtml(html) {
  const discovered = new Set();
  if (!html || typeof html !== 'string') return [];

  const attrRegex = /\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  let match;
  while ((match = attrRegex.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) continue;
    const lower = raw.toLowerCase();
    if (
      lower.includes('/assets/') ||
      lower.endsWith('.js') ||
      lower.endsWith('.mjs') ||
      lower.endsWith('.css') ||
      lower.endsWith('.png') ||
      lower.endsWith('.webp') ||
      lower.endsWith('.svg') ||
      lower.endsWith('.webmanifest') ||
      lower.startsWith('https://fonts.googleapis.com/')
    ) {
      const resolved = toScopedUrl(raw);
      if (resolved) discovered.add(resolved);
    }
  }
  return Array.from(discovered);
}

async function precacheEssentialAppAssets() {
  const appShellCache = await caches.open(APP_SHELL_CACHE);
  const staticCache = await caches.open(STATIC_ASSET_CACHE);
  const fontCache = await caches.open(FONT_CACHE);

  const indexUrl = toScopedUrl('./index.html');
  const rootUrl = toScopedUrl('./');
  let htmlText = '';

  if (indexUrl) {
    try {
      const res = await fetch(indexUrl, { cache: 'no-store' });
      if (res && res.ok) {
        htmlText = await res.clone().text();
        await appShellCache.put(indexUrl, res.clone());
        if (rootUrl) {
          await appShellCache.put(rootUrl, res.clone());
        }
      }
    } catch {
      // Offline install fallback ignored
    }
  }

  const extraUrls = extractEntryAssetsFromHtml(htmlText);
  const baseUrls = ESSENTIAL_RELATIVE_ASSETS.map(toScopedUrl).filter(Boolean);
  const allUrls = Array.from(new Set([...baseUrls, ...extraUrls]));

  await Promise.allSettled(
    allUrls.map(async (targetUrl) => {
      if (!targetUrl || targetUrl === indexUrl || targetUrl === rootUrl) return;
      try {
        const parsed = new URL(targetUrl);
        if (parsed.hostname === 'fonts.googleapis.com' || parsed.hostname === 'fonts.gstatic.com') {
          const res = await fetch(targetUrl);
          if (res && res.ok) await fontCache.put(targetUrl, res);
          return;
        }
        if (parsed.origin !== self.location.origin) return;
        const res = await fetch(targetUrl, { cache: 'no-cache' });
        if (!res || !res.ok) return;
        const lowerPath = parsed.pathname.toLowerCase();
        if (
          lowerPath.endsWith('.js') ||
          lowerPath.endsWith('.mjs') ||
          lowerPath.endsWith('.css') ||
          lowerPath.endsWith('.html') ||
          lowerPath.endsWith('.webmanifest')
        ) {
          await appShellCache.put(targetUrl, res);
        } else {
          await staticCache.put(targetUrl, res);
        }
      } catch {
        // Skip individual asset failure cleanly
      }
    })
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      await precacheEssentialAppAssets();
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(
            (key) =>
              key !== OFFLINE_TILES_CACHE &&
              key !== APP_SHELL_CACHE &&
              key !== STATIC_ASSET_CACHE &&
              key !== FONT_CACHE
          )
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  const msgType = event?.data?.type;
  if (msgType === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (msgType === 'CLEAR_PWA_CACHE') {
    event.waitUntil(
      (async () => {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => k !== OFFLINE_TILES_CACHE)
            .map((k) => caches.delete(k))
        );
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: true });
        }
      })()
    );
  }
});

function isDynamicNetworkOnlyRequest(url) {
  const path = url.pathname.toLowerCase();
  const host = url.hostname.toLowerCase();
  if (
    path.startsWith('/api/') ||
    path.endsWith('/version.json') ||
    path.endsWith('version.json') ||
    path.endsWith('.apk')
  ) {
    return true;
  }
  if (
    host.endsWith('.supabase.co') ||
    host === 'api.github.com' ||
    host === 'github.com' ||
    host.includes('githubusercontent.com') ||
    host.includes('open-meteo.com') ||
    host.includes('project-osrm.org')
  ) {
    return true;
  }
  return false;
}

function isGoogleFontRequest(url) {
  const host = url.hostname.toLowerCase();
  return host === 'fonts.googleapis.com' || host === 'fonts.gstatic.com';
}

function isHashedBuildAsset(url) {
  const path = url.pathname.toLowerCase();
  return (
    path.includes('/assets/') &&
    (path.endsWith('.js') || path.endsWith('.mjs') || path.endsWith('.css'))
  );
}

function isAppShellRequest(request, url) {
  if (request.mode === 'navigate') return true;
  const path = url.pathname.toLowerCase();
  return (
    path === '/' ||
    path.endsWith('/index.html') ||
    path.endsWith('.html') ||
    path.endsWith('.js') ||
    path.endsWith('.mjs') ||
    path.endsWith('.css') ||
    path.endsWith('/manifest.webmanifest')
  );
}

function isStaticAssetRequest(url) {
  const path = url.pathname.toLowerCase();
  return (
    path.endsWith('.png') ||
    path.endsWith('.jpg') ||
    path.endsWith('.jpeg') ||
    path.endsWith('.webp') ||
    path.endsWith('.svg') ||
    path.endsWith('.ico') ||
    path.endsWith('.woff') ||
    path.endsWith('.woff2') ||
    path.endsWith('.ttf') ||
    path.endsWith('.wasm')
  );
}

async function fetchWithTimeout(request, timeoutMs, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // APIs dinâmicas (Supabase, GitHub Releases, version.json, /api/*, OSRM, clima): sempre rede
  if (isDynamicNetworkOnlyRequest(url)) {
    return;
  }

  // Fontes Google (Stale-While-Revalidate com timeout rápido para nunca travar em modo offline)
  if (isGoogleFontRequest(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(FONT_CACHE);
        const cached = await cache.match(request);
        const networkPromise = fetchWithTimeout(request, 2500)
          .then((res) => {
            if (res && (res.ok || res.type === 'opaque')) {
              cache.put(request, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => null);
        if (cached) return cached;
        const net = await networkPromise;
        return net || new Response('', { status: 408 });
      })()
    );
    return;
  }

  // Tiles de mapa e demais domínios externos continuam gerenciados diretamente por rally-offline-tiles-v1
  if (url.origin !== self.location.origin) {
    return;
  }

  // Bundles com hash de build (/assets/*.js, /assets/*.css): Cache-First para abertura instantânea em estradas sem sinal
  if (isHashedBuildAsset(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(APP_SHELL_CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const net = await fetch(request);
          if (net && net.ok) {
            cache.put(request, net.clone()).catch(() => {});
          }
          return net;
        } catch {
          return new Response('', { status: 503 });
        }
      })()
    );
    return;
  }

  // Navegação, index.html, manifest e scripts de desenvolvimento: Network-First rápido com fallback imediato ao cache offline
  if (isAppShellRequest(request, url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(APP_SHELL_CACHE);
        try {
          const timeoutMs = request.mode === 'navigate' ? 2200 : 3000;
          const networkResponse = await fetchWithTimeout(request, timeoutMs, {
            cache: 'no-store',
          });
          if (networkResponse && networkResponse.ok) {
            cache.put(request, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          const cached = await cache.match(request, { ignoreSearch: true });
          if (cached) return cached;
          if (request.mode === 'navigate') {
            const scopedIndex = toScopedUrl('./index.html');
            const fallbackIndex =
              (scopedIndex && (await cache.match(scopedIndex, { ignoreSearch: true }))) ||
              (await caches.match('/index.html', { ignoreSearch: true })) ||
              (await caches.match('./index.html', { ignoreSearch: true }));
            if (fallbackIndex) return fallbackIndex;
          }
          return new Response('Offline', {
            status: 503,
            statusText: 'Offline',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
      })()
    );
    return;
  }

  // Imagens, ícones, logos e wasm: Cache-First / Stale-While-Revalidate para abertura imediata
  if (isStaticAssetRequest(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_ASSET_CACHE);
        const cached = await cache.match(request, { ignoreSearch: true });
        const revalidate = fetch(request)
          .then((net) => {
            if (net && net.ok) {
              cache.put(request, net.clone()).catch(() => {});
            }
            return net;
          })
          .catch(() => null);
        if (cached) return cached;
        const net = await revalidate;
        if (net) return net;
        return new Response('', { status: 404 });
      })()
    );
  }
});
