# Christmas Gift Tracker

A small offline-capable Progressive Web App for tracking gifts and stocking items by recipient and budget. Data is stored only in the browser on the device where it is entered.

Latest release: [Gift Tracker V4 release notes and upgrade guide](RELEASE-V4.md).

## Privacy

- This repository and its GitHub Pages site are public. Never commit real names, purchases, budgets, spreadsheets, screenshots, or backup files.
- Purchase data lives in the browser's localStorage. The app does not send it to any server.
- `.gitignore` excludes common backup and spreadsheet file types as a safety net. It is not a guarantee, so check `git status` before every commit.
- Use **Settings → Export JSON backup** to save your data. Store backups outside this repository.
- Use only synthetic data in examples and tests.

## Run locally

```bash
python -m http.server 8000
```

Open http://localhost:8000

## Testing

Automated tests use Node's built-in test runner. No packages are needed.

```powershell
node --test
```

Also run `node --check app.js` and `node --check sw.js` before committing. The manual smoke-test checklist, including the offline, update, and iPhone checks, is in [TESTING.md](TESTING.md).

## Deployment

The app is served by GitHub Pages from the repository root. All asset paths are relative, so the app works under a subpath such as `/christmas-gift-tracker/`. The service worker's scope is the folder that contains `sw.js`.

## Offline use and updates

**Works offline,** after one online visit (that visit downloads the app files):

- Opening the app, viewing and searching items, and the Status and Category filters.
- Adding, editing, and deleting items (Wishlist and Purchased), marking items as purchased, and managing recipients.
- JSON backup export and import, and CSV import.
- All stored purchase data, which lives in the browser's localStorage.

**Needs an internet connection:**

- The first visit, which downloads the app files.
- Excel (XLS and XLSX) import. The SheetJS library loads from `cdn.sheetjs.com`, and the app does not store it for offline use. Offline, the app shows "The Excel reader could not load" and CSV import still works. Browsers may keep the library in their own HTTP cache, but the app does not rely on that.

**How updates arrive:** when online, the app requests `index.html` and its other files from the server first, so a deployed change is used on the next load. Offline copies are used only when the server cannot be reached. While the app is open, it checks for a new service-worker version on startup and again when the page becomes visible. It checks at most once every five minutes (`UPDATE_CHECK_INTERVAL_MS` in `app.js`). When a new version takes control of an open app, the app reloads itself once. If a dialog is open, the reload waits until the dialog closes, so unsaved input is not lost. A failed check, for example while offline, is ignored, and the cached app keeps working.

**Users who installed the app before this change** need one manual reload after this version is deployed. Later updates apply automatically.

**If an old version appears:** close and reopen the app, or reload the page. You do not need to clear site data. Clearing site data erases the purchases stored in the browser, so export a backup first.

**Updates never delete purchases or recipients.** Stored data is kept in localStorage. The service worker manages only its own cache storage, and it never reads or writes localStorage.

**Developer note:** whenever a cached runtime asset changes, increment `APP_VERSION` in `sw.js` (for example, from `"5"` to `"6"`). The assets are the files listed in `APP_FILES`. Browsers install a new worker only when `sw.js` changes byte for byte, and the new version replaces the offline copies. When the new worker activates, it deletes the previous `christmas-gift-tracker-v*` cache and the legacy `gift-tracker-v2` cache. It leaves other caches alone. Keep the paths in `APP_FILES` relative so they work under the subpath. After a change, test the deployment under `/christmas-gift-tracker/`.

## Items, Wishlist, and Purchased

Use **Add Item** to add a gift or stocking item. Each item has a status:

- **Wishlist** is an idea you have not bought yet. New items default to Wishlist. The price is optional. Leave it blank for **No estimate**, or enter a price to record an estimate. An explicit **$0.00** estimate is a real estimate and is kept as 0. Wishlist items cannot be wrapped.
- **Purchased** is an item you have bought. The price you paid is required, and it must be 0 or more. Purchased items can be wrapped.

Use **Mark as purchased** on a Wishlist item to open it with Purchased selected and a price required. Changing a Purchased item back to Wishlist asks for confirmation, because it stops counting toward spending. Its price is kept as an estimate, and Wrapped is cleared.

