"use strict";
/* Owner side: Reports (day-end, profit, sales, money owed, branches, Retail Plus history). */

// A page's reports in a few subjects (owner 2026-12-08: fewer tabs). Top row = subject, second
// row = the reports of that subject. A page without an entry here shows its reports in one row.
const REPORT_SUB = {
  sales: [
    ["s", "Sales", ["insights", "sales", "company", "opd"]],
    ["c", "Customers", ["custhist", "alerts"]],
    ["o", "Suppliers", ["ageing", "ledgers", "payplan", "bank"]],
  ],
};
// Off the menu (owner, 2026-12-23): no button for these. The code stays; List and ledgers still opens
// from Customers & suppliers.
const REPORT_OFF_MENU = ["ledgers", "payplan", "bank"];
ownerPages.Reports = (v) => {
  const g0 = REPORT_GROUPS.find((x) => x[2].some((t) => t[0] === rTab)) || REPORT_GROUPS[0];
  const mine = g0[2].filter((t) => !t[2] || t[2] === bizF); // this business's reports
  if (!mine.some((t) => t[0] === rTab)) rTab = mine[0][0];
  const subs = (REPORT_SUB[g0[0]] || [])
    .map(([k, l, keys]) => [k, l, mine.filter((t) => keys.includes(t[0]))])
    .filter((x) => x[2].length);
  const sub = subs.find((x) => x[2].some((t) => t[0] === rTab));
  const tabs = (sub ? sub[2] : mine).filter((t) => !REPORT_OFF_MENU.includes(t[0]));
  v.appendChild(
    makeElement(
      `<div>
          ${subs.length ? `<div class="seg groups" id="rg">${subs.map((x) => `<button class="${x === sub ? "on" : ""}" data-g="${x[0]}" onclick="rTab='${x[2][0][0]}';render()">${x[1]}</button>`).join("")}</div>` : ""}
          <div class="rtop">
          <div class="pills" id="rt"${tabs.length < 2 ? " hidden" : ""}>${tabs.map((t) => `<button class="${t[0] === rTab ? "on" : ""}" data-r="${t[0]}">${t[1]}</button>`).join("")}</div>
          <div class="rtools"><span id="rx"></span>${g0[0] === "sales" ? '<button class="btn sm sec" id="salesRefresh" onclick="refreshSalesPage(this)">Refresh</button>' : ""}</div>
          </div>
          <div id="rb"></div>
        </div>`,
    ),
  );
  const box = document.getElementById("rb");
  document.querySelectorAll("#rt button").forEach(
    (b) =>
      (b.onclick = () => {
        document.querySelectorAll("#rt button").forEach((x) => x.classList.remove("on"));
        b.classList.add("on");
        rTab = b.dataset.r;
        document.getElementById("rx").innerHTML = ""; // a report without its own bar fills it again
        reportPages[rTab](box);
      }),
  );
  reportPages[rTab](box);
};
async function refreshSalesPage(button) {
  if (!button || button.disabled) return;
  const tab = rTab;
  button.disabled = true;
  try {
    await refresh();
    if (!button.isConnected || tab !== rTab) return;
    const bar = document.querySelector("#rb .pbar[data-f]");
    if (bar) pbGo(bar);
    else if (tab === "payplan" && document.getElementById("ppb")) ppRun();
    else if (tab === "custhist") document.getElementById("chgo").click();
    else reportPages[tab](document.getElementById("rb"));
  } finally {
    button.disabled = false;
  }
}
document.addEventListener("visibilitychange", () => {
  if (
    !document.hidden &&
    !document.querySelector("#modalbg.show, #xp.on") &&
    !document.querySelector("#rb input:focus, #rb select:focus") &&
    ["sales", "opd", "company", "insights"].includes(rTab)
  )
    refreshSalesPage(document.getElementById("salesRefresh"));
});
// Reports in four groups, so the owner picks a subject first, then the report.
// [key, pill label, business it belongs to (none = both)]
const REPORT_GROUPS = [
  [
    "daily",
    "Daily",
    [
      ["dayend", "Day-end"],
      ["exc", "Exceptions"],
    ],
  ],
  [
    "sales",
    "Sales",
    [
      ["insights", "Insights & forecast"],
      ["sales", "Sales list"],
      ["custhist", "Customer history"],
      ["company", "By company", "khosa_traders"],
      ["opd", "OPD / service", "pets_medic"],
      ["ageing", "Suppliers"],
      ["ledgers", "List and ledgers"],
      ["alerts", "Collections"],
      ["payplan", "Supplier payment plan"],
      ["bank", "Bank receipts"],
    ],
  ],
  [
    "profit",
    "Statements",
    [
      ["pl", "Profit & loss"],
      ["bs", "Balance sheet"],
      ["cashflow", "Cash flow"],
      ["tb", "Trial balance"],
      ["stockval", "Stock value"],
      ["expmonth", "Expenses by month"],
    ],
  ],
];
let rTab = "dayend";
const reportPages = {};
// Account alerts (the counter bell's list) sit with the money-owed reports.
reportPages.alerts = (box) => {
  box.innerHTML = "";
  ownerPages.Alerts(box);
};
/* ---- One period bar for every report (owner 2026-12-09: same layout on every page) ----
   From / To / Search, then quick periods. The period chosen is remembered while the app is open,
   so moving from Sales to Profit & loss keeps the same dates. `range` keeps the ids each report
   reads, so the reports themselves did not change. dayBar is the same idea for one-day pages. */
let PBAR = null; // { from, to } last chosen
const PB_QUICK = [
  ["today", "Today"],
  ["yest", "Yesterday"],
  ["7", "Last 7 days"],
  ["month", "This month"],
  ["last", "Last month"],
  ["90", "Last 3 months"],
  ["year", "This year"],
];
function pbDates(k) {
  const t = today(),
    m = t.slice(0, 7);
  if (k === "today") return { from: t, to: t };
  if (k === "yest") return { from: addDays(t, -1), to: addDays(t, -1) };
  if (k === "7") return { from: addDays(t, -6), to: t };
  if (k === "last") {
    const pm = shiftMonth(m, -1);
    return { from: `${pm}-01`, to: monthEnd(pm) };
  }
  if (k === "90") return { from: addDays(t, -89), to: t };
  if (k === "year") return { from: `${t.slice(0, 4)}-01-01`, to: t };
  return { from: `${m}-01`, to: t };
}
const pbIs = (k, from, to) => {
  const d = pbDates(k);
  return d.from === from && d.to === to;
};
// o.from / o.to: this report's own starting dates when no period has been chosen yet
const range = (idF, idT, fn, o = {}) => {
  const from = PBAR?.from || o.from || monthStart(),
    to = PBAR?.to || o.to || today();
  return `<div class="pbar" data-f="${idF}" data-t="${idT}" data-fn="${fn}">
      <div class="fld sm"><label>From</label><input id="${idF}" type="date" value="${from}"></div>
      <div class="fld sm"><label>To</label><input id="${idT}" type="date" value="${to}"></div>
      ${searchBtn("pbGo(this)")}
      <div class="pquick" role="group" aria-label="Quick periods">${PB_QUICK.map(([k, l]) => `<button class="${pbIs(k, from, to) ? "on" : ""}" data-q="${k}" onclick="pbQuick(this,'${k}')">${l}</button>`).join("")}</div>
    </div>`;
};
function pbGo(elm) {
  const b = elm.closest(".pbar");
  const f = document.getElementById(b.dataset.f),
    t = document.getElementById(b.dataset.t);
  if (
    [
      "salesRun",
      "compRun",
      "opdRun",
      "bankRun",
      "cashRun",
      "vouRun",
      "excRun",
      "returnsRun",
    ].includes(b.dataset.fn)
  ) {
    for (const input of [f, t]) {
      input.required = true;
      if (!input.reportValidity()) return;
    }
  }
  if (f.value && t.value && f.value > t.value) [f.value, t.value] = [t.value, f.value];
  if (f.value && t.value) {
    PBAR = { from: f.value, to: t.value };
    if (["plRun", "cashFlowRun"].includes(b.dataset.fn)) stDay = t.value;
  }
  b.querySelectorAll(".pquick button").forEach((q) =>
    q.classList.toggle("on", pbIs(q.dataset.q, f.value, t.value)),
  );
  window[b.dataset.fn]();
}
function pbQuick(elm, k) {
  const b = elm.closest(".pbar"),
    d = pbDates(k);
  document.getElementById(b.dataset.f).value = d.from;
  document.getElementById(b.dataset.t).value = d.to;
  pbGo(elm);
}
// One day: Day before · date · Day after · Today (same as Day book).
// The date stepper: ‹ date › in one box, Search, then Today. `go(n)` is the JavaScript each button runs with
// n = -1 (day before), 1 (day after), 0 (date typed) or null (today). Shared with the Day book.
const dateStepper = (inputAttrs, go, label = "") =>
  `<div class="dstepw">${label ? `<span class="dslab">${label}</span>` : ""}<div class="dstepr"><div class="dstep">
      <button type="button" class="dsb" title="Day before" aria-label="Day before" onclick="${go(-1)}">${icon("chevron-left")}</button>
      <input type="date" ${inputAttrs} max="${today()}" aria-label="${label || "Date"}">
      <button type="button" class="dsb" title="Day after" aria-label="Day after" onclick="${go(1)}">${icon("chevron-right")}</button>
    </div>${searchBtn(go(0))}<button type="button" class="btn sec sm dtoday" onclick="${go(null)}">Today</button></div></div>`;
const dayBar = (id, fn, label = "Date", date = today()) =>
  `<div class="pbar day" data-d="${id}" data-fn="${fn}">
      ${dateStepper(`id="${id}" value="${date > today() ? today() : date}"`, (n) => `pbDay(this,${n})`, label)}
    </div>`;
function pbDay(elm, n) {
  const b = elm.closest(".pbar"),
    inp = document.getElementById(b.dataset.d);
  if (n === 0 && !inp.value) {
    inp.required = true;
    inp.reportValidity();
    return;
  }
  let d = n === null ? today() : addDays(inp.value || today(), n);
  if (d > today()) d = today();
  inp.value = d;
  window[b.dataset.fn]();
}
// Returns (owner, 2026-12-20): what customers brought back, from which day's sale, and the money
// given back. Every branch, from drill.returnsList.
let rtBranch = "";
const soldAgo = (days) =>
  days < 1 ? "same day" : days === 1 ? "1 day later" : `${days} days later`;
reportPages.returns = (box) => {
  box.innerHTML = `<div class="card">${range("rtf", "rtt", "returnsRun")}
      <label class="fld sm u-mt8"${hasBranches() ? "" : " hidden"}>Branch<select id="rtBr" onchange="rtBranch=this.value;returnsRun()"><option value="">All branches</option>${appData.meta.branches
        .filter((b) => b.business === bizF && seesBranch(b.code))
        .map(
          (b) =>
            `<option value="${escapeHtml(b.code)}"${b.code === rtBranch ? " selected" : ""}>${escapeHtml(b.name)}</option>`,
        )
        .join("")}</select></label>
      <div id="rto"></div>
    </div>`;
  returnsRun();
};
window.returnsRun = async () => {
  const from = document.getElementById("rtf").value,
    to = document.getElementById("rtt").value,
    branch = hasBranches() ? rtBranch : "";
  const all = await call("returnsList", {
    from,
    to,
    business: bizF || undefined,
    branch: branch || undefined,
  });
  const out = document.getElementById("rto");
  if (
    !out ||
    !all ||
    document.getElementById("rtf").value !== from ||
    rtBranch !== (branch || rtBranch)
  )
    return; // left the page, or other dates were picked meanwhile
  const live = all.filter((r) => !r.reversed),
    sum = (list, f) => list.reduce((a, x) => a + x[f], 0),
    older = live.filter((r) => r.days > 0),
    many = new Set(all.map((r) => r.src)).size > 1;
  const byMethod = {};
  for (const r of live) if (r.refund) byMethod[r.method] = (byMethod[r.method] || 0) + r.refund;
  const items = new Map();
  for (const l of live.flatMap((r) => r.items)) {
    const x = items.get(l.code) || { ...l, qty: 0, amount: 0 };
    x.qty += l.qty;
    x.amount += l.amount;
    items.set(l.code, x);
  }
  const top = [...items.values()].sort((a, b) => b.amount - a.amount).slice(0, 10);
  const text = (r) => r.items.map((l) => `${l.name} × ${formatQty(l.qty)}`).join(", ");
  const pay = (m) => (m === "Account" ? "Off the balance" : m);
  stReport(
    "Returns",
    [
      "Date",
      "Time",
      "Branch",
      "Customer",
      "Items",
      "Sold on",
      "Days after",
      "Amount",
      "Pay",
      "Note",
      "Entry",
    ],
    all.map((r) => [
      r.date,
      r.time,
      r.srcName,
      r.customer || "Walk-in",
      text(r),
      r.soldOn,
      r.days,
      r.reversed ? 0 : stNumber(r.total),
      pay(r.method),
      r.note + (r.reversed ? " (this return was reversed)" : ""),
      r.no,
    ]),
    `${stSub()} · ${formatDate(from)} to ${formatDate(to)}`,
  );
  const tile = (l, v, d = "") =>
    `<div class="kpi"><div class="l">${l}</div><div class="v s">${v}</div>${d ? `<div class="muted u-fs11">${d}</div>` : ""}</div>`;
  out.innerHTML = `${expBar("Returns")}
    <div class="kpi-row u-mt8" id="rtk">
      ${tile("Goods returned", stMoney(sum(live, "total")), `${live.length} return${live.length === 1 ? "" : "s"}`)}
      ${tile(
        "Money given back",
        stMoney(sum(live, "refund")),
        Object.entries(byMethod)
          .map(([m, x]) => `${escapeHtml(m)} ${stNumber(x)}`)
          .join(" · "),
      )}
      ${tile("Taken off balances", stMoney(sum(live, "total") - sum(live, "refund")))}
      ${tile("From an earlier day's sale", stMoney(sum(older, "total")), `${older.length} return${older.length === 1 ? "" : "s"}`)}
    </div>
    <p class="muted u-fs12 help">The money leaves the drawer on the day of the return, so it is in that day's cash count. The day of the sale keeps its figures.</p>
    ${top.length ? `<div class="topsold u-mt8"><b>Most returned</b>${top.map((x) => `<span class="chip">${escapeHtml(x.name)} <b>${formatQty(x.qty)} ${escapeHtml(x.unit || "PCS")}</b></span>`).join("")}</div>` : ""}
    ${
      all.length
        ? `<div class="tablewrap"><table>
        <thead><tr><th>Returned</th>${many ? "<th>Branch</th>" : ""}<th>Customer</th><th>Items</th><th>Sold on</th><th class="n">Amount</th><th>Given back by</th><th>Reason</th></tr></thead>
        <tbody>${all
          .map(
            (r) =>
              `<tr${r.reversed ? ' class="muted"' : ""}><td class="u-nowrap">${explainLink(xpEntryView({ src: r.src, table: "sale_returns", id: r.id }), formatDate(r.date))}<div class="muted u-fs11">${escapeHtml(r.time)}${r.person ? " · " + escapeHtml(r.person) : ""}</div></td>${many ? `<td>${escapeHtml(r.srcName)}</td>` : ""}<td>${escapeHtml(r.customer || "Walk-in")}</td><td>${escapeHtml(text(r))}</td><td class="u-nowrap">${explainLink(xpEntryView({ src: r.src, table: "sales", id: r.sale_id }), formatDate(r.soldOn))}<div class="u-fs11"><span class="chip${r.days > 0 ? " warn" : ""}">${soldAgo(r.days)}</span></div></td><td class="n">${stNumber(r.total)}${r.reversed ? '<div><span class="chip warn">reversed</span></div>' : ""}</td><td>${escapeHtml(pay(r.method))}</td><td>${escapeHtml(r.note)}</td></tr>`,
          )
          .join("")}</tbody></table></div>`
        : '<div class="empty">No returns in these dates.</div>'
    }`;
};

