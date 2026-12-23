"use strict";
/* Document numbers on the screens (owner, 2026-12-23): every invoice, order, payment and other
   entry shows its own number (src/docnumbers.js), and it can be found by that number: in the
   dashboard's search box (owner-search.js) and at the counter with the search button or Ctrl+K.
   It only looks things up; nothing is changed. */

// table → [list in appData, what it is called]
const DOC_LISTS = {
  sales: ["sales", "Invoice"],
  sale_returns: ["sales", "Sale return"],
  orders: ["orders", "Order"],
  payments: ["payments", "Payment"],
  purchases: ["purchases", "Purchase order"],
  purchase_returns: ["purchases", "Return to supplier"],
  opd: ["opd", "OPD visit"],
  expenses: ["expenses", "Expense"],
  vouchers: ["vouchers", "Voucher"],
  staff_advances: ["advances", "Staff advance"],
  adjustments: ["adjustments", "Stock adjustment"],
  stock_receipts: ["stockReceipts", "Stock received"],
  stock_transfers: ["transfers", "Branch transfer"],
  opening_entries: ["openings", "Opening balance"],
};
// a plain "123" looks through these; the others are found by their full number
const DOC_MAIN =
  "sales sale_returns orders payments purchases purchase_returns opd expenses vouchers".split(" ");
const docRows = (table) => {
  const list = DOC_LISTS[table]?.[0];
  const main = list === "sales" || list === "purchases" ? list : table;
  return (appData[list] || []).filter((x) => (x.table || main) === table);
};
/** The number of a saved entry of this PC. */
const recNo = (table, id) => docRows(table).find((x) => x.id === id)?.no || "#" + id;
/** The number of an entry saved just now, before the books are read again. */
const newNo = (table, id, more = {}) =>
  DOCNUMBERS.docNo(table, { id, branch_id: appData.meta.branchId, ...more });
/** "return this bill became" on an old order was kept as "sales #12". */
const doneRefText = (text) =>
  String(text || "").replace(/^sales #(\d+)$/, (_, id) => recNo("sales", +id));

function docTitle(table, x) {
  if (table === "orders") return x.kind === "purchase" ? "Order to supplier" : "Customer order";
  if (table === "payments")
    return x.direction === "out" ? "Payment to supplier" : "Payment received";
  if (table === "vouchers") return VOUCHER_LABEL[x.kind] || "Voucher";
  return DOC_LISTS[table][1];
}
/** Entries of this PC that carry the number typed (its own, the old Retail Plus number, or a
 *  payment's bank reference). → [{ table, x, title, no, old, who, amount }] */
function docFind(text, tables = Object.keys(DOC_LISTS)) {
  const typed = String(text || "").trim();
  const asked = DOCNUMBERS.parse(typed);
  const found = [];
  for (const table of tables) {
    const byNumber = asked && (DOC_MAIN.includes(table) || (asked.prefix && asked.prefix !== "RP"));
    for (const x of docRows(table)) {
      const byRef =
        table === "payments" &&
        typed.length >= 4 &&
        x.bankRef &&
        x.bankRef.toLowerCase() === typed.toLowerCase();
      if (!byRef && !(byNumber && DOCNUMBERS.matches(asked, x))) continue;
      const old = DOCNUMBERS.oldNo(x.note);
      found.push({
        table,
        x,
        no: x.no,
        title: docTitle(table, x),
        state: x.isReversal ? "reversal" : x.reversedBy ? "reversed" : "",
        old: old ? "RP-" + old.no : "",
        who:
          party(x.customerId ?? x.partyId ?? x.supplierId)?.name ||
          x.patientName ||
          x.name ||
          x.cat ||
          (table === "sales" || table === "sale_returns" ? "Walk-in" : ""),
        amount:
          table === "orders"
            ? x.lines.reduce((a, l) => a + l.qty * l.price, 0)
            : (x.total ?? x.amount),
      });
    }
  }
  return found;
}

/* ---- the counter's search ---- */
// what this person may open anyway, for the business of the counter
function counterFindTables() {
  const money = can("counter.recovery", "counter.accounts", "counter.today");
  return [
    ...(can("counter.sale", "counter.today") ? ["sales", "sale_returns"] : []),
    ...(can("counter.sale", "counter.accounts", "counter.stock") ? ["orders"] : []),
    ...(money ? ["payments"] : []),
    ...(can("counter.opd", "counter.today") && !isKT() ? ["opd"] : []),
    ...(can("counter.accounts") ? ["purchases", "purchase_returns"] : []),
    ...(can("counter.expense", "counter.today") ? ["expenses", "staff_advances"] : []),
    ...(can("counter.today") ? ["vouchers"] : []),
  ];
}
let docHits = [];
function findDocModal() {
  openModal(`<h3>${icon("search")} Find by number</h3>
    <input id="fdq" type="search" autocomplete="off" aria-label="Document number" placeholder="Invoice, order or payment number, e.g. ${newNo("sales", 123)} or 123" oninput="drawDocHits()" onkeydown="if(event.key==='Enter')openDocHit(0)">
    <div id="fdr" class="u-mt10"></div>`);
  drawDocHits();
  setTimeout(() => document.getElementById("fdq")?.focus(), 50);
}
function drawDocHits() {
  const text = document.getElementById("fdq").value.trim();
  const box = document.getElementById("fdr");
  docHits = docFind(text, counterFindTables())
    .filter((h) => h.x.business === shownBusiness())
    .sort((a, b) => (a.x.date < b.x.date ? 1 : -1))
    .slice(0, 40);
  box.innerHTML = docHits.length
    ? docHits
        .map(
          (h, i) =>
            `<button class="gsrow" onclick="openDocHit(${i})"><b>${escapeHtml(h.no)}${h.state ? ` <span class="chip warn">${h.state}</span>` : ""}</b><span>${escapeHtml(
              [
                h.title,
                formatDate(h.x.date),
                h.who,
                h.amount ? money(Math.abs(h.amount)) : "",
                h.old && "old no. " + h.old,
              ]
                .filter(Boolean)
                .join(" · "),
            )}</span></button>`,
        )
        .join("")
    : `<div class="muted u-fs12">${text ? `Nothing found for “${escapeHtml(text)}”.` : "INV = invoice · PO = purchase order · SO = customer order · REC = payment received · PAY = payment to a supplier. A bank reference works too."}</div>`;
}
function openDocHit(i) {
  const h = docHits[i];
  if (!h) return;
  if (h.table === "purchases" || h.table === "purchase_returns")
    return h.x.supplierId
      ? partyLedgerModal(h.x.supplierId)
      : toast(`${h.no}: paid at once, no supplier account`, 3000);
  if (h.table === "expenses" || h.table === "staff_advances")
    return toast(`${h.no} · ${formatDate(h.x.date)} · ${h.who} · ${money(h.amount)}`, 5000);
  previewReceipt(h.table, h.x.id);
}
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
  if (!appData || mode !== "counter" || !document.getElementById("findBtn")) return;
  e.preventDefault();
  if (!document.getElementById("modalbg").classList.contains("show")) findDocModal();
});
