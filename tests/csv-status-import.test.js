// Commit 5C-1: CSV/XLSX Status import rules. Pure tests on normalizeRow and importedPurchase.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadApp, plain } = require("./support/app-harness");

const app = loadApp();
const normalizeRow = (row) => plain(app.get("normalizeRow")(row));
const importedPurchase = (row, recipientId) => plain(app.get("importedPurchase")(row, recipientId));
const validate = (purchase) => app.get("validateV4Purchase")(purchase);

// A valid legacy row, without any Status column.
const base = () => ({
  "Date bought": "2026-11-02",
  Item: "Test Item",
  Price: "12.50",
  "Child Name": "Test Child",
  "Gift or Stocking": "Gift"
});

const withStatus = (status, extra = {}) => ({ ...base(), Status: status, ...extra });

describe("Status column presence", () => {
  it("treats a file without a Status column as Purchased", () => {
    const row = normalizeRow(base());
    assert.equal(row.valid, true);
    assert.equal(row.status, "purchased");
  });

  it("keeps Purchased legacy rows exactly as before (price, wrapped false)", () => {
    const row = normalizeRow(base());
    assert.equal(row.price, 12.5);
    assert.equal(row.wrapped, false);
  });
});

describe("accepted Status values", () => {
  for (const [value, expected] of [
    ["Wishlist", "wishlist"],
    ["Wish list", "wishlist"],
    ["wishlist", "wishlist"],
    ["WiShLiSt", "wishlist"],
    ["  Wish   list ", "wishlist"],
    ["Purchased", "purchased"],
    ["Bought", "purchased"],
    ["purchased", "purchased"]
  ]) {
    it(`accepts "${value}" as ${expected}`, () => {
      const row = normalizeRow(withStatus(value, { Price: "5" }));
      assert.equal(row.valid, true, JSON.stringify(row.reasons));
      assert.equal(row.status, expected);
    });
  }
});

describe("invalid Status values", () => {
  it("rejects a Status column that is present but blank", () => {
    const row = normalizeRow(withStatus("   "));
    assert.equal(row.valid, false);
    assert.match(row.reasons.join(" "), /Status is required when the Status column is present/);
  });

  it("rejects an unknown Status with a reason that names the value", () => {
    const row = normalizeRow(withStatus("Gift"));
    assert.equal(row.valid, false);
    assert.match(row.reasons.join(" "), /Unknown Status "Gift"/);
  });

  it("does not accept aliases beyond the approved ones", () => {
    assert.equal(normalizeRow(withStatus("Idea")).valid, false);
    assert.equal(normalizeRow(withStatus("Bought it")).valid, false);
  });

  it("handles prototype-like Status text without throwing or accepting it", () => {
    const row = normalizeRow(withStatus("constructor"));
    assert.equal(row.valid, false);
    assert.equal(row.status, null);
  });
});

describe("Price rules by status", () => {
  it("saves a blank Wishlist price as null", () => {
    const row = normalizeRow(withStatus("Wishlist", { Price: "" }));
    assert.equal(row.valid, true);
    assert.equal(row.price, null);
  });

  it("saves a whitespace-only Wishlist price as null, not 0", () => {
    const row = normalizeRow(withStatus("Wishlist", { Price: "   " }));
    assert.equal(row.valid, true);
    assert.equal(row.price, null);
  });

  it("keeps an explicit Wishlist 0 as 0", () => {
    const row = normalizeRow(withStatus("Wishlist", { Price: "0" }));
    assert.equal(row.valid, true);
    assert.equal(row.price, 0);
  });

  it("accepts a positive Wishlist estimate", () => {
    const row = normalizeRow(withStatus("Wishlist", { Price: "$24.99" }));
    assert.equal(row.price, 24.99);
  });

  it("rejects invalid numeric Wishlist text", () => {
    assert.equal(normalizeRow(withStatus("Wishlist", { Price: "abc" })).valid, false);
  });

  it("rejects a negative Wishlist price", () => {
    assert.equal(normalizeRow(withStatus("Wishlist", { Price: "-3" })).valid, false);
  });

  it("rejects a blank Purchased price", () => {
    assert.equal(normalizeRow(withStatus("Purchased", { Price: "" })).valid, false);
  });

  it("accepts an explicit Purchased 0", () => {
    const row = normalizeRow(withStatus("Purchased", { Price: "0" }));
    assert.equal(row.valid, true);
    assert.equal(row.price, 0);
  });

  it("accepts a positive Purchased price", () => {
    assert.equal(normalizeRow(withStatus("Purchased", { Price: "9" })).price, 9);
  });
});

