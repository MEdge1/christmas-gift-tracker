const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadApp, createDocumentStub, plain } = require("./support/app-harness");

const APP_JS = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

// Lets pending promise callbacks in app.js run.
const settle = () => new Promise((resolve) => setImmediate(resolve));

function fakeRegistration({ updateError = null } = {}) {
  const registration = {
    updateCalls: 0,
    update() {
      registration.updateCalls++;

      return updateError ? Promise.reject(updateError) : Promise.resolve(registration);
    }
  };

  return registration;
}

// A stand-in for navigator.serviceWorker that records registration and change listeners.
function fakeServiceWorker({ registration = fakeRegistration(), controller = null } = {}) {
  const container = {
    controller,
    registerCalls: [],
    listeners: [],
    register(script, options) {
      container.registerCalls.push({ script, options });

      return Promise.resolve(registration);
    },
    addEventListener(type, listener) {
      container.listeners.push({ type, listener });
    },
    emitControllerChange() {
      container.listeners
        .filter((item) => item.type === "controllerchange")
        .forEach((item) => item.listener());
    }
  };

  return container;
}

// A document whose dialog state a test can change. Everything else uses the default stub.
function documentWithDialog() {
  const base = createDocumentStub();
  const dialog = { open: false };

  return {
    dialog,
    document: {
      querySelector: (selector) =>
        selector === "dialog[open]" ? (dialog.open ? {} : null) : base.querySelector(selector)
    }
  };
}

describe("service worker registration", () => {
  it("registers sw.js with updateViaCache set to none", async () => {
    const serviceWorker = fakeServiceWorker();

    loadApp({ navigator: { serviceWorker } });
    await settle();

    assert.equal(serviceWorker.registerCalls.length, 1);
    assert.equal(serviceWorker.registerCalls[0].script, "sw.js");
    assert.deepEqual(plain(serviceWorker.registerCalls[0].options), { updateViaCache: "none" });
  });

  it("calls registration.update() once after a successful registration", async () => {
    const registration = fakeRegistration();

    loadApp({ navigator: { serviceWorker: fakeServiceWorker({ registration }) } });
    await settle();

    assert.equal(registration.updateCalls, 1);
  });

  it("starts the app normally when the update check fails", async () => {
    const registration = fakeRegistration({ updateError: new TypeError("offline") });

    // The rejection is handled inside app.js. An unhandled rejection would fail this test.
    const app = loadApp({ navigator: { serviceWorker: fakeServiceWorker({ registration }) } });
    await settle();

    assert.equal(registration.updateCalls, 1);
    assert.equal(typeof app.get("render"), "function");
  });

  it("does not check for an update when the browser has no service worker support", () => {
    assert.doesNotThrow(() => loadApp({ navigator: {} }));
  });
});

describe("update checks when the app becomes visible", () => {
  it("checks again when the page becomes visible after the interval has passed", async () => {
    const realNow = Date.now;
    let now = 1_000_000;
    Date.now = () => now;

    try {
      const registration = fakeRegistration();
      const app = loadApp({ navigator: { serviceWorker: fakeServiceWorker({ registration }) } });
      await settle();

      app.document.visibilityState = "hidden";
      app.document.dispatch("visibilitychange");
      assert.equal(registration.updateCalls, 1, "hidden pages do not check");

      now += 6 * 60 * 1000;
      app.document.visibilityState = "visible";
      app.document.dispatch("visibilitychange");
      assert.equal(registration.updateCalls, 2);
    } finally {
      Date.now = realNow;
    }
  });

  it("throttles rapid visibility changes so they do not each send a request", async () => {
    const realNow = Date.now;
    let now = 1_000_000;
    Date.now = () => now;

    try {
      const registration = fakeRegistration();
      const app = loadApp({ navigator: { serviceWorker: fakeServiceWorker({ registration }) } });
      await settle();

      for (let step = 0; step < 5; step++) {
        now += 10 * 1000;
        app.document.visibilityState = step % 2 ? "hidden" : "visible";
        app.document.dispatch("visibilitychange");
      }

      assert.equal(registration.updateCalls, 1, "all changes fall inside the interval");
    } finally {
      Date.now = realNow;
    }
  });

  it("uses an update check interval between one and fifteen minutes", () => {
    const match = /const UPDATE_CHECK_INTERVAL_MS = (\d+) \* 60 \* 1000;/.exec(APP_JS);

    assert.ok(match, "interval is defined as a number of minutes");
    const minutes = Number(match[1]);
    assert.ok(minutes >= 1 && minutes <= 15, `interval is ${minutes} minutes`);
  });
});

describe("reload guard during updates", () => {
  it("reloads once when a new worker takes control of a page that already had one", async () => {
    const { document } = documentWithDialog();
    let reloads = 0;
    const serviceWorker = fakeServiceWorker({ controller: { scriptURL: "sw.js" } });

    loadApp({
      navigator: { serviceWorker },
      document,
      location: { reload: () => reloads++ }
    });
    await settle();

    serviceWorker.emitControllerChange();
    serviceWorker.emitControllerChange();

    assert.equal(reloads, 1);
  });

  it("does not reload on a first visit when the page had no controller", async () => {
    const { document } = documentWithDialog();
    let reloads = 0;
    const serviceWorker = fakeServiceWorker({ controller: null });

    loadApp({
      navigator: { serviceWorker },
      document,
      location: { reload: () => reloads++ }
    });
    await settle();

    serviceWorker.emitControllerChange();

    assert.equal(reloads, 0);
  });

  it("waits while a dialog is open and reloads after it closes", async () => {
    const { dialog, document } = documentWithDialog();
    let reloads = 0;
    const serviceWorker = fakeServiceWorker({ controller: { scriptURL: "sw.js" } });

    loadApp({
      navigator: { serviceWorker },
      document,
      location: { reload: () => reloads++ }
    });
    await settle();

    dialog.open = true;
    serviceWorker.emitControllerChange();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(reloads, 0, "no reload while a dialog is open");

    dialog.open = false;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(reloads, 1, "reloads once the dialog has closed");
  });
});

describe("cache ownership", () => {
  it("never deletes or lists caches from app code (only sw.js manages caches)", () => {
    assert.doesNotMatch(APP_JS, /\bcaches\./);
  });
});
