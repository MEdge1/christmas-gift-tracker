// ============================================================
// Christmas Gift Tracker
// Clean public version
// Purchase data is stored locally on the device.
// ============================================================

// ---------- Storage keys and schema ----------
// Storage key is unchanged from V2. See README "Data format".

const KEY = "christmasTrackerV2";
const SCHEMA_VERSION = 3;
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

  if (
    data.schemaVersion !== undefined &&
    data.schemaVersion !== SCHEMA_VERSION
  ) {
    return {
      ok: false,
      reason: `schemaVersion ${data.schemaVersion} is not supported`
    };
  }

  const wasCurrent = data.schemaVersion === SCHEMA_VERSION;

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
      if (wasCurrent || raw.id !== undefined) {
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

    const price = parsePrice(raw.price);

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
      if (wasCurrent || raw.id !== undefined) {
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

    const recipient = wasCurrent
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
      wrapped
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

  if (!preserveRawValue(raw, result.wasCurrent ? "repair" : "v2-migration")) {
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

let filter = "all";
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


// Totals for one recipient, derived only from the purchases passed in. Matches by
// recipientId, never by name.
function recipientSummary(purchases, recipientId) {
  const mine = purchases.filter((purchase) => purchase.recipientId === recipientId);
  const stocking = mine.filter((purchase) => purchase.type === "Stocking");
  const gifts = mine.filter((purchase) => purchase.type === "Gift");

  const sumPrices = (list) =>
    // Rounded to cents so floating-point drift does not show up in totals.
    Math.round(list.reduce((sum, purchase) => sum + Number(purchase.price), 0) * 100) / 100;

  return {
    total: sumPrices(mine),
    count: mine.length,
    stockingTotal: sumPrices(stocking),
    stockingCount: stocking.length,
    giftTotal: sumPrices(gifts),
    giftCount: gifts.length
  };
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
  const query = rawQuery.toLowerCase();

  const shownPurchases = state.purchases.filter((purchase) => {
    const matchesFilter =
      filter === "all" || purchase.type === filter;

    const searchableText =
      `${purchase.item} ${recipientName(purchase.recipientId)} ${purchase.store}`.toLowerCase();

    return matchesFilter && searchableText.includes(query);
  });

  updateSearchStatus(rawQuery, shownPurchases.length);

  const total = state.purchases.reduce(
    (sum, purchase) => sum + Number(purchase.price),
    0
  );

  $("#totalSpent").textContent = money(total);
  $("#purchaseCount").textContent = state.purchases.length;

  $("#allCount").textContent = state.purchases.length;

  $("#stockCount").textContent = state.purchases.filter(
    (purchase) => purchase.type === "Stocking"
  ).length;

  $("#giftCount").textContent = state.purchases.filter(
    (purchase) => purchase.type === "Gift"
  ).length;


  // ---------- Child cards ----------

  $("#peopleCards").innerHTML = state.people
    .map((person) => {
      const personPurchases = state.purchases.filter(
        (purchase) => purchase.recipientId === person.id
      );

      const spent = personPurchases.reduce(
        (sum, purchase) => sum + Number(purchase.price),
        0
      );

      const percent = person.budget
        ? Math.min(100, (spent / person.budget) * 100)
        : 0;

      // Overspending is stated in words, not only by the colour of the bar.
      const over = person.budget > 0 && spent > person.budget;

      const footer = person.budget
        ? over
          ? `Over budget by ${money(spent - person.budget)} of ${money(person.budget)}`
          : `${money(person.budget - spent)} left of ${money(person.budget)}`
        : `${personPurchases.length} items`;

      const progressAttributes = person.budget
        ? `role="progressbar" aria-label="Budget used for ${esc(person.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(percent)}" aria-valuetext="${esc(footer)}"`
        : "";

      return `
        <article class="person-card">
          <h3 class="person-name">${esc(person.name)}</h3>
          <span class="spent">${money(spent)}</span>

          <div class="progress" ${progressAttributes}>
            <i style="width:${percent}%"></i>
          </div>

          <small id="person-status-${esc(person.id)}">${footer}</small>

          <button
            type="button"
            class="person-open"
            data-recipient-open="${esc(person.id)}"
            aria-label="View purchases for ${esc(person.name)}"
            aria-describedby="person-status-${esc(person.id)}"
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
        <b>No matching purchases</b>
        <br>
        Tap Add purchase to start tracking.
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
              ${money(purchase.price)}
            </div>

            <div>
              <span class="badge">${esc(purchase.type)}</span>

              ${
                purchase.wrapped
                  ? '<span class="badge">Wrapped</span>'
                  : ""
              }
            </div>

            <div class="purchase-actions">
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
function updateSearchStatus(rawQuery, matchCount) {
  const text = rawQuery.trim();
  const status = $("#searchStatus");

  $("#clearSearchBtn").hidden = rawQuery === "";

  if (!text) {
    status.textContent = "";
    return;
  }

  status.textContent = matchCount
    ? `Search results for “${text}” · ${matchCount} ${matchCount === 1 ? "item" : "items"}`
    : `No items found for “${text}”`;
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
  scannerDialog: "#scanBarcodeBtn",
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
    filter: "all",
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
          ${purchase.wrapped ? '· <span class="badge">Wrapped</span>' : ""}
        </div>
      </div>

      <div class="price">${money(purchase.price)}</div>

      <div class="purchase-actions">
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

function purchaseSectionHtml(type, label, total, count, purchases) {
  const body = purchases.length
    ? `<ul class="detail-list">${[...purchases]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map(purchaseItemHtml)
        .join("")}</ul>`
    : `<p class="empty-note">No ${label} items for this recipient yet.</p>`;

  return `
    <section class="detail-section" aria-labelledby="detail-${type}-heading">
      <h3 id="detail-${type}-heading">${label} • ${money(total)} • ${itemLabel(count)}</h3>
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

  const summary = recipientSummary(state.purchases, person.id);

  $("#recipientTitle").textContent = person.name;
  $("#recipientTotal").textContent = money(summary.total);
  $("#detailAllTotal").textContent = money(summary.total);
  $("#detailAllCount").textContent = itemLabel(summary.count);
  $("#detailStockingTotal").textContent = money(summary.stockingTotal);
  $("#detailStockingCount").textContent = itemLabel(summary.stockingCount);
  $("#detailGiftTotal").textContent = money(summary.giftTotal);
  $("#detailGiftCount").textContent = itemLabel(summary.giftCount);

  // The selected category is shown by aria-pressed and a visible style, not colour alone.
  document.querySelectorAll("[data-detail-filter]").forEach((chip) => {
    const selected = chip.dataset.detailFilter === detailState.filter;

    chip.classList.toggle("active", selected);
    chip.setAttribute("aria-pressed", String(selected));
  });

  const mine = state.purchases.filter(
    (purchase) => purchase.recipientId === person.id
  );

  const showStocking = detailState.filter === "all" || detailState.filter === "Stocking";
  const showGifts = detailState.filter === "all" || detailState.filter === "Gift";

  if (summary.count === 0) {
    $("#recipientPurchases").innerHTML = `
      <p class="empty-note">
        No purchases for ${esc(person.name)} yet. Use Add purchase on the main screen to add one.
      </p>
    `;

    return;
  }

  $("#recipientPurchases").innerHTML = [
    showStocking &&
      purchaseSectionHtml(
        "Stocking",
        "Stocking",
        summary.stockingTotal,
        summary.stockingCount,
        mine.filter((purchase) => purchase.type === "Stocking")
      ),
    showGifts &&
      purchaseSectionHtml(
        "Gift",
        "Gifts",
        summary.giftTotal,
        summary.giftCount,
        mine.filter((purchase) => purchase.type === "Gift")
      )
  ]
    .filter(Boolean)
    .join("");
}

function closeRecipientDetail() {
  $("#recipientDialog").close();
}

// Editing reuses the purchase form. The detail view closes while the form is open
// and reopens for the same recipient afterwards.
function editFromDetail(id, opener) {
  if (!state.purchases.some((purchase) => purchase.id === id)) {
    return;
  }

  detailState.resumeAfterEdit = true;

  closeRecipientDetail();

  editPurchase(id, opener);
}

$("#peopleCards").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-recipient-open]");

  if (button) {
    openRecipientDetail(button.dataset.recipientOpen, button);
  }
});

$("#recipientDialog").addEventListener("click", (event) => {
  const chip = event.target.closest("[data-detail-filter]");

  if (chip && detailState) {
    detailState.filter = chip.dataset.detailFilter;
    renderRecipientDetail();
    return;
  }

  const button = event.target.closest("button[data-detail-action]");

  if (!button || !detailState) {
    return;
  }

  if (button.dataset.detailAction === "edit") {
    editFromDetail(button.dataset.id, button);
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

  $("#barcode").value = "";

  $("#formTitle").textContent = "Add purchase";

  $("#dateBought").value = localDateString();

  updateChildSelect();

  // Add Item never inherits a recipient from the list, search, or filters.
  $("#child").value = "";

  openDialog($("#purchaseDialog"), $("#addBtn"), $("#item"));
}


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
  } else if (button.dataset.action === "delete") {
    deletePurchase(button.dataset.id);
  }
});


// Edit an existing purchase

window.editPurchase = (id, opener = null) => {

  const purchase =
    state.purchases.find(
      (item) => item.id === id
    );

  if (!purchase) {
    return;
  }


  $("#formTitle").textContent =
    "Edit purchase";

  // Purchases saved before barcode support have no barcode. Nothing is migrated.
  $("#barcode").value = "";


  $("#editId").value =
    purchase.id;


  $("#dateBought").value =
    purchase.date;


  $("#item").value =
    purchase.item;


  $("#price").value =
    purchase.price;


  updateChildSelect();


  $("#child").value =
    purchase.recipientId;


  $("#type").value =
    purchase.type;


  $("#store").value =
    purchase.store || "";


  $("#wrapped").checked =
    Boolean(purchase.wrapped);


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

  const purchase = {
    id: $("#editId").value || crypto.randomUUID(),
    date: $("#dateBought").value,
    item: $("#item").value.trim(),
    price: Number($("#price").value),
    recipientId: $("#child").value,
    type: $("#type").value,
    store: $("#store").value.trim(),
    wrapped: $("#wrapped").checked
  };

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
  toast("Purchase saved");
});


