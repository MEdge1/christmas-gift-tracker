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


// ---------- Validation and migration ----------

// Returns { ok: false, reason } or { ok: true, state, changed, wasCurrent, summary }.
// Valid values are kept as they are. Only missing or broken IDs, unknown recipients,
// and unusable records are changed. Unusable records are reported, not silently kept.
function migrateState(data) {
  if (!isPlainObject(data)) {
    return { ok: false, reason: "not a JSON object" };
  }

  if (!Array.isArray(data.people)) {
    return { ok: false, reason: "people is not an array" };
  }

  if (!Array.isArray(data.purchases)) {
    return { ok: false, reason: "purchases is not an array" };
  }

  if (
    data.schemaVersion !== undefined &&
    data.schemaVersion !== SCHEMA_VERSION
  ) {
    return {
      ok: false,
      reason: `unsupported schemaVersion ${data.schemaVersion}`
    };
  }

  const wasCurrent = data.schemaVersion === SCHEMA_VERSION;

  const summary = {
    droppedPeople: 0,
    droppedPurchases: 0,
    repaired: 0,
    orphaned: 0,
    duplicateNames: 0,
    createdFallback: false
  };

  const people = [];
  const peopleIds = new Set();

  // Recipients keep their order. A missing or duplicate ID gets a new one.
  data.people.forEach((raw) => {
    const name = isPlainObject(raw) ? String(raw.name ?? "").trim() : "";

    if (!name) {
      summary.droppedPeople++;
      return;
    }

    let id = typeof raw.id === "string" ? raw.id : "";

    // V2 records have no IDs yet, so generating them is not a repair.
    if (!id || peopleIds.has(id)) {
      if (wasCurrent || id) {
        summary.repaired++;
      }

      id = newId();
    }

    const budget = Number(raw.budget);
    const safeBudget = Number.isFinite(budget) && budget >= 0 ? budget : 0;

    if (raw.budget !== safeBudget) {
      summary.repaired++;
    }

    if (people.some((person) => person.name === name)) {
      summary.duplicateNames++;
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

  const ensureFallback = () => {
    let fallback = people.find(
      (person) => person.name.toLowerCase() === "unassigned"
    );

    if (!fallback) {
      fallback = { id: newId(), name: "Unassigned", budget: 0 };
      people.push(fallback);
      summary.createdFallback = true;
    }

    return fallback;
  };

  const purchaseIds = new Set();
  const purchases = [];

  data.purchases.forEach((raw) => {
    if (!isPlainObject(raw)) {
      summary.droppedPurchases++;
      return;
    }

    const item = String(raw.item ?? "");

    const price =
      typeof raw.price === "string" && raw.price.trim() !== ""
        ? Number(raw.price)
        : raw.price;

    if (
      !item.trim() ||
      typeof price !== "number" ||
      !Number.isFinite(price) ||
      price < 0
    ) {
      summary.droppedPurchases++;
      return;
    }

    let id = typeof raw.id === "string" ? raw.id : "";

    // V2 purchases have IDs already. A missing or duplicate ID gets a new one.
    if (!id || purchaseIds.has(id)) {
      if (wasCurrent || id) {
        summary.repaired++;
      }

      id = newId();
    }

    purchaseIds.add(id);

    const recipient = wasCurrent
      ? people.find((person) => person.id === raw.recipientId)
      : findByName(String(raw.child ?? "").trim());

    let owner = recipient;

    if (!owner) {
      summary.orphaned++;
      owner = ensureFallback();
    }

    purchases.push({
      id,
      date: String(raw.date ?? ""),
      item,
      price,
      recipientId: owner.id,
      type: String(raw.type ?? ""),
      store: String(raw.store ?? ""),
      wrapped: Boolean(raw.wrapped)
    });
  });

  if (!people.length) {
    people.push({ id: newId(), name: "Unassigned", budget: 0 });
    summary.createdFallback = true;
  }

  const changed =
    !wasCurrent ||
    summary.droppedPeople > 0 ||
    summary.droppedPurchases > 0 ||
    summary.repaired > 0 ||
    summary.orphaned > 0 ||
    summary.createdFallback;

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

    return {
      state,
      notice:
        `Saved data could not be read (${result.reason}). ` +
        `A copy is kept in browser storage under keys starting with "${RECOVERY_PREFIX}". ` +
        "The app started with an empty recipient list."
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
  const s = result.summary;

  const lines = [
    "Your data was updated to the new format. The original is kept in browser storage under keys starting with " +
      `"${RECOVERY_PREFIX}".`
  ];

  if (s.droppedPeople) {
    lines.push(`${s.droppedPeople} recipient(s) with no name were skipped.`);
  }

  if (s.droppedPurchases) {
    lines.push(
      `${s.droppedPurchases} purchase(s) with no item or valid price were skipped.`
    );
  }

  if (s.orphaned) {
    lines.push(
      `${s.orphaned} purchase(s) with an unknown recipient were moved to Unassigned.`
    );
  }

  if (s.duplicateNames) {
    lines.push(
      `${s.duplicateNames} recipient name(s) appear more than once. Purchases use the first recipient with that name.`
    );
  }

  if (s.repaired) {
    lines.push(`${s.repaired} value(s) repaired (missing or duplicate IDs, or invalid budgets).`);
  }

  return lines.join("\n");
}


// ---------- Application state ----------

const startup = loadInitialState();

let state = startup.state;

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


// Local calendar date as YYYY-MM-DD. toISOString() would use UTC instead.

function localDateString(date = new Date()) {
  const offsetMs = date.getTimezoneOffset() * 60000;

  return new Date(date - offsetMs).toISOString().slice(0, 10);
}


// ============================================================
// Main rendering
// ============================================================

function render() {
  const query = $("#search").value.toLowerCase();

  const shownPurchases = state.purchases.filter((purchase) => {
    const matchesFilter =
      filter === "all" || purchase.type === filter;

    const searchableText =
      `${purchase.item} ${recipientName(purchase.recipientId)} ${purchase.store}`.toLowerCase();

    return matchesFilter && searchableText.includes(query);
  });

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

      const footer = person.budget
        ? `${money(Math.max(0, person.budget - spent))} left of ${money(
            person.budget
          )}`
        : `${personPurchases.length} items`;

      return `
        <article class="person-card">
          <b>${esc(person.name)}</b>
          <span class="spent">${money(spent)}</span>

          <div class="progress">
            <i style="width:${percent}%"></i>
          </div>

          <small>${footer}</small>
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
        🎄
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
              <button type="button" data-action="edit" data-id="${esc(purchase.id)}">
                Edit
              </button>

              <button type="button" data-action="delete" data-id="${esc(purchase.id)}">
                Delete
              </button>
            </div>

          </article>
        `
      )
      .join("");
  }

  updateChildSelect();
}


// ============================================================
// Child selector
// ============================================================

function updateChildSelect() {
  const currentValue = $("#child").value;

  $("#child").innerHTML = state.people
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
// Add / edit / cancel / save purchases
// ============================================================

function openAdd() {

  const form = $("#purchaseForm");

  form.reset();

  $("#editId").value = "";

  $("#formTitle").textContent = "Add purchase";

  $("#dateBought").value = localDateString();

  updateChildSelect();

  $("#purchaseDialog").showModal();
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
    editPurchase(button.dataset.id);
  } else if (button.dataset.action === "delete") {
    deletePurchase(button.dataset.id);
  }
});


// Edit an existing purchase

window.editPurchase = (id) => {

  const purchase =
    state.purchases.find(
      (item) => item.id === id
    );

  if (!purchase) {
    return;
  }


  $("#formTitle").textContent =
    "Edit purchase";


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


  $("#purchaseDialog").showModal();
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
// Search and filters
// ============================================================

$("#search").oninput = render;

document.querySelectorAll(".chip").forEach((button) => {
  button.onclick = () => {
    document.querySelectorAll(".chip").forEach((chip) => {
      chip.classList.remove("active");
    });

    button.classList.add("active");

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
  const file = event.target.files[0];

  if (!file) return;

  $("#importDialog").showModal();

  $("#importStatus").textContent =
    `Reading ${file.name}…`;

  pendingImport = [];

  try {
    let rows;

    if (file.name.toLowerCase().endsWith(".csv")) {
      rows = parseCSV(await file.text());
    } else {
      if (!window.XLSX) {
        throw new Error(
          "Excel reader could not load. Connect to the internet once, refresh, and try again."
        );
      }

      const data = await file.arrayBuffer();

      const workbook = XLSX.read(data, {
        type: "array",
        cellDates: true
      });

      rows = XLSX.utils.sheet_to_json(
        workbook.Sheets[workbook.SheetNames[0]],
        {
          defval: "",
          raw: false
        }
      );
    }

    pendingImport = rows.map(normalizeRow);

    showImportPreview();
  } catch (error) {
    $("#importStatus").textContent =
      `Could not read file: ${error.message}`;

    $("#confirmImport").disabled = true;
  }

  event.target.value = "";
};


function keyMap(object) {
  const result = {};

  Object.keys(object).forEach((key) => {
    const normalizedKey = key
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

    result[normalizedKey] = object[key];
  });

  return result;
}


function normalizeRow(row) {
  const normalized = keyMap(row);

  const date = parseDate(
    normalized.datebought ??
      normalized.date ??
      normalized.purchasedate
  );

  const item = String(
    normalized.item ??
      normalized.gift ??
      normalized.description ??
      ""
  ).trim();

  const rawPrice = String(
    normalized.price ??
      normalized.cost ??
      normalized.amount ??
      ""
  ).replace(/[$,]/g, "");

  const price = Number(rawPrice);

  let child = String(
    normalized.childname ??
      normalized.child ??
      normalized.person ??
      normalized.recipient ??
      ""
  ).trim();

  let type = String(
    normalized.giftorstocking ??
      normalized.type ??
      normalized.category ??
      ""
  ).trim();


  // If a row accidentally contains Gift as both child and type,
  // keep the purchase but assign it to Unassigned.
  if (/^gift$/i.test(child) && /^gift$/i.test(type)) {
    child = "Unassigned";
  }

  if (/stock/i.test(type)) {
    type = "Stocking";
  } else if (/gift/i.test(type)) {
    type = "Gift";
  }


  const valid =
    Boolean(date) &&
    Boolean(item) &&
    Number.isFinite(price) &&
    price >= 0 &&
    Boolean(child) &&
    ["Gift", "Stocking"].includes(type);


  return {
    id: crypto.randomUUID(),

    date,
    item,
    price,
    child,
    type,

    store: String(
      normalized.store ?? ""
    ).trim(),

    wrapped: false,

    valid
  };
}


// ============================================================
// Date parsing
// ============================================================

function parseDate(value) {
  if (value instanceof Date && !isNaN(value)) {
    return value.toISOString().slice(0, 10);
  }

  const string = String(value ?? "").trim();

  let match = string.match(
    /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/
  );

  if (match) {
    return `${match[3]}-${match[1].padStart(
      2,
      "0"
    )}-${match[2].padStart(2, "0")}`;
  }


  match = string.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})/
  );

  if (match) {
    return `${match[1]}-${match[2].padStart(
      2,
      "0"
    )}-${match[3].padStart(2, "0")}`;
  }

  return "";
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
  const validCount = pendingImport.filter(
    (row) => row.valid
  ).length;

  const invalidCount =
    pendingImport.length - validCount;


  $("#importStatus").textContent =
    `${validCount} valid row${validCount === 1 ? "" : "s"} found` +
    `${
      invalidCount
        ? `; ${invalidCount} row${
            invalidCount === 1 ? "" : "s"
          } need correction and will be skipped`
        : ""
    }. Existing rows are kept.`;


  $("#importPreview").innerHTML = `
    <table>

      <thead>
        <tr>
          <th>Date</th>
          <th>Item</th>
          <th>Price</th>
          <th>Child</th>
          <th>Type</th>
        </tr>
      </thead>

      <tbody>

        ${pendingImport
          .slice(0, 100)
          .map(
            (row) => `
              <tr class="${row.valid ? "" : "bad"}">

                <td>${esc(row.date || "Missing")}</td>

                <td>${esc(row.item || "Missing")}</td>

                <td>
                  ${
                    Number.isFinite(row.price)
                      ? money(row.price)
                      : "Invalid"
                  }
                </td>

                <td>${esc(row.child || "Missing")}</td>

                <td>${esc(row.type || "Missing")}</td>

              </tr>
            `
          )
          .join("")}

      </tbody>

    </table>
  `;

  $("#confirmImport").disabled = !validCount;
}


// Returns the recipient with this name (ignoring case), or adds one.

function findOrAddRecipient(name) {
  const wanted = name.trim().toLowerCase();

  const existing = state.people.find(
    (person) => person.name.toLowerCase() === wanted
  );

  if (existing) {
    return existing;
  }

  const person = { id: newId(), name: name.trim(), budget: 300 };

  state.people.push(person);

  return person;
}


$("#confirmImport").onclick = () => {
  const validRows = pendingImport
    .filter((row) => row.valid)
    .map(({ valid, child, ...row }) => ({
      ...row,
      recipientId: findOrAddRecipient(child).id
    }));


  state.purchases.push(...validRows);

  save();

  $("#importDialog").close();

  toast(`${validRows.length} rows imported`);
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

  row.querySelector(".remove-person").onclick = (event) => {
    event.target
      .closest(".person-row")
      .remove();
  };

  $("#peopleEditor").append(row);
}


$("#manageBtn").onclick = () => {
  renderPeopleEditor();

  $("#peopleDialog").showModal();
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
  $("#settingsDialog").showModal();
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

  const file = event.target.files[0];

  if (!file) {
    return;
  }

  try {

    const text = await file.text();

    const backup = JSON.parse(text);


    // Migrate V2 or current backups. Anything unreadable is rejected.

    const migrated = migrateState(backup);

    if (!migrated.ok) {
      throw new Error(
        "This does not appear to be a valid Gift Tracker backup."
      );
    }


    const shouldImport = confirm(
      `Import this backup?\n\n` +
      `Children: ${migrated.state.people.length}\n` +
      `Purchases: ${migrated.state.purchases.length}\n\n` +
      `This will replace the information currently stored on this device.`
    );


    if (!shouldImport) {
      event.target.value = "";
      return;
    }


    // Keep a recovery copy of the data being replaced

    const current = localStorage.getItem(KEY);

    if (current !== null) {
      preserveRawValue(current, "before-backup-import");
    }


    // Replace current data with the migrated backup

    state = migrated.state;

    if (!writeStoredState(state)) {
      alert(
        "The backup was loaded, but this browser could not save it. " +
        "Export a backup before closing the app."
      );
    }


    // Refresh the app

    render();


    // Close settings

    $("#settingsDialog").close();


    toast(
      `${state.purchases.length} purchases restored`
    );


  } catch (error) {

    alert(
      "The backup could not be imported.\n\n" +
      error.message
    );

  }


  // Allow the same backup file to be selected again later

  event.target.value = "";

});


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

  notification.textContent = message;

  document.body.append(notification);

  setTimeout(() => {
    notification.remove();
  }, 2200);
}


// ============================================================
// PWA service worker
// ============================================================

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js");
}


// ---------- Initial render ----------

render();

if (startup.notice) {
  alert(startup.notice);
}