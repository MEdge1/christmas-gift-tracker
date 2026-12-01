const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { plain } = require("./support/app-harness");
const {
  SW_URL,
  createCacheStorage,
  createNetwork,
  fakeResponse,
  loadServiceWorker,
  runFetch,
  runLifecycle
} = require("./support/sw-harness");

const BASE = SW_URL.replace("sw.js", "");
const INDEX_HTML = fs.readFileSync(
  path.join(__dirname, "..", "index.html"),
  "utf8"
);

// Loads the worker once to read its constants, then builds the test fixtures.
function setup({ caches = createCacheStorage(), network = createNetwork() } = {}) {
  const sw = loadServiceWorker({ caches, fetch: network });
  return { sw, caches, network, appFiles: plain(sw.get("APP_FILES")), cacheName: sw.get("CACHE_NAME") };
}

describe("cache configuration", () => {
  it("uses an explicit version and an app-specific cache name", () => {
    const { sw } = setup();
    const version = sw.get("APP_VERSION");
    assert.match(version, /^\d+$/);
    assert.equal(sw.get("CACHE_PREFIX"), "christmas-gift-tracker-");
    assert.equal(sw.get("CACHE_NAME"), `christmas-gift-tracker-v${version}`);
  });

  it("lists every local file that index.html loads", () => {
    const { appFiles } = setup();
    const localRefs = [...INDEX_HTML.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((value) => !value.includes(":") && !value.startsWith("#"))
      .map((value) => value.replace(/^\.\//, ""));

    assert.ok(localRefs.length >= 4, "expected local references in index.html");
    for (const file of localRefs) {
      assert.ok(appFiles.includes(file), `${file} is missing from APP_FILES`);
    }
  });

  it("lists index.html itself, so the shell is available offline", () => {
    const { appFiles } = setup();
    assert.ok(appFiles.includes("index.html"));
  });
});

describe("install", () => {
  it("precaches every app file from the app folder and skips waiting", async () => {
    const { appFiles, cacheName } = setup();
    const routes = {};
    for (const file of appFiles) {
      routes[BASE + file] = fakeResponse(`body of ${file}`);
    }
    const fresh = setup({ network: createNetwork(routes) });

    await runLifecycle(fresh.sw, "install");

    const cached = [...fresh.caches.store.get(cacheName).keys()].sort();
    assert.deepEqual(cached, appFiles.map((file) => BASE + file).sort());
    assert.equal(fresh.sw.self.skipWaitingCalled, true);
  });

  it("fails and removes the partial cache when any file cannot be fetched", async () => {
    const routes = { [BASE + "app.js"]: fakeResponse("missing", { status: 404 }) };
    const { sw, caches, cacheName } = setup({ network: createNetwork(routes) });

    await assert.rejects(runLifecycle(sw, "install"), /returned HTTP 404/);
    assert.equal(caches.store.has(cacheName), false);
  });
});

describe("activate", () => {
  it("deletes only this app's old caches and keeps unrelated caches", async () => {
    const { sw, caches, cacheName } = setup();
    caches.store.set("christmas-gift-tracker-v2", new Map());
    caches.store.set("gift-tracker-v2", new Map());
    caches.store.set("another-app-cache", new Map());
    caches.store.set(cacheName, new Map());

    await runLifecycle(sw, "activate");

    assert.deepEqual([...caches.store.keys()].sort(), ["another-app-cache", cacheName].sort());
    assert.equal(sw.self.claimCalled, true);
  });
});

describe("fetch: app files", () => {
  it("answers an offline app file from the cache", async () => {
    const { sw, caches, cacheName, network } = setup({ network: createNetwork({}, { offline: true }) });
    caches.store.set(cacheName, new Map([[BASE + "app.js", fakeResponse("cached app")]]));

    const { response } = await runFetch(sw, BASE + "app.js");
    assert.equal(await response.text(), "cached app");
    assert.equal(network.requested.length, 1);
  });

  it("never answers an offline app file with index.html when it is not cached", async () => {
    const { sw, caches, cacheName } = setup({ network: createNetwork({}, { offline: true }) });
    caches.store.set(cacheName, new Map([[BASE + "index.html", fakeResponse("SHELL")]]));

    const { response } = await runFetch(sw, BASE + "app.js");
    assert.equal(response.status, 503);
    assert.notEqual(await response.text(), "SHELL");
  });

  it("returns a missing file's 404 and does not replace the cached copy", async () => {
    const { sw, caches, cacheName } = setup({ network: createNetwork({}) });
    caches.store.set(cacheName, new Map([[BASE + "icon-192.png", fakeResponse("old icon")]]));

    const { response } = await runFetch(sw, BASE + "icon-192.png");
    assert.equal(response.status, 404);
    assert.equal(await response.text(), "server error page");
    assert.equal(await caches.store.get(cacheName).get(BASE + "icon-192.png").text(), "old icon");
  });

  it("caches a successful response for later offline use", async () => {
    const routes = { [BASE + "styles.css"]: fakeResponse("new styles") };
    const { sw, caches, cacheName } = setup({ network: createNetwork(routes) });

    const { response } = await runFetch(sw, BASE + "styles.css");
    assert.equal(await response.text(), "new styles");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await caches.store.get(cacheName).get(BASE + "styles.css").text(), "new styles");
  });

  it("does not cache an error response", async () => {
    const routes = { [BASE + "app.js"]: fakeResponse("boom", { status: 500 }) };
    const { sw, caches, cacheName } = setup({ network: createNetwork(routes) });

    await runFetch(sw, BASE + "app.js");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(caches.store.get(cacheName)?.has(BASE + "app.js") ?? false, false);
  });

  it("does not cache an opaque response", async () => {
    const routes = { [BASE + "app.js"]: fakeResponse("opaque", { type: "opaque" }) };
    const { sw, caches, cacheName } = setup({ network: createNetwork(routes) });

    await runFetch(sw, BASE + "app.js");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(caches.store.get(cacheName)?.has(BASE + "app.js") ?? false, false);
  });
});

describe("fetch: navigation", () => {
  it("returns the fresh page online and updates the cached shell", async () => {
    const routes = { [BASE]: fakeResponse("NEW SHELL") };
    const { sw, caches, cacheName } = setup({ network: createNetwork(routes) });

    const { response } = await runFetch(sw, BASE, { mode: "navigate" });
    assert.equal(await response.text(), "NEW SHELL");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await caches.store.get(cacheName).get(BASE + "index.html").text(), "NEW SHELL");
  });

  it("falls back to the cached shell when offline", async () => {
    const { sw, caches, cacheName } = setup({ network: createNetwork({}, { offline: true }) });
    caches.store.set(cacheName, new Map([[BASE + "index.html", fakeResponse("SHELL")]]));

    const { response } = await runFetch(sw, BASE, { mode: "navigate" });
    assert.equal(await response.text(), "SHELL");
  });

  it("answers 503 when offline and no shell is cached", async () => {
    const { sw } = setup({ network: createNetwork({}, { offline: true }) });

    const { response } = await runFetch(sw, BASE + "?page=1", { mode: "navigate" });
    assert.equal(response.status, 503);
  });

  it("does not replace the cached shell with an error page", async () => {
    const { sw, caches, cacheName } = setup({ network: createNetwork({}) });
    caches.store.set(cacheName, new Map([[BASE + "index.html", fakeResponse("SHELL")]]));

    const { response } = await runFetch(sw, BASE, { mode: "navigate" });
    assert.equal(response.status, 404);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await caches.store.get(cacheName).get(BASE + "index.html").text(), "SHELL");
  });
});

describe("fetch: requests the worker must leave alone", () => {
  it("does not handle a cross-origin request, such as the SheetJS CDN", async () => {
    const { sw } = setup();
    const result = await runFetch(sw, "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js");
    assert.equal(result.respondCalled, false);
  });

  it("does not handle a same-origin path that is not an app file", async () => {
    const { sw } = setup();
    const result = await runFetch(sw, BASE + "missing-helper.js");
    assert.equal(result.respondCalled, false);
  });

  it("does not handle a navigation outside the app scope", async () => {
    const { sw } = setup();
    const result = await runFetch(sw, SW_URL.replace("christmas-gift-tracker/sw.js", "other/index.html"), {
      mode: "navigate"
    });
    assert.equal(result.respondCalled, false);
  });

  it("does not handle non-GET requests", async () => {
    const { sw } = setup();
    const result = await runFetch(sw, BASE + "app.js", { method: "POST" });
    assert.equal(result.respondCalled, false);
  });
});
