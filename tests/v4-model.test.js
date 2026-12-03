// V4 model: status and price validation, V2/V3 -> V4 migration, recovery, and pure calculations.
// Synthetic data only.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadApp, plain } = require("./support/app-harness");

const KEY = "christmasTrackerV2";
const RECOVERY_PREFIX = "christmasTrackerRecovery.";
const ALPHA = "00000000-0000-4000-8000-00000000000a";
const BETA = "00000000-0000-4000-8000-00000000000b";
const UNASSIGNED = "00000000-0000-4000-8000-0000000000ff";

const app = loadApp();
const validate = (purchase) => app.get("validateV4Purchase")(purchase);
const migrate = (data) => plain(app.get("migrateState")(data));
const snapshot = (value) => JSON.stringify(value);
const recoveryKeys = (storage) => [...storage.data.keys()].filter((k) => k.startsWith(RECOVERY_PREFIX));

function v4Purchase(overrides = {}) {
  return {
    id: "p-1",
    date: "2026-11-02",
    item: "Test Item",
    price: 12.5,
    recipientId: ALPHA,
    type: "Gift",
    store: "Test Store",
    wrapped: false,
    status: "purchased",
    ...overrides
  };
}

function people() {
  return [
    { id: ALPHA, name: "Test Alpha", budget: 300 },
    { id: BETA, name: "Test Beta", budget: 200 },
    { id: UNASSIGNED, name: "Unassigned", budget: 0 }
  ];
}

function v4State(purchases) {
  return { schemaVersion: 4, people: people(), purchases };
}

function v3State(purchases) {
  return { schemaVersion: 3, people: people(), purchases };
}

function v3Purchase(overrides = {}) {
  const { status, ...rest } = v4Purchase(overrides);
  return rest;
}

const sampleV3 = () =>
  v3State([
    v3Purchase({ id: "p-1", date: "2026-11-02", item: "Test Gift A", price: 25.5, recipientId: ALPHA, type: "Gift", store: "Shop A", wrapped: true }),
    v3Purchase({ id: "p-2", date: "2026-11-05", item: "Test Sock", price: 8, recipientId: ALPHA, type: "Stocking", store: "", wrapped: false }),
    v3Purchase({ id: "p-3", date: "2026-11-10", item: "Test Gift B", price: 40.25, recipientId: BETA, type: "Gift", store: "Shop B", wrapped: false })
  ]);

const sampleV2 = () => ({
  people: [
    { name: "Test Alpha", budget: 300 },
    { name: "Test Beta", budget: 200 },
    { name: "Unassigned", budget: 0 }
  ],
  purchases: [
    { id: "p-1", date: "2026-11-02", item: "Test Gift A", price: 25.5, child: "Test Alpha", type: "Gift", store: "Shop A", wrapped: true },
    { id: "p-2", date: "2026-11-05", item: "Test Sock", price: 8, child: "Test Alpha", type: "Stocking", store: "", wrapped: false },
    { id: "p-3", date: "2026-11-10", item: "Test Gift B", price: 40.25, child: "Test Beta", type: "Gift", store: "Shop B", wrapped: false }
  ]
});

