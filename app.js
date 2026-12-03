// ============================================================
// Christmas Gift Tracker
// Clean public version
// Purchase data is stored locally on the device.
// ============================================================

// ---------- Storage keys and schema ----------
// Storage key is unchanged from V2. See README "Data format".

const KEY = "christmasTrackerV2";
const SCHEMA_VERSION = 4;
const RECOVERY_PREFIX = "christmasTrackerRecovery.";

const newId = () => crypto.randomUUID();

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function createDefaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    people: [{ id: newId(), name: "Unassigned", budget: 0 }],
    purchases: []
  };
}


// ---------- Storage with verification ----------

// Writes the state and reads it back to confirm the browser kept it.
function writeStoredState(state) {
  const json = JSON.stringify(state);

  try {
    localStorage.setItem(KEY, json);
    return localStorage.getItem(KEY) === json;
  } catch (error) {
    return false;
  }
}

// Copies a raw stored value under a new recovery key. Existing keys are never overwritten.
function preserveRawValue(raw, reason) {
  const key =
    RECOVERY_PREFIX +
    `${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;

  const json = JSON.stringify({
    savedAt: new Date().toISOString(),
    reason,
    raw
  });

  try {
    localStorage.setItem(key, json);
    return localStorage.getItem(key) === json;
  } catch (error) {
    return false;
  }
}


// ---------- Import limits ----------

// Imports larger than these limits are rejected before parsing.
const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
const MAX_SPREADSHEET_ROWS = 2000;
const MAX_BACKUP_PURCHASES = 10000;

// Recipients created by a spreadsheet import start with this budget.
const IMPORTED_RECIPIENT_BUDGET = 0;

// An error whose message is safe to show to the user.
class ImportError extends Error {}


// ---------- Field validation ----------

// Trimmed text for strings and finite numbers. Anything else becomes "".
function cleanText(value) {
  if (typeof value === "string") {
    return value.trim();
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return "";
}

// Accepts 12, "12", "$12.50", "1,234.50", and "0". Rejects blanks, negatives, and other text.
function parsePrice(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return { error: "Invalid price" };
    }

    if (value < 0) {
      return { error: "Negative price" };
    }

    return { value };
  }

  if (value === undefined || value === null) {
    return { error: "Missing price" };
  }

  if (typeof value !== "string") {
    return { error: "Invalid price" };
  }

  const text = value.replace(/[\s$]/g, "");

  if (text === "") {
    return { error: "Missing price" };
  }

  const match = /^(-?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/.exec(text);

  if (!match) {
    return { error: "Invalid price" };
  }

  if (match[1]) {
    return { error: "Negative price" };
  }

  const number = Number(match[2].replace(/,/g, "") + (match[3] ?? ""));

  return Number.isFinite(number) ? { value: number } : { error: "Invalid price" };
}

// Returns "YYYY-MM-DD" for a real calendar date, otherwise null.
// Accepted text: YYYY-MM-DD, YYYY-M-D, M/D/YYYY, M-D-YYYY, and M/D/YY (read as 20YY).
// Numbers are treated as Excel date serials. No timezone conversion is applied.
function parseCalendarDate(value) {
  if (typeof value === "number") {
    return excelSerialToIso(value);
  }

  if (typeof value !== "string") {
    return null;
  }

  const text = value.trim();

  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);

  if (match) {
    return isoIfRealDate(Number(match[1]), Number(match[2]), Number(match[3]));
  }

  match = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4}|\d{2})$/.exec(text);

  if (!match) {
    return null;
  }

  const year =
    match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);

  return isoIfRealDate(year, Number(match[1]), Number(match[2]));
}

function isoIfRealDate(year, month, day) {
  if (year < 1900) {
    return null;
  }

  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Excel counts days from 1899-12-30. Serials below 61 are not used because of Excel's 1900 leap-year bug.
function excelSerialToIso(serial) {
  if (!Number.isFinite(serial) || serial < 61 || serial > 2958465) {
    return null;
  }

  const date = new Date(
    Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000
  );

  return isoIfRealDate(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate()
  );
}

// Accepts Gift, Gifts, Stocking, and Stockings in any capitalization.
function normalizeType(value) {
  const text = cleanText(value).toLowerCase();

  if (text === "gift" || text === "gifts") {
    return "Gift";
  }

  if (text === "stocking" || text === "stockings") {
    return "Stocking";
  }

  return null;
}

// Returns true or false, or null when the value is not recognizable.
function normalizeBoolean(value) {
  if (typeof value === "boolean") {
    return value;
  }

  if (value === 1 || value === 0) {
    return value === 1;
  }

  if (typeof value === "string") {
    const text = value.trim().toLowerCase();

    if (text === "true") {
      return true;
    }

    if (text === "false" || text === "") {
      return false;
    }
  }

  return null;
}


// ---------- V4 status and price rules ----------

// Schema 4 adds a status to every purchase. Only these two lowercase values are valid.
// Migrated V2 and V3 purchases always become "purchased".
const STATUS_PURCHASED = "purchased";
const STATUS_WISHLIST = "wishlist";

// Returns the status when it is valid, otherwise null. No case folding or aliases.
function normalizeStatus(value) {
  return value === STATUS_PURCHASED || value === STATUS_WISHLIST ? value : null;
}

// Purchased items need a finite price of 0 or more. Wishlist items may use null,
// which means "no estimate". null is never stored as 0, and an explicit 0 is kept.
// Returns an error message, or null when the price is valid for the status.
function validatePriceForStatus(status, price) {
  if (typeof price === "number" && Number.isFinite(price) && price >= 0) {
    return null;
  }

  if (status === STATUS_WISHLIST && price === null) {
    return null;
  }

  return status === STATUS_PURCHASED
    ? "a purchased item needs a price of 0 or more"
    : "a wishlist price must be 0 or more, or empty for no estimate";
}

// Strict validation for explicit V4 purchase records. Returns an error message, or null
// when the record is valid. Malformed V4 records are rejected, never repaired. Repairs
// apply only to V2 and V3 data, which goes through the migration path instead.
function validateV4Purchase(raw) {
  if (!isPlainObject(raw)) {
    return "it is not an object";
  }

  if (typeof raw.id !== "string" || raw.id.trim() === "") {
    return "the id is missing";
  }

  if (typeof raw.recipientId !== "string" || raw.recipientId.trim() === "") {
    return "the recipient id is missing";
  }

  if (typeof raw.item !== "string" || raw.item.trim() === "") {
    return "the item name is missing";
  }

  if (typeof raw.date !== "string" || parseCalendarDate(raw.date) !== raw.date) {
    return "the date is not a valid YYYY-MM-DD date";
  }

  if (raw.type !== "Gift" && raw.type !== "Stocking") {
    return "the type must be Gift or Stocking";
  }

  if (typeof raw.store !== "string") {
    return "the store must be text";
  }

  if (typeof raw.wrapped !== "boolean") {
    return "wrapped must be true or false";
  }

  const status = normalizeStatus(raw.status);

  if (!status) {
    return "status must be wishlist or purchased";
  }

  if (status === STATUS_WISHLIST && raw.wrapped) {
    return "a wishlist item cannot be wrapped";
  }

  return validatePriceForStatus(status, raw.price);
}


// ---------- Form status helpers ----------

function selectedStatus() {
  return document.querySelector('input[name="status"]:checked').value;
}

function setSelectedStatus(status) {
  document.querySelector(`input[name="status"][value="${status}"]`).checked = true;
}

// Each status changes the form. Price is required only for Purchased. Wrapped is not
// available for Wishlist items, so it is cleared and saved as false.
function updateFormForStatus() {
  const wishlist = selectedStatus() === STATUS_WISHLIST;

  $("#price").required = !wishlist;
  $("#priceLabel").textContent = wishlist ? "Estimated price" : "Price paid";
  $("#priceHelp").textContent = wishlist ? "optional" : "required";

  $("#wrapped").disabled = wishlist;

  if (wishlist) {
    $("#wrapped").checked = false;
  }

  $("#wrappedHelp").hidden = !wishlist;
  $("#wrappedLabel").classList.toggle("is-disabled", wishlist);
}

// Wishlist: a blank price means no estimate (null), and 0 stays 0.
// Purchased: a price of 0 or more is required. Returns { value } or { error }.
function parseFormPrice(status, text) {
  const trimmed = String(text ?? "").trim();

  if (trimmed === "") {
    return status === STATUS_WISHLIST
      ? { value: null }
      : { error: "Enter the price you paid." };
  }

  const value = Number(trimmed);

  if (!Number.isFinite(value) || value < 0) {
    return { error: "Enter a price of 0 or more." };
  }

  return { value };
}

// Status is shown as text, not by color alone.
function statusBadgeHtml(purchase) {
  return purchase.status === STATUS_WISHLIST
    ? '<span class="badge badge-wishlist">Wishlist</span>'
    : '<span class="badge badge-purchased">Purchased</span>';
}

// Wishlist shows an estimate or "No estimate". Purchased shows the price paid.
function priceHtml(purchase) {
  if (purchase.status !== STATUS_WISHLIST) {
    return money(purchase.price);
  }

  return purchase.price === null
    ? '<span class="no-estimate">No estimate</span>'
    : `<span class="estimate">Estimate ${money(purchase.price)}</span>`;
}

// Wishlist items only. `attribute` is the delegation attribute of the list it appears in.
function completeButtonHtml(purchase, attribute) {
  if (purchase.status !== STATUS_WISHLIST) {
    return "";
  }

  return `<button type="button" ${attribute} data-id="${esc(purchase.id)}" aria-label="Mark ${esc(purchase.item)} as purchased">Mark as purchased</button>`;
}


// ---------- Calculations (pure, unformatted, never stored) ----------

const roundCents = (value) => Math.round(value * 100) / 100;

// Purchases for one recipient. Matches by recipientId only, never by name.
function purchasesForRecipient(purchases, recipientId) {
  return purchases.filter((purchase) => purchase.recipientId === recipientId);
}

// Spending counts Purchased items only. A non-finite price throws rather than counting as 0.
function calculatePurchasedSpend(purchases) {
  const total = purchases
    .filter((purchase) => purchase.status === STATUS_PURCHASED)
    .reduce((sum, purchase) => {
      if (!Number.isFinite(purchase.price)) {
        throw new Error("A purchased item has a price that is not a finite number.");
      }

      return sum + purchase.price;
    }, 0);

  return roundCents(total);
}

// Estimates for Wishlist items that have one. A null price is skipped, not added as 0.
function calculateWishlistEstimate(purchases) {
  const total = purchases
    .filter((purchase) => purchase.status === STATUS_WISHLIST && purchase.price !== null)
    .reduce((sum, purchase) => sum + purchase.price, 0);

  return roundCents(total);
}

// Wishlist items with no estimate. An explicit 0 is an estimate, so it is not counted.
function countWishlistWithoutEstimate(purchases) {
  return purchases.filter(
    (purchase) => purchase.status === STATUS_WISHLIST && purchase.price === null
  ).length;
}


// ---------- Dashboard, filter, and summary helpers (pure) ----------

const STATUS_FILTERS = ["all", STATUS_WISHLIST, STATUS_PURCHASED];
const CATEGORY_FILTERS = ["all", "Gift", "Stocking"];

const STATUS_LABELS = {
  [STATUS_WISHLIST]: "Wishlist",
  [STATUS_PURCHASED]: "Purchased"
};

const CATEGORY_LABELS = { Gift: "Gifts", Stocking: "Stocking" };

// Totals for a list of purchases. Only Purchased fields are spending. Wishlist fields
// are planning information and never feed spending or budget progress.
function summarizePurchases(purchases) {
  const purchased = purchases.filter((purchase) => purchase.status === STATUS_PURCHASED);
  const gifts = purchased.filter((purchase) => purchase.type === "Gift");
  const stocking = purchased.filter((purchase) => purchase.type === "Stocking");
  const wishlistCount = purchases.length - purchased.length;

  return {
    purchasedSpend: calculatePurchasedSpend(purchases),
    purchasedCount: purchased.length,
    purchasedGiftSpend: calculatePurchasedSpend(gifts),
    purchasedGiftCount: gifts.length,
    purchasedStockingSpend: calculatePurchasedSpend(stocking),
    purchasedStockingCount: stocking.length,
    wishlistCount,
    wishlistEstimate: calculateWishlistEstimate(purchases),
    wishlistWithoutEstimate: countWishlistWithoutEstimate(purchases)
  };
}

// Budget progress uses Purchased spend only, so Wishlist estimates never make a recipient
// look over budget.
function budgetProgress(budget, purchasedSpend) {
  return {
    remaining: roundCents(budget - purchasedSpend),
    over: budget > 0 && purchasedSpend > budget,
    percent: budget > 0 ? Math.min(100, (purchasedSpend / budget) * 100) : 0
  };
}

// Searchable text. Category and status words are searchable, so "wishlist" or "gifts" match.
function searchableText(purchase, recipientName) {
  const category = purchase.type === "Gift" ? "gift gifts" : "stocking stockings";

  return `${purchase.item} ${recipientName} ${purchase.store} ${category} ${STATUS_LABELS[purchase.status]}`.toLowerCase();
}

// Order: status, then category, then search. Each group only narrows; none resets another.
function filterPurchases(purchases, { status = "all", category = "all", query = "", recipientNameOf }) {
  const wanted = query.trim().toLowerCase();

  return purchases.filter(
    (purchase) =>
      (status === "all" || purchase.status === status) &&
      (category === "all" || purchase.type === category) &&
      (wanted === "" || searchableText(purchase, recipientNameOf(purchase.recipientId)).includes(wanted))
  );
}

// Words for the active filters, for example ["Wishlist", "Gifts"].
function filterLabels(status, category) {
  return [STATUS_LABELS[status], CATEGORY_LABELS[category]].filter(Boolean);
}

// Empty-state text. It names the active filters. With no query and no items in the filtered
// base set, it says "yet" rather than "found".
function emptyStateText({ query = "", status = "all", category = "all", anyInFilterBase }) {
  const wanted = query.trim();
  const noun = category === "all" ? "items" : category === "Gift" ? "gifts" : "stocking items";
  const base = [STATUS_LABELS[status], noun].filter(Boolean).join(" ");

  if (!wanted && !anyInFilterBase) {
    return `No ${base} yet`;
  }

  return `No ${base} found${wanted ? ` for “${wanted}”` : ""}`;
}

// Results line for search and filters. Returns "" when nothing is active.
function resultsStatusText({ query = "", status = "all", category = "all", count, anyInFilterBase }) {
  if (count === 0) {
    return emptyStateText({ query, status, category, anyInFilterBase });
  }

  const wanted = query.trim();
  const labels = filterLabels(status, category);

  if (!wanted && labels.length === 0) {
    return "";
  }

  const parts = [];

  if (wanted) {
    parts.push(`Search results for “${wanted}”`);
  }

  parts.push(...labels, `${count} ${count === 1 ? "item" : "items"}`);

  return parts.join(" · ");
}


// ---------- Validation and migration ----------

// Returns { ok: false, reason } or { ok: true, state, changed, wasCurrent, summary }.
// Valid values are kept. Each record that is skipped, repaired, or assigned to
// Unassigned is listed in summary.issues. Skipped records are never saved.
function migrateState(data) {
  if (!isPlainObject(data)) {
    return { ok: false, reason: "it is not a JSON object" };
  }

  if (!Array.isArray(data.people)) {
    return { ok: false, reason: "people is not an array" };
  }

  if (!Array.isArray(data.purchases)) {
    return { ok: false, reason: "purchases is not an array" };
  }

  if (data.purchases.length > MAX_BACKUP_PURCHASES) {
    return {
      ok: false,
      reason: `it has more than ${MAX_BACKUP_PURCHASES} purchases`
    };
  }

  // Accepted: no schemaVersion (V2), 3, and 4. Anything else is rejected.
  if (
    data.schemaVersion !== undefined &&
    data.schemaVersion !== 3 &&
    data.schemaVersion !== SCHEMA_VERSION
  ) {
    return {
      ok: false,
      reason: `schemaVersion ${data.schemaVersion} is not supported`
    };
  }

  // V2 has no schemaVersion. V3 and V4 already store stable recipient IDs.
  const sourceVersion = data.schemaVersion ?? 2;
  const hasStableIds = sourceVersion >= 3;
  const wasCurrent = sourceVersion === SCHEMA_VERSION;

  if (wasCurrent) {
    // An explicit V4 purchase must point at a recipient in the same backup.
    // Unlike V2 and V3, it is not reassigned to Unassigned.
    const recipientIds = new Set(
      data.people.filter(isPlainObject).map((person) => person.id)
    );

    for (let index = 0; index < data.purchases.length; index++) {
      const error =
        validateV4Purchase(data.purchases[index]) ??
        (recipientIds.has(data.purchases[index].recipientId)
          ? null
          : "its recipient is not in this backup");

      if (error) {
        return {
          ok: false,
          reason: `purchase ${index + 1} is invalid: ${error}`
        };
      }
    }
  }

  const issues = [];

  const note = (kind, number, action, reason) => {
    issues.push({ kind, number, action, reason });
  };

  const people = [];
  const peopleIds = new Set();
  let duplicateNames = 0;

  data.people.forEach((raw, index) => {
    const number = index + 1;

    if (!isPlainObject(raw)) {
      note("Recipient", number, "skipped", "it is not an object");
      return;
    }

    const name = cleanText(raw.name);

    if (!name) {
      note("Recipient", number, "skipped", "the name is missing");
      return;
    }

    const problems = [];

    let id = typeof raw.id === "string" && raw.id.trim() !== "" ? raw.id : "";

    // V2 recipients have no IDs yet, so generating one is not a repair.
    if (!id) {
      if (hasStableIds || raw.id !== undefined) {
        problems.push("ID was invalid");
      }

      id = newId();
    } else if (peopleIds.has(id)) {
      problems.push("ID was duplicated");
      id = newId();
    }

    peopleIds.add(id);

    let budget = raw.budget;

    if (typeof budget === "string" && budget.trim() !== "") {
      budget = Number(budget);
    }

    let safeBudget =
      typeof budget === "number" && Number.isFinite(budget) && budget >= 0
        ? budget
        : null;

    if (safeBudget === null) {
      problems.push("budget was invalid, set to $0");
      safeBudget = 0;
    }

    if (people.some((person) => person.name === name)) {
      duplicateNames++;
    }

    if (problems.length) {
      note("Recipient", number, "repaired", problems.join("; "));
    }

    people.push({ id, name, budget: safeBudget });
  });

  // V2 purchases match a recipient by name. Exact match wins. Otherwise
  // a case-insensitive match is used. If names repeat, the first recipient wins.
  const findByName = (name) => {
    const exact = people.find((person) => person.name === name);

    if (exact) {
      return exact;
    }

    const wanted = name.toLowerCase();

    return (
      people.find((person) => person.name.toLowerCase() === wanted) ||
      null
    );
  };

  let createdFallback = false;

  const ensureFallback = () => {
    let fallback = people.find(
      (person) => person.name.toLowerCase() === "unassigned"
    );

    if (!fallback) {
      fallback = { id: newId(), name: "Unassigned", budget: 0 };
      people.push(fallback);
      createdFallback = true;
    }

    return fallback;
  };

  const purchaseIds = new Set();
  const purchases = [];

  data.purchases.forEach((raw, index) => {
    const number = index + 1;

    if (!isPlainObject(raw)) {
      note("Purchase", number, "skipped", "it is not an object");
      return;
    }

    const item = cleanText(raw.item);

    if (!item) {
      note("Purchase", number, "skipped", "the item name is missing");
      return;
    }

    const price = wasCurrent ? { value: raw.price } : parsePrice(raw.price);

    if (price.error) {
      note("Purchase", number, "skipped", price.error);
      return;
    }

    const date = parseCalendarDate(raw.date);

    if (!date) {
      note(
        "Purchase",
        number,
        "skipped",
        "the date is missing or is not a real calendar date"
      );
      return;
    }

    const type = normalizeType(raw.type);

    if (!type) {
      note("Purchase", number, "skipped", "the type must be Gift or Stocking");
      return;
    }

    const problems = [];

    let id =
      typeof raw.id === "string" && raw.id.trim() !== "" ? raw.id : "";

    if (!id) {
      if (hasStableIds || raw.id !== undefined) {
        problems.push("ID was invalid");
      }

      id = newId();
    } else if (purchaseIds.has(id)) {
      problems.push("ID was duplicated");
      id = newId();
    }

    purchaseIds.add(id);

    let store = "";

    if (typeof raw.store === "string") {
      store = raw.store;
    } else if (
      typeof raw.store === "number" ||
      typeof raw.store === "boolean"
    ) {
      store = String(raw.store);
    } else if (raw.store !== undefined && raw.store !== null) {
      problems.push("store was not text and was cleared");
    }

    let wrapped =
      raw.wrapped === undefined || raw.wrapped === null
        ? false
        : normalizeBoolean(raw.wrapped);

    if (wrapped === null) {
      wrapped = false;
      problems.push("wrapped was invalid, set to No");
    }

    const recipient = hasStableIds
      ? people.find((person) => person.id === raw.recipientId)
      : findByName(cleanText(raw.child));

    let owner = recipient;

    if (!owner) {
      note(
        "Purchase",
        number,
        "assigned",
        "recipient not found, assigned to Unassigned"
      );
      owner = ensureFallback();
    }

    if (problems.length) {
      note("Purchase", number, "repaired", problems.join("; "));
    }

    purchases.push({
      id,
      date,
      item,
      price: price.value,
      recipientId: owner.id,
      type,
      store,
      wrapped,
      status: wasCurrent ? raw.status : STATUS_PURCHASED
    });
  });

  if (!people.length) {
    people.push({ id: newId(), name: "Unassigned", budget: 0 });
    createdFallback = true;
  }

  const count = (action) =>
    issues.filter((issue) => issue.action === action).length;

  const summary = {
    issues,
    skipped: count("skipped"),
    repaired: count("repaired"),
    assigned: count("assigned"),
    duplicateNames,
    createdFallback
  };

  const changed =
    !wasCurrent ||
    summary.skipped > 0 ||
    summary.repaired > 0 ||
    summary.assigned > 0 ||
    createdFallback;

  return {
    ok: true,
    state: { schemaVersion: SCHEMA_VERSION, people, purchases },
    changed,
    wasCurrent,
    sourceVersion,
    summary
  };
}


// ---------- Startup loading ----------

// Never throws, so damaged storage cannot stop the app from starting.
// Returns { state, notice }. A notice is a message to show the user, or null.
function loadInitialState() {
  let raw;

  try {
    raw = localStorage.getItem(KEY);
  } catch (error) {
    return {
      state: createDefaultState(),
      notice: "Browser storage is unavailable. Changes will not be saved."
    };
  }

  if (raw === null || raw.trim() === "") {
    const state = createDefaultState();

    return {
      state,
      notice: writeStoredState(state)
        ? null
        : "Browser storage is unavailable. Changes will not be saved."
    };
  }

  let result;

  try {
    result = migrateState(JSON.parse(raw));
  } catch (error) {
    result = { ok: false, reason: "malformed JSON" };
  }

  if (!result.ok) {
    if (!preserveRawValue(raw, result.reason)) {
      return {
        state: createDefaultState(),
        notice:
          `Saved data could not be read (${result.reason}) and could not be copied, ` +
          "so it was left untouched. Clear this site's data only after exporting it elsewhere."
      };
    }

    const state = createDefaultState();

    const saved = writeStoredState(state);

    return {
      state,
      notice:
        `Saved data could not be read (${result.reason}). ` +
        `A copy is kept in browser storage under keys starting with "${RECOVERY_PREFIX}". ` +
        "The app started with an empty recipient list." +
        (saved ? "" : " The new state could not be saved, so changes will not persist.")
    };
  }

  if (!result.changed) {
    return { state: result.state, notice: null };
  }

  if (!preserveRawValue(raw, result.wasCurrent ? "repair" : `v${result.sourceVersion}-migration`)) {
    return {
      state: result.state,
      notice:
        "Could not save a recovery copy of your data, so it was not changed. " +
        "Export a backup before making changes."
    };
  }

  if (!writeStoredState(result.state)) {
    return {
      state: result.state,
      notice:
        "Could not save the updated data format to this browser. " +
        "Export a backup before making changes."
    };
  }

  return { state: result.state, notice: describeMigration(result) };
}

function describeMigration(result) {
  return [
    "Your data was updated to the new format. The original is kept in browser storage under keys starting with " +
      `"${RECOVERY_PREFIX}".`,
    ...describeSummary(result.summary)
  ].join("\n");
}


// Plain-language lines for skipped, repaired, and reassigned records.
// Lists record numbers and reasons only, never record contents.
function describeSummary(summary) {
  const lines = [];

  if (summary.skipped) {
    lines.push(`${summary.skipped} record(s) skipped and not saved.`);
  }

  if (summary.assigned) {
    lines.push(`${summary.assigned} purchase(s) assigned to Unassigned.`);
  }

  if (summary.repaired) {
    lines.push(`${summary.repaired} record(s) repaired.`);
  }

  if (summary.duplicateNames) {
    lines.push(
      `${summary.duplicateNames} recipient name(s) appear more than once. Purchases use the first recipient with that name.`
    );
  }

  summary.issues.slice(0, 5).forEach((issue) => {
    lines.push(`- ${issue.kind} ${issue.number}: ${issue.reason}`);
  });

  if (summary.issues.length > 5) {
    lines.push(`...and ${summary.issues.length - 5} more.`);
  }

  return lines;
}


// ---------- Application state ----------

const startup = loadInitialState();

let state = startup.state;

// In-memory only: the open recipient detail view. Never written to localStorage.
let detailState = null;

let statusFilter = "all";
let categoryFilter = "all";
let pendingImport = [];



// ---------- Helpers ----------

const $ = (selector) => document.querySelector(selector);

const money = (number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD"
  }).format(number || 0);

function save() {
  if (!writeStoredState(state)) {
    alert("Changes could not be saved to this browser. Export a backup now.");
  }

  render();
}

function esc(value) {
  return String(value ?? "").replace(
    /[&<>'"]/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "'": "&#39;",
        '"': "&quot;"
      })[char]
  );
}

function formatDate(dateString) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateString ?? ""));

  if (!match) {
    return String(dateString ?? "");
  }

  return `${match[2]}/${match[3]}/${match[1]}`;
}


// Recipient name for a purchase's recipientId.

function recipientName(recipientId) {
  const person = state.people.find((item) => item.id === recipientId);

  return person ? person.name : "Unassigned";
}




// Local calendar date as YYYY-MM-DD. toISOString() would use UTC instead.

function localDateString(date = new Date()) {
  const offsetMs = date.getTimezoneOffset() * 60000;

  return new Date(date - offsetMs).toISOString().slice(0, 10);
}


// ============================================================
// Main rendering
// ============================================================

function render() {
  const rawQuery = $("#search").value;

  const summary = summarizePurchases(state.purchases);

  const filterOptions = { status: statusFilter, category: categoryFilter, recipientNameOf: recipientName };

  const anyInFilterBase = filterPurchases(state.purchases, filterOptions).length > 0;

  const shownPurchases = filterPurchases(state.purchases, { ...filterOptions, query: rawQuery });

  updateSearchStatus(rawQuery, shownPurchases.length, anyInFilterBase);

  // Purchased spending is the primary total. Wishlist is planning information only.
  $("#totalSpent").textContent = money(summary.purchasedSpend);
  $("#purchasedCount").textContent = itemLabel(summary.purchasedCount);

  const wishlist = wishlistView(summary);
  $("#wishlistEstimate").textContent = wishlist.value;
  $("#wishlistDetail").textContent = [wishlist.items, wishlist.missing].filter(Boolean).join(" · ");

  $("#statusAllCount").textContent = state.purchases.length;
  $("#statusWishlistCount").textContent = summary.wishlistCount;
  $("#statusPurchasedCount").textContent = summary.purchasedCount;

  $("#categoryAllCount").textContent = state.purchases.length;
  $("#categoryGiftCount").textContent = state.purchases.filter((p) => p.type === "Gift").length;
  $("#categoryStockingCount").textContent = state.purchases.filter((p) => p.type === "Stocking").length;

  syncFilterButtons();


  // ---------- Child cards ----------

  $("#peopleCards").innerHTML = state.people
    .map((person) => {
      const personPurchases = purchasesForRecipient(state.purchases, person.id);
      const personSummary = summarizePurchases(personPurchases);
      const spent = personSummary.purchasedSpend;
      const progress = budgetProgress(person.budget, spent);
      const percent = progress.percent;
      const over = progress.over;

      // Budget text is based on Purchased spend only. Overspending is stated in words.
      const footer = person.budget
        ? over
          ? `Over budget by ${money(-progress.remaining)} of ${money(person.budget)}`
          : `${money(progress.remaining)} left of ${money(person.budget)}`
        : `${itemLabel(personSummary.purchasedCount)} purchased`;

      const progressAttributes = person.budget
        ? `role="progressbar" aria-label="Budget used for ${esc(person.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(percent)}" aria-valuetext="${esc(footer)}"`
        : "";

      const wishlistLine = wishlistCardText(personSummary);

      return `
        <article class="person-card">
          <h3 class="person-name">${esc(person.name)}</h3>
          <span class="spent">${money(spent)}</span>
          <span class="visually-hidden" id="person-spent-${esc(person.id)}">Purchased ${money(spent)}.</span>

          <div class="progress" ${progressAttributes}>
            <i style="width:${percent}%"></i>
          </div>

          <small id="person-status-${esc(person.id)}">${footer}</small>
          ${wishlistLine ? `<small class="wishlist-line" id="person-wish-${esc(person.id)}">${esc(wishlistLine)}</small>` : ""}

          <button
            type="button"
            class="person-open"
            data-recipient-open="${esc(person.id)}"
            aria-label="View purchases for ${esc(person.name)}"
            aria-describedby="person-spent-${esc(person.id)} person-status-${esc(person.id)}${wishlistLine ? ` person-wish-${esc(person.id)}` : ""}"
          ></button>

          <span class="chevron" aria-hidden="true">›</span>
        </article>
      `;
    })
    .join("");


  // ---------- Purchase list ----------

  const sortedPurchases = [...shownPurchases].sort((a, b) =>
    b.date.localeCompare(a.date)
  );

  if (!sortedPurchases.length) {
    $("#purchaseList").innerHTML = `
      <div class="empty">
        <span aria-hidden="true">🎄</span>
        <br>
        <b>${esc(emptyStateText({ query: rawQuery, status: statusFilter, category: categoryFilter, anyInFilterBase }))}</b>
        ${state.purchases.length ? "" : "<br>Tap Add Item to start tracking."}
      </div>
    `;
  } else {
    $("#purchaseList").innerHTML = sortedPurchases
      .map(
        (purchase) => `
          <article class="purchase">

            <div>
              <h3>${esc(purchase.item)}</h3>

              <div class="meta">
                ${esc(recipientName(purchase.recipientId))}
                · ${esc(formatDate(purchase.date))}
                ${
                  purchase.store
                    ? `· ${esc(purchase.store)}`
                    : ""
                }
              </div>
            </div>

            <div class="price">
              ${priceHtml(purchase)}
            </div>

            <div>
              ${statusBadgeHtml(purchase)}
              <span class="badge">${esc(purchase.type)}</span>

              ${
                purchase.wrapped
                  ? '<span class="badge">Wrapped</span>'
                  : ""
              }
            </div>

            <div class="purchase-actions">
              ${completeButtonHtml(purchase, 'data-action="complete"')}
              <button type="button" data-action="edit" data-id="${esc(purchase.id)}" aria-label="Edit ${esc(purchase.item)}">
                Edit
              </button>

              <button type="button" data-action="delete" data-id="${esc(purchase.id)}" aria-label="Delete ${esc(purchase.item)}">
                Delete
              </button>
            </div>

          </article>
        `
      )
      .join("");
  }

  updateChildSelect();

  renderRecipientDetail();
}


// Search status and Clear button. The text is UI state only and is never saved.
function updateSearchStatus(rawQuery, matchCount, anyInFilterBase) {
  $("#clearSearchBtn").hidden = rawQuery === "";

  $("#searchStatus").textContent = resultsStatusText({
    query: rawQuery,
    status: statusFilter,
    category: categoryFilter,
    count: matchCount,
    anyInFilterBase
  });
}

// Wishlist wording. A null price is never shown as $0. Explicit $0 estimates are real estimates.
function wishlistView(summary) {
  const count = summary.wishlistCount;
  const missing = summary.wishlistWithoutEstimate;

  if (count === 0) {
    return { value: "None yet", items: "No Wishlist items yet", missing: "" };
  }

  if (missing === count) {
    return { value: "No estimates yet", items: itemLabel(count), missing: "" };
  }

  return {
    value: money(summary.wishlistEstimate) + (missing ? "+" : ""),
    items: itemLabel(count),
    missing: missing ? `${missing} without estimate${missing === 1 ? "" : "s"}` : ""
  };
}

// One short line for a recipient card. Returns "" when there are no Wishlist items.
function wishlistCardText(summary) {
  if (summary.wishlistCount === 0) {
    return "";
  }

  const missing = summary.wishlistWithoutEstimate;
  const parts = [`Wishlist: ${itemLabel(summary.wishlistCount)}`];

  if (missing === summary.wishlistCount) {
    parts.push("no estimates yet");
  } else {
    parts.push(`~${money(summary.wishlistEstimate)} estimated`);

    if (missing) {
      parts.push(`${missing} without estimate${missing === 1 ? "" : "s"}`);
    }
  }

  return parts.join(" · ");
}

// Shows which Status and Category button is pressed. The selected state is also
// exposed through aria-pressed and a check mark, not color alone.
function syncFilterButtons() {
  document.querySelectorAll("[data-status-filter]").forEach((button) => {
    const selected = button.dataset.statusFilter === statusFilter;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });

  document.querySelectorAll("[data-category-filter]").forEach((button) => {
    const selected = button.dataset.categoryFilter === categoryFilter;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}


// ============================================================
// Child selector
// ============================================================

// The first option is a blank placeholder, so no recipient is selected by default.
function updateChildSelect() {
  const currentValue = $("#child").value;

  $("#child").innerHTML =
    `<option value="">Select child...</option>` +
    state.people
      .map(
        (person) =>
          `<option value="${esc(person.id)}">${esc(person.name)}</option>`
      )
      .join("");

  const optionExists = [...$("#child").options].some(
    (option) => option.value === currentValue
  );

  if (optionExists) {
    $("#child").value = currentValue;
  }
}


// ============================================================
// Dialog focus
// ============================================================

// Each dialog returns focus to the control that opened it. If that control was
// re-rendered (for example, a purchase's Edit button after Save), the matching
// button is found again. Otherwise the dialog's fallback control is used.
const dialogOpeners = new Map();

const DIALOG_FALLBACK_FOCUS = {
  purchaseDialog: "#addBtn",
  recipientDialog: "#manageBtn",
  peopleDialog: "#manageBtn",
  settingsDialog: "#settingsBtn",
  importDialog: "#importBtn"
};

function openDialog(dialog, opener, focusTarget) {
  dialogOpeners.set(dialog.id, opener);

  dialog.showModal();

  if (focusTarget) {
    focusTarget.focus();
  }
}

function focusTargetFor(opener) {
  if (!opener) {
    return null;
  }

  if (opener.isConnected) {
    return opener;
  }

  if (opener.dataset.recipientOpen) {
    return document.querySelector(
      `[data-recipient-open="${CSS.escape(opener.dataset.recipientOpen)}"]`
    );
  }

  if (opener.dataset.action) {
    return document.querySelector(
      `[data-action="${opener.dataset.action}"][data-id="${CSS.escape(opener.dataset.id)}"]`
    );
  }

  return null;
}

document.querySelectorAll("dialog").forEach((dialog) => {
  dialog.addEventListener("close", () => {
    const opener = dialogOpeners.get(dialog.id);

    dialogOpeners.delete(dialog.id);

    // The close event is asynchronous. If another dialog has opened since then, leave its focus alone.
    if (document.querySelector("dialog[open]")) {
      return;
    }

    const target = focusTargetFor(opener) || $(DIALOG_FALLBACK_FOCUS[dialog.id]);

    if (target) {
      target.focus();
    }
  });
});


// ============================================================
// Recipient detail
// ============================================================

function itemLabel(count) {
  return `${count} item${count === 1 ? "" : "s"}`;
}

function openRecipientDetail(recipientId, opener) {
  if (!state.people.some((person) => person.id === recipientId)) {
    toast("That recipient no longer exists.");
    return;
  }

  detailState = {
    recipientId,
    statusFilter: "all",
    categoryFilter: "all",
    opener,
    resumeAfterEdit: false
  };

  renderRecipientDetail();

  openDialog($("#recipientDialog"), opener, $("#recipientTitle"));
}

function purchaseItemHtml(purchase) {
  return `
    <li class="detail-item">
      <div>
        <h4>${esc(purchase.item)}</h4>

        <div class="meta">
          ${esc(formatDate(purchase.date))}
          ${purchase.store ? `· ${esc(purchase.store)}` : ""}
          ${statusBadgeHtml(purchase)}
          ${purchase.wrapped ? '· <span class="badge">Wrapped</span>' : ""}
        </div>
      </div>

      <div class="price">${priceHtml(purchase)}</div>

      <div class="purchase-actions">
        ${completeButtonHtml(purchase, 'data-detail-action="complete"')}
        <button type="button" data-detail-action="edit" data-id="${esc(purchase.id)}" aria-label="Edit ${esc(purchase.item)}">
          Edit
        </button>

        <button type="button" data-detail-action="delete" data-id="${esc(purchase.id)}" aria-label="Delete ${esc(purchase.item)}">
          Delete
        </button>
      </div>
    </li>
  `;
}

function detailSectionHtml(status, category, items) {
  const summary = summarizePurchases(items);
  const view = wishlistView(summary);
  const type = `${status}-${category}`;
  const label = `${STATUS_LABELS[status]} ${CATEGORY_LABELS[category].toLowerCase()}`;

  const heading =
    status === STATUS_PURCHASED
      ? `${label} • ${money(summary.purchasedSpend)} • ${itemLabel(items.length)}`
      : `${label} • ${view.value === "No estimates yet" ? view.value : `${view.value} estimate`} • ${itemLabel(items.length)}${view.missing ? ` • ${view.missing}` : ""}`;

  const body = `<ul class="detail-list">${[...items]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(purchaseItemHtml)
    .join("")}</ul>`;

  return `
    <section class="detail-section" aria-labelledby="detail-${type}-heading">
      <h3 id="detail-${type}-heading">${heading}</h3>
      ${body}
    </section>
  `;
}

function renderRecipientDetail() {
  if (!detailState) {
    return;
  }

  const person = state.people.find(
    (item) => item.id === detailState.recipientId
  );

  if (!person) {
    detailState = null;
    $("#recipientDialog").close();
    toast("That recipient was removed.");
    return;
  }

  const { statusFilter, categoryFilter } = detailState;

  // Only this recipient's purchases are used, matched by recipientId.
  const mine = purchasesForRecipient(state.purchases, person.id);
  const summary = summarizePurchases(mine);
  const wishlist = wishlistView(summary);

  $("#recipientTitle").textContent = person.name;
  $("#recipientTotal").textContent = money(summary.purchasedSpend);
  $("#recipientPurchasedCount").textContent = itemLabel(summary.purchasedCount);
  $("#recipientWishlistEstimate").textContent = wishlist.value;
  $("#recipientWishlistDetail").textContent = [wishlist.items, wishlist.missing].filter(Boolean).join(" · ");
  $("#recipientGiftTotal").textContent = money(summary.purchasedGiftSpend);
  $("#recipientGiftCount").textContent = itemLabel(summary.purchasedGiftCount);
  $("#recipientStockingTotal").textContent = money(summary.purchasedStockingSpend);
  $("#recipientStockingCount").textContent = itemLabel(summary.purchasedStockingCount);

  $("#detailStatusAllCount").textContent = mine.length;
  $("#detailStatusWishlistCount").textContent = summary.wishlistCount;
  $("#detailStatusPurchasedCount").textContent = summary.purchasedCount;
  $("#detailCategoryAllCount").textContent = mine.length;
  $("#detailCategoryGiftCount").textContent = mine.filter((p) => p.type === "Gift").length;
  $("#detailCategoryStockingCount").textContent = mine.filter((p) => p.type === "Stocking").length;

  syncDetailFilterButtons();

  if (mine.length === 0) {
    $("#recipientPurchases").innerHTML = `
      <p class="empty-note">
        No purchases for ${esc(person.name)} yet. Use Add Item on the main screen to add one.
      </p>
    `;

    return;
  }

  const visible = filterPurchases(mine, {
    status: statusFilter,
    category: categoryFilter,
    recipientNameOf: () => person.name
  });

  if (!visible.length) {
    $("#recipientPurchases").innerHTML = `
      <p class="empty-note">${esc(emptyStateText({ status: statusFilter, category: categoryFilter, anyInFilterBase: false }))}.</p>
    `;

    return;
  }

  // Purchased comes first, then Wishlist. Each status is split into Gifts and Stocking.
  // Groups with no items are left out.
  const sections = [];

  for (const status of [STATUS_PURCHASED, STATUS_WISHLIST]) {
    for (const category of ["Gift", "Stocking"]) {
      if ((statusFilter !== "all" && statusFilter !== status) || (categoryFilter !== "all" && categoryFilter !== category)) {
        continue;
      }

      const items = visible.filter((purchase) => purchase.status === status && purchase.type === category);

      if (items.length) {
        sections.push(detailSectionHtml(status, category, items));
      }
    }
  }

  $("#recipientPurchases").innerHTML = sections.join("");
}

// Shows which Status and Category button is pressed in the recipient detail view.
function syncDetailFilterButtons() {
  document.querySelectorAll("[data-detail-status]").forEach((button) => {
    const selected = button.dataset.detailStatus === detailState.statusFilter;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });

  document.querySelectorAll("[data-detail-category]").forEach((button) => {
    const selected = button.dataset.detailCategory === detailState.categoryFilter;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function closeRecipientDetail() {
  $("#recipientDialog").close();
}

// Editing reuses the purchase form. The detail view closes while the form is open
// and reopens for the same recipient afterwards.
function editFromDetail(id, opener, options) {
  if (!state.purchases.some((purchase) => purchase.id === id)) {
    return;
  }

  detailState.resumeAfterEdit = true;

  closeRecipientDetail();

  editPurchase(id, opener, options);
}

$("#peopleCards").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-recipient-open]");

  if (button) {
    openRecipientDetail(button.dataset.recipientOpen, button);
  }
});

$("#recipientDialog").addEventListener("click", (event) => {
  const statusChip = event.target.closest("[data-detail-status]");

  if (statusChip && detailState) {
    detailState.statusFilter = statusChip.dataset.detailStatus;
    renderRecipientDetail();
    return;
  }

  const categoryChip = event.target.closest("[data-detail-category]");

  if (categoryChip && detailState) {
    detailState.categoryFilter = categoryChip.dataset.detailCategory;
    renderRecipientDetail();
    return;
  }

  const button = event.target.closest("button[data-detail-action]");

  if (!button || !detailState) {
    return;
  }

  if (button.dataset.detailAction === "edit") {
    editFromDetail(button.dataset.id, button);
  } else if (button.dataset.detailAction === "complete") {
    editFromDetail(button.dataset.id, button, { markPurchased: true });
  } else {
    deletePurchase(button.dataset.id);

    // The deleted row's button is gone after re-render, so focus moves to the heading.
    if (!button.isConnected) {
      $("#recipientTitle").focus();
    }
  }
});

$("#purchaseDialog").addEventListener("close", () => {
  if (!detailState || !detailState.resumeAfterEdit) {
    return;
  }

  detailState.resumeAfterEdit = false;

  renderRecipientDetail();

  if (detailState) {
    openDialog($("#recipientDialog"), detailState.opener, $("#recipientTitle"));
  }
});

$("#recipientDialog").addEventListener("close", () => {
  const dialog = $("#recipientDialog");

  // A close event can arrive after the detail view has reopened, so check the current state.
  if (!dialog.open && detailState && !detailState.resumeAfterEdit) {
    detailState = null;
  }
});


// ============================================================
// Add / edit / cancel / save purchases
// ============================================================

function openAdd() {

  const form = $("#purchaseForm");

  form.reset();

  $("#editId").value = "";

  $("#formTitle").textContent = "Add Item";

  $("#saveBtn").textContent = "Save Item";

  $("#dateBought").value = localDateString();

  updateChildSelect();

  // Add Item never inherits a recipient from the list, search, or filters.
  $("#child").value = "";

  updateFormForStatus();

  openDialog($("#purchaseDialog"), $("#addBtn"), $("#item"));
}

document.querySelectorAll('input[name="status"]').forEach((radio) => {
  radio.addEventListener("change", updateFormForStatus);
});

updateFormForStatus();


// Open Add Purchase

$("#addBtn").addEventListener("click", () => {
  openAdd();
});


// Close any dialog from a button marked data-close-dialog.
// These buttons are type="button", so they never submit a form.

document.querySelectorAll("[data-close-dialog]").forEach((button) => {
  button.addEventListener("click", () => {
    button.closest("dialog").close();
  });
});


// Edit or delete from the purchase list (event delegation)

$("#purchaseList").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");

  if (!button) {
    return;
  }

  if (button.dataset.action === "edit") {
    editPurchase(button.dataset.id, button);
  } else if (button.dataset.action === "complete") {
    editPurchase(button.dataset.id, button, { markPurchased: true });
  } else if (button.dataset.action === "delete") {
    deletePurchase(button.dataset.id);
  }
});


// Edit an existing purchase

// Opens the Add/Edit form for a purchase. markPurchased opens it as a completion:
// the status becomes Purchased, and Price becomes required.
window.editPurchase = (id, opener = null, { markPurchased = false } = {}) => {

  const purchase =
    state.purchases.find(
      (item) => item.id === id
    );

  if (!purchase) {
    return;
  }

  const status = markPurchased ? STATUS_PURCHASED : purchase.status;

  $("#formTitle").textContent = markPurchased
    ? "Mark as purchased"
    : "Edit Item";

  $("#saveBtn").textContent = markPurchased
    ? "Save as purchased"
    : "Save Changes";

  $("#editId").value =
    purchase.id;

  $("#dateBought").value =
    purchase.date;

  $("#item").value =
    purchase.item;

  $("#price").value =
    purchase.price === null ? "" : purchase.price;

  updateChildSelect();

  $("#child").value =
    purchase.recipientId;

  $("#type").value =
    purchase.type;

  $("#store").value =
    purchase.store || "";

  setSelectedStatus(status);

  $("#wrapped").checked =
    Boolean(purchase.wrapped);

  updateFormForStatus();

  openDialog($("#purchaseDialog"), opener, $("#item"));
};



// Delete purchase

window.deletePurchase = (id) => {

  const shouldDelete =
    confirm("Delete this purchase?");

  if (!shouldDelete) {
    return;
  }


  state.purchases =
    state.purchases.filter(
      (purchase) =>
        purchase.id !== id
    );


  save();
};


// Save purchase

$("#purchaseForm").addEventListener("submit", (event) => {
  event.preventDefault();

  const editedId = $("#editId").value;
  const existing = state.purchases.find((item) => item.id === editedId);
  const status = selectedStatus();
  const price = parseFormPrice(status, $("#price").value);

  if (price.error) {
    alert(price.error);
    return;
  }

  // Moving a purchase back to Wishlist removes it from spending, so it is confirmed first.
  if (existing && existing.status === STATUS_PURCHASED && status === STATUS_WISHLIST) {
    const confirmed = confirm(
      "Move this item back to Wishlist? It will no longer count toward spending. Its price will be kept as an estimate."
    );

    if (!confirmed) {
      return;
    }
  }

  const purchase = {
    id: editedId || crypto.randomUUID(),
    date: $("#dateBought").value,
    item: $("#item").value.trim(),
    price: price.value,
    recipientId: $("#child").value,
    type: $("#type").value,
    store: $("#store").value.trim(),
    wrapped: status === STATUS_WISHLIST ? false : $("#wrapped").checked,
    status
  };

  const problem = validateV4Purchase(purchase);

  if (problem) {
    alert(`This item could not be saved: ${problem}.`);
    return;
  }

  const existingIndex = state.purchases.findIndex(
    (item) => item.id === purchase.id
  );

  if (existingIndex >= 0) {
    state.purchases[existingIndex] = purchase;
  } else {
    state.purchases.push(purchase);
  }

  save();
  $("#purchaseDialog").close();
  toast("Item saved");
});


// ============================================================
// Search and filters
// ============================================================

$("#search").oninput = render;

$("#clearSearchBtn").addEventListener("click", () => {
  $("#search").value = "";
  render();
  $("#search").focus();
});

$("#statusFilters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-status-filter]");

  if (button) {
    statusFilter = button.dataset.statusFilter;
    render();
  }
});

$("#categoryFilters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-category-filter]");

  if (button) {
    categoryFilter = button.dataset.categoryFilter;
    render();
  }
});


// ============================================================
// Excel / CSV import
// ============================================================

$("#importBtn").onclick = () => {
  $("#fileInput").click();
};


$("#fileInput").onchange = async (event) => {
  const input = event.target;
  const file = input.files[0];

  if (!file) return;

  pendingImport = [];

  $("#confirmImport").disabled = true;

  $("#importPreview").innerHTML = "";

  setImportStatus([`Reading ${file.name}…`]);

  openDialog($("#importDialog"), $("#importBtn"), null);

  try {
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      throw new ImportError(
        `This file is larger than ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB. Split it into smaller files.`
      );
    }

    const rows = await readSpreadsheetRows(file);

    pendingImport = usableSpreadsheetRows(rows).map(normalizeRow);

    showImportPreview();
  } catch (error) {
    setImportStatus([
      error instanceof ImportError
        ? error.message
        : "The file could not be read. Check that it is a CSV, XLS, or XLSX file."
    ]);

    $("#confirmImport").disabled = true;
  } finally {
    // Lets the same file be selected again after a failure or a cancel.
    input.value = "";
  }
};


// Reads CSV text or the first sheet of an Excel workbook. Values stay typed
// (numbers, text) so prices and Excel dates can be validated exactly.
async function readSpreadsheetRows(file) {
  if (file.name.toLowerCase().endsWith(".csv")) {
    return parseCSV(await file.text());
  }

  if (!window.XLSX) {
    throw new ImportError(
      "The Excel reader could not load. Connect to the internet and refresh to import XLS or XLSX files. CSV import works without it."
    );
  }

  const workbook = XLSX.read(await file.arrayBuffer(), {
    type: "array",
    cellDates: false
  });

  const sheetName = workbook.SheetNames[0];

  if (!sheetName) {
    throw new ImportError("The workbook has no sheets.");
  }

  return XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
    defval: "",
    raw: true
  });
}


// Columns the import needs. Any one alias in each group is enough.
const REQUIRED_COLUMNS = [
  { label: "Date bought", aliases: ["datebought", "date", "purchasedate"] },
  { label: "Item", aliases: ["item", "gift", "description"] },
  { label: "Price", aliases: ["price", "cost", "amount"] },
  { label: "Child Name", aliases: ["childname", "child", "person", "recipient"] },
  { label: "Gift or Stocking", aliases: ["giftorstocking", "type", "category"] }
];

// Drops blank rows, then rejects files with no data, too many rows, or missing columns.
function usableSpreadsheetRows(rows) {
  const dataRows = rows.filter(
    (row) => !Object.values(row).every((value) => isBlank(value))
  );

  if (!dataRows.length) {
    throw new ImportError("The first sheet has no data rows.");
  }

  if (dataRows.length > MAX_SPREADSHEET_ROWS) {
    throw new ImportError(
      `This file has ${dataRows.length} rows. The limit is ${MAX_SPREADSHEET_ROWS} rows per import. Split the file and import the parts separately.`
    );
  }

  const headers = new Set(Object.keys(dataRows[0]).map(normalizeKey));

  const missing = REQUIRED_COLUMNS.filter(
    (column) => !column.aliases.some((alias) => headers.has(alias))
  ).map((column) => column.label);

  if (missing.length) {
    throw new ImportError(
      `Missing required column(s): ${missing.join(", ")}. Check the header names listed above.`
    );
  }

  return dataRows;
}


function isBlank(value) {
  return value === undefined || value === null || String(value).trim() === "";
}


function setImportStatus(lines) {
  $("#importStatus").replaceChildren(
    ...lines.map((line) => {
      const paragraph = document.createElement("p");

      paragraph.textContent = line;

      return paragraph;
    })
  );
}



function normalizeKey(key) {
  return String(key)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}


// Status values accepted in an import. Case and extra spaces are ignored. No other aliases.
const IMPORT_STATUS_BY_TEXT = new Map([
  ["wishlist", STATUS_WISHLIST],
  ["wish list", STATUS_WISHLIST],
  ["purchased", STATUS_PURCHASED],
  ["bought", STATUS_PURCHASED]
]);

// Returns the status for a Status cell, or null when it is not an accepted value.
function importStatus(value) {
  const key = cleanText(value).toLowerCase().replace(/\s+/g, " ");

  return IMPORT_STATUS_BY_TEXT.get(key) ?? null;
}

// Shortens user text shown in a preview message, so a long cell cannot flood the table.
function previewText(value) {
  const text = cleanText(value);

  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

// Wrapped is read from a Wrapped column only for Wishlist rows, where it is repaired.
function requestsWrapped(value) {
  if (value === true || value === 1) {
    return true;
  }

  return ["true", "yes", "y", "1"].includes(cleanText(value).toLowerCase());
}


// Validates one spreadsheet row. Each row stands alone: a bad row never
// affects the others and never creates a recipient.
function normalizeRow(row) {
  // Prototype-free object, so header names cannot reach Object.prototype.
  const fields = Object.create(null);

  Object.keys(row).forEach((key) => {
    fields[normalizeKey(key)] = row[key];
  });

  const pick = (...aliases) => {
    const alias = aliases.find((name) => fields[name] !== undefined);

    return alias === undefined ? undefined : fields[alias];
  };

  const reasons = [];

  const dateValue = pick("datebought", "date", "purchasedate");
  const date = parseCalendarDate(dateValue);

  if (!date) {
    reasons.push(isBlank(dateValue) ? "Missing date" : "Invalid date");
  }

  const item = cleanText(pick("item", "gift", "description"));

  if (!item) {
    reasons.push("Missing item");
  }

  // A file without a Status column is a legacy import, so every row is Purchased.
  // A Status column that is present must have an accepted value in every row.
  const statusCell = fields.status;
  const status = statusCell === undefined ? STATUS_PURCHASED : importStatus(statusCell);

  if (status === null) {
    reasons.push(
      isBlank(statusCell)
        ? "Status is required when the Status column is present"
        : `Unknown Status "${previewText(statusCell)}". Use Wishlist or Purchased.`
    );
  }

  const warnings = [];

  // Wishlist price: a blank cell means no estimate. Purchased price is always required.
  const priceCell = pick("price", "cost", "amount");
  let price;

  if (status === STATUS_WISHLIST && isBlank(priceCell)) {
    price = { value: null };
  } else {
    price = parsePrice(priceCell);

    if (price.error) {
      reasons.push(price.error);
    }
  }

  // Wishlist items are never wrapped. A true value is repaired, with a warning, not rejected.
  if (status === STATUS_WISHLIST && requestsWrapped(pick("wrapped"))) {
    warnings.push("Wishlist items cannot be wrapped; Wrapped was changed to No.");
  }

  let child = cleanText(pick("childname", "child", "person", "recipient"));

  if (!child) {
    reasons.push("Missing recipient");
  }

  const typeValue = pick("giftorstocking", "type", "category");
  const type = normalizeType(typeValue);

  // Legacy rule: a row with "Gift" as both recipient and type goes to Unassigned.
  if (/^gift$/i.test(child) && /^gift$/i.test(cleanText(typeValue))) {
    child = "Unassigned";
  }

  if (!type) {
    reasons.push(
      isBlank(typeValue) ? "Missing Gift/Stocking type" : "Invalid Gift/Stocking type"
    );
  }

  return {
    id: newId(),

    valid: reasons.length === 0,
    reasons,
    warnings,

    dateText: isBlank(dateValue) ? "" : String(dateValue).trim(),
    date: date ?? "",
    item,
    price: price.value ?? null,
    child,
    type: type ?? "",
    status,

    store: cleanText(pick("store")),

    // Purchased rows keep the importer's existing behavior. Wishlist rows are never wrapped.
    wrapped: false
  };
}



// ============================================================
// CSV parsing
// ============================================================

function parseCSV(text) {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter(Boolean);


  function parseLine(line) {
    const values = [];

    let current = "";
    let quoted = false;

    for (let index = 0; index < line.length; index++) {
      const character = line[index];

      if (
        character === '"' &&
        quoted &&
        line[index + 1] === '"'
      ) {
        current += '"';
        index++;
      } else if (character === '"') {
        quoted = !quoted;
      } else if (character === "," && !quoted) {
        values.push(current);
        current = "";
      } else {
        current += character;
      }
    }

    values.push(current);

    return values;
  }


  if (!lines.length) {
    return [];
  }

  const headers = parseLine(lines.shift());

  return lines.map((line) => {
    const values = parseLine(line);

    return Object.fromEntries(
      values.map((value, index) => [
        headers[index] || `Column${index + 1}`,
        value
      ])
    );
  });
}


// ============================================================
// Import preview
// ============================================================

// Price text for the preview. Wishlist shows the estimate or "No estimate", never $0.00 for a blank.
function importPriceText(row) {
  if (row.price === null) {
    return row.status === STATUS_WISHLIST ? "No estimate" : "";
  }

  return row.status === STATUS_WISHLIST ? `${money(row.price)} estimate` : money(row.price);
}

// Errors and warnings are labelled separately. A warning never blocks a valid row.
function importProblemText(row) {
  return [
    ...row.reasons.map((reason) => `Error: ${reason}`),
    ...(row.warnings || []).map((warning) => `Warning: ${warning}`)
  ].join("; ");
}

function showImportPreview() {
  const rows = pendingImport;

  const validRows = rows.filter((row) => row.valid);

  const invalidCount = rows.length - validRows.length;

  // Recipients that the import would create, listed once each.
  const knownNames = new Set(
    state.people.map((person) => person.name.toLowerCase())
  );

  const newRecipients = [];

  validRows.forEach((row) => {
    const key = row.child.toLowerCase();

    if (!knownNames.has(key)) {
      knownNames.add(key);
      newRecipients.push(row.child);
    }
  });

  const warnedCount = validRows.filter((row) => (row.warnings || []).length).length;

  const lines = [
    `${validRows.length} valid row(s) will be imported. ${invalidCount} row(s) will be skipped and are marked in the Problem column.`,
    newRecipients.length
      ? `${newRecipients.length} new recipient(s) will be created with a ${money(IMPORTED_RECIPIENT_BUDGET)} budget: ${newRecipients.join(", ")}.`
      : "No new recipients will be created.",
    "Existing purchases will remain.",
    "Importing the same spreadsheet again adds its rows again and may create duplicate purchases. Duplicate detection is not available yet."
  ];

  if (warnedCount) {
    lines.push(`${warnedCount} Wishlist row(s) had Wrapped set to Yes. It will be saved as No.`);
  }

  if (rows.length > 100) {
    lines.push(`Showing the first 100 of ${rows.length} rows.`);
  }

  setImportStatus(lines);

  $("#importPreview").innerHTML = `
    <table>

      <thead>
        <tr>
          <th>Date</th>
          <th>Item</th>
          <th>Price</th>
          <th>Recipient</th>
          <th>Type</th>
          <th>Status</th>
          <th>Problem</th>
        </tr>
      </thead>

      <tbody>

        ${rows
          .slice(0, 100)
          .map(
            (row) => `
              <tr class="${row.valid ? "" : "bad"}">

                <td>${esc(row.valid ? formatDate(row.date) : row.dateText || "Missing")}</td>

                <td>${esc(row.item || "Missing")}</td>

                <td>${esc(importPriceText(row))}</td>

                <td>${esc(row.child || "Missing")}</td>

                <td>${esc(row.type || "Missing")}</td>

                <td>${esc(row.status ? STATUS_LABELS[row.status] : "Invalid")}</td>

                <td>${esc(importProblemText(row))}</td>

              </tr>
            `
          )
          .join("")}

      </tbody>

    </table>
  `;

  $("#confirmImport").disabled = !validRows.length;
}



// Returns the recipient with this name (ignoring case) from the list, or adds one.
// The existing spelling is kept, so "emma" links to "Emma".

function findOrAddRecipient(people, name) {
  const wanted = name.toLowerCase();

  const existing = people.find(
    (person) => person.name.toLowerCase() === wanted
  );

  if (existing) {
    return existing;
  }

  const person = {
    id: newId(),
    name,
    budget: IMPORTED_RECIPIENT_BUDGET
  };

  people.push(person);

  return person;
}


// Canonical V4 purchase for an imported row. Only the stored fields are kept.
function importedPurchase(row, recipientId) {
  return {
    id: row.id,
    date: row.date,
    item: row.item,
    price: row.price,
    recipientId,
    type: row.type,
    store: row.store,
    wrapped: row.wrapped,
    status: row.status
  };
}


$("#confirmImport").onclick = () => {
  const validRows = pendingImport.filter((row) => row.valid);

  if (!validRows.length) {
    return;
  }

  // Build the new state on a copy. Nothing changes unless the save succeeds.
  const next = JSON.parse(JSON.stringify(state));

  const purchases = validRows.map((row) =>
    importedPurchase(row, findOrAddRecipient(next.people, row.child).id)
  );

  // Every canonical record passes the strict V4 validator. A failure cancels the import.
  const problem = purchases.map((purchase) => validateV4Purchase(purchase)).find(Boolean);

  if (problem) {
    alert(`The import was cancelled because a row is not valid: ${problem}. Nothing was imported.`);
    return;
  }

  next.purchases.push(...purchases);

  if (!writeStoredState(next)) {
    alert("The rows could not be saved to this browser. Nothing was imported.");
    return;
  }

  state = next;
  pendingImport = [];

  render();

  $("#importDialog").close();

  toast(`${purchases.length} row(s) imported`);
};



// ============================================================
// Manage children
// ============================================================

function renderPeopleEditor() {
  const container = $("#peopleEditor");

  container.innerHTML = "";

  state.people.forEach((person) => {
    addPersonRow(person.name, person.budget, person.id);
  });
}


function addPersonRow(name = "", budget = 300, id = "") {
  const row =
    $("#personRowTemplate").content.cloneNode(true);

  const personRow = row.querySelector(".person-row");

  personRow.dataset.id = id;

  row.querySelector(".person-name").value = name;

  row.querySelector(".person-budget").value =
    budget;

  const label = name || "new child";

  row.querySelector(".remove-person").setAttribute("aria-label", `Remove ${label}`);

  row.querySelector(".person-budget").setAttribute("aria-label", `Budget for ${label}`);

  row.querySelector(".remove-person").onclick = (event) => {
    event.target
      .closest(".person-row")
      .remove();
  };

  $("#peopleEditor").append(row);
}


$("#manageBtn").onclick = () => {
  renderPeopleEditor();

  openDialog(
    $("#peopleDialog"),
    $("#manageBtn"),
    $("#peopleEditor .person-name") || $("#addPerson")
  );
};


$("#addPerson").onclick = () => {
  addPersonRow();
};


$("#peopleForm").onsubmit = (event) => {
  event.preventDefault();

  const people = [
    ...document.querySelectorAll(".person-row")
  ]
    .map((row) => ({
      id: row.dataset.id || newId(),

      name: row
        .querySelector(".person-name")
        .value.trim(),

      budget:
        Number(
          row.querySelector(".person-budget").value
        ) || 0
    }))
    .filter((person) => person.name);

  // Purchases of removed recipients move to Unassigned, so none are lost.
  const keptIds = new Set(people.map((person) => person.id));

  const orphaned = state.purchases.filter(
    (purchase) => !keptIds.has(purchase.recipientId)
  );

  if (orphaned.length || !people.length) {
    let fallback = people.find(
      (person) => person.name.toLowerCase() === "unassigned"
    );

    if (!fallback) {
      fallback = { id: newId(), name: "Unassigned", budget: 0 };
      people.push(fallback);
    }

    orphaned.forEach((purchase) => {
      purchase.recipientId = fallback.id;
    });
  }

  state.people = people;

  save();

  $("#peopleDialog").close();

  if (orphaned.length) {
    toast(`${orphaned.length} purchase(s) moved to Unassigned`);
  }
};


// ============================================================
// Settings and backup
// ============================================================

$("#settingsBtn").onclick = () => {
  openDialog($("#settingsDialog"), $("#settingsBtn"), $("#exportBtn"));
};


// ------------------------------------------------------------
// Export backup
// ------------------------------------------------------------

// Serializes only the stored V4 state: schemaVersion, people, and purchases.
function exportBackupText() {
  return JSON.stringify(state, null, 2);
}

$("#exportBtn").onclick = () => {
  const backup = exportBackupText();

  const blob = new Blob([backup], {
    type: "application/json"
  });

  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;
  link.download = "christmas-gift-tracker-backup.json";

  link.click();

  URL.revokeObjectURL(url);

  toast("Backup exported");
};


// ------------------------------------------------------------
// Import backup
// ------------------------------------------------------------

$("#importBackupBtn").onclick = () => {
  $("#backupFileInput").click();
};


$("#backupFileInput").addEventListener("change", async (event) => {
  const input = event.target;
  const file = input.files[0];

  if (!file) {
    return;
  }

  try {
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      throw new ImportError(
        `This backup is larger than ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB and cannot be imported.`
      );
    }

    let backup;

    try {
      backup = JSON.parse(await file.text());
    } catch (error) {
      throw new ImportError(
        "This file is not valid JSON, so it is not a Gift Tracker backup."
      );
    }

    // Validation and migration run before anything is shown or changed.
    const result = migrateState(backup);

    if (!result.ok) {
      throw new ImportError(
        `This is not a valid Gift Tracker backup: ${result.reason}.`
      );
    }

    // Nothing has changed yet. The user must confirm the summary.
    if (!confirm(backupSummaryText(result))) {
      return;
    }

    const replaced = replaceWithBackup(result);

    if (!replaced.ok) {
      throw new ImportError(replaced.message);
    }

    render();

    $("#settingsDialog").close();

    toast(
      `Backup imported: ${state.people.length} recipients, ${state.purchases.length} purchases.`
    );

    if (result.summary.issues.length) {
      alert(
        "Backup imported with notes:\n\n" +
          describeSummary(result.summary).join("\n")
      );
    }
  } catch (error) {
    alert(
      error instanceof ImportError
        ? error.message
        : "The backup could not be read. Check that the file is a Gift Tracker JSON backup."
    );
  } finally {
    // Lets the same file be selected again after a cancel or failure.
    input.value = "";
  }
});


// Replaces the active state with a validated backup. Order: copy the current raw value to a
// recovery record, verify it, then write the replacement. If the recovery copy cannot be
// verified, nothing is written. If the write fails, the previous state is restored in memory.
function replaceWithBackup(result) {
  const current = localStorage.getItem(KEY);

  if (current !== null && !preserveRawValue(current, "before-backup-import")) {
    return {
      ok: false,
      message:
        "A recovery copy of the current data could not be saved, so the import was cancelled. Nothing was changed."
    };
  }

  const previous = state;

  state = result.state;

  if (!writeStoredState(state)) {
    state = previous;

    return {
      ok: false,
      message:
        "The backup could not be saved in this browser, so nothing was changed. Free up browser storage and try again."
    };
  }

  return { ok: true };
}


// Text for the confirmation dialog. Lists counts and record numbers only, never record contents.
function backupSummaryText(result) {
  const summary = result.summary;

  const lines = [
    "Import this backup?",
    "",
    result.wasCurrent
      ? `Schema version: ${SCHEMA_VERSION} (current format)`
      : `Schema version: ${result.sourceVersion} (older format, will be converted to version ${SCHEMA_VERSION})`,
    `Recipients: ${result.state.people.length}`,
    `Purchases: ${result.state.purchases.length}`,
    `Repaired records: ${summary.repaired}`,
    `Skipped records: ${summary.skipped}`,
    `Purchases assigned to Unassigned: ${summary.assigned}`
  ];

  const details = summary.issues.slice(0, 5);

  if (details.length) {
    lines.push("", "Details:");

    details.forEach((issue) => {
      lines.push(`- ${issue.kind} ${issue.number}: ${issue.reason}`);
    });

    if (summary.issues.length > 5) {
      lines.push(`...and ${summary.issues.length - 5} more.`);
    }
  }

  lines.push(
    "",
    "This will replace the information currently stored on this device. A copy of the current data is kept first."
  );

  return lines.join("\n");
}



// ------------------------------------------------------------
// Clear purchases
// ------------------------------------------------------------

$("#clearBtn").onclick = () => {

  const shouldClear = confirm(
    "Clear every purchase? This cannot be undone."
  );

  if (!shouldClear) {
    return;
  }


  state.purchases = [];

  save();

  $("#settingsDialog").close();

  toast("Purchases cleared");
};

// ============================================================
// Toast notifications
// ============================================================

function toast(message) {
  const notification =
    document.createElement("div");

  notification.className = "toast";

  notification.setAttribute("aria-hidden", "true");

  notification.textContent = message;

  // The visible toast is hidden from assistive technology. This live region announces it.
  $("#announcer").textContent = message;

  document.body.append(notification);

  setTimeout(() => {
    notification.remove();
  }, 2200);
}


// ============================================================
// PWA service worker
// ============================================================

if ("serviceWorker" in navigator) {
  // Only a page that started under a controller needs reloading. On a first visit
  // the worker simply takes control, and the page is already the current version.
  const hadController = Boolean(navigator.serviceWorker.controller);

  let reloadRequested = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloadRequested) {
      return;
    }

    reloadRequested = true;

    reloadWhenIdle();
  });

  // A check runs at most once per interval. Without a limit, every time the app is
  // brought forward would send a request for sw.js.
  const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;

  let registration = null;
  let lastUpdateCheck = 0;

  function checkForUpdate() {
    if (!registration || Date.now() - lastUpdateCheck < UPDATE_CHECK_INTERVAL_MS) {
      return;
    }

    lastUpdateCheck = Date.now();

    // A failed check (for example, while offline) is not an error. The cached app keeps working.
    registration.update().catch(() => {});
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkForUpdate();
    }
  });

  navigator.serviceWorker
    .register("sw.js", { updateViaCache: "none" })
    .then((reg) => {
      registration = reg;
      lastUpdateCheck = Date.now();

      reg.update().catch(() => {});
    })
    .catch((error) => {
      console.error("Offline support is unavailable:", error.message);
    });
}


// Reloads once the new version is in control. Waits while a dialog is open so that
// unsaved form input is not lost. Stored purchase data is not affected by a reload.
function reloadWhenIdle() {
  if (document.querySelector("dialog[open]")) {
    setTimeout(reloadWhenIdle, 1000);
  } else {
    location.reload();
  }
}


// ---------- Initial render ----------

render();

if (startup.notice) {
  alert(startup.notice);
}