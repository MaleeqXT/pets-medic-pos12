"use strict";
/* Counter period report (owner's request 2026-12-06): the counter's own figures for any period
   (from – to), for the cashier to send to the Admin. Saved as a PDF on the business letterhead,
   as Excel, or printed. Built from the counter snapshot S, which has no cost fields: selling
   figures only, never cost, markup or profit. Same figures as the Today screen, added up. */

let crFrom = null,
  crTo = null;

// Quick picks: label → [from, to]
function crPresets() {
  const t = today(),
    m0 = t.slice(0, 8) + "01",
    lastEnd = addDays(m0, -1),
    lastStart = lastEnd.slice(0, 8) + "01";
  return [
    ["Today", t, t],
    ["Yesterday", addDays(t, -1), addDays(t, -1)],
    ["Last 7 days", addDays(t, -6), t],
    ["This month", m0, t],
    ["Last month", lastStart, lastEnd],
  ];
}

/** Every figure of the report for shownBusiness() between from and to (dates as yyyy-mm-dd, inclusive). */
function counterPeriod(from, to, books) {
  // the dashboard: the entries of every branch stand in for this PC's while the report is added up
  if (books) {
    const mine = appData;
    appData = { ...mine, ...books };
    try {
      return { ...counterPeriod(from, to), branch: books.branch };
    } finally {
      appData = mine;
    }
  }
  const inP = (x) => x.date >= from && x.date <= to && x.business === shownBusiness();
  const sales = appData.sales.filter(inP),
    opd = appData.opd.filter(inP),
    exp = appData.expenses.filter(inP),
    rec = appData.payments.filter((p) => p.direction === "in" && inP(p)),
    sup = appData.payments.filter((p) => p.direction === "out" && inP(p)),
    vou = appData.vouchers.filter(inP),
    adv = (appData.advances || []).filter(inP);
  const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
  const bills = (s, o) =>
    s.filter((x) => !x.isReversal && !x.isReturn).length + o.filter((x) => !x.isReversal).length;
  const figures = (s, o, e, r, p, a) => {
    const split = moneySplit(s, o, r);
    return {
      bills: bills(s, o),
      sales: sum(s, saleRev),
      opd: sum(o, opdTotal),
      expenses: sum(e, (x) => x.amount),
      recoveries: sum(r, (x) => x.amount),
      supplier: sum(p, (x) => x.amount),
      advances: sum(a, (x) => x.amount),
      credit: split.credit,
      collected: split.total,
      split,
    };
  };
  const days = [];
  for (let d = from; d <= to && days.length < 400; d = addDays(d, 1)) {
    const on = (x) => x.date === d;
    days.push({
      date: d,
      ...figures(
        sales.filter(on),
        opd.filter(on),
        exp.filter(on),
        rec.filter(on),
        sup.filter(on),
        adv.filter(on),
      ),
    });
  }
  const heads = {};
  for (const e of exp) {
    const h = (heads[e.cat || "Other"] ||= { head: e.cat || "Other", count: 0, amount: 0 });
    if (!e.isReversal) h.count++;
    h.amount += e.amount;
  }
  const who = (id, fallback = "-") => party(id)?.name || fallback;
  const entries = [
    ...sales.map((s) => ({
      x: s,
      type: s.isReturn ? "Return" : "Sale",
      detail: who(s.customerId, "Walk-in"),
      pay: payText(s.mop, s.total - s.paid),
      amount: saleRev(s),
    })),
    ...opd.map((o) => ({
      x: o,
      type: "OPD",
      detail: o.patientName || "walk-in",
      pay: payText(o.mop, o.total - o.paid),
      amount: opdTotal(o),
    })),
    ...exp.map((e) => ({
      x: e,
      type: "Expense",
      detail: [e.cat, e.note].filter(Boolean).join(" · "),
      pay: e.mop,
      amount: -e.amount,
    })),
    ...adv.map((a) => ({
      x: a,
      type: "Staff advance",
      detail: [a.name, a.isReversal ? "" : a.note].filter(Boolean).join(" · "),
      pay: a.mop,
      amount: -a.amount,
    })),
    ...rec.map((p) => ({
      x: p,
      type: "Recovery",
      detail: who(p.partyId),
      pay: p.mop,
      amount: p.amount,
    })),
    ...sup.map((p) => ({
      x: p,
      type: "Supplier pay",
      detail: who(p.partyId),
      pay: p.mop,
      amount: -p.amount,
    })),
    ...vou.map((x) => ({
      x,
      type: VOUCHER_LABEL[x.kind],
      detail: voucherText(x),
      pay: x.from || x.to || "",
      amount: x.kind === "income" ? x.amount : x.kind === "cashout" ? -x.amount : 0,
    })),
  ]
    .map((e) => ({
      ...e,
      date: e.x.date,
      time: e.x.time || "",
      no: (e.x.isReversal ? e.x.refNo : e.x.no) || "",
      reversal: !!e.x.isReversal,
      note: e.x.isReversal ? e.x.note || "" : "",
    }))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  return {
    from,
    to,
    business: shownBusiness(),
    branch: placeName(),
    total: figures(sales, opd, exp, rec, sup, adv),
    advances: entries.filter((e) => e.type === "Staff advance"),
    days,
    sold: soldFrom(sales, opd),
    heads: Object.values(heads).sort((a, b) => b.amount - a.amount),
    recoveries: entries.filter((e) => e.type === "Recovery"),
    supplier: entries.filter((e) => e.type === "Supplier pay"),
    corrections: entries.filter((e) => e.reversal),
    entries,
  };
}
// "Credit" / "Cash + Rs 500 on account" in plain text (payLabel makes HTML for the screen).
function payText(method, unpaid) {
  if (method === "Credit") return "Credit";
  return unpaid > 0 ? `${method} + ${formatNumber(unpaid)} on account` : method || "";
}

