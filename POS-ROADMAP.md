# Pets Medic POS review and build plan

[Current end-to-end workflow for counter staff and Admin](POS-WORKFLOW.md)

Start with the existing counter screens, finish the release checks, then add Laravel/MySQL coverage one module at a time. Retail sales, OPD, inventory, credit collections, staff, branch reports and accounting are already implemented in the POS. The Laravel branch API reads the MySQL branch list and synchronizes it from the local SQLite books.

## Module review

| Module | What exists | CRUD and work still needed |
| --- | --- | --- |
| Businesses and branches | Two business keys, editable business names, branch add/list/edit, protected delete, local PC assignment and MySQL branch sync. | Keep the two business keys stable for the pilot. Add branch archive/reactivate if closed sites need to disappear from selectors. Keep deletion for unused branches. Give the owner PC responsibility for publishing the shared branch list and test offline edits before enabling more publishers. |
| Products and prices | Product add/list/edit/deactivate, item code search, units, weight sales, price history and Excel preview. | Make this the first new Laravel/MySQL master-data module. Add business-scoped search and paging, then create/edit/archive through the same rules. Check old codes before import. Use a separate barcode field only if items have a different printed code from the SKU. |
| Customers and suppliers | Shared account model, create/edit, phone/WhatsApp, balances, credit limits, statements and collection follow-ups. | Second Laravel/MySQL module. Use one account form with Customer and Supplier views. Add active/inactive filters and a duplicate-review flow by business and phone before any account merge. Preserve existing balances and account history when an account is archived. |
| Pets, doctors and services | Pet profiles, clinic visits with medicines, vaccination history/cards, next-due reminders, and service fees in Admin settings. | Keep customer → pet lookup in the OPD screen. Reuse the existing doctor and service controls. Dedicated doctor/service catalogue CRUD is useful when branches need shared presets. Add an appointment calendar only if the clinic starts booking slots. |
| Staff and permissions | Staff records, PINs, owner/manager/cashier roles, staff advances, salary payroll and activity logs. | Reuse staff add/edit/deactivate. Enable named cashier shifts during the pilot. Verify who can see costs, approve stock, change credit limits, close months, and view salaries. If staff move to Laravel later, migrate the role rules with them. |
| Orders and invoices | Khosa Traders orders, open order list, invoice conversion, invoice history, stock movements and ledger postings. | Keep one Orders screen. Complete the order and post its invoice in the same database transaction. Verify double-submit and retry handling so one order produces one invoice. Draft orders can be opened or cancelled with a reason. |
| Retail sales and returns | Product search, F2/F9 shortcuts, named credit sales, receipt preview/printing, partial returns and reversal. | Keep the normal sale on one screen. Show a saved bill number and a reprint action immediately after save. Confirm the local printer and paper size for each branch. Make the bill save safe to retry. |
| Purchases and stock | Counter receipt queue, owner approval with costs, supplier invoices, returns, adjustments, transfers and reorder reports. Expiry can be captured on a receipt line. | Make pending approvals easy to find. Verify quantity, supplier invoice and expiry at approval. If the business needs to know how much remains in each batch, add lot number, expiry and lot-level stock tracking as a separate module. Corrections to approved stock go through returns or adjustments. |
| Expenses, recoveries and bank payments | Expense categories, supplier payments, customer recoveries, bank references and attachments, vouchers and statements. | Reuse the account page for payment and statement. Keep common expense categories and payment methods short. Put bank receipt/reference fields on the payment form when Bank is selected. Use reverse and repost for paid mistakes. |
| Day close and reports | Cash count, day/month close and reopen, owner day book, branches/group, P&L, balance sheet, trial balance, cash flow and exceptions. | Keep a guided end-of-day checklist on Today. Verify business, branch and period filters on real pilot examples. Reports are reads and exports. Close and reopen are audited actions. |
| Opening balances, history and recovery | Excel dry run, backup-before-import, Retail Plus history import, manual and rolling SQLite backups. | Run a one-branch import rehearsal with actual opening cash and counted stock. Try a restore into a separate folder and check database, bank/stock receipt attachments and imported history. Document the recovery steps for the owner. |

Here CRUD means add, view/search, edit, and archive for master data. For posted sales, payments and stock, the useful actions are post, view, return, reverse, and reprint. The existing ledger keeps corrections traceable.

## Counter flow to aim for

