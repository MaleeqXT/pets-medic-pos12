# HANDOVER — Pets Medic POS (full project brief)

**Owner / product lead:** Adil Khosa (acting as architect; auditor of the monthly accounts).
**Operator / on-the-ground owner:** Rashid Hussain (Adil's brother; runs the hospitals).
**Developer:** Claude Code (this is the handover to it).
**Date:** 2 December 2026.

This document is the complete context. `CLAUDE.md` is the short always-on version;
`SETUP.md` has the commands. Read all three before starting.

---

## 1. The business

**The Pets Medic** — a veterinary hospital group in Sargodha, Pakistan, with three
branches: **Satellite Town, Queens Road, Bhalwal.** Two kinds of income:
- **Retail** — "Foods & Accessories": pet food, accessories, medicines sold over the counter.
- **OPD / clinic** — doctor consultation and service fees (outdoor/outpatient).

**Khosa Traders** — a **poultry-vaccine distribution** business run by the same family
(suppliers include Vaksindo, Bioveta, CTC Bio, Zurich, Hivet). It shares staff and the
same PC/record-keeping but is a **separate business** and must be reported separately.

Staff are not highly technical. Transactions must take **seconds** to enter. The system
must be hard to misuse and must make tampering visible — this is as much a **governance /
transparency tool** as a POS.

---

## 2. Goals

1. Record **sales, OPD income, expenses, supplier payments, and customer recoveries**
   quickly at the counter.
2. Keep **inventory** with weighted-average cost, low-stock and expiry alerts.
3. Maintain **true double-entry accounting** that always reconciles.
4. Produce the **reports an owner/auditor needs**: day-end, P&L, balance sheet, sales,
   sales by company, OPD, cash book, monthly T.P.M, party balances, stock.
5. Enforce **integrity controls** so reception staff cannot silently alter money records.
6. Keep the **two businesses** and the **three branches** cleanly separated but
   consolidatable.

---

## 3. Users & modes

- **Counter (cashier) mode** — the default day-to-day screen.
  - One thing visible at a time; keyboard-driven; Enter submits.
  - Actions: **Sale, OPD, Expense, Recovery (customer payment in), Supplier payment,
    Today's summary.**
  - **Never shows cost, markup, or profit.** A receptionist sees totals and what they
    entered, nothing about margins.
- **Office (owner) mode** — PIN-protected.
  - Dashboard, all reports, stock management, product management, parties, settings,
    editable markup %.

---

## 4. Functional requirements (counter)

- **Sale**: live tap-to-add product search; type quantity from the **keyboard** (no
  on-screen number dial); per-line discount; the running bill appears as a **list below**
  the entry; choose **payment method** (Cash, JazzCash, EasyPaisa, Card, Credit…) which is
  **tagged in the reports**.
  - **Credit sales require a named customer** (Walk-in is not allowed for credit; prompt
    to add the customer on the spot). Credit sales create/increase that customer's
    receivable and must appear under **Recovery**.
- **OPD**: doctor/service name + amount + payment method (+ optional customer).
- **Expense**: manual expense with category; **supplier payments** are a kind of expense/
  payment out; tag the business.
- **Recovery**: list every customer with balance > 0; record a payment received against
  their balance (accounting-balance approach).
- **Saved entries appear in a list** for the day. Entries **cannot be deleted or edited.**
  To correct one, the user presses **Reverse**, which creates a **new minus entry** with a
  **mandatory comment**, shown in **red**. No PIN needed to reverse.
- **Mouse scrolling must work** everywhere (known past bug: `height:100%` → use
  `min-height:100%`).

---

## 5. Accounting engine

- Double-entry. Every transaction posts **balanced** debit/credit ledger rows inside one
  DB transaction, alongside the business record.
- `Assets = Liabilities + Capital + Retained Earnings` holds at all times.
- **Weighted-average cost** inventory; **COGS** on each sale line (`cost_at_sale`).
- **AR / AP** derived from party ledgers.
- **Advances** = negative party balances: supplier advance is an **asset**, customer
  advance is a **liability**.
- **Opening capital** = opening cash + opening inventory + opening AR − opening AP.
- Port the prototype's **headless reconciliation test**: seed → run `accounts()` → assert
  the sheet balances to < 1 PKR.

---

## 6. Reports (owner)

Day-end · P&L · Balance sheet · Sales · Sales by company · OPD/service · Cash book ·
Monthly T.P.M · Balances (AR/AP) · Stock (+ low-stock and expiry alerts).
Each report filterable by **branch**, **business**, and **date range**, and shows
**payment-method breakdown** where relevant.

---

## 7. Governance / audit controls

Adil audits the monthly accounts and has written an audit document ("Record-Keeping
Issues & Transparency Requirements") with ~20 requirements and ~15 exception checks.
**That document is authoritative — ask Adil for the latest copy and implement to it.**
The system should, at minimum, build in these controls and **flag these exceptions**:

Controls:
- Append-only records; corrections only via red reversal entries with comments.
- Credit sale blocked without a named customer.
- Payment-method tagging on every money movement.
- Counter staff cannot see or change profit/markup.
- Clean separation of the two businesses and three branches.
- One-click backup; backup prompted before any import/migration.

Exception checks the reports should surface (owner mode):
- Negative stock; sales **below cost**; products with **missing cost**.
- **Duplicate customers/suppliers** (e.g. Farhan/Gulraiz Qureshi, Nourvet, Dimond).
- **Placeholder / phantom stock** (there were ~46 such items to clean).
- Non-product junk entries to strip (RENT / TEST / "PREVIOUS RECIEVE" items).
- **Cross-business leakage** (Khosa Traders money booked to Pets Medic or vice versa).
- Supplier **over-payments** (advances) and unusual round-number manual adjustments.
- Day-end **cash variance** (counted vs system).
- Reversals and who/when (a visible correction log).

---

## 8. Branches & consolidation

Start **single-branch**, but design the schema with `branch_id` everywhere so that:
- Each branch runs its own local DB.
- A **day-end export** can be produced per branch.
- Branch day-ends can later be **consolidated** into a group view. (Build the export/
  import of day-end files before attempting any live sync; there is no reliable internet.)

---

## 9. Data & migration

- The old **Retail Plus** app stores its data in an **offline Microsoft SQL Server**
  instance named **`RPSERVER`** (confirmed from its `configuration.txt`). The database
  files are **binary** and are **not** in this handover folder — only the Retail Plus
  program and exported PDF reports are.
- **Recommended approach: clean start.** Build the new app, set **opening balances at a
  cut-off date** (e.g. 30 Nov or 31 Dec 2026) from the latest monthly reports, and go
  live. Keep Retail Plus installed as a **read-only archive** of history. This matches the
  audit's advice (do not carry years of accumulated errors into the clean system).
- **If full transaction history is later required**: export the `RPSERVER` tables
  (customers, products, sales, purchases, payments) to CSV/Excel first — via Retail Plus's
  own "Export to Excel", or SQL Server Management Studio → Tasks → Export Data — then write
  an importer. Do **not** attempt to read the `.mdf`/`.bak` files directly.
- **Before any export or migration: back up each branch's `RPSERVER` database** (`.bak`)
  and keep an off-site copy. Work only from copies.

---

## 10. What already exists (reuse these)

Located in the sibling folders of this project (`..\Project work\`, `..\Retail Plus\`),
and in the project chat with Adil:

- **Working single-file HTML/JS prototype** of the whole app: Counter/Office split,
  keyboard sale flow, saved-entry list, red append-only reversals, credit-requires-customer,
  recovery list, the full report set, and a **double-entry `accounts()` engine** over a
  swappable `Store` layer (currently `localStorage`, key `petsmedic_v5`). **This is the
  starting point — wrap it in Electron and swap `Store` to SQLite.** Ask Adil for the
  latest prototype file / artifact link.
- **`product names.xls`** — the product master (≈132 products) and an editable import
  template with columns: `code, name, urdu_name, company, category, unit, sell_by_weight,
  opening_stock, cost, sale_price, trade_price, low_alert, expiry_req, is_service`.
- **Monthly report PDFs** (Aug–Nov 2026) in `..\Project work\` — source for opening
  balances, party balances, stock, and sales/OPD/expense figures.
- Reconstructed, balanced month datasets (JSON) built from those PDFs for testing.

---

## 11. Suggested build order

1. Scaffold Electron + better-sqlite3 (see `SETUP.md`). Get an empty window running.
2. Create the SQLite schema (section "Data model" in `CLAUDE.md`) + migrations.
3. Build the data-access layer + IPC bridge (`window.db`), and the **single balanced
   money-mutation** function with its reconciliation test.
4. Port the prototype UI into the renderer; swap `Store` calls to `window.db`.
5. Product import (from the Excel template) and opening-balance setup.
6. Reports + exception checks.
7. One-click backup; day-end export.
8. Package with `electron-builder` → `.exe`; test on a real branch PC.
9. (Later) Multi-branch consolidation; optional full-history import.

**Ask Adil before inventing any money rule.** Keep the accounting honest and always
reconciling — that is the whole point of the project.
