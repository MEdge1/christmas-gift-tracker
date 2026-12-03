# Manual smoke-test checklist

Use this checklist before each release and after changes to the service worker, storage, import, or backup code.

## Rules for testers

- Use **synthetic data only**: names such as `Test Alpha`, prices such as `1.00`, and stores such as `Test Store`. Never use real names, purchases, budgets, backups, or spreadsheets.
- Test in a **fresh browser profile** or after clearing site data for the test origin. Clearing site data erases the purchases stored in that browser, so export a backup first if you need to keep them.
- Record any step that fails: what you did, what you expected, and what happened.

## Commands

Start a local server from the project folder:

```powershell
cd C:\path\to\christmas-gift-tracker
python -m http.server 8000
```

Open `http://localhost:8000/`. Stop the server with `Ctrl+C`.

Automated checks:

```powershell
node --check app.js
node --check sw.js
node --test
```

For the GitHub Pages subpath test, copy the project into a folder named `christmas-gift-tracker`, put that folder inside a parent folder, and serve the parent:

```powershell
$stage = "$env:TEMP\gift-subpath"
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path "$stage\christmas-gift-tracker" | Out-Null
Copy-Item -Recurse -Force "C:\path\to\christmas-gift-tracker\*" "$stage\christmas-gift-tracker"
cd $stage
python -m http.server 8001
```

Open `http://localhost:8001/christmas-gift-tracker/`. Delete `$stage` when you finish.

---

## 1. Clean install

- [ ] Open the app in a fresh profile while online.
- [ ] The header reads "Gift Tracker", and the summary shows `$0.00` and `0` purchases.
- [ ] "By child" shows one card named **Unassigned** with `$0.00`.
- [ ] No purchases are listed. The message "No matching purchases" appears.
- [ ] Reload. Still one Unassigned card, no purchases, and no error dialogs.

## 2. Existing V2 migration

Prepare a V2 value (from an older version, or a copy of a previous backup written by hand with synthetic data). Store it under `christmasTrackerV2` in localStorage, without a `schemaVersion` field.

- [ ] Reload. A dialog reports that the data was updated to the new format and that a copy of the original is kept under keys starting with `christmasTrackerRecovery.`.
- [ ] Totals, counts, and budgets match the V2 data.
- [ ] Each purchase still shows its date, item, price, recipient, store, and wrapped flag.
- [ ] Reload again. No new dialog appears, and the recipients keep the same IDs.

## 3. Add Item

- [ ] Tap **Add Item**. The "Date bought" field shows **today's local date**, and Status is **Wishlist**.
- [ ] Enter item `Test Gift`, price `12.50`, recipient `Test Alpha`, type **Gift**, store `Test Store`, and tick **Wrapped**. Save.
- [ ] The purchase appears with the right recipient, date, price, type, store, and Wrapped badge.
- [ ] The Purchased total, the Purchased count, the Gift count, and the recipient's Purchased spent all update. Wishlist items do not change them.
- [ ] Add a second purchase of type **Stocking** with no store. Save.

## 4. Edit item

- [ ] Tap **Edit** on a purchase. Every field is filled in with the saved values.
- [ ] Change the price to `20` and the recipient to another recipient. Save.
- [ ] The list, totals, and recipient cards update, and the purchase keeps its place in the list.

## 5. Delete and cancel delete

- [ ] Tap **Delete** on a purchase. A confirmation appears.
- [ ] Choose **Cancel**. The purchase is still there, and the totals are unchanged.
- [ ] Tap **Delete** again and choose **OK**. The purchase is removed and the totals update.

## 6. Status and Category filters

- [ ] Tap **Gifts**. Only Gift purchases are listed, and the count on the chip matches.
- [ ] Tap **Stocking**. Only Stocking purchases are listed.
- [ ] Tap **All**. All purchases are listed again.

## 7. Search

