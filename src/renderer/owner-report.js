"use strict";
/* Owner side: the owner report, for any period compared with any other. The same picture as the auditor's October–November
   dashboard, built from the books every month: headline figures, a verdict, Khosa Traders
   (sales by supplier range, money in vs out, products, payments), the clinics branch by branch
   (P&L, daily sales, items), who owes and how they behave, margins and prices, and red flags.

   It covers both businesses and every branch whose file is in (main: src/db/ownerreport.js).
   The page carries its own styles (OR_CSS). Downloads: PDF and Excel ("Save as web page" removed 2026-12-06, the owner's tidy-up). */

const OR_C = {
  // Khosa Traders draws in its own navy
  get blue() {
    return shownBusiness() === "khosa_traders" ? "#0f2557" : "#257de0";
  },
  get blueLight() {
    return shownBusiness() === "khosa_traders" ? "#9aa8c7" : "#9bbfe9";
  },
  orange: "#f47230",
  aqua: "#00b894",
  good: "#0aac23",
  warn: "#fbb315",
  serious: "#f18a59",
  crit: "#dc3c3d",
};
const SEG_COLORS = {
  "Paid in period": OR_C.good,
  "Bought, unpaid": OR_C.serious,
  "Reduced, no receipt": OR_C.crit,
  "No activity": OR_C.warn,
  Settled: "#7fb7a3",
  "Paid in advance": "#8a8f98",
};
let orCur = null; // { from, to } the period being looked at (null = the latest month with entries)
let orCmp = "before"; // compare with: before (same length just before) | year (a year earlier) | custom
let orPrevR = null; // { from, to } when orCmp is custom
let orView = "cur"; // cur | prev | cmp
let orData = null;
let orRange = null; // Khosa Traders supplier range picked in the chart
let orBranch = null; // clinic shown in the daily chart and item list
let orCustBiz = "khosa_traders";
let orBiz = "both";
let orBr = null; // one branch code, or null = every branch whose books are in
let orSeg = null;
let orSev = null;

