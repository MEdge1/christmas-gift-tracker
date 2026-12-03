const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadApp, plain } = require("./support/app-harness");

const app = loadApp();
const migrate = (data) => plain(app.get("migrateState")(data));
const KEY = "christmasTrackerV2";
const RECOVERY_PREFIX = "christmasTrackerRecovery.";

// Synthetic V2 data: recipients are linked by name.
function v2Data(overrides = {}) {
  return {
    people: [
      { name: "Test Alpha", budget: 300 },
      { name: "Test Beta", budget: 250 },
      { name: "Unassigned", budget: 0 }
    ],
    purchases: [
      { id: "p-1", date: "2026-11-02", item: "Test Gift A", price: 25.5, child: "Test Alpha", type: "Gift", store: "Test Store", wrapped: true },
      { id: "p-2", date: "2026-11-05", item: "Test Sock", price: 8, child: "Test Alpha", type: "Stocking", store: "", wrapped: false },
      { id: "p-3", date: "2026-11-10", item: "Test Gift B", price: 40.25, child: "Test Beta", type: "Gift", store: "Shop B", wrapped: false }
    ],
    ...overrides
  };
}

// Synthetic V3 data with a valid recipient and purchase.
function v3Data(overrides = {}) {
  return {
    schemaVersion: 3,
    people: [
      { id: "r-alpha", name: "Test Alpha", budget: 300 },
      { id: "r-unassigned", name: "Unassigned", budget: 0 }
    ],
    purchases: [
      { id: "p-1", date: "2026-11-02", item: "Test Gift A", price: 25.5, recipientId: "r-alpha", type: "Gift", store: "", wrapped: false }
    ],
    ...overrides
  };
}

// Synthetic V4 data with one Purchased item and one Wishlist item without an estimate.
function v4Data(overrides = {}) {
  return {
    schemaVersion: 4,
    people: [
      { id: "r-alpha", name: "Test Alpha", budget: 300 },
      { id: "r-unassigned", name: "Unassigned", budget: 0 }
    ],
    purchases: [
      { id: "p-1", date: "2026-11-02", item: "Test Gift A", price: 25.5, recipientId: "r-alpha", type: "Gift", store: "", wrapped: false, status: "purchased" },
      { id: "w-1", date: "2026-11-03", item: "Test Idea", price: null, recipientId: "r-alpha", type: "Gift", store: "", wrapped: false, status: "wishlist" }
    ],
    ...overrides
  };
}

const total = (state) => Math.round(state.purchases.reduce((sum, p) => sum + p.price, 0) * 100) / 100;