- [ ] Search by part of an item name. Only matching purchases appear.
- [ ] Search by a recipient's name. Only that recipient's purchases appear.
- [ ] Search by a store name. Only purchases from that store appear.
- [ ] Search for `zzz-no-match`. The "No matching purchases" message appears.
- [ ] Clear the search. Everything is listed again, and the stored data is unchanged.

## 8. Recipient add, rename, and remove

- [ ] Tap **Manage**, then **Add child**. Enter `Test Beta` with a budget of `250`. Save. The new card appears with its budget.
- [ ] Rename `Test Beta` to `Test Beta Renamed`. Save. Its purchases still appear under the new name.
- [ ] Remove `Test Beta Renamed` while it has purchases. Save. A message says the purchases moved to Unassigned. Totals do not change.
- [ ] Try a blank recipient name. It is not saved.

## 9. Recipient Cancel and X behavior

- [ ] Open **Manage**. Rename a recipient and remove another. Choose **Cancel**. Reopen **Manage**. The original names are shown, and the cards are unchanged.
- [ ] Repeat with the **X** button. Same result.
- [ ] Repeat with the Escape key. Same result.

## 10. CSV import

Make a CSV file on your computer with these headers and synthetic rows:

```
Date bought,Item,Price,Child Name,Gift or Stocking,Store
2026-11-20,Test CSV Gift,15.00,test alpha,Gift,Test Store
2026-11-21,Test Stocking,$4.50,Test Delta,Stocking,
```

- [ ] Tap **Import Excel**, choose the CSV file. The preview reports 2 valid rows and 0 skipped.
- [ ] `test alpha` is linked to the existing **Test Alpha**, and its spelling is unchanged.
- [ ] `Test Delta` is listed as a new recipient with a `$0.00` budget.
- [ ] Confirm the import. Both rows appear, and existing purchases remain.
- [ ] Importing the same file again adds the rows again. The warning about duplicates appears in the preview.

## 11. XLSX import

Make an `.xlsx` file in Excel or a spreadsheet app with the same headers and synthetic rows, including one date typed as a real date.

- [ ] Choose the file. The preview reports the expected valid and skipped counts.
- [ ] The real-date cell shows the correct day, not one day earlier or later.
- [ ] Confirm the import. The rows appear.

## 12. Invalid spreadsheet

Use a CSV with these rows (one per line, after the header):

```
2026-11-20,Blank Price,,Test Alpha,Gift,
2026-11-20,Negative,-5,Test Alpha,Gift,
2026-11-20,Text Price,ten,Test Alpha,Gift,
2026-02-30,Bad Date,5,Test Alpha,Gift,
2026-11-20,Bad Type,5,Test Alpha,Toy,
2026-11-20,,5,Test Alpha,Gift,
2026-11-20,No Child,5,,Gift,
2026-11-20,Good,5,Test Alpha,Gift,
```

- [ ] The preview reports **1 valid** and **7 skipped** rows.
- [ ] Each skipped row shows its reason in the Problem column: Missing price, Negative price, Invalid price, Invalid date, Invalid Gift/Stocking type, Missing item, or Missing recipient.
- [ ] No recipient is created from a skipped row.
- [ ] Choose a file with no header row for Price. The preview names the missing column and imports nothing.

## 13. Export JSON backup

- [ ] Open **Settings** and tap **Export JSON backup**. A file named `christmas-gift-tracker-backup.json` is saved.
- [ ] Open the file in a text editor. It contains `"schemaVersion": 4`, a `people` array, and a `purchases` array, and each purchase has a `recipientId` and a `status`.
- [ ] Do not share or commit this file. It contains your purchases.

## 14. Import V2 JSON backup

Create a synthetic V2 backup file: `people` with `name` and `budget`, `purchases` with `child` fields, and no `schemaVersion`.

- [ ] Open **Settings**, tap **Import JSON backup**, and choose the file.
- [ ] The confirmation shows "Schema version: 2 (older format, will be converted to version 3)" and the correct counts.
- [ ] Confirm. The app shows the imported data, and the totals match the file.

