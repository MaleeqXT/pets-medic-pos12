"use strict";
/* Owner side: one search box in the admin header (owner 2026-12-08). Finds a customer or
   supplier, a product, or any document by its number (invoice, purchase order, payment, OPD visit,
   purchase, expense, voucher; of any branch) from whatever page is open, in both businesses. It only looks things up and opens
   the screens that already exist (ledger, stock card, the record in full); nothing is changed. */

let adminSearchText = "";
const GS_MAX = 6;
const gsBiz = (b) => (b ? (b === "khosa_traders" ? "KT" : "PM") : "");

/** Everything that matches `q`. Pure: reads S only. → [{ group, title, sub, open }] */
function adminSearch(q) {
  q = String(q || "")
    .trim()
    .toLowerCase();
  const asked = DOCNUMBERS.parse(q); // a document number: "INV-B4-000123", "po 12", "123", "RP-6"
  if (q.length < 2 && !asked) return [];
  const out = [];
  const has = (...parts) =>
    parts
      .filter((x) => x != null)
      .join(" ")
      .toLowerCase()
      .includes(q);
  // documents: this PC's entries (docfind.js), then the other branches' (gsDocs, read from the server)
  const addDoc = (no, state, parts, open) =>
    out.push({
      group: "Documents",
      title: no + (state ? ` (${state})` : ""),
      sub: parts.filter(Boolean).join(" · "),
      open,
    });
  for (const h of docFind(q))
    addDoc(
      h.no,
      h.state,
      [
        h.title,
        formatDate(h.x.date),
        h.who,
        h.amount != null ? money(h.amount) : "",
        gsBiz(h.x.business),
        h.old && "old no. " + h.old,
      ],
      { rec: [h.table, h.x.id] },
    );
  if (gsDocs.q === q)
    for (const d of gsDocs.rows) {
      if (out.some((x) => d.self && x.open?.rec?.[0] === d.table && x.open.rec[1] === d.id))
        continue;
      addDoc(
        d.no,
        "",
        [
          d.srcName,
          formatDate(d.datetime),
          d.party,
          d.amount != null ? money(d.amount) : "",
          gsBiz(d.business),
          d.oldNo && "old no. RP-" + d.oldNo,
        ],
        { doc: d },
      );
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
  // customers kept in the other branches' books
  const away = gsAway.filter((r) => has(r.name, r.phone, r.whatsapp));
  for (const r of away.slice(0, GS_MAX))
    out.push({
      group: "Customers & suppliers",
      title: r.name,
      sub: ["Customer", gsBiz(r.business), r.srcName, r.balance ? `owes ${money(r.balance)}` : ""]
        .filter(Boolean)
        .join(" · "),
      open: { away: [r.src, r.party_id], business: r.business },
    });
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
  // how much of it was sold (Find sales)
  if (!asked && can("admin.sales"))
    for (const [kind, list] of [
      ["item", prods],
      ["supplier", people.filter((p) => p.type !== "customer")],
    ])
      for (const x of list.slice(0, 3))
        out.push({
          group: "How much was sold",
          title: `Sales of ${x.name}`,
          sub: [FIND_KINDS[kind][0], gsBiz(x.business)].join(" · "),
          open: { sales: { kind, business: x.business, name: x.name } },
        });
  // words in a voucher or expense note
  if (!asked) {
    const notes = [];
    for (const [list, table] of [
      ["vouchers", "vouchers"],
      ["expenses", "expenses"],
    ])
      for (const r of appData[list] || [])
        if (r.note && has(r.note, r.cat, r.takenBy))
          notes.push({
            group: "Vouchers & expenses",
            title: `${r.no} · ${r.cat || r.kind || ""}`,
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
let gsDocs = { q: "", rows: [] }; // documents of every branch that carry the number typed
let gsDocTimer = null;
// Documents of the other branches: asked for once the typing stops.
function gsAskDocs(text) {
  const q = text.trim().toLowerCase();
  clearTimeout(gsDocTimer);
  if (gsDocs.q === q || !(DOCNUMBERS.parse(q) || /^\S*\d\S*$/.test(q))) return;
  if (!can("admin.daybook", "admin.ownerreport", "admin.sales", "admin.statements", "admin.group"))
    return;
  gsDocTimer = setTimeout(async () => {
    const rows = await call("findDocument", { text: q });
    if (document.getElementById("gsearch")?.value.trim().toLowerCase() !== q) return;
    gsDocs = { q, rows: rows || [] };
    gsDraw();
  }, 250);
}
let gsAway = []; // read when the cursor enters the search box
async function gsReady() {
  if (!can("admin.sales")) return;
  const R = await call("balancesAsOf", { side: "ar", asOf: today() });
  gsAway = (R?.rows || []).filter((r) => !r.self);
  if (document.getElementById("gsearch")?.value) gsDraw();
}
document.addEventListener("focusin", (e) => e.target.id === "gsearch" && gsReady());
function gsDraw() {
  const inp = document.getElementById("gsearch");
  let box = document.getElementById("gsres");
  if (!inp) return box?.remove();
  adminSearchText = inp.value;
  gsList = withOwn(() => adminSearch(adminSearchText)); // also while a report shows other books
  gsAskDocs(adminSearchText);
  if (!adminSearchText.trim()) return box?.remove();
  if (!box) {
    box = makeElement('<div id="gsres" class="gsres" role="listbox"></div>');
    document.body.appendChild(box);
  }
  const r = inp.getBoundingClientRect();
  box.style.top = r.bottom + 4 + "px";
  box.style.left = Math.max(8, Math.min(r.left, innerWidth - 468)) + "px";
  if (!gsList.length) {
    box.innerHTML = `<div class="gsnone">${adminSearchText.trim().length < 2 ? "Type at least two letters, or a document number." : `Nothing found for “${escapeHtml(adminSearchText.trim())}”.`}</div>`;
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
  if (o.sales) return openFindSales(o.sales);
  if (o.party) return partyLedgerModal(o.party);
  if (o.away) {
    if (bizF !== o.business) setMode(o.business);
    return customerDetail(...o.away);
  }
  if (o.product) {
    if (appData !== ownData && ownData) {
      // its numbers are of this PC's product list: opened from the page that shows that list
      setMode(withOwn(() => prod(o.product)).business);
      skTab = "products";
      oTab = "Stock";
      render();
    }
    return o.service ? editProduct(o.product) : productLedgerModal(o.product);
  }
  if (o.doc) return explain(xpEntryView(o.doc));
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