describe("Wrapped repair", () => {
  it("accepts a Wishlist row that says Wrapped yes, with false and a warning", () => {
    const row = normalizeRow(withStatus("Wishlist", { Wrapped: "yes" }));
    assert.equal(row.valid, true);
    assert.equal(row.wrapped, false);
    assert.deepEqual(row.warnings, ["Wishlist items cannot be wrapped; Wrapped was changed to No."]);
  });

  it("gives no warning for a Wishlist row that says Wrapped no", () => {
    const row = normalizeRow(withStatus("Wishlist", { Wrapped: "no" }));
    assert.equal(row.wrapped, false);
    assert.deepEqual(row.warnings, []);
  });

  it("keeps Purchased Wrapped behavior unchanged, with no warning", () => {
    const row = normalizeRow(withStatus("Purchased", { Wrapped: "yes" }));
    assert.equal(row.valid, true);
    assert.equal(row.wrapped, false);
    assert.deepEqual(row.warnings, []);
  });
});

describe("canonical records and the strict validator", () => {
  it("an imported Wishlist row with no price passes validateV4Purchase", () => {
    const row = normalizeRow(withStatus("Wishlist", { Price: "" }));
    assert.equal(validate(importedPurchase(row, "00000000-0000-4000-8000-00000000000a")), null);
  });

  it("an imported Wishlist row with a Wrapped repair passes validateV4Purchase", () => {
    const row = normalizeRow(withStatus("Wishlist", { Wrapped: "yes", Price: "0" }));
    const canonical = importedPurchase(row, "00000000-0000-4000-8000-00000000000a");
    assert.equal(canonical.wrapped, false);
    assert.equal(canonical.price, 0);
    assert.equal(validate(canonical), null);
  });

  it("an imported Purchased row passes validateV4Purchase", () => {
    const row = normalizeRow(withStatus("Bought", { Price: "5" }));
    assert.equal(validate(importedPurchase(row, "00000000-0000-4000-8000-00000000000a")), null);
  });

  it("the canonical record has exactly the stored V4 fields", () => {
    const row = normalizeRow(withStatus("Wishlist", { Price: "" }));
    assert.deepEqual(
      Object.keys(importedPurchase(row, "00000000-0000-4000-8000-00000000000a")).sort(),
      ["date", "id", "item", "price", "recipientId", "status", "store", "type", "wrapped"]
    );
  });
});

describe("mixed rows and validity", () => {
  it("a warning alone never makes a row invalid", () => {
    const row = normalizeRow(withStatus("Wishlist", { Wrapped: "true", Price: "3" }));
    assert.equal(row.valid, true);
    assert.equal(row.warnings.length, 1);
  });

  it("an invalid row keeps its errors and is not importable", () => {
    const row = normalizeRow(withStatus("Purchased", { Price: "" }));
    assert.equal(row.valid, false);
    assert.ok(row.reasons.length > 0);
  });

  it("does not let Status change recipient or date handling", () => {
    const wish = normalizeRow(withStatus("Wishlist", { Price: "" }));
    const bought = normalizeRow(withStatus("Bought", { Price: "5" }));
    assert.equal(wish.child, bought.child);
    assert.equal(wish.date, "2026-11-02");
    assert.equal(bought.date, "2026-11-02");
  });
});
