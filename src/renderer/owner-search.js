"use strict";
/* Owner side: one search box in the admin header (owner 2026-12-08). Finds a customer or
   supplier, a product, or any record by its number (bill, OPD visit, purchase, payment, expense,
   voucher) from whatever page is open, in both businesses. It only looks things up and opens
   the screens that already exist (ledger, stock card, the record in full); nothing is changed. */

let adminSearchText = "";
const GS_MAX = 6;
// [state list, table for the record view, label]
const GS_RECORDS = [
  ["sales", "sales", "Bill"],
  ["opd", "opd", "OPD visit"],
  ["purchases", "purchases", "Purchase"],
  ["payments", "payments", "Payment"],
  ["expenses", "expenses", "Expense"],
  ["vouchers", "vouchers", "Voucher"],
];
const gsBiz = (b) => (b ? (b === "khosa_traders" ? "KT" : "PM") : "");

/** Everything that matches `q`. Pure: reads S only. → [{ group, title, sub, open }] */
function adminSearch(q) {
  q = String(q || "")
    .trim()
    .toLowerCase();
  if (q.length < 2 && !/^#?\d+$/.test(q)) return [];
  const out = [];
  const has = (...parts) =>
    parts
      .filter((x) => x != null)
      .join(" ")
      .toLowerCase()
      .includes(q);
  // a number (with or without #): the records that carry it
  const n = /^#?(\d+)$/.exec(q);
  if (n) {
    const id = +n[1];
    for (const [list, table, label] of GS_RECORDS) {
      for (const r of appData[list] || []) {
        if (r.id !== id || (r.table && r.table !== table)) continue;
        const who = party(r.customerId ?? r.partyId ?? r.supplierId)?.name || r.cat || r.kind || "";
        const amt = r.total ?? r.amount;
        out.push({
          group: "Records",
          title: `${label} #${r.id}${r.isReversal ? " (reversal)" : r.reversedBy ? " (reversed)" : ""}`,
          sub: [formatDate(r.date), who, amt != null ? money(amt) : "", gsBiz(r.business)]
            .filter(Boolean)
            .join(" · "),
          open: { rec: [table, r.id] },
        });
      }
    }
  }
  const people = appData.parties.filter((p) => has(p.name, p.phone));
  for (const p of people.slice(0, GS_MAX)) {
    const sup = p.type === "supplier";
    out.push({
      group: "Customers & suppliers",
      title: p.name,
      sub: [
        sup ? "Supplier" : p.type === "both" ? "Customer & supplier" : "Customer",
        gsBiz(p.business),
        p.balance ? `${sup ? "we owe" : "owes"} ${money(Math.abs(p.balance))}` : "",
        p.active === false ? "inactive" : "",
      ]
        .filter(Boolean)
        .join(" · "),
      open: { party: p.id },
    });
  }
  if (people.length > GS_MAX)
    out.push({ group: "Customers & suppliers", more: people.length - GS_MAX });
  const prods = appData.products.filter((p) => has(p.name, p.code, p.company));
  for (const p of prods.slice(0, GS_MAX))
    out.push({
      group: "Products",
      title: p.name,
      sub: [
        p.code,
        p.company,
        gsBiz(p.business),
        p.isService ? "service" : `stock ${formatQty(p.qty)} ${p.unit || ""}`.trim(),
        `price ${formatNumber(p.retail)}`,
      ]
        .filter(Boolean)
        .join(" · "),
      open: { product: p.id, service: !!p.isService },
    });
  if (prods.length > GS_MAX) out.push({ group: "Products", more: prods.length - GS_MAX });
  // words in a voucher or expense note
  if (!n) {
    const notes = [];
    for (const [list, table, label] of [
      ["vouchers", "vouchers", "Voucher"],
      ["expenses", "expenses", "Expense"],
    ])
      for (const r of appData[list] || [])
        if (r.note && has(r.note, r.cat, r.takenBy))
          notes.push({
            group: "Vouchers & expenses",
            title: `${label} #${r.id} · ${r.cat || r.kind || ""}`,
            sub: [formatDate(r.date), money(r.amount), r.note, gsBiz(r.business)]
              .filter(Boolean)
              .join(" · "),
            open: { rec: [table, r.id] },
            date: r.date,
          });
    notes.sort((a, b) => (a.date < b.date ? 1 : -1));
    out.push(...notes.slice(0, GS_MAX));
  }
  return out;
}

let gsList = [];
function gsDraw() {
  const inp = document.getElementById("gsearch");
  let box = document.getElementById("gsres");
  if (!inp) return box?.remove();
  adminSearchText = inp.value;
  gsList = adminSearch(adminSearchText);
  if (!adminSearchText.trim()) return box?.remove();
  if (!box) {
    box = makeElement('<div id="gsres" class="gsres" role="listbox"></div>');
    document.body.appendChild(box);
  }
  const r = inp.getBoundingClientRect();
  box.style.top = r.bottom + 4 + "px";
  box.style.left = Math.max(8, Math.min(r.left, innerWidth - 468)) + "px";
  if (!gsList.length) {
    box.innerHTML = `<div class="gsnone">${adminSearchText.trim().length < 2 ? "Type at least two letters, or a record number." : `Nothing found for “${escapeHtml(adminSearchText.trim())}”.`}</div>`;
    return;
  }
  let g = "";
  box.innerHTML = gsList
    .map((x, i) => {
      const head = x.group !== g ? `<div class="gsg">${escapeHtml((g = x.group))}</div>` : "";
      return (
        head +
        (x.more
          ? `<div class="gsmore">and ${x.more} more: type more letters</div>`
          : `<button class="gsrow" data-i="${i}" onclick="gsOpen(${i})"><b>${escapeHtml(x.title)}</b><span>${escapeHtml(x.sub)}</span></button>`)
      );
    })
    .join("");
}
function gsClose(clear) {
  document.getElementById("gsres")?.remove();
  if (clear) {
    adminSearchText = "";
    const inp = document.getElementById("gsearch");
    if (inp) inp.value = "";
  }
}
function gsOpen(i) {
  const o = gsList[i]?.open;
  if (!o) return;
  gsClose(true);
  if (o.party) return partyLedgerModal(o.party);
  if (o.product) return o.service ? editProduct(o.product) : productLedgerModal(o.product);
  if (o.rec) return explain(xpEntryView({ src: xpSelf(), table: o.rec[0], id: o.rec[1] }));
}
function gsKey(e) {
  if (e.key === "Escape") return gsClose(true);
  if (e.key === "Enter") {
    const first = gsList.findIndex((x) => x.open);
    if (first >= 0) gsOpen(first);
  }
}
document.addEventListener("click", (e) => {
  if (!e.target.closest || e.target.closest("#gsres") || e.target.closest("#gsearch")) return;
  gsClose(false);
});
// Ctrl+K puts the cursor in the search box (admin only)
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    const inp = document.getElementById("gsearch");
    if (!inp) return;
    e.preventDefault();
    inp.focus();
    inp.select();
  }
});
