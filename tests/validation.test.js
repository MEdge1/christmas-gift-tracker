const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadApp, plain } = require("./support/app-harness");

const app = loadApp();
const fn = (name) => app.get(name);

// A valid spreadsheet row with the standard headers. Override any field to test it.
function sheetRow(overrides = {}) {
  return {
    "Date bought": "2026-11-20",
    Item: "Test Item",
    Price: "12.50",
    "Child Name": "Test Alpha",
    "Gift or Stocking": "Gift",
    Store: "Test Store",
    ...overrides
  };
}

describe("prices", () => {
  const parsePrice = (value) => plain(fn("parsePrice")(value));

  it("accepts integers, decimals, and zero", () => {
    assert.equal(parsePrice(12).value, 12);
    assert.equal(parsePrice("12.50").value, 12.5);
    assert.equal(parsePrice("0").value, 0);
    assert.equal(parsePrice(0).value, 0);
  });

  it("accepts currency symbols, thousands separators, and surrounding spaces", () => {
    assert.equal(parsePrice("$0.00").value, 0);
    assert.equal(parsePrice("$12.50").value, 12.5);
    assert.equal(parsePrice("$1,234.50").value, 1234.5);
    assert.equal(parsePrice("1,234,567").value, 1234567);
    assert.equal(parsePrice("  12  ").value, 12);
    assert.equal(parsePrice(" $ 12.50 ").value, 12.5);
  });

  it("rejects blank, whitespace-only, and missing prices", () => {
    assert.equal(parsePrice("").error, "Missing price");
    assert.equal(parsePrice("   ").error, "Missing price");
    assert.equal(parsePrice(null).error, "Missing price");
    assert.equal(parsePrice(undefined).error, "Missing price");
  });

  it("rejects negative prices, including negative zero text", () => {
    assert.equal(parsePrice(-5).error, "Negative price");
    assert.equal(parsePrice("-5").error, "Negative price");
    assert.equal(parsePrice("$-5").error, "Negative price");
    assert.equal(parsePrice("-0").error, "Negative price");
  });

  it("treats numeric negative zero as zero", () => {
    assert.ok(parsePrice(-0).value === 0);
  });

  it("rejects non-numeric, malformed, and non-finite values", () => {
    assert.equal(parsePrice("abc").error, "Invalid price");
    assert.equal(parsePrice("12abc").error, "Invalid price");
    assert.equal(parsePrice("1,2,3").error, "Invalid price");
    assert.equal(parsePrice("1e3").error, "Invalid price");
    assert.equal(parsePrice("9".repeat(400)).error, "Invalid price");
    assert.equal(parsePrice(NaN).error, "Invalid price");
    assert.equal(parsePrice(Infinity).error, "Invalid price");
    assert.equal(parsePrice(true).error, "Invalid price");
  });
});

describe("calendar dates", () => {
  const parseDate = (value) => fn("parseCalendarDate")(value);

  it("accepts ISO dates, including single-digit month and day", () => {
    assert.equal(parseDate("2026-11-20"), "2026-11-20");
    assert.equal(parseDate("2026-1-5"), "2026-01-05");
  });

  it("accepts US slash and dash formats", () => {
    assert.equal(parseDate("11/20/2026"), "2026-11-20");
    assert.equal(parseDate("1/5/2026"), "2026-01-05");
    assert.equal(parseDate("11-20-2026"), "2026-11-20");
  });

  it("reads two-digit years as 20YY", () => {
    assert.equal(parseDate("11/20/26"), "2026-11-20");
    assert.equal(parseDate("01/01/99"), "2099-01-01");
  });

  it("accepts February 29 only in leap years", () => {
    assert.equal(parseDate("2028-02-29"), "2028-02-29");
    assert.equal(parseDate("2026-02-29"), null);
  });

  it("rejects impossible days and months", () => {
    assert.equal(parseDate("2026-02-30"), null);
    assert.equal(parseDate("2026-04-31"), null);
    assert.equal(parseDate("2026-13-01"), null);
    assert.equal(parseDate("2026-00-10"), null);
    assert.equal(parseDate("2026-11-00"), null);
    assert.equal(parseDate("11/0/2026"), null);
    assert.equal(parseDate("13/01/2026"), null);
    assert.equal(parseDate("1899-12-31"), null);
  });

  it("rejects text that is not a supported format", () => {
    assert.equal(parseDate("not a date"), null);
    assert.equal(parseDate(""), null);
    assert.equal(parseDate("2026-11-20T10:00"), null);
    assert.equal(parseDate(null), null);
  });

  it("converts Excel date serials without a 1900 leap-year error", () => {
    assert.equal(parseDate(44150), "2020-11-15");
    assert.equal(parseDate(61), "1900-03-01");
    assert.equal(parseDate(60), null);
    assert.equal(parseDate(0), null);
    assert.equal(parseDate(NaN), null);
    assert.equal(parseDate(2958465), "9999-12-31");
  });

  it("does not shift any calendar day (every day of a leap year round-trips)", () => {
    for (let day = 0; day < 366; day++) {
      const date = new Date(Date.UTC(2028, 0, 1 + day));
      const iso = date.toISOString().slice(0, 10);
      assert.equal(parseDate(iso), iso);
    }
  });
});