// ============================================================
// Barcode scanner (V1)
// The barcode fills a temporary field in Add purchase. It is not part of the purchase,
// is not saved, and is not sent anywhere. Camera frames are never stored or uploaded.
// ============================================================

const BARCODE_FORMATS = ["upc_a", "upc_e", "ean_13", "ean_8", "code_128"];
const BARCODE_MAX_LENGTH = 32;
const BARCODE_SCAN_INTERVAL_MS = 250;

const SCANNER_MESSAGES = {
  starting: "Starting camera…",
  scanning: "Point the camera at the product barcode.",
  permissionDenied:
    "Camera access was denied. You can allow camera access in your browser settings or enter the barcode manually.",
  noCamera: "No camera was found on this device. You can enter the barcode manually.",
  unsupported:
    "Automatic barcode scanning isn't supported in this browser yet. Enter the barcode manually.",
  decoderUnavailable:
    "Automatic barcode scanning couldn't start on this device. Connect to the internet once and try again, or enter the barcode manually.",
  cameraError:
    "The camera could not be started. You can close this window and try again, or enter the barcode manually."
};

// Trims surrounding whitespace and keeps the text as typed, so leading zeroes stay.
// The value is never converted to a number. Returns { value } or { error }.
function normalizeBarcode(raw) {
  if (typeof raw !== "string") {
    return { error: "Enter a barcode number." };
  }

  const value = raw.trim();

  if (!value) {
    return { error: "Enter a barcode number." };
  }

  if (value.length > BARCODE_MAX_LENGTH) {
    return { error: `Barcode numbers can be up to ${BARCODE_MAX_LENGTH} characters.` };
  }

  if (!/^[\x21-\x7E]+$/.test(value)) {
    return { error: "Use letters and numbers only, with no spaces." };
  }

  return { value };
}

