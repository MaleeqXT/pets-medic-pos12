"use strict";
/* ===================== ADMIN: all businesses side by side, and the account alerts page =====================
   The two businesses keep separate books. "All businesses" only SHOWS them next to each other with
   a total, for the owner; nothing is posted or merged here. */

ownerPages.Combined = async (v) => {
  const seq = renderSeq,
    t = today(),
    m1 = t.slice(0, 8) + "01";
  const keys = Object.keys(appData.meta.businessNames);
  const get = (o) => call("accounts", o);
  const data = await Promise.all(
    keys.map(async (k) => {
      const [all, day, month, al] = await Promise.all([
        get({ business: k }),
        get({ from: t, to: t, business: k }),
        get({ from: m1, to: t, business: k }),
        window.db.accountAlerts(k),
      ]);
      return { k, all: all || {}, day: day || {}, month: month || {}, al: al.ok ? al.data : null };
    }),
  );
  if (seq !== renderSeq) return;
  const stock = (k) => appData.products.filter((p) => p.business === k && !p.isService && p.active);
  const rows = [
    ["Money in", null],
    ["Sales today", (d) => d.day.revenue, "money"],
    ["Sales this month", (d) => d.month.revenue, "money"],
    ["Expenses this month", (d) => d.month.expenses, "money"],
    ["Profit this month", (d) => d.month.netProfit, "money", "after expenses"],
    ["What the business holds", null],
    ["Cash and wallets", (d) => d.all.cash, "money"],
    ["Stock value (at cost)", (d) => d.all.inv, "money"],
    ["Customers owe us", (d) => d.all.ar, "money"],
    ["We owe suppliers", (d) => d.all.ap, "money"],
    [
      "Between the two businesses",
      (d) => (d.all.dueFrom || 0) - (d.all.dueTo || 0),
      "money",
      "owed by the other business (+) or to it (−); the two cancel in the total",
    ],
    ["Needs attention", null],
    [
      "Dead money (stopped buying, still owes)",
      (d) => (d.al && d.al.summary ? d.al.summary.dead : 0),
      "money",
    ],
    ["Older than 90 days", (d) => (d.al && d.al.summary ? d.al.summary.over90 : 0), "money"],
    ["Accounts needing urgent attention", (d) => (d.al ? d.al.counts.urgentAccounts : 0), "count"],
    ["Items out of stock", (d) => stock(d.k).filter((p) => p.qty <= 0).length, "count"],
  ];
  const fmtv = (x, kind) => (kind === "count" ? formatNumber(x) : money(x));
  const body = rows
    .map(([label, fn, kind, hint]) => {
      if (!fn) return `<tr class="cmbh"><td colspan="${keys.length + 2}">${label}</td></tr>`;
      const vals = data.map((d) => Number(fn(d)) || 0);
      const tot = vals.reduce((a, b) => a + b, 0);
      return `<tr><td>${label}${hint ? `<div class="muted u-fs11">${hint}</div>` : ""}</td>${vals.map((x) => `<td class="n ${x < 0 ? "neg" : ""}">${fmtv(x, kind)}</td>`).join("")}<td class="n b ${tot < 0 ? "neg" : ""}">${fmtv(tot, kind)}</td></tr>`;
    })
    .join("");
  const off = data.filter((d) => Math.abs(d.all.difference || 0) >= 1);
  setReport(
    "All businesses",
    ["", ...keys.map(bizName), "Together"],
    rows
      .filter((r) => r[1])
      .map(([label, fn, kind]) => {
        const vals = data.map((d) => Number(fn(d)) || 0);
        return [
          label,
          ...vals.map((x) => formatNumber(x)),
          formatNumber(vals.reduce((a, b) => a + b, 0)),
        ].concat(kind ? [] : []);
      }),
    "As at " + formatDate(t),
  );
  _reportData["All businesses"].both = true; // both names in the heading
  v.appendChild(
    makeElement(`<div>
      <div class="hint help" id="cmbnote">${icon("info-circle")} Both businesses side by side, for the owner. Their books stay separate: nothing is posted or mixed here. To work in one business, open it below.</div>
      <div class="cmbcards" id="cmbcards">${data
        .map(
          (d) => `<div class="card cmbcard">
            <div class="sb"><h3 class="u-m0"><img class="lg" src="${LETTERHEAD.brand(d.k).logo}" alt=""> ${escapeHtml(bizName(d.k))}</h3><button class="btn sm" data-k="${d.k}" onclick="openBusiness('${d.k}')">Open ${escapeHtml(bizName(d.k))} ${icon("arrow-right")}</button></div>
            <div class="cmbk"><div><span>Sales today</span><b>${money(d.day.revenue || 0)}</b></div><div><span>Profit this month</span><b class="${d.month.netProfit < 0 ? "neg" : ""}">${money(d.month.netProfit || 0)}</b></div><div><span>Customers owe</span><b>${money(d.all.ar || 0)}</b></div><div><span>Cash</span><b>${money(d.all.cash || 0)}</b></div></div>
            <div class="muted u-fs12 u-mt6">${Math.abs(d.all.difference || 0) >= 1 ? `<span class="chip danger">Books off by ${formatNumber(d.all.difference)}</span>` : `<span class="chip ok">Books balance ${icon("check-lg")}</span>`} ${d.al && d.al.counts.urgentAccounts ? `<span class="chip danger">${d.al.counts.urgentAccounts} account(s) need attention</span>` : ""}</div>
          </div>`,
        )
        .join("")}</div>
      <div class="card u-mt12">
        <div class="sb"><h3 class="u-m0">Side by side</h3><div class="exp"><button class="btn sm sec" onclick='window.__x("All businesses")'>${icon("download")} Excel</button><button class="btn sm sec" onclick='window.__p("All businesses")'>${icon("filetype-pdf")} PDF</button></div></div>
        <div class="tablewrap" style="margin-top:8px;max-height:none">
          <table id="cmbtable">
            <thead><tr><th></th>${keys.map((k) => `<th class="n">${escapeHtml(bizName(k))}</th>`).join("")}<th class="n">Together</th></tr></thead>
            <tbody>${body}</tbody>
          </table>
        </div>
        ${off.length ? `<div class="alert bad u-mt8">Books do not balance in: ${off.map((d) => escapeHtml(bizName(d.k))).join(", ")}.</div>` : ""}
      </div>
    </div>`),
  );
};
// From "All businesses" into one business: its Home page.
function openBusiness(k) {
  bizF = k;
  oTab = "DayBook";
  render();
}

