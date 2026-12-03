// Commit 5B pure calculations and filters, using the standard five-item synthetic matrix.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadApp, plain } = require("./support/app-harness");

const app = loadApp();
const get = (name) => app.get(name);

const REC_A = "00000000-0000-4000-8000-00000000000a";
const REC_B = "00000000-0000-4000-8000-00000000000b";
const names = { [REC_A]: "Test Child A", [REC_B]: "Test Child B" };
const recipientNameOf = (id) => names[id] || "Unassigned";

// The standard matrix for Recipient A.
const matrix = () => [
  { id: "a1", recipientId: REC_A, type: "Gift", status: "purchased", price: 20, item: "Test Gift", store: "Test Shop" },
  { id: "a2", recipientId: REC_A, type: "Stocking", status: "purchased", price: 5, item: "Test Sock", store: "" },
  { id: "a3", recipientId: REC_A, type: "Gift", status: "wishlist", price: 30, item: "Test Idea", store: "" },
  { id: "a4", recipientId: REC_A, type: "Stocking", status: "wishlist", price: null, item: "Test Stocking Idea", store: "" },
  { id: "a5", recipientId: REC_A, type: "Gift", status: "wishlist", price: 0, item: "Test Free Idea", store: "" }
];

const ids = (list) => plain(list).map((p) => p.id).sort();

describe("standard matrix totals", () => {
  it("counts only Purchased items as spending", () => {
    const s = plain(get("summarizePurchases")(matrix()));
    assert.equal(s.purchasedSpend, 25);
    assert.equal(s.purchasedCount, 2);
  });

  it("splits Purchased totals into Gift and Stocking", () => {
    const s = plain(get("summarizePurchases")(matrix()));
    assert.equal(s.purchasedGiftSpend, 20);
    assert.equal(s.purchasedGiftCount, 1);
    assert.equal(s.purchasedStockingSpend, 5);
    assert.equal(s.purchasedStockingCount, 1);
  });

  it("sums Wishlist estimates and counts Wishlist items", () => {
    const s = plain(get("summarizePurchases")(matrix()));
    assert.equal(s.wishlistEstimate, 30);
    assert.equal(s.wishlistCount, 3);
  });

  it("counts exactly one missing estimate, and does not count the explicit $0", () => {
    const s = plain(get("summarizePurchases")(matrix()));
    assert.equal(s.wishlistWithoutEstimate, 1);
  });

  it("returns zero spending and no estimate for an empty list", () => {
    const s = plain(get("summarizePurchases")([]));
    assert.equal(s.purchasedSpend, 0);
    assert.equal(s.wishlistEstimate, 0);
    assert.equal(s.wishlistWithoutEstimate, 0);
  });
});

describe("budget progress uses Purchased spend only", () => {
  it("measures progress from Purchased spend, not Wishlist estimates", () => {
    const progress = plain(get("budgetProgress")(300, 25));
    assert.equal(progress.remaining, 275);
    assert.equal(progress.over, false);
    assert.ok(Math.abs(progress.percent - 25 / 3) < 1e-9);
  });

  it("does not turn a recipient red when only Wishlist items would exceed the budget", () => {
    const spend = get("summarizePurchases")(matrix()).purchasedSpend;
    const progress = plain(get("budgetProgress")(30, spend));
    assert.equal(progress.over, false);
    assert.equal(progress.remaining, 5);
  });

  it("flags overspending from Purchased spend alone", () => {
    assert.equal(plain(get("budgetProgress")(20, 25)).over, true);
  });
});

