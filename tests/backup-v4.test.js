// Commit 5C-2: JSON backup export, V2/V3/V4 compatibility, invalid-backup rejection,
// and recovery-before-replacement. Synthetic data only.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadApp, plain } = require("./support/app-harness");

const KEY = "christmasTrackerV2";
const RECOVERY_PREFIX = "christmasTrackerRecovery.";
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const U = "00000000-0000-4000-8000-0000000000ff";

const people = () => [
  { id: U, name: "Unassigned", budget: 0 },
  { id: A, name: "Test Child A", budget: 100 },
  { id: B, name: "Test Child B", budget: 50 }
];

const p = (id, recipientId, item, type, status, price, extra = {}) => ({
  id, date: "2026-11-10", item, price, recipientId, type, store: "", wrapped: false, status, ...extra
});

// Recipient A: Purchased Gift $20 (wrapped), Purchased Stocking $5, Wishlist Gift $30,
// Wishlist Stocking null, Wishlist Gift $0. Recipient B: Purchased Gift $12.50, Wishlist Gift null.
const roundTripState = () => ({
  schemaVersion: 4,
  people: people(),
  purchases: [
    p("a1", A, "Test Gift", "Gift", "purchased", 20, { wrapped: true, store: "Test Shop", date: "2026-11-02" }),
    p("a2", A, "Test Sock", "Stocking", "purchased", 5, { date: "2026-11-05" }),
    p("a3", A, "Test Idea", "Gift", "wishlist", 30, { date: "2026-11-03" }),
    p("a4", A, "Test Stocking Idea", "Stocking", "wishlist", null, { date: "2026-11-04" }),
    p("a5", A, "Test Free Idea", "Gift", "wishlist", 0, { date: "2026-11-06", store: "Test Shop" }),
    p("b1", B, "Other Gift", "Gift", "purchased", 12.5, { date: "2026-11-08" }),
    p("b2", B, "Other Idea", "Gift", "wishlist", null, { date: "2026-11-09" })
  ]
});

const v4Raw = (state) => JSON.stringify(state);
const recoveryKeys = (storage) => [...storage.data.keys()].filter((k) => k.startsWith(RECOVERY_PREFIX));
const v3Backup = () => ({
  schemaVersion: 3,
  people: [
    { id: U, name: "Unassigned", budget: 0 },
    { id: A, name: "Test Child A", budget: 100 }
  ],
  purchases: [
    { id: "v3-1", date: "2026-11-02", item: "Test Gift", price: 25.5, recipientId: A, type: "Gift", store: "Shop", wrapped: true }
  ]
});
const v2Backup = () => ({
  people: [
    { name: "Test Child A", budget: 100 },
    { name: "Unassigned", budget: 0 }
  ],
  purchases: [
    { id: "v2-1", date: "2026-11-02", item: "Test Gift", price: 25.5, child: "Test Child A", type: "Gift", store: "Shop", wrapped: false }
  ]
});

describe("V4 export", () => {
  it("exports schemaVersion 4 with every stored purchase field, including status", () => {
    const app = loadApp({ storage: { [KEY]: v4Raw(roundTripState()) } });
    const exported = JSON.parse(app.get("exportBackupText")());
    assert.equal(exported.schemaVersion, 4);
    for (const purchase of exported.purchases) {
      assert.deepEqual(
        Object.keys(purchase).sort(),
        ["date", "id", "item", "price", "recipientId", "status", "store", "type", "wrapped"]
      );
      assert.ok(["wishlist", "purchased"].includes(purchase.status));
    }
  });

  it("keeps a null Wishlist price as null and an explicit 0 as 0", () => {
    const app = loadApp({ storage: { [KEY]: v4Raw(roundTripState()) } });
    const exported = JSON.parse(app.get("exportBackupText")());
    assert.equal(exported.purchases.find((x) => x.id === "a4").price, null);
    assert.equal(exported.purchases.find((x) => x.id === "a5").price, 0);
  });

  it("exports only the stored top-level keys, with no UI state, totals, or recovery data", () => {
    const app = loadApp({ storage: { [KEY]: v4Raw(roundTripState()) } });
    const text = app.get("exportBackupText")();
    assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ["people", "purchases", "schemaVersion"]);
    assert.doesNotMatch(text, /statusFilter|categoryFilter|detailState|searchQuery|missingEstimate|recovery|barcode/i);
  });
});

describe("V2 and V3 backups migrate to V4 as Purchased", () => {
  it("V2 becomes V4 with stable recipient IDs and every item Purchased", () => {
    const result = plain(loadApp().get("migrateState")(v2Backup()));
    assert.equal(result.ok, true);
    assert.equal(result.state.schemaVersion, 4);
    assert.equal(result.sourceVersion, 2);
    assert.match(result.state.people[0].id, /^[0-9a-f-]{36}$/);
    assert.equal(result.state.purchases[0].recipientId, result.state.people[0].id);
    assert.equal(result.state.purchases[0].status, "purchased");
    assert.equal(result.state.purchases[0].price, 25.5);
  });

  it("V3 keeps recipient and purchase IDs and makes every item Purchased", () => {
    const result = plain(loadApp().get("migrateState")(v3Backup()));
    assert.equal(result.ok, true);
    assert.equal(result.sourceVersion, 3);
    assert.equal(result.state.people[1].id, A);
    assert.equal(result.state.purchases[0].id, "v3-1");
    assert.equal(result.state.purchases[0].recipientId, A);
    assert.equal(result.state.purchases[0].status, "purchased");
    assert.equal(result.state.purchases[0].wrapped, true);
  });
});

