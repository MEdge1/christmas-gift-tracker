const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadApp, plain } = require("./support/app-harness");

const app = loadApp();

// Per-recipient totals under the names this file has always used. Only Purchased items count.
const recipientSummary = (purchases, recipientId) => {
  const s = app.get("summarizePurchases")(purchases.filter((p) => p.recipientId === recipientId));

  return {
    total: s.purchasedSpend,
    count: s.purchasedCount,
    stockingTotal: s.purchasedStockingSpend,
    stockingCount: s.purchasedStockingCount,
    giftTotal: s.purchasedGiftSpend,
    giftCount: s.purchasedGiftCount
  };
};

const ALPHA = "recipient-alpha";
const BETA = "recipient-beta";

function purchase(recipientId, type, price, id = `${recipientId}-${type}-${price}`) {
  return { id, date: "2026-11-20", item: "Test Item", price, recipientId, type, store: "", wrapped: false, status: "purchased" };
}

describe("recipientSummary", () => {
  it("never counts a Wishlist item toward spending, even with a price", () => {
    const wish = { ...purchase(ALPHA, "Gift", 80), status: "wishlist", wrapped: false };
    const summary = recipientSummary([purchase(ALPHA, "Gift", 20), wish], ALPHA);

    assert.equal(summary.total, 20);
    assert.equal(summary.count, 1);
    assert.equal(summary.giftTotal, 20);
  });

  it("returns zeros for a recipient with no purchases", () => {
    assert.deepEqual(plain(recipientSummary([], ALPHA)), {
      total: 0,
      count: 0,
      stockingTotal: 0,
      stockingCount: 0,
      giftTotal: 0,
      giftCount: 0
    });
  });

  it("totals only Stocking purchases when the recipient has no Gifts", () => {
    const summary = recipientSummary([purchase(ALPHA, "Stocking", 4), purchase(ALPHA, "Stocking", 6.5)], ALPHA);

    assert.equal(summary.total, 10.5);
    assert.equal(summary.stockingTotal, 10.5);
    assert.equal(summary.stockingCount, 2);
    assert.equal(summary.giftTotal, 0);
    assert.equal(summary.giftCount, 0);
  });

  it("totals only Gift purchases when the recipient has no Stocking", () => {
    const summary = recipientSummary([purchase(ALPHA, "Gift", 20), purchase(ALPHA, "Gift", 31.25)], ALPHA);

    assert.equal(summary.total, 51.25);
    assert.equal(summary.giftTotal, 51.25);
    assert.equal(summary.giftCount, 2);
    assert.equal(summary.stockingTotal, 0);
    assert.equal(summary.stockingCount, 0);
  });

  it("splits totals and counts when the recipient has both categories", () => {
    const summary = recipientSummary(
      [purchase(ALPHA, "Gift", 20), purchase(ALPHA, "Stocking", 3.99), purchase(ALPHA, "Gift", 34.99)],
      ALPHA
    );

    assert.equal(summary.count, 3);
    assert.equal(summary.total, 58.98);
    assert.equal(summary.giftTotal, 54.99);
    assert.equal(summary.giftCount, 2);
    assert.equal(summary.stockingTotal, 3.99);
    assert.equal(summary.stockingCount, 1);
  });

  it("never includes another recipient's purchases", () => {
    const purchases = [
      purchase(ALPHA, "Gift", 10),
      purchase(BETA, "Gift", 500),
      purchase(BETA, "Stocking", 25),
      purchase(ALPHA, "Stocking", 2)
    ];

    const summary = recipientSummary(purchases, ALPHA);

    assert.equal(summary.total, 12);
    assert.equal(summary.count, 2);
    assert.equal(summary.giftTotal, 10);
    assert.equal(summary.stockingTotal, 2);
  });
});
