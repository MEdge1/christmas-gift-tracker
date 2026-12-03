// Gift Tracker service worker.
//
// DEPLOYMENT: change APP_VERSION whenever a file listed in APP_FILES changes.
// Browsers install a new worker only when this file changes byte for byte. The
// new worker then replaces the offline copies of the app files.
//
// This worker never reads or writes localStorage, so purchase data is not affected.

const APP_VERSION = "11";
const CACHE_PREFIX = "christmas-gift-tracker-";
const CACHE_NAME = `${CACHE_PREFIX}v${APP_VERSION}`;

// Caches created by earlier versions of this app. Deleted on activate.
const LEGACY_CACHE_NAMES = ["gift-tracker-v2"];

// Paths are relative to this file, so they resolve under /christmas-gift-tracker/
// on GitHub Pages and under any other subpath.
const APP_FILES = [
  "index.html",
  "app.js",
  "styles.css",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
  "vendor/zxing/zxing-library-0.23.0.umd.min.js"
];

const APP_URLS = APP_FILES.map((file) => new URL(file, self.location).href);
const INDEX_URL = new URL("index.html", self.location).href;
const SCOPE_URL = new URL("./", self.location).href;


self.addEventListener("install", (event) => {
  // Take over as soon as installation succeeds. The app reloads itself once (see app.js).
  self.skipWaiting();

  event.waitUntil(precacheAppFiles());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(removeOldCaches().then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);

  // Other origins (such as the SheetJS CDN) are not handled here. The browser
  // loads them directly, so a failed request is a normal script error.
  if (url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === "navigate" && url.href.startsWith(SCOPE_URL)) {
    event.respondWith(handleNavigation(event));
  } else if (APP_URLS.includes(url.href)) {
    event.respondWith(handleAppFile(event));
  }
});


// Downloads every app file fresh, so a deployment is never cached from an old copy.
// If any file fails, the partial cache is deleted and installation fails. The
// previous worker keeps serving the app.
async function precacheAppFiles() {
  const cache = await caches.open(CACHE_NAME);

  try {
    await Promise.all(
      APP_URLS.map(async (url) => {
        const response = await fetch(url, { cache: "no-cache" });

        if (!response.ok) {
          throw new Error(`${url} returned HTTP ${response.status}`);
        }

        await cache.put(url, response);
      })
    );
  } catch (error) {
    await caches.delete(CACHE_NAME);
    throw error;
  }
}

// Deletes only caches owned by this app. Other caches on the same origin are kept.
async function removeOldCaches() {
  const names = await caches.keys();

  const obsolete = names.filter(
    (name) =>
      (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) ||
      LEGACY_CACHE_NAMES.includes(name)
  );

  await Promise.all(obsolete.map((name) => caches.delete(name)));
}

// Page navigations: network first, so a new deployment shows immediately.
// Offline, the cached app shell (index.html) is used. Only index.html is ever
// used as the shell, and no other URL is answered with it.
async function handleNavigation(event) {
  const cache = await caches.open(CACHE_NAME);
  const url = event.request.url;

  try {
    const response = await fetch(event.request);
    const isShell = url === SCOPE_URL || url === INDEX_URL;

    if (isShell && isCacheable(response)) {
      event.waitUntil(cache.put(INDEX_URL, response.clone()));
    }

    return response;
  } catch (error) {
    const shell = await cache.match(INDEX_URL);

    return (
      shell ||
      offlineResponse("This page is not available offline. Open the app once while online.")
    );
  }
}

// App files: network first, so updates arrive as soon as they are deployed.
// Offline, the cached copy is used. A missing file is never replaced with index.html.
async function handleAppFile(event) {
  const cache = await caches.open(CACHE_NAME);
  const url = event.request.url;

  try {
    const response = await fetch(event.request);

    if (isCacheable(response)) {
      event.waitUntil(cache.put(url, response.clone()));
    }

    return response;
  } catch (error) {
    const cached = await cache.match(url);

    return (
      cached ||
      offlineResponse(`${new URL(url).pathname} is not available offline.`)
    );
  }
}

// Only successful, same-origin responses are stored. Errors and opaque responses are not.
function isCacheable(response) {
  return response.ok && response.type === "basic";
}

function offlineResponse(message) {
  return new Response(message, {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" }
  });
}

