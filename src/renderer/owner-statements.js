"use strict";
/* Owner side: financial statements added 2026-12-06 (owner's request "Build 1–4").
   Cash flow · Trial balance · Stock value at a date · Expenses month by month.
   Figures come from src/db/statements.js (the ledger and stock moves), so they tie to the
   Profit & loss and the Balance sheet. Each has Excel and PDF like the other reports. */

// Every run owns its output node. Discard late replies after a date, business or tab change.
let stDay = "";
// Refresh the current view in place so custom dates and stock searches survive.
function stRefresh() {
  const panel = document.querySelector("#rb [data-statement]");
  if (!panel) return;
  const bar = panel.parentElement.querySelector(".pbar");
  if (!bar) return exmRun();
  if (bar.dataset.d) return pbDay(bar, 0);
  pbGo(bar);
}
document.addEventListener("visibilitychange", () => {
  // not while dates are typed but not searched yet
  if (!document.hidden && !document.querySelector("#modalbg.show, #xp.on, .searchbtn.due"))
    stRefresh();
});
const stNumber = (v, digits = 2) =>
  Number(v).toLocaleString("en-PK", { maximumFractionDigits: digits });
const stMoney = (v) => escapeHtml(currencySymbol()) + " " + stNumber(v);
function stReport(name, head, rows, extra) {
  // Preserve product codes and labels verbatim, including numeric codes.
  const text =
    /^(?:Code|Barcode|Item|Product|Customer|Phone|WhatsApp|Farm|Address|Business|Bank reference \/ TID|Into account|Branch|Note|Patient|Doctor|Services|Pay|Time|Entry|Source|Unit)$/;
  const data = rows.map((row) =>
    row.map((v, i) => (i === 0 || text.test(head[i]) ? v : asNumber(v))),
  );
  _reportData[name] = { head, rows: data, extra, financial: true };
}
function stTrace(title, accounts, to, from, sign = "dr", branch = "", business = bizF) {
  return explainLink(
    {
      kind: "trace",
      title,
      financial: true,
      spec: {
        accounts,
        sign,
        business,
        ...scopeArg(),
        from,
        to,
        branch_id: branch || undefined,
      },
    },
    escapeHtml(title),
  );
}
/** ask: asks the server itself (all businesses side by side). */
async function stRead(id, method, opts, ask) {
  const target = document.getElementById(id);
  target.dataset.statement = method;
  const token = Symbol();
  target.request = token;
  const business = bizF;
  const fields = target.parentElement.querySelectorAll('input[type="date"], #exn');
  for (const field of fields) {
    field.required = true;
    if (field.type === "date") field.max = today();
    if (!field.checkValidity()) {
      target.innerHTML = '<p class="neg">Check the dates and number of months.</p>';
      field.reportValidity();
      return null;
    }
  }
  if (["bso", "tbo", "svo"].includes(id)) stDay = opts.to;
  waitText(target, '<p class="muted waiting" role="status">Loading statement…</p>');
  let result;
  try {
    const spec = { ...opts, ...scopeArg() };
    result = await (ask ? ask(spec) : call(method, { ...spec, business: business || undefined }));
  } catch {
    result = null;
  }
  if (!target.isConnected || target.request !== token || bizF !== business) return null;
  if (!result || result === true) {
    target.innerHTML =
      '<p class="neg" role="alert">Statement unavailable. Check the connection and try again.</p>';
    return null;
  }
  return result;
}
const stAsOf = (id, fn) => dayBar(id, fn, "As at", stDay || PBAR?.to || today());
const stLine = (label, v, cls = "") =>
  `<div class="acct ${cls}"><span>${label}</span><span class="${v < 0 ? "neg" : ""}">${stNumber(v)}</span></div>`;
const stSub = () => scopeName();