**Spending and budgets.** Only Purchased items count toward total spent, each recipient's spent amount, Gift and Stocking spent, budget progress, remaining budget, and overspending. Wishlist estimates are planning information. They are shown separately, and a Wishlist price never makes a recipient look over budget. When some Wishlist items have no estimate, the total is shown with a plus sign and the number of items without estimates.

## Filters and search

The main screen has two independent filter groups:

- **Status:** All, Wishlist, or Purchased.
- **Category:** All, Gifts, or Stocking.

The two groups combine. Changing one does not reset the other. Search works with both: it matches item names, recipient names, stores, category words, and status words. The results line names the active search and filters, and an empty result says which filters produced it. Clear Search removes only the search text.

## Recipient details

Tap a recipient card on the main screen to open that recipient's detail view. It shows the Purchased spent amount, the Wishlist estimate with the number of items without estimates, and Gift and Stocking Purchased totals. The same Status and Category groups filter that recipient's items. Purchased items appear before Wishlist items, split by Gifts and Stocking. Edit, Delete, and Mark as purchased work from the detail view. Totals are calculated from the stored items each time, and nothing extra is saved.

## Barcode scanning

Barcode scanning is not currently offered. Enter the item details by hand with Add Item.

## Spreadsheet import

The first worksheet needs these columns. Capitalization and spacing do not matter, and the aliases in parentheses are also accepted:

- Date bought (Date, Purchase date)
- Item (Gift, Description)
- Price (Cost, Amount)
- Child Name (Child, Person, Recipient)
- Gift or Stocking (Type, Category)
- Store (optional)
- Status (optional)

Accepted file types: CSV, XLS, and XLSX. CSV import works without a network connection. Excel import loads SheetJS 0.20.3 from `cdn.sheetjs.com`, so it needs internet access.

**Status (optional).** Accepted values, ignoring capitalization and extra spaces: `Wishlist`, `Wish list`, `Purchased`, and `Bought`. If the Status column is absent, every row is imported as Purchased, as older files were. If the column is present, every row needs an accepted value. A blank or unknown value makes that row invalid, and the preview names the problem.

**Limits:** 5 MB per file and 2,000 data rows per import. Blank rows are ignored. A file over either limit is rejected, so split it and import the parts.

**Required columns:** if a required column is missing, the whole file is rejected and the missing column names are shown.

**Row rules.** Each row is checked on its own. A row is imported only if all of these hold:

- **Date:** a real calendar date in one of the formats below. Impossible dates such as February 30 or month 13 are rejected. Dates are never shifted by timezone.
- **Item:** not blank.
- **Price:** for Purchased rows, present, finite, and not negative. For Wishlist rows, a blank or whitespace-only price means no estimate. An explicit 0 is kept as 0. Invalid and negative prices are rejected.
- **Recipient:** not blank. Matching ignores capitalization, and the existing recipient's spelling is kept. An unknown recipient is created with a $0 budget.
- **Type:** Gift or Stocking. Gifts and Stockings are also accepted, in any capitalization.
- **Wrapped:** a Wishlist row that says yes is imported with Wrapped set to No. The preview shows a warning, and the row is still imported.

Rows that fail are skipped, and the preview shows the reason in a Problem column. Errors and warnings are labelled separately. Invalid rows never create recipients.

**Date formats:** `2026-11-20`, `2026-1-5`, `11/20/2026`, `11-20-2026`, `11/20/26` (read as 2026), and Excel date cells.

**Price formats:** `12`, `12.50`, `$12.50`, `1,234.50`, `0`, `$0.00`. Rejected: blank or whitespace-only prices for Purchased rows, negative prices (including `-0`), and non-numeric text.

**Legacy rule:** a row whose Child Name and Gift or Stocking are both "Gift" is assigned to Unassigned.

**Duplicates:** importing the same spreadsheet again adds its rows again, creating duplicate purchases. Duplicate detection is not implemented. The preview warns about this before you confirm.

## Backup import and export

**Export** writes the current data as a JSON file with `schemaVersion: 4`. The file holds the recipients (with IDs and budgets) and the items (with IDs, dates, names, prices, recipient IDs, types, stores, wrapped values, and statuses). A Wishlist price of "no estimate" is saved as `null`, and an explicit $0 estimate is saved as `0`. The file does not hold totals, search text, filters, dialog state, or recovery data.

