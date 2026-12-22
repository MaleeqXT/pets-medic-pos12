"use strict";
/* Admin: Reports → Sales → Customer history. Everything one customer bought, product by product
   and month by month, from the bills in these books and the old Retail Plus bills together
   (db:customerPurchases → src/db/custhistory.js). It only reads; selling figures, no cost. */

let chCust = "",
  chFrom = "",
  chTo = "",
  chView = "products",
  chRp = "",
  chData = null;

const chMonth = (m) =>
  ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][
    Number(m.slice(5, 7)) - 1
  ] +
  " " +
  m.slice(0, 4);
const chWhere = (s) => (s === "rp" ? "Retail Plus" : "This app");
const chBillNo = (b) =>
  (b.source === "rp" ? "RP " : b.kind === "return" ? "Return " : "Bill ") + "#" + b.bill;
const chPeriod = (d) =>
  d.from || d.to
    ? `${d.from ? formatDate(d.from) : "start"} to ${d.to ? formatDate(d.to) : "today"}`
    : "All dates";
const chCustomers = () =>
  appData.parties
    .filter((p) => p.type !== "supplier" && (!bizF || p.business === bizF))
    .sort((a, b) => a.name.localeCompare(b.name));

reportPages.custhist = (box) => {
  const list = chCustomers();
  if (chCust && !list.some((p) => String(p.id) === String(chCust))) chCust = "";
  box.innerHTML = `<div class="card">
      <div class="hint help">Everything one customer bought: each product with quantity and amount, month by month, and every bill. Old Retail Plus bills and the bills made in this app are shown together. Nothing here changes the books.</div>
      <div class="row">
        <div class="fld"><label>Customer</label><select id="chc" data-search><option value="">— choose a customer —</option>${list.map((p) => `<option value="${p.id}" ${String(p.id) === String(chCust) ? "selected" : ""}>${escapeHtml(p.name)}</option>`).join("")}</select></div>
        <div class="fld sm"><label>From (empty = start)</label><input id="chf" type="date" value="${escapeHtml(chFrom)}"></div>
        <div class="fld sm"><label>To (empty = today)</label><input id="cht" type="date" value="${escapeHtml(chTo)}"></div>
        <div class="fld xs u-self-end"><button class="btn sm" id="chgo">Show</button></div>
      </div>
      <div id="cho"></div>
    </div>`;
  const sel = document.getElementById("chc");
  makeSearchable(sel);
  const run = () => {
    if (String(sel.value) !== String(chCust)) chRp = "";
    chCust = sel.value;
    chFrom = document.getElementById("chf").value;
    chTo = document.getElementById("cht").value;
    if (chFrom && chTo && chFrom > chTo) {
      [chFrom, chTo] = [chTo, chFrom];
      document.getElementById("chf").value = chFrom;
      document.getElementById("cht").value = chTo;
    }
    chRun();
  };
  sel.onchange = run;
  for (const field of box.querySelectorAll('input[type="date"]')) {
    field.onkeydown = (e) => {
      if (e.key === "Enter") run();
    };
    field.oninput = () => {
      const out = document.getElementById("cho");
      out.request = null;
      out.textContent = "Press Show to apply these dates.";
    };
  }
  document.getElementById("chgo").onclick = run;
  chRun();
};

async function chRun() {
  const out = document.getElementById("cho");
  if (!out) return;
  const request = Symbol();
  out.request = request;
  if (!chCust) {
    chData = null;
    out.innerHTML = '<div class="empty">Choose a customer to see what they bought.</div>';
    return;
  }
  out.textContent = "Loading customer history…";
  const d = await call("customerPurchases", {
    party_id: Number(chCust),
    from: chFrom,
    to: chTo,
    rp_id: chRp,
  });
  if (!out.isConnected || out.request !== request) return;
  if (!d || d === true) {
    out.textContent = "Could not load the history. Press Show to retry.";
    return;
  }
  chData = d;
  chDraw();
}
window.chPickRp = (id) => {
  chRp = id;
  chRun();
};
window.chSetView = (v) => {
  chView = v;
  chDraw();
};