// Checked at runtime, never assumed.
function hasBarcodeDetector(scope = globalThis) {
  return "BarcodeDetector" in scope;
}

// Keeps only the preferred formats that the browser reports as supported.
function pickBarcodeFormats(supported) {
  return BARCODE_FORMATS.filter((format) => supported.includes(format));
}

// Maps a camera error to a message key. Raw error details are never shown to the user.
function cameraErrorKind(error) {
  const name = error && error.name;

  if (name === "NotAllowedError" || name === "SecurityError") {
    return "permissionDenied";
  }

  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "noCamera";
  }

  return "cameraError";
}

// Stops every track so the camera turns off. Safe to call more than once.
function stopStream(stream) {
  if (!stream || typeof stream.getTracks !== "function") {
    return;
  }

  stream.getTracks().forEach((track) => track.stop());
}

// Scanner states and the events that move between them. Events not listed here are ignored.
const SCANNER_TRANSITIONS = {
  idle: { open: "requesting-camera", "open-unsupported": "unsupported" },
  "requesting-camera": { ready: "scanning", denied: "permission-denied", error: "camera-error" },
  scanning: { detected: "detected", error: "camera-error" },
  detected: {},
  "permission-denied": {},
  unsupported: {},
  "camera-error": {}
};

function nextScannerState(current, event) {
  if (event === "close") {
    return "idle";
  }

  const next = (SCANNER_TRANSITIONS[current] || {})[event];

  return next || current;
}


