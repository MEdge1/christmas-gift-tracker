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

## Deployment

The app is served by GitHub Pages from the repository root. All asset paths are relative, so the app works under a subpath such as `/christmas-gift-tracker/`.

## Spreadsheet import

The first worksheet should contain these headers. Capitalization and spacing do not matter:

- Date bought
- Item
- Price
- Child Name
- Gift or Stocking
- Store (optional)

Accepted file types: CSV, XLS, and XLSX.

- CSV import works without any network connection.
- Excel import uses SheetJS 0.20.3 from `cdn.sheetjs.com`, so it needs internet access to load the library.

Rows missing a valid date, item, price, recipient, or Gift/Stocking type are skipped and reported. Importing the same file twice adds its rows twice; duplicate detection is not supported yet.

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