## 15. Import V3 JSON backup

- [ ] Clear your test purchases after exporting one (step 13), or use a different browser profile.
- [ ] Import the exported V3 file. The confirmation shows "Schema version: 3 (older format, will be converted to version 4)".
- [ ] Confirm. Recipients, budgets, purchases, dates, types, stores, wrapped flags, and IDs all match the export.

## 16. Cancel backup import

- [ ] Import any backup. At the confirmation, choose **Cancel**.
- [ ] Current data is unchanged, with the same totals, purchases, and recipients.
- [ ] Select the same file again. The confirmation appears again.

## 17. Backup recovery behavior

- [ ] Import a backup that has a bad record, such as a purchase with a blank price. The summary lists it as skipped, and the import completes without it.
- [ ] Import a malformed file (for example, text that is not JSON). An error explains that the file is not valid JSON. Nothing changes.
- [ ] Import a file whose `people` value is not a list. An error explains the problem. Nothing changes.
- [ ] After a successful import, the earlier data is still stored under a key starting with `christmasTrackerRecovery.` (check localStorage in developer tools).

## 18. Reload and persistence

- [ ] Note the totals and purchases. Reload the page. They are unchanged.
- [ ] Close the browser completely, reopen it, and open the app. The data is still there.

## 19. Offline launch

- [ ] While online, open the app once and wait a few seconds.
- [ ] Turn off the network (or use developer tools to go offline). Reload. The app opens and shows the stored purchases.

## 20. Offline Add, Edit, and Delete

With the network off (see step 19):

- [ ] Add a purchase. It appears and is saved.
- [ ] Edit a purchase. The change appears.
- [ ] Delete a purchase. It is removed.
- [ ] Search and the Status and Category filters work.
- [ ] Export a JSON backup. The file is created.

## 21. Offline CSV

With the network off:

- [ ] Import a CSV file (step 10). The preview and import work.

## 22. Offline Excel (expected failure)

With the network off, when the Excel reader was never loaded in this session:

- [ ] Choose an `.xlsx` file. The message "The Excel reader could not load. Connect to the internet and refresh to import XLS or XLSX files. CSV import works without it." appears.
- [ ] No page text is replaced with unrelated HTML, and the app remains usable.

## 23. Service-worker deployment update

This checks that an installed app gets a new release.

- [ ] Open the app online in a browser profile. Wait a few seconds.
- [ ] In developer tools (Application, then Service Workers), note the active version. In Cache Storage, note `christmas-gift-tracker-v<number>`.
- [ ] Change a visible line in `app.js` (for example, a comment) and bump `APP_VERSION` in `sw.js`. Deploy or serve the change.
- [ ] Reload the page, or wait for the update check. The new version is active. Cache Storage now shows only the new version name.
- [ ] Keep the app open in a background tab for at least five minutes, then bring it forward. The new version is picked up without a manual reload (the page reloads once).
- [ ] Clearing site data was **not** needed.

## 24. No reload loop

- [ ] During step 23, the page reloads at most once. Watch for several reloads in a row.
- [ ] Wait 30 seconds after the update. The page does not keep reloading.

## 25. Data survives an app update

- [ ] Before the update in step 23, note the totals, recipients, and purchase IDs.
- [ ] After the update, the same totals, recipients, and purchase IDs are shown.
- [ ] Edit and delete still work after the update.

## 26. GitHub Pages path `/christmas-gift-tracker/`

- [ ] Open `https://<your-user>.github.io/christmas-gift-tracker/` in a fresh profile.
- [ ] The app loads, the page title is "Christmas Gift Tracker", and the styles are applied.
- [ ] Developer tools show the service worker's scope as `/christmas-gift-tracker/`.
- [ ] Open a page outside the scope (for example, another folder on the same site). The app's worker does not control it.

## 27. iPhone viewport