// ------------------------------------------------------------
// Decoding engines. Each engine reads frames from the scanner's own video element.
// None of them opens the camera, makes network requests, or stores frames.
// ------------------------------------------------------------

// Pinned, vendored copy of @zxing/library 0.23.0 (maintenance mode). See vendor/zxing/NOTICE.txt.
const ZXING_RUNTIME_URL = "vendor/zxing/zxing-library-0.23.0.umd.min.js";
const ZXING_FORMAT_NAMES = ["UPC_A", "UPC_E", "EAN_13", "EAN_8", "CODE_128"];
const ZXING_MAX_FRAME_WIDTH = 640;

// Consecutive real decoder errors (not "no barcode in this frame") before the scanner reports a problem.
const ENGINE_MAX_FAILURES = 20;

function zxingLibrary() {
  return globalThis.ZXing || null;
}

let zxingLoading = null;

// Loads the bundled ZXing file once. It is precached by the service worker, so it also loads offline.
const zxingRuntime = {
  load() {
    if (zxingLibrary()) {
      return Promise.resolve(true);
    }

    if (!zxingLoading) {
      zxingLoading = new Promise((resolve) => {
        const script = document.createElement("script");

        script.src = ZXING_RUNTIME_URL;
        script.onload = () => resolve(Boolean(zxingLibrary()));
        script.onerror = () => {
          script.remove();
          zxingLoading = null;
          resolve(false);
        };

        document.head.append(script);
      });
    }

    return zxingLoading;
  }
};

// Builds an engine that runs one decode attempt at a time, on a timer. `prepare` runs once
// per start and throws if the engine cannot initialize, so the caller can try the next engine.
function createPollingEngine({ name, isSupported, prepare }) {
  let running = null;

  return {
    name,
    isSupported,

    start(video, onDetected, onError) {
      if (running) {
        throw new Error("A scan is already running.");
      }

      const decodeFrame = prepare(video);
      const run = { active: true, busy: false, failures: 0, timer: null };

      running = run;
      run.timer = setInterval(
        () => runDecodeAttempt(run, video, decodeFrame, onDetected, onError),
        BARCODE_SCAN_INTERVAL_MS
      );
    },

    stop() {
      if (running) {
        running.active = false;
        clearInterval(running.timer);
        running = null;
      }
    }
  };
}

async function runDecodeAttempt(run, video, decodeFrame, onDetected, onError) {
  if (!run.active || run.busy) {
    return;
  }

  run.busy = true;

  try {
    const value = await decodeFrame(video);

    if (!run.active) {
      return;
    }

    // A frame with no barcode is normal, so it resets the error count and scanning continues.
    run.failures = 0;

    if (value) {
      run.active = false;
      clearInterval(run.timer);
      onDetected(value);
    }
  } catch (error) {
    if (!run.active) {
      return;
    }

    run.failures++;

    if (run.failures >= ENGINE_MAX_FAILURES) {
      run.active = false;
      clearInterval(run.timer);
      onError(error);
    }
  } finally {
    run.busy = false;
  }
}

