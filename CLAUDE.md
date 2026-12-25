# CLAUDE.md — Pets Medic POS (project context)

> Claude Code reads this file automatically at the start of every session.
> Keep it accurate. It is the single source of truth for conventions.
> The full brief is in `HANDOVER.md`. Setup/run commands are in `SETUP.md`.

## What we are building

A **Windows desktop point-of-sale + inventory + double-entry accounting app** for
**The Pets Medic** (veterinary hospital + retail "Foods & Accessories") and
**Khosa Traders** (poultry-vaccine distribution), owned by the Khosa family in
Sargodha, Pakistan. It replaces an old off-the-shelf app ("Retail Plus") whose
source code is unavailable.

Two revenue streams:
1. **Retail sales** — products sold over the counter (food, accessories, medicines).
2. **OPD / clinic** — doctor consultation and service income.

Three branches: **Satellite Town, Queens Road, Bhalwal.**

The app must be **offline-first** (no internet at the shops), store data **locally**,
and be installable as a normal `.exe`. The staff are not highly technical; the UI
must be fast and hard to misuse. Primary language: **English**.

## Non-negotiables (do not violate these)

1. **Offline.** No feature may require the internet to work. Local database only.
2. **Append-only integrity.** Transactional records (sales, OPD, expenses, payments,
   stock moves, ledger) are **never edited or deleted**. A mistake is fixed by posting
   a **reversal**: a new negative ("minus") entry with a **mandatory comment**,
   displayed in **red**. No PIN is required to reverse. This is the core
   anti-tampering control — the reception staff must not be able to silently alter
   money records.
3. **Always reconciles.** Double-entry accounting. At all times:
   `Assets = Liabilities + Capital + Retained Earnings`. Every transaction posts
   **balanced** ledger rows. If a change would break reconciliation, it is a bug.
4. **Two businesses stay separate.** Every money/stock record is tagged
   `business = pets_medic | khosa_traders`. Reports can show each alone or combined.
   Never silently mix them.
5. **Back up before anything destructive.** A one-click backup (copy the SQLite file
   to a timestamped file) must exist and be offered before migrations/imports.

## Tech stack (decided)

- **Electron** desktop shell (Windows `.exe` via `electron-builder`, NSIS installer).
- **Renderer / UI**: reuse the existing single-file HTML/CSS/JS prototype
  (see `HANDOVER.md` → "What already exists"). Keep UI logic in the renderer.
- **Database**: **better-sqlite3** in the Electron main process. One local SQLite
  file per install, stored in the app's `userData` folder.
- **Main ↔ renderer**: `contextBridge` + `ipcRenderer`/`ipcMain`. The renderer never
  touches the DB directly; it calls a small, typed data API exposed on `window.db`.
- **No ORM.** Hand-written SQL in a thin data-access layer. Prepared statements.
- **Node.js 22+** required to build. See `SETUP.md`.

### Migration note — reuse, don't rewrite
The prototype already implements the full UI and a working double-entry engine over a
swappable `Store` layer (currently `localStorage`). **The main job is to replace that
`Store` layer with SQLite via IPC, not to rebuild the app.** Preserve the existing
screens, keyboard flows, and accounting functions.

## Data model (SQLite — target schema)

All money is stored in **PKR** as numbers. All transactional tables carry
`created_at`, `branch_id`, `user_id`, `business`, and a nullable `reversed_of`
(the id of the row this one reverses).

- `branches(id, name, code)`
- `users(id, name, role['counter'|'office'], pin_hash, branch_id)`
- `products(id, code, name, urdu_name, company, category, unit,
  sell_by_weight, cost /*weighted-avg*/, sale_price, trade_price,
  low_alert, expiry_req, is_service, business, active)`
- `parties(id, name, type['customer'|'supplier'|'both'], phone, business,
  opening_balance, notes, active)` — live balance is **derived from the ledger**,
  not stored.
- `sales(id, datetime, branch_id, user_id, customer_id, business,
  payment_method, is_credit, subtotal, discount, total, note, reversed_of)`
- `sale_lines(id, sale_id, product_id, qty, unit_price, discount,
  cost_at_sale, line_total)`
- `opd(id, datetime, branch_id, user_id, doctor, service_name, amount,
  payment_method, customer_id/*nullable*/, note, reversed_of)`
- `expenses(id, datetime, branch_id, user_id, category, supplier_id/*nullable*/,
  business, amount, payment_method, note, reversed_of)`
- `payments(id, datetime, branch_id, user_id, party_id,
  direction['in'/*recovery*/ | 'out'/*supplier payment*/], amount,
  payment_method, note, reversed_of)`
- `purchases(id, datetime, branch_id, supplier_id, business, total, note)`
  + `purchase_lines(id, purchase_id, product_id, qty, unit_cost)`
  — updates weighted-average `products.cost` and stock.
- `stock_moves(id, datetime, product_id, branch_id, qty_delta,
  reason['sale'|'purchase'|'adjust'|'opening'], ref_table, ref_id, cost)`
- `ledger(id, datetime, account, debit, credit, ref_table, ref_id, note,
  reversed_of)` — **append-only double-entry core.**
- `settings(key, value)` — opening balances, business names, cut-off date, etc.

**As built (schema v1, `src/db/migrations.js`)** — additions to the target above:
- `paid` on `sales`, `opd`, `purchases` (part-payment; the rest goes to AR/AP).
  `business` on `opd` and `payments` too. Walk-in = `customer_id NULL`.
- `adjustments` (manual stock corrections, note required) and `opening_entries`
  (cut-off balances: cash per method, stock per product, party AR/AP) — both reversible.
- `ledger` also carries `branch_id, user_id, business, party_id` (party set only on `ar`/`ap`).
- Append-only is enforced by **triggers** (UPDATE/DELETE abort) on every transactional
  table; a row can be reversed at most once (unique index on `reversed_of`).
- Chart of accounts: `money:<Cash|JazzCash|EasyPaisa|Card (old entries)|Bank>`, `inventory`, `ar`, `ap`,
  `capital`, `revenue:retail`, `revenue:opd`, `cogs`, `expense:<category>`, `stock_adjust`.
- Code: `src/db/ledger.js` (`post()` — the single money-mutation path),
  `src/db/transactions.js` (sale, OPD, expense, payment, purchase, adjustment, opening,
  reverse), `src/db/reports.js` (balance sheet, P&L, party balances).
  Test: `npm test` (`test/reconciliation.test.js`).
- v2: `opd.patient`, `opd.services` (JSON), `opd_lines` (medicines → stock + COGS);
  accounts `revenue:opd` (services) and `revenue:opd_products` (medicines).