describe("V4 purchase validation", () => {
  it("accepts a Purchased item with a positive price", () => {
    assert.equal(validate(v4Purchase()), null);
  });

  it("accepts a Purchased item with an explicit 0", () => {
    assert.equal(validate(v4Purchase({ price: 0 })), null);
  });

  it("rejects a Purchased item with a null price", () => {
    assert.match(validate(v4Purchase({ price: null })), /needs a price/);
  });

  it("accepts a Wishlist item with a positive estimate", () => {
    assert.equal(validate(v4Purchase({ status: "wishlist", price: 30 })), null);
  });

  it("accepts a Wishlist item with an explicit 0", () => {
    assert.equal(validate(v4Purchase({ status: "wishlist", price: 0 })), null);
  });

  it("accepts a Wishlist item with a null price (no estimate)", () => {
    assert.equal(validate(v4Purchase({ status: "wishlist", price: null })), null);
  });

  it("accepts a Wishlist item with wrapped false", () => {
    assert.equal(validate(v4Purchase({ status: "wishlist", wrapped: false })), null);
  });

  it("rejects a Wishlist item with wrapped true", () => {
    assert.match(validate(v4Purchase({ status: "wishlist", wrapped: true })), /cannot be wrapped/);
  });

  it("rejects a missing status", () => {
    const { status, ...rest } = v4Purchase();
    assert.match(validate(rest), /status must be wishlist or purchased/);
  });

  it("rejects an unknown or differently cased status", () => {
    assert.match(validate(v4Purchase({ status: "bought" })), /status must be/);
    assert.match(validate(v4Purchase({ status: "Purchased" })), /status must be/);
    assert.match(validate(v4Purchase({ status: "" })), /status must be/);
  });

  it("rejects an empty-string price", () => {
    assert.ok(validate(v4Purchase({ price: "" })));
    assert.ok(validate(v4Purchase({ status: "wishlist", price: "" })));
  });

  it("rejects a NaN price", () => {
    assert.ok(validate(v4Purchase({ price: NaN })));
    assert.ok(validate(v4Purchase({ status: "wishlist", price: NaN })));
  });

  it("rejects an infinite price", () => {
    assert.ok(validate(v4Purchase({ price: Infinity })));
    assert.ok(validate(v4Purchase({ status: "wishlist", price: -Infinity })));
  });

  it("rejects a negative price", () => {
    assert.ok(validate(v4Purchase({ price: -1 })));
  });
});

describe("V3 to V4 migration", () => {
  it("sets schema 4 and marks every purchase Purchased", () => {
    const result = migrate(sampleV3());
    assert.equal(result.ok, true);
    assert.equal(result.state.schemaVersion, 4);
    assert.equal(result.sourceVersion, 3);
    assert.ok(result.state.purchases.every((p) => p.status === "purchased"));
  });

  it("keeps IDs, recipients, dates, prices, stores, types, wrapped values, and count", () => {
    const before = sampleV3();
    const { state } = migrate(before);
    before.purchases.forEach((original, index) => {
      const migrated = state.purchases[index];
      for (const field of ["id", "recipientId", "date", "item", "price", "store", "type", "wrapped"]) {
        assert.equal(migrated[field], original[field], `${field} changed`);
      }
    });
    assert.equal(state.purchases.length, before.purchases.length);
    assert.deepEqual(
      state.people.map((p) => p.id),
      before.people.map((p) => p.id)
    );
  });

  it("keeps spent totals identical overall and per recipient", () => {
    const before = sampleV3();
    const { state } = migrate(before);
    const sum = (list) => Math.round(list.reduce((s, p) => s + p.price, 0) * 100) / 100;
    assert.equal(sum(state.purchases), sum(before.purchases));
    assert.equal(
      sum(state.purchases.filter((p) => p.recipientId === ALPHA)),
      sum(before.purchases.filter((p) => p.recipientId === ALPHA))
    );
  });

  it("does not mutate the input object", () => {
    const input = sampleV3();
    const original = snapshot(input);
    migrate(input);
    assert.equal(snapshot(input), original);
  });
});

describe("V2 to V4 migration", () => {
  it("creates stable recipient IDs and links purchases by ID", () => {
    const { state } = migrate(sampleV2());
    const alpha = state.people.find((p) => p.name === "Test Alpha");
    assert.match(alpha.id, /^[0-9a-f-]{36}$/);
    assert.equal(state.purchases[0].recipientId, alpha.id);
    assert.equal(state.schemaVersion, 4);
  });

  it("marks every migrated purchase Purchased", () => {
    const { state } = migrate(sampleV2());
    assert.ok(state.purchases.every((p) => p.status === "purchased"));
  });

  it("sends an orphaned purchase to Unassigned, as before", () => {
    const data = sampleV2();
    data.purchases.push({ id: "p-9", date: "2026-11-11", item: "Lost", price: 3, child: "Nobody", type: "Gift", store: "", wrapped: false });
    const { state, summary } = migrate(data);
    const unassigned = state.people.find((p) => p.name === "Unassigned");
    assert.equal(state.purchases.at(-1).recipientId, unassigned.id);
    assert.equal(summary.assigned, 1);
  });

  it("links duplicate names to the first recipient with that name", () => {
    const data = sampleV2();
    data.people.push({ name: "Test Alpha", budget: 50 });
    const { state, summary } = migrate(data);
    const first = state.people.find((p) => p.name === "Test Alpha");
    assert.equal(state.purchases[0].recipientId, first.id);
    assert.equal(summary.duplicateNames, 1);
  });

  it("does not mutate the input object", () => {
    const input = sampleV2();
    const original = snapshot(input);
    migrate(input);
    assert.equal(snapshot(input), original);
  });
});