function createNativeBarcodeEngine(formats) {
  return createPollingEngine({
    name: "native",
    isSupported: () => hasBarcodeDetector() && formats.length > 0,

    prepare: () => {
      const detector = new BarcodeDetector({ formats });

      return async (video) => {
        const codes = await detector.detect(video);

        const found = codes
          .map((code) => normalizeBarcode(code.rawValue))
          .find((result) => result.value);

        return found ? found.value : null;
      };
    }
  });
}

// Converts RGBA pixels to one luminance value per pixel, which is the input ZXing reads.
function frameLuminance(rgba, pixelCount) {
  const luminances = new Uint8ClampedArray(pixelCount);

  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const index = pixel * 4;

    luminances[pixel] =
      (rgba[index] * 306 + rgba[index + 1] * 601 + rgba[index + 2] * 117) >> 10;
  }

  return luminances;
}

// Limits decoding to the five retail formats. Only these hints are set.
function createZxingReader(lib) {
  const hints = new Map();

  hints.set(
    lib.DecodeHintType.POSSIBLE_FORMATS,
    ZXING_FORMAT_NAMES.map((name) => lib.BarcodeFormat[name])
  );

  const reader = new lib.MultiFormatReader();
  reader.setHints(hints);

  return reader;
}

function isNoBarcodeError(lib, error) {
  return [lib.NotFoundException, lib.ChecksumException, lib.FormatException].some(
    (type) => error instanceof type
  );
}

// Returns the normalized barcode text, or null when this frame has no readable barcode.
function decodeLuminanceFrame(lib, reader, luminances, width, height) {
  const source = new lib.RGBLuminanceSource(luminances, width, height);
  const bitmap = new lib.BinaryBitmap(new lib.HybridBinarizer(source));

  try {
    const result = reader.decode(bitmap);

    return normalizeBarcode(result.getText()).value || null;
  } catch (error) {
    if (isNoBarcodeError(lib, error)) {
      return null;
    }

    throw error;
  } finally {
    reader.reset();
  }
}

function createZxingBarcodeEngine() {
  return createPollingEngine({
    name: "zxing",
    isSupported: () => Boolean(zxingLibrary()),

    prepare: () => {
      const lib = zxingLibrary();

      if (!lib) {
        throw new Error("The barcode decoder is not loaded.");
      }

      const reader = createZxingReader(lib);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true });

      return async (video) => {
        if (!video.videoWidth || video.readyState < 2) {
          return null;
        }

        const scale = Math.min(1, ZXING_MAX_FRAME_WIDTH / video.videoWidth);
        const width = Math.round(video.videoWidth * scale);
        const height = Math.round(video.videoHeight * scale);

        try {
          canvas.width = width;
          canvas.height = height;

          context.drawImage(video, 0, 0, width, height);

          const pixels = context.getImageData(0, 0, width, height).data;
          const luminances = frameLuminance(pixels, width * height);

          return decodeLuminanceFrame(lib, reader, luminances, width, height);
        } finally {
          // Releases the canvas memory. Frames are never kept.
          canvas.width = 0;
          canvas.height = 0;
        }
      };
    }
  });
}

// Native is preferred when it can run. Otherwise ZXing is the engine.
function createBarcodeScannerEngine(nativeFormats) {
  const native = createNativeBarcodeEngine(nativeFormats);

  return native.isSupported() ? native : createZxingBarcodeEngine();
}

function tryStartEngine(engine, video, onDetected, onError) {
  try {
    engine.start(video, onDetected, onError);
    return true;
  } catch (error) {
    return false;
  }
}

// Starts exactly one engine. Native is tried first, and ZXing is loaded and started only
// when native is missing or cannot start. The engines never run together.
async function startScanEngine(nativeFormats, session, onDetected, onError) {
  const video = $("#scannerVideo");
  const selected = createBarcodeScannerEngine(nativeFormats);

  if (selected.name === "native" && tryStartEngine(selected, video, onDetected, onError)) {
    return selected;
  }

  if (!(await zxingRuntime.load()) || session !== scanner.session) {
    return null;
  }

  const zxing = createZxingBarcodeEngine();

  return tryStartEngine(zxing, video, onDetected, onError) ? zxing : null;
}


// Runtime. `session` changes whenever scanning stops, so late camera callbacks are ignored.
const scanner = {
  state: "idle",
  session: 0,
  stream: null,
  engine: null,
  returnFocus: null
};

