# Christmas Gift Tracker

A small offline-capable Progressive Web App for tracking gifts and stocking items by recipient and budget. Data is stored only in the browser on the device where it is entered.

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

- Opening the app, viewing and searching purchases, and the Gift and Stocking filters.
- Adding, editing, and deleting purchases, and managing recipients.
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

## Recipient details

Tap a recipient card on the main screen to open that recipient's detail view. It shows the total spent, the Stocking and Gifts totals and item counts, and that recipient's purchases in separate sections. Use **All**, **Stocking**, or **Gifts** to show one category. Edit and Delete work from the detail view. Totals are calculated from the stored purchases each time, and nothing extra is saved.

## Barcode scanner

On **Add purchase**, **Scan barcode** opens the camera and reads a retail barcode (UPC-A, UPC-E, EAN-13, EAN-8, or Code 128). Where the browser provides native barcode detection, that is used. Otherwise a bundled copy of the ZXing decoder (`@zxing/library` 0.23.0, in `vendor/zxing/`) reads frames from the same camera view. Only one decoder runs at a time, and the decoder never opens the camera itself. The number fills a read-only Barcode field. It is not saved with the purchase, and nothing is looked up online. Camera images are not stored or sent anywhere.

The ZXing project is in maintenance mode, so only bug fixes and minor changes are expected. See `vendor/zxing/NOTICE.txt` for the version, hash, and license. If the decoder cannot load, or the camera is refused, the scanner says so and offers **Enter barcode manually**. Automatic scanning needs an HTTPS page (or `localhost`).

## Spreadsheet import

The first worksheet needs these columns. Capitalization and spacing do not matter, and the aliases in parentheses are also accepted:

- Date bought (Date, Purchase date)
- Item (Gift, Description)
- Price (Cost, Amount)
- Child Name (Child, Person, Recipient)
- Gift or Stocking (Type, Category)
- Store (optional)

Accepted file types: CSV, XLS, and XLSX. CSV import works without a network connection. Excel import loads SheetJS 0.20.3 from `cdn.sheetjs.com`, so it needs internet access.

**Limits:** 5 MB per file and 2,000 data rows per import. Blank rows are ignored. A file over either limit is rejected, so split it and import the parts.

**Required columns:** if a required column is missing, the whole file is rejected and the missing column names are shown.

**Row rules.** Each row is checked on its own. A row is imported only if all of these hold:

- **Date:** a real calendar date in one of the formats below. Impossible dates such as February 30 or month 13 are rejected. Dates are never shifted by timezone.
- **Item:** not blank.
- **Price:** present, finite, and not negative. See the price formats below.
- **Recipient:** not blank. Matching ignores capitalization, and the existing recipient's spelling is kept. An unknown recipient is created with a $0 budget.
- **Type:** Gift or Stocking. Gifts and Stockings are also accepted, in any capitalization.

Rows that fail are skipped, and the preview shows the reason in a Problem column. Invalid rows never create recipients.

**Date formats:** `2026-11-20`, `2026-1-5`, `11/20/2026`, `11-20-2026`, `11/20/26` (read as 2026), and Excel date cells.

**Price formats:** `12`, `12.50`, `$12.50`, `1,234.50`, `0`, `$0.00`. Rejected: blank or whitespace-only prices, negative prices (including `-0`), and non-numeric text.

**Legacy rule:** a row whose Child Name and Gift or Stocking are both "Gift" is assigned to Unassigned.

**Duplicates:** importing the same spreadsheet again adds its rows again, creating duplicate purchases. Duplicate detection is not implemented. The preview warns about this before you confirm.

## Backup import

Choosing a backup file validates it before anything changes. The confirmation shows:

- the schema version (V2 backups are converted to V3);
- recipient and purchase counts;
- how many records were repaired, skipped, and assigned to Unassigned, with the first few record numbers and reasons.

Cancelling leaves the data unchanged. After you confirm, the current data is copied to a recovery key, the backup is saved, and the saved value is read back to confirm it was stored.

**Backup rules:**

- Root must be a JSON object with `people` and `purchases` arrays. `schemaVersion`, when present, must be 3.
- Recipient names must not be blank. Budgets must be non-negative numbers; an invalid budget is set to $0 and reported.
- IDs that are missing, invalid, or duplicated get new IDs. The first record keeps an ID that appears more than once.
- Purchases are skipped if the item is blank, the price is invalid, the date is not a real calendar date, or the type is not Gift or Stocking.
- Stores that are objects or arrays are cleared and reported. Numbers and booleans are converted to text. `wrapped` accepts true, false, "true", "false", 1, and 0.
- A purchase whose recipient is unknown goes to Unassigned.
- Limits: 5 MB per file and 10,000 purchases.

Records that are skipped are not saved, and their raw values remain in the recovery copy.

## Data format

The app stores one JSON value in localStorage under the key `christmasTrackerV2`. The key name is unchanged from earlier versions. The value includes a `schemaVersion` field.

**Current format (`schemaVersion: 3`)**

```json
{
  "schemaVersion": 3,
  "people": [{ "id": "uuid", "name": "Recipient", "budget": 300 }],
  "purchases": [{
    "id": "uuid", "date": "2026-12-01", "item": "Item", "price": 12.5,
    "recipientId": "uuid", "type": "Gift", "store": "", "wrapped": false
  }]
}
```

**Earlier format (V2, no `schemaVersion`)**

Purchases matched a recipient by name using a `child` field. Renaming a recipient broke the link.

**Migration from V2**

- Runs on startup and on JSON backup import. Backup files are not edited by hand.
- Before writing, the original raw value is copied under a key that starts with `christmasTrackerRecovery.`. Existing recovery keys are never overwritten.
- Each recipient keeps its name and budget and receives a new stable `id`.
- Each purchase's `child` name is replaced by `recipientId`. Exact name match is tried first, then a case-insensitive match. If names repeat, the first recipient with that name wins. Later duplicates are kept but have no purchases.
- A purchase whose recipient is unknown is moved to `Unassigned`, which is created if needed.
- Purchases with no item or a non-numeric price, and recipients with no name, are skipped and reported. They remain in the recovery copy.
- Migration only writes when something changed, so reloading does not repeat it or create new IDs.

**Damaged storage**

If the stored value cannot be parsed or lacks a valid `people` or `purchases` array, the raw value is copied to a recovery key first. The app then starts with an empty `Unassigned` recipient. Nothing is deleted without a copy.

**Recovering or rolling back**

1. Open browser developer tools and go to the site's localStorage.
2. Find keys starting with `christmasTrackerRecovery.`. Each value holds `{ savedAt, reason, raw }`.
3. To restore an earlier state, copy the `raw` string into `christmasTrackerV2`. Older app versions cannot read the V3 format.

Export a JSON backup before updating.

## Data notes

- On first run the app creates one recipient, "Unassigned", and no purchases.
- Clearing purchases keeps recipients.
- Removing a recipient moves its purchases to "Unassigned".