function chRpLine(d) {
  if (!d.rp.loaded)
    return `<div class="muted u-fs12 u-m-6-0">No Retail Plus history is loaded on this PC, so only bills made in this app are shown.</div>`;
  if (d.rp.id)
    return `<div class="muted u-fs12 u-m-6-0">Old bills come from the Retail Plus account <b>${escapeHtml(d.rp.name)}</b> (matched by name). Retail Plus kept the customer only on credit bills; its cash bills have no name, so they cannot be shown here.</div>`;
  return `<div class="row u-m-6-0">
      <div class="fld"><label>${d.rp.candidates.length ? "Which Retail Plus account is this customer? (no exact name match)" : "No Retail Plus account has this name, so only bills made in this app are shown."}</label>${
        d.rp.candidates.length
          ? `<select onchange="chPickRp(this.value)"><option value="">— none —</option>${d.rp.candidates.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("")}</select>`
          : ""
      }</div>
    </div>`;
}

function chDraw() {
  const d = chData,
    out = document.getElementById("cho");
  if (!d || !out) return;
  const t = d.totals;
  const tile = (l, v, cls = "") =>
    `<div class="kpi ${cls}"><div class="l">${l}</div><div class="v s">${v}</div></div>`;
  const views = [
    ["products", `By product (${d.products.length})`],
    ["months", `By month (${d.months.length})`],
    ["bills", `Bills (${d.bills.length})`],
    ["lines", `Every line (${d.lines.length})`],
  ];
  const name = "Purchase history " + safeName(d.party.name);
  out.innerHTML = `${chRpLine(d)}
    ${
      d.lines.length
        ? `<div class="kpi-row">
        ${tile("Total bought", stMoney(t.amount))}
        ${tile("Bills", t.bills + (t.returns ? ` <small class="muted">+ ${t.returns} return(s)</small>` : ""))}
        ${tile("Products", t.products)}
        ${tile("First bill", escapeHtml(formatDate(t.first)))}
        ${tile("Last bill", escapeHtml(formatDate(t.last)))}
        ${tile("In Retail Plus", stMoney(t.old), "a")}
        ${tile("In this app", stMoney(t.here), "a")}
      </div>
      ${chBars(d)}
      <div class="sb" style="margin:10px 0 4px;flex-wrap:wrap;gap:8px">
        <div class="seg">${views.map(([k, l]) => `<button class="${k === chView ? "on" : ""}" onclick="chSetView('${k}')">${l}</button>`).join("")}</div>
        <div class="exp"><button class="btn sm sec" id="chx">${icon("file-earmark-spreadsheet")} Excel</button><button class="btn sm sec" id="chp">${icon("filetype-pdf")} PDF</button></div>
      </div>
      <div id="chv">${chTable(d)}</div>`
        : `<div class="empty">No bills for ${escapeHtml(d.party.name)} in this period.</div>`
    }`;
  if (!d.lines.length) return;
  document.getElementById("chx").onclick = () =>
    saveFile(name.replace(/\s+/g, "_") + "_" + today() + ".xlsx", chXlsx(d));
  document.getElementById("chp").onclick = () => saveDocPdf(chDoc(d), name, d.party.business);
}

// One bar per month: how much the customer bought (hover for the figure; the table has it too).
function chBars(d) {
  if (d.months.length < 2) return "";
  const max = Math.max(...d.months.map((m) => m.amount), 1);
  return `<div class="chbars" style="display:flex;align-items:flex-end;gap:2px;height:118px;margin:4px 0 2px;border-bottom:1px solid var(--line)">${d.months
    .map(
      (m) =>
        `<div title="${chMonth(m.month)}: ${stMoney(m.amount)} in ${m.bills} bill(s)" style="flex:1;min-width:0;max-width:64px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%">
          <div style="font-size:10px;color:var(--muted);white-space:nowrap">${d.months.length <= 14 ? formatNumber(m.amount) : ""}</div>
          <div style="width:72%;height:${Math.max(1, Math.round((Math.max(m.amount, 0) / max) * 92))}px;background:var(--acc);border-radius:4px 4px 0 0"></div>
        </div>`,
    )
    .join("")}</div>
    <div style="display:flex;gap:2px;font-size:10px;color:var(--muted);margin-bottom:6px">${d.months.map((m) => `<div style="flex:1;min-width:0;max-width:64px;text-align:center;white-space:nowrap;overflow:hidden">${d.months.length <= 14 ? chMonth(m.month).slice(0, 3) + " " + m.month.slice(2, 4) : m.month.slice(5)}</div>`).join("")}</div>`;
}

