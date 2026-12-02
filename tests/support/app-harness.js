// Loads the real app.js into a Node vm context so its pure helpers can be tested
// without a browser. DOM elements are stubs: top-level wiring runs, but nothing is rendered.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const APP_SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "..", "app.js"),
  "utf8"
);

const ZXING_SOURCE = path.join(__dirname, "..", "..", "vendor", "zxing", "zxing-library-0.23.0.umd.min.js");

// Any property read or call on a stub returns another stub. Overrides supply values
// that the top-level code reads and iterates over.
function createElementStub(overrides = {}) {
  return new Proxy(function stub() {}, {
    get(_target, property) {
      if (property in overrides) {
        return overrides[property];
      }

      if (property === Symbol.toPrimitive) {
        return () => "";
      }

      if (property === Symbol.iterator) {
        return function* empty() {};
      }

      return createElementStub();
    },
    set() {
      return true;
    },
    apply() {
      return createElementStub();
    },
    construct() {
      return createElementStub();
    }
  });
}

function createDocumentStub() {
  const listeners = new Map();

  return {
    visibilityState: "visible",
    addEventListener: (type, listener) => {
      listeners.set(type, [...(listeners.get(type) || []), listener]);
    },
    // Calls every listener registered for an event type. Used by tests.
    dispatch: (type) => {
      (listeners.get(type) || []).forEach((listener) => listener({ type }));
    },
    querySelector: () => createElementStub({ value: "", options: [], files: [] }),
    querySelectorAll: () => [],
    createElement: () => createElementStub(),
    body: createElementStub(),
    head: createElementStub()
  };
}

function createLocalStorage(initialEntries = {}) {
  const data = new Map(Object.entries(initialEntries));

  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => {
      data.set(key, String(value));
    },
    removeItem: (key) => {
      data.delete(key);
    }
  };
}

// Runs app.js once. Top-level code (startup loading, initial render) executes.
// `navigator` and `document` can be replaced to test service-worker registration.
function loadApp({ storage = {}, navigator = {}, document = {}, location = { reload() {} }, globals = {}, zxing = false } = {}) {
  const localStorage = createLocalStorage(storage);
  const alerts = [];
  const documentStub = Object.assign(createDocumentStub(), document);

  const context = {
    localStorage,
    crypto: globalThis.crypto,
    document: documentStub,
    navigator,
    location,
    alert: (message) => alerts.push(message),
    confirm: () => true,
    console,
    Intl,
    Date,
    Blob,
    URL,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };

  context.window = context;

  vm.createContext(context);
  Object.assign(context, globals);

  // Runs the vendored ZXing file exactly as the browser would load it, before app.js.
  if (zxing) {
    vm.runInContext(fs.readFileSync(ZXING_SOURCE, "utf8"), context, { filename: "zxing.js" });
  }

  vm.runInContext(APP_SOURCE, context, { filename: "app.js" });

  // Reads a top-level function, const, or class from app.js by name.
  const get = (name) => vm.runInContext(name, context);

  return { get, localStorage, alerts, document: documentStub };
}

// Copies a value out of the vm realm so node:test deep comparisons behave normally.
const plain = (value) => JSON.parse(JSON.stringify(value));

module.exports = { loadApp, plain, createDocumentStub, createElementStub };
