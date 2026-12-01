// Runs the real sw.js in a Node vm context with fake caches and network, so its
// install, activate, and fetch logic can be tested without a browser.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SW_SOURCE = fs.readFileSync(path.join(__dirname, "..", "..", "sw.js"), "utf8");
const SW_URL = "http://127.0.0.1:8767/christmas-gift-tracker/sw.js";

// A cache storage with the parts of the Cache API that sw.js uses.
function createCacheStorage(initial = {}) {
  const store = new Map(
    Object.entries(initial).map(([name, entries]) => [name, new Map(Object.entries(entries))])
  );

  const keyOf = (request) => (typeof request === "string" ? request : request.url);

  const cacheFor = (name) => {
    if (!store.has(name)) {
      store.set(name, new Map());
    }

    const entries = store.get(name);

    return {
      put: async (request, response) => {
        entries.set(keyOf(request), response);
      },
      match: async (request) => entries.get(keyOf(request)),
      keys: async () => [...entries.keys()]
    };
  };

  return {
    store,
    open: async (name) => cacheFor(name),
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
    match: async (request) => {
      for (const entries of store.values()) {
        if (entries.has(keyOf(request))) {
          return entries.get(keyOf(request));
        }
      }

      return undefined;
    }
  };
}

function fakeResponse(body, { status = 200, type = "basic" } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    type,
    body,
    clone() {
      return fakeResponse(body, { status, type });
    },
    async text() {
      return body;
    }
  };
}

// Network stub. Unlisted URLs answer 404 with a server error page, as a static host does.
// Offline mode rejects every request, as a dropped connection does.
function createNetwork(routes = {}, { offline = false } = {}) {
  const requested = [];

  const fetch = async (input) => {
    const url = typeof input === "string" ? input : input.url;
    requested.push(url);

    if (offline) {
      throw new TypeError("network unavailable");
    }

    return routes[url] ?? fakeResponse("server error page", { status: 404 });
  };

  fetch.requested = requested;

  return fetch;
}

function loadServiceWorker({ caches, fetch }) {
  const listeners = {};

  const self = {
    location: new URL(SW_URL),
    addEventListener: (type, handler) => {
      listeners[type] = handler;
    },
    skipWaiting: () => {
      self.skipWaitingCalled = true;
    },
    clients: {
      claim: async () => {
        self.claimCalled = true;
      }
    }
  };

  const context = { self, caches, fetch, URL, Response, Promise, console };

  vm.createContext(context);
  vm.runInContext(SW_SOURCE, context, { filename: "sw.js" });

  return {
    self,
    listeners,
    get: (name) => vm.runInContext(name, context)
  };
}

// Runs the fetch listener and returns the response it provided, if any.
async function runFetch(sw, url, { mode = "no-cors", method = "GET" } = {}) {
  const event = {
    request: { url, mode, method },
    pending: [],
    respondCalled: false,
    responded: undefined,
    waitUntil(promise) {
      this.pending.push(promise);
    },
    respondWith(promise) {
      this.respondCalled = true;
      this.responded = promise;
    }
  };

  sw.listeners.fetch(event);

  const response = event.respondCalled ? await event.responded : undefined;
  await Promise.all(event.pending);

  return { response, respondCalled: event.respondCalled };
}

// Runs the install or activate listener and waits for its work.
async function runLifecycle(sw, type) {
  let work;

  sw.listeners[type]({
    waitUntil(promise) {
      work = promise;
    }
  });

  await work;
}

module.exports = {
  SW_URL,
  createCacheStorage,
  createNetwork,
  fakeResponse,
  loadServiceWorker,
  runFetch,
  runLifecycle
};