// Account alerts of the business being shown (the same list as the counter's Reminders bell).
ownerPages.Alerts = (v) => {
  v.appendChild(
    makeElement(
      `<div class="card"><div class="hint help">Collections for <b>${escapeHtml(bizName(bizF))}</b>: who to call today and this week, what they promised, and the clean-up list. The counter sees the same list and notes each call. Nothing is posted.</div><div id="colbox" class="u-mt8"></div></div>`,
    ),
  );
  showCollections(document.getElementById("colbox"));
};

/* Branches follows the Admin business selector. "Human Resources" shows each person's day
   (owner-shifts.js); the last tab compares both businesses. */
let grpTab = "branches";
ownerPages.Group = async (v) => {
  v.appendChild(
    makeElement(
      `<div class="seg groups u-mb10" id="grpseg">${[
        ["branches", "Branches"],
        ["shifts", "Human Resources"],
        ["all", "Compare businesses"],
      ]
        .map(
          ([k, l]) =>
            `<button class="${grpTab === k ? "on" : ""}" data-k="${k}" onclick="grpTab='${k}';render()">${l}</button>`,
        )
        .join("")}</div>`,
    ),
  );
  if (grpTab === "shifts") return shiftsPage(v);
  if (grpTab === "all" && !onlyBusiness()) return ownerPages.Combined(v);
  const seq = renderSeq;
  const business = bizF;
  const strip = await syncStrip(business);
  if (seq !== renderSeq) return; // another screen was drawn meanwhile
  v.appendChild(strip);
  return branchesPage(v, business, true);
};
// Group figures at a glance, and how many branch reports are in.
function groupTiles(r, files, registered) {
  const t = r.total.summary,
    p = r.total.prev,
    bs = r.total.bs;
  const me = files.thisBranch;
  const inN = registered.filter(
    (b) => b.id === me.id || files.files.some((f) => f.code === b.code),
  ).length;
  const tile = (l, val, sub, cls = "") =>
    `<div class="grptile ${cls}"><div class="l">${l}</div><div class="v">${val}</div><div class="d">${sub || ""}</div></div>`;
  const bills = (t.salesBills || 0) + (t.opdVisits || 0);
  return makeElement(`<div class="grptiles" id="grptiles">
      ${tile("Branch reports in", `${inN} of ${registered.length}`, inN < registered.length ? "bring in the missing files above" : "every branch is in", inN < registered.length ? "warn" : "ok")}
      ${tile("Group sales", money(t.revenue), p ? growthChip(t.revenue, p.revenue) + " on the period before" : "")}
      ${brKT() ? tile("Sales bills", formatNumber(t.salesBills || 0)) : tile("Shop · OPD", `${money(t.sales)} · ${money(t.opd)}`, `${formatNumber(bills)} bills & visits`)}
      ${tile("Expenses", money(t.expenses), t.revenue ? ((t.expenses / t.revenue) * 100).toFixed(0) + "% of sales" : "")}
      ${tile("Net profit", money(t.netProfit), p ? growthChip(t.netProfit, p.netProfit) + " on the period before" : "", t.netProfit < 0 ? "bad" : "")}
      ${tile("Cash & bank", money(bs.cash), `customers owe ${money(bs.receivables)}`)}
    </div>`);
}