function chTable(d) {
  const wrap = (head, rows, foot = "") =>
    `<div class="tablewrap" style="max-height:52vh"><table><thead><tr>${head}</tr></thead><tbody>${rows}${foot}</tbody></table></div>`;
  const t = d.totals;
  if (chView === "products")
    return wrap(
      `<th>Product</th><th class="n">Quantity</th><th>Unit</th><th class="n">Bills</th><th class="n">Amount</th><th class="n">Share</th><th class="n">Average price</th><th class="n">Last price</th><th>Last bought</th>`,
      d.products
        .map(
          (p, i) =>
            `<tr style="cursor:pointer" title="Show the bills with this product" onclick="chProduct(${i})"><td>${escapeHtml(p.product)}</td><td class="n">${formatQty(p.qty)}</td><td class="muted">${escapeHtml(p.unit)}</td><td class="n">${p.bills}</td><td class="n b">${stNumber(p.amount)}</td><td class="n muted">${t.amount ? Math.round((p.amount / t.amount) * 100) + "%" : ""}</td><td class="n">${p.avgPrice == null ? "" : stNumber(p.avgPrice)}</td><td class="n">${p.lastPrice == null ? "" : stNumber(p.lastPrice)}</td><td>${escapeHtml(formatDate(p.last))}</td></tr>`,
        )
        .join(""),
      `<tr class="b"><td>Total</td><td></td><td></td><td class="n">${t.bills}</td><td class="n">${stNumber(t.amount)}</td><td colspan="4"></td></tr>`,
    );
  if (chView === "months")
    return wrap(
      `<th>Month</th><th class="n">Bills</th><th class="n">In Retail Plus</th><th class="n">In this app</th><th class="n">Amount</th>`,
      d.months
        .map(
          (m) =>
            `<tr><td>${chMonth(m.month)}</td><td class="n">${m.bills}</td><td class="n">${m.old ? stNumber(m.old) : ""}</td><td class="n">${m.here ? stNumber(m.here) : ""}</td><td class="n b">${stNumber(m.amount)}</td></tr>`,
        )
        .join(""),
      `<tr class="b"><td>Total</td><td class="n">${d.bills.length}</td><td class="n">${stNumber(t.old)}</td><td class="n">${stNumber(t.here)}</td><td class="n">${stNumber(t.amount)}</td></tr>`,
    );
  if (chView === "bills")
    return wrap(
      `<th>Date</th><th>Bill</th><th>Kept in</th><th>Paid by</th><th>Taken by</th><th class="n">Items</th><th class="n">Total</th>`,
      d.bills.map((b) => chBillRow(b)).join(""),
      `<tr class="b"><td colspan="6">Total</td><td class="n">${stNumber(t.amount)}</td></tr>`,
    );
  return wrap(
    `<th>Date</th><th>Bill</th><th>Product</th><th class="n">Quantity</th><th class="n">Price</th><th class="n">Amount</th>`,
    d.lines
      .slice()
      .reverse()
      .map(
        (l) =>
          `<tr${l.amount < 0 ? ' style="color:var(--danger)"' : ""}><td>${escapeHtml(formatDate(l.date))}</td><td>${chBillLink(l)}</td><td>${escapeHtml(l.product)}</td><td class="n">${formatQty(l.qty)}</td><td class="n">${l.price == null ? "" : stNumber(l.price)}</td><td class="n">${stNumber(l.amount)}</td></tr>`,
      )
      .join(""),
    `<tr class="b"><td colspan="5">Total</td><td class="n">${stNumber(t.amount)}</td></tr>`,
  );
}
const chBillLink = (b) =>
  b.source === "rp"
    ? `<a href="#" onclick="histBill('${escapeHtml(String(b.bill))}');return false" title="Open this Retail Plus bill">${escapeHtml(chBillNo(b))}</a>`
    : xpRec(b.table, b.bill, escapeHtml(chBillNo(b)));
const chBillRow = (b) =>
  `<tr${b.total < 0 ? ' style="color:var(--danger)"' : ""}><td>${escapeHtml(formatDate(b.date))}</td><td>${chBillLink(b)}</td><td class="muted">${chWhere(b.source)}</td><td>${escapeHtml(b.method)}</td><td class="muted">${escapeHtml(b.taken_by)}</td><td class="n">${b.items}</td><td class="n b">${stNumber(b.total)}</td></tr>`;