describe("types and booleans", () => {
  it("normalizes Gift and Stocking in any capitalization, plural or singular", () => {
    const type = fn("normalizeType");
    assert.equal(type("Gift"), "Gift");
    assert.equal(type("gifts"), "Gift");
    assert.equal(type("  GIFT  "), "Gift");
    assert.equal(type("Stocking"), "Stocking");
    assert.equal(type("stockings"), "Stocking");
  });

  it("rejects unsupported type text", () => {
    const type = fn("normalizeType");
    assert.equal(type("Toy"), null);
    assert.equal(type(""), null);
    assert.equal(type("Stocking (wrapped)"), null);
    assert.equal(type(5), null);
    assert.equal(type(null), null);
  });

  it("normalizes wrapped values", () => {
    const bool = fn("normalizeBoolean");
    assert.equal(bool(true), true);
    assert.equal(bool(false), false);
    assert.equal(bool("true"), true);
    assert.equal(bool("FALSE"), false);
    assert.equal(bool(" false "), false);
    assert.equal(bool(""), false);
    assert.equal(bool(1), true);
    assert.equal(bool(0), false);
  });

  it("returns null for unrecognized wrapped values", () => {
    const bool = fn("normalizeBoolean");
    assert.equal(bool("yes"), null);
    assert.equal(bool(2), null);
    assert.equal(bool(undefined), null);
    assert.equal(bool(null), null);
  });
});

describe("spreadsheet row validation", () => {
  const normalizeRow = (row) => plain(fn("normalizeRow")(row));

  it("accepts a complete row", () => {
    const row = normalizeRow(sheetRow());
    assert.equal(row.valid, true);
    assert.deepEqual(row.reasons, []);
    assert.equal(row.date, "2026-11-20");
    assert.equal(row.price, 12.5);
    assert.equal(row.child, "Test Alpha");
    assert.equal(row.type, "Gift");
    assert.equal(row.store, "Test Store");
    assert.equal(row.wrapped, false);
  });

  it("reports each problem with a reason and produces no valid purchase", () => {
    const cases = [
      [{ Price: "" }, "Missing price"],
      [{ Price: "   " }, "Missing price"],
      [{ Price: "-1" }, "Negative price"],
      [{ Price: "ten" }, "Invalid price"],
      [{ Item: "   " }, "Missing item"],
      [{ "Child Name": "" }, "Missing recipient"],
      [{ "Date bought": "2026-02-30" }, "Invalid date"],
      [{ "Date bought": "" }, "Missing date"],
      [{ "Gift or Stocking": "Toy" }, "Invalid Gift/Stocking type"],
      [{ "Gift or Stocking": "" }, "Missing Gift/Stocking type"]
    ];

    for (const [overrides, reason] of cases) {
      const row = normalizeRow(sheetRow(overrides));
      assert.equal(row.valid, false, `expected invalid for ${reason}`);
      assert.ok(row.reasons.includes(reason), `expected reason "${reason}"`);
    }
  });

  it("lists every problem in one row", () => {
    const row = normalizeRow(sheetRow({ Item: "", Price: "abc" }));
    assert.deepEqual(row.reasons.sort(), ["Invalid price", "Missing item"]);
  });

  it("accepts $0.00 as a valid price", () => {
    const row = normalizeRow(sheetRow({ Price: "$0.00" }));
    assert.equal(row.valid, true);
    assert.equal(row.price, 0);
  });

  it("accepts the documented header aliases", () => {
    const row = normalizeRow({
      "Purchase date": "11/20/2026",
      Gift: "Alias item",
      Cost: "$3",
      Person: "Test Alpha",
      Category: "Stocking"
    });
    assert.equal(row.valid, true);
    assert.equal(row.item, "Alias item");
    assert.equal(row.type, "Stocking");
  });

  it("matches headers regardless of capitalization and spacing", () => {
    const row = normalizeRow({
      "  date  BOUGHT ": "2026-11-20",
      ITEM: "Caps",
      price: "2",
      "CHILD NAME": "test alpha",
      "gift OR stocking": "GIFT"
    });
    assert.equal(row.valid, true);
    assert.equal(row.child, "test alpha");
  });

  it("reads Excel date serials", () => {
    const row = normalizeRow(sheetRow({ "Date bought": 44150 }));
    assert.equal(row.valid, true);
    assert.equal(row.date, "2020-11-15");
  });

  it("applies the legacy rule: Gift as both recipient and type goes to Unassigned", () => {
    const row = normalizeRow(sheetRow({ "Child Name": "Gift", "Gift or Stocking": "Gift" }));
    assert.equal(row.valid, true);
    assert.equal(row.child, "Unassigned");
  });

  it("does not apply the legacy rule when the type is different", () => {
    const row = normalizeRow(sheetRow({ "Child Name": "Gift", "Gift or Stocking": "Stocking" }));
    assert.equal(row.child, "Gift");
  });

  it("does not let a header name pollute object prototypes", () => {
    normalizeRow(sheetRow({ ["__proto__"]: "polluted", constructor: "x" }));
    assert.equal({}.proto, undefined);
    assert.equal({}.polluted, undefined);
  });
});