**Opening balances & import** — the cut-off date is setting `cutoff_date`
(Settings → Opening balances). Every opening (cash, product opening stock, party opening
balance, imports) is dated `<cutoff> 23:59:59` and is refused until a cut-off is set
(`openingCtx` in `src/main/ipc.js`). `importProducts` / `importParties` in
`src/db/master.js` run in one transaction: `{dryRun:true}` previews (nothing saved); a real
import backs up the DB first. **Imports warn, they do not block** (owner's rule): a bad row is
left out with a `NOT IMPORTED:` warning (`left` count), a bad opening figure is dropped and the
product still imports. The only thing that refuses a file is no Business column and no
`defaultBusiness` (`needsBusiness`; the preview then asks PM or KT). Opening stock
≥ 90000 is ignored (with a warning) as Retail Plus placeholder stock; Retail Plus stock is never trusted —
opening stock comes from a physical count. An existing party's balance is never changed
by import. `scripts/retailplus-products.js` turns a Retail Plus export into the review
sheet. The Settings card shows opening capital per business
(cash + stock + AR − AP, reversals net out).

**v3 — returns, day-close count, audit (Retail Plus parity)** — `sale_returns` /
`sale_return_lines` and `purchase_returns` / `purchase_return_lines` (reason required;
`refund_method` = a money method or `'Account'`; reversible). A sale return refunds the net
price paid (bill discount shared pro rata), brings stock back at `cost_at_sale`, and posts
Dr revenue:retail / Cr money or AR, plus Dr inventory / Cr cogs. A purchase return sends stock
out at the invoice cost: Dr money or AP / Cr inventory. Over-returning is refused; a bill with
open returns cannot be reversed whole (reverse the returns first). In `state.js` returns join
the `sales` / `purchases` lists as negative entries with `table` set, so every report nets them.
`cash_counts` is a record, not a posting: staff count blind (counter never sees `expected`),
the office sees the difference in Day-end and Exceptions. `src/db/reports.js` has
`partyLedger` (statement), `productLedger` (stock card) and `exceptions()` (the audit checks;
Reports → ⚠ Exceptions). Receipts: `src/main/receipt.js` builds them from the saved record (no
cost), settings `receiptHeader/Footer/autoPrint/silentPrint`. Tests: `test/returns.test.js`.

**v4: vouchers, two businesses at the counter, orders, Retail Plus history**
- Accounts added: `money:Bank`, `money:Safe`, `drawings` (reduces capital, never an expense),
  `interco` (between the businesses: + = due from the other, − = due to it; nets to 0 combined),
  `revenue:other` (other income, discount received), `expense:Discount allowed`.
  Net profit = gross profit + other income − expenses. A ledger entry may carry its own
  `business`; `post()` checks each business balances on its own.
- `vouchers` (append-only, reversible): `cashout` (skimmed cash; needs who took it and why; to
  Safe, Bank, owner = drawings, or other business = interco on both sides), `transfer` (between
  money methods), `income` (other income), `journal` (office only; money, expense, AR/AP with a
  party, capital, drawings, interco, other income: never stock, sales or COGS; needs a narration).
- `payments.discount`: recovery discount = Dr Discount allowed; supplier discount = Cr other income.
- `orders` / `order_lines`: customer and supplier orders, paperwork only (no ledger). Only the
  status changes (open → done/cancelled). `print_log` records every print (duplicate copies marked).
- Counter: setting `counter_business` switches the counter between PM and KT (KT: blue bar, "Sale
  invoice", no OPD). Counter may open customer/supplier accounts (no opening balance), see and
  print statements, make orders and vouchers. Screens in `src/renderer/accounts.js`.
- Office: Reports → Compare (two periods), Monthly trend (app months + Retail Plus months),
  Vouchers (+ journal), Retail Plus history. Stock → Reorder (rate of sale, days of cover, makes
  the supplier order) and Slow / dead stock. `stockPlan()` in core.js has no cost data.
- Retail Plus history: Retail Plus keeps everything in SQL Server (`Retail_Plus` on `RPSERVER`).
  `scripts/Export Retail Plus data.cmd` (run on that PC) takes a COPY_ONLY backup and writes every
  table to CSV. Settings → Retail Plus history reads the folder into `retailplus_history.sqlite` in
  userData (`src/db/history.js`): read-only, never posted into the books; the previous copy is kept.
- Tests: `test/vouchers.test.js`, `test/history.test.js`, `test/import.test.js`.
- Smart App Control also blocks `node_modules\electron\dist\electron.exe`, so `npm run smoke`
  cannot start on the owner's PC. `node test/ui-serve.js` runs the real IPC handlers in plain Node
  on a temp DB and serves the renderer at http://localhost:5178/ for checking in a browser.

**v5: closing, branches, reminders, updates (owner's decisions of 2026-12-03)**
- Closing (`src/db/periods.js`, enforced in `post()`): `day_closes` / `month_closes` are append-only
  close/reopen events; the latest event decides. A closed day or month takes no postings. The
  counter closes the day after a cash count and may reopen it with a reason; only the owner closes
  or reopens a month. Reversal: counter = current calendar month only; owner = any open month.
  An entry from a closed DAY is reversed TODAY (the closed day keeps its figures; Today shows it
  under "Corrections to earlier days"). An entry in a closed MONTH cannot be reversed: use a
  journal in the open month. Stock comes back on reversal.
- Branches: one PC per site, setting `current_branch_id` (1 ST, 2 QR, 3 BH, 4 KT; chosen in
  Settings → Branches only before the first entry). Stock transfers: `stock_transfers` (+ lines),
  `.pmtransfer` note file, accounts `branch:<id>` at the sender's cost; stock moves use reason
  'adjust' with ref_table 'stock_transfers'. Branch files (`src/db/branches.js`): `.pmbranch` =
  VACUUM INTO copy + `export_info`; Satellite Town keeps the newest per branch in
  `userData/branches/<CODE>.sqlite` and Reports → All branches reads them side by side (never
  merged into its own books). Checks: books balance, unmatched/short transfers, stale files.
- Counter business (0.2.2, owner's decision): each PC's counter works for ONE business, setting
  `counter_business`, chosen by the owner in Settings → Branches (`db:setCounterBusiness` needs the
  PIN). Choosing the branch sets it too (KT → khosa_traders, clinics → pets_medic). The counter has
  no PM/KT switch any more; owner screens still show both businesses.
- Ageing (`R.ageing`, FIFO) and owner alerts (`src/db/alerts.js`) on the dashboard.
- Auto-backup (`src/db/autobackup.js`): daily on open (keep 30), hourly rolling, on close (keep 10),
  optional second folder `backup_copy_dir`.
- Parties: address, farm_name, whatsapp, contacts (JSON). KT customers must have name, address,
  farm name, WhatsApp (`src/renderer/people.js`). `pets` (optional), OPD `pet_id`, `next_due`,
  `next_due_for`. Ready reminder messages (wording in setting ui.messages): WhatsApp opens via
  wa.me only when online, else copy; every message is logged in `message_log`.
- Update from USB: `npm run build:win` then `npm run make-update` → `dist\PetsMedicPOS-update-<v>.pmupdate`
  (the app.asar). Settings → Update the app backs up the DB, swaps app.asar after exit (old kept as
  app.asar.old) and restarts (`src/main/updater.js`). Bump `version` in package.json each release.
- Retail Plus direct read: Settings → Retail Plus history → Read from Retail Plus runs the bundled
  `scripts/export-retailplus.ps1 -NoPrompt` (included in the build); a SQL login, if asked for, is
  typed by the owner and passed to that one run in env `RP_SQL_PASSWORD` (never saved). Statements
  have a "📜 Retail Plus" button (matched by name).
- v6 bank receipts: `payments.bank_ref` / `bank_account` / `receipt_file`. A Bank recovery needs the
  bank reference / TID; a reference already on a live (not reversed) payment is refused. Receipt
  photos are copied to `userData/receipts` (picked in the main process). Reports → Bank receipts
  (`R.bankReceipts`, plus branch files via `B.bankReceiptsAll`) is the accountant's list.
  Bank is offered at Recovery / Supplier pay even though it is not in `payment_methods` (that list
  also drives the cash count, where Bank does not belong).
- UX pass (0.2.4): counter bar shows the daily screens, the rest sit under "☰ More" (`COUNTER_ACTS`
  4th field = daily). Keys: F2 product search, F9 saves the current screen (`SAVE_KEYS`), Esc closes a
  popup, ↑↓ move in product search. `<select data-search>` becomes a type-to-search box
  (`makeSearchable` in core.js; the real select stays hidden and keeps the value). Reports are in
  five groups (`REPORT_GROUPS`, `rTab` decides the group). Settings has tabs (`SETTINGS_TABS` /
  `sTab`: Shop, This PC, Books, Retail Plus); alerts carry `settings:` to open the right tab.
  Dates are forced to day/month/year with Electron switch `lang=en-GB` in main.js.
- Look B (0.2.5, owner's choice): counter = white header with tabs and F-keys (`FKEYS`: F1 Sale,
  F3 OPD, F4 Orders, F5 Expense, F6 Recovery, F7 Today), dark status bar (`#status`), sale screen
  = results table + "Often sold" on the left, receipt-style bill on the right; 1–9 pick the payment
  method when no box has focus. Accent colour `--acc`: green for Pets Medic, blue for Khosa Traders
  (`body.kt`). Owner side = green sidebar in groups (`ONAV`, `goO`, `navOn` in core.js) beside an
  `ohead` header with the business switch; Reports pages show only their group's pills.
- 0.2.6: compact sizes (body 13px, Segoe UI Variable), selected tabs/pills = raised white chip with a
  shadow on a grey track, sidebar 188px. App icon = paw: `src/assets/icon.ico` (window icon in
  main.js), `build/icon.ico` (installer). Installed by hand on this PC: the icon is also copied to
  `resources\icon.ico` and the Desktop / Start-menu shortcuts point at it (the exe keeps Electron's icon).
  Exact-size screenshots without Electron: scratchpad-style CDP script like `test/ui-browser.js`.
- 0.2.7–0.2.9: selected-tab shadow is green (`--accsh`). Closing the main window destroys every
  other window (a hidden print window used to keep the app alive unseen). Receipt button (`.rcpt`)
  opens an 80 mm preview (`previewReceipt` in core.js → `db:receiptPreview` → `receiptParts` in
  receipt.js, shown in a shadow root) with a Print button. `scripts/make-update.js [buildFolder]`
  takes the build folder, so a locked `dist\win-unpacked` can be avoided
  (`electron-builder --config.directories.output=dist/bXXX`).
- 0.2.10 (code layout, no screen change): CSS lives in `src/renderer/styles/` (base, screens,
  layout, sale, owner), one property per line; `index.html` only links them. All JS is formatted
  by Prettier (`.prettierrc.json`: width 100, single quotes, double quotes in `src/renderer`);
  run `npm run format` after editing. Screen HTML inside template literals is split one block
  tag per line; keep it that way (only whitespace between block tags, never inside
  textarea/pre/option).
- 0.2.11: icons are Bootstrap Icons, bundled offline in `src/renderer/vendor/bootstrap-icons` (font + css,
  MIT licence). Use `icon("name")` in screen HTML, never emoji. `toast()` turns a leading ✓ / ⚠ / 🖨 into an
  icon and still sets text safely. office.js was split into the five owner-*.js files (same globals,
  load order in index.html matters only for top-level code). The old Retail Plus program copy was removed
  from the project folder (Recycle Bin); the prototype was in `old/prototype.html` (removed 2026-12-10, still in git history).
- 0.2.12 (owner's requests 2026-12-03): no black status bar. Sale search: Unit column; Company column
  only for Khosa Traders. Pets Medic counter has no Orders or Vouchers in More. Credit shows red
  (`payLabel`, "Credit given" box, "Money collected by method" card from `moneySplit`). Recovery is
  two columns: form, who owes (unpaid > 7 days flagged red, from `db:ageing`), insights on the left;
  the selected customer's statement as a document on the right. Documents (`documents.js`: statement,
  day summary) show in a shadow root and save as PNG via `db:savePicture` (`src/main/picture.js`,
  hidden off-screen window; confirmed working in the installed app on the owner's PC, 0.2.13). **Blind count changed (owner's decision):** the count is still typed
  without seeing the books, but once saved, `db:daySummary` (`R.daySummary`, refuses before a count)
  shows start of day / in / out / should be / counted per method with plain-language checks
  (`countVerdict`). It opens after Save count and after Close day. Test: `test/daysummary.test.js`.
  Prettier now formats CSS and HTML too (`npm run format`; vendor files are in .prettierignore).
- 0.2.13: statement lists each bill's products (`entryItems`). Recovery lists have a full-screen view
  with search (`fullList`, `owesFull`, `recFull`). Owner **Insights & forecast** (`owner-insights.js`,
  Reports group `insights`, sidebar under Sales): `insightsFor(business, days)` works from `S` only —
  high runners, forecast (last 3 full months weighted 3:2:1, blended with this month's pace after a
  week, ±30% six-month trend; months before the first sale are not zeros), order soon (stock < 1
  month), reduce stock (> 3 months), not selling (no sale 60 days), selling less (−40%). Monthly /
  Quarterly / Annual = last 30 / 91 / 365 days vs the same length before. `insightStrip()` shows the
  headlines on Home, the Sales report and Monthly (T.P.M).
- 0.2.15: **Business mode.** The owner header switch is The Pets Medic | Khosa Traders (no "Both"):
  `setMode(b)` saves the PC's `counter_business`, and `bizF` always equals `CB()` (set in
  `refresh()`), so counter and owner screens follow one business; `body.kt` colours the owner side
  too. Report pills carry a business (`["opd", …, "pets_medic"]`, `["company", …, "khosa_traders"]`,
  T.P.M = PM); doctors/services/OPD markup hidden in KT. Owner sidebar is three groups (Today /
  Reports / Manage). Removed as duplicates: Compare periods (Insights + Monthly trend cover it),
  Balances (= Who owes / we owe), the settings "Counter works for" select (= mode switch), the
  settings "Day-close export" (it wrote JSON under an Excel label). Retail Plus history is read
  under Settings → Retail Plus history. **All branches** is its own page (`owner-branches.js`):
  file status, Bring in / Save branch file / branch Excel, period switch, a card per branch with
  growth vs the period before, findings, compare bars, sales per day, best sellers, all figures,
  one Excel download. **Any PC** can bring in the other branches' files (only its own is refused);
  `combined()` adds `prev`, `top`, `daily` per branch. Day close at the counter: the day summary
  has **Save day files** = `<CODE>_<day>.pmbranch` + `<CODE>_<day>.xlsx` (`src/db/workbook.js`,
  selling figures only, no cost/profit). Test: `test/branchcombine.test.js`. `test/ui-serve.js`
  file picker returns the files in env `UI_PICK` (";"-separated).
- 0.2.16: **Owner report** (sidebar Reports → Owner report, `owner-report.js` + `src/db/ownerreport.js`,
  IPC `db:ownerReport({month})`): the auditor's Oct–Nov dashboard rebuilt from the books for any month
  vs the month before, both businesses, every branch file (`B.withSources`). Month / previous / Compare
  switch; 6 KPIs (KT sales, collected, owed, days of sales owed, clinics sales, clinics net profit);
  verdict; KT sales by supplier range (= product company, click → products), money in vs out,
  payments (amber = payee with no purchase ever, red = owed and unpaid); clinics P&L branch by branch
  (rent/salaries/electricity split by expense-head name), daily shop vs OPD lines, items; customers by
  behaviour (Paid this month / Bought, unpaid / Reduced, no receipt = discounts + journal credits /
  No activity / Settled / Paid in advance); margin by product with the clinics' margin line; prices ≥10%
  below the month's median; red flags (own checks + every branch's `R.exceptions`). Own CSS (`OR_CSS`)
  so **Save as web page** is a standalone copy; **Excel** has a sheet per section. Branch colours now use
  the dataviz categorical order.
- 0.2.17: counter button **Card → Bank** (owner's request). Migration v7 swaps it in setting
  `payment_methods`; old Card entries stay on `money:Card`. Bank is left out of the day-close count.
- 0.2.18: counter OPD screen heading shows the number of visits today (reversed ones not counted).
- 0.2.19 (owner's request 2026-12-04): **Owner report for any period** and **"where does this come from?"**.
  `db:ownerReport({ cur: {from,to}, prev: {from,to} | 'before' | 'year' })`; with no period it opens on the
  month of the latest entry (`drill.latestDay`). `rangeOf` gives each period's `label` / `short` / `days`;
  every heading, column and file name uses them (`orL` / `orS` in owner-report.js; no month names are
  hard-coded). Header: period presets + own dates; Compare with = period before / a year earlier / own dates.
  `src/db/drill.js` traces any figure: `trace` (ledger rows for accounts, grouped by record; `direction`,
  `refTables`, `party`, `reversals`), `lines` (sale lines with cost; `noCost`), `parties`, `statement`,
  `entry` (record + lines + postings + reversal), `dayBook` (per branch: records, money start/in/out/end,
  counts, closed). IPC `db:trace/traceLines/traceParties/statementOf/entry/dayBook/latestDay` (owner only).
  `src/renderer/owner-explain.js` = the side panel (`explain(view)`, `xpA(view, text)` makes any number a
  link; views stack with Back; every list downloads as Excel/PDF) and the **Day book** page (sidebar Today).
  Every KPI, clinic cell, product, payee, customer, price row, margin bar, daily-chart day and red flag
  (`flag.drill` from `drillFor` in ownerreport.js) opens its entries; formulas show how a figure is built
  (sales, collected = sales − credit + recovered, paid out, days owed, gross/net profit, expense heads).
  Sales / OPD / Day-end / Cash book rows link to the record or the day (`xpRec`, `xpDay`).
  **PDF report** (`orPdf`): landscape, every section from `orSheets()` (same tables as the Excel), page x of y.
  `pdfDownload` (core.js) is landscape for wide tables, has page numbers, and `pdfText` swaps characters the
  PDF fonts lack (− — · ▲ ▼). Fixes: "Staff meal / tea" was counted as Salaries (each expense head now goes
  to exactly one row, `HEAD_ROWS`); `creditGiven` is now net of reversed credit bills and returns to account,
  so sales − credit given + recovered = money collected. Test: last test in `test/branchcombine.test.js`.
- 0.2.20: the explain panel and Day book use the app's compact sizes (panel 12px, tables 11.5px, 640px wide).
  PowerShell 5 `Set-Content -Encoding utf8` writes a BOM: never use it on package.json (electron-builder fails).
- Trial data (2026-12-04, owner's request): this PC's books were replaced by Oct–Nov 2026 loaded from the
  Retail Plus PDF reports (`Project work/Trial load Oct-Nov 2026`: branch files, load-report.txt, loader
  scripts; old data in `backups/before_octnov_trial_*`). Cut-off 2026-09-30. It is a trial: clear it before
  going live. `test/ui-serve.js` takes env `UI_DB=<file>` to start from a copy of a database (+ its branches folder).
- 0.2.21 (owner's improvement list, Phase 1, 2026-12-05). Schema **v8**: payments rebuilt so a
  recovery may be a pure write-off (amount 0 + discount, note required); `sale_lines`/`opd_lines` keep
  `list_price` + `price_reason`; `sales.discount_reason`. **Counter controls** (`src/db/controls.js`, owner sets
  them in Settings → Shop, stored in `ui.controls`): a price ≠ list needs a reason; a discount above X% (10)
  of the bill needs a reason; every expense needs a note ("Misc…" always); the counter reverses only today's
  entries (`counterReverseRefusal`); stock transfers are owner-only. Checked in transactions.js, not just on
  screen. Owner reversals of older entries show as **late corrections** (`R.lateCorrections`) in the day
  summary and on Home. **Red flags**: prices changed at the counter, a clinic >15 points of margin from
  every other clinic (`marginOutliers`), Rs 0 OPD that used stock, PC clock going backwards (and a warning
  at start, `R.clockCheck`). **Data health** card on owner Home (`R.dataHealth`). Errors: `src/db/errors.js`
  shows plain sentences, raw SQLite / bug errors go to `userData/logs/errors.log`. The app's own dialogs
  `askConfirm` / `askReason` (core.js, Enter = OK, Esc = Cancel) replace `confirm()`. Bugs fixed: `isDay` in
  ipc.js had lost its backslashes (branch Excel / day-end Excel never saved); `HEAD_ROWS` in ownerreport.js
  had literal backspace characters instead of `\b`, so "Rent" / "Light" never matched. **Lesson: patching
  files through a shell heredoc eats backslashes — use the Edit tool for anything with a regex.**
  Retail Plus trial loader (`Project work/Trial load Oct-Nov 2026/loader`): order-book lines are parsed as
  whole tokens ("5 ltr 3900.00" was 390 units at Rs 0); `node load.js <db> <out> --dry` lists suspicious
  lines. Tests: `test/phase1.test.js`.
- 0.2.22 (owner's list, Phase 3, 2026-12-05). Schema **v9**: `parties.credit_limit` (NULL = none), `opd.weight_kg`,
  `opd.vaccines` (JSON list), `opd.treatment`. **Credit limit**: only the owner sets it (profile box, party
  import column `credit_limit`; `db:saveParty` from the counter drops the field). A credit bill/visit over the
  limit asks the counter (`creditLimitOk` in people.js) and is a red alert + exception `over_credit_limit`
  (`R.overCreditLimit`). **Pet history**: OPD form has weight / vaccines given / treatment (`T.petRecord`
  validates), History button beside the pet, `petHistoryModal`, **vaccination card** (`vaccinationCard`, prints
  through `db:printDoc`, Save as picture). Sale screen: large **Change due** / "Still to pay" under Received
  (`drawChange`); line Price/Discount boxes hidden until **F8** (`togglePriceBoxes`); payment buttons pick by
  index and escape the name. **Whole rupees**: `money()`/`num()` round to whole rupees; quantities and weights
  use `qty()` (2 decimals); chart labels `shortAmt()` (4.5k, 125k, 1.2M); the receipt and the explain panel the
  same (`xpQ` for quantities). Dates shown dd/mm/yyyy (`dmy`), receipts too. Owner report: contents bar is
  sticky below the header; `orHbars` measures labels (column up to 45% wide, then "…", full name in the tooltip).
  7-day bars on Home show the amount. **Same-days comparison**: `B.previousPeriod` — 1st–5th of a month vs
  1st–5th of the month before, a whole month vs the whole month before, other ranges vs the same length just
  before; the owner report cuts the comparison to the days so far while the period is still running (not when
  the owner picks own dates). Tests: `test/phase3.test.js`, 4 new steps in `test/ui-browser.js`.
- 0.2.23 (owner's requests 2026-12-05). **Owner report "Show": Both / Khosa Traders / The Pets Medic** (`orBiz`,
  `orSetBiz`): one business hides the other's section, KPI tiles become that business's sales, collected, owed,
  days owed, gross and net profit (`orBizKpis`), customers/margins/red flags (`orFlagsShown`) and the summary
  follow it, and the Excel/PDF drop the other business's sheets and rows (`orSheetsFor`). Every other owner
  screen already follows the header switch (`bizF`). **Price sheet** (Products → "Price sheet (edit like
  Excel)", `src/renderer/owner-pricesheet.js`): the product template's columns as editable cells; changed
  cells yellow, Save changes = `db:saveProductSheet` (owner only, backup first, one transaction, a bad row saves
  nothing). Stock and cost read-only. Enter/↑↓ move in a column; a column pasted from Excel fills down.
  Schema **v10** `product_changes` (append-only): every changed product field with old → new, user, time and
  source (form / sheet / import), logged in `saveProduct` (`logProductChanges`); Products → **Change log**
  (`db:productChanges`). Note: each PC has its own product list, so a price changed on one PC does not reach
  the others yet. Tests: `test/pricesheet.test.js`, 2 new UI steps.
- 0.2.24 (owner's decision 2026-12-05, **replaces the 0.2.15 "Business mode"**): the owner header switch is
  **view-only**. `bizF` = the owner's view; `PCB()` = this PC's counter business (setting `counter_business`);
  `CB()` = the business on screen (`bizF` in owner mode, `PCB()` at the counter), so every screen that used
  `CB()`/`isKT()` follows the owner's view without touching the counter. `setMode(b)` only sets `bizF`; the
  view survives `refresh()`, and Back to counter returns to `PCB()`. The counter's business is changed only in
  Settings → This PC ("This PC's counter works for", `saveCounterBusiness` → `db:setCounterBusiness`, owner
  only). Choosing the branch still sets it too. The owner's "This branch in Excel" uses the viewed business.
- 0.2.25 (owner's request 2026-12-06): the owner section is labelled **Admin** on screen (counter button,
  "Admin login", sidebar "Admin · <branch>"). Code names (`mode === "office"`, owner-*.js) and words that mean
  the person (owner's drawings, pet owner, Owner report, the signature line) are unchanged.
- 0.2.26 (owner's request 2026-12-06): brand artwork. `scripts/make-brand.js` builds `src/brand-data.js` (data
  URLs, UMD) from `src/assets/brand/source` (not packaged): PM badge from pm-logo.jpg, PM pad bands/side bar/
  whole pad (×2 for print), KT logo (keyed from the mock-up, then cleanLogo(): each colour area rebuilt crisp at 6× the mock-up size, hen/chick kept). Saved pictures are drawn at 3× (src/main/picture.js). The KT letterhead was too small to print
  sharp, so it is **redrawn as vector** in `scripts/kt-letterhead-svg.js` (same 588-unit frame, wording, colours; text never squeezed: lengthAdjust="spacing").
  `src/letterhead.js` (UMD) gives `brand(biz)` and `a4Page(biz,{title,css,body})` (A4, bands fixed so they repeat
  on every page). Used in: app header logos (core.js), 80 mm receipts (logo), statements, A4 copy of any
  receipt (`db:printInvoiceA4`, logged in print_log → DUPLICATE), OPD visit on the business pad
  (`db:printPrescription`, no prices), on-screen documents (documents.js docHeader/docFooter, always A4 length;
  `docPrintPage` for printing). Print/picture windows load HTML from a temp file (`src/main/htmlfile.js`), not a
  data: URL (size limit). Tests: `test/branding.test.js`.
- 0.2.27 (owner 2026-12-06): one KT logo everywhere (no dark disc), compact KT header band (588x112), A4 invoice in
  letterhead colours (receipt.js a4Css/INK), statements print and save as PDF on the letterhead (statementPage/
  statementPdf in core.js, saveDocPdf in documents.js, db:savePdf → src/main/pdf.js printToPDF, vector A4).
- 0.2.28 (owner 2026-12-06): Khosa Traders A4 invoice and statement use the owner's Retail Plus "Customer Ledger"
  layout (`src/main/rpformat.js`: logo | name, address, phones | QR; heavy rule; dark table head, shaded rows,
  dark closing bar; printed time at foot). The QR holds the document as plain text (owner chose offline text over a
  web link); made with npm `qrcode`, checked in tests with dev-only `jsqr`. Pets Medic keeps its pad letterhead.
  `db:ledgerPdf` saves the ledger as PDF. In a bare Electron script add app.on("window-all-closed") or the 2nd
  hidden window load fails (not an app bug).
- 0.2.29 (owner 2026-12-06): the KT logo is **traced vector** (`vectorLogo()` in make-brand.js: marching squares on
  each colour, smoothing that keeps real corners, ring edges snapped to the fitted true circle, navy + gradient
  orange paths; only the hen/chick stay a small picture), so zooming a PDF never shows pixel edges. `kt-logo.png`
  is kept on disk. On-screen documents (Recovery "Customer history", day summary, vaccination card) are back to the
  plain look (`SCREEN_CSS` in documents.js); print, PDF and Save as picture still use the letterhead.
- 0.2.30 (owner 2026-12-06): long A4 letterhead printouts/PDFs have the top band on the **first page only** and the
  bottom band at the foot of the **last page only**. `a4Page` no longer uses fixed bands; `paginate()` in
  letterhead.js (run by `loadHtml` in src/main/htmlfile.js via executeJavaScript, only for a4Page pages; the page
  itself has CSP `script-src 'none'`) moves the body onto 296.6 mm sheets: tables split between rows with their
  column headings repeated and column widths locked, small blocks never cut; if the footer does not fit under the
  last rows they move to a new sheet. Print and PDF windows get JavaScript only for these pages (`printPrefs`).
- 0.2.31 (owner 2026-12-06): **counter Period report** (`src/renderer/counter-report.js`, button "Period report" on
  the Today screen). From / To + quick picks (Yesterday, Last 7 days, This month, Last month); preview, **PDF** on
  the letterhead (`saveDocPdf`), **Excel** (sheets Summary, Day by day, Expenses by head, Recoveries, Supplier
  payments, All entries) and **Print**. Built from `S` only (counter snapshot, no cost): the Today figures added up
  per day (`counterPeriod`, uses `moneySplit`), one business (`CB()`). "List every entry" is ticked for periods of
  7 days or less; longer PDFs point to the Excel instead. Test: `test/counterreport.test.js` (runs the renderer
  code in a vm sandbox).
- 0.2.32 (owner 2026-12-06): **formatted Excel**. `src/xlsxstyled.js` (UMD, `window.XLSX_STYLED.build({accent,
  sheets})`) writes the .xlsx XML itself and zips it with SheetJS's `XLSX.CFB` (the community SheetJS writes no
  styles; no new download). Sheets = title + subtitle + blocks (section heading, letterhead-colour header row,
  banded bordered rows, bold total row); amounts `#,##0` with negatives red and zero as "–", dates as real Excel
  dates (`t: 'date'` with yyyy-mm-dd values), gridlines off, header frozen, A4 fit-to-width, page x of y. Used by
  the counter Period report Excel. Other Excel downloads still use plain SheetJS (`xlsxDownload`).
- 0.2.33 (owner 2026-12-06 "format all"): **every Excel download is formatted**. `XLSX_STYLED.fromAoa(name, aoa, opts)`
  turns a plain row list into a styled sheet (blank rows split blocks; leading one-cell rows = title/subtitle or
  block heading; a text-only row = header, even with no rows under it; last row "Total…/All…" = total row; column
  type guessed from header + values: date/money/int/num/plain/text; %/margin/average rows shown as plain numbers).
  Callers: core.js `xlsxDownload(name, aoa, {plain})` (report exports, explain, product changes, day book);
  owner-products Products + Parties **import templates use `{plain:true}`** (header in row 1, loads back);
  owner-branches all-branches workbook; owner-report `orExcel`; Node `src/db/workbook.js writeWorkbook(file,
  sheets, {business,title,subtitle})` (ipc `excelOpts`, KT #1f4f9e / PM #26206b). No `XLSX.write`/`aoa_to_sheet`
  left in renderer exports (test/xlsxformat.test.js checks). Tests 99 pass, UI 33 ok.
- 0.2.34 (owner 2026-12-06): **counter Stock tab + stock received at the counter**. Schema **v11**:
  `stock_receipts` (+ `stock_receipt_lines` with optional expiry; required when `expiry_req`) — paperwork,
  decided once (trigger), never deleted. `src/db/receiving.js`: `recordStockReceipt` (counter, no cost),
  `approveStockReceipt` (owner: costs + paid → `recordPurchase`, links `purchase_id`, notes qty changes),
  `rejectStockReceipt` (reason). ipc `db:saveStockReceipt` (bill photo via `pickReceipt` token),
  `db:approveStockReceipt` / `db:rejectStockReceipt` (requireOffice), `db:openStockBill`. State
  `S.stockReceipts` (no cost). Counter: `src/renderer/counter-stock.js` — Stock tab on both businesses
  (code, name, KT company, unit, qty, waiting qty, sale price, expiry on last delivery, Low/Out; filters
  All/Low/Out/Deliveries) and "New stock arrived". Owner: Stock → **From the counter** (`SK.counter`,
  `approveRcvModal`, cost prefilled from last purchase) + Dashboard alert. Owner decision in memory.
  Test `test/stockreceipt.test.js`. Tests 104 pass, UI 33 ok.
- 0.2.35 (owner's tidy-up 2026-12-06, "Do 1–4"): duplicate views folded, nothing deleted from the books.
  (1) Report pills **Monthly trend** and **Monthly (T.P.M)** removed: the trend is `trendCard()` at the bottom
  of Sales → Insights & forecast ("Month by month", `#trendbox`); T.P.M is `tpmRun(f, t, outId)` drawn under
  Profit & loss for the same dates (PM only). (2) **Data health** card off Home: its lists are in Reports →
  Exceptions (`#xdh`), and alerts.js adds one 'info' alert "N things to tidy…" opening Exceptions.
  (3) **Cash book** pill removed: Day book page has a view switch `dbView` = day | cash (`cashBookCard`).
  (4) Owner report **Save as web page** removed (PDF + Excel stay). Report pills now 10. Fixed: Day book
  blank on a database with no entries (`ownerLatestDay` → `true`). Tests 104 pass, UI 33 ok.
- 0.2.36 (owner 2026-12-06 "Build 1–4"): **financial statements**. Sidebar "Profit & balance sheet" →
  **Financial statements**; Reports group `profit` ("Statements") pills: pl, bs, **cashflow**, **tb**,
  **stockval**, **expmonth** (`src/renderer/owner-statements.js`, `src/db/statements.js`, ipc
  `db:cashFlow` / `db:trialBalance` / `db:stockValueAt` / `db:expensesByMonth`, all requireOffice).
  Cash flow = direct method: each money:* row classed by the other accounts of the same record
  (`classify`: revenue → sales/opd, ar → customers, ap/inventory → suppliers, drawings, capital, interco,
  revenue:other, expense:*; money↔money = moved, not a flow); start + change = end; "why cash differs
  from profit" bridge (NP − ΔAR − Δstock + ΔAP, residual "Other"). Trial balance as at a date. Stock value
  at a date = Σ qty_delta × cost from stock_moves (equals the inventory account; difference shown).
  Expenses by month from ledger expense:* (reversals net, = P&L), branch filter, red = month >1.5× avg.
  Report Excel (`window.__x`) now turns screen amounts "1,234" back into numbers (`asNumber`); PDF formats
  raw numbers. Test `test/statements.test.js`. Tests 109 pass, UI 33 ok.
- 0.2.37 (owner 2026-12-06): **Khosa Traders counter has no Vouchers** (Pets Medic had none since 0.2.12). Cash-outs,
  transfers, other income and journals are recorded by the admin: Reports → Vouchers → + Journal voucher. The
  counter screen code (`vouchersScreen`) stays but no menu opens it; the day summary still reads old vouchers.
  Test `test/counteracts.test.js`. Tests 110 pass, UI 33 ok.
- 0.2.38 (owner 2026-12-06): **Save as picture = the PDF page.** `saveDocPicture(body, name, biz)` sends
  `docPrintPage(...)` (A4 letterhead, paginated) and statements use `statementPicture(id)` (KT → `db:ledgerPicture`,
  the Customer Ledger page from `statementHtml`). `src/main/picture.js` `picturePage()`: print pages are drawn
  794 px wide (A4); the ledger gets its @page margins as padding, letterhead sheets a grey line between pages; the
  picture window gets `printPrefs` so pagination runs. Test `test/picture.test.js`. Tests 112 pass, UI 33 ok.
- 0.2.39: fix "Script failed to execute" on Save as picture (KT ledger): 0.2.38 gave the picture window `printPrefs`,
  which turns scripts off for non-letterhead pages, but `drawPicture` measures the height with executeJavaScript.
  The picture window now always has `javascript: true` (our pages carry no scripts) and hides scrollbars
  (`insertCSS`). The ledger footer sits inside the margins on the picture. Checked with real Electron
  (`node_modules\electron\dist\electron.exe` ran on this PC this time). Tests 113 pass.
- 0.2.40 (owner 2026-12-06): branch 2 is **Queens Road** (as on the letterhead). Schema **v12** renames it (code QR and id
  unchanged); `readInfo` in branches.js shows older branch files' "Queen Road" as Queens Road. Branch PC setup checked
  (fresh PC → Settings → This PC → branch before any entry, incl. openings; bills INV-B2/B3; files QR_/BH_).
  Installer `dist\b0240\Pets Medic POS Setup 0.2.40.exe`. Tests 114 pass, UI 33 ok.
- 0.2.41: Settings → This PC: once the PC has entries the Branch shows as a locked box ("🔒 <name> fixed", id
  `thisbr-fixed`) with the reason; a new PC shows "Branch (choose once)" list + **Save branch**. Tests 114, UI 33.
- 0.2.42 (owner 2026-12-06, **replaces the "choose once, never change" rule**): Settings → This PC always shows the
  Branch list. New PC: **Save branch** (plain confirm). Once the PC has entries the label says 🔒 locked and the
  button is **Change branch…**: dialog asks the Admin PIN again + a reason (ipc `db:setThisBranch(id, {pin, reason})`
  verifies the PIN, backs up `before_branch_change`; `B.setThisBranch(db, id, {pinOk, reason, user_id})` refuses
  otherwise). Schema **v13** `branch_changes` (append-only log, shown under the box, `B.branchChanges`). Records keep
  their own branch_id; **bill numbers now use the bill's own branch** (`saleBranch` in receipt.js / rpformat.js),
  not the PC's current one. Tests 115 pass, UI 33 ok.
- 0.2.43 (owner 2026-12-07): **branch files are Excel.** "Save day files" (counter) and "Send branch file" (Admin)
  write ONE `.xlsx` (`<CODE>_<day>.xlsx`): Read me + the day's sheets (`W.branchSheets`, selling figures, no cost)
  for people, and the whole database (VACUUM INTO → gzip → base64, 30,000-char cells, sha256 + byte count) in a
  **veryHidden** sheet `PM branch data` for the app (`xlsxstyled.build({hidden})`, `writeWorkbook` opts.hidden).
  `B.exportBranchFile(db, file.xlsx, {sheets,…})`; `readInfo` / `importBranchFile` unpack .xlsx to a temp
  .sqlite (`sqliteFromXlsx`); a changed/damaged data sheet is refused ("changed or damaged"); a plain spreadsheet
  is "not a branch file"; old .pmbranch still loads. Picker accepts xlsx + pmbranch. **Any PC brings in any other
  PC's file** (ST/QR/BH/KT; only its own is refused). Checked: Microsoft Excel opens it without repair, the data
  sheet stays hidden, and a copy edited + saved in Excel still imports. Real data: 2 MB DB → 357 KB xlsx.
  Test `test/branchxlsx.test.js`. Tests 119 pass, UI 33 ok.
- 0.2.44 (owner 2026-12-07 "Accounts is enough"): **Supplier pay is off the counter More menu** (both businesses).
  It opens from Accounts → Suppliers → **Pay** (`accountPay`), with a "← Accounts" button back. `COUNTER_SUB_OF =
  { suppay: "accounts" }` in core.js keeps the screen valid (render() otherwise bounces unknown screens to Sale) and
  highlights Accounts. Payment rules unchanged. Tests 120 pass, UI 33 ok.
- 0.2.45 (owner 2026-12-07): sale screen payment panel is stacked: **Amount received from customer** (full width,
  large digits, id `bp`), then the change box `#bchg` — "Change to return Rs …" (was "Change due"), "Still to pay
  (credit)" when short, and a dashed hint "type the amount received above" before anything is typed — then Note.
  Fixed: `.chg{display:flex}` beat the `hidden` attribute, so an empty green bar showed, and Received overlapped
  the Note label. Saving is unchanged (paid is capped at the bill total). Tests 121 pass, UI 33 ok.
- 0.2.46 (owner 2026-12-07): **loose feed sold by amount.** A `sell_by_weight` product (unit KG, sale price per
  KG, stock in kg) shows two boxes on its bill line: grams (`gr<i>`) and **Rs** (`am<i>`, an input for weight lines).
  Typing the rupees works out the grams (`setLineAmount`: kg kept to 6 decimals so the bill saves as exactly that
  amount; `lineAmt` rounds to the paisa like `recordSale`); typing grams updates the rupees (`setLineGrams`).
  Adding a weight item puts the cursor in the Rs box; Enter returns to the search. The selected line has a visible
  **Change price** link (same as F8). Receipts print weights to 3 decimals. No template change: use unit KG,
  sell_by_weight Y, sale_price per kg, opening_stock in kg. Tests 121 pass, UI 34 ok. **Owner's choice: a feed sold
  in sealed bags and loose is ONE product in kg** (a 1 kg bag = 1000 g), not separate bag / loose products.
- 0.2.47 (owner 2026-12-07): **the unit decides.** `src/units.js` (UMD, `UNITS` in the renderer): `normUnit`
  (kg/kgs/kilo → KG, pc/piece → PCS, vial/vails → VIAL, anything else kept), `byWeight` (only KG), `rule(unit)`
  (the words "for 1 kg" / "in kg"), `looksLikePackSize` ("1 KG", "250 gm"), `TEMPLATE_RULES`. Prices and cost are
  for ONE unit, stock / opening stock / low alert are a NUMBER of units. `saveProduct` sets `sell_by_weight` from
  the unit (the passed flag is ignored); schema **v14** does the same for existing products (spellings fixed,
  logged in product_changes; quantities and prices untouched). Product form: Unit has a list (PCS, KG, VIAL +
  units in use), the by-weight tick is gone, every box says "(for 1 kg)" / "(in kg)" and a line under the form
  states the rule (`unitHint`; red for a pack size typed as the unit). Price sheet: no By weight column. Template:
  sheet 1 **How to fill** (the rules), sheet **Products** without `sell_by_weight`; upload reads the first sheet
  whose top row has the column names (`dataSheet`). Import warnings (never blocking): pack size as unit, old
  sell_by_weight = Y on a non-KG unit, unit switching between KG and a count on a product with stock.
  Test `test/units.test.js`. Tests 126 pass, UI 34 ok.
- 0.2.48 / 0.2.49 (owner 2026-12-07): sale screen. **Bill panel about a third of the screen** (0.2.49: half looked too wide; `.salegrid` 1fr /
  clamp(400px, 34%, 520px)). **Price and Discount boxes are always on every bill line** (`pr<i>`, `ds<i>`; no
  `priceBoxes` toggle, no "Change price" link); F8 (`togglePriceBoxes`) now puts the cursor in the selected
  line's price box. **Ready weights** on a by-weight line (`.wq`, `quickWeights(p)`, `pickWeight(i, kg)`):
  500 g, 1, 1.5, 2, 3, 5 kg plus up to 3 round weights (¼ kg steps) the item was sold in at least twice
  before (from `S.sales`, no cost). Tests 126 pass, UI 34 ok.
- 0.2.50 (owner 2026-12-07): bill panel `clamp(420px, 38%, 720px)`. **Updater fixed** (a black window titled
  find "<pid>" showed and the update never finished on the owner's PC): the swap script was a *detached* cmd,
  which has no console, so each command opened its own window and `timeout` returned at once. Now PowerShell
  `Start-Process … -WindowStyle Hidden` starts the cmd (independent of the app, one hidden console; a plain
  non-detached child dies with the app). The script uses full `%SystemRoot%\System32` paths, `ping` for the
  pause, and `taskkill` after 20 s. `db:applyUpdate` destroys the windows, quits, and `app.exit(0)` after 3 s.
  Tests in `test/updater.test.js` run a real swap (app still running → not swapped; starter exited → swapped).
  Tests 129 pass, UI 34 ok.
- Data on the owner's PC (2026-12-07, owner's request, **replaces the "Trial data" note above**): the Oct–Nov trial
  books were removed (moved to `backups\trial_data_removed_2026-12-07_174351`, with the trial branch files). The
  books now hold only Khosa Traders from the Retail Plus export made on the KT PC that day (`Retail Plus export -
  Khosa Traders 2026-12-07`, also loaded as read-only history): 154 customers with opening balances (Rs 35,445,286
  owed, one advance), 26 suppliers without balances (Retail Plus's supplier ledger is cumulative payments, not
  payables), 75 KT products with prices, no stock or cost (86 of 130 Retail Plus stocks are placeholders). Cut-off
  2026-12-07, branch = Khosa Traders. Built by `Project work\KT start from Retail Plus 2026-12-07\build.js` through
  `importParties` / `importProducts`. That Retail Plus database also holds 55 Pets Medic items (left out). Not
  go-live: redo from a fresh export at the real cut-off; supplier payables, stock count and cash still to come.
- 0.2.51 (2026-12-07): whole-app check on the real Khosa Traders start data, on a copy
  (`Project work\KT start from Retail Plus 2026-12-07\serve-copy.js`, preview `kt-check`, test PIN on the copy):
  all 30 counter/admin screens open with no errors; purchase, cash and credit sale, recoveries (cash, bank with
  reference), supplier payment, expense + reversal, sale return, cash count all reconcile (trial balance, stock
  value, cash flow, statements, day summary). Fixed: `R.partyLedger` lists an opening balance first on its day
  (it is stamped 23:59:59 on the cut-off day, so same-day bills showed above it with a negative running balance).
  Known limits: opening balances carry no age (ageing shows them as 0–30 days from the cut-off); the cash-flow
  "why cash differs from profit" bridge counts opening receivables as a change when the period includes the
  cut-off day. Test `test/statementorder.test.js`. Tests 130 pass, UI 34 ok.
- 0.2.52 (owner 2026-12-07): **Customer purchase history.** Reports → Sales & insights → pill **Customer history**
  (`src/renderer/owner-custhistory.js`, `RPT.custhist`; also a "Purchase history" button on a customer's statement
  in Admin, `purchaseHistoryFor(id)`). `src/db/custhistory.js` `purchases(db, historyPath, {party_id, from, to,
  rp_id})` (ipc `db:customerPurchases`, requireOffice, read-only): the customer's live bills and returns in these
  books (bill discount shared over the lines; reversed bills out) joined with the old Retail Plus bills of the
  account with the same name (`H.query(…, 'customerLines')`; no exact match → the owner picks from a list).
  Products are joined by name. Views: by product (qty, bills, amount, share, average and last price, last bought;
  click = every bill with it), by month (Retail Plus / this app), bills (click opens the bill), every line; bars
  per month; Excel (6 sheets incl. product × month) and PDF on the letterhead. **Retail Plus kept the customer
  only on credit bills** (1,200 of 4,271; its 3,070 cash bills carry no name), so cash bills cannot be attributed.
  OPD visits are not included. `test/ui-serve.js` also copies `retailplus_history.sqlite` beside `UI_DB`.
  Test `test/custhistory.test.js`. Tests 132 pass, UI 35 ok.
- 0.2.53 (owner 2026-12-07 "ledger should give all credit and debit transactions"): **a statement = the old
  Retail Plus ledger + these books.** `src/db/fullledger.js` `fullLedger(db, partyId, {from, to, historyPath,
  suppliers})` wraps `R.partyLedger` (unchanged) and puts the account's Retail Plus rows in front (`tblcleadger` /
  `tblsupleadger`, account matched by exact name, rows after the cut-off left out, opening balance first, voucher
  wording tidied, invoice items as `lines`; rows carry `old: true`, `refTable: 'retailplus'`, ref "Sale Invoice
  RP-12"). **Chained** (Retail Plus closing = the opening entered here; true for all 154 KT customers): one
  running balance, and the opening line of these books shows 0 with "carried forward from Retail Plus".
  **Not chained** (all suppliers: their Retail Plus ledger is payments, never brought in): old rows keep their own
  balance, then a marker row "These books start here". The closing balance is always the books' own. `L.history`
  = {account, entries, closing, opening, chained, upTo}; `stmtHistoryNote(L)` (core.js) words it. Used by ipc
  `ledgerOf` for `db:partyLedger`, print, PDF and picture (`ledgerHtml(db, id, opts, given)`), so the statement
  window, the Recovery statement, Excel, the KT Customer Ledger print all show it. The counter gets it for
  customers; a supplier's old ledger (purchase totals) only with the Admin PIN. Read-only: nothing is posted.
  Test `test/fullledger.test.js`. Tests 136 pass, UI 35 ok.
- 0.2.57 (owner 2026-12-08, approved design; **replaces the 0.2.54 and 0.2.56 layouts; Khosa Traders counter
  only**, posting and payment rules unchanged). KT bar: **Orders** (the sale screen, `cSub "sale"`, F1/F2/F4),
  **Accounts** (F6), Expense, Today, Stock, More (Reminders).
  - **One Orders screen**: customer + items, then **Save invoice** (posts the sale, `saveBill`) or **Save as
    order** (`saveBillAsOrder` in accounts.js: needs a customer, `saveOrder` kind "sale", nothing posted). The
    open customer orders are listed under the product search (`#openord`, `drawOpenOrders`); "Make invoice"
    (`orderToBill`) loads one into the form and saving the invoice closes it. No parts row (`ordersTabs` gone).
  - **Orders to suppliers** open from the **Stock** tab (`#stkord` → `stockOrders()`; `cSub "orders"` lights
    Stock; `ordersScreen` is purchase-only at KT). `COUNTER_SUB_OF = { suppay, recovery → "accounts", orders →
    "stock" }`, `ordersOnSale()`.
  - **Accounts = Customers | Suppliers** (`accountsTabs`), no Receive-payment part. Customers are sorted by
    balance with an "Unpaid since" column. A row opens the **account page** (`accountPay` sets `acOpen`):
    customer → `recoveryScreen` in page mode (`cSub "recovery"`: header with balance, Order / Profile /
    Reminder, the receive form fixed to that customer [hidden `#rc`], today's receipts from them, statement on
    the right); supplier → `supplierPage` in counter.js (`cSub "suppay"`: what we owe, pay form [hidden `#ss`],
    today's payments, purchases-and-payments table). With no `acOpen` both screens fall back to the list.
  - The Pets Medic counter is unchanged (own Recovery tab with Who owes / insights; Accounts under More).
  Tests 137 pass, UI 37 ok.
- 0.2.58 (owner 2026-12-08, Khosa Traders bill only): payment buttons are **Credit, Bank, Cash** in that order
  (`billModes()` in counter.js; keys 1–3), Credit is chosen on a new bill and is the big filled button
  (`.pay.creditfirst`); Bank / Cash turn amber when picked. Other modes stay in settings and on Pets Medic.
  A credit invoice still needs a customer, so a walk-in cash sale means clicking Cash. Tests 137, UI 37 ok.
- 0.2.59 (owner 2026-12-08, Khosa Traders bill only): no "Amount received" box and no change line (`#bp`,
  `#bchg` are not drawn when `kt`; `saveBill` reads `#bp` with `?.`), so a Bank / Cash invoice is saved as paid
  in full and a part payment is recorded on the customer's page in Accounts. Credit and Save invoice buttons are
  smaller (`.savebig.slim`, 38px pay buttons). Pets Medic keeps the box and the change. Tests 137, UI 37 ok.
- Install lesson (2026-12-08): an interrupted copy left `resources\app.asar` full-size but unreadable, and the
  shortcut opened Electron's blank default screen (data untouched: it runs under `%APPDATA%\Electron`). After
  copying app.asar always compare its hash with the build's before restarting the app.
- **Data-loss incident 2026-12-08 01:35 (recovered, nothing lost)**: the live `petsmedic.sqlite` came up EMPTY
  after the first normal close of the day. From 7 Dec 17:43 the whole Khosa Traders load had lived only in
  `petsmedic.sqlite-wal` (never checkpointed: every install that day force-killed the app). On the normal close
  the WAL content was not written into the main file (cause NOT established). Restored from the app's own
  `petsmedic_auto_close_2026-12-08_013534.sqlite` (154 customers, 26 suppliers, AR 35,423,397, ledger sums to
  0); the empty set is kept in `backups\empty_live_set_aside_20261208_013832`. Rules until this is hardened:
  do NOT `Stop-Process -Force` the app (close it normally and wait), take the backup with a read-only
  `VACUUM INTO` (one complete file) rather than copying .sqlite/-wal/-shm, and after every install read the
  live DB and compare party / ledger counts with the backup. Done in 0.2.74: the app checkpoints the WAL
  (`wal_checkpoint(TRUNCATE)`) on open, after each backup and on close (`test/flush.test.js`).
- 0.2.60 (owner 2026-12-08): **Evaluation** and **Ledger** on every Khosa Traders account row (customers and
  suppliers) and on the account pages; Receive / Pay are outline buttons (`btn sm sec`).
  - `src/db/evaluation.js` `evaluate(db, partyId, { historyPath, suppliers, today })` (read-only, from
    `fullLedger`; an unchained old ledger is left out): balance, since, activity verdict (new / active ≤30 days /
    slowing ≤90 / passive), paying verdict (good / slow / poor / clear / advance; rules at the top of the
    verdict block), totals (opening, billed, paid, % collected, counts, averages, discounts, reversals), last
    bill / payment with days, median gap between payments and bills, FIFO ageing (payments clear the oldest
    amount; buckets 0–30 / 31–60 / 61–90 / 90+ add up to the balance), 12 months (billed, paid, month-end
    balance), balance 90 days ago, balance in months of usual purchases, top products (customers), plain
    `notes` with a tone. No cost. ipc `db:partyEvaluation` (counter allowed; suppliers' old ledger office only).
  - `src/renderer/evaluation.js` `evaluationModal(id)` (full-screen modal, Excel of the months).
  - Ledger = `partyLedgerModal` (From / To + quick ranges `#plquick`: This month, Last 90 days, This year, All).
  - Tests `test/evaluation.test.js`; 139 pass, UI 38 ok. Installed with the safe routine (VACUUM INTO backup,
    normal close, counts compared before and after: unchanged).
- 0.2.61 (owner 2026-12-08, Khosa Traders counter only):
  - **Tabs**: Orders, Expense, Today, Accounts, Stock, **Reminders** (bell + red count `#bellN`); no More menu
    (the More button is only drawn when a business has off-bar entries). F-keys unchanged.
  - **Customer is step 1** on the Orders screen: `#custfirst` above the product search holds `#bc` and + New;
    no "Walk-in" option; the cursor starts there until a customer is chosen (`billCustPicked`,
    `drawCustInfo`, `custBox`). `saveBill` refuses a KT invoice with no customer (any payment method).
  - **Alerts**: `src/db/accountalerts.js` `accountAlerts(db, { business, historyPath, suppliers, today })`
    (NOT `src/db/alerts.js`, which is the owner dashboard's `alerts`): one evaluation per account → kinds
    dead / never / overdue (urgent), nopay / late / growing / order / supplier (watch), slowing / lost /
    advance (note); `summary` (receivable, dead + %, over 90 days, never paid, ABC totals), `counts`.
    ipc `db:accountAlerts`. Renderer in evaluation.js: `loadAlerts` (background; `refresh()` marks it stale),
    `drawBell` (accounts with an urgent alert), `drawAlerts` in Reminders → **Alerts | Balances due**.
    `history.query` keeps 'parties' and 'ledger' lookups in memory (keyed by file size + time): alerts on
    the real books take ~1 s first time, ~0.3 s after.
  - **ABC (Pareto)** in Accounts: class by balance (A = first 80% of the money, B next 15%, C rest;
    `abcOf` in accounts.js, same rule as `abc` in accountalerts.js), Class column, clickable A/B/C strip.
  - Tests `test/accountalerts.test.js`; 141 pass, UI 39 ok. Lesson: check `ls src/db` before creating a
    module (a first attempt overwrote `alerts.js`; restored from the 0.2.60 build's app.asar).
- 0.2.62 (owner 2026-12-08): the ABC strip in Accounts starts with **All**; a search always looks in every
  class (the class filter is ignored while something is typed). Tests 141, UI 39 ok.
- 0.2.63 (owner 2026-12-08): admin menu in two zones (`ONAV` groups carry a zone, core.js).
  - **Business zone** (`#zoneBiz`): "You are in" + the business switch (moved from the header into the
    sidebar), then Today / Reports / Manage for that one business. New page **Account alerts** (`O.Alerts`,
    same `accountAlerts` as the counter bell; admin rows offer Evaluation + Ledger only).
  - **All businesses zone** (`#zoneAll`): **Both side by side** (`O.Combined`, owner-combined.js) and
    Settings. Combined is read-only: per-business figures plus a Together column, "Open <business>" cards;
    nothing is posted or merged. `ALL_TABS` marks pages that are not about one business; on them the
    business zone dims and the header badge `#obiz` says "All businesses".
  - Tests 141, UI 40 ok (step "admin menu: one business zone…").
- 0.2.64 (owner 2026-12-08, "Retail Plus have November sale, but app is not showing anything"): the
  Owner report shows a dashed block **From the old Retail Plus books** for any period (or part of one)
  up to the cut-off day. `H.rangeTotals` / `H.forPeriods(historyPath, cutoff, cur, prev)` in history.js;
  `db:ownerReport` attaches it as `rep.old`; `orOld(r)` in owner-report.js draws it (first on the page
  when the whole period is old). Reference only: never posted, not split by business, not in the report's
  own tiles, PDF or Excel. Owner chose this alone; still open from the same check: Month by month replaces
  (not adds) the Retail Plus figure for the cut-over month, and Owner report / Stock in keep their own
  business switch. Tests 142 (custhistory.test.js), UI 41 ok.
- 0.2.65 (owner 2026-12-08, "admin portion has too much tabs, too much data"): admin menu is the
  owner's six pages for the business shown, then **Pets Medic group** apart (`ONAV`, core.js).
  - Day book (+ Day-end, Vouchers, Exceptions as views, `#dbseg`) · Owner report · Sales & insights
    (+ Who owes / we owe, Account alerts, Bank receipts; the "owed" report group is gone) · Financial
    statements · Stock management (first tab Products & prices, `SK.products`) · Settings (tab
    Customers & suppliers).
  - Home (Dashboard) is out of the menu; admin opens on Day book. `O.Dashboard`, `O.Products`,
    `O.Parties`, `O.Alerts`, `O.Branches`, `O.Combined` still exist as page bodies; `OMOVED` in core.js
    sends old `goO(...)` names to where they live now.
  - **Pets Medic group** (`O.Group`, owner-combined.js; `ALL_TABS = ["Group"]`): tab Branches =
    `branchesPage(v, "pets_medic", true)` (files in/out, `groupTiles` with "Branch reports in N of 3",
    missing or old reports named in What stands out, then the existing branch comparison); tab With
    Khosa Traders = the side-by-side page. Always The Pets Medic whichever business is shown (`brB`).
    "This branch in Excel" still uses the business on screen (earlier owner decision).
  - Tests 142, UI 41 ok (step "admin menu: six pages…").
  - 0.2.66 totals: tests 145, UI 41 ok.
- 0.2.66 (owner 2026-12-08, admin structure batch; the repo is committed again from here on):
  - **One business selector**: Owner report takes `orBiz = bizF` (its Show switch is gone); Stock in
    and Reorder use `bizF` (no Business select; chip `#pbizn`).
  - **Tabs in two rows, one style**: top row `.seg.groups` = subject, second row `.pills`. Stock:
    `#skg` Products & prices / Stock in & out / Stock reports / Reorder. Sales & insights: `#rg`
    Sales / Customers / Money owed (`REPORT_SUB`, owner-reports.js). Day book `#dbseg` same style.
  - **Needs you today** (`needsToday`, owner-home.js): strip `#ntd` on Day book; the old attention
    list (`db:alerts`) plus accounts to chase; three rows, "Show all". `openAlert` maps old targets.
  - **Search** (owner-search.js): `#gsearch` in the admin header, Ctrl+K; `adminSearch(q)` over `S`
    (customers/suppliers, products, any record by number, voucher/expense notes); opens ledger, stock
    card or the record. Read-only.
  - **Account rules** (Settings → Shop, `#rulescard`): `ui.accountRules` cleaned by
    `AL.cleanRules` (slowDays, deadDays, noPayDays, lateDays, abcA, abcB); used by `accountAlerts`,
    `evaluate` (opts.rules), `abc`, and `abcOf` in accounts.js. "Older than 90 days" is fixed (ageing).
  - **Supplier payment plan** (`RPT.payplan`, Money owed): payables ageing + `PAYPLAN.plan(rows,
    budget)` in src/payplan.js (oldest band first, oldest supplier first). A suggestion; posts nothing.
  - **Branch files end to end**: test/branchflow.test.js (ST, QR, BH day files → owner/KT PC; group
    adds up, newer replaces, older refused, KT never in the group).
- 0.2.67 (owner 2026-12-09, finishing "same layout on every page"): one period bar. `range(idF, idT, fn, o)`
  in owner-reports.js now draws `.pbar` (From, To, Show, quick periods `PB_QUICK`); the chosen period is
  remembered in `PBAR` from report to report. `dayBar(id, fn)` is the one-day version (Day-end, Trial
  balance, Stock value). Exceptions and Bank receipts use `range` too. Excel/PDF (`.exp`) sits top right
  of every report; Owner report and group page buttons read "Excel" / "PDF". Second tab row is on its own
  line; the inner Sales tab is "Sales list". Left as they were: Retail Plus history, Customer history,
  Month by month, the Owner report header and the group page period switch. Tests 145, UI 41 ok.
- 0.2.68 (owner 2026-12-09, "Excel template should have the same columns as the New customer form"): the party template is `PARTY_TEMPLATE` in owner-products.js = `M.PARTY_COLUMNS` in master.js (name, type, business, phone, whatsapp, farm_name, address, notes, credit_limit, opening_balance) plus contactN_name/role/phone sets (at least 3), filled from the existing accounts. `importParties` reads them all: Excel's lost leading 0 on 03xx phones is put back, blank WhatsApp = phone (as in the form), a KT customer without farm name/address/WhatsApp is warned but imported, an existing account gets only its filled cells written (blank keeps), a bad credit_limit warns and keeps the old one, balances never change. A test ties the two column lists together. Also guarded the counter's 60 ms focus timer against a cleared bill (page error in ui-browser).
- 0.2.69 (owner 2026-12-10, "Reorganise reminders"): migration v15 `follow_ups` (append-only notes after a call: promise amount+date, call_back date, dispute, confirmed, ask_owner, note). `src/db/collections.js` builds on accountAlerts (db:accountAlerts now returns `.collections`): today = promises due/broken + call-backs due (THE BELL counts only these, so it can reach zero), week = 10 biggest chase balances nobody follows (promise waiting / call-back pending / note < 7 days keeps an account off), promises (kept = payments AFTER the note's time reach the amount), cleanup = dead money + dispute/ask_owner (one-time job; settle / write-off stays the owner's decision, nothing posted). UI in renderer/evaluation.js: `drawCollections` tabs Today / This week / Promises / Clean-up / All alerts, `followUpModal` (amount starts empty). Counter Reminders opens on Collections; admin Sales & insights → Customers → Collections; Day book strip shows calls due today and "wait for your decision"; bill shows chips (over limit, >90 days / stopped buying, promise open or broken) via `custWarn`. `loadAlerts` re-runs when asked while busy (stale result bug). Tests: test/collections.test.js, ui-browser KT step.
- 0.2.70 (owner 2026-12-10): **staff, named logins, salaries.** Migration v16: `staff` (role owner/manager/cashier/staff, salary, business that pays, joined/left_on, linked `users` row), `staff_changes` + `activity_log` (locked records), `staff_advances` and `salary_payments` (append-only, reversible), `users.staff_id`; existing office users became Owner rows. `src/db/staff.js`. **Owner's money rules:** salary is an expense **when paid** (Dr `expense:Salaries` = paid + advance cut, Cr `staff:<id>` cut, Cr money paid); an advance is owed by the person (Dr `staff:<id>`, Cr money; asset "Salary advances to staff" on the balance sheet, cash-flow line `staffAdv`) and the salary sheet suggests cutting all of it from the next salary (owner can change the cut; a deduction needs a reason; can pay in parts; never more than salary − deduction + bonus). An advance cannot be reversed after a salary cut it (reverse the salary first). **Logins switch** `staff_logins` (Settings → Staff & salaries, owner only, default OFF): off = counter works as "Counter", only the owner PIN opens admin; on = counter shows "Who is working?" (name + PIN, `loginScreen` in renderer/staff.js), header chip + Switch, every posting IPC in `NEED_PERSON` refuses without a person, a manager's PIN opens admin. The owner admin PIN always stays. Roles: cashier = counter; manager = counter + admin pages + staff advances, sees the staff list without salaries, no salary sheet/staff setup/activity; owner = all. PINs 4–8 digits, unique; wrong PINs logged. Counter Expense hides "Salaries"/"wages" categories and `db:post` refuses a salary expense once anyone has a salary. Activity view (owner) = logins + every entry + product/staff changes + collection notes (salary and PIN values hidden). Day book rows say "by <name>"; drill.js knows the two new tables. Tests `test/staff.test.js` (6), ui-browser staff step. Tests 158, UI 42 ok.
- 0.2.71 (owner 2026-12-10, "advances were reported as an expense"): **staff advance at the counter.** Expense screen has two parts (`expKind`: Expense | Staff advance, `advanceScreen` / `saveCounterAdvance` in counter.js). The cashier picks a worker from `S.advStaff` (active staff paid by this business: names only, no salary), amount, method, note ("owner agreed on phone"; the owner approves by phone, so the app does not hold it for approval). Posts through `SF.recordAdvance` (Dr `staff:<id>`, Cr money; not an expense), so the cash count matches. `db:recordAdvance` is allowed at the counter only for people paid by `counter_business`, and needs a person when logins are on. Counter may reverse it under the same rules as other entries (`staff_advances` in `COUNTER_REVERSIBLE`). `S.advances` (state.js) feeds: Today tile `#kpiadv` + rows "Advance", day summary Money out "Staff advances (names)", period report (column/tile/list/Excel row only when there are any). Tests: staff.test.js, counterreport.test.js, ui-browser step. Tests 160, UI 43 ok.
- 0.2.72 (owner 2026-12-10, "day should auto close when date change, and next day should start fresh"): `P.autoCloseDays(db, branchId, today)` (periods.js) closes every earlier day of the branch with entries (or close events) that is still open; a day reopened TODAY stays open until the date changes again; closed months are skipped. The close has user NULL, note "Closed automatically: the date changed (no cash count)" and `summary {auto, counted}`. Run from `db:state` via `newDayCheck` in ipc.js (start-up and every refresh); on a date change the counter person is logged out. Renderer: core.js checks the date every 30 s, resets `sumDay`, refreshes and toasts "New day". Alert (alerts.js) "N days closed without a cash count" (last 7 days, `autoClosedUncounted`) replaces "was not closed" for those days. Consequence: a back-dated owner entry into an earlier day now needs that day reopened (same as a day closed at the counter). Test in periods.test.js. Tests 161, UI 43 ok.
- 0.2.73 (owner 2026-12-10, "all the customers and their balances … until October, November, December"): **balances on any date + every statement at once.** `src/db/balances.js`: `balancesAsOf(db, {side ar|ap, business, asOf, historyPath})` lists EVERY account of the side (zero and advance too) with phone, WhatsApp, farm, address, credit limit, balance, ageing (`R.ageing`, these books only), last bill / last paid (from `fullLedger` rows up to that day). On/after the cut-off the balance is the books' (`fullLedger(...).balance`); before it, customers = sum of their Retail Plus ledger rows up to that day (`source: 'retailplus'`), suppliers = none (`source: 'none'`, message: Retail Plus kept supplier payments only, books start at the cut-off). `allStatements(db, {side, business, from, to})` = every account's `fullLedger` for the period (brought forward, rows, closing); accounts with no rows and a zero balance left out. IPC `db:balancesAsOf` / `db:allStatements` (requireOffice). Screen: Sales & insights → Money owed → Who owes / we owe (`RPT.ageing` rewritten in owner-reports.js): "Balances as on" date `#agd` + quick picks (`AG_QUICK`: Today, end of last month, end of the month before, end of last year), table of owing then "Paid ahead", Excel/PDF = every account; button **Balances + every statement** (`statementsModal` → `downloadStatements` → `statementsWorkbook(B, A, W)`: sheets Balances + Statements, one block per account). Real data: today 35,429,007 (= books), 31 Oct 32,366,197 and 30 Nov 36,733,863 from Retail Plus. Tests: fullledger.test.js, ui-browser step; ui-browser clean-up no longer crashes when Edge still holds its temp profile. Tests 162, UI 44 ok.
- Retail Plus export kit (owner 2026-12-10, "take out all the data historically … everything Retail Plus has about Khosa Traders"): `scripts/export-retailplus.ps1` still exports every table and view, and now also records per table the first/last date of each date column, totals of money columns (decimal/float columns named amount/total/paid/balance/price/cost/qty, dr/cr) and the CSV SHA-256 in `manifest.json`, writes `export-summary.txt`, and (not with `-NoPrompt`) zips the folder minus the .bak. Table writing is `Write-Table($reader, $file)`, the summary `Write-Summary`; `test/exportscript.test.js` loads those functions from the script's AST and feeds a DataTable reader (no SQL Server here). The app's import still reads only the CSVs. Kit for the USB stick: `dist\Retail Plus export kit(.zip)` = the .ps1, the .cmd and `scripts/CLAUDE-for-Khosa-Traders-PC.md` as `CLAUDE.md` (Claude on the KT PC runs `-NoPrompt` itself; if SQL wants a login the owner double-clicks the .cmd and types it). Tests 163.
- 0.2.74 (owner 2026-12-10, after a Pets Medic readiness check on a simulated 3-clinic run): (1) **WAL flush**: `checkpoint(db)` / `closeDatabase(db)` in `src/db/connection.js` (never throw; skip :memory:); `openDatabase` checkpoints after migrating, `backupDatabase` after VACUUM INTO, main.js closes with `closeDatabase` on window-all-closed and again on `will-quit`. Test `test/flush.test.js`. (2) **Products across branches, month summary**: `src/db/groupproducts.js` `groupProducts(db, dir, {from, to, business, prev})` over `B.withSources` (this PC + newest file per branch; the KT file never counts for Pets Medic and vice versa; products matched by code, else name): per product and branch qty/amount (sale + OPD lines, sale returns subtracted, reversals net), margin, previous period (`B.previousPeriod`), stock and stock value at the end (Σ qty_delta × cost = Stock value), last sold. Classes by value: high = first 80%, low = last 5%. Lists high / low / notSold / stopped / falling (≤ −40%) / stuck (stock at a branch that sold none while another sold it). IPC `db:groupProducts` (requireOffice). Screen `src/renderer/owner-groupproducts.js` `productsAcrossCard(host, opts)`: Pets Medic group page (follows its period switch) and bottom of Sales & insights → Insights (`gpInsightsCard`, month picker `#gpm`, business on screen, so Khosa Traders gets its month summary too); Excel `gpWorkbook` (Summary + a sheet per list + All products). Readiness check script: scratchpad `pmsim.js` (3 PCs, 1 Sep–9 Dec, 3,670 bills, 1,970 OPD; books balance, combined = sum of branches). Tests 165, UI 45 ok.
- 0.2.75 (owner 2026-12-10, screenshot of MAXI GRO, a Khosa Traders product with unit KG): the ready-weight buttons (500 g, 1 kg…) on a bill line show only when `showWeightButtons(p)` in counter.js = unit KG (`UNITS.byWeight`, the unit from the product / price template) AND not Khosa Traders (`!isKT()`). A KG line at Khosa Traders keeps its grams / Rs / price / discount boxes, just no buttons. UI step "ready weights only at The Pets Medic…". Tests 165, UI 46 ok.
- 0.2.76 (owner 2026-12-10, "delete the unwanted files … make the project clean"): `dist` cut from 43 GB to the latest build only (b0275 + its installer, the 0.2.75 .pmupdate, the Retail Plus export kit; every build is reproducible from git). `old/prototype.html` and `Start Pets Medic POS.cmd` (ran Electron from source, blocked by Smart App Control) went to the Recycle Bin. HTML / CSS / JS were already separate files (index.html has no inline `<style>`/`<script>`); the 414 repeated inline `style="…"` attributes in screen templates became **utility classes** in `src/renderer/styles/utilities.css` (`u-fs11`, `u-fs12`, `u-m0`, `u-mt4…12`, `u-mb8/10`, `u-m-0-0-6`, `u-self-end`, `u-nowrap`, `u-w-auto`, `u-danger`, `u-flex1`…, all `!important` so they behave as the inline style did). Documents (shadow root, print, PDF, picture) get the same rules from `DOC_UTILITIES` in documents.js. **Use these classes, not inline styles, for those declarations**; one-off styles (a specific width) stay inline. A 48-screen computed-style fingerprint (font size, margins, colour, wrapping, width, flex on every element) was identical before and after. Removed unused `forMode` (core.js). Test `test/utilities.test.js` (rules defined, documents in step, no tag with two class attributes).
- 0.2.77 (owner 2026-12-10, "delete unwanted folders … write the code in human manner"): **plain names.**
  Project folder now holds only app-build, .claude, Project work (owner's Retail Plus PDFs, Audit HTML, KT start
  build) and the 2026-12-07 Retail Plus export; the old USB tool copy, the pre-format USB backup, the Oct–Nov
  trial load, Opening review and the 0.2.75 build went to the Recycle Bin; dead previews removed from launch.json.
  **Renamed (the notes above still use the old names; read them with this table):**
  renderer `S`→`appData`, `CB()`→`shownBusiness()`, `PCB()`→`counterBusiness()`, `CUR`→`currencySymbol`,
  `O`→`ownerPages`, `RPT`→`reportPages`, `SK`→`stockPages`, `XP`→`explainStack`, `el`→`makeElement`,
  `esc`→`escapeHtml`, `num`→`formatNumber`, `qty`→`formatQty`, `dmy`→`formatDate`, `pct`→`percentChange`,
  `goO`→`openOwnerPage`, `acc`→`loadAccounts`, `xpA/xpN/xpQ`→`explainLink/explainNumber/explainQty`,
  `orL/orS/orP/orN/orX`→`periodLabel/periodShortLabel/periodRange/reportNumber/explainLinkIf`, `brB`→`branchPageBusiness`,
  `bt`→`updateBillTotal`, `vt`→`updateVisitTotal`, drafts `dP/jv/prt/rtn`→`purchaseDraft/journalDraft/purchaseReturnDraft/saleReturnDraft`,
  `gsQ`→`adminSearchText`, `psQ`→`priceSheetSearch`. Back end: every one-to-three-letter module alias is the module's
  own name (`R`→`reports`, `T`→`transactions`, `M`→`master`, `B`→`branches`, `H`→`history`, `W`→`workbook`,
  `SF`→`staff`, `P`→`periods`, `LH`→`letterhead`, `OR`→`ownerReport`, …; where the file already had a variable of
  that name: `historyModule`/`historyDb`, `periodsModule`, `collectionsModule`, `staffDb`, `branchesDb`, `controlsDb`).
  Done with a tokenizer (code only, plus names inside on…="…" handlers; strings and object keys untouched). Short
  local variables (r, x, t) were left. The guide at the top of core.js lists every file and the names. A 48-screen
  computed-style comparison against the old version side by side was identical. Tests 166, UI 46 ok.
- 0.2.78 (owner 2026-12-11, "run locally when no internet … when the internet is provided share all the data of the
  3 branches in the admin panel … fast"): **online sync.** Every PC still works offline; nothing waits for the internet.
  - Server: `server/sync-server.js` (not packaged; own `server/package.json`, setup in `server/README.md`: VPS, systemd,
    Caddy HTTPS). `node sync-server.js init ST QR BH KT` makes an Admin key + one key per branch (printed once,
    `data/config.json`). Store `data/sync.sqlite`: one copy per branch of every row (`[table, rowid, data|null]`),
    a global seq for pulling. Endpoints `/v1/health`, `POST /v1/push` (branch key, gzip), `GET /v1/branches`,
    `GET /v1/pull?code&since` (Admin key). A branch can only write its own code.
  - `src/db/sync.js`: `collectChanges` (append-only tables = rows after the last sent, whose hash is re-checked, so a
    restored backup resends everything; editable tables = hash per row, deletions as tombstones; `users.pin_hash` is
    never sent), `pushOnce` (batches of 2000; state saved only after the server took everything; a schema change or
    server reset = send everything again), `pullOnce` (Admin: live copy `userData/branches/<CODE>.sqlite` with
    `export_info` (`live: true`) + `sync_info`, built in a temp file then renamed, migrated, foreign keys off; so the
    group page, Day book and explain read it like a branch file). A hand-brought branch file newer than the online copy
    is kept. Plain http refused except localhost (`checkServer`).
  - `src/main/syncservice.js` (started in ipc.js): send check every 10 s when `total_changes()` moved, heartbeat
    2 min, receive every 30 s, back-off 30 s/1 min/2 min offline. Config in `userData/sync/config.json` (keys
    sealed with Electron safeStorage), state in `sync/state.json`: never in the books. IPC `db:syncStatus`,
    `db:syncSettings` (no keys), `db:saveSyncSettings` (owner), `db:syncNow`.
  - Screens `src/renderer/owner-sync.js`: Settings → This PC card **Online sync** (address, "This PC sends" + key,
    "Receive the other branches" + Admin key, Send and fetch now, Remove the keys); Pets Medic group page strip
    "Live from the clinics" (per branch last heard, green < 5 min, amber < 1 h, red; Refresh now; page redraws
    when new rows came in). `branches.branchInfo` builds `export_info` for both files and live copies.
  - Test `test/sync.test.js` (real server on a random port: 3 clinics, offline catch-up, no duplicates, reversals and
    price changes travel, restored backup and new table resend, PINs not sent, wrong keys 401/403, http refused).
    Tests 168, UI 46 ok.
- Web version (owner 2026-12-11, "the app is not opening in the web browser … run as a proper web application"):
  opening `src/renderer/index.html` from the folder cannot work (the screens reach the books only through Electron's
  main process). `src/web/server.js` is that main process for browsers: it loads `src/main/ipc.js` unchanged with a
  stand-in for Electron (`src/web/electron.js`) and gives **each browser its own session** (`registerIpc` runs once
  per session; `shared.syncService` keeps one sync service). Desktop-only parts, answered per call
  (`src/web/context.js`, AsyncLocalStorage): open dialogs = files picked and uploaded by the browser
  (`PICKS` in `src/renderer/web-bridge.js`; the backup folder is typed); save dialogs = a temp folder whose
  files come back as downloads; `webContents.print` = the finished page goes back and the browser prints it;
  openExternal / openPath = new tab; hidden windows for PDF / pictures = headless Edge or Chrome over the DevTools
  protocol (`src/web/chromium.js`, same output as the desktop). `web-bridge.js` (loaded first in index.html) does
  nothing in Electron (window.db already exists). Safety: listens on 127.0.0.1; `--lan` needs the access key
  (`<data>/web-access-key.txt`, cookie); posts need header `x-pm-web` and same Origin; wrong Host = 421; only
  `src/renderer`, `src/assets`, `src/*.js` and three node_modules dist folders are served. Data = the desktop
  app's folder by default (`--data`, `--demo` for practice books); `busy_timeout 5000` added in openDatabase
  so both can have the books open. Commands: `npm run web` (opens Chrome if installed), `web:dev`, `web:lan`,
  `Open in browser.cmd`. **Responsive**: `styles/responsive.css`, every rule below 900px (the desktop window
  is never narrower, so the desktop look is unchanged): sale screen one column (the old 1200px rule overrode the
  900px one), admin menu = sticky bar across the top scrolling sideways, cards scroll wide tables, pop-ups fit;
  phones (<600px) one column grids. Owner-report bar labels that would run off the chart sit inside the bar.
  Checked: 40 screens × both businesses at 375 and 768 px, nothing cut off, no page errors; real Google Chrome
  opens it. Test `test/web.test.js`. Tests 169, UI 46 ok.
- **Restart notice (web)**: the screens come fresh from disk but the server keeps the code it started with, so after a
  back-end change `state` answers `outOfDate: true` and web-bridge.js shows `#restartbar`. A new field in `appData` needs
  a default in `refresh()` or the page goes blank on a server that was not restarted (happened 2026-12-12, Products).
  The practice server (`php artisan serve`, `npm run web:dev`) runs under `src/web/practice.js`: it restarts server.js by
  itself when back-end code changes and keeps the practice books until it is stopped. `npm run web` does not.
- **User management, web version only** (2026-12-12; the desktop app keeps its PINs and does not show the page).
  Laravel (Fortify sign-in) owns accounts, roles and permissions through `spatie/laravel-permission`:
  `app/Support/PosAccess.php`, `PosAccessController` (`/pos/access|users|roles|password`),
  `RequireActiveAccount`, `users.active` / `users.pos_key`. **One permission list for PHP and Node:
  `src/access/permissions.json`**; a new permission goes there.
  - `src/main/access.js` maps every IPC action to the permission it needs. **An action that is not in RULES is refused
    for web accounts, so every new `db:` handler needs a line there** (`test/access.test.js`). Menus hide what a role
    lacks (`can`, `canScreen`, `canPage` in core.js), but the server is what refuses.
  - The POS server asks Laravel who is signed in on every request, so a changed role, a switched-off or a deleted
    account takes effect at once. Default roles: Admin (everything, cannot be changed), Manager (counter + admin pages,
    no salaries / users), Cashier (Sale, OPD, Expense, Recovery, Today). Nobody can grant what they do not have, and the
    last active Admin cannot be deleted, switched off or demoted.
  - Each account's entries are saved under its own POS `users` row (setting `web_user:<pos_key>`); deleting an account
    only stops the sign-in. No SQLite schema change. "Save day files" is its own permission: the file holds the costs.
  - **User management is a dropdown in the sidebar** (owner, 2026-12-12; `ONAV` 4th word = the dropdown's name,
    `toggleNavMenu`): Users & roles (web only), **Customers & suppliers** (`ownerPages.Parties`, needs `admin.settings`) and
    **Staff & salaries** (`ownerPages.Staff`, `admin.staff` or `admin.settings`). Both left Settings. Customers have Statement /
    Payment / Edit / Delete buttons; new and edit use one form, `profileModal` (admin also gets Opening balance).
    `master.deleteParty` (`db:deleteParty`): refused while there is a balance either way; an unused account is erased, a used
    one is switched off and listed under "Removed". Staff are still never deleted: set "Left on". Test `test/parties.test.js`.
  - Sidebar order (owner, 2026-12-12): inside the business box, under the switch: User management, Branches & group
    (`#zoneAll`), Day book, … The Roles tab lists who has each role and leaves Admin out (it always has everything);
    Admin can still be picked as a user's role. The user form's type dropdown ends with "+ Add user type…": it opens the
    role form and comes back to the half-filled user with the new type chosen (`umBack`). Phones: one card per row.
  - Screens `src/renderer/owner-users.js`; My account → change password in auth.js. Tests `test/access.test.js`,
    `test/web.test.js`, `tests/Feature/PosAccessTest.php` (`php artisan test`).
- **Counter for a web cashier** (owner, 2026-12-12): no POS / Dashboard button in the header (they opened the Sale and Today
  tabs); only accounts with admin pages (`authInfo.canManage`) see it. Keys: F-keys as on the tabs, plus **Alt+1…9** = the tabs
  left to right (laptops whose F-keys change sound / brightness). Ctrl+F5 is left to the browser; with a pop-up open the
  F-keys do nothing (F5 used to reload the page).
- **Everything is also in MySQL** (owner, 2026-12-12: "har cheez ko DB SQL ma store krna yaad rakhna"). SQLite stays the
  original (offline); MySQL is a one-way copy for phpMyAdmin, never read back, so never edit it there.
  `src/db/books-mysql.js` checks for changes every 3 s and tells Laravel (`POST /api/books/sync`);
  `app/Support/BooksCopy.php` makes the tables from the books' own schema, so **a new table or column needs no Laravel
  migration**. Rows are keyed by `pc_branch` (the PC's branch) + id; POS `users` is `pos_users` (no `pin_hash`). Locked
  tables send only new rows; each start compares everything but writes only the rows that differ (`sameRow`; the sign-in server answers nobody while a copy runs). `branches` and `products` keep their own sync.
  Real books → `pets_medic_pos`; practice books (only under `php artisan serve`) → `pets_medic_pos_practice`
  (`POS_PRACTICE_DATABASE`), emptied with them at the next start. Changing a PC's branch leaves its old rows under the old `pc_branch`.
  Retail Plus history is not copied. Tests `tests/Feature/BooksSyncTest.php`, `test/booksmysql.test.js`.
- **Products page** (owner, 2026-12-12; replaces "Products & prices" inside Stock management): its own sidebar line
  (`ownerPages.Products`, permission `admin.stock`) with Card / Edit / Delete buttons. `master.deleteProduct`
  (`db:deleteProduct`) erases a product nothing refers to; one with any record is only switched off (`active = 0`, in the
  change log) and listed under "Removed", where it can be put back. The list, price sheet and template show active ones.
  - **Nothing on the page is a fixed list** (owner, 2026-12-12): `src/renderer/owner-productfields.js`. Unit and Category
    are dropdowns of the values in use, ending with "+ Add new…" (`pickBox`). **Company and Cost are not on the form**
    (owner, later the same day): cost comes from Stock in or the Excel template (opening stock typed on the form has cost 0 and pulls the average down), company is on no product screen any more: not the form, list, price sheet or Excel template. Saved companies stay (the KT sales-by-company report uses them); an uploaded file that has a `company` column is still read, one without it keeps them. Filters (`prFilter`) and sortable headings (`prSort`) come from the data too.
  - **Own fields** (Size, Flavour, Barcode…; tab "Own fields"): schema **v19** `products.extra` (JSON by field key), the
    field list is setting `product_fields`, rules in `src/db/productfields.js`. Kinds: text, number, date, list. They are on
    the form, in the list, the price sheet (`psCols`, columns `x:<key>`), search, filters (list kind), Excel template + import, change log and the MySQL copy. A save that
    does not send `extra`, or sends only some fields (price sheet), keeps the others; deleting a field only hides them. The counter does not get them.
    Both businesses share the fields. Test `test/productfields.test.js`.
  - **MySQL copy**: `src/db/product-mysql.js` tells Laravel when the list changed (after a save, else every 15 s);
    `ProductController@sync` reads `POS_SQLITE_PATH` and makes MySQL `products` match, keyed by `branch_id` + `id`.
    SQLite stays the original and works with Laravel off. Needs `laravelUrl` in `branch-mysql.json`. Practice mode
    (`--demo`) is not sent here (see "Everything is also in MySQL"). Tests `test/pricesheet.test.js`, `tests/Feature/ProductSyncTest.php`.
- **Stock management pass** (2026-12-15, no schema change): stock can no longer go below zero by a **minus adjustment**
  or a **branch transfer** (both refuse with "only N in stock"); the counter may still sell past the books (owner's
  rule, flagged in Exceptions). New posting kind `count` = `transactions.recordCount` (a whole count sheet, one
  adjustment per difference, all or nothing; access `a('stock')`). Screens (owner-stock.js): Stock in shows On hand,
  Paid in full, what stays owed, no supplier = paid follows the total, details link, show all; Adjust / count opens on
  the **Count sheet** (search, category, difference, reason + confirm); Stock report filters (search, category, status:
  low / out / below zero / does not reconcile); In / out log adds branch transfers, type/date/search filters, paging;
  Reorder → **Stock in these** fills Stock in. Test `test/stockmanagement.test.js`.
- **Branch lock (owner, 2026-12-15, replaces "locked once the PC has entries")**: Settings → This PC → pick the branch →
  **Save & lock** sets setting `branch_locked = 1` at once (also when it is the branch the PC already is).
  `branches.branchLocked(db)` = that setting OR the PC has entries; locked → `setThisBranch` needs the Admin PIN + a
  reason (logged in `branch_changes`, backup first). `db:branchFiles` returns `locked`; the card shows a green
  "locked to <branch>" or amber "Not locked yet" bar (`.brlock`). Menu: Settings moved to the very bottom, under
  Branches & group (both in zone `allEnd`).
- **Menu and Reports (owner, 2026-12-15, later the same day)**: sidebar order = User management (dropdown), Reports,
  Day book, Sales & insights, Stock management, Financial statements, Settings, then Branches & group and Settings last (zone
  `allEnd`, `#zoneAllEnd`). **Products has no menu line**: `office()` and `OMOVED.Products` send it to Stock → Products.
  "Owner report" is the menu line **Reports** (`ownerPages.OwnerReport`) with two tabs `#orpg` (`orPage`): Business report
  (the old owner report, renamed in titles, PDF, Excel and file names `Business_report_…`) and **Day-end report**
  (`reportPages.dayend`, also still under Day book). Stock tabs **From the counter** and **Reorder** removed:
  old links map (`counter` → shown under Stock in while a delivery waits, with a "Review" bar `.waitbar`;
  `reorder` → Stock report filtered to low stock). `stockPages.counter` / `stockPages.reorder` code is kept.
- **Stock management, one tab per job** (owner, 2026-12-15 "easy to use"): `#skg` = Products (the Products page
  inside: add / edit / delete) · Stock in · **Stock out** (`stockPages.out`: damaged / expired / lost = minus adjustment
  with a reason, return to a supplier = pick the purchase, send to a branch) · **Send to branch** (`transfersScreen`:
  numbered steps, branch buttons `#trto`, "Left here", Send disabled when over stock; branches of `shownBusiness()`)
  · Count · Reports (3 pills). Opens on Products. Old `skTab = 'transfers'` maps to 'send'.
- **Owner report branch picker** (owner, 2026-12-15): header "Branch" list beside Compare with = All branches or one
  (`ownerReport(..., {branch: code})`; `rep.branches` lists every branch, a branch with no books here still opens, empty,
  with `noBooks` and a notice saying how to bring its entries in; an unknown code = all). One branch narrows every section, the explain panels (`orBr` is the default `source`), titles and file names.
  Test: last test in `test/branchcombine.test.js`.
- **Every form checked end to end** (2026-12-13): each form was saved in a browser on a separate test server and compared with MySQL. Fixed: `call()`
  returns `true` when a file dialog is cancelled, so check `r === true` before using the answer; receipt / bill photos must be a picture or
  PDF; the second backup folder is tried before it is saved; the update card is desktop only (`PM_WEB`); `updater.stage().started` must be
  awaited before the app quits; a month with only purchases can be closed. Tests load `test/without-desktop.js`, so they run without Electron.
- **Online demo on Vercel** (2026-12-13): https://pets-medic-pos-demo.vercel.app (account maleeqxt), invented data only (`vercel-demo/seed.js`). The books
  are a file in /tmp that Vercel deletes: **never use it for real entries** (real online use needs a VPS, or the database layer moved to a hosted
  database). `vercel-demo/api/index.js` runs `src/web/server.js --demo` and stands in for Laravel with one password (env `DEMO_PASSWORD`, kept in
  `vercel-demo/DEMO-LOGIN.txt`, not in git). No user management, PDF, pictures or printing there (no Chrome). Publish again:
  `node vercel-demo/build.js <empty folder>`, then in that folder `vercel link --project pets-medic-pos-demo` and `vercel deploy --prod`.
- **Online head office (owner, 2026-12-16: "data of all branches in the dashboard, seen from my phone; offline at
  the shops; as soon as the net is back every entry goes to the dashboard")**. Shops run the web version on their own PC
  (`Start Pets Medic.cmd`: Laravel with `POS_PRACTICE=false` + `node src/web/server.js` = the real books, never the
  practice books; `php artisan serve` alone opens PRACTICE books that are wiped on restart) and send over online sync.
  One VPS runs the sync server, Laravel, MySQL and `node src/web/server.js --head-office --public https://…`
  (full steps: `server/README.md`, Caddy routes /v1 → sync, /web /src /node_modules → dashboard, rest → Laravel).
  - Head office = setting `head_office` '1', written at start from the flag (a branch PC can never become one).
    `branches.isHeadOffice`; `withSources` / `combined` / `bankReceiptsAll` leave out its own empty books
    (`selfSources`, `ownCopy`), `sync.pullOnce` receives every branch (its own number too), `ledger.post()` refuses
    every posting. Renderer `headOffice()` (core.js): no counter (`headOfficeDoor` → dashboard, or a notice for an
    account without dashboard pages), menu = `HEAD_OFFICE_PAGES` (Reports, Day book, Branches & group, Users,
    Settings → "Online server" only), Day book only "Every entry", Reports without the Day-end tab, no "Needs you
    today". Day book / Branches & group redraw when new rows arrive (owner-sync.js `LIVE_PAGES`, every 10 s; Reports
    only when scrolled to the top).
  - `--public URL` (or env `POS_PUBLIC_URL`): https only (http only for localhost); that Host is accepted, posts must
    come from that origin, session cookie `Secure`, sign-in link = `<public>/login`. Laravel `pos.public_url`:
    `/pos/open` on that host → `/src/renderer/index.html`; `trustProxies('127.0.0.1')`.
  - MySQL on the head office: its own books are NOT copied (they are numbered like a branch and would wipe it);
    `src/db/branchcopies-mysql.js` tells Laravel when `branches/<CODE>.sqlite` changed → `/api/books/sync` and
    `/api/products/sync` with `{branch}` (`App\Support\PosBooks::useBranchCopy`: code only, that folder only).
  - Updater: the same fix (`stage().started` awaited before quitting) came in from the other branch too; theirs is kept.
  - Tests: `test/headoffice.test.js` (4 PCs + real sync server, outage and catch-up, refusal, public address),
    `tests/Feature/BooksSyncTest.php` (branch copy), `ExampleTest` (online redirect). Tests 200, Laravel 18, UI ok.
- **Day-end for every branch** (owner 2026-12-16): Reports → Day-end report (and Day book → Day-end) has a Branch list
  = All branches + every branch of the business shown (`drill.dayEnd`, ipc `db:dayEnd`, access `trail`): each branch from its own
  books (this PC + branch copies); a branch with no books here yet is listed with `noBooks` and a note. Khosa Traders is not in the
  clinics' list. Back on the online head office too. **MySQL**: `branchcopies-mysql.js` now runs on every PC (skips its own code), so
  received branches reach phpMyAdmin. On this PC `branch-mysql.json` was missing and `.env` POS_SQLITE_PATH pointed at another
  user folder, so MySQL had stopped following the books; both fixed (local files, not in git).
- **Cash never below zero** (owner 2026-12-16): `assertCashInDrawer` in `ledger.post()` refuses an entry that takes more
  `money:Cash` out than the branch holds (both businesses together, as at the day count; up to the entry's datetime). Other
  methods are not checked; reversals and opening entries never are. Setting `ui.controls.cashNeverNegative` (default on; Settings →
  Shop → Counter controls). Test books that pay cash with none switch it off (staff, stockmanagement, evaluation tests,
  `test/ui-serve.js` fresh books); `test/cashdrawer.test.js` and a ui-browser step test the rule itself.
- **Whole-project audit** (2026-12-16): fixed a Recovery screen that kept an old balance after someone
  else saved or reversed a payment. It asked "the extra becomes an advance" and refused a correct
  payment. Now `saveRecoveryValidated` reloads the books before it checks the balance, and opening a
  counter tab redraws when `meta.booksVersion` (state.js) changed and nothing has been typed
  (`refreshQuietly`, core.js). New tests: `test/recovery.test.js` (credit sale → cash part → bank rest;
  ledger, party balance, statement, ageing, Who owes, bank receipts agree; missing / duplicate / case- and
  space-changed bank references refused; a reversed payment frees its reference), `test/backup.test.js`
  (backup = one complete file incl. WAL rows, restore by copy reconciles, pruning, daily once, a failing
  second folder is reported). Restore: Settings → This PC → Backups →
  **Restore a backup…** (see "Restore button" below; copying a backup by hand still works). Day-end (merged with "Day-end for every branch"): figures in rupees and paisa
  (`stNumber`), "Total sales" = the ledger revenue of each branch (`revenue` / `otherIncome` from
  `drill.dayEnd`), every sale / OPD / expense / count links to its record, plus an Expense breakdown card.
- **Speed pass** (2026-12-17): `history.js` keeps ONE read-only connection to `retailplus_history.sqlite` open with its
  prepared statements (keyed by file size + time; `close()` on it does nothing, `closeHistory()` really closes it and
  `importFolder` calls it before replacing the file, since Windows cannot rename an open file). Khosa Traders account
  alerts: 3.3 s → 0.76 s first, ~0.45 s after. Web server `sendStatic`: weak ETag (size + time) → 304 when unchanged,
  gzip for text over 1 KB (cached per file version): a repeat page open downloads nothing instead of 6.7 MB (brand-data.js
  alone is 4.1 MB, 2.8 MB gzipped). 97 screens (counter + admin, both businesses) opened on a copy of the real books: no
  errors, each drawn in < 120 ms.
- **Branches a person may see** (owner, 2026-12-19: "one branch must not see another branch's data, only the admin and the
  accountant"): web accounts carry `users.branches` in Laravel (NULL = only the branch of the PC they work on, `["*"]` = all, else
  codes; Admin is always all; nobody gives a branch they cannot see). Ticked in the user form (`umBranchBoxes`, owner-users.js).
  The server enforces it: ipc.js hands every report `visibleDir()` = `branches.limitTo(branchDir, codes)` instead of the folder and
  `storedFiles` leaves the rest out, so **a new report that reads other branches must take `visibleDir()`, never `branchDir`**.
  A **role** has branches too (`roles.branches`, model `App\Models\Role`, ticked in the role form; owner, 2026-12-19): a person sees
  the role's branches plus their own (`User::posBranches`; the user form shows the role's ticked and locked, `ownBranches` = the person's).
  This PC's own books always show; on the head office only the ticked branches do. Screens: `seesBranch(code)`
  (`meta.seesBranches`). Desktop PIN logins see all. Test: "each account sees only its own branch…" in `test/web.test.js`.
- **Staff list** (owner, 2026-12-19): "Salary after advance" = `salaryDue` in staff.js, the same figures as the salary sheet
  (`listStaff(...).due`, null for a manager); **Advance details** (`advanceDetailsModal`) lists each advance with date, time, method,
  who entered it and the salary that cut it. Header buttons (`.obtn`) are filled with `--acc`. Day book rows show date + time.
- **Khosa Traders has no branches** (owner, 2026-12-19): `hasBranches()` (core.js) is false while the admin views Khosa Traders, and
  then there is no Branch list (business report, Day-end, Day book, Expenses by month), no "Send to branch" in Stock and no
  Branches & group page; switch to The Pets Medic for it. A new branch choice on a screen must check it.
- **Low stock in "Needs you today"** (owner, 2026-12-19): alerts.js names each product with what is left, per business, ahead of the
  other warnings; level = the product's low alert, else `ui.lowStock` (5). Test `test/lowstock.test.js`.
- **Simple admin screens** (owner, 2026-12-19: "no manual-like text, a beginner must be able to use it"): explanations on admin pages
  carry the class `help` and stay hidden until **?** in the header (`toggleHelp`, core.js); figures, warnings and results never get it.
  The counter is not affected. Keep new pages short: one toolbar, no sentence that repeats a heading. Day book = figures, money
  table, entry list with icons (`dayBookHtml`, `dayMoneyHtml`, `dayEntryRow`). The dashboard opens on **Reports** (`oTab = "OwnerReport"`).
- **One account in full** (owner, 2026-12-19): a name under Who owes / we owe or Customers & suppliers opens `partyAccount(id)`
  (owner-custhistory.js): every bill, visit, payment and return with date, time and items, newest first. A bill paid in full has no
  AR row, so `accountEntries` adds it from `appData`; bill − paid always adds up to the ledger balance. Who owes has Add customer / supplier.
- **Statement with items** (owner, 2026-12-19): `partyLedgerModal` shows per entry the date, time, items with barcode
  (= `products.code`), qty × price, "Bill / paid / on credit" of a part-paid bill, and totals (`stmtTotals`, reversals taken out). Item
  data = `entryLines(r)`, HTML = `entryItems(r)` (counter.js), shared by the letterhead statement and the account pop-up; Excel has one row
  per item; the Khosa Traders page (rpformat.js) prints `Name [barcode] ( qty@price )` and the time. Test: first step of `test/sales-steps.js`.
- **Sales summary first, credit customers last** (owner, 2026-12-23; replaces "Products sold" at the end) in every day and period report (counter Day report, Period report, day summary, Day-end, Day book,
  Business report, day Excel): `soldlist.js` = sales by category, then by item (quantity, unit, amount, share; no average price, owner 2026-12-23); OPD services are a category of their own, so the total is the period's sales. The category typed on
  this PC wins for every branch. In PDF it is page 1, in Excel the first sheet "Sales summary" ("Money summary" = the old Summary). Credit customers in PDFs = the 20 biggest balances (`creditTop`: unpaid since, last bill, last payment), the rest as one line; Excel lists all.
- **Human Resources** (owner, 2026-12-23) = the page that was "Cashier shifts". It also shows who counted the money and closed / reopened the day (`dayClose`, `closings` in shifts.js; from `cash_counts` and `day_closes`, nothing new recorded). One PC has one drawer, so its closing shows for both businesses. A day that is still open shows no line (owner, 2026-12-23).
- **Hidden Edge for PDFs** needs `--edge-skip-compat-layer-relaunch`: without it Edge starts itself again, the app loses hold of it and every PDF left one more browser running.
- **Restore button** (owner, 2026-12-22): Settings → This PC → Backups → Restore a backup… (`restoreModal` in
  owner-settings.js; ipc `db:backupList` / `db:pickBackupFile` / `db:restoreBackup`, permission `admin.settings`). Lists the backups of
  this PC and the second folder (`restore.listBackups`: last entry, sales / payments / accounts in it; damaged, newer-app or other-branch
  files marked and refused) or one picked from a USB. A reason is required. `restore.stageRestore` makes a `before_restore` safety backup,
  copies the chosen one beside the books as `petsmedic.sqlite.restore` (+ .json), and the app restarts; `openDatabase` runs
  `applyPendingRestore` before opening (checked again; a bad copy is set aside, the old file kept as `.replaced_<time>`) and
  `recordRestore` writes setting `restore_log`. Restart: desktop = app.relaunch; web = `restartSelf` in server.js: exit code 75 when
  `PM_SUPERVISED` (practice.js, Start Pets Medic.cmd start it again), else it starts itself **detached** (on Windows a non-detached
  child dies with its parent) with `PM_RESTART_WAIT` (waits for the port). The page waits for /web/health, then reloads. Online sync
  sends everything again after a restore. Test `test/restore.test.js`.
- **Phone page on the hosted site** (owner, 2026-12-22): `/pos/open` with `POS_HOSTED=true` shows `hosted.blade.php` built by
  `App\Support\HostedDashboard::build(user, period)`: periods Today / Yesterday / Last 7 days / This month / Last month; per business
  (green PM, blue KT) a card per branch + "All branches": total sale, profit, returns, expenses, online, cash, customers owe, bills /
  visits (`SalesSummary::figures`, ar from the ledger); last heard per branch. Unlike Claude it is for every login: `new PosReader($user,
  false)` = the login's own business and branches, figures need `admin.ownerreport` (a cashier sees only when branches last sent).
  Refreshes every 2 minutes. Test in `tests/Feature/HostedSyncTest.php`.
- **Ledgers on a phone** (owner, 2026-12-22): below 900px every statement shows cards instead of the table: one card per entry,
  newest first (entry, date, balance, items, amount in colour), Brought forward last, slabs as a small grid (`stmtCards`, `slabGrid` in
  core.js; `.pconly` / `.phoneonly` in owner.css). Used by the statement pop-up, the account in full (`partyAccount`) and the counter
  Recovery statement (its A4 document now sits in `#rstmt .pconly`). The PC table, print, PDF and picture are unchanged. Do not give
  these a class containing "grid": a phone rule makes every such class one column.
- **Amounts are never shortened** (owner, 2026-12-19): no "2k" / "1.2M" / "1.5L" anywhere, charts included; `shortAmt` is gone. Chart
  margins follow the longest amount (`orAxisWidth`).
- **Business report contents bar** (owner, 2026-12-19) scrolls away with the page; it is no longer sticky.
- **Today's entries** (counter Today screen; owner, 2026-12-19): the latest 20 (`DAY_ROWS`); the full-screen button (`dayEntriesFull`) shows
  every entry with a search and the 10 most sold items (`topSold`, by quantity, returns and reversals out, OPD items included).
- **POS follows the admin's business switch, web only** (owner, 2026-12-19; changes the 0.2.24 rule for web accounts): `openPos` →
  `setPosBiz(bizF)`, kept per browser tab in sessionStorage (`posBiz()`), only for accounts with admin pages. Cashiers, the desktop
  app and the PC's `counter_business` are not affected; each business keeps its own half-typed bill (`posDrafts`).
- **Returns without a receipt** (owner, 2026-12-19: the shop gives none; one screen since 2026-12-20): Return items (`askReturn`, `returnRows` in
  counter.js) lists sold items, newest first, found by item, barcode, customer, phone or day. Choose one, quantity (optional, blank = 1), **amount to give back**, reason,
  Return (`saveReturnItem`). The amount may be less than was paid, never more (`lines[].amount` in `recordSaleReturn`; the note then says
  "given back Rs x of Rs y"; the shop keeps the rest as sales). The day it was sold shows "… returned on …" (`returnedMark`, `drill.returnedLater`),
  its figures stay. Several items of one bill at once: the "return" link beside a saved sale (`returnModal`).
- **Whole-day check** (2026-12-20; `test/fullday.test.js`): Day-end for a business includes every branch PC that holds entries of it (one PC
  may work for both); "by payment method" counts only what was paid, the rest is Credit; product, daily and branch figures and the day
  Excel take returns out; "Paid out" is money that really left (no discount given, salaries net of advances, advances in). A recovery or
  supplier discount cannot be more than what is still owed.
- **Ledgers** (owner, 2026-12-20; replaces the Khosa Traders "Customer Ledger" layout of 0.2.28): the Khosa Traders ledger (print, PDF, picture:
  `ledgerHtml` in rpformat.js) follows the owner's sample: Sr#, voucher date and number, narration with the items below, Dr, Cr, closing
  balance, total; logo and QR kept; its invoices are unchanged. The Pets Medic statement keeps its look. **Every ledger ends with the unpaid
  balance by days** (15, 30, 45, 60, 75, 90, 90+, Slab Total): `src/db/slabs.js`, given as `slabs` by `fullLedger`. Oldest bill is paid first,
  days count to the ledger's last day, the columns add up to the closing balance. An opening balance counts from the cut-off date unless
  the Retail Plus rows behind it are known. Test `test/slabs.test.js`.
- **Cashier shifts** (owner, 2026-12-20): Branches & group → Cashier shifts (`owner-shifts.js`, `src/db/shifts.js`, ipc `db:cashierShifts` /
  `db:cashierShift`, permission `admin.group`). A card per account for a day, branch by branch; a click opens that person's shift: sales, returns, credit,
  money by method, items, every entry, other days. Nothing extra is recorded: every entry already carries its `user_id`. A shift = first sign-in or entry to the
  last entry. Cards show name, login ID and account type (the web role): on the web
  version `shiftAccounts` adds them from `userAccess("list")` (matched by `posKey` / `posUserId`), also for people who have not signed in yet; other branches'
  accounts show after their first sign-in there, with the type kept in the 'Web login' log. The panel lists as many
  products as fit the window (`fitShift`); full screen (`shiftProducts`) has every product with search, category, order, bills, returns, share, stock left, Excel,
  PDF. The list of every entry is only in the panel's Excel (owner, 2026-12-20). Cash to hand over = cash received − returns − paid out. Opening balances are nobody's shift. Test `test/shifts.test.js`.
- **Business report tiles** (owner, 2026-12-20; `orBizKpis`): **Total sale** (before returns) · **Credit given** (added 2026-12-23, `orvCredit`) · **Expenses** · **Returns** · **Online received**
  (bank and wallets, by method) · **Total profit** (net profit: returns, cost of goods and expenses out).
  Each tile is label, amount and one line, no explanations.
  The cash that should be in the drawer (`drawer` in ownerreport.js, `orvDrawer`) opens from the Online received panel. Admin only: the counter counts blind.
- **Phones and tablets** (owner, 2026-12-20): no scroll bar anywhere; one arrow up and one down in the corner instead (`#updown`, `scrollArrows` /
  `scrollStep` in core.js: the open pop-up, else the page). Below 900px no table slides sideways: `fitPhoneTables` first tightens the cells
  (`table.tight`), then draws each row as a card with the column names (`table.ascards`, responsive.css). A new table needs a `<thead>` with one
  row of headings for that.
- **Returns of older sales** (owner, 2026-12-20): the money leaves the drawer on the day of the RETURN, the day of the sale keeps its figures
  (that is how `recordSaleReturn` posts; nothing back-dated). The counter says so: tile "Returns", a line under "Money collected" (`returnsText`),
  the day summary and the return form. Dashboard: tile "Sale returns" in the Business report (`rep.returns`: period, before, today) and
  Reports → **Returns** (`reportPages.returns`, `drill.returnsList`, ipc `db:returnsList`: every branch, sold on, days later, reason).
- **Signing in opens the POS for everyone** (owner, 2026-12-19; web accounts): `bindLaravelUser` starts on the counter, on the Sale screen; the
  Dashboard button shows only for accounts with admin pages. A page reload stays where the person was. Exceptions: an account with no counter
  screens, and the online head office (no counter), open the dashboard.
- **Each business has its own roles, and their data never mixes** (owner, 2026-12-19; web accounts only): `roles.business` in Laravel
  (`pets_medic` | `khosa_traders`; only Admin has none = sees both). `/pos/session` sends `business`; the server enforces it, not the menus:
  - **Reading**: `src/db/bizscope.js` `openBooks(file, business)` = a read-only connection where temporary views with the tables' own names hold
    only that business's rows. In ipc.js **every report must read from `books()`, never `db`** (and `oldBooks()` for the Retail Plus
    history, which is Khosa Traders' only); branch files are opened the same way (`limitTo(dir, codes, business)`).
  - **Changing**: `bizscope.check` runs before every action: the business named and every id sent must belong to the account. **A new `db:`
    action needs a line in `ACTIONS` there** (as in access.js), else it is refused. What covers the whole PC (branch file, month close,
    cut-off, updates…) is refused while the books hold the other business; the cash count and day close belong to the business the PC's counter
    works for (one drawer), so the other business's cashier does not get that card (`meta.otherDrawer`).
  - Screens: `onlyBusiness()` (core.js): no business switch, `meta.businessNames` has the one name. Users & roles: a role list per business,
    the role form has a Business choice, Khosa Traders roles have no OPD / branches / transfers. Starting roles: Manager, Cashier (Pets Medic), Khosa
    Traders Manager, Khosa Traders Cashier. Tests `test/twobusinesses.test.js` (asks every report for the other business), `test/access.test.js`, PosAccessTest.
- **Data on this PC, 2026-12-19 (replaces the earlier data notes)**: at the owner's request the books were emptied for go-live: no
  products, customers, suppliers, sales, advances or staff; only the branches, settings, the owner PIN and the web login `admin` remain.
  No cut-off date is set. Old books: `backups\before_clean_start_2026-12-19-13-43-18` (original + verified copy) and
  `backups\mysql_before_clean_start_2026-12-19.sql`. The read-only Retail Plus history was kept.
  The owner's later test entries (customer hamza, product Nourvet, one bill) were removed the same day; backup
  `backups\before_clean_start_2026-12-19-14-32-52`.
- **Every Retail Plus entry is in the books** (owner, 2026-12-22, "Har bill daalo"; **replaces the 2026-12-19 empty start**). This PC = Khosa Traders,
  Apr to 7 Dec 2026; `branches/ST.sqlite` = Satellite Town, Apr to 22 Dec (the ST PC itself still needs its file put in). Notes on entries read "Retail Plus bill N".
  Loader and both files: `Documents\Pets Medic and Khosa Traders\Project work\Retail Plus full load 2026-12-22`. Rules used: the two shops shared
  one Retail Plus database until 23 Jul; Khosa Traders goods come from the KT export, category "THE PETS MEDIC" goods from the ST export; the 48 KT-export bills of 24 Jul
  are left out (ST re-entered them as summary bills); made-up stock purchases (10,000 pieces or more) left out. Sales and customer balances match Retail
  Plus; **profit, stock, cash and supplier balances do not mean anything yet** (few purchases, placeholder costs). `cutoff_date` is 2025-12-31 so the old
  history is not shown twice; `custhistory.js` stops the old lines at the cut-off too. MySQL: `retail_plus_satellite_town`, `retail_plus_khosa_traders` = the raw tables.
- **Credit customers under the reports** (owner, 2026-12-22): Day-end, Business report, counter day summary, Period report (screen, PDF, print,
  picture, Excel) and the day Excel end with everyone who owes, oldest unpaid bill first: days passed (green to 30, amber to 60, orange to 90,
  red over 90), payments received since that bill, balance. `src/db/creditcustomers.js` (on `reports.ageing`; ipc `db:creditCustomers`, `everyBranch`
  = admin), `src/renderer/creditlist.js` (`creditHtml`, `creditSheet`, `creditPdf`). Never on one customer's own ledger: that paper goes to the
  customer. Test `test/creditcustomers.test.js`.
- **Dates wait for Search** (owner, 2026-12-23): typing a date changes nothing; `searchBtn(fn)` (core.js) beside every date brings the figures, the button
  is amber until pressed, Enter works too. The old figures stay until the new ones are ready: use `waitText(box, html)`, never "Loading…" over figures, and never
  redraw the whole page. Speed: `branches.remember(source, key, fn)` keeps what was worked out from a branch copy until a newer copy comes (never for this PC's own
  books); the Business report is worked out while the dates are typed (`orWarm`). `callsWaiting` = answers still to come (the UI tests wait on it).
- **List and ledgers** (owner, 2026-12-23): Sales & insights → Money owed → List and ledgers (`owner-ledgers.js`, `src/main/accountledgers.js`, ipc `db:accountLedgers` /
  `db:accountLedgersDoc`): every customer or supplier between two dates (balance before, taken on credit, paid, balance), the list and every ledger with items as print, PDF
  and Excel, one account by `accountLedger(src, id, from, to)`. It, Who owes (`balances.everyBranch`) and Customers & suppliers ("From Satellite Town") read the branch
  copies too, so the clinic's old credit customers show on another PC; they are read-only there, payments are entered on their own branch's PC. Test `test/accountledgers.test.js`.
  Excel is also on the Recovery statement, supplier page, account in full, counter Accounts list and day summary (`docExcel`).
- **Bar above the credit customers** (owner, 2026-12-23; `creditpanel.js`, Day-end and Business report): balances as on any date, only the customers whose oldest unpaid bill is N to M
  days old (the coloured groups are buttons for the same), name search, Print / PDF / Excel of the list shown ("Their ledgers with items" removed the same day); a name opens the ledger.
- **Save all credit customers** (owner, 2026-12-23; `creditAllButtons` / `saveAllCredit` in creditpanel.js): one PDF or Excel with everyone who owes and, in the dashboard, every ledger with its items
  (`accountLedgersDoc` with `credit: true` puts the list in front). On Business report, Day-end, Who owes, Customers & suppliers (off the counter since later that day: its Accounts list has its own green Excel / PDF).
- **Speed, no loading screens** (owner, 2026-12-23: "pages ke beech loading screen na aye"). (1) `src/web/signin-cache.js`: the POS server no longer asks Laravel
  before every click (50-100 ms, and it answered nobody while MySQL was copied): the answer is used for 10 s, then asked again behind the click; user, role, password changes made in the app and
  sign-out still count at once (`forget`), changes made outside it (artisan, phpMyAdmin) from the second click after. (2) `src/main/answers.js`: a report's answer is kept until anything is saved, a branch copy changes or
  10 minutes pass, per person; **a new report that only reads belongs in its `KEPT` list; never one that writes**. (3) `db:state(stamp)` answers "same" when nothing was saved. (4) `db:warm` works out the dashboard's first page while an admin is at the POS.
  (5) Every "Loading…" text carries class `waiting`: unseen for 1.5 s; use it for new ones. Exceptions draws 100 rows per check. Test `test/speed.test.js`.
- **Customer history = where a customer is looked up** (owner, 2026-12-23): Sales & insights → Customers lists every customer with phone, branch, balance; also the old ones in the branch copies
  (`customerPurchases({src})`). A name shows contact details, balance, Ledger, everything bought (`customerDetail(src, id)`; "Full detail" in every ledger pop-up; Ctrl+K finds them too).
- **One full statement for every account** (owner, 2026-12-23): a name anywhere in the dashboard opens `accountLedger(src, id)` (owner-ledgers.js; `partyAccount(id)` = this PC's own), the same for
  both businesses and every branch: each bill with its products in columns, payments, balance, then "Products taken on credit" added up. Bills paid at once are listed without touching the balance (`paid: true`).
- **Satellite Town's 72 customers and 17 suppliers have accounts on this PC** (owner, 2026-12-23) with no balance: what they owe stays in ST's books (adding it here would count it twice). The counter shows it beside the
  name (`awayChip`, people.js; `db:branchAccounts`); an account not used here yet opens the branch's statement.
- **Products sold in every day report** (owner, 2026-12-23): `src/renderer/soldlist.js` (`soldHtml`, `soldSheet`, `soldPdf`): product, quantity, unit, amount, and a total per unit (kg and pieces are never added together). Day-end
  (`products` from `drill.soldProducts`, screen + PDF + Excel), counter day summary and Period report (`soldFrom`, from the snapshot), day Excel. Returns and reversals out, bill discount shared, so it ties to the sales.
- **Remember me** on the Laravel sign-in page (owner, 2026-12-23): the browser stays signed in for 30 days (`remember` in config/auth.php) and the username is filled in after a sign-out (never the password). Signing out,
  a new password or a switched-off account ends it on every device (`User::booted` renews the token). "Sign out" adds `&signout=1` to the sign-in address, else a remembered browser would sign straight in again.
- **WhatsApp autobot** (owner, 2026-12-23; web version only): button on Customers & suppliers → panel (`owner-whatsapp.js`, ipc `db:whatsapp` → Laravel `WhatsappController`,
  `app/Services/WhatsApp`). Official Meta Cloud API; keys only in `.env` (Khosa Traders may have its own number, `WHATSAPP_KT_*`). Settings, customers and message are per business; permission `admin.whatsapp`.
  On the set day and time (monthly / weekly / own dates, each with its time) every customer who owes, has a real mobile number and is ticked **Agreed** gets one message: `whatsapp:reminders` and the queue run
  from Laravel's scheduler every minute (`schedule:work` in Start Pets Medic.cmd, cron on hosting). Balances come from the ledger, read again just before sending (`CreditCustomers`; read-only); the same name in two
  branches' books is one customer (`sameName`). `auto_key` is unique, so nobody gets a second automatic message. An unclear answer (internet cut off while sending) is never sent again by itself. Books older than 3 days
  send nothing. Off by default; switch it on in ONE place only. "Sent" = accepted by WhatsApp; delivered / read come from the webhook, which needs a public https site. Guide: `server/WHATSAPP.md`. Tests fake Meta
  (`tests/Feature/WhatsappReminderTest.php`): never send a real message from a test.
  **Free way = the start** (owner, 2026-12-23: "zero cost"; `whatsapp_settings.mode` = free | api): Meta charges for every reminder, so on the set day a bar (`waDueBar`) says so and `waQueue` opens the shop's own
  WhatsApp with each message written; the person presses send and "Sent, open the next" (logged as `free`). Nothing goes by itself in this mode, no keys or approval. Never add an unofficial WhatsApp robot: WhatsApp's terms forbid it and the number can be banned.
- **Customers & suppliers shows the other branch's balance on this PC's row** (owner, 2026-12-23): `wholeBalance` = here + `awayOf`; Statement opens the branch's statement with its products while the account is unused here.
  Nothing is copied into the books (it would count twice). The "From Satellite Town" list is folded until its arrow is pressed (`.ptfold`).
- **Ledger page = the owner's "Customer Ledger" template, for both businesses** (owner, 2026-12-23; replaces the 2026-12-20 look and the Pets Medic letterhead statement): `ledgerPage` in
  rpformat.js: logo | name, address, phones | QR, then Date, Document Ref., Document Details (item qty × price), Debit, Credit, Balance, a dark closing bar with the number of entries, and the unpaid balance
  by days under it. Entries from Retail Plus carry their old number (`Sale Invoice RP-6`). Print, PDF, picture and "every ledger" all use it (`statementHtml`; `saveLedger` in core.js). A book of many accounts
  holds the logo once. Pets Medic's heading (`HEAD`) has one phone per branch, from its letterhead. Pets Medic invoices keep the letterhead.
- **Khosa Traders' colour is the navy of its sidebar, `#0f2557`** (owner, 2026-12-23): `body.kt` in layout.css (--acc, --brand, --accent, --rec), `OR_C.blue`, `orInk`, `docAccent`, Excel headings. No bright blue on its screens. The Pets Medic is green (`#0f6e56`) everywhere on screen: use `var(--acc)`, never a fixed blue; only its printed letterhead keeps its navy ink.
- **One number for every document** (owner, 2026-12-23; `src/docnumbers.js`): `PREFIX-B<branch>-<id, six digits>`: INV invoice, PO purchase order (= what is bought, table `purchases`; was PUR, which the search still understands; owner, 2026-12-23), ORD order note to a supplier, SO customer order, REC payment received, PAY payment to a
  supplier, SR / PR returns, OPD, EXP, VCH / JV, ADJ, OB, TRF, GRN, ADV, SAL. Made from the record's id and branch, nothing stored, so it never changes. The same on ledgers, receipts, Excel and
  screens (`no`, `refNo` = the entry a reversal takes back, in state.js); never write `#id` for a document again: `docNumbers(db)` in Node, `x.no` / `recNo` / `newNo` (docfind.js) on screens, `AccountLedger::number` in PHP.
  Search: dashboard box (`adminSearch` + `drill.findDocument`, every branch) and the counter's search button / Ctrl+K (`docfind.js`); old Retail Plus numbers (`RP-6`) and bank references work too. Test `test/docnumbers.test.js`.
- **Products sold also at the end** of the Day book and the Business report (owner, 2026-12-23): screen, PDF, Excel (`dbSold`, `orSoldRows`, `rep.sold`).
- **Customer and pet on the OPD form** (owner, 2026-12-23; `drawVisitOwner`, `drawVisitPet`, `saveVisitWho` in counter.js): name, phone, address | pet's name, animal, age (one number + years / months), male / female, weight; vaccine, treatment and next visit are folded (`.opdmore`). A saved one is picked and fills in; a new one is
  saved with the visit (`saveParty`, `savePet`, then the posting). Same phone or name = the counter is asked whether it is that customer. The whole block is folded behind an arrow (`#opdwho`, `visit.who`); the closed line names who is chosen, and Credit or something missing opens it (`openVisitWho`). All optional for a walk-in, but pet details need the customer's name. Names of saved ones are
  hidden there (a typed name would rename the record). Age is kept as `pets.birth_date`. Breed and colour are not on this form (owner), only in the profile's pet form; saving a visit keeps them. The prescription prints breed, sex, age and colour (`petAbout`).
- **Every report's Excel and PDF look like the ledger template and are locked** (owner, 2026-12-23): logo, business name, address, phones, heavy rule, title, dark table head, grey rows, dark
  closing row. One heading for ledgers, Excel and PDF: `src/reporthead.js`. Excel: `reportExcel({sheets})` (core.js) = `XLSX_STYLED.build` with `letter`: sheets and workbook protected with a random
  password nobody is told (Excel's own lock stops typing, it is not strong security). PDF: `src/renderer/reportpdf.js` (`pdfDownload` one table, `reportPdf({sheets})` the same sheets as the Excel, `orPdf`),
  print and copy allowed, no editing. A new report uses these, never `XLSX_STYLED.build` or `new jsPDF` directly. **Import templates (products, parties) stay open and plain** because they are filled in and
  uploaded back; branch day files are locked too and still load. Vaccination card, day summary and counter Period report keep the letterhead (documents.js). Test `test/xlsxformat.test.js`.
- **The menu line and page heading "Reports" are "Owner report"** (owner, 2026-12-23): `ONAV` in core.js, page name still `ownerPages.OwnerReport`; its tabs stay Business report, Day-end report, Returns.
- **Day report PDF** (owner, 2026-12-23): button on the counter's Today screen (`dayReportPdf`, counter-report.js) saves the day shown as a PDF: the Period report for one day, headed "Day report", every entry listed.
- **Recovery has two boxes on the left** (owner, 2026-12-23; Pets Medic counter): the form and Insights about the chosen customer (`customerInsights`, read from the statement on the right, reversed entries out, other branches' entries in); after a save the same customer stays chosen. Who owes, Recoveries today and the late-customers bar are gone: the list with its Excel / PDF is under More → Accounts, the day's recoveries (and their reversal) on Today.
- **A balance in another branch's books shows at the counter too** (owner, 2026-12-23): Recovery (customer list, statement, insights), the counter Accounts list and the reminder text use `owedAll` (counter.js). Statement, PDF, picture and print join the entries there and here by date with one running balance (`accountledgers.wholeLedger`, from `visibleDir()`; `places` = each book's part); rows of another branch carry `away` + `goods`, because their ids mean other bills here. Read only; a payment still belongs on that branch's PC.
- Signing in at `:8000` directly (`desk=practice`) opens the practice books only while they run; otherwise the real books on 5180 (`PosWebLoginController::open`). The address to give people is `http://localhost:5180`.
- `config/database.php` makes InnoDB tables: WAMP's MyISAM default made `php artisan migrate` fail on a new PC.
- UI tests refuse downloads (`Browser.setDownloadBehavior` deny): they used to leave Day_book files in the owner's Downloads folder.
- **The Business report's Sales summary has its own From / To** (owner, 2026-12-23; `osPanel` in owner-report.js, ipc `db:soldBetween`): any day or period, with its own Excel and PDF; the rest of the report keeps its period.
- **No Vouchers page anywhere** (owner, 2026-12-23, later the same day; replaces "Vouchers on the Pets Medic counter"): off the counter bar, the Day book tabs and the
  `counter.vouchers` permission. The posting code, old entries, their reversal and `reportPages.vouchers` / `journalModal` stay; no menu opens them. A mistake in a closed month: reopen the month.
- **Pets Medic products on this PC** (2026-12-23): 73 added from the Satellite Town copy, without stock or cost; a code already used by Khosa Traders got `PM-` in place of `RP-`.
- **Shared hosting + Claude connector** (owner, 2026-12-22: "shared hosting la li hn … claude mara assistant ki tarha …
  ladger mango da har chiz bataye"). Hostinger shared hosting has no Node, so the POS screens stay on the shop PCs and the
  site (Laravel, `POS_HOSTED=true`) does two things. (1) It IS the sync server: `SyncController` speaks `/v1/push` exactly
  like server/sync-server.js (routes/sync.php, branch key in `sync_branches`, sha256 only; `php artisan pos:sync-key ST`),
  so a shop PC needs only the site address + its key; rows land in `storage/app/pos-branches/<CODE>.sqlite` with the PC's
  own tables (`App\Support\BranchStore`, same rules as sync.js applyRows). No /v1/pull here. (2) The Claude connector:
  `laravel/mcp` at `/mcp` (routes/ai.php) behind Passport OAuth (`auth:api`; only claude.ai / claude.com may receive a
  code, config/mcp.php; consent page resources/views/mcp/authorize.blade.php; tokens 8 h, refresh 30 days). `/pos/open`
  sends a person back to the consent page after login, and on the hosted site shows `hosted.blade.php` (branches, last sent).
  Tools (app/Mcp/Tools, all read-only, `PosTool`): branches-status, find-accounts, account-ledger, balances, sales-summary,
  day-entries, stock-levels. **Owner, 2026-12-22: Claude sees everything (both businesses, every branch), so only an
  Admin login may use it** (`PosReader::need` + middleware `RequirePosAdmin` on /mcp; the consent page offers no Allow to
  others); a cashier keeps seeing only the branches given to them, in the POS. Answers keep each business and each branch
  apart with their own totals (`businesses[].branches[]`), never one mixed figure. Figures come from the ledger like the app (ar/ap balances, revenue − returns −
  cogs + other − expenses). A new tool must extend PosTool and call `$pos->need(...)`. Retail Plus history is not on the site.
  Setup steps: server/HOSTINGER.md. Tests: tests/Feature/HostedSyncTest.php.
- **Counter Today page** (owner, 2026-12-24): shows only today; two buttons, **Period** (any day or dates of the shop's own entries, `counterReportModal`: PDF, Excel, print) and "Today's report PDF". **Period report** is also a button on the dashboard's
  Day-end: the same pop-up (`counterReportModal`), there with a Branch list and every branch's entries (ipc `db:periodBooks`, no cost; `counterPeriod(from, to, books)`).
- **The ledger template is on every paper of both businesses**: `docPrintPage` + `rpformat.reportPage` (day report, period report, day summary, vaccination card) and the Pets Medic A4 invoice too. Only the OPD prescription keeps
  the clinic's pad.
- **The two businesses in the dashboard** (owner, 2026-12-23): Settings → This PC → Branch lists, in The Pets Medic, its clinics + "All branches" and, in Khosa Traders, only Khosa Traders. The Pets Medic's choice is setting
  `pm_branch` (`branches.setClinic`; clinic code or `*`; a change needs PIN + reason). On a Khosa Traders PC it does NOT change the PC's own branch, so document numbers keep `-B4-` and never clash with the clinic's PC.
  `branches.placeName(db, business)` / `placeName()` (core.js) = what this PC is called on that business's pages: **never show `meta.branch` directly**. `visibleDir(business)` = every branch of the business (Owner report, Branches & group);
  `pageDir(business)` = only the locked clinic (Day book, customers, ledgers, balances, bank receipts). A new report passes the business to one of the two. `viewSources` leaves the other business's books out and renames this PC.
  "Needs you today" (`alerts(db, {business})`) and the drawer count in the Day book are per business too. The user form asks "Access to" (The Pets Medic / Khosa Traders / both) before the role.
- **Product Excel** (owner, 2026-12-23): code, name, category, supplier (2026-12-24), unit, opening_stock, purchase_price, sale_price, low_alert, expiry_req + own fields. No urdu_name, trade_price, is_service, business. Rows are for the business on screen;
  a code of the other business is left out with a warning. Old files (cost, trade_price…) still load; a missing column keeps what the product has.
  **Supplier** = schema **v23** `products.supplier`, a name spelled as the account (renaming the account renames it; no account = kept with a warning); also on the form, list, filter and price sheet, not sent to the counter. The template fills it in when an item was only ever bought from one supplier.
- **Units** (owner, 2026-12-23; `src/units.js`): PCS, KG, GRAM, BOX, PACKET, BAG, BOTTLE, VIAL, STRIP, TABLET, LTR, ML, DOZEN, or an own one. Only KG is sold by weight. `UNITS.say(qty, unit)` = "5 pieces", "12.5 kg".
  Sales by item has ONE row per item with the quantity in words ("5 pieces + 2 kg" if its unit was changed).
- **Pets Medic categories** (owner, 2026-12-23): all 73 products were "Pets"; now Food, Treats, Litter, Accessories, Vaccines, Medicines, Services (RX, bath, cutting, surgery, test, rent) and Old recovery
  (PREVIOUS RECIEVE). Set on this PC's product list (data, not code), which decides the category for every branch in the reports here; Satellite Town's own PC still says "Pets".
- **Khosa Traders deliveries** (owner, 2026-12-23; web version only, `deliveriesOn()`): Save invoice asks who delivers it (`askDelivery`, `src/renderer/delivery.js`): delivery boy with his ID and one note, or
  "Save without delivery". Address and phone come from the customer's account and are only shown; what is missing there is named beside Note ("Note (address and phone number)"). The invoice and the delivery are saved in one transaction (`post sale` with `delivery`). Schema **v20** `deliveries` + `delivery_events` (packed / delivered / cancelled, each with its own time; locked; no money):
  `src/db/deliveries.js`. The delivery boy may also press Cancel (reason required; the invoice stays, the admin is told and can send it again). Packing = sent → Packed, delivery = Packed → Delivered. A reversed invoice cancels its delivery by itself. Delivery boys are web accounts with the role **Delivery boy** (permission `delivery.work` ALONE, else the account
  is not offered; `GET /pos/riders`): `authInfo.rider` opens `rider.js` and nothing else; `db:state` is refused for them. The page asks every 5 s (sound, vibration, notification); the admin every 6 s (`startDeliveryNews`: message on the page
  and a browser notification). **Owner report → Deliveries** (Khosa Traders): list, times, averages per delivery boy, Change boy, Cancel, Send again, Excel. Browsers allow notifications only on this PC or an https address, and a phone
  gets none while the page is closed (that needs Web Push over https). The same list is **Owner report → Deliveries** (tab, `deliveryCard`; Khosa Traders only, `admin.ownerreport` may read it): quick periods or own dates, status boxes, delivery boy, Find, goods given; **Ledger / Print / PDF / Excel** = the deliveries shown, from date to date, on the ledger template (`deliveryLedgerDoc`); a customer's name opens that customer's own ledger for the same dates;
  it refreshes by itself every 8 s. A past day shows only its own deliveries; today also the older open ones. Tests `test/deliveries.test.js`, `test/web.test.js`, `PosAccessTest`.
- **Sales & insights tabs are Sales, Customers, Suppliers** (owner, 2026-12-23; Suppliers was "Money owed"): Suppliers = `reportPages.ageing` for suppliers only (Add supplier, balances on any date, Ledger on every row, every ledger in one file). Total days = days since the oldest unpaid bill. Rows of both lists end with Ledger, and Message for a customer who owes. List and ledgers, Supplier payment plan and Bank receipts have no button there any more (`REPORT_OFF_MENU`, owner-reports.js); the code stays, and List and ledgers still opens from Customers & suppliers. **Customers tab** with nobody chosen = the same balances (`agBar` + `agRun`: any date, Excel, PDF, every statement) and Add customer, both businesses; a name opens that customer's page, where From / To show.
- **Foot of every ledger, report and invoice page** (owner, 2026-12-23): left the printed time (with page x of y on report PDFs), middle "**Copyright © <year>** All rights reserved.", right the business (`footHtml` in rpformat.js, `pdfFinish` in reportpdf.js).
- **Tick boxes in the customer list** (owner, 2026-12-23): on the Customers tab the list that opens under "Customer" has a tick box per name (`makeSearchable(sel, ticks)`; the table has none). A click on the name opens that customer; ticked ones (`agPicked`) are the only rows below, with one Print / PDF / Excel of their ledgers up to the day shown (`agPickedBar`, `agSavePicked`).
- **Stock report columns** (owner, 2026-12-23): Came in, Went out, Should be left, In stock now, Worth (Rs); no Adj column: a stock correction counts as came in (found) or went out (damaged, missing).
- **One drop-down on top of every admin report** (owner, 2026-12-24; `owner-scope.js`; replaces the separate Branch lists of the Owner report, Day book, Day-end, Returns, Expenses by month):
  All businesses | Khosa Traders | The Pets Medic (all branches) | each clinic; only what the login may see. The choice stays from page to page. `bizF` = the business of the page, `""` = all
  (reports only); `viewBiz` = the last real business, used by pages about one business (products, stock in / out / count, customers & suppliers, settings, collections); `scopeBranch` = the clinic. `followsScope()` lists the pages.
  "All businesses" is never one mixed figure: side by side with a "Together" column (`sideBySide`), or a Business column (`eachBusiness`, `scopeBalances`); files that carry a letterhead are made per business (`withBusiness`).
  Every report handler takes `scope: {branch}` (`...scopeArg()` on the screen, `scopeBooks(o)` / `scopeDir(o)` in ipc.js). `src/db/scopebooks.js` joins the chosen branches into read-only books in memory: another
  branch's ids are + 1,000,000,000 x its place (`scopeOwnId`, `scopeSrcOf`, `ownId` in docnumbers.js), one product per business + unit + code, customers stay per branch. Such pages show `appData` = the joined snapshot
  (`db:scopeState`); `ownData` = this PC's own, `withOwn(fn)` runs on it. Nothing can be posted or reversed from joined books. A new report must send `scopeArg()` and work with `bizF === ""`. Test `test/scopebooks.test.js`.
- **No business switch in the left menu** (owner, 2026-12-24; replaces every older note about "the switch" there): the "Show" list at the top (`scopeSelect`) is the only place to change business or branch; `setMode(b)` is what links and
  alerts call. The logo, name and colour at the top left say which business is shown.
- **Look-only owner login** (owner, 2026-12-24; web accounts): role "Owner (view only)", business `both` in Laravel (`PosAccess::BOTH`; only an Admin makes or gives one): both businesses, every branch, all admin pages with figures, salaries
  included; no counter, settings, users or WhatsApp. The server lets it run only the actions in `LOOK` (access.js), so **a new action that only reads belongs in `LOOK`; never one that saves**. The screens hide the buttons (`viewOnly()`,
  `styles/viewonly.css`: add a new changing button there); Stock shows only its Reports. It opens on All businesses. Tests `test/access.test.js`, PosAccessTest.
- **Day-end is only under Day book** (owner, 2026-12-24; the tab in Owner report is gone, also on the online head office, whose Day book now has "Day-end"). Its branch table's "Total sales" is the sales, as in the line above it (it used to take the expenses off).
- **Stock = Products, Stock in, Stock out, Count, Reports** (owner, 2026-12-24; replaces "one tab per job" of 2026-12-15): Stock in = What came in / Add a purchase / From the cashier; Stock out = What went out
  (sold, sent to branches, damaged, back to supplier, count less) / Send to a branch (Pets Medic only) / Return to a supplier / Damaged, expired or lost; Count = Count the shelf / Differences found. The cashier's Stock tab = In stock,
  Stock in, Stock out (permission `counter.stock`), no cost. Every list, the Stock report and the In / out log come from one function, `stockMoves(business)` in `stock-moves.js` (from the snapshot); a new kind of stock entry goes there AND in
  `ownerchecks.js`. A count writes "(counted N)" in its note; that is how the difference is known.
- **Owner report: "What an owner should check" and "Stock"** (owner, 2026-12-24): `src/db/ownerchecks.js` answers about 26 plain questions per business (profit, cash, stock, prices, customers, suppliers, entries) with Act now / Have a look /
  Fine / Not known and the entries behind each; `rep.checks[business]`, drawn by `owner-checks.js`, also in Excel and PDF. One set per business, never one figure for both. A question that cannot be answered says "Not known", never "Fine".
  Test `test/ownerchecks.test.js`.
- **Cashier's Stock in** (owner, 2026-12-24; replaces the "New stock arrived" pop-up): the form is on Stock → Stock in itself, both businesses: search the item, write how much came in the item's own unit, save (`rcvFormHtml`,
  `rcvDraft` in counter-stock.js; "+ Stock in" beside every item of the list). A KG item is written as bags of so many kg (schema **v21** `stock_receipt_lines.packs` / `pack_size`, `qty` = the total). It goes into stock at once (see "Stock in does not wait" below). Refused in receiving.js: part of a piece (`UNITS.whole`), the same bill number again. The owner is warned (`rcvWarnings`): written twice, already bought, no bill or photo, not what was ordered. The cashier has no stock-out form.
  Below the form: **Stock entries** (`stock-entries.js`; owner, 2026-12-24, replaces "Written down here" + "What came in" there): deliveries, purchases and stock from a branch in one searchable list, never returns or counts; each opens its **Bill of entry** (print, PDF, photo of the supplier's bill).
  Supplier, bill number, note and photo are optional; a supplier not on the list is typed (schema **v22** `stock_receipts.supplier_name`), the owner picks the account when approving.
  Every day and period report has the stock part: `src/db/stockbook.js` + `stocklist.js` (`loadStock`, `stockHtml`, `stockSheet`, `stockPdf`): what the cashier added (by whom, added / taken out) and what changed the stock without a sale. Owner checks `delivered` and `mixedunits`
  (items counted in pieces that are sold loose and as full bags: at The Pets Medic nearly all food; its prices are per kg).
- **Find sales** (owner, 2026-12-24; `owner-findsales.js`, Sales & insights → Sales): one search for an item, supplier, company, category or customer → how much was sold between two dates, by item / customer / month / bill, bought and left; also in the top search (Ctrl+K). A supplier's sales = sales of the items
  that name them as supplier or were ever bought from them; an item with several suppliers counts under each and the page says so; neither = "Supplier not known".
- **No Stock out at the counter** (owner, 2026-12-24): it is in the dashboard, Stock management → Stock out.
- **Phones** (owner, 2026-12-24: "all the features should also work on a phone"; salesmen open customer statements in the market): every counter and admin screen was opened at 390 px, both businesses, nothing cut off. Sale screen: a bar at the
  foot (`#billbar`, `drawBillBar`) shows items and total and goes to the bill. Boxes have 16px text below 900px (an iPhone zooms the page on smaller text). The app puts the cursor in a search box with `focusBox(el)`, never `el.focus()`: on a
  touch screen that opens the keyboard. A salesman = a web account whose role has only `counter.accounts` (statements, PDF, Excel; it can also receive payments).
  Below 600px a date box never cuts the year, a name takes the whole width, nothing is smaller than 11.5px, the price sheet is cards. `beforeinstallprompt` + `public/pos-auth/app.webmanifest` + My account → **App icon** (`installApp`, auth.js) put
  the app on a phone or desktop with its own icon (web version); the icon opens `/` on the address it was added from, so add it again after moving to the online address.
- **One place per question** (owner, 2026-12-24, after an audit of repeats; replaces every older note that says such a page or its code stays): removed the pages By company (Find sales → Companies),
  Settings → Delivery status (Owner report → Deliveries, needs `admin.ownerreport`), the products month summary on Branches & group (it is in Insights), and the unreachable code of the old Home page (`ownerPages.Dashboard`), Vouchers
  (counter and admin, with the journal form), Bank receipts and Supplier payment plan (`src/payplan.js`). The books are untouched: old vouchers still post, show in Day book and reverse through `db:reverse` (no button; there were none in the books),
  and `db:bankReceipts` / `db:compare` still answer. Before adding a page, check that no page already answers the question.
- **One stock worth** (owner, 2026-12-24): a product's worth = `stockValue` in the snapshot (state.js: Σ qty_delta × cost of its stock moves), so the Stock report, Insights, Slow stock, Owner report, Stock value, balance sheet and the
  Claude tool all show the same figure. **Never quantity × `avgCost`** for what stock is worth: once an item has been below zero that gives another number. `avgCost` is only the cost of the next piece. Test in `test/ownerchecks.test.js`.
- **No suggested items on the sale screen** (owner, 2026-12-24, both businesses; replaces the High runners / Recently sold tiles of 2026-12-23): the space under the product search stays blank until something is typed (`drawRes`, `fitBlank`).
- **Stock in does not wait for the owner** (owner, 2026-12-24; replaces every older note about approving deliveries): what the cashier writes down goes into stock at once (`recordReceived` in transactions.js: Dr inventory / Cr
  `stock_received` at the last known cost; "Goods received, bill not entered" on the balance sheet, a liability). The owner is told (menu badge "+1", Needs you today, Stock in → **Added by the cashier**, which keeps the record) and enters the
  purchase price: `clearReceived` takes that entry out and `recordPurchase` takes its place in one transaction; what was sold in between puts the price difference in COGS. Or takes it out again with a reason. Status values are unchanged:
  pending = in stock, price missing · approved = price entered · rejected = taken out. Old waiting deliveries go into stock at the next start (`receiving.stockWaiting`). Stock lists show the delivery on its day and the purchase only for what the owner
  changed (`stockMoves`, stockbook.js). A closed day refuses stock in like any other entry. Test `test/stockreceipt.test.js`.
- **Shower markup** (owner, 2026-12-24; The Pets Medic only): schema **v24** `products.is_shower` (product form → Type = Shower; also a service, so no stock); sold on the normal Sale screen, no button of its own. Settings → Shop has three
  markups: Sales (suggested price), OPD, **Shower** (`ui.showerMarkup`, default 25). `src/db/shower.js`: shower profit = that share of the PRICE (Rs 1,000 at 25% = Rs 250), after returns and bill discounts; a name ticked on this PC counts for every branch.
  Shown in Owner report → The Pets Medic → Showers, and in Excel / PDF. It is a worked-out figure: ledger, net profit and balance sheet stay as entered, and the counter never gets the percentage. Test `test/shower.test.js`.
- **Delivery notifications on phones** (owner, 2026-12-24; web version, `src/web/push.js`): the delivery boy hears of a new or cancelled delivery, the person who sent it hears packed / delivered / cancelled, also while the app is closed. The browsers' own
  Web Push (free, no package): encrypted for that phone, sent after the entry is saved, never waited for (no internet = tried again for about 12 minutes; the page shows the news anyway). Shop key and phones are in `<data>/push.json`, never in the books or git. Turned on per phone
  (button on the delivery page, in the "who delivers it" pop-up, My account); signing out or changing the account stops that phone. A phone needs the https address; an iPhone also the app icon. On screen a cashier is told of their own orders only
  (`deliveryNews`), the owner's side of all. Test `test/push.test.js` (no message leaves the PC in tests).
- **What a screen works as** (owner, 2026-12-24; replaces every older note about changing this PC's branch, the clinic list of The Pets Medic and "Use this PC's counter"): Settings → This PC has ONE list
  with the four places (Khosa Traders, Satellite Town, Queens Road, Bhalwal), changed with the owner code only. The choice belongs to the SCREEN (web: cookie `pmscreen_<port>`; desktop app: 'desktop') and is
  kept in `screens.json` beside the books (`src/db/screens.js`, `db:setScreenPlace`, permission `admin.pcbranch`): **no row of the books changes and no other screen does**. `current_branch_id`, `counter_business`,
  `pm_branch` in the settings stay what the PC itself is (set once by Save & lock on a new PC).
  - Posting: `ctx(payload)` in ipc.js gives an entry the branch of its business (`branchOf`): pass it the payload. A return or reversal goes to the branch of the entry it corrects. On this Khosa Traders PC the clinic in `pm_branch` (Satellite Town)
    keeps branch 4 numbers (`-B4-`), so they never clash with that clinic's own PC; Queens Road and Bhalwal use their own (`-B2-`, `-B3-`).
  - Reading: `books()` shows The Pets Medic's entries of the screen's clinic only; the other clinics' entries in the same database are extra sources (`kept`, `exported_at` null) in `branches.withSources`, so every report has the
    same totals whichever place the screen is on. Never read `current_branch_id` / `counter_business` from `db` in ipc.js: use `place()` or `books()`.
  - **Lock** (owner, 2026-12-25; replaces the "Change" button): pick the place → Lock (owner code) ; Unlock (owner code): the screen stays on that place; Change (owner code): moves to the place picked, still locked if it was. `db:setScreenPlace(code, pin, locked)`,
    `locked` in screens.json, `meta.lock`. A locked screen refuses, on the server, every change of another company or branch, for every login (`checkLock` in ipc.js runs `bizscope.check` on that place's books): **a new action that
    changes something belongs in `LOCKED_ACTIONS`** (screens.js). The POS there ignores the admin's business switch; the dashboard still shows what the login may see. On a new PC without entries Lock also sets the PC's own branch (`setThisBranch`).
  - Known limit: a branch FILE or online copy of a PC that entered for several clinics is still read as one clinic elsewhere. Test `test/screens.test.js`.
- **Screen sizes** (owner, 2026-12-25): every page and pop-up was scanned at 360, 390, 768, 960, 1024, 1100, 1366 and 1920 px for anything cut, outside or overlapping. On phones tab rows wrap to a second line (no sliding); from 960 to 1199 px the
  admin header stays on one line (the search box gives way). A table written without `<thead>` gets one in `labelCells`, so its phone cards carry the column names. Page width alone does not show a cut button: a card hides what runs past it.
- Two renderer files must not have a function of the same name (all are global; the later file wins without an error).
- Tests: `test/periods.test.js`, `test/branches.test.js`, `test/updater.test.js`, `test/bank.test.js`. Browser UI test
  without Electron: `npm run ui-test` (headless Edge over CDP against `test/ui-serve.js`).

**Updating the installed app (Smart App Control)** — this PC blocks new unsigned installers,
so `npm run build:win` fails at the NSIS step but still writes `dist\win-unpacked`. Close the
app, then copy `dist\win-unpacked\resources\app.asar` over
`%LOCALAPPDATA%\Programs\Pets Medic POS\resources\app.asar`. The owner decided against a
code-signing certificate. Schema migrations back up the live DB (`backups\petsmedic_before_vN_*`).

**Renderer (ported prototype)** — `src/renderer/core.js` (state `S`, helpers, mode),
`counter.js`, `accounts.js`, `people.js`, and the owner side in `owner-home.js`, `owner-reports.js`, `owner-insights.js`, `owner-branches.js`, `owner-report.js`, `owner-stock.js`, `owner-products.js`, `owner-settings.js` (was office.js; the file list and short-name guide are at the top of core.js). `S` is a read-only snapshot from `src/db/state.js`
(`window.db.state()`); every change goes through `window.db.*` then `refresh()`.
In counter mode the snapshot has **no cost fields at all**; office-only IPC calls are
refused in `src/main/ipc.js` without the PIN. Excel/PDF libs load from `node_modules`
(offline). `npm run smoke` drives the real window against a temp DB.

## Accounting rules

- **Weighted-average cost**: recomputed on each purchase; `cost_at_sale` snapshots
  the cost used for COGS on that line.
- **COGS** posted on every sale line.
- **Receivables (AR)** / **Payables (AP)** derived from party ledgers.
- **Advances**: a negative party balance is an advance — a **supplier advance is an
  asset**, a **customer advance is a liability**. Handle explicitly in the balance sheet.
- **Opening capital** = opening cash + opening inventory + opening AR − opening AP.

## Users & modes

- **Counter (cashier) mode**: default screen. Sale / OPD / Expense / Recovery /
  Supplier payment / Today's summary. **No cost, markup, or profit is ever shown here.**
- **Office (owner) mode**: PIN-protected. Dashboard, all reports, stock, products,
  parties, settings, markup %.

## Reports (owner mode)

Day-end, Day book, Cash book, Exceptions · Owner report (any period, click-through) · Insights & forecast, Find sales, Sales,
OPD/service (PM) · P&L, Balance sheet, Monthly trend, Monthly T.P.M (PM) · Who owes / we owe,
All branches (own page) · Stock (with low-stock + expiry alerts).

## Coding conventions

- Plain JS (no framework) in the renderer to match the prototype. Small, readable
  functions. No large dependencies unless justified.
- Keep SQL in `src/db/`. Keep IPC handlers in `src/main/`. UI in `src/renderer/`.
- **Every money mutation goes through one function** that writes the business row(s)
  **and** the balanced ledger rows **in a single SQLite transaction**. Never post one
  without the other.
- Write a **headless reconciliation test** that seeds data and asserts
  `|assets − (liabilities + capital + net profit)| < 1`. Run it after any change to
  the accounting path. (The prototype already has this pattern — port it.)
- When unsure about a business rule, **ask the owner (Adil)**; do not guess money logic.

## How to run / build

See `SETUP.md`. Quick reference:
- `npm install`
- `npm start` — run in development
- `npm run build:win` — produce the Windows installer in `dist/`

## Data / history

The real historical data lives in an **offline SQL Server** named `RPSERVER` used by
the old Retail Plus app. It is **not** in this folder. Plan is a **clean start with
opening balances** at a cut-off date; the full history is brought in read-only (see v4 above)
for look-ups and trend comparison. See `HANDOVER.md` → "Data & migration" before importing anything.