// One product: every time this customer bought it.
window.chProduct = (i) => {
  const d = chData,
    p = d && d.products[i];
  if (!p) return;
  const key = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const rows = d.lines
    .filter((l) => key(l.product) === key(p.product))
    .slice()
    .reverse();
  openModal(`<h3>${escapeHtml(p.product)} — ${escapeHtml(d.party.name)}</h3>
    <p class="muted u-fs12">${formatQty(p.qty)} ${escapeHtml(p.unit)} in ${p.bills} bill(s), ${stMoney(p.amount)} · ${chPeriod(d)}</p>
    <div class="tablewrap" style="max-height:56vh"><table>
      <thead><tr><th>Date</th><th>Bill</th><th class="n">Quantity</th><th class="n">Price</th><th class="n">Amount</th></tr></thead>
      <tbody>${rows.map((l) => `<tr${l.amount < 0 ? ' style="color:var(--danger)"' : ""}><td>${escapeHtml(formatDate(l.date))}</td><td>${escapeHtml(chBillNo(l))}</td><td class="n">${formatQty(l.qty)}</td><td class="n">${l.price == null ? "" : stNumber(l.price)}</td><td class="n">${stNumber(l.amount)}</td></tr>`).join("")}</tbody>
    </table></div>
    <div class="sb u-mt10"><span></span><button class="btn sec" onclick="closeModal()">Close</button></div>`);
};

// From a customer's statement (Admin): straight to this page for that customer.
function purchaseHistoryFor(id) {
  closeModal();
  chCust = String(id);
  chFrom = chTo = chRp = "";
  const p = party(id);
  if (p && p.business && typeof setMode === "function" && bizF !== p.business) setMode(p.business);
  rTab = "custhist";
  openOwnerPage("Reports", "sales");
}

/* ---------- Excel ---------- */
function chXlsx(d) {
  const t = d.totals;
  const title = `Purchase history: ${d.party.name}`;
  const made = `made ${formatDate(today())} ${new Date().toTimeString().slice(0, 5)}`;
  const footer = `${bizName(d.party.business)} · ${d.party.name} · ${chPeriod(d)}`;
  const sheet = (name, blocks, landscape = false) => ({
    name,
    title,
    subtitle: `${name} · ${chPeriod(d)} · ${made}`,
    blocks,
    landscape,
    footer,
  });
  const months = d.months.map((m) => m.month);
  const sheets = [
    sheet("Summary", [
      {
        heading: "Customer",
        cols: [
          { h: "Item", w: 30 },
          { h: "Value", w: 36 },
        ],
        rows: [
          ["Customer", d.party.name],
          ["Business", bizName(d.party.business)],
          ["Period", chPeriod(d)],
          ["Retail Plus account", d.rp.id ? d.rp.name : "none matched"],
          ["First bill", t.first ? formatDate(t.first) : ""],
          ["Last bill", t.last ? formatDate(t.last) : ""],
        ],
      },
      {
        heading: "Totals",
        cols: [
          { h: "Measure", w: 30 },
          { h: "Amount (Rs)", w: 36, t: "money" },
        ],
        rows: [
          ["Bought in Retail Plus (old bills)", t.old],
          ["Bought in this app", t.here],
        ],
        total: ["Total bought", t.amount],
        note: `${t.bills} bill(s), ${t.returns} return(s), ${t.products} product(s). Retail Plus kept the customer only on credit bills; its cash bills have no name and are not included.`,
      },
    ]),
    sheet(
      "By product",
      [
        {
          cols: [
            { h: "Product", w: 34 },
            { h: "Code", w: 10 },
            { h: "Unit", w: 8 },
            { h: "Quantity", w: 11, t: "num" },
            { h: "Bills", w: 8, t: "int" },
            { h: "Amount (Rs)", w: 15, t: "money" },
            { h: "Share", w: 8, t: "pct" },
            { h: "Average price", w: 13, t: "money" },
            { h: "Last price", w: 12, t: "money" },
            { h: "First bought", w: 12, t: "date" },
            { h: "Last bought", w: 12, t: "date" },
          ],
          rows: d.products.map((p) => [
            p.product,
            p.code,
            p.unit,
            p.qty,
            p.bills,
            p.amount,
            t.amount ? p.amount / t.amount : 0,
            p.avgPrice ?? "",
            p.lastPrice ?? "",
            p.first,
            p.last,
          ]),
          total: ["Total", "", "", "", t.bills, t.amount, t.amount ? 1 : "", "", "", "", ""],
        },
      ],
      true,
    ),
    sheet("By month", [
      {
        cols: [
          { h: "Month", w: 14 },
          { h: "Bills", w: 8, t: "int" },
          { h: "In Retail Plus", w: 16, t: "money" },
          { h: "In this app", w: 16, t: "money" },
          { h: "Amount (Rs)", w: 16, t: "money" },
        ],
        rows: d.months.map((m) => [chMonth(m.month), m.bills, m.old, m.here, m.amount]),
        total: ["Total", d.bills.length, t.old, t.here, t.amount],
      },
    ]),
    sheet(
      "Product by month",
      [
        {
          cols: [
            { h: "Product", w: 34 },
            ...months.map((m) => ({ h: chMonth(m), w: 12, t: "money" })),
            { h: "Total", w: 14, t: "money" },
          ],
          rows: d.products.map((p) => [
            p.product,
            ...months.map((m) => p.byMonth[m] || 0),
            p.amount,
          ]),
          total: ["Total", ...d.months.map((m) => m.amount), t.amount],
        },
      ],
      true,
    ),
    sheet("Bills", [
      {
        cols: [
          { h: "Date", w: 12, t: "date" },
          { h: "Bill", w: 14 },
          { h: "Kept in", w: 13 },
          { h: "Paid by", w: 10 },
          { h: "Taken by", w: 26 },
          { h: "Items", w: 8, t: "int" },
          { h: "Total (Rs)", w: 15, t: "money" },
        ],
        rows: d.bills.map((b) => ({
          v: [b.date, chBillNo(b), chWhere(b.source), b.method, b.taken_by, b.items, b.total],
          red: b.total < 0,
        })),
        total: ["Total", "", "", "", "", d.lines.length, t.amount],
      },
    ]),
    sheet("Every line", [
      {
        cols: [
          { h: "Date", w: 12, t: "date" },
          { h: "Bill", w: 14 },
          { h: "Kept in", w: 13 },
          { h: "Product", w: 34 },
          { h: "Quantity", w: 11, t: "num" },
          { h: "Price", w: 12, t: "money" },
          { h: "Amount (Rs)", w: 15, t: "money" },
        ],
        rows: d.lines.map((l) => ({
          v: [l.date, chBillNo(l), chWhere(l.source), l.product, l.qty, l.price ?? "", l.amount],
          red: l.amount < 0,
        })),
        total: ["Total", "", "", "", "", "", t.amount],
      },
    ]),
  ];
  return XLSX_STYLED.build({
    accent: d.party.business === "khosa_traders" ? "#1f4f9e" : "#26206b",
    sheets,
  });
}