function setScannerState(event) {
  scanner.state = nextScannerState(scanner.state, event);
}

function showScannerStatus(text) {
  $("#scannerStatus").textContent = text;
}

// Stops the active engine and the camera, and cancels any camera request still in progress.
// Each is stopped once: the references are cleared before they are used.
function stopBarcodeScanning() {
  scanner.session++;

  const engine = scanner.engine;

  scanner.engine = null;

  if (engine) {
    engine.stop();
  }

  stopStream(scanner.stream);
  scanner.stream = null;

  $("#scannerVideo").srcObject = null;
}

// Formats the browser can decode. Empty means automatic scanning is unavailable.
async function availableBarcodeFormats() {
  if (!hasBarcodeDetector()) {
    return [];
  }

  try {
    const reported =
      typeof BarcodeDetector.getSupportedFormats === "function"
        ? await BarcodeDetector.getSupportedFormats()
        : BARCODE_FORMATS;

    return pickBarcodeFormats(reported);
  } catch (error) {
    return [];
  }
}

// The camera is requested here only, after the user taps Scan barcode.
function openBarcodeScanner(opener) {
  stopBarcodeScanning();

  scanner.state = "idle";
  scanner.returnFocus = opener;

  $("#manualBarcode").value = "";
  $("#manualDetails").open = false;
  $("#scannerView").hidden = false;
  showScannerStatus("");

  openDialog($("#scannerDialog"), opener, $("#scannerTitle"));

  startBarcodeScanner(scanner.session);
}

async function startBarcodeScanner(session) {
  const formats = await availableBarcodeFormats();

  if (session !== scanner.session) {
    return;
  }

  // Without native support, the bundled decoder must load before the camera is requested.
  if (!formats.length && !(await zxingRuntime.load())) {
    if (session === scanner.session) {
      setScannerState("open-unsupported");
      showScannerProblem("decoderUnavailable");
    }
    return;
  }

  setScannerState("open");
  showScannerStatus(SCANNER_MESSAGES.starting);

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    setScannerState("error");
    showScannerProblem("noCamera");
    return;
  }

  let stream;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false
    });
  } catch (error) {
    if (session !== scanner.session) {
      return;
    }

    const kind = cameraErrorKind(error);

    setScannerState(kind === "permissionDenied" ? "denied" : "error");
    showScannerProblem(kind);
    return;
  }

  // The user may have closed the scanner while the permission prompt was open.
  if (session !== scanner.session) {
    stopStream(stream);
    return;
  }

  scanner.stream = stream;

  const video = $("#scannerVideo");
  video.srcObject = stream;

  try {
    await video.play();

    if (video.readyState < 2) {
      await new Promise((resolve) =>
        video.addEventListener("loadeddata", resolve, { once: true })
      );
    }

    if (session !== scanner.session) {
      return;
    }
  } catch (error) {
    if (session !== scanner.session) {
      return;
    }

    setScannerState("error");
    showScannerProblem("cameraError");
    return;
  }

  const engine = await startScanEngine(
    formats,
    session,
    (value) => handleEngineDetection(session, value),
    () => handleEngineError(session)
  );

  if (session !== scanner.session) {
    if (engine) {
      engine.stop();
    }
    return;
  }

  // The decoder could not start. Manual entry is offered, and the camera is released.
  if (!engine) {
    setScannerState("error");
    showScannerProblem("decoderUnavailable");
    return;
  }

  scanner.engine = engine;

  setScannerState("ready");
  showScannerStatus(SCANNER_MESSAGES.scanning);
}

// Shows a message and opens manual entry, so the user is never stuck on the camera screen.
function showScannerProblem(kind) {
  stopBarcodeScanning();

  $("#scannerView").hidden = true;
  $("#manualDetails").open = true;
  showScannerStatus(SCANNER_MESSAGES[kind]);
}

// Engine callbacks from an earlier session are ignored.
function handleEngineDetection(session, value) {
  if (session === scanner.session) {
    finishBarcodeScan(value);
  }
}

function handleEngineError(session) {
  if (session !== scanner.session) {
    return;
  }

  setScannerState("error");
  showScannerProblem("cameraError");
}