/** The report as a document (same CSS as the other counter documents). */
function counterReportDoc(r, opts = { entries: true }) {
  const kt = r.business === "khosa_traders";
  const t = r.total;
  const period =
    r.from === r.to ? formatDate(r.from) : `${formatDate(r.from)} to ${formatDate(r.to)}`;
  const now = new Date();
  const tile = (label, value, cls = "") =>
    `<div class="cr-k ${cls}"><span>${label}</span><b>${money(value)}</b></div>`;
  const cols = [
    ["Bills", (d) => d.bills, true],
    ["Sales", (d) => d.sales],
    ...(kt ? [] : [["OPD", (d) => d.opd]]),
    ["Expenses", (d) => d.expenses],
    ...(t.advances ? [["Staff advances", (d) => d.advances]] : []),
    ["Recoveries", (d) => d.recoveries],
    ["Supplier paid", (d) => d.supplier],
    ["Credit given", (d) => d.credit],
    ["Collected", (d) => d.collected],
  ];
  const cell = (v, count) => (v ? (count ? String(v) : formatNumber(v)) : "–");
  const dayRows = r.days
    .map((d) => {
      const quiet = cols.every(([, f]) => !f(d));
      return `<tr${quiet ? ' class="muted"' : ""}><td>${escapeHtml(formatDate(d.date))}</td>${cols.map(([, f, c]) => `<td class="n">${cell(f(d), c)}</td>`).join("")}</tr>`;
    })
    .join("");
  const methods = t.split.methods.filter((m) => t.split.byMethod[m]);
  const share = (v) => (t.collected ? Math.round((v / t.collected) * 100) + "%" : "");
  const list = (rows, empty) =>
    rows.length
      ? `<table class="cr-t"><thead><tr><th>Date</th><th>Number</th><th>Name</th><th>Paid by</th><th class="n">Amount</th></tr></thead><tbody>${rows
          .map(
            (e) =>
              `<tr${e.reversal ? ' class="rev"' : ""}><td>${escapeHtml(formatDate(e.date))} <span class="tm">${escapeHtml(e.time)}</span></td><td class="tm">${escapeHtml(e.no)}</td><td>${escapeHtml(e.detail)}${e.reversal ? " — reversed: " + escapeHtml(e.note) : ""}</td><td>${escapeHtml(e.pay)}</td><td class="n">${formatNumber(Math.abs(e.amount) * (e.reversal ? -1 : 1))}</td></tr>`,
          )
          .join(
            "",
          )}<tr class="tot"><td colspan="4">Total</td><td class="n">${formatNumber(rows.reduce((a, e) => a + Math.abs(e.amount) * (e.reversal ? -1 : 1), 0))}</td></tr></tbody></table>`
      : `<div class="cr-none">${empty}</div>`;
  return `<style>
    .cr-k-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 10px 0 4px; }
    .cr-k { border: 1px solid #e3e6e4; border-left: 3px solid var(--acc, ${docAccent()}); border-radius: 6px; padding: 6px 9px; background: #fafbfa; }
    .cr-k span { display: block; color: #6b6f76; font-size: 10px; text-transform: uppercase; letter-spacing: .06em; }
    .cr-k b { font-size: 14.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .cr-k.neg b { color: #b42318; } .cr-k.main { background: #f2f5f3; }
    table.cr-t { font-size: 11px; } table.cr-t th { font-size: 9.5px; padding: 5px 6px; } table.cr-t td { padding: 4px 6px; }
    table.cr-t th.n { text-align: right; }
    .cr-none { color: #6b6f76; font-size: 12px; padding: 4px 0 2px; }
    .cr-two { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .cr-two h4 { margin-top: 10px; }
  </style>
  ${docHeader(r.from === r.to ? "Day report" : "Counter report", period)}
  <div class="doc-meta">
    <div><span>Period</span><b>${escapeHtml(period)}</b></div>
    <div><span>Branch</span><b>${escapeHtml(r.branch)}</b></div>
    <div><span>Entries</span><b>${r.entries.length}</b></div>
    <div><span>Made</span><b>${escapeHtml(formatDate(today()))} ${escapeHtml(now.toTimeString().slice(0, 5))}</b></div>
  </div>
  <div class="cr-k-row">
    ${tile("Sales", t.sales, "main")}${kt ? "" : tile("OPD", t.opd, "main")}${tile("Money collected", t.collected, "main")}${tile("Expenses", t.expenses)}
    ${t.advances ? tile("Staff advances", t.advances) : ""}${tile("Recoveries", t.recoveries)}${tile("Supplier paid", t.supplier)}${tile("Credit given", t.credit, "neg")}
    <div class="cr-k"><span>Bills</span><b>${t.bills}</b></div>
  </div>
  ${soldHtml(r.sold)}
  ${stockHtml(r.stock)}
  <div class="cr-two">
    <div>
      <h4>Money collected by method</h4>
      <table class="cr-t"><thead><tr><th>Method</th><th class="n">Amount</th><th class="n">Share</th></tr></thead><tbody>
        ${methods.map((m) => `<tr><td>${escapeHtml(m)}</td><td class="n">${formatNumber(t.split.byMethod[m])}</td><td class="n">${share(t.split.byMethod[m])}</td></tr>`).join("") || '<tr class="muted"><td colspan="3">Nothing collected</td></tr>'}
        <tr class="tot"><td>Total collected</td><td class="n">${formatNumber(t.collected)}</td><td class="n"></td></tr>
        <tr><td class="neg">Credit (left on account)</td><td class="n neg">${formatNumber(t.credit)}</td><td></td></tr>
      </tbody></table>
    </div>
    <div>
      <h4>Expenses by head</h4>
      ${
        r.heads.length
          ? `<table class="cr-t"><thead><tr><th>Head</th><th class="n">Entries</th><th class="n">Amount</th></tr></thead><tbody>
        ${r.heads.map((h) => `<tr><td>${escapeHtml(h.head)}</td><td class="n">${h.count}</td><td class="n">${formatNumber(h.amount)}</td></tr>`).join("")}
        <tr class="tot"><td>Total</td><td class="n">${r.heads.reduce((a, h) => a + h.count, 0)}</td><td class="n">${formatNumber(t.expenses)}</td></tr></tbody></table>`
          : '<div class="cr-none">No expenses in this period.</div>'
      }
    </div>
  </div>
  ${
    r.days.length > 1
      ? `<h4>Day by day</h4>
  <table class="cr-t"><thead><tr><th>Date</th>${cols.map(([h]) => `<th class="n">${h}</th>`).join("")}</tr></thead>
    <tbody>${dayRows}<tr class="tot"><td>Total</td>${cols.map(([, f, c]) => `<td class="n">${cell(f(t), c)}</td>`).join("")}</tr></tbody></table>`
      : ""
  }
  <h4>Recoveries from customers</h4>
  ${list(r.recoveries, "No recoveries in this period.")}
  <h4>Payments to suppliers</h4>
  ${list(r.supplier, "No supplier payments in this period.")}
  ${r.advances.length ? `<h4>Staff advances (owed by the worker, cut from salary)</h4>${list(r.advances, "")}` : ""}
  ${
    r.corrections.length
      ? `<h4>Corrections (reversed entries)</h4>
  <table class="cr-t"><thead><tr><th>Date</th><th>Type</th><th>Detail</th><th>Reason</th><th class="n">Amount</th></tr></thead><tbody>
    ${r.corrections.map((e) => `<tr class="rev"><td>${escapeHtml(formatDate(e.date))} <span class="tm">${escapeHtml(e.time)}</span></td><td>${escapeHtml(e.type)}</td><td>${escapeHtml(e.no)} ${escapeHtml(e.detail)}</td><td>${escapeHtml(e.note)}</td><td class="n">${formatNumber(e.amount)}</td></tr>`).join("")}
  </tbody></table>`
      : ""
  }
  ${
    !opts.entries
      ? `<div class="cr-none u-mt12">Every entry (${r.entries.length}) is listed in the Excel file of this report.</div>`
      : ""
  }
  ${opts.entries ? "<h4>All entries</h4>" : ""}
  ${
    !opts.entries
      ? ""
      : r.entries.length
        ? `<table class="cr-t"><thead><tr><th>Date</th><th>Time</th><th>Type</th><th>Number</th><th>Detail</th><th>Pay</th><th class="n">Amount</th></tr></thead><tbody>
    ${r.entries.map((e) => `<tr${e.reversal ? ' class="rev"' : ""}><td>${escapeHtml(formatDate(e.date))}</td><td>${escapeHtml(e.time)}</td><td>${escapeHtml(e.type)}</td><td class="tm">${escapeHtml(e.no)}</td><td>${escapeHtml(e.detail)}${e.reversal ? " — " + escapeHtml(e.note) : ""}</td><td>${escapeHtml(e.pay)}</td><td class="n">${formatNumber(e.amount)}</td></tr>`).join("")}
  </tbody></table>`
        : '<div class="cr-none">No entries in this period.</div>'
  }
  ${r.credit ? creditTopHtml(r.credit) : ""}
  <div class="doc-sign"><div>Prepared by (counter)</div><div>Checked by (Admin)</div></div>
  ${docFooter()}`;
}

