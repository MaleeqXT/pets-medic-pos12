"use strict";
/* ===================== ACCOUNT EVALUATION (counter and office; no cost or profit) =====================
   One customer or supplier judged from the full ledger: how they buy, how they pay, what is open
   and how old it is (db:partyEvaluation → src/db/evaluation.js). It only reads. */

const EV_TONE = { good: "ok", info: "", warn: "warn", bad: "danger" };
const EV_CHIP = {
  active: "ok",
  new: "ok",
  slow: "warn",
  passive: "danger",
  none: "",
  good: "ok",
  clear: "ok",
  advance: "ok",
  poor: "danger",
};
const evDays = (n) =>
  n == null ? "—" : n === 0 ? "today" : n + " day" + (n === 1 ? "" : "s") + " ago";
const evTile = (label, value, sub = "", cls = "") =>
  `<div class="insight ${cls}"><span>${label}</span><b>${value}</b>${sub ? `<small class="muted">${sub}</small>` : ""}</div>`;

async function evaluationModal(id) {
  const E = await call("partyEvaluation", +id);
  if (!E) return;
  const sup = E.supplier;
  const t = E.totals;
  const bal = E.balance;
  const billWord = sup ? "Purchases" : "Billed";
  const maxBar = Math.max(1, ...E.months.map((m) => Math.max(m.billed, m.paid)));
  const bar = (v, cls) =>
    `<span class="evbar ${cls}" style="width:${Math.max(v > 0 ? 2 : 0, Math.round((v / maxBar) * 100))}%"></span>`;
  const ageTotal = E.open.ageing.reduce((a, b) => a + b.amount, 0);

  const tiles = [
    evTile(
      sup ? "We owe now" : "Owes us now",
      money(Math.abs(bal)) + (bal < 0 ? " advance" : ""),
      bal > 0 && E.open.oldest
        ? `oldest unpaid ${formatDate(E.open.oldest)} · ${E.open.days} days`
        : "",
      bal > 0 && E.open.days > 90 ? "bad" : "",
    ),
    evTile(
      "Last payment",
      E.lastPayment ? evDays(E.lastPayment.days) : "never",
      E.lastPayment ? `${money(E.lastPayment.amount)} on ${formatDate(E.lastPayment.date)}` : "",
      !E.lastPayment && bal > 0 ? "bad" : "",
    ),
    evTile(
      sup ? "Last purchase" : "Last bill",
      E.lastBill ? evDays(E.lastBill.days) : "none",
      E.lastBill ? `${money(E.lastBill.amount)} on ${formatDate(E.lastBill.date)}` : "",
    ),
    evTile(
      "Usual gap between payments",
      E.rhythm.paymentGap != null ? E.rhythm.paymentGap + " days" : "not enough payments",
      E.rhythm.longestPaymentGap != null ? `longest ${E.rhythm.longestPaymentGap} days` : "",
    ),
    evTile(
      sup ? "Buys from them every" : "Buys every",
      E.rhythm.billGap != null ? E.rhythm.billGap + " days" : "—",
      `${E.rhythm.activeMonths} of the last 12 months`,
    ),
    evTile(
      `${billWord} per month (last 6)`,
      money(E.rhythm.avgMonthly),
      E.rhythm.monthsOfPurchases != null
        ? `balance = ${E.rhythm.monthsOfPurchases} month(s) of purchases`
        : "",
      E.rhythm.monthsOfPurchases >= 3 ? "bad" : "",
    ),
    evTile(
      `Total ${billWord.toLowerCase()}`,
      money(t.billed),
      `${t.bills} bill(s) · average ${formatNumber(t.avgBill)} · biggest ${formatNumber(t.biggestBill)}`,
    ),
    evTile(
      "Total paid",
      money(t.paid),
      `${t.payments} payment(s) · average ${formatNumber(t.avgPayment)}${t.collected != null ? ` · ${t.collected}% of what was due` : ""}`,
    ),
    evTile(
      "Highest balance ever",
      money(E.peak.balance),
      E.peak.date ? "on " + formatDate(E.peak.date) : "",
    ),
    evTile(
      "Balance 90 days ago",
      money(E.trend.balance90),
      bal > E.trend.balance90
        ? "▲ it has grown since"
        : bal < E.trend.balance90
          ? "▼ it has come down"
          : "unchanged",
      bal > E.trend.balance90 && bal > 0 ? "bad" : "",
    ),
  ];

  setReport(
    "Evaluation " + safeName(E.party.name),
    ["Month", billWord, "Paid", "Balance at month end"],
    E.months.map((m) => [
      m.month,
      formatNumber(m.billed),
      formatNumber(m.paid),
      formatNumber(m.balance),
    ]),
    `${bizName(E.party.business)}   ${E.activity.label} · ${E.paying.label}   Balance ${formatNumber(bal)}`,
  );
  openModal(`<div class="sb">
      <div>
        <h3 class="u-m0">${icon("clipboard-data")} Evaluation — ${escapeHtml(E.party.name)}</h3>
        <div class="muted" style="font-size:12px;margin-top:2px">${escapeHtml(bizName(E.party.business))} · ${sup ? "supplier" : "customer"}${E.since ? ` · on the books since ${formatDate(E.since)} (${Math.round(E.daysKnown / 30.4)} months)` : ""}${E.party.phone ? " · " + escapeHtml(E.party.phone) : ""}</div>
      </div>
      <div class="flex">
        <span class="chip ${EV_CHIP[E.activity.key] || ""}" id="evact">${escapeHtml(E.activity.label)}</span>
        <span class="chip ${EV_CHIP[E.paying.key] || ""}" id="evpay">${escapeHtml(E.paying.label)}</span>
      </div>
    </div>
    <ul class="evnotes" id="evnotes">${E.notes.map((n) => `<li class="${EV_TONE[n.tone] || ""}">${escapeHtml(n.text)}</li>`).join("") || '<li class="muted">Nothing recorded on this account yet.</li>'}</ul>
    <div class="insights u-mt8" id="evtiles">${tiles.join("")}</div>
    ${
      bal > 0 && ageTotal > 0
        ? `<h4 class="evh">How old is the unpaid amount</h4>
    <div class="evage" id="evage">${E.open.ageing
      .map(
        (a, i) =>
          `<div class="${a.amount > 0 && i === 3 ? "bad" : a.amount > 0 && i === 2 ? "warn" : ""}"><span>${a.label}</span><b>${formatNumber(a.amount)}</b><small class="muted">${Math.round((a.amount / ageTotal) * 100)}%</small></div>`,
      )
      .join("")}</div>`
        : ""
    }
    <div class="evcols">
      <div>
        <h4 class="evh">Month by month (last 12)</h4>
        <div class="tablewrap" style="max-height:44vh">
          <table id="evmonths">
            <thead><tr><th>Month</th><th class="n">${billWord}</th><th class="n">Paid</th><th style="width:34%">${billWord} <span class="evkey b"></span> · paid <span class="evkey p"></span></th><th class="n">Balance</th></tr></thead>
            <tbody>${E.months
              .map(
                (m) =>
                  `<tr><td>${escapeHtml(m.month)}</td><td class="n">${m.billed ? formatNumber(m.billed) : ""}</td><td class="n">${m.paid ? formatNumber(m.paid) : ""}</td><td><div class="evbars">${bar(m.billed, "b")}${bar(m.paid, "p")}</div></td><td class="n b">${formatNumber(m.balance)}</td></tr>`,
              )
              .join("")}</tbody>
          </table>
        </div>
      </div>
      <div>
        <h4 class="evh">Recent payments</h4>
        ${
          E.recentPayments.length
            ? `<table><tbody>${E.recentPayments.map((p) => `<tr><td>${formatDate(p.date)}</td><td class="muted u-fs12">${escapeHtml(p.ref)}${p.note ? " · " + escapeHtml(p.note) : ""}</td><td class="n b">${formatNumber(p.amount)}</td></tr>`).join("")}</tbody></table>`
            : '<div class="muted u-fs12">No payment yet.</div>'
        }
        ${
          E.products.length
            ? `<h4 class="evh">What they buy most</h4>
        <table><thead><tr><th>Product</th><th class="n">Qty</th><th class="n">Amount</th><th>Last</th></tr></thead><tbody>${E.products.map((p) => `<tr><td>${escapeHtml(p.product)}</td><td class="n">${formatQty(p.qty)} ${escapeHtml(p.unit || "")}</td><td class="n">${formatNumber(p.amount)}</td><td class="muted u-fs12">${formatDate(p.last)}</td></tr>`).join("")}</tbody></table>`
            : ""
        }
        <h4 class="evh">For the record</h4>
        <div class="muted" style="font-size:12px;line-height:1.6">
          Opening balance ${formatNumber(t.opening)} · returns ${t.returns} · reversed entries ${t.reversals} · discounts allowed ${formatNumber(t.discounts)}${party(E.party.id) && profileGaps(party(E.party.id)).length ? ` · profile missing: ${escapeHtml(profileGaps(party(E.party.id)).join(", "))}` : ""}
        </div>
      </div>
    </div>
    <div class="sb u-mt10">
      <span class="muted u-fs11 help">Worked out from the ledger as at ${formatDate(E.today)}. Payments are set against the oldest unpaid amount first.</span>
      <div class="flex">
        <button class="btn sec" onclick='window.__x("Evaluation ${escapeHtml(safeName(E.party.name))}")'>${icon("download")} Excel</button>
        <button class="btn sec" onclick='window.__p("Evaluation ${escapeHtml(safeName(E.party.name))}")'>${icon("filetype-pdf")} PDF</button>
        <button class="btn sec" onclick="partyLedgerModal(${E.party.id})">${icon("journal-text")} Ledger</button>
        ${!sup && bal > 0 ? `<button class="btn sec" onclick="reminderModal('balance',${E.party.id})">${icon("chat-dots")} Reminder</button>` : ""}
        <button class="btn sec" onclick="closeModal()">Close</button>
      </div>
    </div>`);
  document.getElementById("modal").classList.add("full");
}

