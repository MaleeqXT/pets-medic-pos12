"use strict";
/* Owner side: financial statements added 2026-12-06 (owner's request "Build 1–4").
   Cash flow · Trial balance · Stock value at a date · Expenses month by month.
   Figures come from src/db/statements.js (the ledger and stock moves), so they tie to the
   Profit & loss and the Balance sheet. Each has Excel and PDF like the other reports. */

// "As at" one day: the same one-day bar as Day-end and Day book.
const stAsOf = (id, fn) => dayBar(id, fn, "As at");
const stLine = (label, v, cls = "") =>
  `<div class="acct ${cls}"><span>${label}</span><span class="${v < 0 ? "neg" : ""}">${formatNumber(v)}</span></div>`;
const stSub = () => (bizF ? bizName(bizF) : "Both businesses");

/* ---- 1. Cash flow ---- */
reportPages.cashflow = (box) => {
  box.innerHTML = `<div class="card">${range("cff", "cft", "cashFlowRun")}<div id="cfo"></div></div>`;
  cashFlowRun();
};
window.cashFlowRun = async () => {
  const from = document.getElementById("cff").value,
    to = document.getElementById("cft").value;
  const r = await call("cashFlow", { business: bizF || undefined, from, to });
  if (!r) return;
  const biz = r.lines.filter((l) => l.section === "business");
  const own = r.lines.filter((l) => l.section === "owner");
  const rows = [
    ["Money at the start", formatNumber(r.openingTotal)],
    ["— From the business —", ""],
    ...biz.map((l) => [l.label, formatNumber(l.net)]),
    ...r.expenseHeads.map((h) => ["    " + h.head, formatNumber(-h.amount)]),
    ["Cash from the business", formatNumber(r.fromBusiness)],
    ["— Owner and the other business —", ""],
    ...own.map((l) => [l.label, formatNumber(l.net)]),
    ["Net from the owner", formatNumber(r.fromOwner)],
    ["Net change in money", formatNumber(r.netChange)],
    ["Money at the end", formatNumber(r.closingTotal)],
    ["— Why cash differs from profit —", ""],
    ...r.bridge.map(([l, v]) => [l, formatNumber(v)]),
  ];
  setReport(
    "Cash flow",
    ["Line", "Amount"],
    rows,
    `${formatDate(from)} to ${formatDate(to)}   ${stSub()}`,
  );
  const methods = (list) =>
    list
      .filter((m) => m.bal)
      .map((m) => `${escapeHtml(m.method)} ${formatNumber(m.bal)}`)
      .join(" · ") || "—";
  const ok = Math.abs(r.openingTotal + r.netChange - r.closingTotal) < 1;
  document.getElementById("cfo").innerHTML =
    expBar("Cash flow") +
    `<div class="flex" style="gap:24px;align-items:flex-start;flex-wrap:wrap">
      <div style="flex:1 1 420px;max-width:560px">
        ${stLine("Money at the start of " + escapeHtml(formatDate(from)), r.openingTotal, "tot")}
        <div class="muted" style="font-size:11px;margin:-2px 0 8px">${methods(r.opening)}</div>
        <div class="b">From the business</div>
        ${biz.map((l) => stLine(escapeHtml(l.label), l.net)).join("")}
        ${r.expenseHeads.length ? `<details style="margin:2px 0 4px 10px"><summary class="muted" style="font-size:12px;cursor:pointer">Expenses paid, by head</summary>${r.expenseHeads.map((h) => stLine(escapeHtml(h.head), -h.amount)).join("")}</details>` : ""}
        ${stLine("Cash from the business", r.fromBusiness, "tot")}
        ${own.length ? `<div class="b u-mt8">Owner and the other business</div>${own.map((l) => stLine(escapeHtml(l.label), l.net)).join("")}${stLine("Net from the owner", r.fromOwner, "tot")}` : ""}
        ${stLine("Net change in money", r.netChange, "tot")}
        ${stLine("Money at the end of " + escapeHtml(formatDate(to)), r.closingTotal, "tot")}
        <div class="muted" style="font-size:11px;margin-top:-2px">${methods(r.closing)}</div>
        <p class="${ok ? "muted" : "neg"} u-fs11">${ok ? `${icon("check-lg")} Start + change = end.` : "Start + change does not equal the end — check Reports → Exceptions."}${r.movedBetweenAccounts ? ` Moved between cash, bank, safe and wallets: ${money(r.movedBetweenAccounts)} (not income or spending, so not counted above).` : ""}</p>
      </div>
      <div style="flex:1 1 360px;max-width:520px">
        <div class="b">Why cash differs from profit</div>
        ${r.bridge.map(([l, v], i) => stLine(escapeHtml(l), v, i === r.bridge.length - 1 ? "tot" : "")).join("")}
        <p class="muted u-fs11">Profit counts a sale when it is made and stock when it is sold. Cash counts money when it actually comes in or goes out. Credit sales, stock bought and supplier credit make the two differ.</p>
      </div>
    </div>`;
};