const orMonthName = (ym) =>
  new Date(ym + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" });
// Names of the two periods: long ("November 2026", "15 Oct – 20 Nov 2026") and short ("Nov").
const periodLabel = (s) => orData[s].label;
const periodShortLabel = (s) =>
  orData.cur.short === orData.prev.short ? orData[s].label : orData[s].short;
const orSide = () => (orView === "prev" ? "prev" : "cur");
const periodRange = (s = orSide()) => ({ from: orData[s].from, to: orData[s].to });
// Whole rupees, always in full: 2,000, never "2k" (owner, 2026-12-19).
const orShort = (n) => (n == null ? "–" : formatNumber(n));
// Room on the left of a chart for its largest amount.
const orAxisWidth = (max) => Math.max(44, orShort(max).length * 7 + 12);
const reportNumber = (n) => (n == null ? "–" : stNumber(n));
const orPct = (a, b) => (b ? ((a - b) / Math.abs(b)) * 100 : 0);
function orDelta(a, b, goodUp = true) {
  if (a == null || b == null || (!a && !b)) return "";
  if (!b) return '<span class="or-up">new</span>';
  const p = orPct(a, b),
    up = p >= 0;
  return `<span class="${up === goodUp ? "or-up" : "or-down"}">${up ? "▲" : "▼"} ${Math.abs(p).toFixed(1)}%</span>`;
}
const orSum = (a, f = (x) => x) => a.reduce((t, x) => t + (Number(f(x)) || 0), 0);

// Owner report (the menu line; "Reports" until the owner's change of 2026-12-23): the business report for any period, and its other views.
let orPage = "period";
// The day-end report is only in the Day book (owner, 2026-12-24).
const orPageTabs = () =>
  `<div class="seg groups u-mb10" id="orpg">${[
    ["period", `${icon("graph-up")} Business report`],
    ["returns", `${icon("arrow-return-left")} Returns`],
    ...(deliveriesOn() ? [["deliveries", `${icon("truck")} Deliveries`]] : []),
  ]
    .map(
      ([k, l]) =>
        `<button class="${orPage === k ? "on" : ""}" data-p="${k}" onclick="orPage='${k}';render()">${l}</button>`,
    )
    .join("")}</div>`;
ownerPages.OwnerReport = async (v) => {
  const seq = renderSeq;
  if (orPage === "deliveries" && !deliveriesOn()) orPage = "period";
  if (orPage === "deliveries") {
    v.innerHTML = orPageTabs();
    v.appendChild(deliveryCard());
    return;
  }
  if (orPage === "returns") {
    v.innerHTML = orPageTabs() + '<div id="orde"></div>';
    reportPages.returns(document.getElementById("orde"));
    return;
  }
  // the report is about the business the admin menu shows; both together is on the group page
  orBiz = bizF || "both";
  v.appendChild(makeElement(orPageTabs()));
  v.appendChild(
    makeElement(
      `<div class="or-wait waiting">${icon("hourglass-split")} Reading every branch's books…</div>`,
    ),
  );
  const r = await orLoad();
  if (seq !== renderSeq) return;
  if (!r) {
    v.innerHTML =
      orPageTabs() +
      '<div class="card">Could not load the business report. <button class="btn sec sm" onclick="render()">Retry</button></div>';
    return;
  }
  orUse(r);
  v.innerHTML = orPageTabs();
  xpStyle();
  if (!document.getElementById("orcss"))
    document.head.appendChild(makeElement(`<style id="orcss">${OR_CSS}</style>`));
  const page = makeElement('<div class="or" id="orPage"></div>');
  v.appendChild(page);
  orRender();
};

/** Reads the report for the period, branch and comparison now chosen. */
function orOpts(cur = orCur, prevRange = orPrevR) {
  const opts = { today: today(), branch: orBr || undefined, business: bizF || undefined };
  if (cur) {
    opts.cur = cur;
    opts.prev = orCmp === "custom" && prevRange ? prevRange : orCmp === "year" ? "year" : "before";
  }
  return opts;
}
/* While the dates are being typed the report for them is already worked out, so Search shows it
   at once. Only the newest dates are kept, and only for half a minute. */
let orAhead = null; // { key, at, report }
let orAheadTimer;
document.addEventListener("input", (e) => {
  if (/^orP?(From|To)$/.test(e.target.id)) orWarm();
});
function orWarm() {
  clearTimeout(orAheadTimer);
  orAheadTimer = setTimeout(() => {
    const t = orTyped();
    if (!t || !t.cur.from || !t.cur.to || t.cur.from < "2000") return;
    const opts = orOpts(t.cur, t.prev || orPrevR),
      key = JSON.stringify(opts);
    if (orAhead?.key !== key || Date.now() - orAhead.at > 30000)
      orAhead = { key, at: Date.now(), report: window.db.ownerReport(opts) };
  }, 250);
}
async function orRead(opts) {
  const ahead = orAhead;
  orAhead = null;
  if (ahead?.key === JSON.stringify(opts) && Date.now() - ahead.at < 30000) {
    const r = await ahead.report;
    if (r.ok) return r.data;
  }
  return call("ownerReport", opts);
}
async function orLoad() {
  orBr = scopeCode() || null; // the drop-down at the top of the page
  clearTimeout(orAheadTimer);
  const r = await orRead(orOpts());
  if (r) {
    [r.credit, r.stock] = await Promise.all([
      loadCredit(r.cur.to, true),
      loadStock(r.cur.from, r.cur.to, true),
    ]);
  }
  return r;
}
function orUse(r) {
  orData = r;
  orBr = r.branch || null; // a branch whose file has gone falls back to all branches
  orCur = { from: r.cur.from, to: r.cur.to };
  if (orCmp !== "custom") orPrevR = { from: r.prev.from, to: r.prev.to };
  if (!orBranch || !r.clinics.some((c) => c.name === orBranch))
    orBranch = r.clinics[0]?.name || null;
}
/** Another period, branch or comparison: the report on screen stays until the new one is read. */
let orRequest = null;
async function orReload() {
  if (!document.getElementById("orPage") || !orData) return render();
  const seq = renderSeq;
  const request = (orRequest = Symbol());
  const r = await orLoad();
  if (seq !== renderSeq || request !== orRequest) return;
  if (!r) {
    orUse(orData); // the choices go back to what is on the screen
    return toast("⚠ Could not load the business report. Please try again.");
  }
  orUse(r);
  const main = document.getElementById("main") || document.scrollingElement;
  const y = main.scrollTop;
  orRender();
  main.scrollTop = y;
}
const orDateBoxes = () =>
  ["orFrom", "orTo", "orPFrom", "orPTo"].map((id) => document.getElementById(id));
/** The dates typed in the header: the period, and the comparison's own where it has boxes. */
function orTyped() {
  const boxes = orDateBoxes();
  if (!boxes[0] || boxes.some((b) => b && !b.checkValidity())) return null;
  const pair = (a, b) => {
    const [from, to] = [a.value, b.value].sort();
    return { from, to };
  };
  return { cur: pair(boxes[0], boxes[1]), prev: boxes[2] ? pair(boxes[2], boxes[3]) : null };
}
/** The Search button in the header: the dates typed there, for the period or the comparison. */
function orSearch() {
  if (orDateBoxes().some((b) => b && !b.reportValidity())) return;
  const { cur, prev } = orTyped();
  if (prev) {
    if (prev.from !== orData.prev.from || prev.to !== orData.prev.to) orView = "cmp";
    orPrevR = prev;
  }
  if (cur.from !== orData.cur.from || cur.to !== orData.cur.to) orView = "cur";
  orCur = cur;
  return orReload();
}

function orRender() {
  const page = document.getElementById("orPage");
  if (!page || !orData) return;
  const r = orData;
  const hasKT = orBiz === "khosa_traders" || (orBiz === "both" && orHas(r.khosa_traders));
  const hasPM = r.clinics.length > 0 && orBiz !== "khosa_traders";
  if (orBiz !== "both") orCustBiz = orBiz;
  // a period wholly before these books began: the Retail Plus figures come first
  const oldFirst = !!(r.old && r.old[orSide()] && r.old[orSide()].whole);
  page.innerHTML = `
    ${orHeader(r, hasKT)}
    ${r.noBooks ? orNoBooks(r) : ""}
    ${oldFirst ? '<div id="orOld"></div>' : ""}
    <div class="or-kpis" id="orKpis"></div>
    ${oldFirst ? "" : '<div id="orOld"></div>'}
    <div class="or-verdict" id="orVerdict"></div>
    ${orSection("checks", "What an owner should check", '<div id="orChecks"></div>')}
    ${hasKT ? orSection("kt", "Khosa Traders — vaccines & medicines", '<div id="orKT"></div>') : ""}
    ${hasPM ? orSection("pm", "The Pets Medic — clinics", '<div id="orPM"></div>') : ""}
    ${orSection("cust", "Customers — who owes", '<div id="orCust"></div>')}
    ${orSection("margin", "Margins — what each rupee of sales earns", '<div id="orMargin"></div>')}
    ${orSection("stock", "Stock — counted, came in, went out", '<div id="orStock"></div>')}
    ${orSection("flags", "Red flags — things that don't make sense", '<div id="orFlags"></div>')}
    ${orSection("sold", `Sales summary of <span id="osTitle"></span>`, `<div class="or-card" id="orSold"></div>`)}
    ${r.credit ? orSection("credit", "Credit customers — oldest first", `<div class="or-card" id="orCredit"></div>`) : ""}
    <p class="or-foot">From the books of: ${r.sources.map((s) => `${escapeHtml(s.name)} (${s.self || !s.exportedAt ? "this PC" : "file made " + escapeHtml(formatDate(s.exportedAt)) + " " + escapeHtml(s.exportedAt.slice(11, 16))})`).join(" · ")}. Made ${escapeHtml(formatDate(today()))} ${new Date().toTimeString().slice(0, 5)}.</p>`;
  orKpis(r);
  orOld(r);
  orChecks(r);
  orStockPart(r);
  if (hasKT) orKT(r);
  if (hasPM) orPM(r);
  orCust(r);
  orMargin(r);
  orFlags(r);
  osPanel(r);
  creditPanel(document.getElementById("orCredit"), r.credit, r.branch);
}
const orHas = (b) =>
  b &&
  (b.cur.summary.revenue ||
    b.prev.summary.revenue ||
    b.cur.bs.receivables ||
    b.cur.summary.expenses);
const orSection = (id, title, body) =>
  `<section class="or-sec" id="or-${id}"><h2>${title}</h2>${body}</section>`;
// The figures for the period being shown (in Compare: the current one).
const orPick = (x) => (orView === "prev" ? x.prev : x.cur);
const orLabel = () => periodLabel(orSide());

// Ready-made periods for the picker (whole months, quarters, years, last N days).
function orPresets() {
  const t = today(),
    ym = t.slice(0, 7),
    y = +t.slice(0, 4);
  const mEnd = (m) => {
    const [yy, mm] = m.split("-").map(Number);
    return `${m}-${String(new Date(Date.UTC(yy, mm, 0)).getUTCDate()).padStart(2, "0")}`;
  };
  const out = [
    ["This month so far", `${ym}-01`, t],
    ["Last 7 days", addDays(t, -6), t],
    ["Last 30 days", addDays(t, -29), t],
    ["Last 3 months", `${shiftMonth(ym, -2)}-01`, mEnd(ym)],
    ["Last 6 months", `${shiftMonth(ym, -5)}-01`, mEnd(ym)],
    ["This year", `${y}-01-01`, `${y}-12-31`],
    ["Last year", `${y - 1}-01-01`, `${y - 1}-12-31`],
  ];
  for (let i = 0; i < 24; i++) {
    const m = shiftMonth(ym, -i);
    out.push([orMonthName(m), `${m}-01`, mEnd(m)]);
  }
  return out;
}
function orSetPeriod(from, to) {
  if (!from || !to) return;
  if (from > to) [from, to] = [to, from];
  orCur = { from, to };
  orView = "cur";
  orReload();
}
function orSetCmp(k) {
  orCmp = k;
  if (k !== "custom") orPrevR = null;
  orView = "cmp";
  orReload();
}

// Flags for the business being shown (a flag with no business belongs to both).
const orFlagsShown = (r) =>
  r.flags.filter((f) => orBiz === "both" || !f.business || f.business === orBiz);
// A branch picked whose books are not on this PC yet: say why it is empty and how to fill it.
function orNoBooks(r) {
  const name = escapeHtml(orBranchName(r));
  return `<div class="or-verdict warn"><b>No entries from ${name} on this PC yet.</b>
    ${name} is set up as a branch, but its sales, OPD and expenses are entered on its own PC.
    They show here once that PC's branch file is brought in (Branches &amp; group → Bring in)
    or online sync is on (Settings → This PC → Online sync). Until then every figure below is 0.</div>`;
}
function orBranchName(r) {
  const b = (r.branches || []).find((x) => x.code === r.branch);
  return b ? b.name : r.branch || "";
}
// " (Queens Road)" when one branch is picked, "" for all branches
const orBranchTag = (pre = " ") =>
  orData && orData.branch
    ? pre === " "
      ? ` (${orBranchName(orData)})`
      : pre + orBranchName(orData)
    : "";
function orBranchWords(r) {
  if (r.branch) {
    const b = (r.branches || []).find((x) => x.code === r.branch);
    return `${b ? b.name : r.branch} branch only`;
  }
  const n = (r.branches || []).filter((b) => b.ready).length;
  return `all ${n} branch${n === 1 ? "" : "es"} whose books are in`;
}
function orHeader(r, hasKT) {
  const pre = orPresets();
  const hit = pre.find((p) => p[1] === r.cur.from && p[2] === r.cur.to);
  const d = (id, val, label) =>
    `<input type="date" required id="${id}" value="${val}" aria-label="${label}">`;
  const before = r.cur.wholeMonths
    ? r.cur.from.slice(0, 7) === r.cur.to.slice(0, 7)
      ? "The month before"
      : "The same number of months before"
    : `The ${r.cur.days} days before`;
  return `<header class="or-head">
      <div>
        <h1>Business report${r.branch ? " · " + escapeHtml(orBranchName(r)) : ""}</h1>
        <div class="or-sub">${escapeHtml(periodLabel("cur"))} ${r.cur.daysSoFar < r.cur.days ? ` (${r.cur.daysSoFar} days so far)` : ""}${orBiz === "khosa_traders" ? "" : " · " + escapeHtml(orBranchWords(r))}</div>
      </div>
      <div class="or-tools">
        <span class="or-lab">Period</span>
        <select onchange="const p=orPresets()[this.value];if(p)orSetPeriod(p[1],p[2])" aria-label="Period">
          ${hit ? "" : '<option value="" selected>Own dates</option>'}${pre.map((p, i) => `<option value="${i}" ${p === hit ? "selected" : ""}>${escapeHtml(p[0])}</option>`).join("")}
        </select>
        <span class="or-dates">${d("orFrom", r.cur.from, "From")}<span>to</span>${d("orTo", r.cur.to, "To")}</span>
        ${searchBtn("orSearch()", "orGo")}
      </div>
      <div class="or-tools or-tools2">
        <span class="or-lab">Compare with</span>
        <select onchange="orSetCmp(this.value)" aria-label="Compare with">
          ${[
            ["before", before],
            ["year", "Same dates a year earlier"],
            ["custom", "Own dates…"],
          ]
            .map(([k, l]) => `<option value="${k}" ${orCmp === k ? "selected" : ""}>${l}</option>`)
            .join("")}
        </select>
        ${orCmp === "custom" ? `<span class="or-dates">${d("orPFrom", r.prev.from, "Compare from")}<span>to</span>${d("orPTo", r.prev.to, "Compare to")}</span>${searchBtn("orSearch()")}` : `<span class="or-lab">${escapeHtml(periodLabel("prev"))}</span>`}
        <span class="or-sp"></span>
        <div class="or-seg">${[
          ["prev", periodShortLabel("prev")],
          ["cur", periodShortLabel("cur")],
          ["cmp", "Compare"],
        ]
          .map(
            ([k, l]) =>
              `<button class="${orView === k ? "on" : ""}" onclick="orView='${k}';orRender()">${l}</button>`,
          )
          .join("")}</div>
        <button class="or-btn" onclick="orReload()">Refresh</button>
        <button class="or-btn" onclick="orExcel()">${icon("download")} Excel</button>
        <button class="or-btn" onclick="orPdf()">${icon("download")} PDF</button>
      </div>
    </header>
    <nav class="or-toc">${[
      ["checks", "Owner's checks"],
      hasKT ? ["kt", "Khosa Traders"] : null,
      r.clinics.length && orBiz !== "khosa_traders" ? ["pm", "Clinics"] : null,
      ["cust", "Customers"],
      ["margin", "Margins"],
      ["stock", "Stock"],
      ["flags", `Red flags (${orFlagsShown(r).length})`],
      ["sold", "Sales summary"],
      ...(r.credit ? [["credit", `Credit customers (${r.credit.rows.length})`]] : []),
    ]
      .filter(Boolean)
      .map(
        ([k, l]) =>
          `<a href="#" onclick="document.getElementById('or-${k}').scrollIntoView({behavior:'smooth'});return false">${l}</a>`,
      )
      .join("")}</nav>`;
}

// ---------- "where does this come from?" (views for owner-explain.js) ----------
// s = "cur" | "prev"; biz = business; src = one branch code or undefined (all branches).
const orSp = (s, biz, src, more = {}) => ({
  ...periodRange(s),
  business: biz,
  source: src || orBr || undefined,
  ...more,
});
const orTr = (title, spec) => ({ kind: "trace", title, spec });
function orvSales(s, biz, src, shop, opd, where = "") {
  const sp = orSp(s, biz, src);
  const rows = [
    {
      l: "Shop / counter sales",
      v: shop,
      go: orTr(`Shop sales${where}`, { ...sp, accounts: ["revenue:retail"], sign: "cr" }),
    },
  ];
  if (opd || biz !== "khosa_traders")
    rows.push({
      l: "OPD services and medicines",
      v: opd,
      op: "+",
      go: orTr(`OPD${where}`, {
        ...sp,
        accounts: ["revenue:opd", "revenue:opd_products"],
        sign: "cr",
      }),
    });
  return {
    kind: "formula",
    title: `Sales${where} — ${periodLabel(s)}`,
    note: `Every bill made in ${escapeHtml(periodLabel(s))}, cash or credit, less returns and reversed bills.`,
    rows,
    result: { l: "Sales", v: shop + opd },
    more: [
      {
        l: "Every product line sold, with cost",
        go: { kind: "lines", title: `Lines sold${where}`, spec: sp },
      },
    ],
  };
}
function orvExpenses(s, biz, src, byCat, where = "", only = null) {
  const sp = orSp(s, biz, src);
  const heads = Object.entries(byCat || {}).filter(([k, v]) => v && (!only || only.includes(k)));
  heads.sort((a, b) => b[1] - a[1]);
  return {
    kind: "formula",
    title: `Expenses${where} — ${periodLabel(s)}`,
    note: "Each expense head. Click a head to see every expense booked to it.",
    rows: heads.map(([k, v], i) => ({
      l: k,
      v,
      op: i ? "+" : "",
      go: orTr(`Expense: ${k}${where}`, { ...sp, accounts: [`expense:${k}`], sign: "dr" }),
    })),
    result: { l: "Expenses", v: orSum(heads, (h) => h[1]) },
  };
}
// x = { sales, shop, opd, cogs, stockAdjust, otherIncome, expenses, netProfit, expenseByCat }
function orvProfit(s, biz, src, x, where = "", gross = false) {
  const sp = orSp(s, biz, src);
  const rows = [
    { l: "Sales", v: x.sales, go: orvSales(s, biz, src, x.shop, x.opd, where) },
    {
      l: "Cost of what was sold",
      v: x.cogs,
      op: "−",
      go: orTr(`Cost of what was sold${where}`, { ...sp, accounts: ["cogs"], sign: "dr" }),
      note: "each line's cost when it was sold (average cost)",
    },
  ];
  if (x.stockAdjust)
    rows.push({
      l: "Stock gained / lost in counts",
      v: x.stockAdjust,
      op: "+",
      go: orTr(`Stock adjustments${where}`, { ...sp, accounts: ["stock_adjust"], sign: "cr" }),
    });
  const gp = x.sales - x.cogs + (x.stockAdjust || 0);
  if (!gross) {
    rows.push({ l: "Gross profit", v: gp, op: "=" });
    if (x.otherIncome)
      rows.push({
        l: "Other income",
        v: x.otherIncome,
        op: "+",
        go: orTr(`Other income${where}`, { ...sp, accounts: ["revenue:other"], sign: "cr" }),
      });
    rows.push({
      l: "Expenses",
      v: x.expenses,
      op: "−",
      go: orvExpenses(s, biz, src, x.expenseByCat, where),
    });
  }
  return {
    kind: "formula",
    title: `${gross ? "Gross" : "Net"} profit${where} — ${periodLabel(s)}`,
    note: gross
      ? "What the goods and services earned before expenses."
      : "From the books: sales less the cost of what was sold, plus other income, less every expense. Drawings are not an expense.",
    rows,
    result: { l: gross ? "Gross profit" : "Net profit", v: gross ? gp : x.netProfit },
  };
}
function orvCollected(s, biz, x) {
  const sp = orSp(s, biz);
  return {
    kind: "formula",
    title: `Collected — ${bizName(biz)} — ${periodLabel(s)}`,
    note: "Money that actually came in from sales: what was sold, less what was sold on credit, plus what customers paid off their accounts.",
    rows: [
      {
        l: "Sales",
        v: x.summary.revenue,
        go: orvSales(s, biz, undefined, x.summary.sales, x.summary.opd),
      },
      {
        l: "Sold on credit (net of returns and reversed bills)",
        v: x.summary.creditGiven,
        op: "−",
        go: orTr("Sold on credit", {
          ...sp,
          accounts: ["ar"],
          sign: "dr",
          refTables: ["sales", "opd", "sale_returns"],
        }),
      },
      {
        l: "Recovered from customers",
        v: x.summary.recovered,
        op: "+",
        go: orTr("Recoveries", { ...sp, accounts: ["money:*"], sign: "dr", direction: "in" }),
      },
    ],
    result: { l: "Collected", v: x.collected },
  };
}
function orvPaidOut(s, biz, x) {
  const sp = orSp(s, biz);
  const cashBought = x.paidOut - x.summary.supplierPaid - x.expensePaid;
  const staffTables = ["salary_payments", "staff_advances"];
  const rows = [
    {
      l: "Paid to suppliers and others",
      v: x.summary.supplierPaid,
      go: orTr("Payments out", { ...sp, accounts: ["money:*"], sign: "cr", direction: "out" }),
    },
    {
      l: "Expenses, salaries and staff advances paid",
      v: x.expensePaid,
      op: "+",
      go: orTr("Expenses, salaries and staff advances paid", {
        ...sp,
        accounts: ["money:*"],
        sign: "cr",
        refTables: ["expenses", ...staffTables],
      }),
    },
  ];
  if (Math.abs(cashBought) >= 1)
    rows.push({
      l: "Paid on purchase orders",
      v: cashBought,
      op: "+",
      go: orTr("Paid on purchase orders", {
        ...sp,
        accounts: ["money:*"],
        sign: "cr",
        refTables: ["purchases", "purchase_returns"],
      }),
    });
  return {
    kind: "formula",
    title: `Paid out — ${bizName(biz)} — ${periodLabel(s)}`,
    note: "Money that went out.",
    rows,
    result: { l: "Paid out", v: x.paidOut },
  };
}
const orvOwed = (s, biz, src, side = "ar") => ({
  kind: "parties",
  title: `${side === "ar" ? "Customers owe" : "We owe suppliers"} — end of ${periodLabel(s)}`,
  spec: {
    business: biz,
    side,
    to: orData[s].to,
    from: orData[s].from,
    source: src || orBr || undefined,
  },
});
const orvDay = (day, biz) => ({
  kind: "day",
  title: `Day book ${formatDate(day)}`,
  spec: { day, business: biz },
});
// A number on the page that opens its view.
const explainLinkIf = (view, text) => (view ? explainLink(view, text) : text);

// ---------- headline figures and verdict ----------
// The tiles of a business (owner, 2026-12-20): total sale, credit given (added 2026-12-23), expenses,
// returns, online received, total profit. Total sale is before returns; the profit has returns, cost and expenses out.
// [label, figure(side), up is good, colour, what a click opens(side), more beside the label(side)]
function orBizKpis(r, b) {
  const x = r[b];
  const online = (s) => orSum(x[s].online, (o) => o.v);
  const sale = (s) => x[s].summary.revenue + x[s].returned;
  return [
    ["Total sale", sale, true, OR_C.blue, (s) => orvTotalSale(s, b, x[s])],
    [
      "Credit given",
      (s) => x[s].summary.creditGiven,
      false,
      OR_C.orange,
      (s) => orvCredit(s, b, x[s]),
    ],
    [
      "Expenses",
      (s) => x[s].summary.expenses,
      false,
      OR_C.crit,
      (s) => orvExpenses(s, b, undefined, x[s].summary.expenseByCat),
    ],
    ["Returns", (s) => x[s].returned, false, "#fbb315", null, (s) => orReturnsToday(r, b, s)],
    ["Online received", online, true, OR_C.aqua, (s) => orvOnline(s, b, x[s].online)],
    [
      "Total profit",
      (s) => x[s].summary.netProfit,
      true,
      OR_C.good,
      (s) =>
        orvProfit(s, b, undefined, {
          ...x[s].summary,
          sales: x[s].summary.revenue,
          shop: x[s].summary.sales,
        }),
    ],
  ];
}
function orvTotalSale(s, biz, x) {
  const view = orvSales(s, biz, undefined, x.summary.sales, x.summary.opd);
  return {
    ...view,
    title: `Total sale — ${bizName(biz)} — ${periodLabel(s)}`,
    note: "Every bill made in the period, cash, online or credit, before returns.",
    rows: [
      ...view.rows,
      {
        l: "Returns, already taken off above",
        v: x.returned,
        op: "+",
        go: orTr("Sale returns", {
          ...orSp(s, biz),
          accounts: ["revenue:*"],
          sign: "dr",
          refTables: ["sale_returns"],
        }),
      },
    ],
    result: { l: "Total sale", v: x.summary.revenue + x.returned },
  };
}
// Sold on credit in the period: the part of the bills and visits left unpaid, less goods returned
// to the account. Under it what was paid back and who owes at the end.
function orvCredit(s, biz, x) {
  const sp = orSp(s, biz);
  return {
    kind: "formula",
    title: `Credit given — ${bizName(biz)} — ${periodLabel(s)}`,
    note: "What customers took without paying in this period, less returns.",
    rows: [
      {
        l: "Sold on credit",
        v: x.summary.creditGiven,
        go: orTr("Sold on credit", {
          ...sp,
          accounts: ["ar"],
          sign: "dr",
          refTables: ["sales", "opd", "sale_returns"],
        }),
      },
    ],
    result: { l: "Credit given", v: x.summary.creditGiven },
    more: [
      {
        l: `Old credit paid back: Rs ${orShort(x.summary.recovered)}`,
        go: orTr("Recoveries", { ...sp, accounts: ["money:*"], sign: "dr", direction: "in" }),
      },
      {
        l: `Customers owe: Rs ${orShort(x.bs.receivables)}${x.bs.customerAdvances ? ` (others paid Rs ${orShort(x.bs.customerAdvances)} in advance)` : ""}`,
        go: orvOwed(s, biz),
      },
    ],
  };
}
function orvOnline(s, biz, list) {
  return {
    kind: "formula",
    title: `Online received — ${bizName(biz)} — ${periodLabel(s)}`,
    note: "Money taken from customers by bank or wallet.",
    rows: list.map((o, i) => ({
      l: `${o.method}: ${o.recovery ? "old credit paid back" : "sales and OPD"}`,
      v: o.v,
      op: i ? "+" : "",
      go: orTr(`${o.method} received`, {
        ...orSp(s, biz),
        accounts: [`money:${o.method}`],
        sign: "dr",
        ...(o.recovery ? { direction: "in" } : { refTables: ["sales", "opd"] }),
      }),
    })),
    result: { l: "Online received", v: orSum(list, (o) => o.v) },
    more: [{ l: "Cash that should be in the drawer", go: orvDrawer(s, biz) }],
  };
}
/* Periods before these books began: the totals Retail Plus recorded, shown beside the report.
   Read-only history; nothing here is in the books, and Retail Plus was not split by business. */
function orOld(r) {
  const box = document.getElementById("orOld");
  if (!box) return;
  const o = r.old;
  const s = orSide();
  const a = o && o[s],
    b = o && o.prev;
  if (!o || (!a && !(orView === "cmp" && b))) {
    box.innerHTML = "";
    return;
  }
  const rows = [
    ["Sales", "sales", true],
    ["Collected from customers", "recovered", true],
    ["Gross profit", "grossProfit", true],
    ["Expenses", "expenses", false],
    ["Net profit", "netProfit", true],
    ["Paid to suppliers", "supplierPaid", false],
  ];
  const span = (x) =>
    x.from === x.to ? formatDate(x.from) : `${formatDate(x.from)} – ${formatDate(x.to)}`;
  const tiles = rows
    .filter(([, k]) => (a && a[k] != null) || (b && b[k] != null))
    .map(([l, k, up]) => {
      const v = a ? a[k] : null;
      const sub =
        s === "prev" || !b
          ? k === "sales" && a
            ? `${a.salesBills || 0} bill(s)`
            : ""
          : `${a ? orDelta(v, b[k], up) + " vs " : ""}${escapeHtml(periodShortLabel("prev"))}${orView === "cmp" || !a ? ` (Rs ${orShort(b[k])})` : ""}`;
      return `<div class="or-kpi old"><div class="l">${l}</div><div class="v">${v == null ? "–" : "Rs " + orShort(v)}</div><div class="d">${sub}</div></div>`;
    })
    .join("");
  const part = a && !a.whole;
  box.innerHTML = `
    <div class="or-old">
      <div class="or-oldh"><b>${icon("clock-history")} From the old Retail Plus books</b>
        <span>${a ? escapeHtml(span(a)) + (a.salesBills != null ? ` · ${a.salesBills} bill(s)` : "") : "nothing in " + escapeHtml(periodLabel(s))}</span></div>
      <div class="or-kpis" id="orOldK">${tiles}</div>
      <p id="orOldNote" class="help">These books began after ${escapeHtml(formatDate(o.cutoff))}, so ${part ? `the days of this period up to ${escapeHtml(formatDate(o.cutoff))} are` : "this period is"} in Retail Plus, not here. The figures above are what Retail Plus recorded${part ? "; the tiles at the top hold the days after that" : ""}. They are shown for reference only: nothing is posted into these books, and Retail Plus kept one set of figures, not split between The Pets Medic and Khosa Traders. Its expenses come from its expense vouchers and may not match its own reports exactly.</p>
    </div>`;
}

// Returns made today, beside the name of the Returns tile.
function orReturnsToday(r, b, s) {
  const t = r.returns && r.returns.today[b];
  if (!t || !t.count || s === "prev") return "";
  return `Today: Rs ${orShort(t.total)}`;
}
// The cash that should be in the drawer at the end of the period: what came in, less the money
// given back for returns, less everything else paid out in cash (owner, 2026-12-20).
function orvDrawer(s, biz) {
  const d = orData[biz][s].drawer;
  const part = (l, v, op, refTables, sign, extra = {}) => ({
    l,
    v,
    op,
    go: orTr(l, { ...orSp(s, biz), accounts: ["money:Cash"], sign, refTables, ...extra }),
  });
  return {
    kind: "formula",
    title: `Cash in drawer — ${bizName(biz)} — ${periodLabel(s)}`,
    note: "Cash of this business only. Where one drawer holds both businesses, add the other one's figure before counting.",
    rows: [
      { l: "Cash at the start", v: d.start },
      part("Cash from sales and OPD", d.sales, "+", ["sales", "opd"], "dr"),
      part("Cash recovered from customers", d.recovered, "+", ["payments"], "dr", {
        direction: "in",
      }),
      part("Given back for returns", d.returns, "−", ["sale_returns"], "cr"),
      {
        l: "Expenses, suppliers, advances and other cash paid out",
        v: d.out,
        op: "−",
      },
    ],
    result: { l: "Cash that should be in the drawer", v: d.end },
    more: [
      {
        l: "Every cash entry of the period",
        go: orTr("All cash in and out", { ...orSp(s, biz), accounts: ["money:Cash"], sign: "dr" }),
      },
    ],
  };
}
function orOpenReturns(side) {
  PBAR = { from: orData[side].from, to: orData[side].to > today() ? today() : orData[side].to };
  scopeBranch = orBr || (bizF === "pets_medic" ? "" : null);
  orPage = "returns";
  render();
}
function orKpis(r) {
  const kt = r.khosa_traders,
    pm = r.pets_medic;
  const s = orSide();
  const both = orBiz === "both";
  const tiles = (both ? ["khosa_traders", "pets_medic"] : [orBiz]).flatMap((b) =>
    orBizKpis(r, b).map((t) => ({ b, t })),
  );
  document.getElementById("orKpis").innerHTML = tiles
    .map(({ b, t: [label, figure, goodUp, colour, view, small] }) => {
      const cur = figure("cur"),
        prev = figure("prev");
      const show = (side) => {
        const text = "Rs " + orShort(figure(side));
        return view
          ? explainLinkIf(view(side), text)
          : `<a href="#" class="xp-a" onclick="orOpenReturns('${side}');return false">${text}</a>`;
      };
      const before =
        orView === "prev"
          ? escapeHtml(periodLabel("prev"))
          : `Before: ${orView === "cmp" ? show("prev") : "Rs " + orShort(prev)} ${orDelta(cur, prev, goodUp)}`;
      const line = small && small(s);
      return `<div class="or-kpi" data-k="${label}" style="border-left-color:${colour}"><div class="l">${both ? escapeHtml(bizName(b)) + " · " : ""}${label}${line ? ` · ${line}` : ""}</div><div class="v">${show(s)}</div><div class="d" title="Before = ${escapeHtml(periodLabel("prev"))}">${before}</div></div>`;
    })
    .join("");
  const x = orView === "prev" ? "prev" : "cur";
  const ktx = kt[x],
    pmx = pm[x];
  const shownFlags = orFlagsShown(r);
  const high = shownFlags.filter((f) => f.sev === "High").length;
  const parts = [];
  if (orBiz !== "pets_medic" && ktx.summary.revenue)
    parts.push(
      `Khosa Traders sold Rs ${orShort(ktx.summary.revenue)} and collected ${Math.round((ktx.collected / ktx.summary.revenue) * 100)}% of it; customers owe Rs ${orShort(ktx.bs.receivables)}${orView !== "prev" && kt.prev.bs.receivables ? ` (${kt.cur.bs.receivables >= kt.prev.bs.receivables ? "up" : "down"} from Rs ${orShort(kt.prev.bs.receivables)})` : ""}.`,
    );
  if (orBiz !== "khosa_traders" && pmx.summary.revenue) {
    const best = r.clinics.slice().sort((a, b) => b[x].netProfit - a[x].netProfit)[0];
    parts.push(
      `The clinics sold Rs ${orShort(pmx.summary.revenue)} with net profit Rs ${orShort(pmx.summary.netProfit)} on a ${pmx.summary.marginPct.toFixed(1)}% gross margin${best && r.clinics.length > 1 ? `, led by ${escapeHtml(best.name)}` : ""}.`,
    );
  }
  if (orBiz !== "pets_medic" && orView === "cmp" && kt.prev.summary.revenue)
    parts.push(
      `Khosa Traders sales ${kt.cur.summary.revenue >= kt.prev.summary.revenue ? "rose" : "fell"} ${Math.abs(orPct(kt.cur.summary.revenue, kt.prev.summary.revenue)).toFixed(0)}% on ${escapeHtml(periodShortLabel("prev"))}.`,
    );
  parts.push(
    high
      ? `${high} high red flag${high === 1 ? "" : "s"} need${high === 1 ? "s" : ""} an answer from the staff.`
      : shownFlags.length
        ? `No high red flags; ${shownFlags.length} smaller point(s) to check.`
        : "No red flags.",
  );
  const box = document.getElementById("orVerdict");
  box.className = "or-verdict " + (high ? "bad" : shownFlags.length ? "warn" : "good");
  box.innerHTML = `<b>${escapeHtml(orView === "cmp" ? `${periodLabel("cur")} against ${periodLabel("prev")}` : orLabel())}:</b> ${parts.join(" ")}`;
}

// ---------- Khosa Traders ----------
function orKT(r) {
  const kt = r.khosa_traders,
    cmp = orView === "cmp",
    x = orPick(kt);
  const ranges = [...new Set([...kt.prev.byCompany, ...kt.cur.byCompany].map((c) => c.company))];
  const val = (side, c) => (side.byCompany.find((b) => b.company === c) || {}).value || 0;
  ranges.sort((a, b) => val(kt.cur, b) + val(kt.prev, b) - val(kt.cur, a) - val(kt.prev, a));
  if (!orRange || !ranges.includes(orRange)) orRange = ranges[0] || null;
  const months = cmp ? ["prev", "cur"] : [orView];
  const net = months.map((m) => kt[m].collected - kt[m].paidOut);
  document.getElementById("orKT").innerHTML = `
    <p class="or-lead help">${
      cmp
        ? `Sales ${kt.cur.summary.revenue >= kt.prev.summary.revenue ? "rose" : "fell"} from Rs ${orShort(kt.prev.summary.revenue)} to Rs ${orShort(kt.cur.summary.revenue)} (${orDelta(kt.cur.summary.revenue, kt.prev.summary.revenue)}).`
        : `${escapeHtml(orLabel())}: ${explainLinkIf(orvSales(orSide(), "khosa_traders", undefined, x.summary.sales, x.summary.opd), `Rs ${orShort(x.summary.revenue)}`)} of sales across ${x.byCompany.length} supplier range(s); ${explainLinkIf(orvCollected(orSide(), "khosa_traders", x), `Rs ${orShort(x.collected)}`)} collected; ${explainLinkIf(orvPaidOut(orSide(), "khosa_traders", x), `Rs ${orShort(x.paidOut)}`)} paid out.`
    }</p>
    <div class="or-g2">
      <div class="or-card"><h3>Sales by supplier range</h3><div class="or-hint help">Click a bar to see its products below.</div>${orLegend(
        cmp
          ? [
              [periodShortLabel("prev"), OR_C.blueLight],
              [periodShortLabel("cur"), OR_C.blue],
            ]
          : [],
      )}<div id="orChRange"></div></div>
      <div class="or-card"><h3>Money in vs money out</h3>${orLegend([
        ["Sales", OR_C.blue],
        ["Collected from customers", OR_C.aqua],
        ["Paid to suppliers & others", OR_C.orange],
      ])}<div id="orChCash"></div>
        <div class="or-hint">${months.map((m, i) => `${escapeHtml(periodShortLabel(m))}: ${explainLinkIf(orvCollected(m, "khosa_traders", kt[m]), `in Rs ${reportNumber(kt[m].collected)}`)} − ${explainLinkIf(orvPaidOut(m, "khosa_traders", kt[m]), `out Rs ${reportNumber(kt[m].paidOut)}`)} = net cash ${net[i] >= 0 ? "+" : ""}Rs ${reportNumber(net[i])}`).join(" · ")}</div></div>
    </div>
    <div class="or-g2">
      <div class="or-card"><div class="or-sb"><h3>Products — ${escapeHtml(orRange || "")}</h3>${orRange ? explainLinkIf({ kind: "lines", title: `${orRange} — every line`, spec: orSp(orSide(), "khosa_traders", undefined, { company: orRange }) }, `${icon("list-ul")} Every line`) : ""}</div><div class="or-hint help">Click a product to see every bill it was sold on.</div><div class="or-scroll"><table class="or-t" id="orTbProd"></table></div></div>
      <div class="or-card"><h3>Payments to suppliers and others</h3><div class="or-hint help">Amber: paid but nothing was ever bought from them. Red: we owe them and paid nothing.</div><div class="or-scroll"><table class="or-t" id="orTbPay"></table></div></div>
    </div>`;
  const short = (c) => (c.length > 14 ? c.slice(0, 13) + "…" : c);
  orVbars(
    "orChRange",
    ranges.map(short),
    cmp
      ? [
          {
            n: periodLabel("prev"),
            c: OR_C.blueLight,
            v: ranges.map((c) => val(kt.prev, c)),
          },
          { n: periodLabel("cur"), c: OR_C.blue, v: ranges.map((c) => val(kt.cur, c)) },
        ]
      : [{ n: orLabel(), c: OR_C.blue, v: ranges.map((c) => val(x, c)) }],
    { click: (i) => ((orRange = ranges[i]), orKT(r)) },
  );
  orVbars(
    "orChCash",
    months.map((m) => periodShortLabel(m)),
    [
      { n: "Sales", c: OR_C.blue, v: months.map((m) => kt[m].summary.revenue) },
      { n: "Collected", c: OR_C.aqua, v: months.map((m) => kt[m].collected) },
      { n: "Paid out", c: OR_C.orange, v: months.map((m) => kt[m].paidOut) },
    ],
  );
  // Products of the chosen range.
  const of = (side) => side.products.filter((p) => p.company === orRange);
  const pRows = new Map();
  for (const [k, side] of [
    ["p", kt.prev],
    ["c", kt.cur],
  ])
    for (const p of of(side)) {
      const t = pRows.get(p.name) || { name: p.name, unit: p.unit };
      t[k + "q"] = p.qty;
      t[k + "v"] = p.value;
      pRows.set(p.name, t);
    }
  const rows = [...pRows.values()];
  const pv = (s, p) => ({
    kind: "lines",
    title: `${p.name} — ${periodLabel(s)}`,
    spec: orSp(s, "khosa_traders", undefined, { product: p.name }),
  });
  if (cmp)
    orTable(
      "orTbProd",
      [
        {
          h: "Product",
          v: (r) => r.name,
          f: (p) => explainLinkIf(pv("cur", p), escapeHtml(p.name)),
        },
        {
          h: periodShortLabel("prev"),
          n: 1,
          v: (r) => r.pv,
          f: (p) => (p.pv ? explainLinkIf(pv("prev", p), reportNumber(p.pv)) : "–"),
        },
        {
          h: periodShortLabel("cur"),
          n: 1,
          v: (r) => r.cv,
          f: (p) => (p.cv ? explainLinkIf(pv("cur", p), reportNumber(p.cv)) : "–"),
        },
        {
          h: "Change",
          n: 1,
          v: (r) => (r.cv || 0) - (r.pv || 0),
          f: (r) => orChange((r.cv || 0) - (r.pv || 0)),
        },
      ],
      rows,
      { sort: 2 },
    );
  else {
    const q = orView === "prev" ? "pq" : "cq",
      vv = orView === "prev" ? "pv" : "cv";
    const rs = rows.filter((r) => r[vv]);
    const tot = orSum(rs, (r) => r[vv]);
    orTable(
      "orTbProd",
      [
        {
          h: "Product",
          v: (r) => r.name,
          f: (p) => explainLinkIf(pv(orSide(), p), escapeHtml(p.name)),
        },
        {
          h: "Qty",
          n: 1,
          v: (r) => r[q],
          f: (r) => `${reportNumber(r[q])} <span class="or-mut">${escapeHtml(r.unit || "")}</span>`,
        },
        { h: "Avg price", n: 1, v: (r) => r[vv] / r[q] },
        { h: "Sales Rs", n: 1, v: (r) => r[vv] },
        { h: "Share", n: 1, v: (r) => r[vv], f: (r) => ((r[vv] / tot) * 100).toFixed(1) + "%" },
      ],
      rs,
      { sort: 3, total: ["Total", orSum(rs, (r) => r[q]), "", tot, ""] },
    );
  }
  // Payments out.
  const pay = new Map();
  for (const [k, side] of [
    ["p", kt.prev],
    ["c", kt.cur],
  ])
    for (const p of side.payees) {
      const t = pay.get(p.name) || {
        name: p.name,
        kind: p.kind,
        hasPurchases: p.hasPurchases,
        p: 0,
        c: 0,
      };
      t[k] = p.amount;
      pay.set(p.name, t);
    }
  for (const s of x.suppliers)
    if (s.owed >= 1 && !s.paid && !pay.has(s.name))
      pay.set(s.name, {
        name: s.name,
        kind: "supplier",
        hasPurchases: true,
        p: 0,
        c: 0,
        owedUnpaid: s.owed,
      });
  const payRows = [...pay.values()];
  const rowCls = (p) =>
    p.owedUnpaid ? "or-red" : p.kind === "supplier" && !p.hasPurchases ? "or-amber" : "";
  const payView = (s, p) =>
    p.kind === "expense"
      ? orTr(
          `${p.name} — ${periodLabel(s)}`,
          orSp(s, "khosa_traders", undefined, {
            accounts: [`expense:${p.name.replace(/^Expense: /, "")}`],
            sign: "dr",
          }),
        )
      : p.kind === "staff"
        ? orTr(
            `${p.name} — ${periodLabel(s)}`,
            orSp(s, "khosa_traders", undefined, {
              accounts: ["money:*"],
              sign: "cr",
              refTables: ["salary_payments", "staff_advances"],
            }),
          )
        : p.owedUnpaid
          ? {
              kind: "trace",
              title: `${p.name} — what we owe`,
              spec: {
                to: orData.cur.to,
                business: "khosa_traders",
                accounts: ["ap"],
                sign: "cr",
                party: p.name,
              },
            }
          : orTr(
              `Paid to ${p.name} — ${periodLabel(s)}`,
              orSp(s, "khosa_traders", undefined, {
                accounts: ["money:*"],
                sign: "cr",
                direction: "out",
                party: p.name,
              }),
            );
  const label = (p) =>
    `${explainLinkIf(payView(orSide(), p), escapeHtml(p.name))}${p.owedUnpaid ? ` <span class="or-mut">owed ${reportNumber(p.owedUnpaid)}, paid 0</span>` : ""}`;
  if (cmp)
    orTable(
      "orTbPay",
      [
        { h: "Payee", v: (p) => p.name, f: label },
        {
          h: periodShortLabel("prev"),
          n: 1,
          v: (p) => p.p,
          f: (p) => (p.p ? explainLinkIf(payView("prev", p), reportNumber(p.p)) : "–"),
        },
        {
          h: periodShortLabel("cur"),
          n: 1,
          v: (p) => p.c,
          f: (p) => (p.c ? explainLinkIf(payView("cur", p), reportNumber(p.c)) : "–"),
        },
        { h: "Change", n: 1, v: (p) => p.c - p.p },
      ],
      payRows,
      {
        sort: 2,
        rowCls,
        total: [
          "Total",
          orSum(payRows, (p) => p.p),
          orSum(payRows, (p) => p.c),
          orSum(payRows, (p) => p.c - p.p),
        ],
      },
    );
  else {
    const k = orView === "prev" ? "p" : "c";
    const rs = payRows.filter((p) => p[k] || p.owedUnpaid);
    const tot = orSum(rs, (p) => p[k]);
    orTable(
      "orTbPay",
      [
        { h: "Payee", v: (p) => p.name, f: label },
        { h: "Amount", n: 1, v: (p) => p[k] },
        {
          h: "Share",
          n: 1,
          v: (p) => p[k],
          f: (p) => (tot ? ((p[k] / tot) * 100).toFixed(1) : "0.0") + "%",
        },
      ],
      rs,
      { sort: 1, rowCls, total: ["Total", tot, ""] },
    );
  }
}

// ---------- the clinics ----------
const OR_PM_ROWS = [
  ["Sales", "sales", true],
  ["Shop (food & accessories)", "shop"],
  ["OPD / services", "opd"],
  ["Gross profit", "grossProfit", true],
  ["Rent", "rent"],
  ["Salaries", "salaries"],
  ["Electricity", "electricity"],
  ["Other expenses", "otherExpenses"],
  ["Total expenses", "expenses"],
  ["Paid to suppliers", "supplierPaid"],
  ["Net profit", "netProfit", true],
  ["Cash & bank at period end", "cash", true],
  ["Customers owe", "receivables"],
];
const OR_COST_ROWS = [
  "rent",
  "salaries",
  "electricity",
  "otherExpenses",
  "expenses",
  "supplierPaid",
  "receivables",
];
function orPM(r) {
  const cmp = orView === "cmp",
    side = orView === "prev" ? "prev" : "cur";
  const C = r.clinics;
  const tot = (s, k) => orSum(C, (c) => c[s][k]);
  const m = (s) => periodShortLabel(s);
  const PM = "pets_medic";
  // The whole of the clinics as one "branch" (for the Total column).
  const all = (s) => {
    const x = {};
    for (const k of Object.keys(C[0]?.[s] || {}))
      if (typeof C[0][s][k] === "number") x[k] = tot(s, k);
    x.expenseByCat = {};
    x.headsBy = { rent: [], salaries: [], electricity: [], otherExpenses: [] };
    for (const c of C) {
      for (const [h, v] of Object.entries(c[s].expenseByCat || {}))
        x.expenseByCat[h] = (x.expenseByCat[h] || 0) + v;
      for (const [row, hs] of Object.entries(c[s].headsBy || {}))
        x.headsBy[row].push(...hs.filter((h) => !x.headsBy[row].includes(h)));
    }
    return x;
  };
  // What a cell opens: src = branch code, or undefined for the total.
  const view = (s, k, x, src, name) => {
    const w = name ? ` — ${name}` : " — all clinics";
    const sp = orSp(s, PM, src);
    switch (k) {
      case "sales":
        return orvSales(s, PM, src, x.shop, x.opd, w);
      case "shop":
        return orTr(`Shop sales${w}`, { ...sp, accounts: ["revenue:retail"], sign: "cr" });
      case "opd":
        return orTr(`OPD${w}`, {
          ...sp,
          accounts: ["revenue:opd", "revenue:opd_products"],
          sign: "cr",
        });
      case "grossProfit":
        return orvProfit(s, PM, src, x, w, true);
      case "netProfit":
        return orvProfit(s, PM, src, x, w);
      case "rent":
      case "salaries":
      case "electricity":
      case "otherExpenses":
        return orvExpenses(s, PM, src, x.expenseByCat, w, (x.headsBy || {})[k] || []);
      case "expenses":
        return orvExpenses(s, PM, src, x.expenseByCat, w);
      case "supplierPaid":
        return orTr(`Paid to suppliers${w}`, {
          ...sp,
          accounts: ["money:*"],
          sign: "cr",
          direction: "out",
        });
      case "cash":
        return {
          kind: "trace",
          title: `Cash & bank${w} — every movement up to ${formatDate(orData[s].to)}`,
          spec: {
            to: orData[s].to,
            business: PM,
            source: src || orBr || undefined,
            accounts: ["money:*"],
            sign: "dr",
          },
        };
      case "receivables":
        return orvOwed(s, PM, src);
    }
    return null;
  };
  const cell = (s, k, x, src, name) =>
    x[k] ? explainLinkIf(view(s, k, x, src, name), reportNumber(x[k])) : reportNumber(x[k]);
  let head, body;
  if (cmp) {
    head = `<tr><th>Rs</th>${C.map((c) => `<th class="n">${escapeHtml(c.name)}<div class="or-mut">${m("prev")}</div></th><th class="n">${escapeHtml(c.name)}<div class="or-mut">${m("cur")}</div></th>`).join("")}<th class="n">Total<div class="or-mut">${m("prev")}</div></th><th class="n">Total<div class="or-mut">${m("cur")}</div></th><th class="n">Change</th></tr>`;
    body = OR_PM_ROWS.map(
      ([l, k, b]) =>
        `<tr class="${b ? "or-b" : ""}"><td>${l}</td>${C.map((c) => `<td class="n or-mut">${cell("prev", k, c.prev, c.code, c.name)}</td><td class="n">${cell("cur", k, c.cur, c.code, c.name)}</td>`).join("")}<td class="n">${cell("prev", k, all("prev"))}</td><td class="n">${cell("cur", k, all("cur"))}</td><td class="n">${orDelta(tot("cur", k), tot("prev", k), !OR_COST_ROWS.includes(k))}</td></tr>`,
    ).join("");
  } else {
    head = `<tr><th>Rs</th>${C.map((c) => `<th class="n">${escapeHtml(c.name)}</th>`).join("")}<th class="n">Total</th></tr>`;
    body =
      OR_PM_ROWS.map(
        ([l, k, b]) =>
          `<tr class="${b ? "or-b" : ""}"><td>${l}</td>${C.map((c) => `<td class="n ${c[side][k] < 0 ? "or-neg" : ""}">${cell(side, k, c[side], c.code, c.name)}</td>`).join("")}<td class="n">${cell(side, k, all(side))}</td></tr>`,
      ).join("") +
      `<tr><td>Gross margin</td>${C.map((c) => `<td class="n">${c[side].marginPct.toFixed(1)}%</td>`).join("")}<td class="n">${tot(side, "sales") ? ((tot(side, "grossProfit") / tot(side, "sales")) * 100).toFixed(1) + "%" : "–"}</td></tr>`;
  }
  const pmx = orPick(r.pets_medic);
  const lead = cmp
    ? `Clinic sales ${orDelta(r.pets_medic.cur.summary.revenue, r.pets_medic.prev.summary.revenue)} on ${m("prev")}; net profit Rs ${orShort(r.pets_medic.prev.summary.netProfit)} → Rs ${orShort(r.pets_medic.cur.summary.netProfit)}.`
    : `${escapeHtml(orLabel())}: Rs ${orShort(pmx.summary.revenue)} of sales; net profit Rs ${orShort(pmx.summary.netProfit)} on a ${pmx.summary.marginPct.toFixed(1)}% gross margin.`;
  document.getElementById("orPM").innerHTML = `
    <p class="or-lead help">${lead}</p>
    <div class="or-card"><h3>Branch by branch</h3><div class="or-wide"><table class="or-t or-pmt">${head}${body}</table></div>
      <div class="or-hint help">Profit is from the books: cost of what was sold, and every expense head of each branch. Cash is what the books say each branch holds at the end of the period. Click any figure to see the entries behind it.</div></div>
    ${orShowers(r)}
    <div class="or-g2">
      <div class="or-card"><div class="or-sb"><h3>Daily sales</h3><select onchange="orBranch=this.value;orPM(orData)">${C.map((c) => `<option ${c.name === orBranch ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}</select></div><div id="orLgDaily"></div><div id="orChDaily"></div><div class="or-hint help">Hover to see each day; click a day to open its day book.</div></div>
      <div class="or-card"><div class="or-sb"><h3>${escapeHtml(orBranch || "")} — sales by item</h3><input type="search" id="orQItem" placeholder="Search item" oninput="orItems()"></div><div class="or-scroll" style="max-height:330px"><table class="or-t" id="orTbItems"></table></div></div>
    </div>`;
  const b = C.find((c) => c.name === orBranch) || C[0];
  // Every day of the period (so far), zero when nothing was sold: [day number, Rs, date].
  const series = (daily, f, s) => {
    const out = [];
    for (let d = 1; d <= (r[s].daysSoFar || 0); d++) {
      const day = addDays(r[s].from, d - 1);
      const v = daily[day];
      out.push([d, v ? f(v) : 0, day]);
    }
    return out;
  };
  const ser = cmp
    ? [
        {
          n: periodLabel("prev"),
          c: OR_C.blueLight,
          v: series(b.dailyPrev, (v) => v.shop + v.opd, "prev"),
        },
        {
          n: periodLabel("cur"),
          c: OR_C.blue,
          v: series(b.daily, (v) => v.shop + v.opd, "cur"),
        },
      ]
    : [
        {
          n: "Shop",
          c: OR_C.blue,
          v: series(orView === "prev" ? b.dailyPrev : b.daily, (v) => v.shop, side),
        },
        {
          n: "OPD / services",
          c: OR_C.orange,
          v: series(orView === "prev" ? b.dailyPrev : b.daily, (v) => v.opd, side),
        },
      ];
  document.getElementById("orLgDaily").innerHTML = orLegend(ser.map((s) => [s.n, s.c]));
  orLines("orChDaily", ser, {
    n: cmp ? Math.max(r.cur.days, r.prev.days) : r[side].days,
    start: r[side].from,
    click: (day) => explain(orvDay(day, "pets_medic")),
  });
  orItems();
}
// Showers: nothing is bought for them, so their profit is the Shower markup from Settings (shower.js).
function orShowers(r) {
  const { pct, branches } = r.showers || {};
  if (!branches?.length) return "";
  const cmp = orView === "cmp",
    side = orView === "prev" ? "prev" : "cur";
  const total = (s, k) => orSum(branches, (b) => b[s][k]);
  const line = (name, get, bold) => {
    const amount = get(side, "amount"),
      profit = get(side, "profit");
    return `<tr class="${bold ? "or-b" : ""}"><td>${escapeHtml(name)}</td><td class="n">${reportNumber(get(side, "qty"))}</td><td class="n">${reportNumber(amount)}</td><td class="n or-b">${reportNumber(profit)}</td><td class="n">${reportNumber(amount - profit)}</td>${cmp ? `<td class="n or-mut">${reportNumber(get("prev", "profit"))}</td>` : ""}</tr>`;
  };
  return `<div class="or-card" id="orShowers"><h3>Showers — profit at ${formatQty(pct)}% markup</h3><div class="or-wide"><table class="or-t">
      <thead><tr><th>Branch</th><th class="n">Showers</th><th class="n">Sales Rs</th><th class="n">Profit Rs</th><th class="n">Not profit Rs</th>${cmp ? `<th class="n">Profit ${escapeHtml(periodShortLabel("prev"))}</th>` : ""}</tr></thead>
      <tbody>${branches.map((b) => line(b.name, (s, k) => b[s][k])).join("")}${branches.length > 1 ? line("Total", total, true) : ""}</tbody></table></div>
      <div class="or-hint">Worked out from the markup in Settings. Net profit above counts the full shower sales less the expenses entered.</div></div>`;
}
function orItems() {
  const r = orData,
    b = r.clinics.find((c) => c.name === orBranch) || r.clinics[0];
  if (!b) return;
  const q = (document.getElementById("orQItem")?.value || "").toLowerCase();
  const m = new Map();
  for (const [k, list] of [
    ["p", b.itemsPrev],
    ["c", b.items],
  ])
    for (const i of list) {
      const t = m.get(i.name) || { name: i.name, unit: i.unit };
      t[k + "q"] = i.qty;
      t[k + "v"] = i.value;
      m.set(i.name, t);
    }
  const rows = [...m.values()].filter((x) => !q || x.name.toLowerCase().includes(q));
  const mm = (s) => periodShortLabel(s);
  const iv = (s, x) => ({
    kind: "lines",
    title: `${x.name} — ${b.name} — ${periodLabel(s)}`,
    spec: orSp(s, "pets_medic", b.code, { product: x.name }),
  });
  if (orView === "cmp")
    orTable(
      "orTbItems",
      [
        { h: "Item", v: (x) => x.name, f: (x) => explainLinkIf(iv("cur", x), escapeHtml(x.name)) },
        {
          h: mm("prev"),
          n: 1,
          v: (x) => x.pv,
          f: (x) => (x.pv ? explainLinkIf(iv("prev", x), reportNumber(x.pv)) : "–"),
        },
        {
          h: mm("cur"),
          n: 1,
          v: (x) => x.cv,
          f: (x) => (x.cv ? explainLinkIf(iv("cur", x), reportNumber(x.cv)) : "–"),
        },
        {
          h: "Change",
          n: 1,
          v: (x) => (x.cv || 0) - (x.pv || 0),
          f: (x) => orChange((x.cv || 0) - (x.pv || 0)),
        },
      ],
      rows,
      { sort: 2 },
    );
  else {
    const k = orView === "prev" ? "p" : "c";
    orTable(
      "orTbItems",
      [
        {
          h: "Item",
          v: (x) => x.name,
          f: (x) => explainLinkIf(iv(orSide(), x), escapeHtml(x.name)),
        },
        { h: "Qty", n: 1, v: (x) => x[k + "q"] },
        { h: "Sales Rs", n: 1, v: (x) => x[k + "v"] },
      ],
      rows.filter((x) => x[k + "v"]),
      { sort: 2 },
    );
  }
}

// ---------- customers ----------
function orCust(r) {
  const C = r.customers[orCustBiz] || [];
  const owed = orSum(
    C.filter((c) => c.end > 0),
    (c) => c.end,
  );
  const segs = Object.keys(SEG_COLORS);
  const bal = (s) =>
    orSum(
      C.filter((c) => c.seg === s && c.end > 0),
      (c) => c.end,
    );
  const cnt = (s) => C.filter((c) => c.seg === s).length;
  const payers = orSum(
    C.filter((c) => c.paid > 0 && c.end > 0),
    (c) => c.end,
  );
  document.getElementById("orCust").innerHTML = `
    <div class="or-sb" style="margin-bottom:6px">
      <p class="or-lead u-m0">Customers owe ${escapeHtml(bizName(orCustBiz))} ${explainLinkIf(orvOwed("cur", orCustBiz), `Rs ${orShort(owed)}`)} at the end of ${escapeHtml(periodLabel("cur"))}.${owed ? ` Only ${Math.round((payers / owed) * 100)}% of it belongs to customers who paid anything in the period.` : ""}<span class="help"> Colours show each customer's behaviour in ${escapeHtml(periodLabel("cur"))}. Click a name for the customer's account.</span></p>
      ${orBiz !== "both" ? "" : `<div class="or-seg">${["khosa_traders", "pets_medic"].map((b) => `<button class="${orCustBiz === b ? "on" : ""}" onclick="orCustBiz='${b}';orSeg=null;orCust(orData)">${escapeHtml(bizName(b))}</button>`).join("")}</div>`}
    </div>
    ${orCustBiz === shownBusiness() ? `<div class="ldbar">${creditAllButtons(r.cur.to > today() ? today() : r.cur.to)}</div>` : ""}
    <div class="or-g2">
      <div class="or-card"><h3>Balance by payment behaviour</h3><div class="or-hint help">Click a bar to filter the table.</div><div id="orChSegs"></div></div>
      <div class="or-card"><h3>Largest balances</h3><div id="orChTop"></div></div>
    </div>
    <div class="or-card">
      <div class="or-chips" id="orSegChips"></div>
      <div class="or-sb"><input type="search" id="orQCust" placeholder="Name, phone or branch" aria-label="Search customers" oninput="orCustTable()"><span class="or-mut" id="orCustCount"></span></div>
      <div class="or-scroll" style="max-height:420px"><table class="or-t" id="orTbCust"></table></div>
    </div>`;
  const segRows = segs
    .filter((s) => cnt(s))
    .map((s) => ({
      l: `${s} (${cnt(s)})`,
      v: bal(s),
      c: SEG_COLORS[s],
      lab: `Rs ${orShort(bal(s))}${owed ? ` · ${Math.round((bal(s) / owed) * 100)}%` : ""}`,
      s,
    }));
  orHbars("orChSegs", segRows, { lw: 180, click: (row) => ((orSeg = row.s), orCustTable()) });
  orHbars(
    "orChTop",
    C.filter((c) => c.end > 0)
      .slice(0, 10)
      .map((c) => ({
        l: c.name,
        v: c.end,
        c: SEG_COLORS[c.seg],
        tip: `<b>${escapeHtml(c.name)}</b><br>End of ${escapeHtml(periodShortLabel("cur"))}: Rs ${reportNumber(c.end)}<br>Start: Rs ${reportNumber(c.start)}<br>Paid in ${escapeHtml(periodShortLabel("prev"))}: ${reportNumber(c.paidBefore)} · in ${escapeHtml(periodShortLabel("cur"))}: ${reportNumber(c.paid)}<br>${c.seg}<br><span style="opacity:.7">Click for the account</span>`,
        view: orvStatement(c),
      })),
    { lw: 170, rh: 23, click: (row) => explain(row.view) },
  );
  orCustTable();
}
const orvStatement = (c) => ({
  kind: "statement",
  title: c.name,
  spec: {
    source: c.src || orBr || undefined,
    party_id: c.id,
    from: orData.cur.from,
    to: orData.cur.to,
  },
});
function orCustTable() {
  const r = orData,
    C = r.customers[orCustBiz] || [];
  const segs = Object.keys(SEG_COLORS).filter((s) => C.some((c) => c.seg === s));
  if (!segs.includes(orSeg)) orSeg = null;
  document.getElementById("orSegChips").innerHTML =
    `<button class="or-chip ${orSeg ? "" : "on"}" onclick="orSeg=null;orCustTable()">All (${C.length})</button>` +
    segs
      .map(
        (s) =>
          `<button class="or-chip ${orSeg === s ? "on" : ""}" onclick="orSeg='${s}';orCustTable()"><span class="or-dot" style="background:${SEG_COLORS[s]}"></span>${s} (${C.filter((c) => c.seg === s).length})</button>`,
      )
      .join("");
  const q = (document.getElementById("orQCust")?.value || "").trim().toLowerCase();
  const rows = C.filter(
    (c) =>
      (!orSeg || c.seg === orSeg) &&
      [c.name, c.phone, c.branch].join(" ").toLowerCase().includes(q),
  );
  document.getElementById("orCustCount").textContent =
    `${rows.length} customer(s) · Rs ${reportNumber(orSum(rows, (c) => Math.max(0, c.end)))} owed at the end of ${periodLabel("cur")}`;
  const m = (s) => periodShortLabel(s);
  orTable(
    "orTbCust",
    [
      {
        h: "Customer",
        v: (c) => c.name,
        f: (c) =>
          `${c.id ? explainLinkIf(orvStatement(c), escapeHtml(c.name)) : escapeHtml(c.name)}${c.phone ? ` <span class="or-mut">${escapeHtml(c.phone)}</span>` : ""}`,
      },
      { h: `End of ${m("prev")}`, n: 1, v: (c) => c.start },
      { h: `End of ${m("cur")}`, n: 1, v: (c) => c.end },
      { h: "Change", n: 1, v: (c) => c.end - c.start, f: (c) => orChange(c.end - c.start, true) },
      {
        h: `Paid ${m("prev")}`,
        n: 1,
        v: (c) => c.paidBefore,
        f: (c) => (c.paidBefore ? reportNumber(c.paidBefore) : '<span class="or-neg">0</span>'),
      },
      {
        h: `Paid ${m("cur")}`,
        n: 1,
        v: (c) => c.paid,
        f: (c) => (c.paid ? reportNumber(c.paid) : '<span class="or-neg">0</span>'),
      },
      {
        h: "Status",
        v: (c) => c.seg,
        f: (c) =>
          `<span class="or-dot" style="background:${SEG_COLORS[c.seg]}"></span>${c.seg}${c.reducedNoReceipt ? `<div class="or-mut">cut by ${reportNumber(c.reducedNoReceipt)} with no receipt${c.discount ? ` (discount ${reportNumber(c.discount)})` : ""}${c.journal > 0 ? ` (journal ${reportNumber(c.journal)})` : ""}</div>` : ""}${c.returned ? `<div class="or-mut">returns ${reportNumber(c.returned)}</div>` : ""}${c.lastPaid ? `<div class="or-mut">last paid ${escapeHtml(formatDate(c.lastPaid))}</div>` : ""}`,
      },
    ],
    rows,
    { sort: 2 },
  );
}

// ---------- margins and prices ----------
function orMargin(r) {
  const hasKT = orBiz === "khosa_traders" || (orBiz === "both" && orHas(r.khosa_traders));
  const biz = hasKT ? r.khosa_traders : r.pets_medic;
  const x = orPick(biz);
  const ref = orPick(r.pets_medic).summary;
  const prods = x.products.filter((p) => p.cost > 0 && p.value > 0).slice(0, 14);
  const prices = r.prices[hasKT ? "khosa_traders" : "pets_medic"];
  const B = hasKT ? "khosa_traders" : "pets_medic";
  const lv = (product, customer, s = orSide()) => ({
    kind: "lines",
    title: `${product}${customer ? " — " + customer : ""} — ${periodLabel(s)}`,
    spec: orSp(s, B, undefined, { product, customer }),
  });
  document.getElementById("orMargin").innerHTML = `
    <p class="or-lead">${escapeHtml(bizName(hasKT ? "khosa_traders" : "pets_medic"))} earned a ${explainLinkIf(orvProfit(orSide(), B, undefined, { ...x.summary, sales: x.summary.revenue, shop: x.summary.sales }, "", true), x.summary.marginPct.toFixed(1) + "%")} gross margin in ${escapeHtml(orLabel())}${hasKT && ref.revenue ? `, against ${ref.marginPct.toFixed(1)}% at the clinics` : ""}.${x.products.some((p) => p.value > 0 && !p.cost) ? " Items sold with no cost are left out (they would show 100%)." : ""}</p>
    <div class="or-g2">
      <div class="or-card"><h3>Gross margin by product, ${escapeHtml(orLabel())}</h3>${hasKT && ref.revenue ? `<div class="or-hint help">Dashed line = clinics' gross margin (${ref.marginPct.toFixed(1)}%).</div>` : ""}<div id="orChMargin"></div></div>
      <div class="or-card"><h3>Price given below the usual price (${escapeHtml(periodLabel("cur"))})</h3><div class="or-hint help">Usual = the middle price that product sold at in the period. Discounts given inside the price show up here. Click a row for the bills.</div><div class="or-scroll"><table class="or-t" id="orTbPrice"></table></div></div>
    </div>`;
  const rows = prods
    .map((p) => ({
      l: p.name.length > 26 ? p.name.slice(0, 25) + "…" : p.name,
      v: ((p.value - p.cost) / p.value) * 100,
      c: OR_C.blue,
      tip: `<b>${escapeHtml(p.name)}</b><br>Sales Rs ${reportNumber(p.value)} · ${reportNumber(p.qty)} ${escapeHtml(p.unit || "")}<br>Avg price ${reportNumber(p.value / p.qty)} vs cost ${reportNumber(p.cost / p.qty)}<br>Gross profit Rs ${reportNumber(p.value - p.cost)}<br><span style="opacity:.7">Click for every bill</span>`,
      view: lv(p.name),
    }))
    .sort((a, b) => b.v - a.v);
  rows.forEach((x) => (x.lab = x.v.toFixed(1) + "%"));
  const top = Math.max(...rows.map((x) => x.v), hasKT ? ref.marginPct : 0, 5);
  const max = Math.ceil((top * 1.15) / 20) * 20;
  if (rows.length)
    orHbars("orChMargin", rows, {
      lw: 180,
      rh: 24,
      max,
      axis: true,
      axisFmt: (v) => Math.round(v) + "%",
      click: (row) => explain(row.view),
      ref:
        hasKT && ref.revenue
          ? { v: ref.marginPct, l: `Clinics ${ref.marginPct.toFixed(1)}%` }
          : null,
    });
  else
    document.getElementById("orChMargin").innerHTML =
      '<div class="or-mut">No sales with a cost in this period.</div>';
  orTable(
    "orTbPrice",
    [
      {
        h: "Customer",
        v: (p) => p.customer,
        f: (p) =>
          `<b>${explainLinkIf(lv(p.product, p.customer, "cur"), escapeHtml(p.customer))}</b><div class="or-mut">${reportNumber(p.qty)} sold · Rs ${reportNumber(p.given)} below usual</div>`,
      },
      { h: "Product", v: (p) => p.product },
      {
        h: "Price",
        n: 1,
        v: (p) => p.price,
        f: (p) => `<span class="or-neg or-b">${reportNumber(p.price)}</span>`,
      },
      { h: "Usual", n: 1, v: (p) => p.usual },
      { h: "Cost", n: 1, v: (p) => p.cost },
    ],
    prices.low,
    { sort: null, empty: "No price more than 10% below the usual in this period." },
  );
}

// ---------- red flags ----------
function orFlags(r) {
  const all = orFlagsShown(r);
  const vis = all.filter((f) => !orSev || f.sev === orSev);
  const n = (s) => all.filter((f) => f.sev === s).length;
  document.getElementById("orFlags").innerHTML = `
    <p class="or-lead help">These are questions to put to the staff, not proof of wrongdoing. Each one needs a written answer.</p>
    <div class="or-chips">${[
      ["", `All (${all.length})`],
      ["High", `High (${n("High")})`],
      ["Medium", `Medium (${n("Medium")})`],
      ["Low", `Low (${n("Low")})`],
    ]
      .map(
        ([k, l]) =>
          `<button class="or-chip ${(orSev || "") === k ? "on" : ""}" onclick="orSev=${k ? `'${k}'` : "null"};orFlags(orData)">${l}</button>`,
      )
      .join("")}<span class="or-mut">${escapeHtml(periodLabel("cur"))}</span></div>
    <div class="or-card">${
      vis.length
        ? vis
            .map(
              (
                f,
              ) => `<div class="or-flag"><div><span class="or-pill p-${f.sev}">${f.sev}</span><div class="or-mut u-mt4">${f.business ? escapeHtml(bizName(f.business)) : "Books"}</div></div>
          <div><div class="t">${escapeHtml(f.t)}</div><div class="x">${escapeHtml(f.x)}</div><div class="x"><b>Ask for:</b> ${escapeHtml(f.ask)}</div>${f.drill ? `<div class="or-more">${explainLink({ kind: f.drill.kind, title: f.drill.kind === "day" ? `Day book ${formatDate(f.drill.spec.day)}` : f.t, spec: f.drill.spec }, `${icon("search")} Show the entries`, "xp-pill")}</div>` : ""}</div>
          <div class="r">${f.rs ? "Rs " + reportNumber(f.rs) : ""}</div></div>`,
            )
            .join("")
        : '<div class="or-mut">No flags for this filter.</div>'
    }</div>`;
}

// ---------- small chart and table helpers (SVG, no libraries) ----------
const OR_NS = "http://www.w3.org/2000/svg";
function orSvg(tag, attrs, parent) {
  const e = document.createElementNS(OR_NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
function orText(p, x, y, s, a) {
  const t = orSvg("text", Object.assign({ x, y, "font-size": 11, fill: "#666" }, a || {}), p);
  t.textContent = s;
  return t;
}
function orNiceMax(v) {
  const e = Math.pow(10, Math.floor(Math.log10(v || 1)));
  return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((x) => v / e <= x) * e;
}
function orTip(e, html) {
  let t = document.getElementById("orTip");
  if (!t) t = document.body.appendChild(makeElement('<div id="orTip" class="or-tip"></div>'));
  if (!html) return (t.style.opacity = 0);
  t.innerHTML = html;
  t.style.opacity = 1;
  t.style.left = Math.min(e.clientX + 12, innerWidth - 270) + "px";
  t.style.top = e.clientY + 12 + "px";
}
const orLegend = (items) =>
  items.length
    ? `<div class="or-legend">${items.map(([n, c]) => `<span><span class="or-dot" style="background:${c}"></span>${escapeHtml(n)}</span>`).join("")}</div>`
    : "";
// Vertical bars, grouped when there is more than one series.
function orVbars(id, cats, series, opt = {}) {
  const box = document.getElementById(id);
  if (!box) return;
  box.innerHTML = "";
  const W = box.clientWidth || 520,
    H = opt.h || 240,
    max = orNiceMax(Math.max(1, ...series.flatMap((s) => s.v)) * 1.08),
    L = orAxisWidth(max),
    R = 8,
    T = 18,
    B = 34;
  const svg = orSvg("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H }, box);
  for (let i = 0; i <= 4; i++) {
    const y = T + (H - T - B) * (1 - i / 4);
    orSvg("line", { x1: L, x2: W - R, y1: y, y2: y, stroke: "#e7e7e7" }, svg);
    orText(svg, L - 6, y + 4, orShort((max * i) / 4), { "text-anchor": "end" });
  }
  const gw = (W - L - R) / Math.max(1, cats.length),
    bw = Math.min(46, (gw * 0.72) / series.length);
  cats.forEach((c, i) => {
    const x0 = L + gw * i + (gw - bw * series.length - 2 * (series.length - 1)) / 2;
    series.forEach((s, j) => {
      const v = s.v[i] || 0,
        h = ((H - T - B) * Math.max(0, v)) / max,
        x = x0 + j * (bw + 2),
        y = T + (H - T - B) - h;
      const rect = orSvg(
        "rect",
        { x, y, width: bw, height: Math.max(h, 0.5), rx: 3, fill: s.c },
        svg,
      );
      rect.style.cursor = opt.click ? "pointer" : "default";
      rect.addEventListener("mousemove", (e) =>
        orTip(e, `<b>${escapeHtml(c)}</b><br>${escapeHtml(s.n)}: Rs ${reportNumber(v)}`),
      );
      rect.addEventListener("mouseleave", (e) => orTip(e));
      if (opt.click) rect.addEventListener("click", () => opt.click(i));
      if (series.length <= 3) {
        // a long amount beside its neighbour: a pair spreads outwards, and the text shrinks to fit
        const text = orShort(v),
          wide = text.length * 5.9,
          pair = series.length === 2 && wide > bw;
        orText(svg, pair ? (j ? x : x + bw) : x + bw / 2, y - 4, text, {
          "text-anchor": pair ? (j ? "start" : "end") : "middle",
          fill: "#191919",
          "font-size": Math.max(7.5, Math.min(10.5, (10.5 * (gw / series.length - 2)) / wide)),
        });
      }
    });
    const lab = orText(svg, L + gw * i + gw / 2, H - B + 15, c, {
      "text-anchor": "middle",
      fill: "#191919",
      "font-size": 11.5,
    });
    if (opt.click) {
      lab.style.cursor = "pointer";
      lab.addEventListener("click", () => opt.click(i));
    }
  });
}
// Horizontal bars, one value per row, colour per row; optional dashed reference line.
function orHbars(id, rows, opt = {}) {
  const box = document.getElementById(id);
  if (!box) return;
  box.innerHTML = "";
  if (!rows.length) return (box.innerHTML = '<div class="or-mut">Nothing to show.</div>');
  const W = box.clientWidth || 520,
    rh = opt.rh || 26,
    T = opt.ref ? 18 : 4,
    B = opt.axis ? 22 : 4,
    H = T + B + rows.length * rh;
  const svg = orSvg("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H }, box);
  // Labels sit left of the bars, right-aligned. Measure them so a long name never runs off the
  // left edge (owner's list, item 46): widen the label column up to 45% of the chart, and trim
  // with "…" anything still too long. The full name stays in the tooltip.
  const measure = (s) => {
    const t = orText(svg, 0, -50, s, { "font-size": 11.5 });
    const w = t.getComputedTextLength ? t.getComputedTextLength() : 0;
    t.remove();
    return w || String(s).length * 7;
  };
  const LW = Math.round(
    Math.min(W * 0.45, Math.max(opt.lw || 170, Math.max(...rows.map((r) => measure(r.l))) + 14)),
  );
  rows = rows.map((r) => {
    let l = String(r.l);
    if (measure(l) + 14 <= LW) return r;
    while (l.length > 4 && measure(l + "…") + 14 > LW) l = l.slice(0, -1);
    return {
      ...r,
      l: l.trimEnd() + "…",
      tip: r.tip || `<b>${escapeHtml(String(r.l))}</b><br>Rs ${reportNumber(r.v)}`,
    };
  });
  const max = opt.max || orNiceMax(Math.max(1, ...rows.map((r) => r.v)) * 1.35);
  const plotW = W - LW - 10;
  // full amounts need room: only 0, middle and end when the chart is narrow
  const ticks = plotW / 4 < orShort(max).length * 7 + 8 ? 2 : 1;
  if (opt.axis)
    for (let i = 0; i <= 4; i += ticks) {
      const x = LW + (plotW * i) / 4;
      orSvg("line", { x1: x, x2: x, y1: T, y2: H - B, stroke: "#eee" }, svg);
      orText(svg, x, H - 6, opt.axisFmt ? opt.axisFmt((max * i) / 4) : orShort((max * i) / 4), {
        "text-anchor": i === 4 ? "end" : "middle",
      });
    }
  if (opt.ref) {
    const x = LW + (plotW * opt.ref.v) / max;
    orSvg(
      "line",
      { x1: x, x2: x, y1: T, y2: H - B, stroke: "#666", "stroke-dasharray": "4 3" },
      svg,
    );
    orSvg(
      "line",
      { x1: x, x2: x, y1: T - 14, y2: T, stroke: "#666", "stroke-dasharray": "4 3" },
      svg,
    );
    orText(svg, x + 4, T - 5, opt.ref.l, { "font-size": 10.5, fill: "#3b4350" });
  }
  rows.forEach((r, i) => {
    const y = T + i * rh,
      w = (plotW * Math.max(r.v, 0)) / max;
    const lab = orText(svg, LW - 8, y + rh / 2 + 4, r.l, {
      "text-anchor": "end",
      fill: "#191919",
      "font-size": 11.5,
    });
    const b = orSvg(
      "rect",
      { x: LW, y: y + 4, width: Math.max(w, 1), height: rh - 8, rx: 3, fill: r.c || OR_C.blue },
      svg,
    );
    const val = orText(svg, LW + w + 5, y + rh / 2 + 4, r.lab || orShort(r.v), {
      fill: "#191919",
      "font-size": 11,
    });
    // On a narrow chart (a phone) the longest bar leaves no room for its figure: put it inside
    // the end of the bar instead of letting it run off the edge.
    const len = val.getComputedTextLength ? val.getComputedTextLength() : 0;
    if (len && LW + w + 5 + len > W - 2) {
      const inside = w > len + 10;
      val.setAttribute("x", inside ? LW + w - 5 : W - 2);
      val.setAttribute("text-anchor", "end");
      if (inside) val.setAttribute("fill", "#fff");
    }
    const tip = r.tip || `<b>${escapeHtml(r.l)}</b><br>Rs ${reportNumber(r.v)}`;
    for (const n of [b, lab]) {
      n.addEventListener("mousemove", (e) => orTip(e, tip));
      n.addEventListener("mouseleave", (e) => orTip(e));
      if (opt.click) {
        n.style.cursor = "pointer";
        n.addEventListener("click", () => opt.click(r));
      }
    }
  });
}
// Lines by day of the period, with a crosshair and a tooltip for the day under the mouse.
function orLines(id, series, opt = {}) {
  const box = document.getElementById(id);
  if (!box) return;
  box.innerHTML = "";
  const W = box.clientWidth || 520,
    H = opt.h || 230,
    max = orNiceMax(Math.max(1, ...series.flatMap((s) => s.v.map((p) => p[1]))) * 1.08),
    L = orAxisWidth(max),
    R = 10,
    T = 12,
    B = 26;
  const svg = orSvg("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H }, box);
  const n = Math.max(2, opt.n || Math.max(...series.map((s) => s.v.length)), 2);
  const X = (d) => L + ((W - L - R) * (d - 1)) / (n - 1),
    Y = (v) => T + (H - T - B) * (1 - v / max);
  const dateOf = (d) => (opt.start ? addDays(opt.start, d - 1) : null);
  const tick = (d) => {
    const t = dateOf(d);
    return t
      ? `${+t.slice(8, 10)} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+t.slice(5, 7) - 1]}`
      : String(d);
  };
  for (let i = 0; i <= 4; i++) {
    const y = Y((max * i) / 4);
    orSvg("line", { x1: L, x2: W - R, y1: y, y2: y, stroke: "#e7e7e7" }, svg);
    orText(svg, L - 6, y + 4, orShort((max * i) / 4), { "text-anchor": "end" });
  }
  const step = Math.max(1, Math.ceil((n - 1) / 6));
  for (let d = 1; d <= n; d += step)
    orText(svg, X(d), H - 8, tick(d), { "text-anchor": d === n ? "end" : "middle" });
  for (const s of series)
    if (s.v.length)
      orSvg(
        "path",
        {
          d: s.v.map((p, i) => (i ? "L" : "M") + X(p[0]) + " " + Y(p[1])).join(" "),
          fill: "none",
          stroke: s.c,
          "stroke-width": 2,
          "stroke-linejoin": "round",
        },
        svg,
      );
  const vl = orSvg(
    "line",
    { y1: T, y2: H - B, stroke: "#999", "stroke-dasharray": "3 3", opacity: 0 },
    svg,
  );
  const dots = series.map((s) =>
    orSvg("circle", { r: 4, fill: s.c, stroke: "#fff", "stroke-width": 2, opacity: 0 }, svg),
  );
  const hit = orSvg(
    "rect",
    { x: L, y: T, width: W - L - R, height: H - T - B, fill: "transparent" },
    svg,
  );
  hit.addEventListener("mousemove", (e) => {
    const rc = svg.getBoundingClientRect();
    const px = ((e.clientX - rc.left) * W) / rc.width;
    const d = Math.max(1, Math.min(n, Math.round(1 + ((px - L) / (W - L - R)) * (n - 1))));
    hit.dataset.d = d;
    vl.setAttribute("x1", X(d));
    vl.setAttribute("x2", X(d));
    vl.setAttribute("opacity", 1);
    let h = `<b>${dateOf(d) ? escapeHtml(formatDate(dateOf(d))) : "Day " + d}</b>`;
    series.forEach((s, i) => {
      const p = s.v.find((q) => q[0] === d);
      dots[i].setAttribute("opacity", p ? 1 : 0);
      if (p) {
        dots[i].setAttribute("cx", X(d));
        dots[i].setAttribute("cy", Y(p[1]));
        h += `<br><span class="or-dot" style="background:${s.c}"></span>${escapeHtml(s.n)}${p[2] && p[2] !== dateOf(d) ? ` (${escapeHtml(formatDate(p[2]))})` : ""}: Rs ${reportNumber(p[1])}`;
      }
    });
    if (opt.click) h += '<br><span style="opacity:.7">Click to open the day</span>';
    orTip(e, h);
  });
  if (opt.click) {
    hit.style.cursor = "pointer";
    hit.addEventListener("click", () => {
      const d = +hit.dataset.d;
      const p = series[series.length - 1].v.find((q) => q[0] === d);
      const day = p ? p[2] : dateOf(d);
      if (day) opt.click(day);
    });
  }
  hit.addEventListener("mouseleave", (e) => {
    vl.setAttribute("opacity", 0);
    dots.forEach((d) => d.setAttribute("opacity", 0));
    orTip(e);
  });
}
const orChange = (d, upIsBad = false) =>
  `<span class="${d === 0 ? "" : d > 0 !== upIsBad ? "or-up" : "or-down"}">${d > 0 ? "+" : ""}${reportNumber(d)}</span>`;
// A table sorted by clicking its headings. cols: { h, v(row), f?(row), n? (number) }.
function orTable(id, cols, rows, opt = {}) {
  const t = document.getElementById(id);
  if (!t) return;
  let key = opt.sort ?? null,
    dir = -1;
  const draw = () => {
    const rs = rows.slice();
    if (key != null) {
      const c = cols[key];
      rs.sort((a, b) => {
        const x = c.v(a),
          y = c.v(b);
        if (x == null) return 1;
        if (y == null) return -1;
        return (typeof x === "string" ? x.localeCompare(y) : x - y) * dir;
      });
    }
    t.innerHTML =
      `<thead><tr>${cols.map((c, i) => `<th class="${c.n ? "n" : ""}" data-i="${i}">${escapeHtml(c.h)}${key === i ? (dir < 0 ? " ▾" : " ▴") : ""}</th>`).join("")}</tr></thead><tbody>` +
      (rs.length
        ? rs
            .map(
              (r) =>
                `<tr class="${opt.rowCls ? opt.rowCls(r) : ""}">${cols.map((c) => `<td class="${c.n ? "n" : ""}">${c.f ? c.f(r) : c.n ? reportNumber(c.v(r)) : escapeHtml(c.v(r) ?? "–")}</td>`).join("")}</tr>`,
            )
            .join("")
        : `<tr><td colspan="${cols.length}" class="or-mut">${escapeHtml(opt.empty || "Nothing to show.")}</td></tr>`) +
      (opt.total
        ? `<tr class="or-b">${opt.total.map((x, i) => `<td class="${cols[i].n ? "n" : ""}">${typeof x === "number" ? reportNumber(x) : escapeHtml(x)}</td>`).join("")}</tr>`
        : "") +
      "</tbody>";
    t.querySelectorAll("th").forEach(
      (th) =>
        (th.onclick = () => {
          const i = +th.dataset.i;
          if (key === i) dir = -dir;
          else {
            key = i;
            dir = -1;
          }
          draw();
        }),
    );
  };
  draw();
}

// ---------- downloads ----------
// File name part: the period(s) shown, e.g. 2026-11-01_to_2026-11-30_vs_2026-10-01_to_2026-10-31.
const orFile = () => {
  const p = (s) => `${orData[s].from}_to_${orData[s].to}`;
  const br = orData.branch ? `${orData.branch}_` : "";
  return (
    br +
    (orView === "prev" ? p("prev") : orView === "cmp" ? `${p("cur")}_vs_${p("prev")}` : p("cur"))
  );
};
// Every section of the report as a table: { name, note, aoa: [head, ...rows] }.
// Excel puts each on its own sheet; the PDF prints them one after another.
function orSheets() {
  const r = orData;
  const out = [];
  const add = (name, aoa, note = "") => aoa.length > 1 && out.push({ name, note, aoa });
  const P = periodLabel("prev"),
    C = periodLabel("cur");
  const kt = r.khosa_traders,
    pm = r.pets_medic;
  const chg = (a, b) => (b ? Math.round(((a - b) / Math.abs(b)) * 1000) / 10 : a ? "new" : "");
  const days = (x, rr) =>
    x.summary.revenue
      ? Math.round((x.bs.receivables / x.summary.revenue) * Math.max(1, rr.daysSoFar))
      : 0;
  const line = (l, f) => [l, f(kt.prev), f(kt.cur), chg(f(kt.cur), f(kt.prev))];
  const pml = (l, f) => [l, f(pm.prev), f(pm.cur), chg(f(pm.cur), f(pm.prev))];
  add(
    "Headlines",
    [
      ["Measure", P, C, "Change %"],
      line("Khosa Traders sales", (x) => x.summary.revenue),
      line("KT bills", (x) => x.summary.salesBills),
      line("KT sold on credit", (x) => x.summary.creditGiven),
      line("KT recovered from customers", (x) => x.summary.recovered),
      line("KT collected (sales − credit + recovered)", (x) => x.collected),
      line("KT paid to suppliers & others", (x) => x.summary.supplierPaid),
      line("KT expenses", (x) => x.summary.expenses),
      line("KT paid out in all", (x) => x.paidOut),
      line("KT owed by customers at the end", (x) => x.bs.receivables),
      [
        "KT days of sales owed",
        days(kt.prev, r.prev),
        days(kt.cur, r.cur),
        chg(days(kt.cur, r.cur), days(kt.prev, r.prev)),
      ],
      line("KT we owe suppliers at the end", (x) => x.bs.payables),
      line("KT cost of what was sold", (x) => x.summary.cogs),
      line("KT gross profit", (x) => x.summary.grossProfit),
      line("KT gross margin %", (x) => x.summary.marginPct),
      line("KT net profit", (x) => x.summary.netProfit),
      line("KT cash & bank at the end", (x) => x.bs.cash),
      line("KT stock at cost at the end", (x) => x.bs.inventory),
      pml("Clinics sales", (x) => x.summary.revenue),
      pml("Clinics shop sales", (x) => x.summary.sales),
      pml("Clinics OPD (services + medicines)", (x) => x.summary.opd),
      pml("Clinics bills", (x) => x.summary.salesBills),
      pml("Clinics OPD visits", (x) => x.summary.opdVisits),
      pml("Clinics cost of what was sold", (x) => x.summary.cogs),
      pml("Clinics gross profit", (x) => x.summary.grossProfit),
      pml("Clinics gross margin %", (x) => x.summary.marginPct),
      pml("Clinics expenses", (x) => x.summary.expenses),
      pml("Clinics net profit", (x) => x.summary.netProfit),
      pml("Clinics owner's drawings (not an expense)", (x) => x.summary.drawings),
      pml("Clinics cash & bank at the end", (x) => x.bs.cash),
      pml("Clinics owed by customers at the end", (x) => x.bs.receivables),
    ],
    document.getElementById("orVerdict")?.textContent || "",
  );
  const ranges = [...new Set([...kt.prev.byCompany, ...kt.cur.byCompany].map((c) => c.company))];
  add("KT by supplier range", [
    ["Range", `${P} Rs`, `${C} Rs`, "Change %", `${C} qty`, `${C} cost`, `${C} margin %`],
    ...ranges
      .map((c) => {
        const a = kt.prev.byCompany.find((x) => x.company === c) || {},
          b = kt.cur.byCompany.find((x) => x.company === c) || {};
        return [
          c,
          a.value || 0,
          b.value || 0,
          chg(b.value || 0, a.value || 0),
          b.qty || 0,
          b.cost || 0,
          b.value && b.cost ? Math.round(((b.value - b.cost) / b.value) * 1000) / 10 : "",
        ];
      })
      .sort((x, y) => y[2] - x[2]),
  ]);
  const productKey = (p) => JSON.stringify([p.company, p.name, p.unit]);
  const previousSales = new Map(kt.prev.products.map((p) => [productKey(p), p.value]));
  const currentProducts = new Set(kt.cur.products.map(productKey));
  add("KT products", [
    [
      "Product",
      "Range",
      "Unit",
      `${C} qty`,
      `${C} sales`,
      `${C} cost`,
      "Gross profit",
      "Margin %",
      `${P} sales`,
    ],
    ...kt.cur.products.map((p) => [
      p.name,
      p.company,
      p.unit,
      p.qty,
      p.value,
      p.cost,
      p.value - p.cost,
      p.value && p.cost ? Math.round(((p.value - p.cost) / p.value) * 1000) / 10 : "",
      previousSales.get(productKey(p)) || 0,
    ]),
    ...kt.prev.products
      .filter((p) => !currentProducts.has(productKey(p)))
      .map((p) => [p.name, p.company, p.unit, 0, 0, 0, 0, "", p.value]),
  ]);
  add(
    "KT payments",
    [
      ["Payee", `${P}`, `${C}`, "Nothing ever bought from them"],
      ...[...new Set([...kt.prev.payees, ...kt.cur.payees].map((p) => p.name))].map((n) => {
        const a = kt.prev.payees.find((x) => x.name === n),
          b = kt.cur.payees.find((x) => x.name === n);
        return [
          n,
          a?.amount || 0,
          b?.amount || 0,
          (b || a).kind === "supplier" && !(b || a).hasPurchases ? "yes" : "",
        ];
      }),
    ],
    "Money paid out to suppliers and others, and expenses by head.",
  );
  add("KT suppliers", [
    ["Supplier", `Bought ${C}`, `Paid ${C}`, `We owe at the end of ${C}`],
    ...kt.cur.suppliers.map((s) => [s.name, s.bought, s.paid, s.owed]),
  ]);
  if (r.clinics.length) {
    add(
      "Clinics",
      [
        [
          "Rs",
          ...r.clinics.flatMap((c) => [
            `${c.name} ${periodShortLabel("prev")}`,
            `${c.name} ${periodShortLabel("cur")}`,
          ]),
        ],
        ...OR_PM_ROWS.map(([l, k]) => [l, ...r.clinics.flatMap((c) => [c.prev[k], c.cur[k]])]),
        ["Gross margin %", ...r.clinics.flatMap((c) => [c.prev.marginPct, c.cur.marginPct])],
        ["Bills", ...r.clinics.flatMap((c) => [c.prev.bills, c.cur.bills])],
        ["OPD visits", ...r.clinics.flatMap((c) => [c.prev.visits, c.cur.visits])],
      ],
      "Profit is from the books. Rent, salaries and electricity are expense heads by name; the rest are other expenses.",
    );
    const heads = [
      ...new Set(
        r.clinics.flatMap((c) => [
          ...Object.keys(c.cur.expenseByCat || {}),
          ...Object.keys(c.prev.expenseByCat || {}),
        ]),
      ),
    ].sort();
    add("Clinics expense heads", [
      [
        "Expense head",
        ...r.clinics.flatMap((c) => [
          `${c.name} ${periodShortLabel("prev")}`,
          `${c.name} ${periodShortLabel("cur")}`,
        ]),
      ],
      ...heads.map((h) => [
        h,
        ...r.clinics.flatMap((c) => [
          (c.prev.expenseByCat || {})[h] || 0,
          (c.cur.expenseByCat || {})[h] || 0,
        ]),
      ]),
    ]);
    if (r.showers?.branches.length)
      add(
        "Clinics showers",
        [
          ["Branch", `${C} showers`, `${C} sales`, `${C} profit`, `${C} not profit`, `${P} profit`],
          ...r.showers.branches.map((b) => [
            b.name,
            b.cur.qty,
            b.cur.amount,
            b.cur.profit,
            b.cur.amount - b.cur.profit,
            b.prev.profit,
          ]),
        ],
        `Profit = ${r.showers.pct}% of the sales (Shower markup in Settings). Net profit is not changed by it.`,
      );
    const ds = [];
    for (let d = r.cur.from; d <= r.cur.to && ds.length < 400; d = addDays(d, 1)) ds.push(d);
    add("Clinics daily", [
      ["Date", ...r.clinics.flatMap((c) => [`${c.name} shop`, `${c.name} OPD`]), "Total"],
      ...ds.map((d) => {
        const v = r.clinics.flatMap((c) => [c.daily[d]?.shop || 0, c.daily[d]?.opd || 0]);
        return [formatDate(d), ...v, v.reduce((a, b) => a + b, 0)];
      }),
    ]);
    add("Clinics items", [
      ["Branch", "Item", "Unit", `${C} qty`, `${C} sales`, `${P} sales`],
      ...r.clinics.flatMap((c) =>
        c.items.map((i) => [
          c.name,
          i.name,
          i.unit,
          i.qty,
          i.value,
          c.itemsPrev.find((x) => x.name === i.name)?.value || 0,
        ]),
      ),
    ]);
  }
  for (const biz of ["khosa_traders", "pets_medic"])
    add(`Customers ${biz === "khosa_traders" ? "KT" : "PM"}`, [
      [
        "Customer",
        "Branch",
        "Phone",
        `End of ${periodShortLabel("prev")}`,
        `End of ${periodShortLabel("cur")}`,
        `Bought ${periodShortLabel("cur")}`,
        `Paid ${periodShortLabel("prev")}`,
        `Paid ${periodShortLabel("cur")}`,
        "Cut, no receipt",
        "Returns",
        "Last paid",
        "Status",
      ],
      ...r.customers[biz].map((c) => [
        c.name,
        c.branch,
        c.phone,
        c.start,
        c.end,
        c.bought,
        c.paidBefore,
        c.paid,
        c.reducedNoReceipt,
        c.returned,
        c.lastPaid ? formatDate(c.lastPaid) : "",
        c.seg,
      ]),
    ]);
  add("Prices below usual", [
    ["Business", "Customer", "Product", "Qty", "Price", "Usual", "Cost", "Below usual Rs"],
    ...["khosa_traders", "pets_medic"].flatMap((b) =>
      r.prices[b].low.map((p) => [
        bizName(b),
        p.customer,
        p.product,
        p.qty,
        p.price,
        p.usual,
        p.cost,
        p.given,
      ]),
    ),
  ]);
  add("Price spread", [
    ["Business", "Product", "Lowest price", "Highest price", "Bills"],
    ...["khosa_traders", "pets_medic"].flatMap((b) =>
      (r.prices[b].spread || []).map((p) => [bizName(b), p.product, p.lo, p.hi, p.bills]),
    ),
  ]);
  orCheckSheets(r, add);
  add("Red flags", [
    ["Severity", "Business", "What", "Detail", "Ask for", "Rs"],
    ...r.flags.map((f) => [
      f.sev,
      f.business ? bizName(f.business) : "Books",
      f.t,
      f.x,
      f.ask,
      f.rs || "",
    ]),
  ]);
  add(
    "Sources & checks",
    [
      ["Books of", "Where", "Last entry", "Books balance (difference)"],
      ...r.sources.map((s) => [
        s.name,
        s.self
          ? "this PC"
          : !s.exportedAt
            ? "this PC"
            : `branch file made ${formatDate(s.exportedAt.slice(0, 10))} ${s.exportedAt.slice(11, 16)}`,
        s.lastEntry ? formatDate(s.lastEntry.slice(0, 10)) : "",
        s.difference,
      ]),
    ],
    "Every figure is a sum of entries in these books. A difference other than 0 means the books do not balance.",
  );
  if (r.old) {
    const history = [
      [
        "From",
        "To",
        "Sales",
        "Collected",
        "Gross profit",
        "Expenses",
        "Net profit",
        "Supplier payments",
      ],
    ];
    for (const period of [r.old.prev, r.old.cur].filter(Boolean))
      history.push([
        period.from,
        period.to,
        period.sales,
        period.recovered,
        period.grossProfit,
        period.expenses,
        period.netProfit,
        period.supplierPaid,
      ]);
    add("Retail Plus history", history, "Historical totals for both businesses combined.");
  }
  return orBiz === "both" ? out : orSheetsFor(out, orBiz);
}
// The Excel / PDF keep to the business on screen: the other business's sheets and rows go.
function orSheetsFor(out, b) {
  const kt = b === "khosa_traders";
  const otherSheet = kt ? /^(Clinics|Customers PM)/ : /^(KT |Customers KT)/;
  const otherRow = kt ? /^Clinics/ : /^(KT |Khosa Traders)/;
  const other = bizName(kt ? "pets_medic" : "khosa_traders");
  return out
    .filter((s) => !otherSheet.test(s.name))
    .map((s) => {
      if (s.name === "Headlines")
        return { ...s, aoa: s.aoa.filter((row, i) => !i || !otherRow.test(String(row[0]))) };
      // sheets with a Business column (prices, red flags): keep this business's rows
      const col = s.aoa[0].indexOf("Business");
      if (col >= 0) return { ...s, aoa: s.aoa.filter((row, i) => !i || row[col] !== other) };
      return s;
    })
    .filter((s) => s.aoa.length > 1 || s.name === "Sources & checks");
}
/** Every product sold in the period, of the business and branches shown. */
function orSoldRows(r) {
  const all = r.sold || {};
  // both: an item says whose it is, so the two businesses' sales stay apart
  const list =
    orBiz === "both"
      ? BOTH.flatMap((b) => (all[b] || []).map((x) => ({ ...x, business: b })))
      : all[orBiz] || [];
  const many = new Set(list.map((x) => x.branch)).size > 1;
  return soldRows(list.map((x) => ({ ...x, branch: many ? x.branch : "" })));
}
// Its own dates (owner, 2026-12-23): the Sales summary of any day or period. The rest of the report,
// its Excel and its PDF keep the report's period; a new period or branch starts this one again.
let osOwn = null; // { rep, from, to, rows } = the dates searched here, or null = the report's period
const osShown = () =>
  osOwn || { from: orData.cur.from, to: orData.cur.to, rows: orSoldRows(orData) };
const osPeriod = ({ from, to }) =>
  !osOwn
    ? periodLabel("cur")
    : from === to
      ? formatDate(from)
      : `${formatDate(from)} to ${formatDate(to)}`;
function osPanel(r) {
  if (osOwn?.rep !== r) osOwn = null;
  const x = osShown();
  document.getElementById("orSold").innerHTML = `<div class="pbar" id="osbar">
      <div class="fld sm"><label for="osf">From</label><input id="osf" type="date" required value="${x.from}"></div>
      <div class="fld sm"><label for="ost">To</label><input id="ost" type="date" required value="${x.to}"></div>
      ${searchBtn("osSearch()", "osgo")}
      <div class="pquick" role="group" aria-label="Quick periods">${PB_QUICK.map(([k, l]) => `<button type="button" data-q="${k}" onclick="osQuick('${k}')">${l}</button>`).join("")}</div>
      <button type="button" class="btn sm sec" id="osxls" onclick="osSave('excel')">${icon("file-earmark-spreadsheet")} Excel</button>
      <button type="button" class="btn sm sec" id="ospdf" onclick="osSave('pdf')">${icon("filetype-pdf")} PDF</button>
    </div>
    <div id="oslist"></div>`;
  osDraw();
}
function osDraw() {
  const x = osShown();
  document.getElementById("osTitle").textContent = osPeriod(x);
  document.getElementById("oslist").innerHTML = soldHtml(x.rows, stNumber);
  for (const b of document.querySelectorAll("#osbar .pquick button")) {
    const q = pbDates(b.dataset.q);
    b.classList.toggle("on", q.from === x.from && q.to === x.to);
  }
}
function osQuick(k) {
  const q = pbDates(k);
  document.getElementById("osf").value = q.from;
  document.getElementById("ost").value = q.to;
  document.getElementById("osgo").click();
}
async function osSearch() {
  const from = document.getElementById("osf").value,
    to = document.getElementById("ost").value,
    rep = orData;
  if (!from || !to || from > to) return toast("⚠ Pick a From date that is not after the To date");
  const list = await eachBusiness((business) =>
    call("soldBetween", { from, to, business, branch: rep.branch || undefined }),
  );
  const f = document.getElementById("osf");
  if (!list || rep !== orData || f?.value !== from || document.getElementById("ost").value !== to)
    return;
  const sold = {};
  for (const x of list) (sold[x.business] ||= []).push({ ...x, business: undefined });
  osOwn = { rep, from, to, rows: orSoldRows({ sold }) };
  osDraw();
}
function osSave(how) {
  const x = osShown(),
    what = `${osPeriod(x)}${orBranchTag(" · ")}`,
    file = `Sales_summary_${orBiz}_${x.from}_to_${x.to}`;
  if (how === "excel")
    return saveFile(`${file}.xlsx`, reportExcel({ sheets: [soldSheet(x.rows, what)] }));
  if (!x.rows.length) return toast("⚠ Nothing was sold in these dates");
  const doc = pdfNew(false);
  if (!doc) return;
  soldPdf(doc, x.rows, pdfHeading(doc, reportHead(), "Sales summary", [what]));
  doc.deletePage(doc.internal.getNumberOfPages()); // soldPdf leaves a new page for what follows it
  saveFile(`${file}.pdf`, pdfFinish(doc, reportHead()));
}
function orExcel() {
  if (!orData) return;
  const title = `Business report${orBranchTag()}`;
  const period = `${periodLabel("cur")} compared with ${periodLabel("prev")}`;
  const sheets = orSheets().map((sh) =>
    XLSX_STYLED.fromAoa(sh.name.slice(0, 31), sh.aoa, {
      title: `${title} — ${sh.name}`,
      subtitle: [period, sh.note].filter(Boolean).join(" · "),
      footer: `${title} · ${period}`,
    }),
  );
  sheets.unshift(soldSheet(orSoldRows(orData), periodLabel("cur")));
  if (orData.stock) sheets.push(stockSheet(orData.stock, periodLabel("cur")));
  if (orData.credit) sheets.push(creditSheet(orData.credit));
  saveFile(`Business_report_${orBiz}_${orFile()}.xlsx`, reportExcel({ sheets, financial: true }));
}
// The whole report as a printable PDF: landscape A4, every section (reportpdf.js).
function orPdf() {
  if (!orData) return;
  const doc = pdfNew(true);
  if (!doc) return;
  const r = orData;
  const range = (p, key) => `${periodLabel(key)} (${formatDate(p.from)} to ${formatDate(p.to)})`;
  let y = pdfHeading(doc, reportHead(), `Business report${orBranchTag(" · ")}`, [
    `${range(r.cur, "cur")} compared with ${range(r.prev, "prev")}`,
    `Amounts in Rs · books of ${r.sources.map((s) => s.name).join(", ")}`,
    document.getElementById("orVerdict")?.textContent,
  ]);
  y = soldPdf(doc, orSoldRows(r), y) + 5;
  const FLAG = { High: [220, 60, 61], Medium: [241, 138, 89], Low: [251, 179, 21] };
  const isNum = (v) => typeof v === "number";
  for (const sh of orSheets()) {
    const [head, ...rows] = sh.aoa;
    y = pdfSection(doc, y, sh.name, sh.name === "Headlines" ? "" : sh.note);
    y =
      pdfTable(doc, {
        y,
        head,
        body: rows.map((row) => row.map((v) => (isNum(v) ? reportNumber(v) : v))),
        right: head.flatMap((_, i) => (rows.some((row) => isNum(row[i])) ? i : [])),
        total: rows.length > 1 && PDF_TOTAL.test(String(rows[rows.length - 1][0] ?? "")),
        size: head.length > 9 ? 7 : 8,
        didParseCell: (d) => {
          const c = sh.name === "Red flags" && d.column.index === 0 && FLAG[d.cell.raw];
          if (c)
            Object.assign(d.cell.styles, {
              fillColor: c,
              textColor: d.cell.raw === "High" ? 255 : 20,
              fontStyle: "bold",
            });
        },
      }) + 10;
  }
  creditPdf(doc, r.credit, stockPdf(doc, r.stock, y));
  saveFile(`Business_report_${orBiz}_${orFile()}.pdf`, pdfFinish(doc, reportHead()));
  toast("✓ Saved the PDF report (in Downloads)", 3500);
}

const OR_CSS = `
.or{--ink:#191919;--sec:#5b6270;--line:#e6e8ec;--navy:var(--acc,#0f6e56);font:13.5px/1.45 "Segoe UI",system-ui,sans-serif;color:var(--ink)}
.or-wait{padding:30px;color:#5b6270}
.or-head{background:var(--navy);color:#fff;border-radius:12px;padding:16px 18px;display:grid;grid-template-columns:1fr auto;gap:10px 16px;align-items:center}
.or-head h1{margin:0;font-size:20px;font-weight:700}
.or-sub{color:#c9d6e8;font-size:12.5px;margin-top:2px}
.or-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
.or-tools select{border:0;border-radius:7px;padding:7px 9px;font:inherit;font-size:13px;width:auto}
.or-seg{display:inline-flex;background:rgba(255,255,255,.14);border-radius:8px;padding:3px;gap:2px}
.or-seg button{border:0;background:transparent;color:inherit;font:600 13px/1 inherit;padding:7px 13px;border-radius:6px;cursor:pointer}
.or-seg button.on{background:#fff;color:var(--navy)}
.or-sec .or-seg{background:#eef1f5;color:#3b4350}
.or-btn{border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;border-radius:7px;padding:7px 11px;font:600 12.5px inherit;cursor:pointer}
.or-btn:hover{background:rgba(255,255,255,.12)}
.or-toc{display:flex;gap:6px;flex-wrap:wrap;background:var(--navy);padding:8px 12px;margin-top:6px;border-radius:10px}
[id^="or-"]{scroll-margin-top:12px}
.or-tools2{grid-column:1/-1;justify-content:flex-start;background:rgba(255,255,255,.07);border-radius:9px;padding:6px 8px}
.or-lab{font-size:12.5px;color:#c9d6e8}
.or-sp{flex:1}
.or-tools .searchbtn{background:#fff;color:var(--navy);padding:7px 14px;font-size:13px}
.or-tools .searchbtn:hover{background:#eef3f0}
.or-tools .searchbtn.due{background:#ffc14d;color:#3a2600}
.or-dates{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;color:#c9d6e8}
.or-dates input{border:0;border-radius:7px;padding:6px 7px;font:inherit;font-size:13px;width:auto;color:#191919}
.or-more{margin-top:6px}
.or-kpi .v a.xp-a{text-decoration-color:#c5cbd4}
.or-toc a{color:#dbe5f0;text-decoration:none;font-size:12.5px;padding:4px 10px;border:1px solid rgba(255,255,255,.25);border-radius:14px}
.or-toc a:hover{background:rgba(255,255,255,.12)}
.or-kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;margin-top:14px}
.or-kpi{background:#fff;border:1px solid var(--line);border-left:4px solid;border-radius:10px;padding:10px 12px}
.or-kpi .l{font-size:12px;color:var(--sec)}
.or-kpi .v{font-size:17px;font-weight:700;margin-top:2px;font-variant-numeric:tabular-nums}
.or-kpi .d{font-size:12px;margin-top:2px;color:var(--sec)}
.or-up{color:#006c10;font-weight:600}.or-down{color:#b3261e;font-weight:600}
#orKpis{display:flex;flex-wrap:wrap}#orKpis .or-kpi{flex:1 1 max(140px,calc(100%/6 - 9px));min-width:0}
.or-old{margin-top:14px;border:1px dashed #9fb7cf;background:#f4f8fc;border-radius:12px;padding:12px 14px}
.or-oldh{display:flex;gap:12px;align-items:baseline;flex-wrap:wrap;font-size:14px}.or-oldh span{color:var(--sec);font-size:12.5px}
.or-old .or-kpis{margin-top:10px}.or-kpi.old{border-left-color:#9fb7cf}
.or-old p{font-size:12px;color:var(--sec);margin:10px 0 0;line-height:1.5}
.or-verdict{border-left:4px solid;border-radius:8px;padding:11px 14px;margin-top:14px;font-size:13.5px}
.or-verdict.bad{background:#fbebeb;border-color:#dc3c3d}.or-verdict.warn{background:#fff6e6;border-color:#fbb315}.or-verdict.good{background:#eaf6ec;border-color:#0aac23}
.or-sec{margin-top:22px}
.or-sec h2{font-size:16.5px;margin:0 0 4px;color:var(--navy)}
.or-lead{color:var(--sec);margin:2px 0 10px}
.or-card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-bottom:12px;min-width:0}
.or-card h3{font-size:13.5px;margin:0 0 6px}
.or-g2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.or-g2 .or-card{margin-bottom:0}.or-g2{margin-bottom:12px}
.or-hint{color:var(--sec);font-size:12px;margin:2px 0 6px}
.or-mut{color:#8a8f98;font-size:11.5px}
.or-sb{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.or-sb input,.or-sb select{border:1px solid var(--line);border-radius:7px;padding:6px 9px;font:inherit;font-size:13px;width:auto;min-width:180px}
.or-scroll{overflow:auto;max-height:380px}
.or-wide{overflow-x:auto}
.or-pmt td:first-child{white-space:nowrap}
.or-t{width:100%;border-collapse:collapse;font-size:12.8px;font-variant-numeric:tabular-nums}
.or-t th{position:sticky;top:0;background:#f6f7f9;color:#3b4350;font-weight:600;cursor:pointer;user-select:none}
.or-t th,.or-t td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.or-t .n{text-align:right;white-space:nowrap}
.or-t tr.or-b td,.or-b{font-weight:700}
.or-t tr.or-amber td{background:#fff6e6}.or-t tr.or-red td{background:#fbebeb}
.or-neg{color:#b3261e}
.or-legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--sec);margin:2px 0 4px}
.or-dot{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.or-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px}
.or-chip{border:1px solid var(--line);background:#fff;border-radius:14px;padding:4px 10px;font:inherit;font-size:12.5px;cursor:pointer}
.or-chip.on{background:var(--navy);color:#fff;border-color:var(--navy)}
.or-flag{display:grid;grid-template-columns:74px 1fr 110px;gap:12px;padding:10px 0;border-bottom:1px solid var(--line)}
.or-flag:last-child{border-bottom:0}
.or-flag .t{font-weight:600}.or-flag .x{color:var(--sec);font-size:12.8px;margin-top:2px}
.or-flag .r{text-align:right;font-variant-numeric:tabular-nums;font-size:12.8px}
.or-pill{display:inline-block;border-radius:10px;padding:2px 8px;font-size:11.5px;font-weight:700}
.p-High{background:#dc3c3d;color:#fff}.p-Medium{background:#f18a59;color:#111}.p-Low{background:#fbb315;color:#111}
.or-foot{color:#8a8f98;font-size:11.5px;margin-top:18px}
.or-tip{position:fixed;pointer-events:none;background:#191919;color:#fff;font-size:12px;line-height:1.45;padding:7px 9px;border-radius:7px;opacity:0;transition:opacity .08s;z-index:9999;max-width:260px}
.or svg text{font-family:inherit}
@media (max-width:1200px){.or-kpis{grid-template-columns:repeat(3,1fr)}}
@media (max-width:980px){.or-g2{grid-template-columns:1fr}.or-head{grid-template-columns:1fr}}
@media (max-width:980px){
.or-head{gap:12px}
.or-tools>.or-btn:last-child{grid-column:1/-1}
.or-tools{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px 8px;justify-content:stretch;align-items:stretch}
.or-tools>.searchbtn,.or-tools>.or-lab,.or-tools>select,.or-tools>.or-dates,.or-tools>.or-seg{grid-column:1/-1}
.or-tools>.or-lab{font-size:11.5px;text-transform:uppercase;letter-spacing:.4px;margin-top:2px}
.or-tools select{width:100%;min-width:0}
.or-dates{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:6px}
.or-dates input{width:100%;min-width:0;box-sizing:border-box}
.or-tools2{padding:10px}
.or-sp{display:none}
.or-seg{display:flex}
.or-seg button{flex:1;padding:9px 4px;font-size:12.5px;line-height:1.2}
.or-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:9px 8px}
}
@media (max-width:599px){.or-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.or-flag{grid-template-columns:1fr;gap:4px}.or-head{padding:12px}.or-head h1{font-size:17px}.or-sub{font-size:12px}.or-kpi .v{font-size:15px}}
`;