describe("spreadsheet row set validation", () => {
  const usable = (rows) => fn("usableSpreadsheetRows")(rows);

  it("rejects a file with no data rows", () => {
    assert.throws(() => usable([]), (error) => {
      assert.equal(error.constructor.name, "ImportError");
      assert.match(error.message, /no data rows/);
      return true;
    });
  });

  it("treats rows that are entirely blank as no data", () => {
    assert.throws(() => usable([{ Item: "", Price: " " }]), /no data rows/);
  });

  it("drops blank rows and keeps data rows", () => {
    const rows = usable([sheetRow(), { Item: "", Price: "" }]);
    assert.equal(rows.length, 1);
  });

  it("allows exactly the row limit and rejects one more", () => {
    const atLimit = Array.from({ length: 2000 }, () => sheetRow());
    assert.equal(usable(atLimit).length, 2000);

    const overLimit = [...atLimit, sheetRow()];
    assert.throws(() => usable(overLimit), /2001 rows\. The limit is 2000/);
  });

  it("rejects a file that is missing a required column and names it", () => {
    const rows = [{ "Date bought": "2026-11-20", Item: "x", "Child Name": "a", "Gift or Stocking": "Gift" }];
    assert.throws(() => usable(rows), /Missing required column\(s\): Price/);
  });
});

describe("CSV parsing", () => {
  const parseCSV = (text) => plain(fn("parseCSV")(text));

  it("parses a normal file", () => {
    assert.deepEqual(parseCSV("a,b\n1,2"), [{ a: "1", b: "2" }]);
  });

  it("keeps commas inside quoted fields", () => {
    assert.deepEqual(parseCSV('Item,Price\n"Gift, big",5'), [{ Item: "Gift, big", Price: "5" }]);
  });

  it("unescapes doubled quotes", () => {
    assert.deepEqual(parseCSV('Item\n"He said ""hi"""'), [{ Item: 'He said "hi"' }]);
  });

  it("returns no rows for an empty file or a header-only file", () => {
    assert.deepEqual(parseCSV(""), []);
    assert.deepEqual(parseCSV("a,b,c"), []);
  });

  it("skips blank lines and handles CRLF line endings", () => {
    assert.deepEqual(parseCSV("a,b\r\n1,2\r\n\r\n3,4\r\n"), [
      { a: "1", b: "2" },
      { a: "3", b: "4" }
    ]);
  });

  it("removes a byte order mark from the first header", () => {
    assert.deepEqual(parseCSV("\uFEFFa\n1"), [{ a: "1" }]);
  });

  it("names extra columns and leaves missing values absent", () => {
    const [row] = parseCSV("a,b\n1,2,3");
    assert.equal(row.Column3, "3");

    const [short] = parseCSV("a,b,c\n1");
    assert.equal(short.a, "1");
    assert.equal("b" in short, false);
  });
});

describe("recipient matching for imports", () => {
  it("links a case-insensitive match to the existing recipient and keeps its spelling", () => {
    const people = [{ id: "a1", name: "Test Alpha", budget: 300 }];
    const person = plain(fn("findOrAddRecipient")(people, "test alpha"));
    assert.equal(person.id, "a1");
    assert.equal(person.name, "Test Alpha");
    assert.equal(people.length, 1);
  });

  it("adds an unknown recipient with the $0 import budget and a new ID", () => {
    const people = [];
    const person = plain(fn("findOrAddRecipient")(people, "Test Delta"));
    assert.equal(person.name, "Test Delta");
    assert.equal(person.budget, 0);
    assert.equal(fn("IMPORTED_RECIPIENT_BUDGET"), 0);
    assert.match(person.id, /^[0-9a-f-]{36}$/);
    assert.equal(people.length, 1);
  });
});