/* ---- 1. Cash flow ---- */
reportPages.cashflow = (box) => {
  box.innerHTML = `<div class="card">${range("cff", "cft", "cashFlowRun")}<div id="cfo"></div></div>`;
  cashFlowRun();
};
const cashFlowSides = (r) => [
  ["Money at the start", r.openingTotal],
  ["From the business"],
  ...r.lines.filter((l) => l.section === "business").map((l) => [l.label, l.net]),
  ["Cash from the business", r.fromBusiness],
  ["Owner and the other business"],
  ...r.lines.filter((l) => l.section === "owner").map((l) => [l.label, l.net]),
  ["Net from the owner", r.fromOwner],
  ["Net change in money", r.netChange],
  ["Money at the end", r.closingTotal],
  ["Why cash differs from profit"],
  ...r.bridge.map(([l, v]) => [l, v]),
];
window.cashFlowRun = async () => {
  const from = document.getElementById("cff").value,
    to = document.getElementById("cft").value;
  if (!bizF)
    return sideBySide("cfo", "Cash flow", "cashFlow", { from, to }, cashFlowSides, {
      totals: [
        "Money at the start",
        "Cash from the business",
        "Net from the owner",
        "Net change in money",
        "Money at the end",
      ],
      extra: `${formatDate(from)} to ${formatDate(to)}`,
    });
  const r = await stRead("cfo", "cashFlow", { from, to });
  if (!r) return;
  const biz = r.lines.filter((l) => l.section === "business");
  const own = r.lines.filter((l) => l.section === "owner");
  const rows = [
    ["Money at the start", stNumber(r.openingTotal)],
    ...r.opening.map((m) => ["Opening · " + m.method, m.bal]),
    ["— From the business —", ""],
    ...biz.map((l) => [l.label, stNumber(l.net)]),
    ...r.expenseHeads.map((h) => ["    " + h.head, stNumber(-h.amount)]),
    ["Cash from the business", stNumber(r.fromBusiness)],
    ["— Owner and the other business —", ""],
    ...own.map((l) => [l.label, stNumber(l.net)]),
    ["Net from the owner", stNumber(r.fromOwner)],
    ["Net change in money", stNumber(r.netChange)],
    ["Money at the end", stNumber(r.closingTotal)],
    ...r.closing.map((m) => ["Closing · " + m.method, m.bal]),
    ["Moved between accounts (excluded)", r.movedBetweenAccounts],
    ["— Why cash differs from profit —", ""],
    ...r.bridge.map(([l, v]) => [l, stNumber(v)]),
  ];
  stReport(
    "Cash flow",
    ["Line", "Amount"],
    rows,
    `${formatDate(from)} to ${formatDate(to)}   ${stSub()}`,
  );
  const methods = (list) =>
    list
      .filter((m) => m.bal)
      .map((m) => `${escapeHtml(m.method)} ${stNumber(m.bal)}`)
      .join(" · ") || "—";
  const ok = Math.abs(r.openingTotal + r.netChange - r.closingTotal) < 0.005;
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
        <p class="${ok ? "muted" : "neg"} u-fs11">${ok ? `${icon("check-lg")} Start + change = end.` : "Start + change does not equal the end — check Reports → Exceptions."}${r.movedBetweenAccounts ? ` Moved between cash, bank, safe and wallets: ${stMoney(r.movedBetweenAccounts)} (not income or spending, so not counted above).` : ""}</p>
      </div>
      <div style="flex:1 1 360px;max-width:520px">
        <div class="b">Why cash differs from profit</div>
        ${r.bridge.map(([l, v], i) => stLine(escapeHtml(l), v, i === r.bridge.length - 1 ? "tot" : "")).join("")}
        <p class="muted u-fs11 help">Profit counts a sale when it is made and stock when it is sold. Cash counts money when it actually comes in or goes out. Credit sales, stock bought and supplier credit make the two differ.</p>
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
  const name = (a) =>
    a === "ar"
      ? "Customers owe us (receivable)"
      : a === "ap"
        ? "We owe suppliers (payable)"
        : xpAcc(a);
  if (!bizF)
    return sideBySide(
      "tbo",
      "Trial balance",
      "trialBalance",
      { to },
      (r) => [
        ...r.rows.map((x) => [name(x.account), x.debit || "", x.credit || ""]),
        ["Total", r.debit, r.credit],
      ],
      { totals: ["Total"], heads: ["Debit", "Credit"], extra: `as at ${formatDate(to)}` },
    );
  const r = await stRead("tbo", "trialBalance", { to });
  if (!r) return;
  const rows = r.rows.map((x) => [
    name(x.account),
    x.debit ? stNumber(x.debit) : "",
    x.credit ? stNumber(x.credit) : "",
  ]);
  stReport(
    "Trial balance",
    ["Account", "Debit", "Credit"],
    [...rows, ["Total", stNumber(r.debit), stNumber(r.credit)]],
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
              `<tr><td>${stTrace(name(x.account), [x.account], to, undefined, x.credit ? "cr" : "dr")}</td><td class="n">${x.debit ? stNumber(x.debit) : ""}</td><td class="n">${x.credit ? stNumber(x.credit) : ""}</td></tr>`,
          )
          .join("")}</tbody>
        <tfoot><tr class="b"><td>Total</td><td class="n">${stNumber(r.debit)}</td><td class="n">${stNumber(r.credit)}</td></tr></tfoot>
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
  window.__sv = null;
  const r = await stRead("svo", "stockValueAt", { includeZero: true, to });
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
  const both = !bizF; // each item says whose it is, and each business has its own total
  const value = list.reduce((a, x) => a + x.value, 0),
    sale = list.reduce((a, x) => a + x.saleValue, 0);
  stReport(
    "Stock value",
    [
      "Code",
      "Product",
      ...(both ? ["Business"] : []),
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
        ...(both ? [bizName(x.business)] : []),
        ...(kt ? [x.company] : []),
        x.unit,
        x.qty,
        x.avgCost,
        x.value,
        x.salePrice,
        x.saleValue,
      ]),
      ...(both ? BOTH : []).map((b) => {
        const mine = list.filter((x) => x.business === b);
        return [
          "Total",
          "",
          bizName(b),
          "",
          "",
          "",
          deSum(mine, "value"),
          "",
          deSum(mine, "saleValue"),
        ];
      }),
      ["Total", "", ...(kt || both ? [""] : []), "", "", "", value, "", sale],
    ],
    `As at ${formatDate(r.to)}   ${stSub()} · ${svOnly ? "In stock" : "All items"}${q ? " · Search " + q : ""}`,
  );
  box.innerHTML =
    expBar("Stock value") +
    `<div class="flex" style="justify-content:flex-end;gap:18px;padding:4px;flex-wrap:wrap">
      <span>${list.length} item(s)</span>${
        both
          ? BOTH.map(
              (b) =>
                `<span>${escapeHtml(bizName(b))}: <b>${stMoney(
                  deSum(
                    list.filter((x) => x.business === b),
                    "value",
                  ),
                )}</b></span>`,
            ).join("")
          : ""
      }<span>At cost: <b>${stMoney(value)}</b></span><span>At today's sale price: <b>${stMoney(sale)}</b></span>
    </div>
    <div class="tablewrap" style="max-height:58vh">
      <table>
        <thead><tr><th>Code</th><th>Product</th>${both ? "<th>Business</th>" : ""}${kt ? "<th>Company</th>" : ""}<th>Unit</th><th class="n">Qty</th><th class="n">Avg cost</th><th class="n">Value at cost</th><th class="n">Sale price</th><th class="n">At sale price</th></tr></thead>
        <tbody>${
          list
            .map(
              (x) =>
                `<tr${x.qty < 0 ? ' style="color:var(--danger)"' : ""}><td class="muted">${escapeHtml(x.code)}</td><td><button class="link" data-product="${x.id}" onclick="productLedgerModal(${x.id},'', '${r.to}')">${escapeHtml(x.name)}</button></td>${both ? `<td>${escapeHtml(bizName(x.business))}</td>` : ""}${kt ? `<td>${escapeHtml(x.company)}</td>` : ""}<td>${escapeHtml(x.unit)}</td><td class="n">${stNumber(x.qty, 9)}</td><td class="n">${stNumber(x.avgCost)}</td><td class="n">${stNumber(x.value)}</td><td class="n">${x.salePrice ? stNumber(x.salePrice) : ""}</td><td class="n">${x.saleValue ? stNumber(x.saleValue) : ""}</td></tr>`,
            )
            .join("") || '<tr><td colspan="9" class="empty">No items match these filters.</td></tr>'
        }</tbody>
      </table>
    </div>
    <p class="${Math.abs(r.difference) < 0.005 ? "muted" : "neg"}" style="font-size:11px">${
      Math.abs(r.difference) < 0.005
        ? `${icon("check-lg")} All items together: ${stMoney(r.value)} = stock in the books (balance sheet) on ${escapeHtml(formatDate(r.to))}.`
        : `All items ${stMoney(r.value)} vs stock in the books ${stMoney(r.books)}: difference ${stMoney(r.difference)} — see Reports → Exceptions.`
    } "At sale price" uses today's selling prices. Negative quantities (red) mean more was sold than was entered as received.</p>`;
};