/** The same report as a formatted Excel workbook (src/xlsxstyled.js): a sheet per section,
 *  letterhead colour headers, banded rows, totals, figures as numbers (whole-rupee display). */
function counterReportXlsx(r) {
  const kt = r.business === "khosa_traders";
  const t = r.total;
  const period =
    r.from === r.to ? formatDate(r.from) : `${formatDate(r.from)} to ${formatDate(r.to)}`;
  const title = `${bizName(r.business)} — Counter report`;
  const subtitle = `${r.branch} · ${period} · ${r.days.length} day(s) · made ${formatDate(today())} ${new Date().toTimeString().slice(0, 5)}`;
  const footer = `${bizName(r.business)} · ${r.branch} · ${period}`;
  const sheet = (name, blocks, landscape = false) => ({
    name,
    title,
    subtitle: name === "Money summary" ? subtitle : `${name} · ${r.branch} · ${period}`,
    blocks,
    landscape,
    footer,
  });
  const methods = t.split.methods.filter((m) => t.split.byMethod[m]);
  const cols = [
    ["Bills", "bills", "int"],
    ["Sales", "sales", "money"],
    ...(kt ? [] : [["OPD", "opd", "money"]]),
    ["Expenses", "expenses", "money"],
    ...(t.advances ? [["Staff advances", "advances", "money"]] : []),
    ["Recoveries", "recoveries", "money"],
    ["Supplier paid", "supplier", "money"],
    ["Credit given", "credit", "money"],
    ["Collected", "collected", "money"],
  ];
  const entryCols = [
    { h: "Date", w: 12, t: "date" },
    { h: "Time", w: 7 },
    { h: "Type", w: 13 },
    { h: "Number", w: 17 },
    { h: "Detail", w: 42 },
    { h: "Pay", w: 22 },
    { h: "Amount", w: 14, t: "money" },
    { h: "Correction", w: 30 },
  ];
  const entryRows = (list) =>
    list.map((e) => ({
      v: [
        e.date,
        e.time,
        e.type,
        e.no,
        e.detail,
        e.pay,
        e.amount,
        e.reversal ? "Reversed: " + e.note : "",
      ],
      red: e.reversal,
    }));
  const entryTotal = (list) => [
    "Total",
    "",
    "",
    "",
    `${list.length} entr${list.length === 1 ? "y" : "ies"}`,
    "",
    list.reduce((a, e) => a + e.amount, 0),
    "",
  ];
  const sheets = [
    sheet("Money summary", [
      {
        heading: "Report",
        cols: [
          { h: "Item", w: 30 },
          { h: "Value", w: 26 },
        ],
        rows: [
          ["Business", bizName(r.business)],
          ["Branch", r.branch],
          ["Period", period],
          ["Days", `${r.days.length} day${r.days.length === 1 ? "" : "s"}`],
          ["Entries", `${r.entries.length.toLocaleString("en-US")} entries`],
        ],
      },
      {
        heading: "Key figures",
        cols: [
          { h: "Measure", w: 30 },
          { h: "Amount (Rs)", w: 26, t: "money" },
        ],
        rows: [
          ["Sales", t.sales],
          ...(kt ? [] : [["OPD", t.opd]]),
          ["Money collected", t.collected],
          ["Expenses", t.expenses],
          ...(t.advances ? [["Staff advances", t.advances]] : []),
          ["Recoveries", t.recoveries],
          ["Supplier paid", t.supplier],
          ["Credit given", t.credit],
        ],
        total: ["Bills", t.bills],
      },
      {
        heading: "Money collected by method",
        cols: [
          { h: "Method", w: 30 },
          { h: "Amount (Rs)", w: 26, t: "money" },
          { h: "Share", w: 10, t: "pct" },
        ],
        rows: [
          ...methods.map((m) => [
            m,
            t.split.byMethod[m],
            t.collected ? t.split.byMethod[m] / t.collected : 0,
          ]),
          { v: ["Credit (left on account)", t.credit, ""], red: t.credit > 0 },
        ],
        total: ["Total collected", t.collected, t.collected ? 1 : ""],
      },
    ]),
    sheet(
      "Day by day",
      [
        {
          cols: [
            { h: "Date", w: 12, t: "date" },
            ...cols.map(([h, , ty]) => ({ h, w: ty === "int" ? 8 : 14, t: ty })),
            ...methods.map((m) => ({ h: m, w: 13, t: "money" })),
          ],
          rows: r.days.map((d) => [
            d.date,
            ...cols.map(([, k]) => d[k]),
            ...methods.map((m) => d.split.byMethod[m] || 0),
          ]),
          total: [
            "Total",
            ...cols.map(([, k]) => t[k]),
            ...methods.map((m) => t.split.byMethod[m] || 0),
          ],
        },
      ],
      true,
    ),
    sheet("Expenses by head", [
      {
        cols: [
          { h: "Head", w: 32 },
          { h: "Entries", w: 10, t: "int" },
          { h: "Amount (Rs)", w: 16, t: "money" },
        ],
        rows: r.heads.map((h) => [h.head, h.count, h.amount]),
        total: ["Total", r.heads.reduce((a, h) => a + h.count, 0), t.expenses],
        note: r.heads.length ? "" : "No expenses in this period.",
      },
    ]),
    sheet(
      "Recoveries",
      [{ cols: entryCols, rows: entryRows(r.recoveries), total: entryTotal(r.recoveries) }],
      true,
    ),
    sheet(
      "Supplier payments",
      [{ cols: entryCols, rows: entryRows(r.supplier), total: entryTotal(r.supplier) }],
      true,
    ),
    sheet(
      "All entries",
      [{ cols: entryCols, rows: entryRows(r.entries), total: entryTotal(r.entries) }],
      true,
    ),
  ];
  sheets.unshift({ ...soldSheet(r.sold, `${r.branch} · ${period}`), footer });
  if (r.stock) sheets.splice(1, 0, stockSheet(r.stock, `${r.branch} · ${period}`));
  if (r.credit) sheets.push(creditSheet(r.credit));
  return reportExcel({ sheets });
}