/* ===================== ALERTS (Khosa Traders Reminders tab and its bell) =====================
   What needs attention today: dead money, overdue, no payment, waiting orders
   (db:accountAlerts → src/db/accountalerts.js). Loaded in the background; a posting makes it stale. */
let ktAlerts = null,
  ktAlertsFor = "",
  ktAlertsBusy = false,
  ktAlertsAgain = false,
  alKind = "";
// the business the alerts are for: the counter's own, or the one the admin pages show
const alertBiz = () => (mode === "office" ? bizF || shownBusiness() : shownBusiness());
const alertsReady = () => ktAlerts && ktAlertsFor === alertBiz();
function drawBell() {
  const b = document.getElementById("bellN");
  if (!b) return;
  // only what is due today: promises due or broken, and call-backs (owner 2026-12-10)
  const n = alertsReady() ? ktAlerts.collections?.counts.today || 0 : 0;
  b.hidden = !n;
  b.textContent = n || "";
  b.title = n ? `${n} promise(s) or call-back(s) due today` : "";
}
async function loadAlerts() {
  // asked again while working (a note or posting just changed things): work it out once more,
  // so an older answer never stays on screen
  if (ktAlertsBusy) {
    ktAlertsAgain = true;
    return;
  }
  ktAlertsBusy = true;
  let biz, r;
  do {
    ktAlertsAgain = false;
    biz = alertBiz();
    r = await window.db.accountAlerts(biz);
  } while (ktAlertsAgain);
  ktAlertsBusy = false;
  ktAlerts = r.ok
    ? r.data
    : {
        alerts: [],
        groups: [],
        counts: { urgent: 0, watch: 0, note: 0, urgentAccounts: 0 },
        summary: null,
        error: r.error,
      };
  ktAlertsFor = biz;
  drawBell();
  if (document.getElementById("collist")) drawCollections();
  else if (document.getElementById("allist")) drawAlerts();
  if (typeof drawCustInfo === "function" && mode !== "office") drawCustInfo();
}
const AL_LEVEL = { urgent: "danger", watch: "warn", note: "" };
function drawAlerts() {
  const box = document.getElementById("allist");
  if (!box) return;
  if (!alertsReady()) {
    box.innerHTML = '<div class="empty waiting">Working out the alerts…</div>';
    return;
  }
  const A = ktAlerts;
  if (A.error) {
    box.innerHTML = `<div class="empty">Could not work out the alerts: ${escapeHtml(A.error)}</div>`;
    return;
  }
  const s = A.summary;
  const list = A.alerts.filter((a) => !alKind || a.kind === alKind);
  const tile = (label, value, sub, cls = "") =>
    `<div class="insight ${cls}"><span>${label}</span><b>${value}</b><small class="muted">${sub}</small></div>`;
  const chip = (g) =>
    `<button class="alchip ${AL_LEVEL[g.level]} ${alKind === g.kind ? "on" : ""}" data-k="${g.kind}" onclick="alKind=alKind==='${g.kind}'?'':'${g.kind}';drawAlerts()">${escapeHtml(g.title)} <b>${g.count}</b></button>`;
  const office = mode === "office";
  const act = (a) => {
    if (office)
      return a.kind === "order"
        ? ""
        : `<button class="btn sm sec" onclick="evaluationModal(${a.party_id})">${icon("clipboard-data")} Evaluation</button><button class="btn sm sec" onclick="partyLedgerModal(${a.party_id})">${icon("journal-text")} Ledger</button>`;
    if (a.kind === "order")
      return a.supplier
        ? `<button class="btn sm sec" onclick="stockOrders()">Open orders</button>`
        : `<button class="btn sm sec" onclick="orderToBill(${a.order_id})">Make invoice</button>`;
    return `<button class="btn sm sec" onclick="evaluationModal(${a.party_id})">${icon("clipboard-data")} Evaluation</button>${!a.supplier && a.balance > 0 ? `<button class="btn sm sec" title="Ready reminder message" onclick="reminderModal('balance',${a.party_id})">${icon("chat-dots")}</button>` : ""}<button class="btn sm sec" onclick="accountPay(${a.party_id})">${a.supplier ? "Pay" : "Open"}</button>`;
  };
  box.innerHTML = `<div class="insights" id="altiles">
      ${tile("Customers owe us", money(s.receivable), `${s.abc.A.n} account(s) hold ${A.rules?.abcA ?? 80}% of it (class A)`)}
      ${tile("Dead money", money(s.dead), `${s.deadPct}% of what is owed: stopped buying, not paying`, s.dead ? "bad" : "")}
      ${tile("Older than 90 days", money(s.over90), "dead money plus old unpaid bills", s.over90 ? "bad" : "")}
      ${tile("Never paid anything", money(s.neverPaid), `accounts older than ${A.rules?.noPayDays ?? 30} days`)}
      ${tile("We owe suppliers", money(s.payable), "from these books")}
    </div>
    <div class="alchips" id="alchips"><button class="alchip ${alKind ? "" : "on"}" onclick="alKind='';drawAlerts()">All <b>${A.alerts.length}</b></button>${A.groups.map(chip).join("")}</div>
    ${
      list.length
        ? `<div class="tablewrap" style="margin-top:8px;max-height:calc(100vh - 360px)">
      <table id="altable">
        <thead><tr><th></th><th>Account</th><th>What</th><th class="n">Amount</th><th></th></tr></thead>
        <tbody>${list
          .map(
            (a) =>
              `<tr><td><span class="aldot ${AL_LEVEL[a.level]}" title="${a.level}"></span></td><td class="b">${escapeHtml(a.name)}<div class="muted" style="font-size:11px;font-weight:400">${escapeHtml(A.groups.find((g) => g.kind === a.kind)?.title || "")}</div></td><td>${escapeHtml(a.text)}</td><td class="n b">${a.amount ? formatNumber(a.amount) : ""}</td><td class="u-nowrap">${act(a)}</td></tr>`,
          )
          .join("")}</tbody>
      </table>
    </div>`
        : '<div class="empty">Nothing needs attention here.</div>'
    }
    <div class="muted u-fs11 u-mt6 help">As at ${formatDate(A.today)}. Red = act now, amber = watch, grey = for information.</div>`;
}