describe("filter combinations", () => {
  const run = (status, category, query = "") =>
    ids(get("filterPurchases")(matrix(), { status, category, query, recipientNameOf }));

  it("Status All + Category All returns everything", () => {
    assert.deepEqual(run("all", "all"), ["a1", "a2", "a3", "a4", "a5"]);
  });

  it("All + Gift and All + Stocking", () => {
    assert.deepEqual(run("all", "Gift"), ["a1", "a3", "a5"]);
    assert.deepEqual(run("all", "Stocking"), ["a2", "a4"]);
  });

  it("Wishlist + All, Gift, and Stocking", () => {
    assert.deepEqual(run("wishlist", "all"), ["a3", "a4", "a5"]);
    assert.deepEqual(run("wishlist", "Gift"), ["a3", "a5"]);
    assert.deepEqual(run("wishlist", "Stocking"), ["a4"]);
  });

  it("Purchased + All, Gift, and Stocking", () => {
    assert.deepEqual(run("purchased", "all"), ["a1", "a2"]);
    assert.deepEqual(run("purchased", "Gift"), ["a1"]);
    assert.deepEqual(run("purchased", "Stocking"), ["a2"]);
  });

  it("search only matches item, recipient, store, and category words", () => {
    assert.deepEqual(run("all", "all", "sock"), ["a2"]);
    assert.deepEqual(run("all", "all", "test shop"), ["a1"]);
    assert.deepEqual(run("all", "all", "Test Shop"), ["a1"]);
    assert.deepEqual(run("all", "all", "Test Child A"), ["a1", "a2", "a3", "a4", "a5"]);
    assert.deepEqual(run("all", "all", "gifts"), ["a1", "a3", "a5"]);
  });

  it("search matches status words, so 'wishlist' and 'purchased' work", () => {
    assert.deepEqual(run("all", "all", "wishlist"), ["a3", "a4", "a5"]);
    assert.deepEqual(run("all", "all", "purchased"), ["a1", "a2"]);
  });

  it("search composes with Wishlist + Gift, Wishlist + Stocking, Purchased + Gift, and Purchased + Stocking", () => {
    assert.deepEqual(run("wishlist", "Gift", "idea"), ["a3", "a5"]);
    assert.deepEqual(run("wishlist", "Stocking", "idea"), ["a4"]);
    assert.deepEqual(run("purchased", "Gift", "test"), ["a1"]);
    assert.deepEqual(run("purchased", "Stocking", "sock"), ["a2"]);
  });

  it("search + Purchased does not show Wishlist items with the same words", () => {
    assert.deepEqual(run("purchased", "all", "idea"), []);
  });

  it("clearing the query keeps the status and category filters", () => {
    assert.deepEqual(run("wishlist", "Gift", ""), ["a3", "a5"]);
  });
});

describe("result and empty-state text", () => {
  it("names the query and filters in the results line", () => {
    const count = get("filterPurchases")(matrix(), { status: "wishlist", category: "Gift", query: "idea", recipientNameOf }).length;
    assert.equal(
      get("resultsStatusText")({ query: "idea", status: "wishlist", category: "Gift", count, anyInFilterBase: true }),
      "Search results for “idea” · Wishlist · Gifts · 2 items"
    );
  });

  it("keeps the plain search wording when only a query is active", () => {
    assert.equal(
      get("resultsStatusText")({ query: "lego", count: 1, anyInFilterBase: true }),
      "Search results for “lego” · 1 item"
    );
  });

  it("returns an empty string when no search or filter is active", () => {
    assert.equal(get("resultsStatusText")({ count: 5, anyInFilterBase: true }), "");
  });

  it("explains an empty filter with the active status and category", () => {
    assert.equal(
      get("emptyStateText")({ status: "wishlist", category: "Stocking", anyInFilterBase: true }),
      "No Wishlist stocking items found"
    );
    assert.equal(
      get("emptyStateText")({ status: "purchased", category: "Gift", anyInFilterBase: true }),
      "No Purchased gifts found"
    );
  });

  it("says yet when the filtered set is empty and no search is active", () => {
    assert.equal(get("emptyStateText")({ status: "wishlist", anyInFilterBase: false }), "No Wishlist items yet");
    assert.equal(get("emptyStateText")({ anyInFilterBase: false }), "No items yet");
  });

  it("includes the query in a search with no results", () => {
    assert.equal(get("emptyStateText")({ query: "lego", anyInFilterBase: true }), "No items found for “lego”");
    assert.equal(
      get("emptyStateText")({ query: "lego", status: "wishlist", category: "Gift", anyInFilterBase: true }),
      "No Wishlist gifts found for “lego”"
    );
  });
});

describe("recipient isolation", () => {
  it("Recipient A never receives Recipient B totals or items", () => {
    const all = [
      ...matrix(),
      { id: "b1", recipientId: REC_B, type: "Gift", status: "purchased", price: 99, item: "Other Gift", store: "" },
      { id: "b2", recipientId: REC_B, type: "Gift", status: "wishlist", price: 40, item: "Other Idea", store: "" }
    ];
    const forA = all.filter((p) => p.recipientId === REC_A);
    const s = plain(get("summarizePurchases")(forA));
    assert.equal(s.purchasedSpend, 25);
    assert.equal(s.wishlistEstimate, 30);
    assert.deepEqual(ids(get("purchasesForRecipient")(all, REC_A)), ["a1", "a2", "a3", "a4", "a5"]);
  });

  it("matches recipients by ID, not by name", () => {
    const sameName = [{ ...matrix()[0], id: "x1", recipientId: REC_B }];
    assert.deepEqual(ids(get("purchasesForRecipient")([...matrix(), ...sameName], REC_A)), ["a1", "a2", "a3", "a4", "a5"]);
  });
});