describe("V4 reload idempotence", () => {
  it("returns a valid V4 state with the same IDs and no change", () => {
    const input = v4State([v4Purchase({ id: "p-1" }), v4Purchase({ id: "w-1", status: "wishlist", price: null })]);
    const result = migrate(input);
    assert.equal(result.ok, true);
    assert.equal(result.changed, false);
    assert.deepEqual(result.state.purchases.map((p) => p.id), ["p-1", "w-1"]);
    assert.equal(result.state.people[0].id, ALPHA);
  });

  it("produces a stable result across repeated migration of the same V4 input", () => {
    const input = v4State([v4Purchase({ status: "wishlist", price: null, wrapped: false })]);
    assert.equal(snapshot(migrate(input).state), snapshot(migrate(input).state));
  });

  it("does not rewrite or add a recovery copy on a clean V4 reload", () => {
    const raw = JSON.stringify(v4State([v4Purchase({ status: "wishlist", price: null })]));
    const first = loadApp({ storage: { [KEY]: raw } });
    assert.equal(first.localStorage.getItem(KEY), raw);
    assert.equal(recoveryKeys(first.localStorage).length, 0);

    const second = loadApp({ storage: Object.fromEntries(first.localStorage.data) });
    assert.equal(second.localStorage.getItem(KEY), raw);
    assert.equal(recoveryKeys(second.localStorage).length, 0);
  });
});

describe("startup recovery for V2, V3, and V4", () => {
  it("copies the exact V3 raw value before migrating", () => {
    const raw = JSON.stringify(sampleV3());
    const app1 = loadApp({ storage: { [KEY]: raw } });
    const keys = recoveryKeys(app1.localStorage);
    assert.equal(keys.length, 1);
    assert.equal(JSON.parse(app1.localStorage.getItem(keys[0])).raw, raw);
    assert.equal(JSON.parse(app1.localStorage.getItem(keys[0])).reason, "v3-migration");
    assert.equal(JSON.parse(app1.localStorage.getItem(KEY)).schemaVersion, 4);
  });

  it("copies the exact V2 raw value before migrating", () => {
    const raw = JSON.stringify(sampleV2());
    const app1 = loadApp({ storage: { [KEY]: raw } });
    const keys = recoveryKeys(app1.localStorage);
    assert.equal(keys.length, 1);
    assert.equal(JSON.parse(app1.localStorage.getItem(keys[0])).raw, raw);
    assert.equal(JSON.parse(app1.localStorage.getItem(keys[0])).reason, "v2-migration");
  });

  it("creates exactly one recovery record after V3 migration and none on the next load", () => {
    const first = loadApp({ storage: { [KEY]: JSON.stringify(sampleV3()) } });
    assert.equal(recoveryKeys(first.localStorage).length, 1);
    const idsBefore = JSON.parse(first.localStorage.getItem(KEY)).purchases.map((p) => p.id);

    const second = loadApp({ storage: Object.fromEntries(first.localStorage.data) });
    assert.equal(recoveryKeys(second.localStorage).length, 1);
    assert.deepEqual(JSON.parse(second.localStorage.getItem(KEY)).purchases.map((p) => p.id), idsBefore);
    assert.equal(second.alerts.length, 0);
  });

  it("rejects invalid V4 data, keeps the raw copy, and never writes malformed V4", () => {
    const raw = JSON.stringify(v4State([v4Purchase({ status: "wishlist", wrapped: true })]));
    const app1 = loadApp({ storage: { [KEY]: raw } });
    const keys = recoveryKeys(app1.localStorage);
    assert.equal(keys.length, 1);
    assert.equal(JSON.parse(app1.localStorage.getItem(keys[0])).raw, raw);

    const stored = JSON.parse(app1.localStorage.getItem(KEY));
    assert.equal(stored.purchases.length, 0);
    assert.match(app1.alerts[0], /purchase 1 is invalid: a wishlist item cannot be wrapped/);
  });

  it("keeps malformed JSON in a recovery key", () => {
    const app1 = loadApp({ storage: { [KEY]: "{broken" } });
    assert.equal(recoveryKeys(app1.localStorage).length, 1);
  });

  it("stores under the unchanged key christmasTrackerV2", () => {
    const app1 = loadApp();
    assert.ok(app1.localStorage.getItem("christmasTrackerV2"));
  });
});