/* ---------- PDF (A4 on the business letterhead) ---------- */
function chDoc(d) {
  const t = d.totals;
  const now = new Date();
  const long = d.bills.length > 250;
  return `<style>
    table.ch-t { font-size: 10.5px; } table.ch-t th { font-size: 9.5px; padding: 5px 6px; } table.ch-t td { padding: 3.5px 6px; }
    table.ch-t th.n { text-align: right; } .ch-neg { color: #b42318; }
    .ch-note { color: #6b6f76; font-size: 10.5px; margin: 6px 0; }
  </style>
  ${docHeader("Purchase history", d.party.name)}
  <div class="doc-meta">
    <div><span>Customer</span><b>${escapeHtml(d.party.name)}</b></div>
    <div><span>Period</span><b>${escapeHtml(chPeriod(d))}</b></div>
    <div><span>Total bought</span><b>${money(t.amount)}</b></div>
    <div><span>Bills</span><b>${t.bills}${t.returns ? " + " + t.returns + " return(s)" : ""}</b></div>
    <div><span>First / last bill</span><b>${escapeHtml(formatDate(t.first))} – ${escapeHtml(formatDate(t.last))}</b></div>
    <div><span>Made</span><b>${escapeHtml(formatDate(today()))} ${escapeHtml(now.toTimeString().slice(0, 5))}</b></div>
  </div>
  <div class="ch-note">Old Retail Plus bills ${money(t.old)} · bills in this app ${money(t.here)}.${d.rp.id ? " Retail Plus credit bills only (its cash bills carry no customer name)." : ""}</div>
  <h4>By product</h4>
  <table class="ch-t"><thead><tr><th>Product</th><th class="n">Quantity</th><th class="n">Bills</th><th class="n">Amount</th><th class="n">Share</th><th class="n">Average price</th><th class="n">Last price</th><th>Last bought</th></tr></thead><tbody>
    ${d.products.map((p) => `<tr><td>${escapeHtml(p.product)}</td><td class="n">${formatQty(p.qty)} ${escapeHtml(p.unit)}</td><td class="n">${p.bills}</td><td class="n">${formatNumber(p.amount)}</td><td class="n">${t.amount ? Math.round((p.amount / t.amount) * 100) + "%" : ""}</td><td class="n">${p.avgPrice == null ? "" : formatNumber(p.avgPrice)}</td><td class="n">${p.lastPrice == null ? "" : formatNumber(p.lastPrice)}</td><td>${escapeHtml(formatDate(p.last))}</td></tr>`).join("")}
    <tr class="tot"><td>Total</td><td></td><td class="n">${t.bills}</td><td class="n">${formatNumber(t.amount)}</td><td colspan="4"></td></tr>
  </tbody></table>
  <h4>By month</h4>
  <table class="ch-t"><thead><tr><th>Month</th><th class="n">Bills</th><th class="n">Amount</th></tr></thead><tbody>
    ${d.months.map((m) => `<tr><td>${chMonth(m.month)}</td><td class="n">${m.bills}</td><td class="n">${formatNumber(m.amount)}</td></tr>`).join("")}
    <tr class="tot"><td>Total</td><td class="n">${d.bills.length}</td><td class="n">${formatNumber(t.amount)}</td></tr>
  </tbody></table>
  <h4>Bills${long ? " (the newest 250; the Excel has every bill)" : ""}</h4>
  <table class="ch-t"><thead><tr><th>Date</th><th>Bill</th><th>Kept in</th><th>Paid by</th><th class="n">Items</th><th class="n">Total</th></tr></thead><tbody>
    ${d.bills
      .slice(0, 250)
      .map(
        (b) =>
          `<tr${b.total < 0 ? ' class="ch-neg"' : ""}><td>${escapeHtml(formatDate(b.date))}</td><td>${escapeHtml(chBillNo(b))}</td><td>${chWhere(b.source)}</td><td>${escapeHtml(b.method)}</td><td class="n">${b.items}</td><td class="n">${formatNumber(b.total)}</td></tr>`,
      )
      .join("")}
    ${long ? "" : `<tr class="tot"><td colspan="5">Total</td><td class="n">${formatNumber(t.amount)}</td></tr>`}
  </tbody></table>`;
}