describe("fresh state", () => {
  it("creates a V4 state with one Unassigned recipient and no purchases", () => {
    const state = plain(app.get("createDefaultState")());
    assert.equal(state.schemaVersion, 4);
    assert.equal(state.people.length, 1);
    assert.equal(state.people[0].name, "Unassigned");
    assert.equal(state.people[0].budget, 0);
    assert.match(state.people[0].id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(state.purchases, []);
  });
});

describe("V2 to V4 migration", () => {
  it("converts name links to recipient IDs and keeps every purchase field", () => {
    const result = migrate(v2Data());
    assert.equal(result.ok, true);
    assert.equal(result.wasCurrent, false);
    assert.equal(result.changed, true);

    const { state } = result;
    assert.equal(state.schemaVersion, 4);
    assert.equal(state.purchases.length, 3);
    assert.equal(total(state), 73.75);

    const alpha = state.people.find((person) => person.name === "Test Alpha");
    const beta = state.people.find((person) => person.name === "Test Beta");
    assert.equal(state.purchases[0].recipientId, alpha.id);
    assert.equal(state.purchases[2].recipientId, beta.id);

    assert.deepEqual(state.purchases[0], {
      id: "p-1",
      date: "2026-11-02",
      item: "Test Gift A",
      price: 25.5,
      recipientId: alpha.id,
      type: "Gift",
      store: "Test Store",
      wrapped: true,
      status: "purchased"
    });
  });

  it("keeps recipient names and budgets and gives each recipient a unique ID", () => {
    const { state } = migrate(v2Data());
    assert.deepEqual(state.people.map((p) => [p.name, p.budget]), [
      ["Test Alpha", 300],
      ["Test Beta", 250],
      ["Unassigned", 0]
    ]);
    assert.equal(new Set(state.people.map((p) => p.id)).size, 3);
  });

  it("reports no repairs or skips for clean V2 data", () => {
    const { summary } = migrate(v2Data());
    assert.equal(summary.skipped, 0);
    assert.equal(summary.repaired, 0);
    assert.equal(summary.assigned, 0);
    assert.deepEqual(summary.issues, []);
  });

  it("does not modify the input object", () => {
    const input = v2Data();
    const before = JSON.stringify(input);
    migrate(input);
    assert.equal(JSON.stringify(input), before);
  });
});

describe("already-migrated state", () => {
  it("is accepted unchanged and keeps every ID", () => {
    const result = migrate(v4Data());
    assert.equal(result.ok, true);
    assert.equal(result.wasCurrent, true);
    assert.equal(result.changed, false);
    assert.equal(result.state.people[0].id, "r-alpha");
    assert.equal(result.state.purchases[0].id, "p-1");
    assert.equal(result.state.purchases[0].recipientId, "r-alpha");
  });

  it("keeps IDs identical when migration is run again on its own output", () => {
    const first = migrate(v2Data());
    const second = plain(app.get("migrateState")(first.state));
    assert.deepEqual(
      second.state.people.map((p) => p.id),
      first.state.people.map((p) => p.id)
    );
    assert.deepEqual(
      second.state.purchases.map((p) => p.id),
      first.state.purchases.map((p) => p.id)
    );
    assert.equal(second.changed, false);
  });
});

describe("orphaned and unknown references", () => {
  it("moves a V2 purchase with an unknown recipient to a new Unassigned recipient", () => {
    const data = v2Data({
      people: [{ name: "Test Alpha", budget: 300 }],
      purchases: [{ id: "o-1", date: "2026-11-03", item: "Orphan", price: 10, child: "Test Gamma", type: "Gift", store: "", wrapped: false }]
    });
    const { state, summary } = migrate(data);
    const owner = state.people.find((p) => p.id === state.purchases[0].recipientId);
    assert.equal(owner.name, "Unassigned");
    assert.equal(state.purchases.length, 1);
    assert.equal(summary.assigned, 1);
    assert.equal(summary.createdFallback, true);
  });

  it("uses an existing Unassigned recipient without creating another", () => {
    const data = v2Data({
      purchases: [{ id: "o-2", date: "2026-11-03", item: "Orphan", price: 10, child: "Nobody", type: "Gift", store: "", wrapped: false }]
    });
    const { state, summary } = migrate(data);
    assert.equal(state.people.filter((p) => p.name === "Unassigned").length, 1);
    assert.equal(summary.createdFallback, false);
  });

  it("moves a V3 purchase with an unknown recipient ID to Unassigned", () => {
    const data = v3Data({
      purchases: [{ id: "p-x", date: "2026-11-02", item: "Lost link", price: 5, recipientId: "missing", type: "Gift", store: "", wrapped: false }]
    });
    const { state, summary } = migrate(data);
    assert.equal(state.purchases[0].recipientId, "r-unassigned");
    assert.equal(summary.assigned, 1);
  });
});

describe("duplicates", () => {
  it("gives a duplicate recipient ID a new value and keeps the first owner", () => {
    const data = v3Data({
      people: [
        { id: "dup", name: "Test A", budget: 1 },
        { id: "dup", name: "Test B", budget: 2 }
      ],
      purchases: [{ id: "p-1", date: "2026-11-02", item: "Item", price: 1, recipientId: "dup", type: "Gift", store: "", wrapped: false }]
    });
    const { state, summary } = migrate(data);
    assert.equal(state.people[0].id, "dup");
    assert.notEqual(state.people[1].id, "dup");
    assert.equal(state.purchases[0].recipientId, "dup");
    assert.equal(summary.repaired, 1);
    assert.equal(state.people.length, 2);
  });

  it("gives a duplicate purchase ID a new value and keeps both purchases", () => {
    const purchase = { date: "2026-11-02", item: "Item", price: 1, recipientId: "r-alpha", type: "Gift", store: "", wrapped: false };
    const data = v3Data({ purchases: [{ ...purchase, id: "same" }, { ...purchase, id: "same", item: "Second" }] });
    const { state, summary } = migrate(data);
    assert.equal(state.purchases.length, 2);
    assert.equal(state.purchases[0].id, "same");
    assert.notEqual(state.purchases[1].id, "same");
    assert.equal(summary.repaired, 1);
  });

  it("keeps duplicate recipient names and assigns name-linked purchases to the first one", () => {
    const data = v2Data({
      people: [
        { name: "Test Alpha", budget: 300 },
        { name: "Test Alpha", budget: 100 },
        { name: "Unassigned", budget: 0 }
      ],
      purchases: [{ id: "d-1", date: "2026-11-02", item: "Dup", price: 5, child: "Test Alpha", type: "Gift", store: "", wrapped: false }]
    });
    const { state, summary } = migrate(data);
    assert.equal(state.people.length, 3);
    assert.equal(state.purchases[0].recipientId, state.people[0].id);
    assert.equal(summary.duplicateNames, 1);
  });
});

describe("invalid records", () => {
  it("replaces invalid budgets with 0 and reports each one", () => {
    const data = v3Data({
      people: [
        { id: "b1", name: "Test Text", budget: "abc" },
        { id: "b2", name: "Test Negative", budget: -5 },
        { id: "b3", name: "Test Missing" }
      ],
      purchases: []
    });
    const { state, summary } = migrate(data);
    assert.deepEqual(state.people.map((p) => p.budget), [0, 0, 0]);
    assert.equal(summary.repaired, 3);
  });

  it("keeps a numeric string budget from V2 data as a number", () => {
    const data = v2Data({ people: [{ name: "Test Alpha", budget: "250" }], purchases: [] });
    assert.equal(migrate(data).state.people[0].budget, 250);
  });

  it("skips and reports unusable recipients and purchases, and keeps the valid ones", () => {
    const data = v3Data({
      people: [
        null,
        { id: "x", name: "   ", budget: 5 },
        { id: "r-alpha", name: "Test Alpha", budget: 300 }
      ],
      purchases: [
        "not an object",
        { id: "p-1", date: "2026-11-02", item: "  ", price: 5, recipientId: "r-alpha", type: "Gift" },
        { id: "p-2", date: "2026-11-02", item: "No price", price: "", recipientId: "r-alpha", type: "Gift" },
        { id: "p-3", date: "2026-02-30", item: "Bad date", price: 5, recipientId: "r-alpha", type: "Gift" },
        { id: "p-4", date: "2026-11-02", item: "Bad type", price: 5, recipientId: "r-alpha", type: "Toy" },
        { id: "p-5", date: "2026-11-02", item: "Good", price: 5, recipientId: "r-alpha", type: "Gift" }
      ]
    });
    const { state, summary } = migrate(data);
    assert.equal(state.people.length, 1);
    assert.deepEqual(state.purchases.map((p) => p.id), ["p-5"]);
    assert.equal(summary.skipped, 7);
    assert.ok(summary.issues.some((issue) => issue.reason === "Missing price" || issue.reason === "Invalid price"));
  });

  it("gives an invalid record ID a new value", () => {
    const data = v3Data({ people: [{ id: 123, name: "Test Alpha", budget: 300 }], purchases: [] });
    const { state, summary } = migrate(data);
    assert.match(state.people[0].id, /^[0-9a-f-]{36}$/);
    assert.equal(summary.repaired, 1);
  });

  it("normalizes wrapped values and reports unrecognized ones", () => {
    const data = v3Data({
      purchases: [
        { id: "w-1", date: "2026-11-02", item: "A", price: 1, recipientId: "r-alpha", type: "Gift", wrapped: "true" },
        { id: "w-2", date: "2026-11-02", item: "B", price: 1, recipientId: "r-alpha", type: "Gift", wrapped: 1 },
        { id: "w-3", date: "2026-11-02", item: "C", price: 1, recipientId: "r-alpha", type: "Gift", wrapped: "maybe" }
      ]
    });
    const { state, summary } = migrate(data);
    assert.deepEqual(state.purchases.map((p) => p.wrapped), [true, true, false]);
    assert.equal(summary.repaired, 1);
  });

  it("clears a store that is an object and converts a numeric store to text", () => {
    const data = v3Data({
      purchases: [
        { id: "s-1", date: "2026-11-02", item: "A", price: 1, recipientId: "r-alpha", type: "Gift", store: { name: "x" } },
        { id: "s-2", date: "2026-11-02", item: "B", price: 1, recipientId: "r-alpha", type: "Gift", store: 7 }
      ]
    });
    const { state, summary } = migrate(data);
    assert.deepEqual(state.purchases.map((p) => p.store), ["", "7"]);
    assert.equal(summary.repaired, 1);
  });
});

describe("whole-backup rejection", () => {
  it("rejects a root that is not a JSON object", () => {
    for (const value of [null, [], 42, "text"]) {
      const result = migrate(value);
      assert.equal(result.ok, false);
      assert.equal(result.reason, "it is not a JSON object");
    }
  });

  it("rejects missing or non-array people and purchases", () => {
    assert.equal(migrate({ purchases: [] }).reason, "people is not an array");
    assert.equal(migrate({ people: [] }).reason, "purchases is not an array");
    assert.equal(migrate({ people: {}, purchases: [] }).reason, "people is not an array");
    assert.equal(migrate({ people: [], purchases: {} }).reason, "purchases is not an array");
  });

  it("rejects an unsupported schema version", () => {
    const result = migrate(v3Data({ schemaVersion: 5 }));
    assert.equal(result.ok, false);
    assert.match(result.reason, /schemaVersion 5 is not supported/);
  });

  it("rejects a backup over the purchase limit", () => {
    const purchases = Array.from({ length: 10001 }, () => ({ item: "x" }));
    const result = migrate({ people: [], purchases });
    assert.equal(result.ok, false);
    assert.match(result.reason, /more than 10000 purchases/);
  });
});

describe("backup summary text", () => {
  it("shows the format, counts, and repair and skip totals for a V2 backup", () => {
    const result = plain(app.get("migrateState")(v2Data()));
    const text = app.get("backupSummaryText")(result);
    assert.match(text, /Schema version: 2 \(older format, will be converted to version 4\)/);
    assert.match(text, /Recipients: 3/);
    assert.match(text, /Purchases: 3/);
    assert.match(text, /Skipped records: 0/);
    assert.match(text, /This will replace the information currently stored/);
  });

  it("shows the current format for a V4 backup", () => {
    const result = plain(app.get("migrateState")(v4Data()));
    assert.match(app.get("backupSummaryText")(result), /Schema version: 4 \(current format\)/);
  });

  it("lists at most five details and says how many remain", () => {
    const purchases = Array.from({ length: 7 }, () => ({ item: "", price: 1, date: "2026-11-02", type: "Gift" }));
    const result = plain(app.get("migrateState")({ people: [], purchases }));
    const text = app.get("backupSummaryText")(result);
    assert.equal((text.match(/^- Purchase /gm) || []).length, 5);
    assert.match(text, /\.\.\.and 2 more\./);
  });
});

// Startup loads storage through loadInitialState. These tests check what it writes.
describe("startup loading of stored data", () => {
  it("creates a V4 default when storage is empty", () => {
    const app1 = loadApp();
    const stored = JSON.parse(app1.localStorage.getItem(KEY));
    assert.equal(stored.schemaVersion, 4);
    assert.equal(stored.people[0].name, "Unassigned");
    assert.deepEqual(app1.localStorage.data.size, 1);
    assert.equal(app1.alerts.length, 0);
  });

  it("treats an empty stored value like a missing one", () => {
    const app1 = loadApp({ storage: { [KEY]: "   " } });
    assert.equal(JSON.parse(app1.localStorage.getItem(KEY)).schemaVersion, 4);
    assert.equal([...app1.localStorage.data.keys()].some((k) => k.startsWith(RECOVERY_PREFIX)), false);
  });

  it("keeps malformed JSON in a recovery key and starts with a usable default", () => {
    const app1 = loadApp({ storage: { [KEY]: "{not json" } });
    const recovery = [...app1.localStorage.data.keys()].filter((k) => k.startsWith(RECOVERY_PREFIX));
    assert.equal(recovery.length, 1);
    const copy = JSON.parse(app1.localStorage.getItem(recovery[0]));
    assert.equal(copy.raw, "{not json");
    assert.equal(copy.reason, "malformed JSON");
    assert.equal(JSON.parse(app1.localStorage.getItem(KEY)).schemaVersion, 4);
    assert.match(app1.alerts[0], /could not be read \(malformed JSON\)/);

    const reload = loadApp({ storage: Object.fromEntries(app1.localStorage.data) });
    assert.equal([...reload.localStorage.data.keys()].filter((k) => k.startsWith(RECOVERY_PREFIX)).length, 1);
    assert.equal(reload.alerts.length, 0);
  });

  it("keeps a wrong-typed value in a recovery key", () => {
    const raw = JSON.stringify({ people: {}, purchases: [] });
    const app1 = loadApp({ storage: { [KEY]: raw } });
    const recovery = [...app1.localStorage.data.keys()].filter((k) => k.startsWith(RECOVERY_PREFIX));
    assert.equal(JSON.parse(app1.localStorage.getItem(recovery[0])).raw, raw);
  });

  it("migrates V2 storage once, keeping the original and the IDs", () => {
    const raw = JSON.stringify(v2Data());
    const first = loadApp({ storage: { [KEY]: raw } });
    const stored = JSON.parse(first.localStorage.getItem(KEY));
    assert.equal(stored.schemaVersion, 4);
    assert.equal(total(stored), 73.75);

    const recovery = [...first.localStorage.data.keys()].filter((k) => k.startsWith(RECOVERY_PREFIX));
    assert.equal(recovery.length, 1);
    assert.equal(JSON.parse(first.localStorage.getItem(recovery[0])).raw, raw);
    assert.equal(JSON.parse(first.localStorage.getItem(recovery[0])).reason, "v2-migration");

    const second = loadApp({ storage: Object.fromEntries(first.localStorage.data) });
    assert.equal(second.localStorage.getItem(KEY), first.localStorage.getItem(KEY));
    assert.equal([...second.localStorage.data.keys()].filter((k) => k.startsWith(RECOVERY_PREFIX)).length, 1);
    assert.equal(second.alerts.length, 0);
  });

  it("does not rewrite already-valid V4 storage", () => {
    const raw = JSON.stringify(v4Data());
    const app1 = loadApp({ storage: { [KEY]: raw } });
    assert.equal(app1.localStorage.getItem(KEY), raw);
    assert.equal([...app1.localStorage.data.keys()].some((k) => k.startsWith(RECOVERY_PREFIX)), false);
  });

  it("migrates V3 storage to V4 once, keeping the original and marking every item Purchased", () => {
    const raw = JSON.stringify(v3Data());
    const app1 = loadApp({ storage: { [KEY]: raw } });
    const stored = JSON.parse(app1.localStorage.getItem(KEY));
    assert.equal(stored.schemaVersion, 4);
    assert.equal(stored.purchases[0].status, "purchased");
    const recovery = [...app1.localStorage.data.keys()].filter((k) => k.startsWith(RECOVERY_PREFIX));
    assert.equal(recovery.length, 1);
    assert.equal(JSON.parse(app1.localStorage.getItem(recovery[0])).raw, raw);
    assert.equal(JSON.parse(app1.localStorage.getItem(recovery[0])).reason, "v3-migration");
  });

  it("repairs invalid V3 storage and keeps the original", () => {
    const raw = JSON.stringify(v3Data({ people: [{ id: "a", name: "Test Alpha", budget: "x" }] }));
    const app1 = loadApp({ storage: { [KEY]: raw } });
    const recovery = [...app1.localStorage.data.keys()].filter((k) => k.startsWith(RECOVERY_PREFIX));
    assert.equal(JSON.parse(app1.localStorage.getItem(recovery[0])).reason, "v3-migration");
    assert.equal(JSON.parse(app1.localStorage.getItem(KEY)).people[0].budget, 0);
  });
});