describe("Wishlist with no price (temporary form boundary)", () => {
  // Until Commit 5, the Add/Edit form keeps Price required, so a Wishlist item with
  // no price can be left unchanged or saved only after a price is typed. Loading it
  // must still be lossless, and null must never become 0.
  it("loads as valid V4 with null price, status wishlist, and unchanged bytes", () => {
    const raw = JSON.stringify(v4State([v4Purchase({ id: "w-1", status: "wishlist", price: null })]));
    const app1 = loadApp({ storage: { [KEY]: raw } });
    assert.equal(app1.localStorage.getItem(KEY), raw);
    assert.equal(recoveryKeys(app1.localStorage).length, 0);
    const [item] = plain(app1.get("state")).purchases;
    assert.equal(item.status, "wishlist");
    assert.equal(item.price, null);
  });
});

describe("pure calculations", () => {
  const wishlistWithEstimate = { id: "w1", recipientId: ALPHA, status: "wishlist", price: 30 };
  const wishlistNoEstimate = { id: "w2", recipientId: ALPHA, status: "wishlist", price: null };
  const wishlistZero = { id: "w3", recipientId: ALPHA, status: "wishlist", price: 0 };
  const bought = { id: "p1", recipientId: ALPHA, status: "purchased", price: 25.5 };
  const boughtBeta = { id: "p2", recipientId: BETA, status: "purchased", price: 10 };
  const all = [wishlistWithEstimate, wishlistNoEstimate, wishlistZero, bought, boughtBeta];

  it("counts only Purchased items toward spend", () => {
    assert.equal(app.get("calculatePurchasedSpend")(all), 35.5);
  });

  it("excludes Wishlist items from spend", () => {
    assert.equal(app.get("calculatePurchasedSpend")([wishlistWithEstimate]), 0);
  });

  it("sums Wishlist estimates separately from spend", () => {
    assert.equal(app.get("calculateWishlistEstimate")(all), 30);
  });

  it("does not add a null Wishlist price as zero, and counts it as missing", () => {
    assert.equal(app.get("calculateWishlistEstimate")([wishlistNoEstimate]), 0);
    assert.equal(app.get("countWishlistWithoutEstimate")([wishlistNoEstimate]), 1);
  });

  it("counts a Wishlist explicit 0 as an estimate, not as missing", () => {
    assert.equal(app.get("calculateWishlistEstimate")([wishlistZero]), 0);
    assert.equal(app.get("countWishlistWithoutEstimate")([wishlistZero]), 0);
  });

  it("counts Wishlist items without an estimate across a mixed list", () => {
    assert.equal(app.get("countWishlistWithoutEstimate")(all), 1);
  });

  it("filters recipients by recipientId, not by name", () => {
    const sameNameOtherId = { ...bought, id: "p9", recipientId: BETA };
    const mine = app.get("purchasesForRecipient")([bought, sameNameOtherId], ALPHA);
    assert.deepEqual(plain(mine).map((p) => p.id), ["p1"]);
  });

  it("throws rather than counting a non-finite Purchased price as zero", () => {
    assert.throws(() => app.get("calculatePurchasedSpend")([{ ...bought, price: null }]));
  });
});