/* ---- One account in full: click a name under Who owes or Customers & suppliers ---- */
// Every bill, visit, payment and return with its date, time and items, newest first. The balance
// is the ledger's. A bill paid in full leaves no mark in the ledger, so those are put in between.
function accountEntries(L) {
  const id = L.party.id,
    supplier = L.party.type === "supplier";
  const docs = new Map();
  const add = (list, table, word, mine) =>
    list.filter(mine).forEach((x) => {
      const kind = x.table || table;
      docs.set(kind + ":" + x.id, { ...x, kind, word: x.isReturn ? word + " return" : word });
    });
  if (supplier) add(appData.purchases, "purchases", "Purchase", (x) => x.supplierId === id);
  else {
    add(appData.sales, "sales", "Sale", (x) => x.customerId === id);
    add(appData.opd, "opd", "OPD", (x) => x.customerId === id);
  }
  const rows = L.rows.map((r) => {
    const key = r.refTable + ":" + r.refId,
      doc = docs.get(key);
    docs.delete(key);
    const e = { ...r, when: stmtWhen(r), bill: r.increase, paid: r.decrease };
    // the ledger holds only the unpaid part of a bill: show the bill and what was paid on it
    if (doc && Math.abs(doc.total - doc.paid - (r.increase - r.decrease)) < 0.01)
      Object.assign(e, { bill: doc.total, paid: doc.paid, mop: doc.paid ? doc.mop : "" });
    return e;
  });
  for (const x of docs.values()) {
    const when = x.date + (x.time ? " " + x.time : "");
    let at = rows.length;
    while (at && rows[at - 1].when > when) at--;
    rows.splice(at, 0, {
      when,
      ref: `${x.word} #${x.id}`,
      refTable: x.kind,
      refId: x.id,
      note: x.note,
      reversal: x.isReversal,
      bill: x.total,
      paid: x.paid,
      mop: x.mop,
      balance: at ? rows[at - 1].balance : L.broughtForward,
    });
  }
  return rows;
}
// The products of an entry; a purchase lists them at cost (the admin only).
function accountItems(r) {
  if (r.refTable !== "purchases" && r.refTable !== "purchase_returns") return entryItems(r);
  const p = appData.purchases.find(
    (x) => x.id === r.refId && (x.table || "purchases") === r.refTable,
  );
  if (!p) return escapeHtml(r.note || "");
  return (
    p.lines
      .map(
        (l) =>
          `<div class="it"><span>${escapeHtml(prod(l.productId)?.name || "?")}</span><span class="q">${formatQty(Math.abs(l.qty))} × ${formatNumber(l.cost)} = ${formatNumber(Math.abs(l.qty * l.cost))}</span></div>`,
      )
      .join("") + (p.note ? `<div class="it-note">${escapeHtml(p.note)}</div>` : "")
  );
}
async function partyAccount(id) {
  const L = await call("partyLedger", id, {});
  if (!L) return;
  const p = { ...L.party, ...(party(id) || {}) },
    supplier = p.type === "supplier";
  const rows = accountEntries(L);
  // old Retail Plus rows that were never carried into these books stay out of the totals
  const counted = L.history && !L.history.chained ? rows.filter((r) => !r.old) : rows;
  const sum = (k) => counted.reduce((a, r) => a + (r[k] || 0), 0);
  const last = (k) => rows.filter((r) => r[k] > 0 && !r.reversal).pop()?.when;
  const figure = (l, v, cls = "") =>
    `<div class="kpi ${cls}"><div class="l">${l}</div><div class="v s">${v}</div></div>`;
  const day = (d) => (d ? formatDate(d.slice(0, 10)) : "—");
  const amount = (n, cls = "") =>
    `<td class="n ${n < 0 ? "neg" : cls}">${n ? stNumber(n) : '<span class="muted">–</span>'}</td>`;
  openModal(`<h3>${escapeHtml(p.name)}</h3>
    <p class="muted u-m-0-0-6">${[p.farmName, p.phone, p.address].filter(Boolean).map(escapeHtml).join(" · ")}</p>
    <div class="kpi-row" id="pafigs">
      ${figure(L.balance < 0 ? "Paid ahead" : supplier ? "We owe" : "Owes us", stMoney(Math.abs(L.balance)), L.balance > 0 ? "d" : "")}
      ${figure(supplier ? "Total purchases" : "Total billed", stMoney(sum("bill")))}
      ${figure("Total paid", stMoney(sum("paid")))}
      ${figure("Last bill", day(last("bill")))}
      ${figure("Last payment", day(last("paid")))}
    </div>
    ${stmtCards(L, accountItems, supplier ? "Purchase" : "Bill", "Paid", {
      rows,
      up: (r) => r.bill,
      down: (r) => r.paid,
      when: (r) => xpWhen(r.when),
      tag: (r) => (r.mop ? ` <span class="chip">${escapeHtml(r.mop)}</span>` : ""),
    })}
    <div class="tablewrap patable pconly"><table id="patable"><thead><tr><th>Date &amp; time</th><th>Details</th><th class="n">Bill</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead>
      <tbody>${
        [...rows]
          .reverse()
          .map(
            (r) =>
              `<tr${r.reversal ? ' class="neg"' : ""}><td class="u-nowrap">${escapeHtml(xpWhen(r.when))}</td><td><b>${escapeHtml(r.ref)}</b>${r.mop ? ` <span class="chip">${escapeHtml(r.mop)}</span>` : ""}${accountItems(r)}${r.user ? `<div class="muted u-fs11">by ${escapeHtml(r.user)}</div>` : ""}</td>${amount(r.bill)}${amount(r.paid, "pagot")}<td class="n b">${stNumber(r.balance)}</td></tr>`,
          )
          .join("") || '<tr><td colspan="5" class="empty">No entries yet.</td></tr>'
      }</tbody></table></div>
    <div class="sb u-mt10"><div class="flex wrap">
        <button class="btn" onclick="payParty(${id})">${icon("cash")} ${supplier ? "Pay" : "Receive payment"}</button>
        <button class="btn sec" onclick="profileModal(${id})">${icon("pencil")} Edit</button>
        <button class="btn sec" onclick="partyLedgerModal(${id})">${icon("printer")} Statement: print, PDF, Excel</button>
      </div><button class="btn sec" onclick="closeModal()">Close</button></div>`);
  document.getElementById("modal").classList.add("wide");
}
