// Status form contract (Commit 5A): price parsing, form markup, and item-list actions.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadApp, plain } = require("./support/app-harness");

const ROOT = path.join(__dirname, "..");
const INDEX_HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const APP_JS = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const app = loadApp();
const parseFormPrice = (status, text) => plain(app.get("parseFormPrice")(status, text));

describe("form price rules", () => {
  it("saves a blank Wishlist price as null, not 0", () => {
    assert.deepEqual(parseFormPrice("wishlist", ""), { value: null });
    assert.deepEqual(parseFormPrice("wishlist", "   "), { value: null });
  });

  it("keeps an explicit Wishlist 0 as 0", () => {
    assert.deepEqual(parseFormPrice("wishlist", "0"), { value: 0 });
    assert.deepEqual(parseFormPrice("wishlist", "0.00"), { value: 0 });
  });

  it("keeps a Wishlist estimate as a number", () => {
    assert.deepEqual(parseFormPrice("wishlist", "24.99"), { value: 24.99 });
  });

  it("blocks a blank Purchased price", () => {
    assert.ok(parseFormPrice("purchased", "").error);
  });

  it("accepts an explicit Purchased 0", () => {
    assert.deepEqual(parseFormPrice("purchased", "0"), { value: 0 });
  });

  it("rejects negative and non-numeric prices for either status", () => {
    for (const status of ["wishlist", "purchased"]) {
      assert.ok(parseFormPrice(status, "-1").error, `${status} negative`);
      assert.ok(parseFormPrice(status, "abc").error, `${status} text`);
      assert.ok(parseFormPrice(status, "Infinity").error, `${status} infinity`);
    }
  });
});

describe("Add/Edit form markup", () => {
  it("offers exactly the two status choices, with Wishlist selected by default", () => {
    const radios = [...INDEX_HTML.matchAll(/<input type="radio" name="status" value="(\w+)"( checked)?>/g)];
    assert.deepEqual(radios.map((m) => m[1]), ["wishlist", "purchased"]);
    assert.ok(radios[0][2], "Wishlist must be checked by default");
    assert.ok(!radios[1][2]);
  });

  it("labels the Status group and the choices with visible text", () => {
    assert.match(INDEX_HTML, /<legend>Status<\/legend>/);
    assert.match(INDEX_HTML, /<span>Wishlist<\/span>/);
    assert.match(INDEX_HTML, /<span>Purchased<\/span>/);
  });

  it("does not make Price required in markup, so the form can set it per status", () => {
    const priceTag = /<input\s+id="price"[\s\S]*?>/.exec(INDEX_HTML)[0];
    assert.doesNotMatch(priceTag, /\brequired\b/);
  });

  it("uses Add Item terminology and no generic 'Add purchase' label", () => {
    assert.doesNotMatch(INDEX_HTML, /Add purchase/i);
    assert.doesNotMatch(APP_JS, /Add purchase|Purchase saved/);
    assert.match(INDEX_HTML, /id="formTitle">\s*Add Item/);
    assert.match(INDEX_HTML, /id="saveBtn"/);
  });

  it("keeps Wrapped as a control the form can disable for Wishlist items", () => {
    assert.match(INDEX_HTML, /id="wrapped"/);
    assert.match(INDEX_HTML, /id="wrappedLabel"/);
  });
});

describe("item list actions and status text", () => {
  it("offers Mark as purchased with the item name in its accessible name", () => {
    assert.match(APP_JS, /aria-label="Mark \$\{esc\(purchase\.item\)\} as purchased"/);
  });

  it("delegates Mark as purchased from both the list and the recipient detail", () => {
    assert.match(APP_JS, /dataset\.action === "complete"/);
    assert.match(APP_JS, /dataset\.detailAction === "complete"/);
  });

  it("shows No estimate for a Wishlist item with a null price", () => {
    assert.match(APP_JS, /No estimate/);
  });
});