Use Safari on an iPhone, or Chrome device emulation (DevTools, Toggle device toolbar). Check each size: **320 × 568**, **375 × 667**, **390 × 844**, **430 × 932**, and one landscape size such as **844 × 390**.

- [ ] At each size, the header, summary, filters, and list fit without sideways scrolling.
- [ ] The **Add Item** button does not cover the last item in the list (scroll to the bottom to check).
- [ ] The Add Item dialog, the Manage dialog, and the Settings dialog fit the screen. Scroll inside each one to reach **Save**, **Cancel**, and the close (✕) button.
- [ ] A long item name (for example, 80 characters with no spaces) wraps inside its card.
- [ ] The import preview scrolls sideways inside its own box, and the page itself does not scroll sideways.
- [ ] Open a dialog and tap into a text field. The field stays visible above the on-screen keyboard.
- [ ] Text is readable, and buttons are easy to tap (about 44 × 44 points).

## 28. iPhone Add to Home Screen

- [ ] In Safari, open the app and choose **Share, then Add to Home Screen**.
- [ ] The name is "Gift Tracker" and the icon is the app icon.

## 29. Installed PWA launch

- [ ] Open the app from the Home Screen icon. It opens without the browser address bar.
- [ ] Purchases from the browser version appear. (Installed apps can have separate storage on some devices. If they do not match, note it.)
- [ ] Turn off the network and launch from the icon. The app opens.

## 30. Keyboard and focus accessibility

Use only the keyboard (Tab, Shift+Tab, Enter, Space, Escape). Automated browser tools may not deliver Escape to a native dialog, so check Escape by hand.

- [ ] Tab reaches every button, field, and filter in a logical order: Settings, filters, Manage, Import Excel, search, then the purchase list.
- [ ] Each focused element shows a visible focus outline.
- [ ] Enter on **Add Item** opens the dialog with focus in **Item**.
- [ ] **Escape** closes an open dialog without saving, and focus returns to the control that opened it.
- [ ] Space or Enter on the ✕ button, or on **Cancel**, closes the dialog without a required-field message, and focus returns to the opener.
- [ ] Enter on **Save** with an empty Item shows the required-field message and keeps focus in the form.
- [ ] After **Save** on an edited purchase, focus returns to that purchase's **Edit** button.
- [ ] Tab from inside an open dialog stays inside the dialog.
- [ ] Screen-reader check (optional): the Add Item, Manage, and Settings dialogs are announced by their headings, and a saved item is announced once.
- [ ] Contrast: muted grey text, the red Add Item button, danger buttons, and the header text remain readable. At last check, muted text on white was about 4.9:1, white on the red button about 6.1:1, and the danger text on its pink background about 6.9:1.

## 31. Recipient details

- [ ] On the main screen, tap a recipient card. The detail view opens and shows the recipient's name, total spent, Stocking total and item count, and Gifts total and item count.
- [ ] Tap **Stocking**. Only Stocking items show. Tap **Gifts**, then **All**. The selected button is marked by a check mark and by its pressed state.
- [ ] Edit an item. Save. The detail view returns for the same recipient with totals updated.
- [ ] Edit an item and choose a different recipient. Save. The item disappears from this recipient's detail view.
- [ ] Edit an item and tap Cancel. The detail view returns with no change.
- [ ] Delete an item and confirm. The detail view stays open with totals updated. Delete the last item and confirm an empty-state message appears instead of the view closing.
- [ ] Add a purchase from the main screen for this recipient. Reopen the detail view and confirm the purchase is listed.
- [ ] Close with the ✕ button. Focus returns to the same recipient card.
- [ ] Open a recipient with no purchases. The totals show $0.00 and 0 items, with a message that explains how to add one.
- [ ] Keyboard: Tab to a recipient card, press Enter or Space to open, and press Space on the ✕ button to close.
- [ ] Escape closes the detail view and returns focus to the card. (Manual: automated browser runs could not confirm Escape.)
- [ ] iPhone (320 to 430 px wide, and landscape): the detail view fits the screen, scrolls inside itself, and keeps the category buttons, Edit, Delete, and ✕ reachable. Long item names wrap.