// Day-end (owner 2026-12-16): one day for all branches together, or one branch. Each branch's
// figures come from its own books (this PC + the branch copies, drill.dayEnd), like the Day book.
let deBranch = "";
reportPages.dayend = (box) => {
  // inside the Day book it opens on the Day book's day
  const shown = box.id === "dbr" ? dbDay || today() : today();
  const d = shown > today() ? today() : shown;
  box.innerHTML = `<div class="card">
      <div class="pbar day" data-d="de" data-fn="deRun">
        ${dateStepper(`id="de" value="${d}"`, (n) => `pbDay(this,${n})`, "Date")}
        <label class="fld"${hasBranches() ? "" : " hidden"}>Branch<select id="deBr" onchange="deBranch=this.value;deRun()"><option value="">All branches</option></select></label>
        <div class="flex dayact"><span id="deday" class="flex"></span><button class="btn sm" id="deperiod" onclick="counterReportModal()" title="Any dates, every branch, as PDF or Excel">${icon("file-earmark-bar-graph")} Period report</button></div>
      </div>
      <div id="deo"></div>
    </div>`;
  deRun();
};
const deSum = (list, f) => list.reduce((a, x) => a + (Number(x[f]) || 0), 0);
window.deRun = async () => {
  const d = document.getElementById("de").value;
  const [days, credit] = await Promise.all([
    call("dayEnd", { day: d, business: bizF || undefined }),
    loadCredit(d, true),
  ]);
  const all = days || [];
  const out = document.getElementById("deo"),
    sel = document.getElementById("deBr");
  if (!out || !sel || document.getElementById("de").value !== d) return; // left the page, or a newer day
  if (!hasBranches() || !all.some((b) => b.src === deBranch)) deBranch = "";
  // this PC's day: the counter shows only today, so an earlier day is reopened here
  document.getElementById("deday").innerHTML =
    isDayClosed(d) && !headOffice()
      ? `<span class="chip">${icon("lock")} Day closed</span><button class="btn sm sec" onclick="reopenDayModal('${d}')">Reopen day</button>`
      : "";
  sel.innerHTML =
    `<option value="">All branches (${all.length})</option>` +
    all
      .map(
        (b) =>
          `<option value="${escapeHtml(b.src)}"${b.src === deBranch ? " selected" : ""}>${escapeHtml(b.srcName)}</option>`,
      )
      .join("");
  const list = deBranch ? all.filter((b) => b.src === deBranch) : all;
  const many = list.length > 1 && hasBranches();
  const retail = deSum(list, "retail"),
    opd = deSum(list, "opd"),
    expT = deSum(list, "expenses"),
    revenue = deSum(list, "revenue"),
    other = deSum(list, "otherIncome"),
    gp = deSum(list, "grossProfit"),
    np = deSum(list, "netProfit"),
    cash = deSum(list, "cash");
  const payBy = {};
  list.forEach((b) =>
    Object.entries(b.payBy).forEach(([m, x]) => (payBy[m] = (payBy[m] || 0) + x)),
  );
  const where = deBranch
    ? list[0]?.srcName || deBranch
    : hasBranches()
      ? "All branches"
      : bizName(bizF);
  // every branch's rows; each row says its branch when more than one branch is shown
  const rowsOf = (key) =>
    list.flatMap((b) => (b[key] || []).map((x) => ({ ...x, _src: b.src, _srcName: b.srcName })));
  const brTag = (x) => (many ? `<span class="chip">${escapeHtml(x._srcName)}</span> ` : "");
  const rs = rowsOf("sales"),
    ov = rowsOf("opdList"),
    ex = rowsOf("expenseList"),
    cs = rowsOf("counts");
  const tagged = (x, text) => (many ? x._srcName + " · " : "") + text;
  stReport(
    "Day-end",
    ["Metric", "Amount"],
    [
      ["Retail", retail],
      ["OPD", opd],
      ["Total sales", revenue],
      ["Gross profit", gp],
      ["Other income", other],
      ["Expenses", expT],
      ["Sales less expenses", retail + opd - expT],
      ["Net profit", np],
      ["Money collected", cash],
      ...Object.entries(payBy).map(([m, x]) => ["  " + m, x]),
      ...cs.flatMap((c) => {
        const name = tagged(c, c.time + " " + c.mop + " (both businesses) ");
        return [
          [name + "expected", c.expected],
          [name + "counted", c.counted],
          [name + "difference", Math.round((c.counted - c.expected) * 100) / 100],
        ];
      }),
      ...(many ? list.map((b) => [b.srcName + " total sales", b.revenue]) : []),
    ].map(([label, value]) => [label, stNumber(value)]),
    d + " · " + where + " · " + stSub(),
  );
  // the credit customers of the branch shown, at the foot of the page, the PDF and the Excel
  const owing =
    credit && deBranch
      ? { ...credit, rows: credit.rows.filter((x) => x.src === deBranch) }
      : credit;
  _reportData["Day-end"].credit = owing;
  const sold = soldRows(
    list.flatMap((b) => (b.products || []).map((x) => ({ ...x, branch: many ? b.srcName : "" }))),
  );
  _reportData["Day-end"].sold = sold;
  _reportData["Day-end"].period = `${where} · ${formatDate(d)}`;
  const brTable = many
    ? `<div class="card">
        <h3>Branch by branch</h3>
        <div class="u-ox"><table>
          <thead>
            <tr><th>Branch</th><th class="n">Foods & Acc.</th><th class="n">OPD</th><th class="n">Expense</th><th class="n">Total Sale</th><th class="n">Profit</th><th class="n">Money collected</th><th>Day</th></tr>
          </thead>
          <tbody>${list
            .map(
              (b) =>
                `<tr><td><button class="link" data-br="${escapeHtml(b.src)}" onclick="deBranch=this.dataset.br;deRun()">${escapeHtml(b.srcName)}</button></td><td class="n">${stNumber(b.retail)}</td><td class="n">${stNumber(b.opd)}</td><td class="n">${stNumber(b.expenses)}</td><td class="n b">${stNumber(b.retail + b.opd - b.expenses)}</td><td class="n">${stNumber(b.netProfit)}</td><td class="n">${stNumber(b.cash)}</td><td>${b.noBooks ? '<span class="chip">No data yet</span>' : b.closed ? '<span class="chip ok">Closed</span>' : '<span class="chip warn">Not closed</span>'}</td></tr>`,
            )
            .join("")}
            <tr class="b"><td>All branches</td><td class="n">${stNumber(retail)}</td><td class="n">${stNumber(opd)}</td><td class="n">${stNumber(expT)}</td><td class="n">${stNumber(retail + opd - expT)}</td><td class="n">${stNumber(np)}</td><td class="n">${stNumber(cash)}</td><td></td></tr>
          </tbody>
        </table></div>
      </div>`
    : "";
  // expenses by head, from the day's expense entries (reversals net out)
  const byHead = {};
  for (const e of ex) byHead[e.cat] = (byHead[e.cat] || 0) + (Number(e.amount) || 0);
  out.innerHTML =
    expBar("Day-end") +
    (list.some((b) => b.noBooks)
      ? `<div class="empty">No data here yet from ${escapeHtml(
          list
            .filter((b) => b.noBooks)
            .map((b) => b.srcName)
            .join(", "),
        )}. It comes in by online sync (Settings → This PC → Online sync) or a branch file (Branches & group → Bring in).</div>`
      : "") +
    `<p class="muted u-m0">${escapeHtml(where)} · ${escapeHtml(formatDate(d))}</p>
    <div class="card" style="border:1px solid var(--line)">
        <table>
          <thead>
            <tr><th class="n">Retail</th><th class="n">OPD</th><th class="n">Expense</th><th class="n">Total sales</th><th class="n">Profit</th>
            </tr>
          </thead>
          <tbody>
            <tr><td class="n">${stNumber(retail)}</td><td class="n">${stNumber(opd)}</td><td class="n">${stNumber(expT)}</td><td class="n b">${stNumber(revenue)}</td><td class="n b">${stNumber(np)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="kpi-row">${[
        ["Retail", stMoney(retail)],
        ["OPD", stMoney(opd)],
        ["Gross profit", stMoney(gp)],
        ["Expenses", stMoney(expT)],
        ["Net", stMoney(np)],
        ["Money collected", stMoney(cash)],
      ]
        .map(
          (k) =>
            `<div class="kpi"><div class="l">${k[0]}</div><div class="v s">${k[1]}</div></div>`,
        )
        .join("")}</div>
      ${brTable}
      <div class="card" id="desold">${soldHtml(sold, stNumber)}</div>
      <div class="card">
        <h3>Sales and OPD by payment method</h3>
        <table>
          <tbody>${
            Object.entries(payBy)
              .filter((e) => e[1])
              .map(
                (e) => `<tr><td>${escapeHtml(e[0])}</td><td class="n">${stNumber(e[1])}</td></tr>`,
              )
              .join("") || '<tr><td class="muted">none</td></tr>'
          }</tbody>
        </table>
      </div>
    <div class="card"><h3>Expense breakdown</h3>${
      Object.entries(byHead)
        .filter((e) => e[1])
        .map(([name, value]) => stLine(escapeHtml(name), stNumber(value)))
        .join("") || '<p class="muted">No expenses</p>'
    }</div>
    ${countsCard(d, cs, brTag)}
      <div class="bs">
        <div class="card">
          <h3>Sales</h3>${
            rs.length
              ? `<table>
        <tbody>${rs
          .map(
            (s) =>
              `<tr${revStyle(s)}><td>${brTag(s)}<span class="muted">${explainLink(xpEntryView({ src: s._src, table: s.table, id: s.id }), escapeHtml(s.no))}</span> ${escapeHtml(s.customer || "Walk-in")} <span class="muted">${escapeHtml(s.mop || "")}</span>${s.isReversal || s.isReturn ? " — " + escapeHtml(s.note) : ""}${s.returned ? `<div class="retmark">${icon("arrow-return-left")} ${escapeHtml(s.returned)}</div>` : ""}</td><td class="n">${stNumber(s.total)}</td>
      </tr>`,
          )
          .join("")}</tbody>
      </table>`
              : '<div class="empty">None</div>'
          }
        </div>
        <div class="card">
          <h3>OPD</h3>${
            ov.length
              ? `<table>
        <tbody>${ov
          .map(
            (o) =>
              `<tr${revStyle(o)}><td>${brTag(o)}${explainLink(xpEntryView({ src: o._src, table: "opd", id: o.id }), escapeHtml(o.patient || "walk-in"))} <span class="muted">${escapeHtml(o.no)} ${escapeHtml(o.doctor)}</span></td><td class="n">${stNumber(o.total)}</td>
      </tr>`,
          )
          .join("")}</tbody>
      </table>`
              : '<div class="empty">None</div>'
          }
        </div>
      </div>
      <div class="card">
        <h3>Direct expense entries</h3>${
          ex.length
            ? `<table>
        <tbody>${ex
          .map(
            (e) =>
              `<tr${revStyle(e)}><td>${brTag(e)}${explainLink(xpEntryView({ src: e._src, table: "expenses", id: e.id }), escapeHtml(e.note || e.cat))} <span class="muted">${escapeHtml(e.no)} ${escapeHtml(e.cat)}</span></td><td class="n">${stNumber(e.amount)}</td>
      </tr>`,
          )
          .join("")}</tbody>
      </table>`
            : '<div class="empty">None</div>'
        }
      </div>
      ${owing ? `<div class="card" id="decredit"></div>` : ""}`;
  creditPanel(document.getElementById("decredit"), owing, deBranch);
};

// Day-close counts for one day: what staff counted vs what the books expected (one drawer for both businesses).
function countsCard(d, list, brTag = () => "") {
  if (!list.length)
    return `<div class="card">
        <h3>Day-close count</h3>
        <div class="empty">No count saved for ${escapeHtml(formatDate(d))}.</div>
      </div>`;
  return `<div class="card">
      <h3>Day-close count <span class="muted u-fs11">(both businesses — one drawer)</span></h3>
      <div class="u-ox"><table>
        <thead>
          <tr><th>Time</th><th>Method</th><th class="n">Expected</th><th class="n">Counted</th><th class="n">Difference</th><th>By</th>
          </tr>
        </thead>
        <tbody>${list
          .map((c) => {
            const df = Math.round((c.counted - c.expected) * 100) / 100;
            const time = c.id
              ? explainLink(
                  xpEntryView({ src: c._src, table: "cash_counts", id: c.id }),
                  escapeHtml(c.time),
                )
              : escapeHtml(c.time);
            return `<tr><td>${brTag(c)}${time}</td><td>${escapeHtml(c.mop)}</td><td class="n">${stNumber(c.expected)}</td><td class="n">${stNumber(c.counted)}</td><td class="n b ${df < 0 ? "neg" : ""}">${df === 0 ? '<span class="chip ok">0</span>' : (df > 0 ? "+" : "") + stNumber(df)}</td><td class="muted">${escapeHtml(c.user || "")}${c.note ? " — " + escapeHtml(c.note) : ""}</td>
        </tr>`;
          })
          .join("")}</tbody>
      </table></div>
    </div>`;
}