/* ---- 2. Trial balance ---- */
reportPages.tb = (box) => {
  box.innerHTML = `<div class="card">${stAsOf("tbt", "tbRun")}<div id="tbo"></div></div>`;
  tbRun();
};
window.tbRun = async () => {
  const to = document.getElementById("tbt").value;
  const r = await call("trialBalance", { business: bizF || undefined, to });
  if (!r) return;
  const name = (a) =>
    a === "ar"
      ? "Customers owe us (receivable)"
      : a === "ap"
        ? "We owe suppliers (payable)"
        : xpAcc(a);
  const rows = r.rows.map((x) => [
    name(x.account),
    x.debit ? formatNumber(x.debit) : "",
    x.credit ? formatNumber(x.credit) : "",
  ]);
  setReport(
    "Trial balance",
    ["Account", "Debit", "Credit"],
    [...rows, ["Total", formatNumber(r.debit), formatNumber(r.credit)]],
    `As at ${formatDate(to)}   ${stSub()}`,
  );
  document.getElementById("tbo").innerHTML =
    expBar("Trial balance") +
    `<div class="tablewrap" style="max-width:720px">
      <table>
        <thead><tr><th>Account</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead>
        <tbody>${r.rows
          .map(
            (x) =>
              `<tr><td>${escapeHtml(name(x.account))}</td><td class="n">${x.debit ? formatNumber(x.debit) : ""}</td><td class="n">${x.credit ? formatNumber(x.credit) : ""}</td></tr>`,
          )
          .join("")}</tbody>
        <tfoot><tr class="b"><td>Total</td><td class="n">${formatNumber(r.debit)}</td><td class="n">${formatNumber(r.credit)}</td></tr></tfoot>
      </table>
    </div>
    <p class="${r.balanced ? "muted" : "neg"} u-fs12">${r.balanced ? `${icon("check-lg")} Debits equal credits — the books balance.` : "Debits and credits differ — see Reports → Exceptions."} Every account with a balance on ${escapeHtml(formatDate(to))}; customer and supplier totals are split person by person in Money owed.</p>`;
};

/* ---- 3. Stock value at a date ---- */
let svOnly = true;
reportPages.stockval = (box) => {
  box.innerHTML = `<div class="card">${stAsOf("svt", "svRun")}
      <div class="row u-mt4"><div class="fld"><input id="svq" placeholder="Search product or company" oninput="svDraw()"></div>
      <label class="flex" style="font-size:12px;flex:0 0 auto"><input type="checkbox" id="svonly" ${svOnly ? "checked" : ""} class="u-w-auto" onchange="svOnly=this.checked;svDraw()"> only items in stock</label></div>
      <div id="svo"></div></div>`;
  svRun();
};
window.svRun = async () => {
  const to = document.getElementById("svt").value;
  const r = await call("stockValueAt", { business: bizF || undefined, to });
  if (!r) return;
  window.__sv = r;
  svDraw();
};
window.svDraw = () => {
  const r = window.__sv;
  const box = document.getElementById("svo");
  if (!r || !box) return;
  const q = (document.getElementById("svq")?.value || "").trim().toLowerCase();
  const list = r.rows.filter(
    (x) =>
      (!svOnly || x.qty > 0) &&
      (!q || [x.name, x.code, x.company].some((s) => (s || "").toLowerCase().includes(q))),
  );
  const kt = bizF === "khosa_traders";
  const value = list.reduce((a, x) => a + x.value, 0),
    sale = list.reduce((a, x) => a + x.saleValue, 0);
  setReport(
    "Stock value",
    [
      "Code",
      "Product",
      ...(kt ? ["Company"] : []),
      "Unit",
      "Qty",
      "Avg cost",
      "Value at cost",
      "Sale price",
      "Value at sale price",
    ],
    [
      ...list.map((x) => [
        x.code,
        x.name,
        ...(kt ? [x.company] : []),
        x.unit,
        x.qty,
        x.avgCost,
        x.value,
        x.salePrice,
        x.saleValue,
      ]),
      ["Total", "", ...(kt ? [""] : []), "", "", "", value, "", sale],
    ],
    `As at ${formatDate(r.to)}   ${stSub()}`,
  );
  box.innerHTML =
    expBar("Stock value") +
    `<div class="flex" style="justify-content:flex-end;gap:18px;padding:4px;flex-wrap:wrap">
      <span>${list.length} item(s)</span><span>At cost: <b>${money(value)}</b></span><span>At today's sale price: <b>${money(sale)}</b></span>
    </div>
    <div class="tablewrap" style="max-height:58vh">
      <table>
        <thead><tr><th>Code</th><th>Product</th>${kt ? "<th>Company</th>" : ""}<th>Unit</th><th class="n">Qty</th><th class="n">Avg cost</th><th class="n">Value at cost</th><th class="n">Sale price</th><th class="n">At sale price</th></tr></thead>
        <tbody>${
          list
            .map(
              (x) =>
                `<tr${x.qty < 0 ? ' style="color:var(--danger)"' : ""}><td class="muted">${escapeHtml(x.code)}</td><td>${escapeHtml(x.name)}</td>${kt ? `<td>${escapeHtml(x.company)}</td>` : ""}<td>${escapeHtml(x.unit)}</td><td class="n">${formatQty(x.qty)}</td><td class="n">${formatNumber(x.avgCost)}</td><td class="n">${formatNumber(x.value)}</td><td class="n">${x.salePrice ? formatNumber(x.salePrice) : ""}</td><td class="n">${x.saleValue ? formatNumber(x.saleValue) : ""}</td></tr>`,
            )
            .join("") || '<tr><td colspan="9" class="empty">Nothing in stock on that day.</td></tr>'
        }</tbody>
      </table>
    </div>
    <p class="${Math.abs(r.difference) < 1 ? "muted" : "neg"}" style="font-size:11px">${
      Math.abs(r.difference) < 1
        ? `${icon("check-lg")} All items together: ${money(r.value)} = stock in the books (balance sheet) on ${escapeHtml(formatDate(r.to))}.`
        : `All items ${money(r.value)} vs stock in the books ${money(r.books)}: difference ${money(r.difference)} — see Reports → Exceptions.`
    } "At sale price" uses today's selling prices. Negative quantities (red) mean more was sold than was entered as received.</p>`;
};