/* ---- 4. Expenses month by month ---- */
let exmMonths = 12;
reportPages.expmonth = (box) => {
  box.innerHTML = `<div class="card">
      <div class="row">
        <div class="fld sm"><label>Up to</label><input id="ext" type="date" value="${stDay || today()}" max="${today()}"></div>
        <div class="fld xs"><label>Months</label><input id="exn" type="number" value="${exmMonths}" onkeydown="if(event.key==='Enter')exmRun()" min="1" max="36"></div>
        <div class="fld sm" hidden><label>Branch</label><select id="exb" onchange="exmRun()"><option value="">All</option></select></div>
        <div class="fld xs u-self-end">${searchBtn("exmRun()")}</div>
      </div>
      <div id="exo"></div></div>`;
  exmRun();
};
window.exmRun = async () => {
  const sel = document.getElementById("exb");
  const to = document.getElementById("ext").value;
  const months = +document.getElementById("exn").value;
  const branch = sel.value;
  const got = await stRead(
    "exo",
    "expensesByMonth",
    { to, months, branch_id: branch || null },
    async (o) => {
      const parts = await Promise.all(
        (bizF ? [bizF] : [...BOTH, undefined]).map((business) =>
          call("expensesByMonth", { ...o, business }),
        ),
      );
      return parts.every((p) => p && p !== true) && parts;
    },
  );
  if (!got) return;
  const r = got.at(-1); // the chosen business, or both together
  const both = !bizF;
  // both: each business's heads under its own name, with its own total
  const groups = both
    ? BOTH.map((b, i) => ({ b, ...got[i] })).filter((g) => g.heads.length)
    : [{ b: bizF, ...r }];
  const each = (total) => Math.round((100 * total) / r.months.length) / 100;
  stDay = to;
  exmMonths = months;
  const exmBranch = branch;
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
  stReport(
    "Expenses by month",
    [...(both ? ["Business"] : []), "Head", ...r.months.map(mLabel), "Total", "Average"],
    [
      ...groups.flatMap((g) => [
        ...g.heads.map((h) => [
          ...(both ? [bizName(g.b)] : []),
          h.head,
          ...h.byMonth,
          h.total,
          h.average,
        ]),
        ...(both ? [[bizName(g.b), "Total", ...g.monthTotals, g.total, each(g.total)]] : []),
      ]),
      [...(both ? ["Together"] : []), "Total", ...r.monthTotals, r.total, each(r.total)],
    ],
    `${mLabel(r.months[0])} to ${formatDate(to)} · ${stSub()}${branch ? " · " + sel.selectedOptions[0].textContent : ""}`,
  );
  // a month well above the head's average is marked
  const hot = (h, v) => h.used >= 3 && v > h.average * 1.5 && v - h.average >= 1000;
  const headRow = (h, biz) =>
    `<tr><td>${stTrace(h.head, ["expense:" + h.head], to, r.months[0] + "-01", "dr", exmBranch, biz)}</td>${h.byMonth.map((v) => `<td class="n${hot(h, v) ? " neg b" : ""}"${hot(h, v) ? ' title="Well above this head\'s monthly average"' : ""}>${v ? stNumber(v) : '<span class="muted">–</span>'}</td>`).join("")}<td class="n b">${stNumber(h.total)}</td><td class="n muted">${stNumber(h.average)}</td></tr>`;
  // all businesses: each one's heads under its name and own total
  const groupRow = (g) =>
    `<tr class="b"><td>${escapeHtml(bizName(g.b))}</td>${[...g.monthTotals, g.total, each(g.total)].map((v) => `<td class="n">${stNumber(v)}</td>`).join("")}</tr>`;
  document.getElementById("exo").innerHTML =
    expBar("Expenses by month") +
    (r.heads.length
      ? `<div class="tablewrap" style="max-height:60vh">
      <table>
        <thead><tr><th>Head</th>${r.months.map((m) => `<th class="n">${mLabel(m)}</th>`).join("")}<th class="n">Total</th><th class="n">Average</th></tr></thead>
        <tbody>${groups.flatMap((g) => [...(both ? [groupRow(g)] : []), ...g.heads.map((h) => headRow(h, g.b))]).join("")}</tbody>
        <tfoot><tr class="b"><td>Total</td>${r.monthTotals.map((v) => `<td class="n">${stNumber(v)}</td>`).join("")}<td class="n">${stNumber(r.total)}</td><td class="n">${stNumber(Math.round((100 * r.total) / r.months.length) / 100)}</td></tr></tfoot>
      </table>
    </div>
    <p class="muted u-fs11 help">From the books, so reversals are already taken off and the totals match Profit & loss. <span class="neg b">Red</span> = a month well above that head's average.</p>`
      : '<div class="empty">No expenses in these months.</div>');
};