reportPages.pl = (box) => {
  box.innerHTML = `<div class="card">${range("pf", "pt", "plRun")}<div id="plo"></div></div>`;
  plRun();
};
window.plRun = async () => {
  const f = document.getElementById("pf").value,
    t = document.getElementById("pt").value,
    a = await stRead("plo", "accounts", { from: f, to: t });
  if (!a) return;
  const cats = Object.entries(a.expenseByCat || {}).sort((x, y) => y[1] - x[1]);
  const rows = [
    ["Retail sales", stNumber(a.retailRev)],
    ["OPD medicines", stNumber(a.opdPR)],
    ["OPD services & consultation", stNumber(a.svcRev)],
    ["Total revenue", stNumber(a.revenue)],
    ["Cost of goods sold", stNumber(-a.cogs)],
    ["Inventory adjustments", stNumber(a.adjVal)],
    ["Gross profit", stNumber(a.grossProfit)],
    ["Other income", stNumber(a.otherIncome)],
    ...cats.map(([c, x]) => ["  " + c, stNumber(-x)]),
    ["Operating expenses", stNumber(-a.expenses)],
    ["NET PROFIT", stNumber(a.netProfit)],
  ];
  stReport(
    "Profit and Loss",
    ["Line", "Amount"],
    rows,
    f + " to " + t + (bizF ? "   " + bizName(bizF) : ""),
  );
  const income = ["revenue:retail", "revenue:opd", "revenue:opd_products"];
  const gross = [...income, "cogs", "stock_adjust"];
  const breakdown = {
    "Retail sales": [income[0]],
    "OPD services": [income[1]],
    "OPD medicines": [income[2]],
    "Total revenue": income,
    "Cost of products sold": ["cogs"],
    "Inventory adjustments": ["stock_adjust"],
    "Gross profit": gross,
    "Other income (incl. discounts received)": ["revenue:other"],
    "Operating expenses": ["expense:*"],
    "NET PROFIT": [...gross, "revenue:other", "expense:*"],
  };
  const r = (l, x, c = "", accounts = breakdown[l]) =>
    `<div class="acct ${c}"><span>${stTrace(l, accounts, t, f, "cr")}</span><span class="${x < 0 ? "neg" : ""}">${stNumber(x)}</span>
      </div>`;
  document.getElementById("plo").innerHTML =
    expBar("Profit and Loss") +
    `<div style="max-width:480px">
        <div class="b">Income</div>${r("Retail sales", a.retailRev)}${r("OPD medicines", a.opdPR)}${r("OPD services", a.svcRev)}${r("Total revenue", a.revenue, "tot")}
        <div class="b u-mt8">Cost of goods sold</div>${r("Cost of products sold", -a.cogs)}${a.adjVal !== 0 ? r("Inventory adjustments", a.adjVal) : ""}${r("Gross profit", a.grossProfit, "tot")}
    ${a.otherIncome ? r("Other income (incl. discounts received)", a.otherIncome) : ""}
        <div class="b u-mt8">Expenses</div>${cats.map(([c, x]) => r(c, -x, "", ["expense:" + c])).join("")}${r("Operating expenses", -a.expenses, "tot")}${r("NET PROFIT", a.netProfit, "tot")}
        <p class="muted u-fs11 help">Money the owner took out (drawings) is not an expense; it is on the balance sheet.</p>
      </div>` +
    (bizF === "pets_medic" ? '<div id="tpmo" class="u-mt12"></div>' : "");
  // Clinics: the branch summary in the T.P.M format (was its own report) for the same dates.
  if (bizF === "pets_medic") tpmRun(f, t, "tpmo", a);
};

reportPages.bs = (box) => {
  box.innerHTML = `<div class="card">${stAsOf("bst", "bsRun")}<div id="bso"></div></div>`;
  bsRun();
};
window.bsRun = async () => {
  const to = document.getElementById("bst").value;
  const a = await stRead("bso", "accounts", { to });
  if (!a) return;
  const box = document.getElementById("bso");
  const re = a.retained;
  const moneyRows = Object.entries(a.money || {}).filter((e) => e[1]);
  const equity = a.capital - a.drawings + re;
  stReport(
    "Balance Sheet",
    ["Item", "Amount"],
    [
      ...moneyRows.map(([m, x]) => [m, stNumber(x)]),
      ["Inventory", stNumber(a.inv)],
      ["Receivable", stNumber(a.ar)],
      ["Advance to suppliers", stNumber(a.supAdv)],
      ["Salary advances to staff", stNumber(a.staffAdv)],
      ["Due from other business", stNumber(a.dueFrom)],
      ["Stock sent to other branches", stNumber(a.branchDue)],
      ["Total assets", stNumber(a.assets)],
      ["Payable", stNumber(a.ap)],
      ["Advance from customers", stNumber(a.custAdv)],
      ["Owed to staff", stNumber(a.owedStaff)],
      ["Stock received from other branches", stNumber(a.branchOwed)],
      ["Due to other business", stNumber(a.dueTo)],
      ["Opening capital", stNumber(a.capital)],
      ["Less drawings", stNumber(-a.drawings)],
      ["Retained earnings", stNumber(re)],
      ["Total liab+equity", stNumber(a.liabilities + equity)],
    ],
    "As of " + to + (bizF ? "   " + bizName(bizF) : ""),
  );
  const line = (l, x, show = true) =>
    show
      ? `<div class="acct"><span>${l}</span><span class="${x < 0 ? "neg" : ""}">${stNumber(x)}</span>
        </div>`
      : "";
  box.innerHTML =
    expBar("Balance Sheet") +
    `<div class="card">
        <div class="bs">
          <div>
            <div class="b">Assets</div>${moneyRows.map(([m, x]) => line(stTrace(m, ["money:" + m], to), x)).join("") || line("Cash", 0)}${line(stTrace("Inventory (at cost)", ["inventory"], to), a.inv)}${line("Accounts receivable", a.ar)}
      ${line("Advance paid to suppliers", a.supAdv, a.supAdv > 0)}${line("Salary advances to staff", a.staffAdv, a.staffAdv > 0)}${line(bizF ? "Owed to us by the other business" : "Between the businesses (net)", a.dueFrom, a.dueFrom > 0)}${line("Stock sent to other branches", a.branchDue, a.branchDue > 0)}
            <div class="acct tot"><span>Total assets</span><span>${stNumber(a.assets)}</span>
            </div>
          </div>
          <div>
            <div class="b">Liabilities &amp; Equity</div>${line("Accounts payable", a.ap)}${line("Advance from customers", a.custAdv, a.custAdv > 0)}${line("Owed to staff", a.owedStaff, a.owedStaff > 0)}
      ${line(bizF ? "Owed by us to the other business" : "Between the businesses (net)", a.dueTo, a.dueTo > 0)}${line("Stock received from other branches", a.branchOwed, a.branchOwed > 0)}
      ${line("Opening capital", a.capital)}${line("Less: drawings (owner took out)", -a.drawings, a.drawings !== 0)}${line(stTrace("Retained earnings", ["revenue:*", "expense:*", "stock_adjust", "cogs"], to, undefined, "cr"), re)}
            <div class="acct tot"><span>Total liab. &amp; equity</span><span>${stNumber(a.liabilities + equity)}</span>
            </div>
          </div>
        </div>
        <p class="u-mt8">${Math.abs(a.difference) < 0.005 ? `<span class="chip ok">${icon("check-lg")} Balanced</span>` : '<span class="chip danger">Off by ' + stNumber(a.difference) + "</span>"} <span class="muted u-fs11">Opening balances are set in Settings.</span></p>
      </div>`;
};

/* ---- Compare two periods (this month vs last month by default) ---- */
const METRICS = [
  ["sales", "Sales"],
  ["opd", "OPD"],
  ["otherIncome", "Other income"],
  ["revenue", "Total revenue"],
  ["grossProfit", "Gross profit"],
  ["marginPct", "Gross margin %"],
  ["expenses", "Expenses"],
  ["netProfit", "Net profit"],
  ["creditGiven", "Sold on credit"],
  ["recovered", "Recovered"],
  ["purchases", "Purchases"],
  ["supplierPaid", "Paid to suppliers"],
  ["drawings", "Owner drawings"],
  ["salesBills", "Sale bills"],
  ["opdVisits", "OPD visits"],
];
function shiftMonth(ym, n) {
  let [y, m] = ym.split("-").map(Number);
  m += n;
  while (m < 1) {
    m += 12;
    y--;
  }
  while (m > 12) {
    m -= 12;
    y++;
  }
  return `${y}-${String(m).padStart(2, "0")}`;
}
function monthEnd(ym) {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}
const percentChange = (a, b) =>
  !b ? (a ? "new" : "—") : (((a - b) / Math.abs(b)) * 100).toFixed(1) + "%";
// Month by month (with Retail Plus months): drawn at the bottom of Insights & forecast.
let trendMonths = 12,
  trendDate = "",
  trendHistory = true;