describe("valid V4 import preserves meaning", () => {
  it("keeps statuses, null prices, explicit zeros, and wrapped values", () => {
    const result = plain(loadApp().get("migrateState")(roundTripState()));
    assert.equal(result.ok, true);
    const byId = Object.fromEntries(result.state.purchases.map((x) => [x.id, x]));
    assert.equal(byId.a4.status, "wishlist");
    assert.equal(byId.a4.price, null);
    assert.equal(byId.a5.price, 0);
    assert.equal(byId.a1.wrapped, true);
    assert.equal(byId.a1.status, "purchased");
  });

  it("does not mutate the active storage during a preview", () => {
    const app = loadApp({ storage: { [KEY]: v4Raw(roundTripState()) } });
    const before = app.localStorage.getItem(KEY);
    app.get("migrateState")(roundTripState());
    assert.equal(app.localStorage.getItem(KEY), before);
    assert.equal(recoveryKeys(app.localStorage).length, 0);
  });
});

describe("invalid explicit V4 backups are rejected before replacement", () => {
  const mutate = (change) => {
    const backup = roundTripState();
    change(backup);
    return backup;
  };
  const cases = [
    ["missing status", (b) => delete b.purchases[0].status, /status must be wishlist or purchased/],
    ["unknown status", (b) => { b.purchases[0].status = "bought"; }, /status must be wishlist or purchased/],
    ["Purchased with a null price", (b) => { b.purchases[0].price = null; }, /needs a price/],
    ["Wishlist wrapped true", (b) => { b.purchases[2].wrapped = true; }, /cannot be wrapped/],
    ["malformed price text", (b) => { b.purchases[0].price = "12a"; }, /needs a price/],
    ["unknown recipient reference", (b) => { b.purchases[0].recipientId = "00000000-0000-4000-8000-0000000000ee"; }, /recipient is not in this backup/],
    ["malformed date", (b) => { b.purchases[0].date = "2026-02-31"; }, /not a valid YYYY-MM-DD date/]
  ];

  for (const [name, change, pattern] of cases) {
    it(`rejects ${name} and reports a reason`, () => {
      const result = plain(loadApp().get("migrateState")(mutate(change)));
      assert.equal(result.ok, false, name);
      assert.match(result.reason, pattern);
    });

    it(`leaves storage and recovery untouched when ${name} is previewed`, () => {
      const app = loadApp({ storage: { [KEY]: v4Raw(roundTripState()) } });
      const before = app.localStorage.getItem(KEY);
      app.get("migrateState")(mutate(change));
      assert.equal(app.localStorage.getItem(KEY), before);
      assert.equal(recoveryKeys(app.localStorage).length, 0);
    });
  }
});

describe("recovery before replacement", () => {
  it("accepted V4 creates exactly one recovery copy of the prior raw value", () => {
    const rawB = v4Raw({ ...roundTripState(), purchases: [] });
    const app = loadApp({ storage: { [KEY]: rawB } });
    const replaced = app.get("replaceWithBackup")(plain(app.get("migrateState")(roundTripState())));

    assert.equal(replaced.ok, true);
    const keys = recoveryKeys(app.localStorage);
    assert.equal(keys.length, 1);
    assert.equal(JSON.parse(app.localStorage.getItem(keys[0])).raw, rawB);
    assert.equal(JSON.parse(app.localStorage.getItem(keys[0])).reason, "before-backup-import");
  });

  it("writes the validated replacement after the recovery copy", () => {
    const app = loadApp({ storage: { [KEY]: v4Raw({ ...roundTripState(), purchases: [] }) } });
    app.get("replaceWithBackup")(plain(app.get("migrateState")(roundTripState())));
    assert.equal(JSON.parse(app.localStorage.getItem(KEY)).purchases.length, 7);
  });

  it("a failed recovery write aborts replacement and leaves the active key unchanged", () => {
    const rawB = v4Raw({ ...roundTripState(), purchases: [] });
    const app = loadApp({ storage: { [KEY]: rawB } });
    const original = app.localStorage.setItem.bind(app.localStorage);
    app.localStorage.setItem = (key, value) => {
      if (key.startsWith(RECOVERY_PREFIX)) return;
      original(key, value);
    };

    const replaced = app.get("replaceWithBackup")(plain(app.get("migrateState")(roundTripState())));

    assert.equal(replaced.ok, false);
    assert.equal(app.localStorage.getItem(KEY), rawB);
    assert.equal(JSON.parse(app.get("exportBackupText")()).purchases.length, 0);
  });
});

describe("round trip keeps meaningful fields and calculations", () => {
  it("export then import restores IDs, statuses, nulls, zeros, dates, types, stores, wrapped, and budgets", () => {
    const original = roundTripState();
    const app = loadApp({ storage: { [KEY]: v4Raw(original) } });
    const exported = app.get("exportBackupText")();
    const restored = plain(app.get("migrateState")(JSON.parse(exported))).state;

    assert.deepEqual(restored.people, original.people);
    assert.deepEqual(restored.purchases, original.purchases);
    assert.equal(restored.schemaVersion, 4);
  });

  it("derived Purchased and Wishlist totals match after restore", () => {
    const original = roundTripState();
    const app = loadApp({ storage: { [KEY]: v4Raw(original) } });
    const restored = plain(app.get("migrateState")(JSON.parse(app.get("exportBackupText")()))).state;

    const summaryOf = (state) => plain(app.get("summarizePurchases")(state.purchases));
    assert.deepEqual(summaryOf(restored), summaryOf(original));
    assert.equal(summaryOf(restored).purchasedSpend, 37.5);
    assert.equal(summaryOf(restored).wishlistEstimate, 30);
    assert.equal(summaryOf(restored).wishlistWithoutEstimate, 2);
  });
});