## 32. Barcode scanning

Barcode scanning is not currently offered, and the app does not request camera access.

## 33. Privacy check before release


Run these checks before every push or release.

- [ ] The repository contains no real names, purchases, budgets, or store details.
- [ ] The repository contains no backup JSON files, no spreadsheets (`.csv`, `.xls`, `.xlsx`), and no exported localStorage.
- [ ] `git status` shows only the files you intended to change.
- [ ] The staged diff (`git --no-pager diff --cached`) is reviewed before any commit is pushed.
- [ ] Test fixtures and test output contain synthetic data only.

## 34. Release checks for schema 4 (Wishlist and Purchased)

Checks are grouped by what they cover. Items marked **simulated** were run in a desktop browser with synthetic data and a mobile-sized viewport. They are not iPhone results.

**Real-device acceptance: PASSED (user-verified manual iPhone testing).** The checks in the "Real-device acceptance" group below were run by the project owner on a real iPhone. Simulated checks in the other groups were run in a desktop browser and are not iPhone results. The iPhone model and iOS version are not recorded here.

**Real-device acceptance (user-verified, iPhone)**

- [x] Manage Children: focusing the child Name field does not cause unwanted automatic zoom.
- [x] Manage Children: focusing the Budget field does not cause unwanted automatic zoom.
- [x] Manage Children: the keyboard does not make Save, Cancel, or Close unusable.
- [x] Manage Children: closing returns to the normal app view.
- [x] Manage Children: portrait and landscape are acceptable.
- [x] Search: the control is clearly recognizable as a search field.
- [x] Search: typing makes the active-search state understandable.
- [x] Search: Clear Search works, and clearing it does not reset the selected filters.
- [x] Add Item: Child starts blank, a random recipient is not selected, and search text does not populate Child.
- [x] Add Item: Wishlist is the default Status.
- [x] Add Item: a Wishlist item can be saved without an estimated price, or with one.
- [x] Add Item: Purchased requires a price.
- [x] Mark as purchased works correctly.
- [x] Wishlist to Purchased updates the item and spending correctly.
- [x] Purchased to Wishlist shows the confirmation. Declining leaves the item unchanged. Accepting removes the item from Purchased spending, and a retained price behaves as a Wishlist estimate.
- [x] Wrapped behavior is correct after status changes.
- [x] Status and Category filters are understandable, and they work together naturally.
- [x] Purchased spending and Wishlist estimates are clearly distinguishable.
- [x] Recipient details are understandable and usable on the phone, and Mark as purchased works from the phone UI.


**Search and Add Item (simulated)**

- [ ] Search has a visible label, icon, placeholder, and a Clear button when text is entered.
- [ ] Search status shows the match count, or "No items found" with the query.
- [ ] Clear Search empties the field, removes the status text, and keeps the focus in the search field.
- [ ] Opening Add Item leaves Child blank, even after searching or filtering.

**Manage Children (simulated)**

- [ ] Child name and budget inputs are at least 16px, so focusing them does not auto-zoom in simulated Safari layouts.
- [ ] The viewport meta tag does not block pinch-zoom. The iPhone input-focus zoom checks are recorded in the real-device group above.

**Status and price (simulated)**

- [ ] A new item defaults to Wishlist. Wrapped is disabled, and the Price label reads "Estimated price, optional".
- [ ] A Wishlist item with a blank price saves with no estimate, shown as "No estimate".
- [ ] A Wishlist item with an explicit $0 saves 0 and shows "$0.00 estimate".
- [ ] A Wishlist item with an estimate saves that amount and shows "estimate".
- [ ] A Purchased item needs a price of 0 or more. A blank price is blocked.
- [ ] Editing loads the saved status and price.
- [ ] Mark as purchased opens the item as Purchased with its estimate prefilled. A blank price is blocked. Saving moves it to Purchased.
- [ ] Changing Purchased to Wishlist asks for confirmation. Declining changes nothing. Accepting keeps the price as an estimate and clears Wrapped.
- [ ] A Wishlist item is always saved with Wrapped off.