**Import** accepts V2, V3, and V4 backups. Choosing a file validates it before anything changes. The confirmation shows:

- the schema version and whether the file will be upgraded to the current format;
- recipient and item counts;
- how many records were repaired, skipped, and assigned to Unassigned, with the first few record numbers and reasons.

Cancelling leaves the data unchanged. After you confirm, the current data is copied to a recovery key, that copy is read back to confirm it was stored, and only then is the backup saved.

**Invalid backups are rejected before replacement.** An explicit V4 backup with a missing or unknown status, a Purchased item without a price, a Wishlist item marked wrapped, a malformed price or date, or an item that refers to a recipient not in the file is refused. The current data is not changed, no recovery copy is made, and the message explains the problem.

**Backup rules:**

- Root must be a JSON object with `people` and `purchases` arrays. `schemaVersion`, when present, must be 2 (none), 3, or 4.
- Recipient names must not be blank. Budgets must be non-negative numbers; an invalid budget is set to $0 and reported.
- V2 and V3 backups: IDs that are missing, invalid, or duplicated get new IDs (V2 gets all new IDs). Every imported item is Purchased.
- V2 and V3 purchases are skipped if the item is blank, the price is invalid, the date is not a real calendar date, or the type is not Gift or Stocking. A V2 or V3 purchase whose recipient is unknown goes to Unassigned.
- Stores that are objects or arrays are cleared and reported. Numbers and booleans are converted to text. `wrapped` accepts true, false, "true", "false", 1, and 0.
- Limits: 5 MB per file and 10,000 purchases.

Records that are skipped are not saved, and their raw values remain in the recovery copy.

## Data format

The app stores one JSON value in localStorage under the key `christmasTrackerV2`. The key name is unchanged from earlier versions. The value includes a `schemaVersion` field.

**Current format (`schemaVersion: 4`)**

```json
{
  "schemaVersion": 4,
  "people": [{ "id": "uuid", "name": "Recipient", "budget": 300 }],
  "purchases": [{
    "id": "uuid", "date": "2026-12-01", "item": "Item", "price": 12.5,
    "recipientId": "uuid", "type": "Gift", "store": "", "wrapped": false,
    "status": "purchased"
  }]
}
```

- `status` is `"purchased"` or `"wishlist"`, in lowercase.
- `price` is a number of 0 or more. A Purchased price is always a number. A Wishlist price is a number or `null` (no estimate).
- A Wishlist item always has `wrapped: false`.
- Any other value is rejected rather than repaired. Stored data that fails this check is copied to a recovery key, and the app starts with an empty tracker.

**Earlier formats.** V3 (`schemaVersion: 3`) has the same fields without `status`. V2 (no `schemaVersion`) matched a recipient by name with a `child` field, and renaming a recipient broke the link.

**Migration to V4**

- Runs on startup and on backup import. Backup files are not edited by hand.
- Before writing, the original raw value is copied under a key that starts with `christmasTrackerRecovery.`. Existing recovery keys are never overwritten.
- Every migrated item becomes `status: "purchased"`. Its ID, recipient, date, price, store, type, and wrapped value are kept.
- A V3 file keeps its recipient and item IDs. A V2 file gets stable IDs and each purchase's `child` name is replaced by `recipientId`. Exact name match is tried first, then a case-insensitive match. If names repeat, the first recipient with that name wins.
- A V2 purchase whose recipient is unknown is moved to `Unassigned`, which is created if needed.
- Migration only writes when something changed, so reloading does not repeat it or create new IDs.

**Damaged storage**

If the stored value cannot be parsed or lacks a valid `people` or `purchases` array, the raw value is copied to a recovery key first. The app then starts with an empty `Unassigned` recipient. Nothing is deleted without a copy.

**Recovering or rolling back**

1. Open browser developer tools and go to the site's localStorage.
2. Find keys starting with `christmasTrackerRecovery.`. Each value holds `{ savedAt, reason, raw }`.
3. To restore an earlier state, copy the `raw` string into `christmasTrackerV2`. Versions before this one cannot read the V4 format.

Export a JSON backup before updating.

## Data notes

- On first run the app creates one recipient, "Unassigned", and no purchases.
- Clearing purchases keeps recipients.
- Removing a recipient moves its purchases to "Unassigned".
