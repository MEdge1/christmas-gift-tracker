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

## Data notes

- On first run the app creates one recipient, "Unassigned", and no purchases.
- Clearing purchases keeps recipients.