**Totals, budgets, and filters (simulated)**

- [ ] Purchased spent is the only spending total. Wishlist prices never count toward it.
- [ ] Budget progress, remaining budget, and overspending use Purchased spend only.
- [ ] The Wishlist estimate sums priced items. It reads "$X.XX+" when some items have no estimate, and "No estimates yet" when none do.
- [ ] Status (All, Wishlist, Purchased) and Category (All, Gifts, Stocking) filter independently and combine.
- [ ] Search combines with both filters. Status and category words are searchable.
- [ ] Recipient cards show Purchased spend and a short Wishlist line.
- [ ] Recipient details show Purchased and Wishlist totals, the same two filter groups, and Mark as purchased.
- [ ] Edit, delete, reassignment, and status changes update the dashboard and the detail view immediately.

**Spreadsheet import (simulated, CSV)**

- [ ] A file with no Status column imports every valid row as Purchased.
- [ ] Status values Wishlist, Wish list, Purchased, and Bought are accepted in any capitalization.
- [ ] A blank or unknown Status is a row error.
- [ ] A Wishlist row with a blank price imports with no estimate. An explicit 0 imports as 0.
- [ ] A Wishlist row that says Wrapped yes imports with Wrapped off and a warning. The row is still imported.
- [ ] The preview shows Status, price text, and Error and Warning labels. Cancel changes nothing.
- [ ] XLSX import keeps its existing SheetJS network dependency. Offline, it shows the documented message.

**JSON backups (simulated)**

- [ ] Export writes schemaVersion 4 with statuses, null Wishlist prices, and explicit zeros. It contains no totals, filters, search text, or recovery data.
- [ ] A V2 backup imports as V4 with stable recipient IDs and every item Purchased.
- [ ] A V3 backup imports as V4 with its IDs kept and every item Purchased.
- [ ] A V4 backup imports with statuses, nulls, and zeros preserved.
- [ ] An invalid V4 backup is refused before confirmation. Missing or unknown status, Purchased without a price, Wishlist wrapped, a malformed price or date, and an unknown recipient reference are all refused. The active data stays byte-identical, and no recovery copy is created.
- [ ] Confirming a valid backup creates one recovery copy of the previous raw data, verifies it, and then replaces the data.
- [ ] If the recovery copy cannot be saved, the import stops and the data is unchanged.
- [ ] A round trip (export, replace, import) restores IDs, statuses, nulls, zeros, dates, types, stores, wrapped values, and totals.

**Offline (simulated)**

- [ ] After one online visit, the app launches offline and renders migrated items.
- [ ] Add, edit, delete, mark as purchased, Purchased to Wishlist, search, filters, recipient details, JSON export, and CSV import all work offline.
- [ ] Excel import shows the documented message when offline.

**Service-worker transition (simulated)**

- [ ] A browser running origin/main 336a173 with synthetic V3 data updates to this build without clearing site data.
- [ ] The v14 cache replaces the v9 app cache. An unrelated cache survives.
- [ ] V3 becomes V4 exactly once. Exactly one recovery copy is created and contains the exact previous V3 raw string.
- [ ] Every migrated item is Purchased. IDs, dates, prices, stores, types, and wrapped values are unchanged. Purchased totals are unchanged overall and per recipient.
- [ ] The page reloads at most once, with no reload loop. Later reloads do not migrate again or create recovery copies.
- [ ] The scanner UI and its runtime are absent.

**Scanner (absence)**

- [ ] No Scan barcode button, no Barcode field, and no scanner dialog.
- [ ] No camera permission is requested.
- [ ] No barcode runtime is included in the app or in `APP_FILES`.

## 35. Privacy check before release (repeat)

Run the privacy check in section 33 again before tagging this release.