function crName(r) {
  // this PC's branch can be the other business's shop, so the business is named too
  const where = [...new Set([bizName(r.business), r.branch])].join(" ");
  if (r.from === r.to) return `Day report ${where} ${formatDate(r.from).replace(/\//g, "-")}`;
  return `Counter report ${where} ${formatDate(r.from).replace(/\//g, "-")} to ${formatDate(r.to).replace(/\//g, "-")}`;
}

/** Today screen: today saved as a PDF in one click. */
async function dayReportPdf(button) {
  const day = today();
  button.disabled = true;
  toast("Making the PDF…", 6000);
  try {
    const r = counterPeriod(day, day);
    [r.credit, r.stock] = await Promise.all([loadCredit(day), loadStock(day, day)]);
    await saveDocPdf(counterReportDoc(r), crName(r), r.business);
  } finally {
    button.disabled = false;
  }
}

/** The Period report window (dashboard, Day-end; every branch or one): pick the dates, see the report, save it as PDF / Excel or print. */
function counterReportModal() {
  const t = today();
  const office = mode === "office";
  // the dashboard: one business at a time, opening on the choice at the top of the page
  let biz = office ? bizF || viewBiz : shownBusiness();
  let branch = office ? scopeCode() : "";
  const inBiz1 = (make) => (office ? withBusiness(biz, make) : make());
  if (!crFrom || !crTo) [crFrom, crTo] = [t.slice(0, 8) + "01", t];
  openModal(`<div class="sb" style="margin-bottom:8px;flex-wrap:wrap;gap:8px">
      <h3 class="u-m0">${icon("file-earmark-bar-graph")} Period report</h3>
      <div class="flex">
        <button class="btn" id="crPdf">${icon("file-earmark-pdf")} PDF</button>
        <button class="btn sec" id="crXls">${icon("file-earmark-spreadsheet")} Excel</button>
        <button class="btn sec" id="crPrint">${icon("printer")} Print</button>
        <button class="btn sec" onclick="closeModal()">Close</button>
      </div>
    </div>
    <div class="flex" style="flex-wrap:wrap;gap:6px;margin-bottom:8px">
      <label class="flex" style="gap:4px">From <input type="date" id="crF" value="${crFrom}" max="${t}" class="u-w-auto"></label>
      <label class="flex" style="gap:4px">To <input type="date" id="crT" value="${crTo}" max="${t}" class="u-w-auto"></label>
      ${office && !bizF ? `<label class="flex" style="gap:4px">Business <select id="crBiz" class="u-w-auto">${BOTH.map((b) => `<option value="${b}"${b === biz ? " selected" : ""}>${escapeHtml(bizName(b))}</option>`).join("")}</select></label>` : ""}
      ${office && hasBranches() ? '<label class="flex" style="gap:4px" id="crBrBox">Branch <select id="crBr" class="u-w-auto"><option value="">All branches</option></select></label>' : ""}
      ${searchBtn("", "crGo")}
      ${crPresets()
        .map(([l, f, to], i) => `<button class="btn sm sec" data-cr="${i}">${l}</button>`)
        .join("")}
      <label class="flex u-nowrap" style="gap:4px;margin-left:6px" title="A month can have a thousand entries: the PDF then runs to many pages. Excel always has every entry.">
        <input type="checkbox" id="crAll" class="u-w-auto"> List every entry</label>
    </div>
    <div class="stmtdoc" id="crDoc"></div>`);
  document.getElementById("modal").classList.add("wide");
  let r = null,
    picked = false; // once the cashier ticks/unticks the box, the period no longer decides it
  const all = document.getElementById("crAll");
  const opts = () => ({ entries: all.checked });
  const doc = () => inBiz1(() => counterReportDoc(r, opts()));
  let loading = null; // the credit customers come from the books, a moment after the rest
  const draw = () => (loading = load());
  let asked = 0; // only the newest question is drawn
  const load = async () => {
    const question = ++asked;
    let f = document.getElementById("crF").value || t,
      to = document.getElementById("crT").value || t;
    if (to > t) to = t;
    if (f > to) [f, to] = [to, f];
    [crFrom, crTo] = [f, to];
    const books = office && (await call("periodBooks", { business: biz, from: f, to, branch }));
    const box = document.getElementById("crBr");
    if (question !== asked || !document.getElementById("crDoc") || (office && !books)) return;
    if (box)
      box.replaceChildren(
        new Option("All branches", ""),
        ...books.places.map((b) => new Option(b.name, b.code, false, b.code === branch)),
      );
    const report = inBiz1(() => counterPeriod(f, to, books));
    r = report;
    if (!picked) all.checked = r.days.length <= 7; // short periods list every entry
    showDoc(document.getElementById("crDoc"), doc());
    const [credit, stock] = await Promise.all([
      loadCredit(to, office, office ? biz : null),
      loadStock(f, to, office, office ? biz : null),
    ]);
    report.stock = stockOf(stock, branch);
    if (credit && branch) credit.rows = credit.rows.filter((x) => x.src === branch);
    report.credit = credit;
    const host = document.getElementById("crDoc");
    if (r === report && host) showDoc(host, doc());
  };
  const go = document.getElementById("crGo");
  go.onclick = draw;
  const box = document.getElementById("crBr");
  if (box)
    box.onchange = () => {
      branch = box.value;
      draw();
    };
  const bizBox = document.getElementById("crBiz");
  if (bizBox)
    bizBox.onchange = () => {
      biz = bizBox.value;
      branch = "";
      document.getElementById("crBrBox").hidden = biz === "khosa_traders";
      draw();
    };
  if (box) document.getElementById("crBrBox").hidden = biz === "khosa_traders";
  // dates typed but not searched yet: the file must hold the dates in the boxes
  const ready = () => {
    if (go.classList.contains("due")) {
      go.classList.remove("due");
      draw();
    }
    return loading;
  };
  all.onchange = () => {
    picked = true;
    draw();
  };
  document.querySelectorAll("[data-cr]").forEach((b) => {
    b.onclick = () => {
      const [, f, to] = crPresets()[+b.dataset.cr];
      document.getElementById("crF").value = f;
      document.getElementById("crT").value = to;
      draw();
    };
  });
  document.getElementById("crPdf").onclick = async () => {
    await ready();
    if (r) saveDocPdf(doc(), crName(r), r.business);
  };
  document.getElementById("crXls").onclick = async () => {
    await ready();
    if (r)
      saveFile(
        crName(r).replace(/\s+/g, "_") + ".xlsx",
        inBiz1(() => counterReportXlsx(r)),
      );
  };
  document.getElementById("crPrint").onclick = async () => {
    await ready();
    if (r) call("printDoc", docPrintPage(doc(), crName(r), r.business));
  };
  draw();
}