/* ===================== COLLECTIONS (owner 2026-12-10, "Reorganise reminders") =====================
   Built on the same load as the alerts (db:accountAlerts → .collections, src/db/collections.js).
   Today = promises due or broken and call-backs (the bell). This week = the biggest balances nobody
   is following. Promises. Clean-up = dead money and disputed balances (a one-time job). After a call
   the person notes what happened (followUpModal): that takes the account off the list. */
let colTab = "today";
const COL_TABS = [
  ["today", "Today"],
  ["week", "This week"],
  ["promises", "Promises"],
  ["cleanup", "Clean-up"],
  ["all", "All alerts"],
];
const COL_WHY = {
  due: ["warn", "promise due today"],
  broken: ["danger", "promise broken"],
  call_back: ["", "call back today"],
  dead: ["danger", "stopped buying, still owes"],
  dispute: ["warn", "says the balance is wrong"],
  ask_owner: ["warn", "owner to decide"],
  waiting: ["", "waiting"],
  kept: ["ok", "kept"],
};
const colChip = (k) => `<span class="chip ${COL_WHY[k][0]}">${COL_WHY[k][1]}</span>`;
function colLast(f) {
  if (!f) return '<span class="muted">not called yet</span>';
  const what =
    f.outcome === "promise"
      ? `promised ${formatNumber(f.promise_amount)} by ${formatDate(f.promise_date)}`
      : f.outcome === "call_back"
        ? `call back ${formatDate(f.next_date)}`
        : f.outcome_text;
  return `${escapeHtml(what)}${f.note ? ` <span class="muted">· ${escapeHtml(f.note)}</span>` : ""} <span class="muted">(${escapeHtml(formatDate(f.created_at.slice(0, 10)))})</span>`;
}
function colActs(id, balance) {
  return `<button class="btn sm" onclick="followUpModal(${id})">${icon("telephone")} Note call</button>${balance > 0 ? ` <button class="btn sm sec" title="Ready reminder message" onclick="reminderModal('balance',${id})">${icon("chat-dots")}</button>` : ""} <button class="btn sm sec" title="Statement" onclick="partyLedgerModal(${id})">${icon("journal-text")}</button>`;
}
function drawCollections() {
  const box = document.getElementById("collist");
  if (!box) return;
  if (!alertsReady()) {
    box.innerHTML = '<div class="empty waiting">Working out the list…</div>';
    return;
  }
  const A = ktAlerts,
    C = A.collections;
  if (A.error || !C) {
    box.innerHTML = `<div class="empty">Could not work out the list: ${escapeHtml(A.error || "")}</div>`;
    return;
  }
  const n = {
    today: C.counts.today,
    week: C.counts.week,
    promises: C.counts.promisesOpen,
    cleanup: C.counts.cleanup,
    all: A.alerts.length,
  };
  const seg = `<div class="seg" id="colseg">${COL_TABS.map(([k, l]) => `<button data-k="${k}" class="${colTab === k ? "on" : ""}" onclick="colTab='${k}';drawCollections()">${l} <b>${n[k]}</b></button>`).join("")}</div>`;
  const table = (head, rows, empty) =>
    rows.length
      ? `<div class="tablewrap" style="margin-top:6px;max-height:calc(100vh - 330px)"><table id="coltable"><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`
      : `<div class="empty">${empty}</div>`;
  let body = "";
  if (colTab === "today")
    body =
      `<div class="hint help">Promises due today or broken, and calls to make again today. Note what happened after each call and it leaves this list: the bell counts these.</div>` +
      table(
        "<th>Customer</th><th>What</th><th class='n'>Owes</th><th>Last note</th><th></th>",
        C.today.map(
          (r) =>
            `<tr><td class="b">${escapeHtml(r.name)}</td><td>${colChip(r.why)}${r.paid ? ` <span class="muted">paid ${stNumber(r.paid)} since</span>` : ""}</td><td class="n b">${stNumber(r.balance)}</td><td>${colLast(r.last)}</td><td class="u-nowrap">${colActs(r.party_id, r.balance)}</td></tr>`,
        ),
        "Nothing due today.",
      );
  else if (colTab === "week")
    body =
      `<div class="hint">The ${C.counts.week} biggest balances to chase (${stMoney(C.totals.week)}) that nobody is following yet${C.weekMore ? `; ${C.weekMore} more after these` : ""}.<span class="help"> Call, then note what they said: a promise or call-back keeps them off this list until its date.</span></div>` +
      table(
        "<th>Customer</th><th>Why</th><th class='n'>Owes</th><th>Last contact</th><th></th>",
        C.week.map(
          (r) =>
            `<tr><td class="b">${escapeHtml(r.name)}</td><td class="u-fs12">${r.reasons.map(escapeHtml).join("<br>")}</td><td class="n b">${stNumber(r.balance)}</td><td>${colLast(r.last)}${r.lastMessage ? `<div class="muted u-fs11">message sent ${escapeHtml(formatDate(r.lastMessage))}</div>` : ""}</td><td class="u-nowrap">${colActs(r.party_id, r.balance)}</td></tr>`,
        ),
        "Nobody to chase this week.",
      );
  else if (colTab === "promises")
    body =
      `<div class="hint">Open promises: ${stMoney(C.totals.promised)}, of which ${stMoney(C.totals.promisedPaid)} has come in.<span class="help"> A promise is kept when the payments since it was made reach the amount.</span></div>` +
      table(
        "<th>Customer</th><th class='n'>Promised</th><th>By</th><th class='n'>Paid since</th><th></th><th></th>",
        C.promises.map(
          (r) =>
            `<tr><td class="b">${escapeHtml(r.name)}</td><td class="n">${stNumber(r.last.promise_amount)}</td><td>${escapeHtml(formatDate(r.last.promise_date))}</td><td class="n">${stNumber(r.paid)}</td><td>${colChip(r.status)}${r.status === "broken" ? ` <span class="muted">${r.late}d late</span>` : ""}</td><td class="u-nowrap">${colActs(r.party_id, r.balance)}</td></tr>`,
        ),
        "No promises noted.",
      );
  else if (colTab === "cleanup")
    body =
      `<div class="hint help">A one-time job, not a daily alarm: customers who stopped buying but still owe, and balances a customer disputes. For each one: confirm the balance with the customer, get a promise, or note "Owner to decide" (settle or write off is the owner's decision in the books). Total ${stMoney(C.totals.cleanup)}.</div>` +
      table(
        "<th>Customer</th><th>Why</th><th class='n'>Owes</th><th>Last note</th><th></th>",
        C.cleanup.map(
          (r) =>
            `<tr><td class="b">${escapeHtml(r.name)}</td><td>${colChip(r.why)}${r.reason ? `<div class="muted u-fs11">${escapeHtml(r.reason)}</div>` : ""}</td><td class="n b">${stNumber(r.balance)}</td><td>${colLast(r.last)}</td><td class="u-nowrap">${colActs(r.party_id, r.balance)}</td></tr>`,
        ),
        "Nothing to clean up.",
      );
  else body = '<div id="allist"></div>';
  box.innerHTML = seg + body;
  if (colTab === "all") drawAlerts();
}
const collectionsBox = () => `<div id="collist"></div>`;
function showCollections(box) {
  box.innerHTML = collectionsBox();
  drawCollections();
  if (!alertsReady()) loadAlerts();
}