| Task | Staff steps |
| --- | --- |
| Pets Medic cash sale | F2 to search or scan the item code → Enter adds the item → confirm quantity → enter cash received if change is needed → F9 → saved bill and receipt. |
| Credit sale | Pick or add the customer at the bill → show how much will go on the account → save → open the customer statement from the bill. |
| Khosa Traders order | Choose customer first → add items → save as order for later, or save invoice when goods go out → open or print from Orders. |
| OPD visit | Find customer by name or phone → select pet or add one → choose service and fee → add medicines if needed → save/print → set next due if relevant. |
| New delivery | Counter records supplier invoice, quantities and required expiry → owner reviews the pending receipt and enters costs → approval posts stock and payable once. |
| Recovery or supplier payment | Open the party account → see previous balance → enter amount and method → save → show new balance and receipt. |
| End of day | Today → count cash by method → save count → review difference and outstanding items → close the day → export/print the summary. |

**Implemented in this review.** Clear draft now resets the bill, customer, payment details, and any link to an existing order. The cashier can keep the draft from the confirmation. Clearing a loaded order leaves it open for invoicing later.

## Build sequence

1. **Pilot readiness.** Check the actual cashier printer from an installed browser and the Windows build. Rehearse restore on a copy, choose one branch PC, assign the correct business, set cashier PINs, confirm a cut-off date, and validate opening balances and counted stock against the branch records.
2. **Fast sale and order flow.** Time five real counter tasks in practice mode. Start with cash sales, credit sales and order conversion. Aim for one save action from the completed bill, a visible receipt number, and no duplicate invoice on retry. Complete order conversion atomically before pilot invoices rely on it.
3. **Product master in Laravel/MySQL.** Deliver a paginated, business-scoped list and search first, then add/edit/archive using the existing product form and validation. Preserve IDs, units, stock history, and price audit. Decide which database owns catalog edits before accepting them at multiple PCs.
4. **Accounts in Laravel/MySQL.** Add customer and supplier search, create/edit/archive, and duplicate review. Keep credit limits restricted to authorized staff. Continue deriving account balances from the ledger and compare them with the existing statement tests.
5. **Receive stock and finish day close.** Improve the owner approval queue and Today checklist. Run counter receipt → approval → sale → return → close using one business at a time. Verify stock quantity, cash by payment method, and a balanced ledger.
6. **Expand after the first branch.** Trial offline branch sync and repeat the recovery drill. Add shared service presets, lot-level stock or appointment booking only when the pilot shows an operational need.

## Checks and risks

- `php artisan serve` opens the practice POS. Laravel's `/up` endpoint and both Laravel tests passed on this PC. Practice records are temporary. Database and browser tests in this review used temporary or in-memory data.
- The final Node run reported 148 passed, 5 failed and 1 timed out. Four failures were due to missing Electron or ASAR dependencies, and the Retail Plus fixture export could not load `Get-FileHash`. The currency fixture helper now works with Windows line endings. The browser suite that includes printing did not finish within the 20-second test budget. Treat the installer, real receipt printer, and live Retail Plus migration as separate pilot checks.
- The sale screen currently posts an invoice and then requests an order status update separately. An interrupted update can leave a paid invoice beside an open order. Make that a single commit and add a retry test before relying on it in daily distribution.
- The renderer refreshes broad POS state after saves, including historic transaction lists. A local in-memory check with synthetic sales produced about 299 KB at 1,000 sales and 1.49 MB at 5,000. At 5,000, loading and serializing took a median of 32 ms before any browser work. Measure a representative branch copy and prioritize loading today first and paging older records as volume grows.
- Branch MySQL sync mirrors a SQLite snapshot and deletion records. Choose a single owner for the catalogue before multiple PCs can edit the same branch list. Adding CRUD routes alone will not resolve conflicting offline edits.
- The project brief refers to a separate record-keeping audit document. Confirm its latest requirements before declaring the rollout complete.

## Code to reuse

- [Counter screen and keyboard routes](src/renderer/counter.js), [shared screen state and navigation](src/renderer/core.js), [accounts and orders](src/renderer/accounts.js)
- [Existing product, account and pet validation](src/db/master.js), [staff and payroll](src/db/staff.js), [stock receipt approval](src/db/receiving.js)
- [Posting rules](src/db/transactions.js), [balanced ledger transaction](src/db/ledger.js), [day/month locks](src/db/periods.js), [automatic backup](src/db/autobackup.js)
- [POS command routing and permissions](src/main/ipc.js), [SQLite schema and migrations](src/db/migrations.js), [Laravel branch API](routes/api.php) and [branch sync controller](app/Http/Controllers/BranchController.php)
