"use strict";
/* Owner side: the admin pages table, data health and "Needs you today". */

let oTab = "OwnerReport";
const OTABS = [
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

/* ---- Data health (master data to tidy before the numbers can be trusted). Shown in
   Day book → Exceptions; "Needs you today" has one line that opens it (owner's tidy-up 2026-12-06). ---- */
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

async function openAlert(i) {
  const o = window.__alertOpen[i] || {};
  if (o.business && o.business !== bizF) setMode(o.business); // e.g. a Khosa Traders alert
  oTab = o.tab || "DayBook";
  if (OMOVED[oTab]) OMOVED[oTab](); // a page that now lives inside another one
  if (o.report && ["dayend", "exc"].includes(o.report)) {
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
    Promise.all(
      (bizF ? [bizF] : BOTH).map((b) =>
        window.db
          .accountAlerts(b)
          .then((r) => (r.ok && r.data ? { ...r.data, business: b } : null)),
      ),
    ),
  ]);
  const box = document.getElementById("ntd");
  if (seq !== renderSeq || !box || !list) return;
  const rows = list.map((a) => ({ ...a }));
  // collections: only what is due today, and what waits for the owner (not the whole alert list)
  for (const one of al) {
    const C = one?.collections;
    if (C && C.counts.today) {
      const broken = C.today.filter((t) => t.why === "broken").length;
      rows.push({
        level: broken ? "danger" : "warn",
        title: `${C.counts.today} collection call(s) due today in ${bizName(one.business)}`,
        detail: `${broken ? `${broken} broken promise(s). ` : ""}Promises due and call-backs: ${C.today
          .slice(0, 3)
          .map((r) => r.name)
          .join(", ")}${C.today.length > 3 ? "…" : ""}`,
        open: { tab: "Alerts", business: one.business },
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
        open: { tab: "Alerts", business: one.business },
      });
  }
  const rank = { danger: 0, warn: 1, info: 2 };
  rows.sort((a, b) => (rank[a.level] ?? 3) - (rank[b.level] ?? 3));
  window.__alertOpen = rows.map((a) => a.open);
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