/* ---- 4. Expenses month by month ---- */
let exmBranch = "";
reportPages.expmonth = (box) => {
  box.innerHTML = `<div class="card">
      <div class="row">
        <div class="fld sm"><label>Up to</label><input id="ext" type="date" value="${today()}"></div>
        <div class="fld xs"><label>Months</label><input id="exn" type="number" value="12" min="1" max="36"></div>
        <div class="fld sm"><label>Branch</label><select id="exb"><option value="">All</option></select></div>
        <div class="fld xs u-self-end"><button class="btn sm" onclick="exmRun()">Show</button></div>
      </div>
      <div id="exo"></div></div>`;
  exmRun();
};
window.exmRun = async () => {
  const sel = document.getElementById("exb");
  if (sel && sel.value !== undefined) exmBranch = sel.value;
  const r = await call("expensesByMonth", {
    business: bizF || undefined,
    to: document.getElementById("ext").value,
    months: +document.getElementById("exn").value || 12,
    branch_id: exmBranch || null,
  });
  if (!r) return;
  if (sel)
    sel.innerHTML =
      '<option value="">All</option>' +
      r.branches
        .map(
          (b) =>
            `<option value="${b.id}" ${String(b.id) === String(exmBranch) ? "selected" : ""}>${escapeHtml(b.name)}</option>`,
        )
        .join("");
  const mLabel = (m) =>
    new Date(m + "-01T00:00:00").toLocaleString("en-GB", { month: "short", year: "2-digit" });
  setReport(
    "Expenses by month",
    ["Head", ...r.months.map(mLabel), "Total", "Average"],
    [
      ...r.heads.map((h) => [h.head, ...h.byMonth, h.total, h.average]),
      ["Total", ...r.monthTotals, r.total, Math.round(r.total / r.months.length)],
    ],
    `${mLabel(r.months[0])} to ${mLabel(r.months.at(-1))}   ${stSub()}`,
  );
  // a month well above the head's average is marked
  const hot = (h, v) => h.used >= 3 && v > h.average * 1.5 && v - h.average >= 1000;
  document.getElementById("exo").innerHTML =
    expBar("Expenses by month") +
    (r.heads.length
      ? `<div class="tablewrap" style="max-height:60vh">
      <table>
        <thead><tr><th>Head</th>${r.months.map((m) => `<th class="n">${mLabel(m)}</th>`).join("")}<th class="n">Total</th><th class="n">Average</th></tr></thead>
        <tbody>${r.heads
          .map(
            (h) =>
              `<tr><td>${escapeHtml(h.head)}</td>${h.byMonth.map((v) => `<td class="n${hot(h, v) ? " neg b" : ""}"${hot(h, v) ? ' title="Well above this head\'s monthly average"' : ""}>${v ? formatNumber(v) : '<span class="muted">–</span>'}</td>`).join("")}<td class="n b">${formatNumber(h.total)}</td><td class="n muted">${formatNumber(h.average)}</td></tr>`,
          )
          .join("")}</tbody>
        <tfoot><tr class="b"><td>Total</td>${r.monthTotals.map((v) => `<td class="n">${formatNumber(v)}</td>`).join("")}<td class="n">${formatNumber(r.total)}</td><td class="n">${formatNumber(Math.round(r.total / r.months.length))}</td></tr></tfoot>
      </table>
    </div>
    <p class="muted u-fs11">From the books, so reversals are already taken off and the totals match Profit & loss. <span class="neg b">Red</span> = a month well above that head's average.</p>`
      : '<div class="empty">No expenses in these months.</div>');
};