/* ---- after a call: what happened ---- */
let fuParty = null;
const FU_OUT = [
  ["promise", "Promised to pay"],
  ["call_back", "Call back later"],
  ["confirmed", "Agrees the balance"],
  ["dispute", "Says the balance is wrong"],
  ["ask_owner", "Owner to decide"],
  ["note", "Other note"],
];
async function followUpModal(id) {
  const p = party(id);
  if (!p) return;
  fuParty = id;
  const r = await window.db.followUps(id);
  const past = r.ok ? r.data : [];
  openModal(`<h3>${icon("telephone")} After the call — ${escapeHtml(p.name)}</h3>
    <p style="margin:2px 0 8px">Owes <b>${money(Math.max(0, p.balance))}</b>${p.whatsapp || p.phone ? ` · ${escapeHtml(p.whatsapp || p.phone)}` : ""}</p>
    <div class="seg" id="fuout">${FU_OUT.map(([k, l], i) => `<button data-k="${k}" class="${i ? "" : "on"}" onclick="fuPick('${k}')">${l}</button>`).join("")}</div>
    <div class="row u-mt8">
      <div class="fld sm" data-for="promise"><label>Amount promised</label><input id="fu_amt" type="number" min="1" step="1000" placeholder="the amount they said"></div>
      <div class="fld sm" data-for="promise"><label>By (date)</label><input id="fu_date" type="date" min="${today()}" value="${addDays(today(), 7)}"></div>
      <div class="fld sm" data-for="call_back" hidden><label>Call again on</label><input id="fu_next" type="date" min="${today()}" value="${addDays(today(), 3)}"></div>
    </div>
    <div class="fld u-mt6"><label id="fu_nl">Note (optional)</label><input id="fu_note" placeholder="what they said"></div>
    ${
      past.length
        ? `<div class="u-mt10"><label class="u-fs12">Earlier notes</label><div class="tablewrap" style="max-height:22vh"><table><tbody>${past
            .slice(0, 20)
            .map(
              (f) =>
                `<tr><td class="muted u-nowrap">${escapeHtml(formatDate(f.created_at.slice(0, 10)))}</td><td>${colLast({ ...f, created_at: f.created_at })}</td><td class="muted">${escapeHtml(f.user_name || "")}</td></tr>`,
            )
            .join("")}</tbody></table></div></div>`
        : ""
    }
    <div class="sb u-mt12"><span class="muted u-fs11 help">Notes are kept as a record. A new note replaces the last one on the list. No money moves here.</span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveFollowUp()">Save</button></div>
    </div>`);
  fuPick("promise");
}
function fuPick(k) {
  document
    .querySelectorAll("#fuout button")
    .forEach((b) => b.classList.toggle("on", b.dataset.k === k));
  document.querySelectorAll("[data-for]").forEach((d) => (d.hidden = d.dataset.for !== k));
  const need = ["dispute", "ask_owner", "note"].includes(k);
  document.getElementById("fu_nl").textContent = need ? "Note (needed)" : "Note (optional)";
}
async function saveFollowUp() {
  const button = document.querySelector('#modal [onclick="saveFollowUp()"]');
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    await postFollowUp();
  } finally {
    button.disabled = false;
  }
}
async function postFollowUp() {
  const g = (x) => (document.getElementById(x)?.value || "").trim();
  const outcome = document.querySelector("#fuout button.on")?.dataset.k;
  const r = await window.db.addFollowUp({
    party_id: fuParty,
    outcome,
    promise_amount: outcome === "promise" ? g("fu_amt") : undefined,
    promise_date: outcome === "promise" ? g("fu_date") : undefined,
    next_date: outcome === "call_back" ? g("fu_next") : undefined,
    note: g("fu_note"),
  });
  if (!r.ok) {
    toast(r.error, 3000);
    return;
  }
  closeModal();
  toast("✓ Noted");
  ktAlerts = null;
  loadAlerts();
}