function trendCard(box) {
  box.innerHTML = `<div class="card">
      <h3>${icon("bar-chart")} Month by month</h3>
      <div class="row">
        <div class="fld sm"><label>Up to</label><input id="trt" type="date" required max="${today()}" value="${trendDate || today()}"></div>
        <div class="fld xs"><label>Months</label><input id="trn" type="number" required value="${trendMonths}" onkeydown="if(event.key==='Enter')trendRun()" min="2" max="36"></div>
        <div class="fld" style="flex:0 0 auto"><label>&nbsp;</label><label class="flex u-fs12"><input type="checkbox" id="trh" ${trendHistory ? "checked" : ""} onchange="trendRun()" class="u-w-auto"> include Retail Plus history</label>
        </div>
        <div class="fld xs u-self-end">${searchBtn("trendRun()")}
        </div>
      </div>
      <div id="tro"></div>
    </div>`;
  trendRun();
}
window.trendRun = async () => {
  const output = document.getElementById("tro");
  const date = document.getElementById("trt"),
    count = document.getElementById("trn");
  const request = Symbol();
  output.request = request;
  if (!date.reportValidity() || !count.reportValidity()) {
    output.textContent = "Select a valid date and 2 to 36 months.";
    return;
  }
  const to = (trendDate = date.value),
    months = (trendMonths = +count.value);
  trendHistory = document.getElementById("trh").checked;
  waitText(output, '<span class="waiting">Loading monthly totals…</span>');
  const res = await call("monthly", { to, months, business: bizF || undefined });
  if (!output.isConnected || output.request !== request) return;
  if (!res) {
    output.textContent = "Could not load totals. Press Search to retry.";
    return;
  }
  const history = new Map(
    (trendHistory && res.history ? res.history.months : []).map((h) => [h.month, h]),
  );
  const list = res.app.map((m) => {
    const hasData =
      m.revenue ||
      m.sales ||
      m.opd ||
      m.grossProfit ||
      m.expenses ||
      m.netProfit ||
      m.purchases ||
      m.recovered ||
      m.supplierPaid ||
      m.salesBills ||
      m.opdVisits;
    return !hasData && history.has(m.month)
      ? { ...history.get(m.month), src: "Retail Plus" }
      : { ...m, src: "This app" };
  });
  const cols = [
    ["sales", "Sales"],
    ["opd", "OPD"],
    ["grossProfit", "Gross profit"],
    ["expenses", "Expenses"],
    ["netProfit", "Net profit"],
    ["recovered", "Recovered"],
    ["purchases", "Purchases"],
    ["supplierPaid", "Supplier paid"],
  ];
  const val = (m, k) => (m[k] == null ? null : m[k]);
  stReport(
    "Monthly trend",
    ["Month", "Source", ...cols.map((c) => c[1])],
    list.map((m) => [
      m.month,
      m.src,
      ...cols.map(([k]) => (val(m, k) == null ? "" : stNumber(m[k]))),
    ]),
    `${stSub()} · ${months} months through ${formatDate(to)}`,
  );
  const max = Math.max(1, ...list.map((m) => (m.sales || 0) + (m.opd || 0)));
  const bars = list
    .map((m) => {
      const v = (m.sales || 0) + (m.opd || 0);
      return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;min-width:54px" title="${escapeHtml(m.month)}: ${stNumber(v)}">
          <div style="font-size:10px" class="muted">${formatNumber(v)}</div>
          <div style="width:70%;height:${Math.max(0, Math.round((v / max) * 140))}px;background:${m.src === "Retail Plus" ? "#9fb7cf" : "var(--brand)"};border-radius:3px 3px 0 0"></div>
          <div style="font-size:10px">${escapeHtml(m.month.slice(2))}</div>
        </div>`;
    })
    .join("");
  const hist = res.history
    ? `Retail Plus history: ${escapeHtml(res.history.sources.join(", "))}`
    : `No Retail Plus history imported yet: Settings → Retail Plus history.`;
  output.innerHTML =
    expBar("Monthly trend") +
    `<div class="card">
        <h3>Sales + OPD per month <span class="chip">grey = Retail Plus</span> <span class="chip ok">green = this app</span></h3>
        <div style="display:flex;align-items:flex-end;gap:4px;overflow-x:auto;height:200px;border-bottom:1px solid var(--line)">${bars || '<div class="empty">No months yet</div>'}</div>
      </div>
      <div class="tablewrap">
        <table>
          <thead>
            <tr><th>Month</th><th>Source</th>${cols.map((c) => `<th class="n">${c[1]}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
    ${list
      .map(
        (m, i) =>
          `<tr><td>${escapeHtml(m.month)}</td><td class="muted">${escapeHtml(m.src)}</td>${cols
            .map(([k]) => {
              const v = val(m, k),
                p = i ? val(list[i - 1], k) : null;
              const arrow =
                v != null && p != null && v !== p
                  ? v > p
                    ? ' <span class="pos">▲</span>'
                    : ' <span class="neg">▼</span>'
                  : "";
              return `<td class="n">${v == null ? '<span class="muted">—</span>' : stNumber(v) + arrow}</td>`;
            })
            .join("")}</tr>`,
      )
      .join("")}</tbody>
        </table>
      </div>
      <p class="muted u-fs11 u-mt6 help">${hist}. Retail Plus kept both businesses together, so its months are the same with either business filter. Its "expenses" come from its expense vouchers and may not match its own reports exactly.</p>`;
};

/* ---- Every voucher: cash-outs, transfers, other income, journals (office can post journals) ---- */
reportPages.vouchers = (box) => {
  box.innerHTML = `<div class="card">${range("vf", "vt", "vouRun")}
      <div class="row u-mt6"><div class="fld"><label for="vSearch">Search vouchers</label>
        <input id="vSearch" placeholder="Voucher #, user or narration" oninput="vouRun()"></div>
        <div class="fld sm"><label for="vKindFilter">Type</label><select id="vKindFilter" onchange="vouRun()"><option value="">All</option>
        ${Object.entries(VOUCHER_LABEL)
          .map(([k, l]) => `<option value="${k}">${escapeHtml(l)}</option>`)
          .join("")}</select></div></div>
      <div class="flex u-mt6"><button class="btn sm" onclick="journalModal()">+ Journal voucher</button><span class="muted u-fs11 help">For corrections the other screens can't make (write-offs, moving a balance, owner capital). Needs a narration; reversible.</span>
      </div>
      <div id="vo"></div>
    </div>`;
  vouRun();
};
window.vouRun = () => {
  const f = document.getElementById("vf").value,
    t = document.getElementById("vt").value;
  if (!f || !t || f > t) return;
  const query = document.getElementById("vSearch").value.trim().toLowerCase();
  const kind = document.getElementById("vKindFilter").value;
  const list = appData.vouchers
    .filter(
      (x) => x.date >= f && x.date <= t && (!bizF || x.business === bizF || x.toBusiness === bizF),
    )
    .filter((x) => !kind || x.kind === kind)
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time) || b.id - a.id);
  const detail = (x) =>
    x.kind === "journal"
      ? x.lines
          .map(
            (l) =>
              `${l.account}${l.party_id ? " (" + (party(l.party_id)?.name || "") + ")" : ""} ${(!!l.debit !== x.isReversal ? "Dr " : "Cr ") + stNumber(l.debit || l.credit)}`,
          )
          .join("; ") +
        " · " +
        x.note
      : voucherText(x);
  const filtered = list.filter((x) =>
    [VOUCHER_LABEL[x.kind], "#" + x.id, x.no, x.user, detail(x)]
      .join(" ")
      .toLowerCase()
      .includes(query),
  );
  stReport(
    "Vouchers",
    ["Date", "Voucher", "Business", "Detail", "Amount", "User"],
    filtered.map((x) => [
      x.date + " " + x.time,
      VOUCHER_LABEL[x.kind] + " #" + x.id + (x.isReversal ? " (reversal)" : ""),
      bizName(x.business),
      detail(x),
      stNumber(x.amount),
      x.user,
    ]),
    [stSub(), f + " to " + t, VOUCHER_LABEL[kind], query].filter(Boolean).join(" · "),
  );
  document.getElementById("vo").innerHTML =
    expBar("Vouchers") +
    (filtered.length
      ? `<div class="tablewrap">
          <table>
            <thead>
              <tr><th>Date</th><th>Voucher</th><th>Business</th><th>Detail</th><th class="n">Amount</th><th>User</th><th></th>
              </tr>
            </thead>
            <tbody>
    ${filtered
      .map(
        (
          x,
        ) => `<tr${revStyle(x)}><td>${escapeHtml(formatDate(x.date))} ${escapeHtml(x.time)}</td><td>${xpRec("vouchers", x.id, escapeHtml(VOUCHER_LABEL[x.kind] + " " + x.no))}</td><td class="muted">${escapeHtml(bizName(x.business))}</td><td class="u-fs12">${escapeHtml(detail(x))}</td><td class="n">${stNumber(x.amount)}</td><td class="muted">${escapeHtml(x.user)}</td>
      <td class="u-nowrap">${revCell("vouchers", x, VOUCHER_LABEL[x.kind])} ${x.kind === "journal" ? "" : printLink("vouchers", x)}</td>
          </tr>`,
      )
      .join("")}</tbody>
          </table>
        </div>`
      : '<div class="empty">No vouchers in this period.</div>');
};
let journalDraft = null;
function journalModal() {
  journalDraft = {
    business: bizF || "pets_medic",
    lines: [
      { account: "", party: "", debit: "", credit: "" },
      { account: "", party: "", debit: "", credit: "" },
    ],
  };
  drawJournal();
}
function journalAccounts() {
  const exp = (appData.settings.expenseCats || []).map((c) => ["expense:" + c, "Expense: " + c]);
  return [
    ["", "— account —"],
    ...["Cash", "JazzCash", "EasyPaisa", "Card", "Bank", "Safe"].map((m) => [
      "money:" + m,
      "Money: " + m,
    ]),
    ["ar", "Customer account (receivable)"],
    ["ap", "Supplier account (payable)"],
    ...exp,
    ["expense:Bad debts", "Expense: Bad debts"],
    ["revenue:other", "Other income"],
    ["capital", "Owner capital"],
    ["drawings", "Owner drawings"],
    ["interco", "Between the businesses"],
  ];
}
function drawJournal() {
  const accts = journalAccounts();
  const parties = (t) =>
    appData.parties.filter(
      (p) => p.business === journalDraft.business && (p.type === t || p.type === "both"),
    );
  const dr = journalDraft.lines.reduce((a, l) => a + (+l.debit || 0), 0),
    cr = journalDraft.lines.reduce((a, l) => a + (+l.credit || 0), 0);
  openModal(`<h3>Journal voucher</h3>
    <div class="hint help">Every journal must balance (debits = credits) and say why. Stock, sales and cost of sales cannot be touched here: use purchases, returns or stock adjustments.</div>
    <div class="row">
      <div class="fld sm"><label>Business</label><select onchange="journalDraft.business=this.value;journalDraft.lines.forEach(l=>l.party='');drawJournal()">${Object.entries(
        appData.meta.businessNames,
      )
        .map(
          ([k, n]) =>
            `<option value="${k}" ${k === journalDraft.business ? "selected" : ""}>${escapeHtml(n)}</option>`,
        )
        .join("")}</select>
      </div>
    </div>
    <table class="u-mt6">
      <thead>
        <tr><th>Account</th><th>Customer / supplier</th><th class="n">Debit</th><th class="n">Credit</th><th></th>
        </tr>
      </thead>
      <tbody>
    ${journalDraft.lines
      .map(
        (
          l,
          i,
        ) => `<tr><td><select onchange="journalDraft.lines[${i}].account=this.value;journalDraft.lines[${i}].party='';drawJournal()">${accts.map(([k, n]) => `<option value="${escapeHtml(k)}" ${k === l.account ? "selected" : ""}>${escapeHtml(n)}</option>`).join("")}</select></td>
      <td>${
        l.account === "ar" || l.account === "ap"
          ? `<select data-search onchange="journalDraft.lines[${i}].party=this.value"><option value="">—</option>${parties(
              l.account === "ar" ? "customer" : "supplier",
            )
              .map(
                (p) =>
                  `<option value="${p.id}" ${p.id == l.party ? "selected" : ""}>${escapeHtml(p.name)}</option>`,
              )
              .join("")}</select>`
          : ""
      }</td>
      <td class="n"><input type="number" min="0" step="0.01" value="${l.debit}" style="width:90px;text-align:right" oninput="journalDraft.lines[${i}].debit=this.value;journalTotals()"></td>
      <td class="n"><input type="number" min="0" step="0.01" value="${l.credit}" style="width:90px;text-align:right" oninput="journalDraft.lines[${i}].credit=this.value;journalTotals()"></td>
      <td>${journalDraft.lines.length > 2 ? `<button class="link del" onclick="journalDraft.lines.splice(${i},1);drawJournal()">${icon("x-lg")}</button>` : ""}</td>
          </tr>`,
      )
      .join("")}
        <tr><td><button class="link" onclick="journalDraft.lines.push({account:'',party:'',debit:'',credit:''});drawJournal()">+ line</button></td><td class="b">Totals</td><td id="jdr" class="n b">${stNumber(dr)}</td><td id="jcr" class="n b ${Math.abs(dr - cr) > 0.005 ? "neg" : ""}">${stNumber(cr)}</td><td></td>
        </tr>
      </tbody>
    </table>
    <div class="row u-mt6">
      <div class="fld"><label>Narration (required): what and why</label><input id="jvn" value="${escapeHtml(journalDraft.note || "")}" oninput="journalDraft.note=this.value"></div>
    </div>
    <div class="sb u-mt12"><span id="jdiff" class="${Math.abs(dr - cr) > 0.005 ? "neg" : "muted"}" style="font-size:12px">${Math.abs(dr - cr) > 0.005 ? "Not balanced: difference " + stNumber(dr - cr) : "Balanced"}</span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" id="jPost" onclick="saveJournal()">Post journal</button>
      </div>
    </div>`);
}
function journalTotals() {
  const total = (key) =>
    journalDraft.lines.reduce((sum, l) => sum + Math.round(Number(l[key]) * 100), 0);
  const dr = total("debit"),
    cr = total("credit");
  document.getElementById("jdr").textContent = stNumber(dr / 100);
  document.getElementById("jcr").textContent = stNumber(cr / 100);
  document.getElementById("jcr").classList.toggle("neg", dr !== cr);
  const hint = document.getElementById("jdiff");
  hint.className = dr === cr ? "muted" : "neg";
  hint.textContent =
    dr === cr ? "Balanced" : "Not balanced: difference " + stNumber((dr - cr) / 100);
  return dr === cr;
}
let journalPosting = false;
async function saveJournal() {
  if (journalPosting) return;
  const invalid = document.querySelector('#modal input[type="number"]:invalid');
  if (invalid) return invalid.reportValidity();
  if (!journalTotals()) return toast("Balance debits and credits before posting");
  if (journalDraft.lines.some((l) => !l.account || !!+l.debit === !!+l.credit))
    return toast("Choose an account and enter one positive debit or credit per line");
  const note = (journalDraft.note || "").trim();
  if (!note) {
    toast("Narration required");
    return;
  }
  const lines = journalDraft.lines.map((l) => ({
    account: l.account,
    party_id: l.party ? +l.party : null,
    debit: +l.debit || 0,
    credit: +l.credit || 0,
  }));
  if (lines.some((l) => (l.account === "ar" || l.account === "ap") && !l.party_id)) {
    toast("Pick the customer / supplier on each account line");
    return;
  }
  const button = document.getElementById("jPost");
  journalPosting = button.disabled = true;
  try {
    if (
      !(await call("post", "voucher", {
        kind: "journal",
        business: journalDraft.business,
        note,
        lines,
      }))
    )
      return;
    if (button.isConnected) closeModal();
    toast("✓ Journal posted");
    await refresh();
    render();
  } finally {
    journalPosting = button.disabled = false;
  }
}

/* ---- Retail Plus history: look up any old bill, customer or supplier account, or table ---- */
let hTab = "sales";
reportPages.history = (box) => {
  const h = appData.meta.history;
  if (!h) {
    box.innerHTML = `<div class="card">
        <div class="empty">No Retail Plus history yet. Bring it in with the buttons above.</div>
      </div>`;
    return;
  }
  box.innerHTML = `<div class="card">
      <div class="hint">A read-only copy of Retail Plus (exported ${escapeHtml(h.exportedAt || "?")}, bills ${escapeHtml(h.firstSale || "?")} to ${escapeHtml(h.lastSale || "?")}). It is kept beside the books and never changes them.</div>
      <div class="pills" id="ht">${[
        ["sales", "Old bills"],
        ["customer", "Customer accounts"],
        ["supplier", "Supplier accounts"],
        ["tables", "All tables"],
      ]
        .map(
          (t) => `<button data-k="${t[0]}" class="${hTab === t[0] ? "on" : ""}">${t[1]}</button>`,
        )
        .join("")}</div>
      <div id="hb"></div>
    </div>`;
  document.querySelectorAll("#ht button").forEach(
    (b) =>
      (b.onclick = () => {
        hTab = b.dataset.k;
        reportPages.history(box);
      }),
  );
  const hb = document.getElementById("hb");
  if (hTab === "sales") {
    hb.innerHTML = `<div class="row">
        <div class="fld sm"><label>From</label><input id="hf" type="date" value="${escapeHtml(h.lastSale ? h.lastSale.slice(0, 8) + "01" : monthStart())}"></div>
        <div class="fld sm"><label>To</label><input id="hto" type="date" value="${escapeHtml(h.lastSale || today())}"></div>
        <div class="fld"><label>Bill no. or customer</label><input id="hs"></div>
        <div class="fld xs u-self-end">${searchBtn("histSales()")}
        </div>
      </div>
      <div id="hr"></div>`;
    histSales();
  } else if (hTab === "tables") {
    histTables(hb);
  } else {
    hb.innerHTML = `<div class="row">
        <div class="fld"><label>Name</label><input id="hs" oninput="histParties('${hTab}')"></div>
      </div>
      <div id="hr"></div>`;
    histParties(hTab);
  }
};
const histTable = (rows, cols, click) =>
  rows.length
    ? `<div class="tablewrap" style="max-height:52vh;margin-top:6px">
        <table>
          <thead>
            <tr>${cols.map((c) => `<th${typeof rows[0][c] === "number" ? ' class="n"' : ""}>${escapeHtml(prettyKey(c))}</th>`).join("")}</tr>
          </thead>
          <tbody>
  ${rows.map((r, i) => `<tr${click ? ` style="cursor:pointer" onclick="${click(r, i)}"` : ""}>${cols.map((c) => `<td${typeof r[c] === "number" ? ' class="n"' : ""}>${cellVal(r[c])}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>
      </div>`
    : '<div class="empty">Nothing found.</div>';
window.histSales = async () => {
  const rows = await call("historyQuery", "sales", {
    from: document.getElementById("hf").value,
    to: document.getElementById("hto").value,
    search: document.getElementById("hs").value.trim(),
  });
  if (!rows) return;
  setReport(
    "Retail Plus bills",
    Object.keys(rows[0] || { bill: 1 }),
    rows.map((r) => Object.values(r)),
  );
  document.getElementById("hr").innerHTML =
    expBar("Retail Plus bills") +
    `<div class="muted u-fs12">${rows.length} bill(s), total ${money(rows.reduce((a, r) => a + (r.total || 0), 0))}. Click a bill for its items.</div>` +
    histTable(rows, Object.keys(rows[0] || {}), (r) => `histBill('${escapeHtml(r.bill)}')`);
};
window.histBill = async (id) => {
  const rows = await call("historyQuery", "invoice", { id });
  if (!rows) return;
  openModal(
    `<h3>Retail Plus bill #${escapeHtml(id)}</h3>${histTable(rows, Object.keys(rows[0] || {}))}
      <div class="sb u-mt10"><span></span><button class="btn sec" onclick="closeModal()">Close</button>
      </div>`,
  );
};
window.histParties = async (kind) => {
  const rows = await call("historyQuery", "parties", {
    kind,
    search: document.getElementById("hs")?.value.trim(),
  });
  if (!rows) return;
  document.getElementById("hr").innerHTML =
    `<div class="muted u-fs12 help">Balance as Retail Plus held it (its own ledger). Click for the full ledger.</div>` +
    histTable(
      rows,
      ["id", "name", "balance"],
      (r) =>
        `histLedger('${kind}','${escapeHtml(r.id)}','${escapeHtml(String(r.name).replace(/'/g, ""))}')`,
    );
};
window.histLedger = async (kind, id, name) => {
  const rows = await call("historyQuery", "ledger", { kind, id });
  if (!rows) return;
  setReport(
    "RP ledger " + safeName(name),
    Object.keys(rows[0] || { none: 1 }),
    rows.map((r) => Object.values(r)),
  );
  openModal(
    `<h3>Retail Plus ledger: ${escapeHtml(name)}</h3>${expBar("RP ledger " + safeName(name))}${histTable(rows, Object.keys(rows[0] || {}))}
      <div class="sb u-mt10"><span></span><button class="btn sec" onclick="closeModal()">Close</button>
      </div>`,
  );
};
// From a statement: the same account in Retail Plus, matched by name (Retail Plus has no shared ids).
async function rpAccountFor(id) {
  const p = party(id);
  if (!p) return;
  const kind = p.type === "supplier" ? "supplier" : "customer";
  const clean = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const word =
    clean(p.name)
      .split(" ")
      .sort((a, b) => b.length - a.length)[0] || p.name;
  const rows = await call("historyQuery", "parties", { kind, search: word });
  if (!rows) return;
  const exact = rows.filter((r) => clean(r.name) === clean(p.name));
  if (exact.length === 1) {
    histLedger(kind, exact[0].id, exact[0].name);
    return;
  }
  const list = (exact.length ? exact : rows).slice(0, 30);
  openModal(`<h3>Retail Plus: which account is ${escapeHtml(p.name)}?</h3>
    ${
      list.length
        ? `<table>
        <tbody>${list
          .map(
            (
              r,
            ) => `<tr><td>${escapeHtml(r.name)}</td><td class="n">${r.balance == null ? "" : formatNumber(r.balance)}</td><td><button class="link" onclick="histLedger('${kind}','${escapeHtml(r.id)}','${escapeHtml(String(r.name).replace(/'/g, ""))}')">open</button></td>
      </tr>`,
          )
          .join("")}</tbody>
      </table>`
        : '<div class="empty">No similar name in Retail Plus.</div>'
    }
    <div class="sb u-mt10"><span class="muted u-fs11 help">Matched by name. Balances are as Retail Plus held them.</span><button class="btn sec" onclick="closeModal()">Close</button>
    </div>`);
}
async function histTables(hb) {
  const list = await call("historyQuery", "tables");
  if (!list) return;
  hb.innerHTML = `<div class="row">
      <div class="fld"><label>Table</label><select id="htn">${list
        .filter((t) => t.rows)
        .map(
          (t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)} (${t.rows})</option>`,
        )
        .join("")}</select>
      </div>
      <div class="fld"><label>Search</label><input id="hts"></div>
      <div class="fld xs u-self-end"><button class="btn sm" onclick="histTableRun(0)">Show</button>
      </div>
    </div>
    <div id="hr"></div>`;
}
window.histTableRun = async (offset) => {
  const name = document.getElementById("htn").value;
  const r = await call("historyQuery", "table", {
    name,
    search: document.getElementById("hts").value.trim(),
    offset,
  });
  if (!r) return;
  setReport(
    "RP " + name,
    r.columns,
    r.rows.map((x) => r.columns.map((c) => x[c] ?? "")),
  );
  document.getElementById("hr").innerHTML =
    expBar("RP " + name) +
    `<div class="sb"><span class="muted u-fs12">${r.total} row(s); showing ${offset + 1}–${offset + r.rows.length}</span><span>${offset ? `<button class="btn sm sec" onclick="histTableRun(${offset - 200})">${icon("arrow-left")} prev</button>` : ""} ${offset + r.rows.length < r.total ? `<button class="btn sm sec" onclick="histTableRun(${offset + 200})">next →</button>` : ""}</span>
      </div>` +
    histTable(r.rows, r.columns);
};

reportPages.sales = (box) => {
  box.innerHTML = `<div class="card">${range("sf", "st", "salesRun")}
    <div class="row u-mt8">
      <div class="fld"><label>Find sale</label><input id="saleQuery" type="search" placeholder="Bill, customer, product or code" oninput="salesRun()"></div>
      <div class="fld sm"><label>Entry</label><select id="saleKind" onchange="salesRun()"><option value="">All entries</option><option value="sale">Sales</option><option value="return">Returns</option><option value="reversal">Reversals</option></select></div>
      <div class="fld sm"><label>Payment</label><select id="saleMethod" onchange="salesRun()"><option value="">All methods</option>${[
        ...new Set(
          bizRows(appData.sales)
            .map((s) => s.mop)
            .filter(Boolean),
        ),
      ]
        .map((m) => `<option>${escapeHtml(m)}</option>`)
        .join("")}</select></div>
      <button class="btn sm sec u-self-end" id="saleClear" onclick="for(const id of ['saleQuery','saleKind','saleMethod'])document.getElementById(id).value='';salesRun()">Clear</button>
    </div><div id="so"></div></div>`;
  salesRun();
};
window.salesRun = () => {
  const f = document.getElementById("sf").value,
    t = document.getElementById("st").value,
    query = document.getElementById("saleQuery").value.trim().toLowerCase(),
    kind = document.getElementById("saleKind").value,
    method = document.getElementById("saleMethod").value;
  const list = bizRows(appData.sales).filter((s) => {
    if (s.date < f || s.date > t || (method && s.mop !== method)) return false;
    if (kind && kind !== (s.isReversal ? "reversal" : s.isReturn ? "return" : "sale")) return false;
    return (
      !query ||
      [
        entryTag(s),
        "#" + s.id,
        s.isReturn ? s.returnNo : "",
        custName(s.customerId),
        s.note,
        ...s.lines.map((l) => prod(l.productId)).flatMap((p) => [p?.code, p?.name]),
      ].some((v) =>
        String(v || "")
          .toLowerCase()
          .includes(query),
      )
    );
  });
  const rev = list.reduce((a, s) => a + saleRev(s), 0),
    cog = list.reduce((a, s) => a + saleCOGS(s), 0);
  stReport(
    "Sales",
    ["Date", "Entry", "Customer", "Total", "Profit", "Pay", "Time", "Note"],
    list
      .slice()
      .reverse()
      .map((s) => [
        s.date,
        entryTag(s),
        custName(s.customerId),
        stNumber(saleRev(s)),
        stNumber(saleRev(s) - saleCOGS(s)),
        s.isReversal ? "REVERSAL" : s.mop,
        s.time,
        s.note,
      ]),
    `${stSub()} · ${f} to ${t} · ${[kind, method, query].filter(Boolean).join(" ")}   Sales ` +
      stNumber(rev) +
      "  Profit " +
      stNumber(rev - cog),
  );

  document.getElementById("so").innerHTML =
    `<div class="sb u-mt8"><b>${list.length} entries · ${formatDate(f)} – ${formatDate(t)}</b><button class="btn sm sec" onclick="document.querySelector('#rt [data-r=insights]').click()">Insights &amp; forecast</button></div>` +
    expBar("Sales") +
    `<div class="flex" style="justify-content:flex-end;gap:16px;padding:4px"><span>Sales: <b>${stMoney(rev)}</b></span><span>Profit: <b>${stMoney(rev - cog)}</b></span>
      </div>
      <div class="tablewrap">
        <table>
          <thead>
            <tr><th>Date</th><th>Entry</th><th>Customer</th><th class="n">Total</th><th class="n">Profit</th><th>Pay</th>
            </tr>
          </thead>
          <tbody>${
            list
              .slice()
              .reverse()
              .map(
                (s) =>
                  `<tr${revStyle(s)}><td>${xpDay(s.date, formatDate(s.date))} ${escapeHtml(s.time)}</td><td>${xpRec(s.table || "sales", s.id, escapeHtml(entryTag(s)))}</td><td>${escapeHtml(custName(s.customerId))}${s.isReversal || s.isReturn ? " — " + escapeHtml(s.note) : ""}${returnedMark(s)}</td><td class="n">${stNumber(saleRev(s))}</td><td class="n">${stNumber(saleRev(s) - saleCOGS(s))}</td><td>${s.isReversal ? '<span class="chip danger">reversal</span>' : escapeHtml(s.mop)}</td>
              </tr>`,
              )
              .join("") || '<tr><td colspan=6 class="empty">No sales</td></tr>'
          }</tbody>
        </table>
      </div>`;
};

reportPages.company = (box) => {
  box.innerHTML = `<div class="card">${range("cf", "ct", "compRun")}<div id="co"></div></div>`;
  compRun();
};
window.compRun = () => {
  const f = document.getElementById("cf").value,
    t = document.getElementById("ct").value;
  const map = Object.create(null);
  const add = (pid, quantity, amt) => {
    const p = prod(pid);
    const co = (p && p.company) || "(none)";
    map[co] = map[co] || { qty: 0, amt: 0 };
    map[co].qty += quantity;
    map[co].amt += amt;
  };
  bizRows(appData.sales)
    .filter((s) => s.date >= f && s.date <= t)
    .forEach((s) => netSaleLines(s).forEach((l) => add(l.productId, l.qtyBase, l.amount)));
  bizRows(appData.opd)
    .filter((o) => o.date >= f && o.date <= t)
    .forEach((o) => (o.products || []).forEach((l) => add(l.productId, l.qtyBase, l.amount)));
  const rows = Object.entries(map).sort((a, b) => b[1].amt - a[1].amt);
  const tot = rows.reduce((a, r) => a + r[1].amt, 0);
  stReport(
    "Sales by company",
    ["Company", "Qty", "Amount"],
    rows.map((r) => [r[0], formatQty(r[1].qty), stNumber(r[1].amt)]),
    f + " to " + t + "   Total " + stNumber(tot),
  );
  document.getElementById("co").innerHTML =
    expBar("Sales by company") +
    `<p class="muted u-fs11">Net sales after discounts and returns.</p>
      <div class="tablewrap">
        <table>
          <thead>
            <tr><th>Company / brand</th><th class="n">Qty</th><th class="n">Amount</th>
            </tr>
          </thead>
          <tbody>${
            rows
              .map(
                (
                  r,
                ) => `<tr><td>${escapeHtml(r[0])}</td><td class="n">${formatQty(r[1].qty)}</td><td class="n">${stNumber(r[1].amt)}</td>
      </tr>`,
              )
              .join("") || '<tr><td colspan=3 class="empty">No sales</td></tr>'
          }
            <tr class="b"><td>Total</td><td></td><td class="n">${stNumber(tot)}</td>
            </tr>
          </tbody>
        </table>
      </div>`;
};

reportPages.opd = (box) => {
  box.innerHTML = `<div class="card">${range("of", "ot2", "opdRun")}<div id="opo"></div></div>`;
  opdRun();
};
window.opdRun = () => {
  const f = document.getElementById("of").value,
    t = document.getElementById("ot2").value;
  const list = bizRows(appData.opd)
    .filter((o) => o.date >= f && o.date <= t)
    .reverse();
  const byDoc = Object.create(null),
    bySvc = Object.create(null);
  list.forEach((o) => {
    const d = o.doctor || "—";
    byDoc[d] = (byDoc[d] || 0) + opdTotal(o);
    o.services.forEach((s) => (bySvc[s.name] = (bySvc[s.name] || 0) + s.fee));
    if (opdProdRev(o)) bySvc["Medicines"] = (bySvc["Medicines"] || 0) + opdProdRev(o);
  });
  stReport(
    "OPD",
    ["Date", "Number", "Patient", "Doctor", "Services", "Pay", "Total"],
    list.map((o) => [
      o.date,
      o.no,
      o.patientName || "walk-in",
      o.doctor,
      [...o.services.map((s) => s.name), ...(o.products.length ? ["Medicines"] : [])].join(" + "),
      o.isReversal ? "REVERSAL" : o.mop,
      stNumber(opdTotal(o)),
    ]),
    f + " to " + t,
  );
  const tbl = (obj) =>
    `<table><tbody>${
      Object.entries(obj)
        .map(([d, x]) => `<tr><td>${escapeHtml(d)}</td><td class="n">${stNumber(x)}</td></tr>`)
        .join("") || '<tr><td class="muted">none</td></tr>'
    }</tbody></table>`;
  document.getElementById("opo").innerHTML =
    expBar("OPD") +
    `<div class="bs">
        <div class="card">
          <h3>By doctor</h3>${tbl(byDoc)}
        </div>
        <div class="card">
          <h3>By service</h3>${tbl(bySvc)}
        </div>
      </div>
      <div class="card">
        <h3>Visits · ${stMoney(list.reduce((sum, o) => sum + opdTotal(o), 0))}</h3>
        <div class="tablewrap">
          <table>
            <thead>
              <tr><th>Date</th><th>Patient</th><th>Doctor</th><th>Services</th><th>Pay</th><th class="n">Total</th>
              </tr>
            </thead>
            <tbody>${
              list
                .map(
                  (
                    o,
                  ) => `<tr${revStyle(o)}><td>${xpDay(o.date, formatDate(o.date))}</td><td>${xpRec("opd", o.id, escapeHtml(o.patientName || "walk-in"))} <span class="muted u-fs11">${escapeHtml(o.no)}</span></td><td>${escapeHtml(o.doctor)}</td><td>${escapeHtml(o.services.map((s) => s.name).join(" + "))}${o.products.length ? " + medicines" : ""}</td><td>${o.isReversal ? '<span class="chip danger">reversal</span>' : escapeHtml(o.mop)}</td><td class="n">${stNumber(opdTotal(o))}</td>
      </tr>`,
                )
                .join("") || '<tr><td colspan=6 class="empty">none</td></tr>'
            }</tbody>
          </table>
        </div>
      </div>`;
};

// Cash book: every money movement (all payment methods), with the balance carried in from before the period.
// Read the local ledger once per period. Changing method only filters that snapshot.
function cashBookCard(box) {
  box.innerHTML = `<div class="card">${range("kf2", "kt2", "cashRun")}
    <div class="row u-mt6"><div class="fld sm"><label for="km">Method</label>
      <select id="km" disabled onchange="cashDraw()"><option value="">All</option></select>
    </div><span class="muted">${escapeHtml(placeName())} · Ledger order</span></div>
    <div id="ko"></div></div>`;
  cashRun();
}
window.cashRun = async () => {
  const from = document.getElementById("kf2").value,
    to = document.getElementById("kt2").value;
  const out = document.getElementById("ko"),
    sel = document.getElementById("km");
  sel.disabled = true;
  const data = await stRead("ko", "dayBook", { view: "cash", from, to, business: bizF });
  if (!data) return;
  if (!data.rows || !data.opening) {
    out.textContent = "Cash book unavailable. Update the server and refresh.";
    return;
  }
  const method = sel.value;
  sel.replaceChildren(new Option("All", ""));
  const methods = new Set([
    ...moneyModes(),
    "Bank",
    "Safe",
    ...data.opening.map((x) => x.method),
    ...data.rows.map((x) => x.method),
  ]);
  for (const m of methods) sel.add(new Option(m, m));
  sel.value = methods.has(method) ? method : "";
  sel.disabled = false;
  out.snapshot = { ...data, from, to };
  cashDraw();
};
function cashDraw() {
  const out = document.getElementById("ko");
  if (!out.request || !out.snapshot) return;
  const { opening, rows, from, to } = out.snapshot;
  const method = document.getElementById("km").value;
  const matches = (x) => !method || x.method === method;
  const start = opening.filter(matches).reduce((sum, x) => sum + x.balance, 0);
  let cin = 0,
    cout = 0;
  const data = rows.filter(matches).map((x) => {
    cin += x.debit;
    cout += x.credit;
    return [
      x.datetime.slice(0, 16),
      [x.what, x.party].filter(Boolean).join(" · "),
      x.method,
      x.debit || "",
      x.credit || "",
      Math.round((start + cin - cout) * 100) / 100,
      x,
    ];
  });
  const end = Math.round((start + cin - cout) * 100) / 100;
  const head = ["Date and time", "Detail", "Method", "In", "Out", "Balance"];
  stReport(
    "Cash book",
    head,
    [
      ["", "Brought forward", "", "", "", start],
      ...data.map((r) => r.slice(0, 6)),
      ["", "Closing balance", "", stNumber(cin), stNumber(cout), end],
    ],
    [stSub(), from + " to " + to, method || "All methods"].join(" · "),
  );
  out.innerHTML =
    expBar("Cash book") +
    `<div class="flex" style="justify-content:flex-end;gap:16px;padding:4px;flex-wrap:wrap">
      <span>Brought forward <b>${stMoney(start)}</b></span><span>In <b>${stMoney(cin)}</b></span>
      <span>Out <b>${stMoney(cout)}</b></span><span>Balance <b>${stMoney(end)}</b></span></div>
      <div class="tablewrap"><table><thead><tr>${head.map((h, i) => `<th class="${i > 2 ? "n" : ""}">${h}</th>`).join("")}</tr></thead>
      <tbody>${
        data
          .map(
            ([dt, label, m, debit, credit, balance, x]) =>
              `<tr${revStyle({ isReversal: x.reversal })}><td>${xpDay(dt.slice(0, 10), formatDate(dt.slice(0, 10)))} ${dt.slice(11)}</td>
          <td>${xpRec(x.table, x.id, escapeHtml(label))}</td><td>${escapeHtml(m)}</td>
          <td class="n pos">${debit ? stNumber(debit) : ""}</td><td class="n neg">${credit ? stNumber(credit) : ""}</td>
          <td class="n">${stNumber(balance)}</td></tr>`,
          )
          .join("") || '<tr><td colspan="6" class="empty">No movements</td></tr>'
      }</tbody></table></div>`;
}

// Clinics branch summary in the T.P.M format, drawn under Profit & loss for the same dates.
window.tpmRun = (f, t, outId, a) => {
  const retail = a.retailRev,
    opd = a.svcRev + a.opdPR;
  const fixed = [...new Set((appData.settings.fixedCats || []).filter(Boolean))];
  const fixedBreak = Object.fromEntries(fixed.map((name) => [name, 0]));
  let dailyExp = 0;
  for (const [category, amount] of Object.entries(a.expenseByCat)) {
    const head = fixed.find((name) => category.toLowerCase().includes(name.toLowerCase()));
    if (head) fixedBreak[head] += amount;
    else dailyExp += amount;
  }
  const supPay = a.supplierPaid;
  const totalSale = retail + opd - a.expenses;
  const rows = [
    ["OPD Sale", stNumber(opd)],
    ["Food & Acc. Sale", stNumber(retail)],
    ["Daily Expense", stNumber(dailyExp)],
    ...fixed.map((fc) => [fc, stNumber(fixedBreak[fc])]),
    ["Supplier Payment", stNumber(supPay)],
    ["Cash & wallets in hand", stNumber(a.cash)],
    ["Total Branch Sale", stNumber(totalSale)],
    ["Over All Profit", stNumber(a.netProfit)],
  ];
  stReport(
    "Monthly T.P.M",
    ["Head", "Amount"],
    rows,
    placeName() + "   " + f + " to " + t + (bizF ? "   " + bizName(bizF) : ""),
  );
  const out = document.getElementById(outId);
  if (!out) return;
  out.innerHTML =
    expBar("Monthly T.P.M") +
    `<div class="card">
        <h3>${escapeHtml(placeName())} — T.P.M summary · ${formatDate(f)} to ${formatDate(t)}</h3>
        <table>
          <tbody>${rows
            .map(
              (r) => `<tr><td>${escapeHtml(r[0])}</td><td class="n b">${r[1]}</td>
      </tr>`,
            )
            .join("")}</tbody>
        </table>
        <p class="muted u-fs11 u-mt8 help">Fixed heads (Rent/Salaries/Electricity) are split out from Daily Expense by category — set which are "fixed" in Settings.</p>
      </div>`;
};

reportPages.exc = (box) => {
  box.innerHTML = `<div class="card">
      <div class="hint help">Things the owner should look at. Empty checks pass ${icon("check-lg")}. Date range applies to dated checks (sales below cost, adjustments, corrections, back-dated entries, cash counts); stock and balance checks are as of now.</div>
      ${range("xf", "xt", "excRun", { from: appData.meta.cutoff || monthStart(), go: "Check" })}
      <div id="xo"></div>
    </div>
    <div id="xdh"></div>`;
  excRun();
  loadDayHealth();
};
function loadDayHealth() {
  const b = document.getElementById("xdh");
  const request = (b.request = Symbol());
  // product list / days to tidy (was the "Data health" card on Home)
  dataHealthCard().then((c) => {
    if (b.isConnected && b.request === request && c) b.replaceChildren(c);
  });
}
function dayCheckOpen(id) {
  const section = document.getElementById(id);
  if (section.tagName === "DETAILS") section.open = true;
  section.scrollIntoView({ block: "center" });
}
const prettyKey = (k) => k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const cellVal = (v) => (typeof v === "number" ? stNumber(v, 6) : escapeHtml(v ?? ""));
const EXC_ROWS = 100; // drawn per check; thousands of rows made the page slow (Excel has them all)
window.excRun = async () => {
  const f = document.getElementById("xf").value,
    t = document.getElementById("xt").value;
  const output = document.getElementById("xo");
  const request = Symbol();
  output.request = request;
  waitText(output, '<p class="muted waiting">Checking entries…</p>');
  const list = await call("exceptions", { from: f, to: t, business: bizF || undefined });
  if (!output.isConnected || output.request !== request) return;
  if (!list) {
    output.textContent = "Could not load checks. Use Refresh to retry.";
    return;
  }
  const bad = list.filter((x) => x.rows.length);
  const flat = list.filter((x) => !x.rows.length).map((x) => [x.title, "Passed"]);
  bad.forEach((x) =>
    x.rows.forEach((r) =>
      flat.push([
        x.title,
        Object.entries(r)
          .map(([k, v]) => `${prettyKey(k)}: ${typeof v === "number" ? stNumber(v, 6) : (v ?? "")}`)
          .join("; "),
      ]),
    ),
  );
  stReport(
    "Exceptions",
    ["Check", "Detail"],
    flat,
    f + " to " + t + (bizF ? "   " + bizName(bizF) : ""),
  );
  output.innerHTML =
    expBar("Exceptions") +
    `<div class="flex" style="flex-wrap:wrap;margin:6px 0">${list.map((x) => `<button type="button" onclick="dayCheckOpen('exc_${x.key}')" class="chip ${x.rows.length ? "danger" : "ok"}" style="text-decoration:none;margin:2px">${escapeHtml(x.title)}: ${x.rows.length || icon("check-lg")}</button>`).join("")}</div>` +
    bad
      .map((x) => {
        const cols = Object.keys(x.rows[0]);
        return `<div class="card" id="exc_${x.key}" style="border:1px solid var(--line)">
            <div class="sb">
              <h3 class="u-m0">${escapeHtml(x.title)} <span class="chip danger">${x.rows.length}</span></h3>
            </div>
            <p class="muted" style="font-size:11px;margin:2px 0 6px">${escapeHtml(x.why)}</p>
            <div class="tablewrap" style="max-height:32vh">
              <table>
                <thead>
                  <tr>${cols.map((c) => `<th${typeof x.rows[0][c] === "number" ? ' class="n"' : ""}>${escapeHtml(prettyKey(c))}</th>`).join("")}</tr>
                </thead>
                <tbody>${x.rows
                  .slice(0, EXC_ROWS)
                  .map(
                    (r) =>
                      `<tr>${cols.map((c) => `<td${typeof r[c] === "number" ? ' class="n"' : ""}>${cellVal(r[c])}</td>`).join("")}</tr>`,
                  )
                  .join("")}</tbody>
              </table>
            </div>
            ${x.rows.length > EXC_ROWS ? `<p class="muted u-fs11">The first ${EXC_ROWS} of ${x.rows.length}. Excel has every row.</p>` : ""}
          </div>`;
      })
      .join("") +
    list
      .filter((x) => !x.rows.length)
      .map(
        (x) =>
          `<details id="exc_${x.key}" class="u-mt6"><summary>${escapeHtml(x.title)} · Passed</summary><p class="muted">${escapeHtml(x.why)}</p></details>`,
      )
      .join("") +
    (bad.length ? "" : `<div class="empty">All checks pass ${icon("check-lg")}</div>`);
};

// Party statement (Retail Plus "ledger"): brought forward, every entry, running balance.
async function productLedgerModal(id, from = "", to = "") {
  const L = await call("productLedger", id, { from: from || undefined, to: to || undefined });
  if (!L) return;
  stReport(
    "Stock card " + safeName(L.product.name),
    ["Date", "Entry", "In", "Out", "Cost", "Balance"],
    [
      ["", "Brought forward", "", "", "", stNumber(L.broughtForward, 9)],
      ...L.rows.map((r) => [
        r.datetime.slice(0, 16),
        r.ref,
        r.qtyIn ? stNumber(r.qtyIn, 9) : "",
        r.qtyOut ? stNumber(r.qtyOut, 9) : "",
        r.cost,
        stNumber(r.balance, 9),
      ]),
    ],
    `${L.product.code}   ${from || "start"} to ${to || today()}   On hand ${stNumber(L.balance, 9)}`,
  );
  openModal(`<h3>Stock card — ${escapeHtml(L.product.name)}</h3>
    <p class="muted u-fs12">${escapeHtml(L.product.code)} · ${escapeHtml(L.product.unit || "")} · current average cost ${stNumber(L.product.cost)} · ${escapeHtml(placeName())}</p>
    <div class="row">
      <div class="fld sm"><label>From</label><input id="slf" type="date" value="${from}"></div>
      <div class="fld sm"><label>To</label><input id="slt" type="date" value="${to}"></div>
      <div class="fld xs u-self-end">${searchBtn(`productLedgerModal(${id},document.getElementById('slf').value,document.getElementById('slt').value)`)}
      </div>
      <div class="fld u-self-end">${expBar("Stock card " + safeName(L.product.name))}</div>
    </div>
    <div class="tablewrap" style="max-height:50vh;margin-top:6px">
      <table>
        <thead>
          <tr><th>Date</th><th>Entry</th><th class="n">In</th><th class="n">Out</th><th class="n">Cost</th><th class="n">Balance</th>
          </tr>
        </thead>
        <tbody>
          <tr class="muted"><td></td><td>Brought forward</td><td></td><td></td><td></td><td class="n">${stNumber(L.broughtForward, 9)}</td>
          </tr>${L.rows
            .map(
              (
                r,
              ) => `<tr${r.reversal ? ' style="color:var(--danger)"' : ""}><td>${escapeHtml(r.datetime.slice(0, 16))}</td><td>${escapeHtml(r.ref)}</td><td class="n pos">${r.qtyIn ? stNumber(r.qtyIn, 9) : ""}</td><td class="n neg">${r.qtyOut ? stNumber(r.qtyOut, 9) : ""}</td><td class="n muted">${stNumber(r.cost)}</td><td class="n b">${stNumber(r.balance, 9)}</td>
      </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>
    <div class="sb u-mt10"><span class="b">On hand: ${stNumber(L.balance, 9)}</span><button class="btn sec" onclick="closeModal()">Close</button>
    </div>`);
}

/* ---- Reports: ageing of what customers owe (and what we owe suppliers) ---- */
let ageSide = "ar";
// Who owes / we owe on any date (owner 2026-12-10): a "Balances as on" date with quick picks,
// every account (zero and advance too) in the Excel/PDF, and one workbook with every statement.
// Before the cut-off, customers come from the old Retail Plus books; suppliers have no figure.
let agDate = "";
const monthEndBack = (n) => {
  const d = new Date(today() + "T00:00:00");
  d.setDate(1);
  d.setMonth(d.getMonth() - (n - 1));
  d.setDate(0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const AG_QUICK = () => [
  ["Today", today()],
  ["End of last month", monthEndBack(1)],
  ["End of the month before", monthEndBack(2)],
  ["End of last year", `${Number(today().slice(0, 4)) - 1}-12-31`],
];
const AG_BUCKETS = [
  ["d0_30", "0–30 days"],
  ["d31_60", "31–60"],
  ["d61_90", "61–90"],
  ["d90_plus", "Over 90"],
];
const agWords = () =>
  ageSide === "ar"
    ? {
        who: "Customer",
        whose: "Customer balances",
        up: "Billed",
        down: "Received",
        last: "Last bill",
      }
    : { who: "Supplier", whose: "Supplier balances", up: "Bought", down: "Paid", last: "Last PO" };
function agPick(day) {
  if (!day) return document.getElementById("agd").reportValidity();
  agDate = day > today() ? today() : day;
  document.getElementById("agd").value = agDate;
  document
    .querySelectorAll("#agbar [data-day]")
    .forEach((b) => b.classList.toggle("on", b.dataset.day === agDate));
  return agRun();
}
/** The date and the balances under it: Suppliers, and Customers when nobody is chosen (chList). */
function agBar() {
  if (!agDate || agDate > today()) agDate = today();
  return `<div class="pbar day" id="agbar">
      <div class="fld sm"><label>Balances as on</label><input id="agd" type="date" value="${agDate}" max="${today()}" required></div>
      ${searchBtn("agPick(document.getElementById('agd').value)")}
      ${AG_QUICK()
        .map(
          ([l, d]) =>
            `<button class="btn sec sm ${d === agDate ? "on" : ""}" data-day="${d}" onclick="agPick('${d}')">${l}</button>`,
        )
        .join("")}
    </div>
    <div id="ago"><div class="empty waiting">Working out the balances…</div></div>`;
}
const agAddButton = () =>
  `<button class="btn" id="agnew" onclick="profileModal(null, { type: ageSide === 'ar' ? 'customer' : 'supplier', business: bizF })">${icon("plus-lg")} Add ${ageSide === "ar" ? "customer" : "supplier"}</button>`;
// Suppliers (owner, 2026-12-23; was "Money owed"): add one, every balance, every ledger.
// The customers' balances are on the Customers tab.
reportPages.ageing = (box) => {
  ageSide = "ap";
  box.innerHTML = `<div class="card"><div class="sb"><h3 class="u-m0">${icon("truck")} Suppliers of ${escapeHtml(bizName(bizF))}</h3>${agAddButton()}</div>
     ${agBar()}</div>`;
  return agRun();
};
/* Customers ticked in the list that opens under "Customer" (owner, 2026-12-23): the balances below are
   then only theirs, with one file or printout of their ledgers. agPicked holds their chKey. */
const agPicked = new Set();
let agChosen = []; // the rows of the ticked customers, as on the day shown
function agDrop(key) {
  if (key) agPicked.delete(key);
  else agPicked.clear();
  document.getElementById("chc").value = ""; // the box says how many are ticked
  return agRun();
}
function agPickedBar(rows) {
  const save = (how, i, l) =>
    `<button type="button" class="btn sm" onclick="agSavePicked('${how}',this)">${icon(i)} ${l}</button>`;
  return `<div class="ldbar" id="agpicked"><div class="ldset"><b>${rows.length} selected</b>
    ${rows.map((r) => `<span class="agchip">${escapeHtml(r.name)}<button type="button" aria-label="Take out ${escapeHtml(r.name)}" onclick="agDrop('${escapeHtml(chKey(r))}')">${icon("x-lg")}</button></span>`).join("")}</div>
    <div class="ldset"><b>Their ledgers</b>${save("print", "printer", "Print")}${save("pdf", "filetype-pdf", "PDF")}${save("excel", "file-earmark-spreadsheet", "Excel")}<button type="button" class="btn sm sec" onclick="agDrop()">Show all customers</button></div></div>`;
}
async function agSavePicked(how, button) {
  const rows = agChosen;
  const who = rows.length === 1 ? rows[0].name : `${rows.length} customers`;
  button.disabled = true;
  try {
    await ldBooks(
      rows.map((r) => ({ src: r.src, id: r.party_id })),
      { side: "ar", from: "", to: agDate },
      how,
      `${safeName(bizName(bizF))} Ledger ${safeName(who)} ${agDate}`,
    );
  } finally {
    button.disabled = false;
  }
}
async function agRun() {
  const out = document.getElementById("ago");
  const request = (out.request = Symbol());
  let R = await call("balancesAsOf", {
    side: ageSide,
    business: bizF || undefined,
    asOf: agDate,
  });
  if (!out.isConnected || out.request !== request) return;
  if (!R) {
    out.textContent = "Unable to load balances. Refresh to retry.";
    return;
  }
  const W = agWords();
  if (R.source === "none") {
    out.innerHTML = `<div class="hint" id="agnone">${escapeHtml(R.message)}</div>`;
    return;
  }
  const picked = ageSide === "ar" && agPicked.size > 0;
  if (picked) {
    agChosen = R.rows.filter((r) => agPicked.has(chKey(r)));
    const sum = (sign) => agChosen.reduce((a, r) => a + Math.max(sign * r.balance, 0), 0);
    R = { ...R, rows: agChosen, totals: { owed: sum(1), advance: sum(-1) } };
  }
  const books = R.source === "books";
  const detail = rTab === "custhist"; // there a name opens the customer's own page
  const title = `${W.whose} as on ${formatDate(R.asOf)}`;
  const owing = R.rows.filter((r) => r.balance >= 0.005).sort((a, b) => b.balance - a.balance);
  const adv = R.rows.filter((r) => r.balance <= -0.005).sort((a, b) => a.balance - b.balance);
  const zero = R.rows.length - owing.length - adv.length;
  // accounts with nothing owed are listed last, so a customer just added is there to open
  const clear = R.rows
    .filter((r) => r.active && Math.abs(r.balance) < 0.005)
    .filter((r) => !detail || chRows.some((x) => chKey(x) === chKey(r)))
    .sort((a, b) => a.name.localeCompare(b.name));
  // Excel / PDF: every account, zero and advance too (name and phone only: owner, 2026-12-23)
  stReport(
    title,
    [
      W.who,
      ...(R.rows.some((r) => r.self === false) ? ["Branch"] : []),
      "Phone",
      "Balance",
      ...(books ? [...AG_BUCKETS.map((b) => b[1]), "Total days"] : []),
      W.last,
      "Last paid",
    ],
    [...owing, ...adv, ...R.rows.filter((r) => Math.abs(r.balance) < 0.005)].map((r) => [
      r.name + (r.active ? "" : " (inactive)"),
      ...(R.rows.some((x) => x.self === false) ? [r.srcName] : []),
      r.phone,
      stNumber(r.balance),
      ...(books ? [...AG_BUCKETS.map((b) => stNumber(r[b[0]])), r.days ?? ""] : []),
      r.lastBill ? formatDate(r.lastBill) : "",
      r.lastPaid ? formatDate(r.lastPaid) : "",
    ]),
    `${bizName(bizF)} · as on ${formatDate(R.asOf)}${books ? "" : " · from the old Retail Plus books"} · owed ${stNumber(R.totals.owed)}, paid ahead ${stNumber(R.totals.advance)}`,
  );
  const tot = (k) => owing.reduce((a, r) => a + r[k], 0);
  // an account of another branch opens from that branch's books
  const many = R.rows.some((r) => r.self === false);
  const openOf = (r) =>
    detail
      ? `chOpen('${escapeHtml(chKey(r))}')`
      : r.self === false
        ? `accountLedger('${escapeHtml(r.src)}',${r.party_id})`
        : `partyAccount(${r.party_id})`;
  const cls = (k) => (k === "d90_plus" ? "neg b" : k === "d61_90" ? "neg" : "");
  const ledgerOf = (r) =>
    r.self === false
      ? `accountLedger('${escapeHtml(r.src)}',${r.party_id},'','${agDate}')`
      : `partyLedgerModal(${r.party_id},'', '${agDate}')`;
  // the reminder goes out from this PC's account; a branch's customer has one under the same name
  const reminderId = (r) =>
    ageSide !== "ar" || agDate !== today() || r.balance < 0.005
      ? null
      : r.self !== false
        ? r.party_id
        : appData.parties.find((p) => p.business === bizF && sameName(p.name) === sameName(r.name))
            ?.id;
  // the days since the oldest bill that is still unpaid, in the colours of the credit lists
  const daysCell = (r) =>
    r.days == null
      ? '<td class="n muted">—</td>'
      : `<td class="n b" style="color:${creditBand(r.days)[2]}">${r.days} ${r.days === 1 ? "day" : "days"}</td>`;
  const row = (r) => {
    const remind = reminderId(r);
    return `<tr class="agrow" onclick="if(!event.target.closest('button'))${openOf(r)}"><td><button class="link agname" title="Everything on this account" onclick="${openOf(r)}">${escapeHtml(r.name)}</button></td><td>${escapeHtml(r.phone || r.whatsapp || "")}</td>${many ? `<td>${escapeHtml(r.srcName)}</td>` : ""}<td class="n b ${r.balance < 0 ? "neg" : ""}">${stNumber(r.balance)}</td>${books ? AG_BUCKETS.map(([k]) => `<td class="n ${r[k] ? cls(k) : "muted"}">${r[k] ? stNumber(r[k]) : "—"}</td>`).join("") + daysCell(r) : ""}
      <td>${r.lastBill ? escapeHtml(formatDate(r.lastBill)) : '<span class="muted">—</span>'}</td><td>${r.lastPaid ? escapeHtml(formatDate(r.lastPaid)) : '<span class="muted">never</span>'}</td>
      <td class="agdo"><button class="btn sm" onclick="${ledgerOf(r)}">${icon("journal-text")} Ledger</button>${remind ? ` <button class="btn sm sec" title="Send a payment reminder" onclick="reminderModal('balance', ${remind})">${icon("whatsapp")} Message</button>` : ""}</td></tr>`;
  };
  out.innerHTML = `<div class="sb" style="margin:8px 0"><span class="muted">${R.rows.length} accounts · ${owing.length} ${ageSide === "ar" ? "owe" : "owed"} · ${adv.length} paid ahead · ${zero} at zero</span>
      <div class="exp"><button class="btn sm sec" onclick='window.__x(${JSON.stringify(title)})'>${icon("download")} Excel</button><button class="btn sm sec" onclick='window.__p(${JSON.stringify(title)})'>${icon("download")} PDF</button>${picked ? "" : `<button class="btn sm" id="agall" onclick="statementsModal()">${icon("file-earmark-spreadsheet")} Balances + every ledger</button>`}</div></div>
    ${picked ? agPickedBar(agChosen) : ageSide === "ar" ? `<div class="ldbar">${creditAllButtons(R.asOf)}</div>` : ""}
    ${books ? "" : `<div class="hint" id="agold">${icon("clock-history")} ${escapeHtml(R.message)} Accounts opened after that day show 0.</div>`}
    <div class="kpi-row">${
      books
        ? AG_BUCKETS.map(
            ([k, l]) =>
              `<div class="kpi ${k === "d90_plus" ? "d" : k === "d61_90" ? "w" : ""}"><div class="l">${l}</div><div class="v s">${stMoney(tot(k))}</div></div>`,
          ).join("")
        : ""
    }
      <div class="kpi"><div class="l">${ageSide === "ar" ? "Owed to us" : "We owe"}</div><div class="v s" id="agtot">${stMoney(R.totals.owed)}</div></div>
      ${R.totals.advance ? `<div class="kpi"><div class="l">Paid ahead</div><div class="v s">${stMoney(R.totals.advance)}</div></div>` : ""}
    </div>
    ${books ? `<div class="hint help">Payments are set against the oldest bills first, so the amounts show how old the unpaid part is. Opening balances count from the day these books started.</div>` : ""}
    <div class="tablewrap"><table id="agtable"><thead><tr><th>${W.who}</th><th>Phone</th>${many ? "<th>Branch</th>" : ""}<th class="n">Balance</th>${books ? AG_BUCKETS.map((b) => `<th class="n">${b[1]}</th>`).join("") + '<th class="n" title="Days since the oldest bill that is still unpaid">Total days</th>' : ""}<th>${W.last}</th><th>Last paid</th><th></th></tr></thead>
      <tbody>${owing.map(row).join("") || `<tr><td colspan="12" class="empty">Nothing outstanding on ${escapeHtml(formatDate(R.asOf))}.</td></tr>`}
      ${adv.length ? `<tr><td colspan="12" class="muted b" style="padding-top:10px">Paid ahead (advance)</td></tr>${adv.map(row).join("")}` : ""}
      ${clear.length ? `<tr><td colspan="12" class="muted b" style="padding-top:10px">Nothing owed</td></tr>${clear.map(row).join("")}` : ""}</tbody></table></div>`;
}

// One workbook: the balances on the chosen day, then every account's statement for a period.
function statementsModal() {
  const W = agWords();
  const cut = appData.meta.cutoff || appData.settings?.cutoff || "";
  const picks = [
    ["Month of that day", agDate.slice(0, 8) + "01", agDate],
    ["Last 3 months", addDays(agDate, -91), agDate],
    ...(cut && cut <= agDate ? [["Since the books started", cut, agDate]] : []),
    ["Everything", "", agDate],
  ];
  openModal(`<h3>${icon("file-earmark-spreadsheet")} ${W.whose} and every statement</h3>
    <p class="muted u-fs12">One file (Excel or PDF) for ${escapeHtml(bizName(bizF))}: sheet <b>Balances</b> (every account as on ${escapeHtml(formatDate(agDate))}, with phone, farm and address) and sheet <b>Statements</b> (each account's entries for the period below, with brought forward and running balance; old Retail Plus entries included, as on the Ledger).</p>
    <div class="row">
      <div class="fld sm"><label>Statements from</label><input id="stf" type="date" value="${agDate.slice(0, 8)}01"></div>
      <div class="fld sm"><label>To</label><input id="stt" type="date" value="${agDate}" max="${today()}"></div>
    </div>
    <div class="flex" style="flex-wrap:wrap;gap:6px;margin-top:6px">${picks.map(([l, f, t]) => `<button class="btn sec sm" onclick="document.getElementById('stf').value='${f}';document.getElementById('stt').value='${t}'">${l}</button>`).join("")}</div>
    <div class="sb u-mt12"><span></span><div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn sec" onclick="downloadStatements('pdf')">${icon("filetype-pdf")} Download PDF</button><button class="btn" id="stgo" onclick="downloadStatements()">${icon("download")} Download Excel</button></div></div>`);
}
async function downloadStatements(as = "xlsx") {
  const from = document.getElementById("stf").value,
    to = document.getElementById("stt").value || today();
  if (from && from > to) return toast("From must be on or before To");
  if (to > today()) return toast("Choose a date up to today");
  const btn = document.getElementById("stgo");
  if (btn) btn.disabled = true;
  const opts = { side: ageSide, business: bizF || undefined };
  const [B, A] = await Promise.all([
    call("balancesAsOf", { ...opts, asOf: agDate }),
    call("allStatements", { ...opts, from, to }),
  ]);
  if (btn) btn.disabled = false;
  if (!B || !A) return;
  const wb = statementsWorkbook(B, A, agWords(), as === "pdf" ? reportPdf : reportExcel);
  saveFile(
    `${safeName(bizName(bizF)).replace(/\s+/g, "_")}_${ageSide === "ar" ? "customers" : "suppliers"}_${agDate}.${as}`,
    wb,
  );
  closeModal();
  toast(as === "pdf" ? "✓ PDF saved" : "✓ Excel saved");
}
/** The workbook itself (kept apart so a test can build it). */
function statementsWorkbook(B, A, W, make = reportExcel) {
  const biz = bizName(bizF);
  const made = `made ${formatDate(today())} ${new Date().toTimeString().slice(0, 5)}`;
  const period = `${A.from ? formatDate(A.from) : "the first entry"} to ${formatDate(A.to || today())}`;
  const books = B.source === "books";
  const balCols = [
    { h: W.who, w: 30 },
    { h: "Phone", w: 14 },
    { h: "Balance", w: 14, t: "money" },
    ...(books
      ? [
          ...AG_BUCKETS.map((b) => ({ h: b[1], w: 11, t: "money" })),
          { h: "Total days", w: 9, t: "int" },
        ]
      : []),
    { h: W.last, w: 11, t: "date" },
    { h: "Last paid", w: 11, t: "date" },
  ];
  const sorted = [...B.rows].sort((a, b) => b.balance - a.balance);
  const balRows = sorted.map((r) => ({
    v: [
      r.name + (r.active ? "" : " (inactive)"),
      r.phone,
      r.balance,
      ...(books ? [...AG_BUCKETS.map((b) => r[b[0]]), r.days ?? ""] : []),
      r.lastBill,
      r.lastPaid,
    ],
    red: r.balance < 0,
  }));
  const total = balCols.map((c, i) =>
    i === 0
      ? "Total"
      : c.h === "Balance"
        ? B.totals.net
        : books && AG_BUCKETS.some((b) => b[1] === c.h)
          ? B.rows
              .filter((r) => r.balance > 0)
              .reduce((a, r) => a + r[AG_BUCKETS.find((b) => b[1] === c.h)[0]], 0)
          : "",
  );
  const stCols = [
    { h: "Date", w: 11, t: "date" },
    { h: "Entry", w: 24 },
    { h: "Details", w: 50 },
    { h: W.up, w: 13, t: "money" },
    { h: W.down, w: 13, t: "money" },
    { h: "Balance", w: 14, t: "money" },
  ];
  const stBlocks = A.parties.map((p) => ({
    heading: `${p.name}${p.phone ? " · " + p.phone : ""}`,
    cols: stCols,
    rows: [
      ["", "Brought forward", "", "", "", p.broughtForward],
      ...p.rows.map((r) => ({
        v: [
          r.date,
          r.ref,
          [r.old ? "Retail Plus" : "", r.reversal ? "REVERSAL" : "", r.note]
            .filter(Boolean)
            .join(" · "),
          r.increase || "",
          r.decrease || "",
          r.balance,
        ],
        red: r.reversal,
      })),
    ],
    total: [
      "Closing",
      "",
      `${p.rows.length} entr${p.rows.length === 1 ? "y" : "ies"}`,
      p.rows.reduce((a, r) => a + r.increase, 0),
      p.rows.reduce((a, r) => a + r.decrease, 0),
      p.closing,
    ],
  }));
  return make({
    sheets: [
      {
        name: "Balances",
        title: `${biz} — ${W.whose.toLowerCase()} as on ${formatDate(B.asOf)}`,
        subtitle: `${placeName()} · ${B.rows.length} accounts · owed ${formatNumber(B.totals.owed)} · paid ahead ${formatNumber(B.totals.advance)}${books ? "" : " · from the old Retail Plus books"} · ${made}`,
        landscape: true,
        footer: `${biz} · ${W.whose} as on ${formatDate(B.asOf)}`,
        blocks:
          B.source === "none"
            ? [{ cols: [{ h: "Note", w: 90 }], rows: [[B.message]] }]
            : [{ cols: balCols, rows: balRows, total }],
      },
      {
        name: "Statements",
        title: `${biz} — every ${W.who.toLowerCase()} statement`,
        subtitle: `${period} · ${A.parties.length} accounts with entries or a balance · ${made}`,
        landscape: true,
        footer: `${biz} · statements ${period}`,
        blocks: stBlocks.length
          ? stBlocks
          : [{ cols: [{ h: "Note", w: 60 }], rows: [["No entries in this period."]] }],
      },
    ],
  });
}

/* ---- Balance sheet rows used by All branches (owner-branches.js) ---- */
const BS_ROWS = [
  ["cash", "Cash & bank"],
  ["inventory", "Stock"],
  ["receivables", "Customers owe us"],
  ["payables", "We owe suppliers"],
  ["dueFromBranches", "Stock sent to other branches"],
  ["dueToBranches", "Stock received from other branches"],
  ["assets", "Total assets"],
  ["liabilities", "Total liabilities"],
  ["capitalAfterDrawings", "Capital (after drawings)"],
  ["difference", "Books off by"],
];
/* ---- Bank receipts for the accountant: every recovery received into the bank, with its reference ---- */
reportPages.bank = (box) => {
  const m = today().slice(0, 7);
  box.innerHTML = `<div class="card">
      <div class="hint help">Customers who paid into the bank (recorded at Recovery with method Bank and the reference from their receipt). Give this list to the accountant instead of forwarding each receipt, to tick each reference against the bank statement. Branch files brought in to this PC are included.</div>
      ${range("bkf", "bkt", "bankRun")}
      <input id="bankQuery" class="u-mt8" type="search" placeholder="Customer, TID, account or branch" aria-label="Filter receipts">
      <div id="bko"></div>
    </div>`;
  bankRun();
};
window.bankRun = async () => {
  const from = document.getElementById("bkf").value,
    to = document.getElementById("bkt").value;
  const output = document.getElementById("bko");
  const token = Symbol();
  output.request = token;
  document.getElementById("bankQuery").oninput = null;
  waitText(output, '<span class="waiting">Loading bank receipts…</span>');
  const rows = await call("bankReceipts", { from, to, business: bizF || undefined });
  if (!output.isConnected || output.request !== token) return;
  if (!rows) {
    output.textContent = "Unable to load receipts. Press Search to retry.";
    return;
  }
  const search = document.getElementById("bankQuery");
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const filtered = (Array.isArray(rows) ? rows : []).filter(
      (r) =>
        !q ||
        [r.no, r.ref, r.account, r.branch, r.customer, r.farm, r.note].some((s) =>
          String(s || "")
            .toLowerCase()
            .includes(q),
        ),
    );
    drawBankReceipts(output, filtered, from, to, q);
  };
  search.oninput = draw;
  draw();
};
function drawBankReceipts(output, rows, from, to, q) {
  const list = rows,
    total = list.reduce((a, r) => a + r.amount, 0);
  const head = [
    "Date",
    "Number",
    "Customer",
    "Farm",
    "Amount",
    "Bank reference / TID",
    "Into account",
    "Branch",
    "Note",
  ];
  stReport(
    "Bank receipts",
    head,
    [
      ...list.map((r) => [
        r.date,
        r.no,
        r.customer,
        r.farm || "",
        stNumber(r.amount),
        r.ref || "",
        r.account || "",
        r.branch || "",
        r.note || "",
      ]),
      ["", "", "Total", "", stNumber(total), "", "", "", ""],
    ],
    `${stSub()} · ${formatDate(from)} to ${formatDate(to)}${q ? " · " + q : ""}`,
  );
  const noRef = list.filter((r) => !r.ref).length;
  output.innerHTML =
    expBar("Bank receipts") +
    `<div class="sb u-m-6-0"><span>${list.length} receipt(s)${noRef ? ` · <span class="chip warn">${noRef} without a reference (entered before this was added)</span>` : ""}</span><span class="b">Total ${stMoney(total)}</span>
      </div>
    ${
      list.length
        ? `<div class="tablewrap">
            <table>
              <thead>
                <tr>${head.map((h, i) => `<th${i === 4 ? ' class="n"' : ""}>${h}</th>`).join("")}<th></th>
                </tr>
              </thead>
              <tbody>
    ${list
      .map(
        (
          r,
        ) => `<tr><td>${escapeHtml(formatDate(r.date))}</td><td class="u-nowrap">${escapeHtml(r.no)}</td><td>${escapeHtml(r.customer)}</td><td class="muted">${escapeHtml(r.farm || "")}</td><td class="n b">${stNumber(r.amount)}</td><td>${escapeHtml(r.ref || "—")}</td><td class="muted">${escapeHtml(r.account || "")}</td><td class="muted">${escapeHtml(r.branch || "")}</td><td class="muted">${escapeHtml(r.note || "")}</td>
      <td>${r.photo ? `<button class="link" title="Receipt photo" onclick="call('openReceipt',${r.id})">${icon("paperclip")}</button>` : r.fromFile ? '<span class="muted" title="Photo is kept on that branch PC">—</span>' : ""}</td>
          </tr>`,
      )
      .join("")}</tbody>
            </table>
          </div>`
        : '<div class="empty">No receipts match this period and search.</div>'
    }`;
}

/* ---- Supplier payment plan: payables by age, and how to share out the money available.
   A suggestion only (src/payplan.js): nothing is paid or posted from here. ---- */
let ppBudget = 0,
  ppBusiness = "";
reportPages.payplan = async (box) => {
  box.innerHTML = `<div class="card"><div id="ppo"><div class="muted waiting">${icon("hourglass-split")} Reading the books…</div></div></div>`;
  const output = document.getElementById("ppo");
  if (ppBusiness !== bizF) {
    ppBudget = 0;
    ppBusiness = bizF;
  }
  const rows = await call("ageing", { side: "ap", business: bizF || undefined, asOf: today() });
  if (!output.isConnected) return;
  if (!rows) {
    output.textContent = "Unable to load supplier balances. Refresh to retry.";
    return;
  }
  const p = PAYPLAN.plan(Array.isArray(rows) ? rows : [], ppBudget);
  const B = [
    ["d90_plus", "Over 90"],
    ["d61_90", "61–90"],
    ["d31_60", "31–60"],
    ["d0_30", "0–30 days"],
  ];
  const tot = (k) => p.rows.reduce((a, r) => a + (r[k] || 0), 0);
  const title = "Supplier payment plan";
  stReport(
    title,
    [
      "Supplier",
      "We owe",
      ...B.map((b) => b[1]),
      "Oldest bill",
      "Last paid",
      "Pay now",
      "Left after",
    ],
    [
      ...p.rows.map((r) => [
        r.name,
        stNumber(r.balance),
        ...B.map((b) => stNumber(r[b[0]])),
        r.oldest || "",
        r.lastPaid || "",
        stNumber(r.pay),
        stNumber(r.after),
      ]),
      ["Total", p.owed, ...B.map(([k]) => tot(k)), "", "", p.planned, p.afterOwed],
    ],
    `As of ${today()}   ${bizF ? bizName(bizF) : ""}   Money available ${stNumber(p.budget)}`,
  );
  const band = {
    d90_plus: "over 90 days",
    d61_90: "over 60 days",
    d31_60: "over 30 days",
    d0_30: "",
  };
  const verdict = !p.rows.length
    ? ""
    : !p.budget
      ? "Type the money you can spare and press Work out: the plan pays the oldest debts first."
      : p.afterOwed <= 0
        ? `${stMoney(p.budget)} clears every supplier${p.left > 0 ? `, with ${stMoney(p.left)} left over` : ""}.`
        : `${stMoney(p.planned)} is shared out, oldest debts first. ${p.covered && band[p.covered] ? `Everything ${band[p.covered]} is cleared. ` : p.covered ? "Every supplier is cleared. " : "It does not yet clear everything over 90 days. "}${stMoney(p.afterOwed)} stays owed.`;
  document.getElementById("ppo").innerHTML =
    expBar(title) +
    `<div class="kpi-row">${B.map(
      ([k, l]) => `<div class="kpi ${k === "d90_plus" ? "d" : k === "d61_90" ? "w" : ""}">
        <div class="l">${l}</div>
        <div class="v s">${stMoney(tot(k))}</div>
      </div>`,
    ).join("")}
        <div class="kpi">
          <div class="l">We owe suppliers</div>
          <div class="v s" id="ppowed">${stMoney(p.owed)}</div>
        </div>
      </div>
      <div class="row" style="align-items:flex-end;margin-top:6px">
        <div class="fld sm"><label>Money available to pay now</label><input id="ppb" type="number" step="0.01" min="0" value="${ppBudget || ""}" placeholder="0" onkeydown="if(event.key==='Enter')ppRun()"></div>
        <div class="fld xs"><button class="btn" onclick="ppRun()">Work out</button></div>
        <div class="fld u-flex1"><div class="hint u-m0" id="ppverdict">${verdict || "No supplier is owed anything."}</div></div>
      </div>
      <div class="tablewrap u-mt8">
        <table id="pptable">
          <thead>
            <tr><th>Supplier</th><th class="n">We owe</th>${B.map((b) => `<th class="n">${b[1]}</th>`).join("")}<th>Oldest bill</th><th>Last paid</th><th class="n">Pay now</th><th class="n">Left after</th><th></th></tr>
          </thead>
          <tbody>${
            p.rows
              .map(
                (r) =>
                  `<tr><td class="b">${escapeHtml(r.name)}</td><td class="n b">${stNumber(r.balance)}</td>${B.map(([k]) => `<td class="n ${r[k] ? (k === "d90_plus" ? "neg b" : k === "d61_90" ? "neg" : "") : "muted"}">${r[k] ? stNumber(r[k]) : "—"}</td>`).join("")}<td>${escapeHtml(r.oldest ? formatDate(r.oldest) : "")} <span class="muted">(${r.daysOldest}d)</span></td><td>${escapeHtml(r.lastPaid ? formatDate(r.lastPaid) : "never")}</td><td class="n b pos">${r.pay ? stNumber(r.pay) : "—"}</td><td class="n">${stNumber(r.after)}</td><td><button class="link" onclick="partyLedgerModal(${r.party_id})">statement</button></td></tr>`,
              )
              .join("") || '<tr><td colspan="12" class="empty">Nothing owed to suppliers.</td></tr>'
          }</tbody>
          ${p.rows.length ? `<tfoot><tr><td class="b">Total</td><td class="n b">${stNumber(p.owed)}</td>${B.map(([k]) => `<td class="n">${stNumber(tot(k))}</td>`).join("")}<td></td><td></td><td class="n b">${stNumber(p.planned)}</td><td class="n b">${stNumber(p.afterOwed)}</td><td></td></tr></tfoot>` : ""}
        </table>
      </div>
      <p class="muted" style="font-size:11.5px;margin:8px 0 0">This is only a plan; nothing is paid here.<span class="help"> Record each payment at the counter under Accounts → Suppliers. Payments already made are set against the oldest purchases first, so the columns show how old the unpaid part is.</span></p>`;
};
window.ppRun = () => {
  const input = document.getElementById("ppb");
  if (!input.reportValidity()) return;
  ppBudget = +input.value || 0;
  reportPages.payplan(document.getElementById("rb"));
};
