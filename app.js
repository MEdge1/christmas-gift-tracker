// ============================================================
// Christmas Gift Tracker
// Clean public version
// Purchase data is stored locally on the device.
// ============================================================

// ---------- Default data ----------

const seedPeople = [
  { name: "Unassigned", budget: 0 }
];

const seedPurchases = [];


// ---------- Application state ----------

const KEY = "christmasTrackerV2";

let state =
  JSON.parse(localStorage.getItem(KEY) || "null") || {
    people: seedPeople,
    purchases: seedPurchases
  };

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
  localStorage.setItem(KEY, JSON.stringify(state));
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
  if (!dateString) return "";

  const [year, month, day] = dateString.split("-");

  return `${month}/${day}/${year}`;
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
      `${purchase.item} ${purchase.child} ${purchase.store}`.toLowerCase();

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
        (purchase) => purchase.child === person.name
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
                ${esc(purchase.child)}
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
        `<option value="${esc(person.name)}">${esc(person.name)}</option>`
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
    purchase.child;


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
    child: $("#child").value,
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


$("#confirmImport").onclick = () => {
  const validRows = pendingImport
    .filter((row) => row.valid)
    .map(({ valid, ...row }) => row);


  validRows.forEach((row) => {
    const childExists = state.people.some(
      (person) =>
        person.name.toLowerCase() ===
        row.child.toLowerCase()
    );

    if (!childExists) {
      state.people.push({
        name: row.child,
        budget: 300
      });
    }
  });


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
    addPersonRow(person.name, person.budget);
  });
}


function addPersonRow(name = "", budget = 300) {
  const row =
    $("#personRowTemplate").content.cloneNode(true);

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

  state.people = [
    ...document.querySelectorAll(".person-row")
  ]
    .map((row) => ({
      name: row
        .querySelector(".person-name")
        .value.trim(),

      budget:
        Number(
          row.querySelector(".person-budget").value
        ) || 0
    }))
    .filter((person) => person.name);

  save();

  $("#peopleDialog").close();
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


    // Validate basic backup structure

    if (
      !backup ||
      !Array.isArray(backup.people) ||
      !Array.isArray(backup.purchases)
    ) {
      throw new Error(
        "This does not appear to be a valid Gift Tracker backup."
      );
    }


    const shouldImport = confirm(
      `Import this backup?\n\n` +
      `Children: ${backup.people.length}\n` +
      `Purchases: ${backup.purchases.length}\n\n` +
      `This will replace the information currently stored on this device.`
    );


    if (!shouldImport) {
      event.target.value = "";
      return;
    }


    // Replace current data with backup

    state = {
      people: backup.people,
      purchases: backup.purchases
    };


    // Save imported state

    localStorage.setItem(
      KEY,
      JSON.stringify(state)
    );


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