function finishBarcodeScan(value) {
  setScannerState("detected");
  stopBarcodeScanning();

  showScannerStatus(`Barcode found: ${value}`);

  $("#barcode").value = value;

  scanner.returnFocus = $("#item");

  $("#scannerDialog").close();
}

$("#scannerDialog").addEventListener("close", () => {
  stopBarcodeScanning();
  setScannerState("close");

  // Focus is moved explicitly because the Add purchase dialog is still open underneath.
  const target = scanner.returnFocus;

  scanner.returnFocus = null;

  if (target && target.isConnected) {
    target.focus();
  }
});

// Leaving the app closes the scanner, which stops the camera.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && $("#scannerDialog").open) {
    $("#scannerDialog").close();
  }
});

$("#scanBarcodeBtn").addEventListener("click", () => {
  openBarcodeScanner($("#scanBarcodeBtn"));
});

$("#clearBarcodeBtn").addEventListener("click", () => {
  $("#barcode").value = "";
});

$("#manualForm").addEventListener("submit", (event) => {
  event.preventDefault();

  const result = normalizeBarcode($("#manualBarcode").value);

  if (result.error) {
    showScannerStatus(result.error);
    $("#manualBarcode").focus();
    return;
  }

  scanner.returnFocus = $("#item");

  $("#barcode").value = result.value;

  $("#scannerDialog").close();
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

document.querySelectorAll(".chip[data-filter]").forEach((button) => {
  button.onclick = () => {
    document.querySelectorAll(".chip[data-filter]").forEach((chip) => {
      chip.classList.remove("active");
      chip.setAttribute("aria-pressed", "false");
    });

    button.classList.add("active");
    button.setAttribute("aria-pressed", "true");

    filter = button.dataset.filter;

    render();
  };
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

  const price = parsePrice(pick("price", "cost", "amount"));

  if (price.error) {
    reasons.push(price.error);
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

    dateText: isBlank(dateValue) ? "" : String(dateValue).trim(),
    date: date ?? "",
    item,
    price: price.value ?? null,
    child,
    type: type ?? "",

    store: cleanText(pick("store")),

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

  const lines = [
    `${validRows.length} valid row(s) will be imported. ${invalidCount} row(s) will be skipped and are marked in the Problem column.`,
    newRecipients.length
      ? `${newRecipients.length} new recipient(s) will be created with a ${money(IMPORTED_RECIPIENT_BUDGET)} budget: ${newRecipients.join(", ")}.`
      : "No new recipients will be created.",
    "Existing purchases will remain.",
    "Importing the same spreadsheet again adds its rows again and may create duplicate purchases. Duplicate detection is not available yet."
  ];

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

                <td>${row.price === null ? "" : esc(money(row.price))}</td>

                <td>${esc(row.child || "Missing")}</td>

                <td>${esc(row.type || "Missing")}</td>

                <td>${esc(row.reasons.join(", "))}</td>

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


$("#confirmImport").onclick = () => {
  const validRows = pendingImport.filter((row) => row.valid);

  if (!validRows.length) {
    return;
  }

  // Build the new state on a copy. Nothing changes unless the save succeeds.
  const next = JSON.parse(JSON.stringify(state));

  const purchases = validRows.map(
    ({ valid, reasons, dateText, child, ...row }) => ({
      ...row,
      recipientId: findOrAddRecipient(next.people, child).id
    })
  );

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

$("#exportBtn").onclick = () => {
  const backup = JSON.stringify(state, null, 2);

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

    const current = localStorage.getItem(KEY);

    if (current !== null && !preserveRawValue(current, "before-backup-import")) {
      throw new ImportError(
        "A recovery copy of the current data could not be saved, so the import was cancelled. Nothing was changed."
      );
    }

    const previous = state;

    state = result.state;

    if (!writeStoredState(state)) {
      state = previous;

      throw new ImportError(
        "The backup could not be saved in this browser, so nothing was changed. Free up browser storage and try again."
      );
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


// Text for the confirmation dialog. Lists counts and record numbers only, never record contents.
function backupSummaryText(result) {
  const summary = result.summary;

  const lines = [
    "Import this backup?",
    "",
    result.wasCurrent
      ? "Schema version: 3 (current format)"
      : "Schema version: 2 (older format, will be converted to version 3)",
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