"use strict";
/* Owner side: the sidebar screens table (O), Home page, attention list and month pace. */

let oTab = "OwnerReport";
const OTABS = [
  "Dashboard",
  "Reports",
  "OwnerReport",
  "DayBook",
  "Branches",
  "Alerts",
  "Combined",
  "Group",
  "Stock",
  "Products",
  "Parties",
  "Staff",
  "Settings",
];
function office(v) {
  // Products has no menu line of its own any more: it is the first tab of Stock management
  if (oTab === "Products") {
    oTab = "Stock";
    skTab = "products";
  }
  ownerPages[oTab](v);
}
const ownerPages = {};
const bizRows = (list) => list.filter(inBiz);
const custName = (id) => party(id)?.name || "Walk-in";

ownerPages.Dashboard = async (v) => {
  const seq = renderSeq,
    t = today();
  const [a, day, pace, alertList] = await Promise.all([
    loadAccounts(),
    loadAccounts(t, t),
    monthPaceCard(),
    alertsCard(),
  ]);
  if (seq !== renderSeq) return; // the owner moved to another page while this loaded
  const dayTotal = (d) =>
    bizRows(appData.sales)
      .filter((s) => s.date === d)
      .reduce((x, s) => x + saleRev(s), 0) +
    bizRows(appData.opd)
      .filter((o) => o.date === d)
      .reduce((x, o) => x + opdTotal(o), 0);
  const retail = bizRows(appData.sales)
      .filter((s) => s.date === t)
      .reduce((x, s) => x + saleRev(s), 0),
    opd = bizRows(appData.opd)
      .filter((o) => o.date === t)
      .reduce((x, o) => x + opdTotal(o), 0);
  const stockP = bizRows(appData.products).filter((p) => !p.isService && p.active);
  const low = stockP.filter((p) => p.qty > 0 && p.qty <= lowOf(p)).length,
    zero = stockP.filter((p) => p.qty <= 0).length,
    needs = stockP.filter((p) => !p.counted).length;
  const days = [6, 5, 4, 3, 2, 1, 0].map((n) => addDays(t, -n)),
    per = days.map((d) => Math.max(0, dayTotal(d))),
    max = Math.max(1, ...per);
  const dayName = (d) =>
    new Date(d + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short" });
  v.appendChild(
    makeElement(`<div>
        <div class="kpis4">
          <div class="kp"><span class="l">Sales today</span><span class="v">${money(retail + opd)}</span><span class="s">${isKT() ? `${bizRows(appData.sales).filter((s) => s.date === t).length} bills` : `Shop ${formatNumber(retail)} · OPD ${formatNumber(opd)}`}</span>
          </div>
          <div class="kp"><span class="l">Profit today</span><span class="v ${day.netProfit < 0 ? "neg" : ""}">${money(day.netProfit)}</span><span class="s">${formatNumber(day.grossProfit)} before expenses</span>
          </div>
          <div class="kp"><span class="l">Customers owe us</span><span class="v">${money(a.ar)}</span><span class="s">receivables</span>
          </div>
          <div class="kp"><span class="l">We owe suppliers</span><span class="v">${money(a.ap)}</span><span class="s">payables</span>
          </div>
        </div>
        <div class="kpis-mini"><span>Cash & wallets <b>${money(a.cash)}</b></span><span>Stock value <b>${money(a.inv)}</b></span>
      ${Math.abs(a.difference) >= 1 ? `<span class="chip danger">Books off by ${formatNumber(a.difference)}</span>` : `<span class="chip ok">Books balance ${icon("check-lg")}</span>`}${needs ? `<span class="chip warn">${needs} not counted yet</span>` : ""}${low ? `<span class="chip warn">${low} low</span>` : ""}${zero ? `<span class="chip danger">${zero} out of stock</span>` : ""}
        </div>
      </div>`),
  );
  const row = makeElement(`<div class="dash2"></div>`);
  row.appendChild(alertList);
  row.appendChild(
    makeElement(`<div class="card">
        <h3>Sales, last 7 days</h3>
        <div class="bars" role="img" aria-label="Sales for each of the last 7 days">${days
          .map(
            (
              d,
              i,
            ) => `<div class="bar" title="${escapeHtml(formatDate(d))}: ${money(per[i])}"><b class="bv">${formatNumber(per[i])}</b><i class="${i === 6 ? "now" : ""}" style="height:${Math.round((per[i] / max) * 78)}%"></i><span>${dayName(d)}</span>
      </div>`,
          )
          .join("")}</div>
        <h3 style="margin-top:16px">Quick actions</h3>
        <div class="qa"><button class="btn sec" onclick="oTab='Stock';skTab='in';render()">Stock-in</button><button class="btn sec" onclick="oTab='Parties';render()">Pay a supplier</button><button class="btn sec" onclick="oTab='Products';render()">New product</button><button class="btn sec" onclick="backup()">Backup now</button><button class="btn sec" onclick="oTab='Reports';rTab='dayend';render()">Day-end</button>
        </div>
      </div>`),
  );
  v.appendChild(row);
  v.appendChild(makeElement(insightStrip(30, "month", 5)));
  v.appendChild(pace);
};

/* ---- Data health (master data to tidy before the numbers can be trusted). Shown in
   Reports → Exceptions; the Dashboard has one alert that opens it (owner's tidy-up 2026-12-06). ---- */
const DH_OPEN = {
  no_cost: ["Stock", "Enter stock with its cost"],
  no_price: ["Products", "Set a price"],
  duplicates: ["Products", "Merge or deactivate one"],
  placeholders: ["Products", "Deactivate"],
  unclosed_days: ["Reports", "Count and close each day"],
  kt_no_company: ["Products", "Add the company"],
};
async function dataHealthCard() {
  const list = await call("dataHealth");
  if (!list) return makeElement("<div></div>");
  const bizLabel = (b) => (b === "khosa_traders" ? "KT" : b === "pets_medic" ? "PM" : "");
  const total = list.reduce((n, g) => n + g.rows.length, 0);
  const group = (g) => {
    const [tab, what] = DH_OPEN[g.key] || ["Products", ""];
    const rows = g.rows;
    const days = g.key === "unclosed_days";
    const body = rows
      .map((r) =>
        days
          ? `<tr><td>${xpDay(r.name, escapeHtml(formatDate(r.name)))}</td></tr>`
          : `<tr><td>${escapeHtml(r.code)}</td><td>${escapeHtml(r.name)}</td><td>${bizLabel(r.business)}</td><td>${escapeHtml(r.detail || "")}</td></tr>`,
      )
      .join("");
    const head = days ? "<th>Day</th>" : "<th>Code</th><th>Name</th><th>Business</th><th>Note</th>";
    const go = days
      ? "dbView='day';openOwnerPage('DayBook')"
      : tab === "Stock"
        ? "skTab='in';openOwnerPage('Stock')"
        : "openOwnerPage('Products')";
    return `<details class="dh"${g.rows.length ? "" : " hidden"}>
        <summary><b>${escapeHtml(g.title)}</b> <span class="chip warn">${g.rows.length}</span><span class="muted" style="font-size:12px;margin-left:6px">${escapeHtml(what)}</span></summary>
        <div class="dhbody"><table class="tbl"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
          <button class="btn sm sec" onclick="${go}">Open ${days ? "Day book" : tab === "Stock" ? "Stock in" : tab} ${icon("arrow-right")}</button></div>
      </details>`;
  };
  const chip = total
    ? `<span class="chip warn">${total} to tidy</span>`
    : `<span class="chip ok">${icon("check-lg")} Clean</span>`;
  return makeElement(`<div class="card">
      <h3>Data health ${chip}</h3>
      <p class="muted u-fs12 u-m-0-0-6 help">Things that make the reports less reliable. Click a line to see the items.</p>
      ${list.map(group).join("")}
      <style>.dh{border-top:1px solid #e5e7eb;padding:6px 0}.dh summary{cursor:pointer}.dhbody{max-height:260px;overflow:auto;margin-top:6px}</style>
    </div>`);
}

// Dashboard: this month so far against the same days of last month, so the comparison is fair mid-month.
async function monthPaceCard() {
  const t = today(),
    cur = t.slice(0, 7),
    prev = shiftMonth(cur, -1);
  const sameDay = `${prev}-${String(Math.min(+t.slice(8), +monthEnd(prev).slice(8))).padStart(2, "0")}`;
  const res = await call(
    "compare",
    [
      { from: `${prev}-01`, to: sameDay },
      { from: `${cur}-01`, to: t },
    ],
    bizF || undefined,
  );
  if (!res) return makeElement("<div></div>");
  const [A, B] = res;
  const cell = (label, k, goodUp = true) => {
    const d = (B[k] || 0) - (A[k] || 0),
      cls = !d ? "" : d > 0 === goodUp ? "pos" : "neg";
    return `<div class="kpi">
        <div class="l">${label}</div>
        <div class="v s">${money(B[k] || 0)}</div>
        <div class="${cls} u-fs11">${d > 0 ? "▲" : d < 0 ? "▼" : ""} ${percentChange(B[k] || 0, A[k] || 0)} vs ${money(A[k] || 0)}</div>
      </div>`;
  };
  return makeElement(`<div class="card">
      <div class="sb">
        <h3>This month so far vs ${escapeHtml(prev)} (1st to ${escapeHtml(sameDay.slice(8))})</h3><button class="btn sm sec" onclick="openOwnerPage('Reports','sales')">Insights &amp; forecast ${icon("arrow-right")}</button>
      </div>
      <div class="kpi-row">${cell("Sales", "sales")}${cell("OPD", "opd")}${cell("Gross profit", "grossProfit")}${cell("Expenses", "expenses", false)}${cell("Net profit", "netProfit")}${cell("Recovered", "recovered")}</div>
    </div>`);
}

/* ---- Dashboard: what needs the owner's attention ---- */
async function alertsCard() {
  const list = await call("alerts", bizF || undefined);
  if (!list) return makeElement("<div></div>");
  window.__alertCount = list.length;
  const nb = document.getElementById("nbHome");
  if (nb) {
    nb.textContent = list.length || "";
    nb.hidden = !list.length;
  }
  if (!list.length)
    return makeElement(
      `<div class="card">
          <h3>Needs your attention</h3><span class="chip ok">${icon("check-lg")} Nothing needs attention</span>
        </div>`,
    );
  window.__alertOpen = list.map((a) => a.open);
  return makeElement(`<div class="card">
      <h3>Needs your attention (${list.length})</h3>
    ${list
      .map(
        (a, i) => `<div class="alrow"><span class="dot ${a.level}"></span>
        <div style="flex:1;min-width:0"><b>${escapeHtml(a.title)}</b>
          <div class="muted" style="font-size:12.5px">${escapeHtml(a.detail)}</div>
        </div><button class="btn sm sec" onclick="openAlert(${i})">Open</button>
      </div>`,
      )
      .join("")}
    </div>`);
}
async function openAlert(i) {
  const o = window.__alertOpen[i] || {};
  if (o.business && o.business !== bizF) setMode(o.business); // e.g. a Khosa Traders alert
  oTab = o.tab || "DayBook";
  if (OMOVED[oTab]) OMOVED[oTab](); // a page that now lives inside another one
  if (o.report && ["dayend", "vouchers", "exc"].includes(o.report)) {
    oTab = "DayBook"; // the daily checks are views of Day book now
    dbView = o.report;
  } else if (o.report) rTab = o.report;
  if (o.report === "custhist") chCust = ""; // everyone who owes, not the customer last looked at
  if (o.stock) skTab = o.stock;
  if (o.settings) sTab = o.settings;
  render();
}

/* ---- "Needs you today": the short attention strip on top of Day book (the Home page it
   replaces had this list as a card). Same checks as before (clock, day not closed, backup,
   branch files, stock, prices), plus collection calls due today and accounts waiting for the owner's decision. ---- */
let ntdAll = false;
async function needsToday() {
  if (headOffice()) return; // its alerts are about its own (empty) books
  const seq = renderSeq;
  const [list, al] = await Promise.all([
    call("alerts", bizF || undefined),
    window.db.accountAlerts(bizF).then((r) => (r.ok ? r.data : null)),
  ]);
  const box = document.getElementById("ntd");
  if (seq !== renderSeq || !box || !list) return;
  const rows = list.map((a) => ({ ...a }));
  // collections: only what is due today, and what waits for the owner (not the whole alert list)
  const C = al && al.collections;
  if (C && C.counts.today) {
    const broken = C.today.filter((t) => t.why === "broken").length;
    rows.push({
      level: broken ? "danger" : "warn",
      title: `${C.counts.today} collection call(s) due today in ${bizName(bizF)}`,
      detail: `${broken ? `${broken} broken promise(s). ` : ""}Promises due and call-backs: ${C.today
        .slice(0, 3)
        .map((r) => r.name)
        .join(", ")}${C.today.length > 3 ? "…" : ""}`,
      open: { tab: "Alerts" },
    });
  }
  const mine = C ? C.cleanup.filter((r) => r.why === "ask_owner") : [];
  if (mine.length)
    rows.push({
      level: "warn",
      title: `${mine.length} account(s) wait for your decision`,
      detail: `Noted "Owner to decide" after a call: ${mine
        .slice(0, 3)
        .map((r) => `${r.name} (${formatNumber(r.balance)})`)
        .join(", ")}. See Collections → Clean-up.`,
      open: { tab: "Alerts" },
    });
  const rank = { danger: 0, warn: 1, info: 2 };
  rows.sort((a, b) => (rank[a.level] ?? 3) - (rank[b.level] ?? 3));
  window.__alertOpen = rows.map((a) => a.open);
  window.__alertCount = rows.length;
  if (!rows.length) {
    box.innerHTML = `<div class="ntd ok"><b>${icon("check-circle-fill")} Nothing needs you today</b></div>`;
    return;
  }
  const shown = ntdAll ? rows : rows.slice(0, 3);
  box.innerHTML = `<div class="ntd">
      <div class="ntdh"><b>${icon("bell")} Needs you today</b><span class="nb">${rows.length}</span><span class="sp"></span>${rows.length > 3 ? `<button class="link" id="ntdmore" onclick="ntdAll=!ntdAll;needsToday()">${ntdAll ? "Show fewer" : `Show all ${rows.length}`}</button>` : ""}</div>
      ${shown
        .map((a) => {
          const i = rows.indexOf(a);
          return `<div class="ntdrow"><span class="dot ${a.level}"></span><div class="t"><b>${escapeHtml(a.title)}</b><span>${escapeHtml(a.detail)}</span></div>${a.open ? `<button class="btn sm sec" onclick="openAlert(${i})">Open</button>` : ""}</div>`;
        })
        .join("")}
    </div>`;
}
