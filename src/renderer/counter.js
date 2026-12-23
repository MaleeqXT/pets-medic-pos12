"use strict";
/* ===================== COUNTER (no cost / markup / profit anywhere) ===================== */
const COUNTER_SCREENS = {
  sale: (v) => saleScreen(v),
  opd: (v) => opdScreen(v),
  expense: (v) => expenseScreen(v),
  recovery: (v) => recoveryScreen(v),
  suppay: (v) => supPayScreen(v),
  summary: (v) => summaryScreen(v),
  accounts: (v) => accountsScreen(v),
  orders: (v) => ordersScreen(v),
  vouchers: (v) => vouchersScreen(v),
  transfers: (v) => transfersScreen(v),
  reminders: (v) => remindersScreen(v),
  stock: (v) => stockScreen(v),
};
function counter(v) {
  COUNTER_SCREENS[cSub](v);
}

// Today screen: only today (owner, 2026-12-23). Earlier days and period reports are in the dashboard
// (Owner report → Day-end report). A mistake found later is reversed today and listed under
// "Corrections to earlier days", so a closed day keeps the figures it was closed with.
function summaryScreen(v) {
  const d = today(),
    closed = isDayClosed(d);
  const on = (x) => x.date === d && x.business === shownBusiness();
  const sales = appData.sales.filter(on),
    opd = appData.opd.filter(on),
    exp = appData.expenses.filter(on);
  const rec = appData.payments.filter((p) => p.direction === "in" && on(p)),
    sup = appData.payments.filter((p) => p.direction === "out" && on(p));
  const vou = appData.vouchers.filter(on);
  const adv = (appData.advances || []).filter(on),
    aTot = adv.reduce((a, x) => a + x.amount, 0);
  const sTot = sales.reduce((a, s) => a + saleRev(s), 0),
    oTot = opd.reduce((a, o) => a + opdTotal(o), 0),
    eTot = exp.reduce((a, e) => a + e.amount, 0);
  const recT = rec.reduce((a, p) => a + p.amount, 0),
    supT = sup.reduce((a, p) => a + p.amount, 0);
  const split = moneySplit(sales, opd, rec);
  const back = returnsOf(sales);

  v.appendChild(
    makeElement(`<div class="scr u-mb10">
        <div class="sb">
          <div class="flex"><b>${icon("calendar3")} Today, ${escapeHtml(formatDate(d))}</b>
        ${closed ? `<span class="chip">${icon("lock")} Day closed</span>` : '<span class="chip ok">Open</span>'}
        ${closed ? `<button class="btn sm sec" onclick="reopenDayModal('${d}')">Reopen day</button>` : ""}</div>
          <div class="flex"><button class="btn sm" id="daypdf" onclick="dayReportPdf(this)" title="Everything of today: sales, money, products sold, credit customers, every entry">${icon("filetype-pdf")} Today's report PDF</button></div>
        </div>
      </div>`),
  );

  v.appendChild(
    makeElement(`<div class="kpi-row">
        <div class="kpi">
          <div class="l">${back.count ? "Sales (returns taken out)" : "Sales"}</div>
          <div class="v">${money(sTot)}</div>
        </div>
    ${
      back.count
        ? `<div class="kpi d" id="kpiret">
        <div class="l">Returns (${back.count})</div>
        <div class="v">${money(back.total)}</div>
      </div>`
        : ""
    }
    ${
      isKT()
        ? ""
        : `<div class="kpi o">
        <div class="l">OPD</div>
        <div class="v">${money(oTot)}</div>
      </div>`
    }
        <div class="kpi d">
          <div class="l">Expenses</div>
          <div class="v">${money(eTot)}</div>
        </div>
    ${
      adv.length
        ? `<div class="kpi d" id="kpiadv">
        <div class="l">Staff advances</div>
        <div class="v">${money(aTot)}</div>
      </div>`
        : ""
    }
        <div class="kpi">
          <div class="l">Recoveries</div>
          <div class="v s">${money(recT)}</div>
        </div>
        <div class="kpi">
          <div class="l">Supplier paid</div>
          <div class="v s">${money(supT)}</div>
        </div>
        <div class="kpi credit">
          <div class="l">Credit given</div>
          <div class="v neg">${money(split.credit)}</div>
        </div>
        <div class="kpi">
          <div class="l">Bills</div>
          <div class="v s">${sales.filter((s) => !s.isReversal && !s.isReturn).length + opd.filter((o) => !o.isReversal).length}</div>
        </div>
      </div>`),
  );
  v.appendChild(moneySplitCard(split, returnsText(back)));
  const hasCount = appData.cashCounts.some((c) => c.date === d);
  if (hasCount)
    v.appendChild(
      makeElement(`<div class="scr daysum u-mb10">
          <div class="sb">
            <div>
              <h3 class="u-m0">${icon("clipboard-check")} Day summary</h3>
              <div class="muted u-fs12">Your count compared with the day's sales, payments and expenses. Save it as a picture and send it to the owner.</div>
            </div>
            <button class="btn" onclick="daySummaryModal('${d}')">${icon("file-earmark-text")} Show day summary</button>
          </div>
        </div>`),
    );
  if (!closed && !appData.meta.otherDrawer) v.appendChild(cashCountCard(d));
  {
    // Stock alerts: a sale is never blocked when stock shows 0 (deliveries are sometimes
    // entered late), but staff see what is running out so it can be ordered or entered.
    const counted = appData.products.filter(
      (p) => p.business === shownBusiness() && p.active && !p.isService && p.counted,
    );
    const out = counted.filter((p) => p.qty <= 0),
      low = counted.filter((p) => p.qty > 0 && p.qty <= lowOf(p));
    const names = (list) =>
      list
        .slice(0, 12)
        .map((p) => escapeHtml(p.name) + (p.qty ? ` (${formatQty(p.qty)})` : ""))
        .join(", ") + (list.length > 12 ? "…" : "");
    if (out.length || low.length)
      v.appendChild(
        makeElement(`<div class="scr u-mb10">
            <h3 class="u-m-0-0-6">${icon("box-seam")} Stock running out</h3>
      ${
        out.length
          ? `<div style="font-size:12px;margin-bottom:4px"><span class="chip danger">out ${out.length}</span> ${names(out)}
        </div>`
          : ""
      }
      ${
        low.length
          ? `<div class="u-fs12"><span class="chip warn">low ${low.length}</span> ${names(low)}
        </div>`
          : ""
      }
            <div class="muted u-fs11 u-mt4">If it is on the shelf, tell the owner so the delivery gets entered.${isKT() ? ` To order: ${icon("pencil-square")} Orders → ${icon("lightning-charge")} Fill from low stock.` : " If it has run out, tell the owner what to order."}</div>
          </div>`),
      );
  }

  const row = (x, table, type, who, amt, mop) => ({ x, table, type, who, amt, mop });
  const acts = [
    ...sales.map((s) =>
      row(
        s,
        s.table || "sales",
        s.isReturn ? "Return" : "Sale",
        (party(s.customerId)?.name || "Walk-in") + (s.isReturn ? soldText(s) : ""),
        saleRev(s),
        s.mop,
      ),
    ),
    ...opd.map((o) => row(o, "opd", "OPD", o.patientName || "walk-in", opdTotal(o), o.mop)),
    ...exp.map((e) => row(e, "expenses", "Expense", e.note || e.cat, -e.amount, e.mop)),
    ...adv.map((a) =>
      row(
        a,
        "staff_advances",
        "Advance",
        a.name + (a.note && !a.isReversal ? " · " + a.note : ""),
        -a.amount,
        a.mop,
      ),
    ),
    ...rec.map((p) =>
      row(p, "payments", "Recovery", party(p.partyId)?.name || "-", p.amount, p.mop),
    ),
    ...sup.map((p) =>
      row(p, "payments", "Supplier pay", party(p.partyId)?.name || "-", -p.amount, p.mop),
    ),
    ...vou.map((x) =>
      row(
        x,
        "vouchers",
        VOUCHER_LABEL[x.kind],
        voucherText(x),
        x.kind === "income" ? x.amount : x.kind === "cashout" ? -x.amount : 0,
        x.from || x.to,
      ),
    ),
  ].sort((a, b) => (b.x.time || "").localeCompare(a.x.time || ""));

  const title = "Today's entries";
  // A reversal made on this day of an entry from an earlier day is a correction to that day.
  const origDate = (a) => (a.x.isReversal ? findEntry(a.table, a.x.refId)?.date : null);
  const corrections = acts.filter((a) => {
    const o = origDate(a);
    return o && o < d;
  });
  const normal = acts.filter((a) => !corrections.includes(a));
  const entryRows = (list, showOrig) =>
    list
      .map(
        (
          a,
        ) => `<tr${revStyle(a.x)}><td>${escapeHtml(a.x.time || "")}</td><td><span class="chip">${escapeHtml(a.type)}</span></td><td class="u-nowrap">${escapeHtml(a.x.isReversal ? a.x.refNo : a.x.no)}</td>
      <td>${escapeHtml(a.who)}${a.type === "Sale" ? returnedMark(a.x) : ""}${a.x.isReversal ? " — " + escapeHtml(a.x.note) : ""}${showOrig ? ` <span class="muted">(entry of ${escapeHtml(origDate(a))})</span>` : ""}</td><td>${a.type === "Sale" || a.type === "OPD" ? payLabel(a.mop, a.x.total - a.x.paid) : escapeHtml(a.mop || "")}</td>
      <td class="n ${a.amt < 0 ? "neg" : ""}">${formatNumber(a.amt)}</td><td>${revCell(a.table, a.x, a.type.toLowerCase())}</td>
          </tr>`,
      )
      .join("");
  const table = (list, showOrig) =>
    `<div class="tablewrap"><table><thead>${DAY_HEAD}</thead><tbody>${entryRows(list, showOrig)}</tbody></table></div>`;
  dayEntries = {
    title,
    count: acts.length,
    rows: entryRows(normal, false) + entryRows(corrections, true),
    top: topSold(sales, opd),
  };
  const c = makeElement(
    `<div class="scr">
        <div class="sb u-mb8">
          <h3 class="u-m0">${title}</h3>
          ${acts.length ? `<div class="flex"><span class="muted">${normal.length > DAY_ROWS ? `Latest ${DAY_ROWS} of ${normal.length}` : `${normal.length} entries`}</span><button class="iconbtn" id="dayfull" title="Full screen: every entry and the most sold items" aria-label="Full screen" onclick="dayEntriesFull()">${icon("arrows-fullscreen")}</button></div>` : ""}
        </div>
      </div>`,
  );
  c.appendChild(
    makeElement(
      normal.length
        ? table(normal.slice(0, DAY_ROWS), false)
        : '<div class="empty">No entries yet today.</div>',
    ),
  );
  if (corrections.length)
    c.appendChild(
      makeElement(
        `<div>
            <h3 style="margin:12px 0 6px">Corrections to earlier days</h3>${table(corrections, true)}
          </div>`,
      ),
    );
  v.appendChild(c);
}
// The Today screen lists the latest 20 entries; full screen shows them all (owner, 2026-12-19).
const DAY_ROWS = 20;
const DAY_HEAD =
  '<tr><th>Time</th><th>Type</th><th>Number</th><th>Detail</th><th>Pay</th><th class="n">Amount</th><th></th></tr>';
let dayEntries = null; // what the full-screen view shows: set each time the screen is drawn
// Products by quantity sold, returns and reversed bills taken out.
function topSold(sales, opd, max = 10) {
  const sold = new Map();
  const lines = [...sales.flatMap((s) => s.lines || []), ...opd.flatMap((o) => o.products || [])];
  for (const l of lines) {
    const x = sold.get(l.productId) || { p: prod(l.productId), qty: 0, amount: 0 };
    x.qty += l.qtyBase;
    x.amount += l.amount;
    sold.set(l.productId, x);
  }
  return [...sold.values()]
    .filter((x) => x.p && !x.p.isService && x.qty > 0.0005)
    .sort((a, b) => b.qty - a.qty || b.amount - a.amount)
    .slice(0, max);
}
function dayEntriesFull() {
  const { title, count, rows, top } = dayEntries;
  fullList(title, "", DAY_HEAD, rows, `<span class="b">${count} entries</span>`);
  if (!top.length) return;
  const box = makeElement(`<div class="topsold" id="topsold">
      <b>${icon("trophy")} Most sold</b>
      ${top.map((x, i) => `<span class="chip">${i + 1}. ${escapeHtml(x.p.name)} <b>${formatQty(x.qty)} ${escapeHtml(x.p.unit || "PCS")}</b></span>`).join("")}
    </div>`);
  document.querySelector("#modal .fullwrap").before(box);
}
// Money taken in on a day, split by how it was paid, plus what was left on customers' accounts.
// Sales and OPD count what was received; recoveries count in full. Returns net out.
function moneySplit(sales, opd, recoveries) {
  const byMethod = {};
  let credit = 0;
  const add = (method, amount) => {
    if (amount) byMethod[method] = (byMethod[method] || 0) + amount;
  };
  for (const bill of [...sales, ...opd]) {
    if (bill.mop !== "Credit") add(bill.mop, bill.paid);
    credit += bill.total - bill.paid;
  }
  for (const p of recoveries) add(p.mop, p.amount);
  const methods = [...new Set([...moneyModes(), ...Object.keys(byMethod)])];
  const total = Object.values(byMethod).reduce((a, x) => a + x, 0);
  return { byMethod, methods, credit, total };
}
// Returns made that day: their money left that day's drawer, whichever day the goods were sold
// (owner, 2026-12-20). The day of the sale keeps its figures.
const soldDay = (r) =>
  appData.sales.find((s) => !s.isReturn && s.id === r.returnOf)?.date || r.date;
const soldText = (r) => (soldDay(r) < r.date ? ` (sold ${formatDate(soldDay(r))})` : "");
function returnsOf(sales) {
  const list = sales.filter((s) => s.isReturn),
    older = list.filter((s) => soldDay(s) < s.date),
    sum = (rows, key) => -rows.reduce((a, s) => a + s[key], 0);
  return {
    count: list.filter((s) => !s.isReversal && !s.reversedBy).length,
    total: sum(list, "total"),
    cash: sum(
      list.filter((s) => s.mop === "Cash"),
      "paid",
    ),
    paid: sum(list, "paid"),
    olderPaid: sum(older, "paid"),
  };
}
const returnsText = (b) =>
  b.paid > 0
    ? `${money(b.paid)} given back for returns is already taken out${b.cash > 0 ? ` (${money(b.cash)} in cash)` : ""}.${b.olderPaid > 0 ? ` ${money(b.olderPaid)} of it was for goods sold on an earlier day.` : ""}`
    : "";
function moneySplitCard(split, note = "") {
  const box = (label, amount, cls = "") =>
    `<div class="mbox ${cls}"><span>${escapeHtml(label)}</span><b>${money(amount)}</b></div>`;
  return makeElement(`<div class="scr msplit u-mb10">
      <div class="sb">
        <h3 class="u-m0">${icon("wallet2")} Money collected by method</h3><span class="b">Total ${money(split.total)}</span>
      </div>
      <div class="mboxes">${split.methods.map((m) => box(m, split.byMethod[m] || 0)).join("")}${box("Credit (on account)", split.credit, "credit")}
      </div>
      ${note ? `<p class="muted u-fs12 u-m0 u-mt8" id="retnote">${icon("arrow-return-left")} ${note}</p>` : ""}
    </div>`);
}

// Finds the original of a reversal in the loaded lists.
function findEntry(table, id) {
  const list =
    {
      sales: appData.sales,
      sale_returns: appData.sales,
      opd: appData.opd,
      expenses: appData.expenses,
      payments: appData.payments,
      vouchers: appData.vouchers,
      staff_advances: appData.advances || [],
    }[table] || [];
  return list.find((x) => x.id === id && !x.isReversal && (x.table || table) === table);
}

// Day-close count: staff type what is physically in the drawer / each wallet without seeing what
// the system expects. Once a count is saved, the day summary compares it with the books (owner's
// decision 2026-12-03); every count, recounts included, stays in Reports → Day-end / Exceptions.
function cashCountCard(t) {
  const done = appData.cashCounts.filter((c) => c.date === t);
  return makeElement(`<div class="scr u-mb10">
      <div class="sb">
        <h3 class="u-m0">${icon("calculator")} Day-close count</h3>${done.length ? `<span class="chip ok">Counted at ${escapeHtml([...new Set(done.map((c) => c.time))].join(", "))}</span>` : '<span class="chip warn">Not counted yet today</span>'}
      </div>
      <div class="hint">At closing, count the cash drawer and check each wallet's balance, then type what you <b>actually have</b>. Leave a box empty if that method isn't used here.</div>
      <div class="row">${moneyModes()
        .filter((m) => m !== "Bank")
        .map(
          (m) =>
            `<div class="fld sm"><label>${escapeHtml(m)}</label><input class="ccin" data-m="${escapeHtml(m)}" type="number" min="0" placeholder="—"></div>`,
        )
        .join("")}
        <div class="fld"><label>Note</label><input id="ccn" placeholder="optional"></div>
        <div class="fld xs u-self-end"><button class="btn" onclick="saveCashCount()">Save count</button>
        </div>
      </div>
      <div class="sb u-mt10"><span class="muted u-fs12">${done.length ? "When nothing else will be entered today, close the day. Tomorrow starts fresh." : "Count first, then close the day."}</span>
      <button class="btn ${done.length ? "" : "sec"}" ${done.length ? "" : "disabled"} onclick="closeDay('${t}')">${icon("lock")} Close day</button>
      </div>
    </div>`);
}
let closeDayInProgress = false;
async function closeDay(day) {
  if (closeDayInProgress) return;
  closeDayInProgress = true;
  try {
    await closeDayConfirmed(day);
  } finally {
    closeDayInProgress = false;
  }
}
async function closeDayConfirmed(day) {
  if (
    !(await askConfirm(
      `Close ${formatDate(day)}? After closing, nothing more can be entered for this day unless it is reopened with a reason.`,
    ))
  )
    return;
  if (await call("closeDay", day)) {
    toast("✓ Day closed", 2500);
    await refresh();
    render();
    // The day's summary, with buttons to save it as a picture and to save the day files
    // (one Excel workbook: the day for people, the full books inside for the app) for the owner.
    daySummaryModal(day, true);
  }
}
// Day summary: the day's figures and the cashier's count side by side, with plain-language
// checks. Opens only after a count is saved, so the count itself is still done blind.
async function daySummaryModal(day, justClosed = false) {
  const sum = await call("daySummary", day);
  if (!sum) return;
  sum.credit = await loadCredit(day);
  const body = daySummaryDoc(day, sum);
  openModal(`<div class="sb u-mb8">
      <h3 class="u-m0">Day summary — ${escapeHtml(formatDate(day))}</h3>
      <div class="flex"><button class="btn" id="dsSave">${icon("image")} Save as picture</button><button class="btn sec" id="dsPdf">${icon("filetype-pdf")} PDF</button><button class="btn sec" id="dsXls">${icon("file-earmark-spreadsheet")} Excel</button><button class="btn ${justClosed ? "" : "sec"}" ${can("counter.dayfiles", "admin.group") ? "" : "hidden"} onclick="sendBranchFile('${day}')" title="One Excel file: the day for people to read, and the full books inside for any other PC to bring in">${icon("file-earmark-spreadsheet")} Save day files</button><button class="btn sec" onclick="closeModal()">Close</button>
      </div>
    </div>
    ${justClosed && can("counter.dayfiles", "admin.group") ? `<div class="hint u-mb8">${icon("check-circle")} Day closed. Press <b>Save day files</b> and send the Excel file to the owner or the other branches (USB or WhatsApp). It opens in Excel, and any PC can bring it in under All branches.</div>` : ""}
    <div class="stmtdoc" id="dsDoc"></div>`);
  document.getElementById("modal").classList.add("wide");
  showDoc(document.getElementById("dsDoc"), body);
  const name = `Day summary ${formatDate(day).replace(/\//g, "-")} ${placeName()}`;
  document.getElementById("dsSave").onclick = () => saveDocPicture(body, name);
  document.getElementById("dsPdf").onclick = () => saveDocPdf(body, name);
  document.getElementById("dsXls").onclick = () => docExcel(body, name);
}

function daySummaryDoc(day, sum) {
  const on = (x) => x.date === day && x.business === shownBusiness();
  const sales = appData.sales.filter((s) => on(s) && !s.isReturn),
    returns = appData.sales.filter((s) => on(s) && s.isReturn),
    opd = appData.opd.filter(on),
    exp = appData.expenses.filter(on),
    rec = appData.payments.filter((p) => p.direction === "in" && on(p)),
    sup = appData.payments.filter((p) => p.direction === "out" && on(p)),
    vou = appData.vouchers.filter(on),
    adv = (appData.advances || []).filter(on);
  const total = (list, f) => list.reduce((a, x) => a + f(x), 0);
  const billCount = (list) => list.filter((x) => !x.isReversal).length;
  const split = moneySplit([...sales, ...returns], opd, rec);
  const creditBills = [...sales, ...opd].filter((b) => b.total - b.paid > 0.5);

  const line = (label, count, amount, cls = "") =>
    `<tr class="${cls}"><td>${label}</td><td class="n">${count === "" ? "" : count}</td><td class="n">${formatNumber(amount)}</td></tr>`;
  const incomeRows = [
    line(
      "Sales",
      billCount(sales),
      total(sales, (s) => s.total),
    ),
    isKT()
      ? ""
      : line(
          "OPD visits",
          billCount(opd),
          total(opd, (o) => o.total),
        ),
    returns.length
      ? line(
          "Returns (goods brought back)",
          billCount(returns),
          total(returns, (s) => s.total),
        )
      : "",
    line(
      "Recoveries from customers",
      billCount(rec),
      total(rec, (p) => p.amount),
    ),
    line("Credit given (on account)", creditBills.length, split.credit, "rev"),
  ].join("");
  const income = vou.filter((x) => x.kind === "income");
  const cashouts = vou.filter((x) => x.kind === "cashout");
  const outRows = [
    line(
      "Expenses",
      billCount(exp),
      total(exp, (e) => e.amount),
    ),
    adv.length
      ? line(
          `Staff advances (${[...new Set(adv.filter((a) => !a.isReversal).map((a) => a.name))].map(escapeHtml).join(", ")})`,
          billCount(adv),
          total(adv, (a) => a.amount),
        )
      : "",
    line(
      "Paid to suppliers",
      billCount(sup),
      total(sup, (p) => p.amount),
    ),
    income.length
      ? line(
          "Other income",
          income.length,
          total(income, (x) => x.amount),
        )
      : "",
    cashouts.length
      ? line(
          "Cash taken out",
          cashouts.length,
          total(cashouts, (x) => x.amount),
        )
      : "",
  ].join("");

  const methodRows = sum.methods
    .map((m) => {
      const cls = Math.abs(m.difference) < 1 ? "ok" : "neg";
      const diff =
        Math.abs(m.difference) < 1
          ? "matches"
          : (m.difference > 0 ? "+" : "") +
            formatNumber(m.difference) +
            (m.difference > 0 ? " over" : " short");
      return `<tr><td><b>${escapeHtml(m.method)}</b> <span style="color:#8b8f96">${escapeHtml(m.countedAt)}</span></td><td class="n">${formatNumber(m.opening)}</td><td class="n">${formatNumber(m.in)}</td><td class="n">${formatNumber(m.out)}</td><td class="n">${formatNumber(m.expected)}</td><td class="n"><b>${formatNumber(m.counted)}</b></td><td class="n ${cls}"><b>${diff}</b></td></tr>`;
    })
    .join("");
  const short = sum.methods.reduce((a, m) => a + m.difference, 0);

  return `${docHeader("Day summary", formatDate(day))}
    <div class="doc-meta">
      <div><span>Date</span><b>${escapeHtml(formatDate(day))}</b></div>
      <div><span>Day</span><b>${isDayClosed(day) ? "Closed" : "Open"}</b></div>
      <div><span>Money counted at</span><b>${escapeHtml(sum.countedAt)}</b></div>
      <div><span>Bills</span><b>${billCount(sales) + billCount(opd)}</b></div>
    </div>
    ${countVerdict(sum)}
    <h4>Sales and money in</h4>
    <table>
      <thead><tr><th>What</th><th class="n">Entries</th><th class="n">Amount</th></tr></thead>
      <tbody>${incomeRows}</tbody>
    </table>
    ${returnsText(returnsOf(returns)) ? `<ul class="notes"><li>${returnsText(returnsOf(returns))}</li></ul>` : ""}
    ${soldHtml(soldFrom([...sales, ...returns], opd))}
    <h4>Money out</h4>
    <table>
      <thead><tr><th>What</th><th class="n">Entries</th><th class="n">Amount</th></tr></thead>
      <tbody>${outRows}</tbody>
    </table>
    <h4>Collected by method</h4>
    <table>
      <thead><tr>${split.methods.map((m) => `<th class="n">${escapeHtml(m)}</th>`).join("")}<th class="n">Credit</th><th class="n">Total</th></tr></thead>
      <tbody><tr>${split.methods.map((m) => `<td class="n">${formatNumber(split.byMethod[m] || 0)}</td>`).join("")}<td class="n neg">${formatNumber(split.credit)}</td><td class="n"><b>${formatNumber(split.total)}</b></td></tr></tbody>
    </table>
    <h4>Count against the books</h4>
    <table>
      <thead><tr><th>Method</th><th class="n">Start of day</th><th class="n">In</th><th class="n">Out</th><th class="n">Should be</th><th class="n">Counted</th><th class="n">Difference</th></tr></thead>
      <tbody>${methodRows}
        <tr class="tot"><td colspan="6">Overall</td><td class="n ${Math.abs(short) < 1 ? "ok" : "neg"}">${Math.abs(short) < 1 ? "matches" : (short > 0 ? "+" : "") + formatNumber(short)}</td></tr>
      </tbody>
    </table>
    ${creditBills.length ? `<h4>Credit given today</h4><ul class="notes">${creditBills.map((b) => `<li class="neg">${escapeHtml(party(b.customerId)?.name || b.patientName || "?")} — ${money(b.total - b.paid)} (${escapeHtml(b.time)})</li>`).join("")}</ul>` : ""}
    ${sum.credit ? creditTopHtml(sum.credit) : ""}
    <div class="doc-sign"><div>Cashier</div><div>Owner</div></div>
    ${docFooter()}`;
}

// Reads the count like the owner would: does it match, and if not, what is the likely reason?
function countVerdict(sum) {
  const off = sum.methods.filter((m) => Math.abs(m.difference) >= 1);
  const notes = [];
  if (!off.length) notes.push("Every count matches the books.");
  for (const m of off) {
    // Same amount short in one method and over in another: probably entered under the wrong method.
    const twin = off.find(
      (o) => o !== m && Math.abs(o.difference + m.difference) < 1 && m.difference < 0,
    );
    if (twin)
      notes.push(
        `${money(-m.difference)} is short in ${escapeHtml(m.method)} and the same amount is over in ${escapeHtml(twin.method)}: an entry was probably saved with the wrong payment method.`,
      );
    else if (!off.some((o) => o !== m && Math.abs(o.difference + m.difference) < 1)) {
      const match = sameAmountEntry(sum.day, Math.abs(m.difference), m.method);
      notes.push(
        `${escapeHtml(m.method)} is ${m.difference < 0 ? "short" : "over"} by ${money(Math.abs(m.difference))}.` +
          (match
            ? ` That is exactly the amount of ${match} — check whether it was ${m.difference < 0 ? "entered but the money not received, or entered twice" : "received but not entered"}.`
            : m.difference < 0
              ? " Check for an expense or payment that was not entered."
              : " Check for a sale or recovery that was not entered."),
      );
    }
  }
  if (sum.entriesAfterCount)
    notes.push(
      `${sum.entriesAfterCount} money entr${sum.entriesAfterCount === 1 ? "y was" : "ies were"} made after the count and ${sum.entriesAfterCount === 1 ? "is" : "are"} not in this comparison.`,
    );
  // Older entries reversed today (by the owner) are shown here so nobody misses them.
  for (const r of sum.lateCorrections || [])
    notes.push(
      `Late correction: ${escapeHtml(r.entry)} of ${escapeHtml(formatDate(r.dated))} was reversed today at ${escapeHtml(r.at)}${r.user ? " by " + escapeHtml(r.user) : ""} (${money(r.amount)})${r.reason ? ': "' + escapeHtml(r.reason) + '"' : ""}.`,
    );
  const cls = !off.length
    ? "good"
    : off.length && notes.some((n) => n.includes("wrong payment"))
      ? "warn"
      : "bad";
  return `<div class="alert ${cls}">${!off.length ? "Count matches" : "Count does not match"}</div><ul class="notes">${notes.map((n) => `<li>${n}</li>`).join("")}</ul>`;
}

// An entry of the day in this payment method for exactly this amount, described for people.
function sameAmountEntry(day, amount, method) {
  const near = (x) => Math.abs(x - amount) < 1;
  const on = (x) => x.date === day && !x.isReversal;
  const s = appData.sales.find((x) => on(x) && x.mop === method && near(Math.abs(x.paid)));
  if (s) return `${s.isReturn ? "return" : "sale"} at ${escapeHtml(s.time)}`;
  const o = appData.opd.find((x) => on(x) && x.mop === method && near(x.paid));
  if (o) return `the OPD visit at ${escapeHtml(o.time)}`;
  const e = appData.expenses.find((x) => on(x) && x.mop === method && near(x.amount));
  if (e) return `the expense "${escapeHtml(e.note || e.cat)}" at ${escapeHtml(e.time)}`;
  const p = appData.payments.find((x) => on(x) && x.mop === method && near(x.amount));
  if (p)
    return `the ${p.direction === "in" ? "recovery from" : "payment to"} ${escapeHtml(party(p.partyId)?.name || "?")} at ${escapeHtml(p.time)}`;
  return "";
}

function reopenDayModal(day) {
  openModal(`<h3>Reopen ${escapeHtml(formatDate(day))}</h3>
    <div class="hint">Reopening is recorded with your reason and shown to the owner. Close the day again when done.</div>
    <div class="row">
      <div class="fld"><label>Reason (required)</label><input id="rdn" placeholder="e.g. late customer paid after closing"></div>
    </div>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="reopenDay('${day}')">Reopen</button>
      </div>
    </div>`);
}
async function reopenDay(day) {
  const note = document.getElementById("rdn").value.trim();
  if (!note) {
    toast("Reason required");
    return;
  }
  if (await call("reopenDay", day, note)) {
    closeModal();
    toast("Day reopened");
    await refresh();
    render();
  }
}
let cashCountInProgress = false;
async function saveCashCount() {
  if (saving || cashCountInProgress) return;
  cashCountInProgress = true;
  try {
    await saveCashCountConfirmed();
  } finally {
    cashCountInProgress = false;
  }
}
async function saveCashCountConfirmed() {
  const counts = {};
  document.querySelectorAll(".ccin").forEach((i) => {
    if (i.value !== "") counts[i.dataset.m] = +i.value;
  });
  if (!Object.keys(counts).length) {
    toast("Type at least one counted amount");
    return;
  }
  if (
    !(await askConfirm(
      "Save this count? It can't be changed afterwards — count again later if needed.",
    ))
  )
    return;
  saving = true;
  const r = await call("cashCount", { counts, note: document.getElementById("ccn").value.trim() });
  saving = false;
  if (!r) return;
  toast("✓ Count saved");
  await refresh();
  render();
  // Now that the count is saved, show how it compares with the day.
  daySummaryModal(today());
}

/* ---- SALE (single column, keyboard, list below) ---- */
let bill = null,
  sel = -1;
function billBiz() {
  return shownBusiness();
}
function customersFor(biz) {
  return appData.parties.filter(
    (p) => (p.type === "customer" || p.type === "both") && p.active && p.business === biz,
  );
}
function saleScreen(v) {
  if (!bill) bill = { customerId: "", lines: [], mop: billModes()[0] || "Cash" };
  const kt = isKT();
  v.appendChild(
    makeElement(`<div class="salegrid">
        <section>
      ${
        kt
          ? `<div class="custfirst" id="custfirst"><span class="stepn">1</span><span class="cl">Customer</span><select id="bc" data-search onchange="billCustPicked(this.value)"></select><button class="btn sm sec" onclick="addCustQuick()">+ New</button><span id="bcinfo"></span></div>`
          : ""
      }
      <label class="srch"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-4-4"></path></svg>
        <input id="q" placeholder="Search product name or code" autocomplete="off" aria-label="Search product"><span class="hk">${icon("arrow-up")} ${icon("arrow-down")} move · Enter adds</span></label>
          <div class="restable${kt ? " kt" : ""}">
            <div class="rth"><span>Code</span><span>Product</span>${kt ? '<span class="co">Company</span>' : ""}<span>Unit</span><span class="n" title="In stock">Stock</span><span class="n">Price</span>
            </div>
            <div class="scroll" id="res"></div>
          </div>
          <div id="openord"></div>
        </section>
    <aside aria-label="${kt ? "Invoice" : "Bill"}">
        <div class="receipt">
          <div class="rhead">
            <div class="rt">${kt ? "Invoice" : "Bill"} · <span id="bcount">0</span> item(s)${bill.orderId ? " · order #" + bill.orderId : ""}<span id="bbiz" hidden></span>
            </div>
            <div class="rl"><button class="link" onclick="askReturn()">${icon("arrow-return-left")} Return items</button><button class="link" onclick="clearBill()">Clear draft</button>
            </div>
            ${
              kt
                ? `<div class="rcust" id="rcname"></div>`
                : `<div class="rcust"><span class="muted">Customer</span><select id="bc" data-search onchange="bill.customerId=this.value;drawCustInfo()"></select><button class="btn sm sec" onclick="addCustQuick()">+ New</button><span id="bcaway"></span>
            </div>`
            }
          </div>
          <div class="billrows" id="brows"></div>
          <div class="rtot"><span>TOTAL</span><span id="btot">0</span>
          </div>
        </div>
        <div class="rpay">
          <div class="pay" id="pay"></div>
          ${
            kt
              ? ""
              : `<div class="fld rcvd"><label for="bp">Amount received from customer</label><input id="bp" type="number" min="0" step="0.01" value="${escapeHtml(bill.received ?? "")}" placeholder="Leave blank if paid in full" oninput="bill.received=this.value;drawChange()"></div>
          <div class="chg" id="bchg" hidden></div>`
          }
          <div class="fld"><label for="bn">Note (optional)</label><input id="bn" value="${escapeHtml(bill.note ?? "")}" placeholder="remarks" oninput="bill.note=this.value"></div>
        <button class="savebig${kt ? " slim" : ""}" onclick="saveBill()">Save ${kt ? "invoice" : "sale"} <span class="key">F9</span></button>${ordersOnSale() ? `<button class="saveord" id="saveord" onclick="saveBillAsOrder()" title="Notes the order only: no stock or money moves until it becomes an invoice">${icon("pencil-square")} Save as order <small>(deliver later)</small></button>` : ""}
        </div>
    </aside>
      </div>`),
  );
  const q = document.getElementById("q");
  q.addEventListener("input", () => {
    resHi = 0;
    drawRes(q.value);
  });
  q.addEventListener("keydown", (e) => {
    const m = matchP(q.value);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!m.length) return;
      resHi = (resHi + (e.key === "ArrowDown" ? 1 : -1) + m.length) % m.length;
      drawRes(q.value);
      document.querySelector("#res .rtr.hot")?.scrollIntoView({ block: "nearest" });
    }
    if (e.key === "Enter") {
      const p = m[Math.min(resHi, m.length - 1)];
      if (p) {
        addToBill(p.id);
        q.value = "";
        resHi = 0;
        drawRes("");
      }
    }
  });
  drawPay();
  drawRes("");
  drawBill();
  drawOpenOrders();
  fitRecent();
  const t = today(),
    todaySales = appData.sales.filter((s) => s.date === t && s.business === shownBusiness());
  if (todaySales.length) {
    const tot = todaySales.reduce((a, s) => a + saleRev(s), 0);
    v.appendChild(
      makeElement(`<div class="scr" style="margin-top:18px">
          <h3 class="u-m-0-0-8">Saved sales today — ${todaySales.length} entry(s), net ${money(tot)}</h3>
          <div class="hint">Entries can't be edited or deleted. To fix a mistake use <b>reverse</b>: it posts a red <b>minus entry</b> (with a comment) and keeps the original — nothing is ever deleted.</div>
          <div class="tablewrap" style="max-height:34vh">
            <table>
              <thead>
                <tr><th>Time</th><th>Entry</th><th>Customer</th><th>Note</th><th class="n">Total</th><th>Pay</th><th></th>
                </tr>
              </thead>
              <tbody>${todaySales
                .slice()
                .reverse()
                .map(
                  (s) =>
                    `<tr${revStyle(s)}><td>${escapeHtml(s.time || "")}</td><td>${s.isReturn ? `<span class="chip warn">${icon("arrow-return-left")}</span> ` : ""}${escapeHtml(entryTag(s))}</td><td>${escapeHtml(party(s.customerId)?.name || "Walk-in")}</td><td class="muted"${revStyle(s)}>${escapeHtml(s.note || "")}</td><td class="n b ${saleRev(s) < 0 ? "neg" : ""}">${formatNumber(saleRev(s))}</td><td>${s.isReturn ? escapeHtml(s.mop === "Credit" ? "Account" : s.mop) : payLabel(s.mop, saleRev(s) - s.paid)}</td><td class="u-nowrap">${saleActions(s)}</td>
            </tr>`,
                )
                .join("")}</tbody>
            </table>
          </div>
        </div>`),
    );
  }
  // Khosa Traders: the customer is step 1, so the cursor starts there until one is chosen
  setTimeout(() => (kt && !bill?.customerId ? custBox() || q : q)?.focus(), 60);
}
const custBox = () => document.querySelector("#custfirst .combo input");

async function clearBill() {
  if (!bill || saving || saleInProgress) return;
  const draft = bill;
  if (draft.lines.length) {
    const message = draft.orderId
      ? `Order ${recNo("orders", draft.orderId)} will stay open for invoicing later.`
      : "The items, customer and payment details will be cleared.";
    const confirmed = await askConfirm(message, {
      title: "Clear draft?",
      ok: "Clear draft",
      cancel: "Keep draft",
    });
    if (!confirmed) return;
  }
  if (bill !== draft || saving || saleInProgress) return;
  bill = null;
  sel = -1;
  resHi = 0;
  render();
}

// Khosa Traders: every invoice and order belongs to an account (there is no walk-in customer).
function billCustPicked(v) {
  bill.customerId = v;
  drawCustInfo();
  if (v) document.getElementById("q")?.focus();
}
// What the cashier should know about the chosen customer (owner 2026-12-10): over the credit
// limit, money older than 90 days or dead money, and an open or broken promise.
function custWarn(p) {
  const w = [];
  if (p.creditLimit != null && p.balance > p.creditLimit + 0.5)
    w.push(["danger", `over credit limit ${formatNumber(p.creditLimit)}`]);
  if (typeof alertsReady === "function" && alertsReady() && p.balance > 0) {
    const kinds = ktAlerts.alerts.filter((a) => a.party_id === p.id).map((a) => a.kind);
    if (kinds.includes("dead")) w.push(["danger", "old balance, stopped buying"]);
    else if (kinds.includes("overdue")) w.push(["danger", "has bills older than 90 days"]);
    const pr = (ktAlerts.collections?.promises || []).find((x) => x.party_id === p.id);
    if (pr && pr.status === "broken")
      w.push(["danger", `broke promise of ${formatNumber(pr.last.promise_amount)}`]);
    else if (pr && pr.status !== "kept")
      w.push([
        "warn",
        `promised ${formatNumber(pr.last.promise_amount)} by ${formatDate(pr.last.promise_date)}`,
      ]);
  }
  return w.map(([c, t]) => ` <span class="chip ${c}" data-cw>${escapeHtml(t)}</span>`).join("");
}
function drawCustInfo() {
  if (awayFor !== shownBusiness()) loadAway(drawCustInfo);
  const p = bill && bill.customerId ? party(bill.customerId) : null;
  const info = document.getElementById("bcinfo"),
    name = document.getElementById("rcname");
  const away = document.getElementById("bcaway"); // The Pets Medic's bill
  if (away) away.innerHTML = p ? awayChip(p) : "";
  if (info)
    info.innerHTML = p
      ? `${p.balance > 0 ? `owes <b>${formatNumber(p.balance)}</b>` : p.balance < 0 ? `advance <b>${formatNumber(-p.balance)}</b>` : "nothing due"}${awayChip(p)}${custWarn(p)} <button class="link" onclick="evaluationModal(${p.id})">evaluation</button>`
      : '<span class="neg">choose the customer first</span>';
  if (name)
    name.innerHTML = p
      ? `<span class="muted">Customer</span> <b>${escapeHtml(p.name)}</b>`
      : '<span class="muted">Customer</span> <span class="neg">not chosen</span>';
  document.getElementById("custfirst")?.classList.toggle("need", !p);
}
function drawCust() {
  const b = document.getElementById("bc");
  if (!b) return;
  const list = customersFor(billBiz());
  if (bill.customerId && !list.some((c) => c.id == bill.customerId)) bill.customerId = "";
  b.innerHTML =
    `<option value="">${billBiz() === "khosa_traders" ? "— choose the customer —" : "Walk-in customer"}</option>` +
    list
      .map(
        (c) =>
          `<option value="${c.id}" ${c.id == bill.customerId ? "selected" : ""}>${escapeHtml(c.name)}${c.balance > 0 ? " (owes " + formatNumber(c.balance) + ")" : ""}</option>`,
      )
      .join("");
  const bb = document.getElementById("bbiz");
  if (bb) bb.textContent = bill.lines.length ? "· " + bizName(billBiz()) : "";
  drawCustInfo();
}
// Best match first (Enter adds the top row): exact code, name starts with, a word in the
// name starts with, name contains, code contains — company matches come last.
function matchP(qq) {
  qq = (qq || "").trim().toLowerCase();
  if (!qq) return [];
  const rank = (p) => {
    const n = p.name.toLowerCase(),
      c = p.code.toLowerCase();
    if (c === qq) return 0;
    if (n.startsWith(qq)) return 1;
    if (n.split(/[\s\-+/(]+/).some((w) => w.startsWith(qq))) return 2;
    if (n.includes(qq)) return 3;
    if (c.includes(qq)) return 4;
    if ((p.company || "").toLowerCase().includes(qq)) return 5;
    return 9;
  };
  return appData.products
    .filter((p) => p.active !== false && p.business === shownBusiness())
    .map((p) => [rank(p), p])
    .filter((x) => x[0] < 9)
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name))
    .slice(0, 30)
    .map((x) => x[1]);
}
// Nothing typed: tiles with item names only (owner, 2026-12-23). The high runners stay at the top:
// the items on the most bills of the last 30 days, today's included (bills, not quantity, so kg and
// pieces compare). Below them the items sold last, newest first; as the day fills up with different
// items the older ones drop off the end. 8 + 24 comes from the shops' own sales of Oct to Dec 2026:
// it holds about 9 in 10 of the items sold next, and the busiest day had 31 different items.
// While a shop has sold only a few items, its other products (A to Z) fill the space that is left.
const HIGH_RUNNERS = 8,
  RECENT_ITEMS = 24,
  MORE_ITEMS = 60;
function suggestedItems() {
  const bills = appData.sales
    .filter((s) => s.business === shownBusiness() && !s.isReturn && !s.isReversal && !s.reversedBy)
    .sort(
      (a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")) || b.id - a.id,
    );
  const from = addDays(today(), -30);
  const items = new Map(); // newest first
  for (const s of bills) {
    for (const id of new Set((s.lines || []).map((l) => l.productId))) {
      const p = prod(id);
      if (!p || p.active === false) continue;
      if (!items.has(id)) items.set(id, { p, bills: 0 });
      if (s.date >= from) items.get(id).bills++;
    }
  }
  const all = [...items.values()];
  const high = all
    .filter((x) => x.bills > 1)
    .sort((x, y) => y.bills - x.bills)
    .slice(0, HIGH_RUNNERS);
  const recent = all.filter((x) => !high.includes(x)).slice(0, RECENT_ITEMS);
  const more = appData.products
    .filter((p) => p.active !== false && p.business === shownBusiness() && !items.has(p.id))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, MORE_ITEMS);
  return { high: high.map((x) => x.p), recent: recent.map((x) => x.p), more };
}
function itemTiles() {
  const { high, recent, more } = suggestedItems();
  // two products with one name (NOURVET twice): the code tells them apart
  const shown = [...high, ...recent, ...more].map((p) => p.name.trim().toLowerCase());
  const twin = (p) => shown.filter((n) => n === p.name.trim().toLowerCase()).length > 1;
  const tile = (p, cls) =>
    `<button type="button" class="itile ${cls}" data-id="${p.id}" onclick="addToBill(${p.id})" title="${escapeHtml(p.name)} · Rs ${formatNumber(p.retail)}${p.isService ? "" : ` · stock ${formatQty(p.qty)}`}"><span>${escapeHtml(p.name)}${twin(p) ? ` <small>${escapeHtml(p.code)}</small>` : ""}</span></button>`;
  const part = (title, list, cls) =>
    list.length
      ? `<div class="rcap ${cls}">${title}</div><div class="itiles">${list.map((p) => tile(p, cls)).join("")}</div>`
      : "";
  return (
    part(`${icon("graph-up-arrow")} High runners`, high, "high") +
    part(`${icon("clock-history")} Recently sold`, recent, "recent") +
    part(
      `${icon("grid")} ${high.length || recent.length ? "More items" : "All items"}`,
      more,
      "more",
    )
  );
}
/** An item that is on the bill is marked, with how many (a tick for loose feed). */
function markTiles() {
  for (const t of document.querySelectorAll("#res .itile")) {
    const l = bill?.lines.find((x) => x.productId === +t.dataset.id);
    t.classList.toggle("on", !!l);
    t.dataset.n = !l ? "" : prod(l.productId)?.sellByWeight ? "✓" : l.qty;
  }
}
// The tiles reach down to the bottom of the bill beside them; what does not fit is left out (the
// oldest first, at least eight stay). On a phone the bill is below the tiles, so they stay few.
function fitRecent() {
  const res = document.getElementById("res");
  if (!res) return;
  const tiles = [...res.querySelectorAll(".itile.recent, .itile.more")],
    section = res.closest("section"),
    box = res.closest(".restable"),
    bottom = (e) => e.getBoundingClientRect().bottom;
  box.style.minHeight = "";
  res.classList.toggle("fit", !!res.querySelector(".itile"));
  tiles.forEach((r) => (r.hidden = false));
  const phone = innerWidth <= 900,
    end = bottom(section.parentElement.querySelector("aside"));
  for (let i = tiles.length - 1; i >= 8 && (phone || bottom(section) > end); i--)
    tiles[i].hidden = true;
  const more = res.querySelector(".rcap.more");
  if (more) more.hidden = !res.querySelector(".itile.more:not([hidden])");
  if (!phone && bottom(section) < end)
    box.style.minHeight = box.offsetHeight + end - bottom(section) + "px";
}
window.addEventListener("resize", () => setTimeout(fitRecent, 60));
let resHi = 0; // which search result Enter adds (moved with ↑ ↓)
function drawRes(qq) {
  const b = document.getElementById("res");
  if (!b) return;
  b.closest(".restable").classList.toggle("tiles", !qq);
  if (!qq) {
    b.innerHTML =
      itemTiles() ||
      `<div class="empty">Type a product name or code, or scan the barcode. F2 brings you back here from any screen.</div>`;
    markTiles();
    fitRecent();
    return;
  }
  const list = matchP(qq);
  if (!list.length) {
    b.innerHTML = `<div class="empty">No product matches “${escapeHtml(qq)}”.</div>`;
    return;
  }
  // Company only matters to Khosa Traders (many makers of the same vaccine).
  const company = (p) => (isKT() ? `<span class="co">${escapeHtml(p.company || "")}</span>` : "");
  b.innerHTML = list
    .map((p, i) => {
      const st = p.isService ? '<span class="muted">service</span>' : formatQty(p.qty);
      const w =
        !p.isService && p.qty <= 0
          ? ' <span class="chip danger">out</span>'
          : !p.isService && p.qty <= lowOf(p)
            ? ' <span class="chip warn">low</span>'
            : "";
      return `<div class="rtr ${i === resHi ? "hot" : ""}" onclick="addToBill(${p.id})"><span class="cd">${escapeHtml(p.code)}</span><span class="nm">${escapeHtml(p.name)}${p.sellByWeight ? ' <span class="chip">by weight</span>' : ""}</span>${company(p)}<span class="un">${escapeHtml(p.isService ? "" : p.unit || "PCS")}</span><span class="n">${st}${w}</span><span class="n b">${formatNumber(p.retail)}</span>
        </div>`;
    })
    .join("");
  fitRecent();
}
function addToBill(id) {
  const p = prod(id);
  if (!p) return;
  if (bill.lines.length && p.business !== billBiz()) {
    toast(`${bizName(p.business)} items need their own bill`, 2500);
    return;
  }
  if (!p.sellByWeight) {
    const ex = bill.lines.find((l) => l.productId === id);
    if (ex) {
      ex.qty += 1;
      sel = bill.lines.indexOf(ex);
    } else {
      bill.lines.push({ productId: id, qty: 1, price: p.retail, disc: 0 });
      sel = bill.lines.length - 1;
    }
  } else {
    bill.lines.push({ productId: id, qty: 1000, price: p.retail, disc: 0 });
    sel = bill.lines.length - 1;
  }
  const q = document.getElementById("q");
  if (q) {
    q.value = "";
    q.focus();
  }
  drawRes("");
  drawBill();
  // loose feed: the customer says "give me Rs 500 worth" — go straight to the amount box
  if (p.sellByWeight) {
    const at = sel;
    // after the search box has finished its own Enter handling
    setTimeout(() => {
      const box = document.getElementById("am" + at);
      if (box) {
        box.focus();
        box.select();
      }
    }, 40);
  }
}
/* Sold by weight (owner, 2026-12-07): the line keeps grams. The cashier types either the grams or
   the rupees the customer wants to spend; the other one follows from the price per KG. Grams from an
   amount keep 3 decimals so the bill saves as exactly that amount (500, not 499.85); the screen and
   stock show the weight rounded. */
function setLineGrams(i, v) {
  bill.lines[i].qty = +v || 0;
  updateBillTotal();
}
function setLineAmount(i, v) {
  const l = bill.lines[i],
    net = (+v || 0) + (l.disc || 0);
  l.qty = l.price > 0 ? Math.round((net / l.price) * 1e6) / 1e3 : 0;
  const g = document.getElementById("gr" + i);
  if (g) g.value = gramsShown(l.qty);
  updateBillTotal();
}
const gramsShown = (g) => Math.round(g * 10) / 10;
// Enter in a bill box goes back to the product search
function billBoxKey(e) {
  if (e.key !== "Enter") return;
  e.preventDefault();
  e.stopPropagation();
  document.getElementById("q")?.focus();
}
function lineBase(l) {
  const p = prod(l.productId);
  return p && p.sellByWeight ? l.qty / 1000 : l.qty;
}
function lineAmt(l) {
  // to the paisa, as the books round it (0.769231 kg × 650 is 500.00, not 500.00015)
  const g = Math.round((lineBase(l) * l.price - (l.disc || 0)) * 100 + 1e-7) / 100;
  return g > 0 ? g : 0;
}
function drawBill() {
  const b = document.getElementById("brows");
  if (!b) return;
  if (!bill.lines.length) {
    b.innerHTML = `<div class="empty">No items yet. Search on the left and press Enter.</div>`;
  } else
    b.innerHTML = bill.lines
      .map((l, i) => {
        const p = prod(l.productId);
        const w = p && p.sellByWeight;
        const qtyBox = w
          ? `<div class="qbox"><input class="kf" id="gr${i}" inputmode="decimal" title="Weight in grams" value="${gramsShown(l.qty)}" onclick="event.stopPropagation()" onfocus="sel=${i};this.select()" onkeydown="billBoxKey(event)" oninput="setLineGrams(${i},this.value)"><span class="sub">g</span>
            </div>`
          : `<div class="qbox"><button aria-label="One less" onclick="event.stopPropagation();stepQ(${i},-1)">−</button><input class="kf" value="${l.qty}" onclick="event.stopPropagation()" onfocus="sel=${i}" oninput="bill.lines[${i}].qty=+this.value||0;updateBillTotal()"><button aria-label="One more" onclick="event.stopPropagation();stepQ(${i},1)">+</button>
            </div>`;
        return `<div class="rline ${i === sel ? "sel" : ""}" onclick="sel=${i};drawBill()">${qtyBox}
            <div>
              <div class="ln">${escapeHtml(p ? p.name : l.productId)}</div>
              ${w ? `<div class="sub">sold by weight</div>` : ""}
            </div>
            <div class="am">${w ? `<span class="sub">Rs</span><input class="kf amt" id="am${i}" inputmode="decimal" title="Type the amount the customer pays: the weight is worked out" value="${lineAmt(l)}" onclick="event.stopPropagation()" onfocus="sel=${i};this.select()" onkeydown="billBoxKey(event)" oninput="setLineAmount(${i},this.value)">` : `<span id="am${i}">${stNumber(lineAmt(l))}</span>`}<button class="link del" title="Remove" aria-label="Remove" onclick="event.stopPropagation();bill.lines.splice(${i},1);sel=-1;drawBill()">${icon("x-lg")}</button>
            </div>
            <div class="edit" onclick="event.stopPropagation()"><label>Price ${w ? "per " + escapeHtml(p.unit || "KG") : "each"} <input class="kf" id="pr${i}" inputmode="decimal" value="${l.price}" onfocus="sel=${i};this.select()" onkeydown="billBoxKey(event)" oninput="bill.lines[${i}].price=+this.value||0;updateBillTotal()"></label><label>Discount <input class="kf" id="ds${i}" inputmode="decimal" value="${l.disc || 0}" onfocus="sel=${i};this.select()" onkeydown="billBoxKey(event)" oninput="bill.lines[${i}].disc=+this.value||0;updateBillTotal()"></label>
            </div>
            ${
              showWeightButtons(p)
                ? `<div class="wq" onclick="event.stopPropagation()">${quickWeights(p)
                    .map(
                      (kg) =>
                        `<button class="${Math.abs(l.qty - kg * 1000) < 0.5 ? "on" : ""}" onclick="pickWeight(${i},${kg})">${weightLabel(kg)}</button>`,
                    )
                    .join("")}</div>`
                : ""
            }
          </div>`;
      })
      .join("");
  document.getElementById("bcount").textContent = bill.lines.length;
  drawCust();
  updateBillTotal();
  markTiles();
  fitRecent(); // the bill grew or shrank
}
function stepQ(i, d) {
  bill.lines[i].qty = Math.max(0, (bill.lines[i].qty || 0) + d);
  if (bill.lines[i].qty === 0) {
    bill.lines.splice(i, 1);
    sel = -1;
  }
  drawBill();
}
function updateBillTotal() {
  let t = 0;
  bill.lines.forEach((l, i) => {
    const a = lineAmt(l);
    t += a;
    const e = document.getElementById("am" + i);
    if (e && e.tagName === "INPUT") {
      if (document.activeElement !== e) e.value = a;
    } else if (e) e.textContent = stNumber(a);
  });
  const e = document.getElementById("btot");
  if (e) e.textContent = stMoney(t);
  drawChange(t);
}
/* Price and Discount boxes are always on every bill line (owner, 2026-12-07; they used to hide
   until F8). F8 now jumps to the price box of the selected line (the last one if none is picked). */
function togglePriceBoxes() {
  if (!bill || !bill.lines.length) return;
  const i = sel >= 0 && sel < bill.lines.length ? sel : bill.lines.length - 1;
  document.getElementById("pr" + i)?.focus();
}
/* Ready weights for an item sold by weight (owner, 2026-12-07): one click instead of typing 1000
   grams. The usual sizes, plus the round weights this item was really sold in before (a 10 or 20 kg
   bag shows up by itself once it has been sold twice). No prices or costs are read. */
const WEIGHT_BASE = [0.5, 1, 1.5, 2, 3, 5];
// Ready weights (500 g, 1 kg…) only for a product whose unit is KG (the unit in the product /
// price template decides), and only at The Pets Medic, where loose feed is weighed out.
// Khosa Traders never shows them (owner 2026-12-10).
const showWeightButtons = (p) => !!p && UNITS.byWeight(p.unit) && !isKT();
function quickWeights(p) {
  const seen = new Map();
  for (const s of appData.sales || []) {
    if (s.isReversal || s.reversedBy || s.table) continue;
    for (const l of s.lines || []) {
      if (l.productId !== p.id || !(l.qtyBase > 0)) continue;
      const kg = Math.round(l.qtyBase * 1000) / 1000;
      if (Math.abs(kg * 4 - Math.round(kg * 4)) > 1e-9) continue; // only round weights (¼ kg steps)
      seen.set(kg, (seen.get(kg) || 0) + 1);
    }
  }
  const learned = [...seen.entries()]
    .filter(([kg, n]) => n >= 2 && !WEIGHT_BASE.includes(kg))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([kg]) => kg);
  return [...WEIGHT_BASE, ...learned].sort((a, b) => a - b);
}
const weightLabel = (kg) => (kg < 1 ? kg * 1000 + " g" : kg + " kg");
function pickWeight(i, kg) {
  bill.lines[i].qty = kg * 1000;
  sel = i;
  drawBill();
  document.getElementById("q")?.focus();
}
/* Large "Change due" (or "Still to pay") under Received, before the bill is saved (item 39). */
function billTotal() {
  return bill ? bill.lines.reduce((a, l) => a + lineAmt(l), 0) : 0;
}
function drawChange(total) {
  const box = document.getElementById("bchg"),
    received = document.getElementById("bp");
  if (!box || !received) return;
  received.disabled = bill?.mop === "Credit";
  const pr = received.value;
  const t = total ?? billTotal();
  if (!bill || bill.mop === "Credit" || !t) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  // nothing typed yet: say what the box is for (left empty, the bill is saved as paid in full)
  if (pr === "") {
    box.className = "chg idle";
    box.innerHTML = `<span>Change to return</span><i>type the amount received above</i>`;
    return;
  }
  const d = (+pr || 0) - t;
  box.className = "chg" + (d < 0 ? " short" : "");
  box.innerHTML =
    d >= 0
      ? `<span>Change to return</span><b>${stMoney(d)}</b>`
      : `<span>Still to pay (credit)</span><b>${stMoney(-d)}</b>`;
}
// The payment buttons on the bill. Khosa Traders (owner, 2026-12-08): almost every invoice is on
// credit, so Credit comes first, is chosen on a new bill and is the big button; only Bank and
// Cash stand beside it, and they turn amber when picked so a wrong click is noticed.
function billModes() {
  const all = appData.settings.paymentModes;
  if (shownBusiness() !== "khosa_traders") return all;
  const kt = ["Credit", "Bank", "Cash"].filter((m) => all.includes(m));
  return kt.length ? kt : all;
}
function setBillMode(i) {
  bill.mop = billModes()[i] || bill.mop;
  drawPay();
}
function drawPay() {
  const b = document.getElementById("pay");
  if (!b) return;
  const modes = billModes();
  const main = modes !== appData.settings.paymentModes && modes[0] === "Credit";
  if (!modes.includes(bill.mop)) bill.mop = modes[0];
  b.classList.toggle("creditfirst", main);
  b.innerHTML = modes
    .map(
      (m, i) =>
        `<button class="${m === bill.mop ? "on" : ""}${main ? (i ? " other" : " main") : ""}" onclick="setBillMode(${i})"><small>${i + 1}</small>${escapeHtml(m)}</button>`,
    )
    .join("");
  drawChange();
}
let saving = false;
let saleInProgress = false;
async function saveBill() {
  if (saving || saleInProgress) return;
  saleInProgress = true;
  try {
    await saveBillValidated();
  } finally {
    saleInProgress = false;
  }
}
async function saveBillValidated() {
  const received = document.getElementById("bp");
  if (bill.mop !== "Credit" && received && !received.reportValidity()) return;
  const lines = bill.lines;
  if (!lines.length) {
    toast("Add items first");
    return;
  }
  const invalid = lines.find(
    (l) =>
      !Number.isFinite(lineBase(l)) ||
      lineBase(l) <= 0 ||
      !Number.isFinite(l.price) ||
      l.price < 0 ||
      !Number.isFinite(l.disc ?? 0) ||
      (l.disc ?? 0) < 0 ||
      (l.disc ?? 0) > lineBase(l) * l.price + 0.005,
  );
  if (invalid) {
    toast(
      "Check quantity, price and discount for " + (prod(invalid.productId)?.name || "the item"),
    );
    return;
  }
  const cust = document.getElementById("bc").value;
  bill.customerId = cust;
  if (billBiz() === "khosa_traders" && !cust) {
    toast("Choose the customer first (step 1): Khosa Traders has no walk-in sale", 3500);
    custBox()?.focus();
    return;
  }
  const short = lines.filter((l) => {
    const p = prod(l.productId);
    return p && !p.isService && p.qty < lineBase(l);
  });
  if (
    short.length &&
    !(await askConfirm(
      "Low or negative stock for:\n" + short.map((l) => prod(l.productId).name).join(", "),
      { title: "Stock is short", ok: "Save anyway", cancel: "Go back" },
    ))
  )
    return;
  const total = Math.round(lines.reduce((a, l) => a + lineAmt(l), 0) * 100) / 100;
  // Owner's counter controls: a changed price, or a discount above the limit, needs a reason.
  const ctl = appData.settings.controls || {};
  const changed = lines.filter((l) => {
    const p = prod(l.productId);
    return p && p.retail > 0 && Math.abs(l.price - p.retail) > 0.005;
  });
  let priceReason = null;
  if (changed.length && ctl.priceReason) {
    priceReason = await askReason(
      changed
        .map(
          (l) =>
            `${prod(l.productId).name}: list ${formatNumber(prod(l.productId).retail)} → ${formatNumber(l.price)}`,
        )
        .join("\n"),
      { title: "Price changed: why?", placeholder: "e.g. regular customer rate, owner approved" },
    );
    if (priceReason === null) return;
  }
  const gross = lines.reduce((a, l) => a + lineBase(l) * l.price, 0),
    discAll = lines.reduce((a, l) => a + (l.disc || 0), 0);
  let discountReason = null;
  if (discAll > 0 && discAll > (gross * (ctl.discountPct ?? 10)) / 100 + 0.005) {
    discountReason = await askReason(
      `Discount ${formatNumber(discAll)} is ${((discAll / (gross || 1)) * 100).toFixed(1)}% of the bill (limit ${ctl.discountPct ?? 10}%).`,
      { title: "Discount: why?", placeholder: "e.g. owner approved, damaged pack" },
    );
    if (discountReason === null) return;
  }
  const pr = document.getElementById("bp")?.value ?? ""; // no box at Khosa Traders: Bank / Cash = paid in full
  let paid = bill.mop === "Credit" ? 0 : pr !== "" ? +pr || 0 : total,
    change = 0;
  if (paid > total) {
    change = paid - total;
    paid = total;
  }
  if (paid < total && !cust) {
    toast(
      bill.mop === "Credit"
        ? "Who is this credit for? Add the customer →"
        : `Received ${formatNumber(paid)} is less than the bill ${formatNumber(total)} — the rest is credit. Pick or add the customer.`,
      4000,
    );
    if (bill.mop === "Credit" || !customersFor(billBiz()).length) addCustQuick();
    else document.getElementById("bc")?.focus();
    return;
  }
  if (cust && !(await creditLimitOk(cust, total - paid))) return;
  // Khosa Traders: who delivers it (owner, 2026-12-23). The invoice and the delivery are saved together.
  let delivery = null;
  if (billBiz() === "khosa_traders" && deliveriesOn()) {
    delivery = await askDelivery(
      appData.parties.find((p) => p.id == cust),
      {
        title: "Send to the delivery boy",
        ok: "Send and save invoice",
        none: "Save without delivery",
        summary: `${lines.length} item${lines.length === 1 ? "" : "s"}, ${money(total)}`,
      },
    );
    if (!delivery) return;
    if (delivery.none) delivery = null;
  }
  saving = true;
  let id;
  try {
    id = await call("post", "sale", {
      business: billBiz(),
      customer_id: cust ? +cust : null,
      payment_method: bill.mop,
      paid: bill.mop === "Credit" ? null : paid,
      note: (document.getElementById("bn")?.value || "").trim(),
      discount_reason: discountReason,
      delivery,
      lines: lines.map((l) => ({
        product_id: l.productId,
        qty: lineBase(l),
        unit_price: l.price,
        discount: l.disc || 0,
        price_reason: changed.includes(l) ? priceReason : null,
      })),
    });
  } finally {
    saving = false;
  }
  if (!id) return;
  if (bill.orderId)
    await call("orderStatus", bill.orderId, "done", {
      done_ref: newNo("sales", id),
    });
  bill = null;
  sel = -1;
  toast(
    `✓ Sale saved${delivery ? " and sent to the delivery boy" : ""} · ${newNo("sales", id)}${change > 0 ? ` — give change ${money(change)}` : ""}`,
    change > 0 ? 4000 : 2500,
  );
  await refresh();
  render();
  if (appData.settings.receipt.autoPrint) printReceipt("sales", id);
}

/* ---- RETURNS (part of a saved bill comes back) ---- */
function saleActions(s) {
  const canReturn = !s.isReturn && !s.isReversal && !s.reversedBy;
  const t = s.table || "sales";
  return `${revCell("sales", s, "sale")}${canReturn ? ` <button class="link" onclick="returnModal(${s.id})">${icon("arrow-return-left")} return</button>` : ""}${s.isReversal && !s.isReturn ? "" : ` <button class="rcpt" title="Show and print the receipt" onclick="previewReceipt('${t}',${s.id})">${RCPT}</button>`}`;
}
// The shop gives no receipts (owner, 2026-12-19), so nobody knows a bill number: the sold item is
// found by its name, who bought it or the day. The return stays tied to that sale (the price that
// was paid, the stock, the day's sheet), and one screen does it all: pick the item, the amount to
// give back, Return (owner, 2026-12-20).
const RETURN_ROWS = 60;
function returnRows(text, day) {
  const q = text.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  const asked = DOCNUMBERS.parse(q);
  const found = [];
  const bills = appData.sales
    .filter(
      (s) =>
        s.business === billBiz() &&
        !s.isReturn &&
        !s.isReversal &&
        !s.reversedBy &&
        (!day || s.date === day),
    )
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time) || b.id - a.id);
  for (const s of bills) {
    const c = party(s.customerId);
    const whole =
      !q ||
      DOCNUMBERS.matches(asked, s) ||
      (c?.name || "walk-in").toLowerCase().includes(q) ||
      (digits.length >= 4 && (c?.phone || "").replace(/\D/g, "").includes(digits));
    const factor = s.subtotal > 0 ? s.total / s.subtotal : 1;
    for (const l of returnableLines(s, appData.sales, "saleLineId", "qtyBase")) {
      const p = prod(l.productId);
      if (!(l.left > 0) || !p) continue;
      const item = p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q);
      if (!whole && !item) continue;
      found.push({ s, l, p, c, unit: l.qtyBase ? (l.amount / l.qtyBase) * factor : 0 });
    }
    if (found.length > RETURN_ROWS) break;
  }
  return found;
}
let returnPick = null; // the sold item chosen in the list
let returnList = [];
function askReturn() {
  returnPick = null;
  openModal(`<h3>${icon("arrow-return-left")} Return items</h3>
    <div class="row">
      <div class="fld"><label for="rfind">1. Which item came back?</label><input id="rfind" type="search" autocomplete="off" placeholder="Item name, barcode, customer, phone or invoice number" oninput="drawReturns()" onkeydown="if(event.key==='Enter'&&returnList.length)pickReturn(0)"></div>
      <div class="fld sm"><label for="rday">Day sold (if known)</label><input id="rday" type="date" max="${today()}" oninput="drawReturns()"></div>
    </div>
    <div class="tablewrap u-mt10" style="max-height:38vh" id="rlist"></div>
    <div class="retform u-mt10">
      <div id="rpick"></div>
      <div class="row u-mt8">
        <div class="fld sm"><label for="rqty">Quantity (optional)</label><input id="rqty" type="number" min="0" step="any" placeholder="1" oninput="returnQty()"></div>
        <div class="fld sm"><label for="ramt">2. Amount to give back</label><input id="ramt" type="number" min="0" step="any" placeholder="Rs"></div>
        <div class="fld sm"><label for="rmeth">Give back by</label><select id="rmeth"></select></div>
        <div class="fld"><label for="rwhy">3. Reason</label><input id="rwhy" placeholder="e.g. wrong size, damaged, expired" onkeydown="if(event.key==='Enter')saveReturnItem()"></div>
        <button class="btn u-self-end" id="rgo" onclick="saveReturnItem()">${icon("arrow-return-left")} Return</button>
      </div>
    </div>`);
  document.getElementById("modal").classList.add("wide");
  drawReturns();
  showReturnPick();
  setTimeout(() => document.getElementById("rfind")?.focus(), 50);
}
function drawReturns() {
  const text = document.getElementById("rfind").value,
    day = document.getElementById("rday").value;
  const all = returnRows(text, day);
  returnList = all.slice(0, RETURN_ROWS);
  const still = returnPick && returnList.find((x) => x.l.lineId === returnPick.l.lineId);
  if (returnPick && !still) {
    returnPick = null;
    showReturnPick();
  }
  document.getElementById("rlist").innerHTML = returnList.length
    ? `<table>
        <thead><tr><th>Sold</th><th>Item</th><th>Customer</th><th class="n">Quantity</th><th class="n">Price paid</th><th></th></tr></thead>
        <tbody>${returnList
          .map(
            ({ s, l, p, c, unit }, i) =>
              `<tr class="rpickrow${returnPick?.l.lineId === l.lineId ? " on" : ""}" onclick="pickReturn(${i})">
        <td class="u-nowrap">${s.date === today() ? "Today" : escapeHtml(formatDate(s.date))} <span class="muted u-fs11">${escapeHtml(s.time)}</span></td>
        <td><b>${escapeHtml(p.name)}</b></td>
        <td>${escapeHtml(c?.name || "Walk-in")} <span class="muted u-fs11">${escapeHtml(s.no)}</span></td>
        <td class="n">${formatQty(l.left)} ${escapeHtml(p.unit || "PCS")}</td>
        <td class="n">${money(unit * l.left)}</td>
        <td class="n"><button class="btn sm sec">Choose</button></td></tr>`,
          )
          .join("")}</tbody>
      </table>${all.length > returnList.length ? `<p class="muted u-fs12">These are the latest. Type the item or choose the day to find an older one.</p>` : ""}`
    : `<div class="empty">${text || day ? "No sale found. Try another name, or clear the day." : "No sales yet. Items you sell show here."}</div>`;
}
function pickReturn(i) {
  returnPick = returnList[i];
  drawReturns();
  showReturnPick();
  document.getElementById("ramt").select();
}
// The form below the list follows the chosen item.
function showReturnPick() {
  const x = returnPick;
  document.getElementById("rpick").innerHTML = x
    ? `<b>${escapeHtml(x.p.name)}</b> · sold ${x.s.date === today() ? "today" : formatDate(x.s.date)} to ${escapeHtml(x.c?.name || "Walk-in")} · ${money(x.unit)} each
      <div class="muted u-fs12">${x.s.date < today() ? `It is marked as returned on the sheet of ${formatDate(x.s.date)}, and the money goes out of <b>today's</b> cash.` : "The money goes out of today's cash."}</div>`
    : '<span class="muted">Choose the item from the list above.</span>';
  const qtyBox = document.getElementById("rqty");
  qtyBox.value = "";
  qtyBox.placeholder = x ? Math.min(1, x.l.left) : 1;
  qtyBox.max = x ? x.l.left : "";
  const sel = document.getElementById("rmeth"),
    was = sel.value;
  sel.innerHTML =
    moneyModes()
      .map((m) => `<option>${escapeHtml(m)}</option>`)
      .join("") +
    (x?.c ? `<option value="Account">Take off ${escapeHtml(x.c.name)}'s balance</option>` : "");
  if ([...sel.options].some((o) => o.value === was)) sel.value = was;
  returnQty();
}
// left blank = one piece (or what is left, when that is less)
const returnCount = () => {
  const typed = document.getElementById("rqty").value.trim();
  return typed === "" ? Math.min(1, returnPick.l.left) : Number(typed) || 0;
};
const returnWorth = () => Math.round(returnCount() * returnPick.unit * 100) / 100;
function returnQty() {
  document.getElementById("ramt").value = returnPick ? returnWorth() || "" : "";
}
async function saveReturnItem() {
  if (saving) return;
  const at = (id) => document.getElementById(id);
  const stop = (text, id) => {
    toast(text, 3500);
    at(id).focus();
  };
  if (!returnPick) return stop("Choose the item from the list first", "rfind");
  const qty = returnCount(),
    amount = Number(at("ramt").value),
    note = at("rwhy").value.trim(),
    method = at("rmeth").value,
    { s, l, p } = returnPick;
  if (!(qty > 0)) return stop("Enter the quantity coming back", "rqty");
  if (qty > l.left + 1e-9)
    return stop(`${p.name}: only ${formatQty(l.left)} can come back`, "rqty");
  if (!(amount > 0)) return stop("Enter the amount to give back", "ramt");
  if (amount > returnWorth() + 0.004)
    return stop(`The customer paid ${money(returnWorth())} for this. It cannot be more.`, "ramt");
  if (!note) return stop("Write the reason", "rwhy");
  await postReturn({
    sale_id: s.id,
    refund_method: method,
    note,
    lines: [{ sale_line_id: l.lineId, qty, amount }],
  });
}
// What came back from a sale later: shown on the day it was sold, while the money belongs to the
// day of the return.
function returnedText(s) {
  if (s.isReturn || s.isReversal) return "";
  return appData.sales
    .filter((r) => r.isReturn && r.returnOf === s.id && !r.isReversal && !r.reversedBy)
    .map(
      (r) =>
        `${r.lines.map((l) => `${prod(l.productId)?.name || "?"} × ${formatQty(-l.qtyBase)}`).join(", ")} returned ${r.date === today() ? "today" : "on " + formatDate(r.date)} (${money(-r.total)})`,
    )
    .join("; ");
}
const returnedMark = (s) =>
  returnedText(s)
    ? `<div class="retmark">${icon("arrow-return-left")} ${escapeHtml(returnedText(s))}</div>`
    : "";
let saleReturnDraft = null;
// Several items of one bill at once (the "return" link beside a saved sale).
function returnModal(id) {
  const s = appData.sales.find((x) => x.business === billBiz() && !x.isReturn && x.id === id);
  if (!s) {
    toast(`${recNo("sales", id)} not found`);
    return;
  }
  if (s.isReversal) {
    toast("That entry is a reversal — nothing to return");
    return;
  }
  if (s.reversedBy) {
    toast(`${s.no} was reversed — nothing to return`);
    return;
  }
  const factor = s.subtotal > 0 ? s.total / s.subtotal : 1;
  saleReturnDraft = {
    sale: s,
    lines: returnableLines(s, appData.sales, "saleLineId", "qtyBase").map((l) => ({
      ...l,
      left: Math.max(0, l.qtyBase - l.returnedQty),
      unit: l.qtyBase ? (l.amount / l.qtyBase) * factor : 0,
      back: 0,
    })),
  };
  if (!saleReturnDraft.lines.some((l) => l.left > 0)) {
    toast(`Everything on ${s.no} has already been returned`);
    return;
  }
  const modes =
    moneyModes()
      .map((m) => `<option>${escapeHtml(m)}</option>`)
      .join("") +
    (s.customerId
      ? `<option value="Account">Take off ${escapeHtml(party(s.customerId)?.name || "customer")}'s balance</option>`
      : "");
  const olderSale = s.date < today();
  openModal(`<h3>${icon("arrow-return-left")} Return from ${escapeHtml(s.no)}</h3>
    <p class="muted u-fs12">${escapeHtml(formatDate(s.date))} ${escapeHtml(s.time)} · ${escapeHtml(party(s.customerId)?.name || "Walk-in")} · paid ${escapeHtml(s.mop)} · total ${money(s.total)}</p>
    <div class="tablewrap" style="max-height:40vh">
      <table>
        <thead>
          <tr><th>Item</th><th class="n">Sold</th><th class="n">Can return</th><th class="n">Each</th><th class="n">Returning</th>
          </tr>
        </thead>
        <tbody>${saleReturnDraft.lines
          .map(
            (
              l,
              i,
            ) => `<tr${l.left > 0 ? "" : ' class="muted"'}><td>${escapeHtml(prod(l.productId)?.name || "")}</td><td class="n">${formatQty(l.qtyBase)}</td><td class="n">${formatQty(l.left)}</td><td class="n">${formatNumber(l.unit)}</td><td class="n">${l.left > 0 ? `<input class="rq" type="number" min="0" max="${l.left}" step="any" value="${l.back}" style="width:80px;text-align:right" oninput="saleReturnDraft.lines[${i}].back=+this.value||0;rtnTot()">` : "—"}</td>
      </tr>`,
          )
          .join("")}</tbody>
      </table>
    </div>
    <div class="tot" style="margin-top:8px;border-radius:7px"><span>Value returned</span><span id="rtot">${currencySymbol()} 0</span>
    </div>
    <div class="row u-mt8">
      <div class="fld"><label>Give back by</label><select id="rmeth">${modes}</select>
      </div>
      <div class="fld"><label>Reason (required)</label><input id="rwhy" placeholder="e.g. wrong size, damaged, expired"></div>
    </div>
    ${olderSale ? `<div class="hint u-mt8" id="rolder">Sold on ${formatDate(s.date)}. The money goes out of <b>today's</b> drawer and shows under Returns today, so today's count still matches. The figures of ${formatDate(s.date)} do not change.</div>` : ""}
    <div class="sb u-mt12"><span class="muted u-fs11">Stock comes back. The original bill stays as it was.</span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveReturn()">Save return</button>
      </div>
    </div>`);
  setTimeout(() => document.querySelector("#modal .rq")?.focus(), 50);
}
function rtnTot() {
  const t =
    saleReturnDraft.lines.reduce(
      (a, l) => a + Math.round(Math.max(0, Math.min(l.back, l.left)) * l.unit * 100),
      0,
    ) / 100;
  const e = document.getElementById("rtot");
  if (e) e.textContent = stMoney(t);
}
async function saveReturn() {
  if (saving || !saleReturnDraft) return;
  const over = saleReturnDraft.lines.find((l) => l.back > l.left + 1e-9);
  if (over) {
    toast(`${prod(over.productId)?.name}: only ${formatQty(over.left)} can come back`);
    return;
  }
  const lines = saleReturnDraft.lines
    .filter((l) => l.back > 0)
    .map((l) => ({ sale_line_id: l.lineId, qty: l.back }));
  if (!lines.length) {
    toast("Enter the quantity coming back");
    return;
  }
  const note = document.getElementById("rwhy").value.trim();
  if (!note) {
    toast("Reason required");
    document.getElementById("rwhy").focus();
    return;
  }
  await postReturn({
    sale_id: saleReturnDraft.sale.id,
    refund_method: document.getElementById("rmeth").value,
    note,
    lines,
  });
}
async function postReturn(input) {
  const method = input.refund_method;
  saving = true;
  let id;
  try {
    id = await call("post", "saleReturn", input);
  } finally {
    saving = false;
  }
  if (!id) return;
  await refresh();
  const r = appData.sales.find((x) => x.isReturn && x.id === id);
  closeModal();
  saleReturnDraft = returnPick = null;
  toast(
    method === "Account"
      ? `✓ Return saved — ${money(-r.total)} taken off the balance`
      : `✓ Return saved — give back ${money(-r.total)} (${method})`,
    5000,
  );
  render();
  if (appData.settings.receipt.autoPrint) printReceipt("sale_returns", id);
}

/* ---- OPD ---- */
let visit = null;
function opdScreen(v) {
  const svc = appData.settings.services;
  if (!visit)
    visit = {
      patientName: "",
      doctor: appData.settings.doctors[0] || "",
      consultFee: (svc.find((s) => /consult/i.test(s.name)) || {}).fee || 0,
      services: [],
      products: [],
      mop: "Cash",
      customerId: "",
      petId: "",
      nextDue: "",
      nextDueFor: "",
      owner: { name: "", phone: "", address: "" },
      pet: { ...NO_PET },
      weight: "",
      vaccines: "",
      treatment: "",
    };
  v.appendChild(
    makeElement(`<div class="scr">
        <div class="scrh">
          <h2>${icon("heart-pulse")} OPD visit</h2>
        </div>
        <div class="row">
          <div class="fld"><label>Doctor</label><select id="od">${appData.settings.doctors.map((d) => `<option ${d === visit.doctor ? "selected" : ""}>${escapeHtml(d)}</option>`).join("")}</select>
          </div>
          <div class="fld sm"><label>Consultation</label><input id="oc" type="number" value="${visit.consultFee}"></div>
          <div class="fld"><label>Add service</label><select id="os"><option value="">— service —</option>${svc.map((s, i) => `<option value="${i}">${escapeHtml(s.name)} (${formatNumber(s.fee)})</option>`).join("")}</select>
          </div>
        </div>
        <div id="osl" class="u-mt6"></div>
        <div class="sb u-mt8"><span class="muted">Medicine for patient (reduces stock)</span><button class="btn sm sec" onclick="addVL()">+ Medicine</button>
        </div>
        <div id="om"></div>
        <div class="tot" style="margin-top:8px;border-radius:7px"><span>Total</span><span id="ot">${currencySymbol()} 0</span>
        </div>
        <div class="pay" id="opay" style="padding:6px 0"></div>
        <details class="opdmore" id="opdwho" ${visit.who ? "open" : ""} ontoggle="if(visit){visit.who=this.open;drawWhoLine()}">
          <summary>Customer and pet details <span id="owho"></span></summary>
        <div class="opdwho">
          <div class="opdbox">
            <h4>${icon("person")} Customer</h4>
            <div class="fld"><label>Find customer</label><select id="ocu" data-search><option value="">New / walk-in</option>${customersFor(
              "pets_medic",
            )
              .map(
                (c) =>
                  `<option value="${c.id}" ${c.id == visit.customerId ? "selected" : ""}>${escapeHtml(c.name)}</option>`,
              )
              .join("")}</select>
          </div>
            <div class="row" id="oown"></div>
          </div>
          <div class="opdbox">
            <h4>${icon("heart")} Pet</h4>
            <div id="opet"></div>
          </div>
        </div>
        </details>
        <details class="opdmore" ${visit.more || visit.vaccines || visit.treatment || visit.nextDue ? "open" : ""} ontoggle="visit&&(visit.more=this.open)">
          <summary>Vaccine, treatment, next visit</summary>
          <div class="row">
            <div class="fld"><label for="ova">Vaccine given</label><input id="ova" list="oval" value="${escapeHtml(visit.vaccines)}" placeholder="e.g. Rabies, DHPPi"><datalist id="oval">${VACCINES.map((s) => `<option value="${s}">`).join("")}</datalist>
            </div>
            <div class="fld"><label for="otr">Treatment</label><input id="otr" value="${escapeHtml(visit.treatment)}"></div>
            <div class="fld"><label for="ond">Next visit on</label><input id="ond" type="date" value="${escapeHtml(visit.nextDue)}"></div>
            <div class="fld"><label for="onf">Next visit for</label><input id="onf" list="onfl" value="${escapeHtml(visit.nextDueFor)}" placeholder="e.g. Rabies vaccine"><datalist id="onfl">${["Vaccination", "Rabies vaccine", "Deworming", "Booster", "Check-up", "Stitches removal"].map((s) => `<option value="${s}">`).join("")}</datalist>
            </div>
          </div>
        </details>
        <div class="row u-mt8">
          <div class="fld"><label for="on">Problem / note</label><input id="on" value="${escapeHtml(visit.note ?? "")}" oninput="visit.note=this.value"></div>
          <div class="fld xs"><label for="opd_paid">Received</label><input id="opd_paid" type="number" min="0" step="0.01" value="${escapeHtml(visit.received ?? "")}" placeholder="full" oninput="visit.received=this.value"></div>
          <div class="fld xs u-self-end"><button class="btn o" onclick="saveVisit()">${icon("floppy")} Save</button>
          </div>
        </div>
      </div>`),
  );
  document.getElementById("od").onchange = (e) => (visit.doctor = e.target.value);
  document.getElementById("ocu").onchange = (e) => {
    visit.customerId = e.target.value;
    fillOwner();
    pickVisitPet("", !!visit.petId);
    drawVisitOwner();
  };
  document.getElementById("ond").onchange = (e) => (visit.nextDue = e.target.value);
  document.getElementById("onf").oninput = (e) => (visit.nextDueFor = e.target.value);
  document.getElementById("ova").oninput = (e) => (visit.vaccines = e.target.value);
  document.getElementById("otr").oninput = (e) => (visit.treatment = e.target.value);
  drawVisitOwner();
  drawVisitPet();
  drawWhoLine();
  document.getElementById("oc").oninput = (e) => {
    visit.consultFee = +e.target.value || 0;
    updateVisitTotal();
  };
  document.getElementById("os").onchange = (e) => {
    if (e.target.value === "") return;
    const s = svc[+e.target.value];
    visit.services.push({ name: s.name, fee: s.fee });
    e.target.value = "";
    drawV();
  };
  opdScreenRepay();
  drawV();
  const t = today(),
    list = appData.opd.filter((o) => o.date === t);
  if (list.length)
    v.appendChild(
      makeElement(
        `<div class="scr u-mt10">
            <h3 class="u-m-0-0-6">Today's OPD visits — ${visitCount(list)} — total ${money(list.reduce((a, o) => a + opdTotal(o), 0))}</h3>
            <table>
              <tbody>${list
                .slice()
                .reverse()
                .map(
                  (o) =>
                    `<tr${revStyle(o)}><td>${escapeHtml(o.time)}</td><td>${escapeHtml(o.patientName || "walk-in")} <span class="muted">${escapeHtml(o.doctor)}</span>${o.isReversal ? " — " + escapeHtml(o.note) : ""}</td><td>${escapeHtml(o.mop)}</td><td class="n">${formatNumber(opdTotal(o))}</td><td class="u-nowrap">${revCell("opd", o, "OPD visit")}${o.isReversal ? "" : ` <button class="rcpt" title="Show and print the receipt" onclick="previewReceipt('opd',${o.id})">${RCPT}</button>`}</td>
                </tr>`,
                )
                .join("")}</tbody>
            </table>
          </div>`,
      ),
    );
}
// Visits that stand: reversal rows and reversed visits are not counted.
function visitCount(list) {
  const n = list.filter((o) => !o.isReversal && !o.reversedBy).length;
  return `${n} visit${n === 1 ? "" : "s"}`;
}
/* The customer and the pet of the visit (owner, 2026-12-23). A saved one is picked and its details
   fill in; a new one is typed and is saved with the visit. Everything is optional for a walk-in. */
// They stay folded until the arrow is pressed (owner, 2026-12-23). The closed line says who is chosen;
// credit, and anything missing in there, opens it.
function drawWhoLine() {
  const line = document.getElementById("owho");
  if (!line) return;
  const names = [visit.owner.name, visit.patientName].map((x) => String(x || "").trim());
  line.textContent = visit.who ? "" : names.filter(Boolean).join(" · ");
}
function openVisitWho() {
  visit.who = true;
  const box = document.getElementById("opdwho");
  if (box) box.open = true;
}
const NO_PET = { species: "", sex: "", age: "", unit: "years" };
// The visit's boxes as the saved customer has them.
function fillOwner() {
  const c = visit.customerId ? party(visit.customerId) : null;
  visit.owner = { name: c?.name || "", phone: c?.phone || "", address: c?.address || "" };
}
function drawVisitOwner() {
  const b = document.getElementById("oown");
  const o = visit.owner,
    saved = !!visit.customerId;
  b.innerHTML = `<div class="fld" ${saved ? "hidden" : ""}><label for="oname">Name</label><input id="oname" value="${escapeHtml(o.name)}"></div>
    <div class="fld"><label for="ophone">Phone</label><input id="ophone" inputmode="tel" value="${escapeHtml(o.phone)}" placeholder="03xx xxxxxxx"></div>
    <div class="fld"><label for="oaddr">Address</label><input id="oaddr" value="${escapeHtml(o.address)}"></div>`;
  document.getElementById("oname").oninput = (e) => (o.name = e.target.value);
  document.getElementById("ophone").oninput = (e) => (o.phone = e.target.value);
  document.getElementById("oaddr").oninput = (e) => (o.address = e.target.value);
}
// A birth date as one plain number (months for a young pet, else years), and back.
function petAge(birth) {
  if (!birth) return { age: "", unit: "years" };
  const [y, m, d] = birth.split("-").map(Number),
    [ty, tm, td] = today().split("-").map(Number);
  const n = Math.max(0, (ty - y) * 12 + tm - m - (td < d ? 1 : 0));
  return n < 12
    ? { age: String(n), unit: "months" }
    : { age: String(Math.floor(n / 6) / 2), unit: "years" };
}
function birthFromAge(age, unit) {
  if (age === "") return "";
  const [y, m, d] = today().split("-").map(Number);
  const n = y * 12 + (m - 1) - Math.round(+age * (unit === "months" ? 1 : 12));
  const year = Math.floor(n / 12),
    month = (n % 12) + 1;
  const day = Math.min(d, new Date(Date.UTC(year, month, 0)).getUTCDate());
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
// Chooses a saved pet, or none; the typed details of a new pet stay unless a saved one was showing.
function pickVisitPet(id, clear = true) {
  visit.petId = id;
  const x = id ? appData.pets.find((p) => p.id == id) : null;
  if (x) {
    visit.patientName = x.name;
    const { species, sex } = x;
    visit.pet = { species, sex, ...petAge(x.birthDate) };
  } else if (clear) {
    visit.patientName = "";
    visit.pet = { ...NO_PET };
  }
  drawVisitPet();
}
function drawVisitPet() {
  const b = document.getElementById("opet");
  if (!b) return;
  const x = visit.pet,
    saved = !!visit.petId,
    list = visit.customerId ? petsOf(visit.customerId) : [];
  const options = (all, now) =>
    all.map((s) => `<option ${s === now ? "selected" : ""}>${escapeHtml(s)}</option>`).join("");
  const kinds = [...new Set(["", ...SPECIES, x.species])];
  b.innerHTML = `${
    list.length
      ? `<div class="fld"><label for="opp">Which pet?</label>
      <div class="flex"><select id="opp" class="u-flex1"><option value="">— new pet —</option>${list.map((p) => `<option value="${p.id}" ${p.id == visit.petId ? "selected" : ""}>${escapeHtml(p.name)}${p.species ? " (" + escapeHtml(p.species) + ")" : ""}</option>`).join("")}</select>${saved ? `<button class="btn sm sec" title="Earlier visits, weight and vaccines" onclick="petHistoryModal(${+visit.petId})">${icon("clock-history")} History</button>` : ""}</div></div>`
      : ""
  }
    <div class="row">
      <div class="fld" ${saved ? "hidden" : ""}><label for="op">Pet's name</label><input id="op" value="${escapeHtml(visit.patientName)}"></div>
      <div class="fld"><label for="opsp">Animal</label><select id="opsp">${options(kinds, x.species)}</select></div>
    </div>
    <div class="row">
      <div class="fld"><label for="opy">Age</label><div class="flex opdage"><input id="opy" type="number" min="0" step="0.5" value="${escapeHtml(x.age)}" placeholder="e.g. 2"><select id="opu" aria-label="Age in years or months">${options(["years", "months"], x.unit)}</select></div></div>
      <div class="fld"><label for="opsx">Male / female</label><select id="opsx">${options(["", "Male", "Female"], x.sex)}</select></div>
      <div class="fld"><label for="ow">Weight (kg)</label><input id="ow" type="number" step="0.1" min="0" value="${escapeHtml(visit.weight)}"></div>
    </div>`;
  const on = (id, fn) => (document.getElementById(id).oninput = (e) => fn(e.target.value));
  on("op", (v) => (visit.patientName = v));
  on("opsp", (v) => (x.species = v));
  on("opsx", (v) => (x.sex = v));
  on("opy", (v) => (x.age = v));
  on("opu", (v) => (x.unit = v));
  on("ow", (v) => (visit.weight = v));
  const pick = document.getElementById("opp");
  if (pick) pick.onchange = (e) => pickVisitPet(e.target.value);
}
// What was typed about the customer and the pet, and what is still missing.
function visitWho() {
  const t = (v) => String(v ?? "").trim();
  const typed = Object.fromEntries(Object.entries(visit.owner).map(([k, v]) => [k, t(v)]));
  const owner = !visit.customerId && typed.name ? typed : null;
  const pet = Object.fromEntries(Object.entries(visit.pet).map(([k, v]) => [k, t(v)]));
  const petTyped = !!(pet.species || pet.sex || pet.age);
  let missing = "";
  if (!visit.customerId && !typed.name && (typed.phone || typed.address))
    missing = "Write the customer's name too";
  else if (petTyped && !t(visit.patientName)) missing = "Write the pet's name too";
  else if (petTyped && !visit.customerId && !owner)
    missing = "Write the customer's name, so the pet's details are kept";
  else if (pet.age !== "" && !(+pet.age >= 0 && +pet.age <= (pet.unit === "months" ? 240 : 80)))
    missing = "Check the pet's age";
  return { owner, typed, pet, missing };
}
// 0300-1234567 and +92 300 1234567 are the same phone.
const phoneDigits = (v) =>
  String(v || "")
    .replace(/\D/g, "")
    .replace(/^92/, "")
    .replace(/^0/, "");
// A saved customer with the same phone number, else the same name.
function sameCustomer(o) {
  const list = customersFor("pets_medic");
  const phone = phoneDigits(o.phone);
  return (
    (phone.length >= 9 &&
      list.find((c) => phoneDigits(c.phone) === phone || phoneDigits(c.whatsapp) === phone)) ||
    list.find((c) => c.name.trim().toLowerCase() === o.name.toLowerCase()) ||
    null
  );
}
// Saves a new customer or pet, or the details changed on a saved one. False = something was refused.
async function saveVisitWho() {
  const { typed, pet } = visitWho();
  const old = visit.customerId ? party(visit.customerId) : null;
  if (old ? typed.phone !== old.phone || typed.address !== old.address : typed.name) {
    const id = await call("saveParty", {
      id: old?.id,
      type: old?.type || "customer",
      business: "pets_medic",
      active: old ? old.active : true,
      name: old?.name || typed.name,
      phone: typed.phone,
      address: typed.address,
      ...(!old || !old.whatsapp || old.whatsapp === old.phone ? { whatsapp: typed.phone } : {}),
    });
    if (!id) return false;
    visit.customerId = String(id);
  }
  const name = visit.patientName.trim();
  if (!visit.customerId || !name) return true;
  const known = visit.petId
    ? appData.pets.find((p) => p.id == visit.petId)
    : petsOf(visit.customerId).find((p) => p.name.toLowerCase() === name.toLowerCase());
  const next = {};
  for (const k of ["species", "sex"])
    // a pet found by its name keeps what was left blank here
    next[k] = pet[k] || (known && !visit.petId ? known[k] : "");
  const was = petAge(known?.birthDate);
  const sameAge = pet.age === was.age && (pet.age === "" || pet.unit === was.unit);
  const blankAge = !visit.petId && !pet.age;
  const birth = known && (sameAge || blankAge) ? known.birthDate : birthFromAge(pet.age, pet.unit);
  if (!known || birth !== known.birthDate || ["species", "sex"].some((k) => next[k] !== known[k])) {
    const id = await call("savePet", {
      id: known?.id,
      party_id: +visit.customerId,
      name: known?.name || name,
      ...next,
      breed: known?.breed || "",
      colour: known?.colour || "",
      birth_date: birth,
      notes: known?.notes || "",
      active: true,
    });
    if (!id) return false;
    visit.petId = String(id);
  } else visit.petId = String(known.id);
  return true;
}
function opdScreenRepay() {
  document.getElementById("opd_paid").disabled = visit.mop === "Credit";
  document.getElementById("opay").innerHTML = appData.settings.paymentModes
    .map(
      (m, i) =>
        `<button class="${m === visit.mop ? "on" : ""}" onclick="visit.mop=appData.settings.paymentModes[${i}];opdScreenRepay();if(visit.mop==='Credit')openVisitWho()">${escapeHtml(m)}</button>`,
    )
    .join("");
}
function drawV() {
  const sv = document.getElementById("osl");
  if (sv)
    sv.innerHTML = visit.services.length
      ? `<table>
          <tbody>${visit.services
            .map(
              (
                s,
                i,
              ) => `<tr><td>${escapeHtml(s.name)}</td><td class="n"><input type="number" value="${s.fee}" style="width:90px;text-align:right" oninput="visit.services[${i}].fee=+this.value||0;updateVisitTotal()"></td><td style="width:26px"><button class="link del" onclick="visit.services.splice(${i},1);drawV()">${icon("x-lg")}</button></td>
        </tr>`,
            )
            .join("")}</tbody>
        </table>`
      : "";
  drawVL();
  updateVisitTotal();
}
function addVL() {
  visit.products.push({ productId: "", qty: 1, price: 0 });
  drawVL();
}
function drawVL() {
  const b = document.getElementById("om");
  if (!b) return;
  if (!visit.products.length) {
    b.innerHTML = "";
    updateVisitTotal();
    return;
  }
  const opts = appData.products
    .filter((p) => !p.isService && p.active && p.business === "pets_medic")
    .map((p) => `<option value="${p.id}">${escapeHtml(p.code)} — ${escapeHtml(p.name)}</option>`)
    .join("");
  b.innerHTML = `<table>
      <thead>
        <tr><th>Medicine</th><th class="n">Qty</th><th class="n">Price</th><th></th>
        </tr>
      </thead>
      <tbody>${visit.products
        .map(
          (
            l,
            i,
          ) => `<tr><td><select data-search onchange="pickVL(${i},this.value)"><option value="">—</option>${opts.replace(`value="${l.productId}"`, `value="${l.productId}" selected`)}</select></td><td class="n"><input type="number" value="${l.qty}" style="width:64px;text-align:right" oninput="visit.products[${i}].qty=+this.value||0;updateVisitTotal()"></td><td class="n"><input type="number" value="${l.price}" style="width:84px;text-align:right" oninput="visit.products[${i}].price=+this.value||0;updateVisitTotal()"></td><td><button class="link del" onclick="visit.products.splice(${i},1);drawVL()">${icon("x-lg")}</button></td>
    </tr>`,
        )
        .join("")}</tbody>
    </table>`;
  updateVisitTotal();
}
// Counter mode has no cost data, so the medicine price defaults to the product's sale price.
function pickVL(i, id) {
  const line = visit.products[i];
  const productId = id ? +id : "";
  if (line.productId === productId) return;
  line.productId = productId;
  const p = prod(id);
  line.price = p?.retail ?? 0;
  drawVL();
}
function updateVisitTotal() {
  const e = document.getElementById("ot");
  if (e)
    e.textContent = stMoney(
      visitTotal([{ fee: visit.consultFee }, ...visit.services], visit.products),
    );
}
function visitTotal(services, medicines) {
  const fees = services.reduce((sum, service) => sum + Math.round(service.fee * 100), 0);
  const stock = medicines.reduce((sum, line) => sum + Math.round(line.qty * line.price * 100), 0);
  return (fees + stock) / 100;
}
async function saveVisit() {
  if (saving || visitInProgress) return;
  visitInProgress = true;
  try {
    await saveVisitValidated();
  } finally {
    visitInProgress = false;
  }
}
let visitInProgress = false;
async function saveVisitValidated() {
  const received = document.getElementById("opd_paid");
  if (visit.mop !== "Credit" && !received.reportValidity()) return;
  if (
    visit.consultFee < 0 ||
    visit.services.some((s) => s.fee < 0) ||
    visit.products.some((l) => l.productId && (l.qty <= 0 || l.price < 0))
  ) {
    toast("Check the service fees and medicine quantities and prices");
    return;
  }
  const services = [
    ...(visit.consultFee > 0 ? [{ name: "Consultation", fee: visit.consultFee }] : []),
    ...visit.services.filter((s) => s.fee > 0),
  ];
  const meds = visit.products.filter((l) => l.productId && l.qty > 0);
  if (!services.length && !meds.length) {
    toast("Add a fee, service or medicine");
    return;
  }
  const total = visitTotal(services, meds);
  const pr = received.value;
  let paid = visit.mop === "Credit" ? 0 : pr === "" ? total : +pr || 0,
    change = 0;
  if (paid > total) {
    change = paid - total;
    paid = total;
  }
  let cust = document.getElementById("ocu").value;
  const who = visitWho();
  if (who.missing) {
    openVisitWho();
    toast(who.missing, 3000);
    return;
  }
  if (visit.nextDue && visit.nextDue <= today()) {
    toast("The next due date should be after today", 2500);
    return;
  }
  if (paid < total && !cust && !who.owner) {
    openVisitWho();
    toast("Credit OPD needs a named customer — pick or add one", 2500);
    return;
  }
  if (!cust && who.owner) {
    const same = sameCustomer(who.owner);
    if (
      same &&
      (await askConfirm(
        `${same.name}${same.phone ? " (" + same.phone + ")" : ""} is already a saved customer. Use that account?`,
        { title: "Same customer?", ok: "Yes, use it", cancel: "No, new customer" },
      ))
    ) {
      visit.customerId = String(same.id);
      visit.owner.address = visit.owner.address.trim() || same.address;
      if (!who.owner.phone || phoneDigits(who.owner.phone) === phoneDigits(same.phone))
        visit.owner.phone = same.phone;
      cust = visit.customerId;
    }
  }
  if (cust && !(await creditLimitOk(cust, total - paid))) return;
  const changedMeds = meds.filter((l) => {
    const p = prod(l.productId);
    return p && p.retail > 0 && Math.abs(l.price - p.retail) > 0.005;
  });
  let medReason = null;
  if (changedMeds.length && (appData.settings.controls || {}).priceReason) {
    medReason = await askReason(
      changedMeds
        .map(
          (l) =>
            prod(l.productId).name +
            ": list " +
            formatNumber(prod(l.productId).retail) +
            " → " +
            formatNumber(l.price),
        )
        .join("\n"),
      { title: "Medicine price changed: why?", placeholder: "e.g. doctor's rate, owner approved" },
    );
    if (medReason === null) return;
  }
  saving = true;
  if (!(await saveVisitWho())) {
    saving = false;
    return;
  }
  cust = visit.customerId;
  const id = await call("post", "opd", {
    business: "pets_medic",
    patient: visit.patientName,
    doctor: visit.doctor,
    services,
    lines: meds.map((l) => ({
      product_id: l.productId,
      qty: l.qty,
      unit_price: l.price,
      price_reason: changedMeds.includes(l) ? medReason : null,
    })),
    payment_method: visit.mop,
    paid: visit.mop === "Credit" ? null : paid,
    customer_id: cust ? +cust : null,
    note: document.getElementById("on").value,
    pet_id: visit.petId ? +visit.petId : null,
    next_due: visit.nextDue || null,
    next_due_for: visit.nextDue ? visit.nextDueFor : null,
    weight_kg: visit.weight === "" ? null : +visit.weight,
    vaccines: visit.vaccines,
    treatment: visit.treatment,
  });
  saving = false;
  if (!id) {
    // the customer and pet are saved already: show them as chosen, so a second try adds nobody twice
    await refresh();
    render();
    return;
  }
  visit = null;
  toast(
    `✓ OPD saved · ${newNo("opd", id)}${change > 0 ? ` — give change ${money(change)}` : ""}`,
    change > 0 ? 4000 : 1500,
  );
  await refresh();
  render();
  if (appData.settings.receipt.autoPrint) printReceipt("opd", id);
}

/* ---- EXPENSE / SUPPLIER PAY / RECOVERY ---- */
const bizSelect = (id, val) =>
  `<select id="${id}">${Object.entries(appData.meta.businessNames)
    .map(
      ([k, n]) => `<option value="${k}" ${k === val ? "selected" : ""}>${escapeHtml(n)}</option>`,
    )
    .join("")}</select>`;
const modeSelect = (id, withBank = false, onchange = "") =>
  `<select id="${id}" ${onchange ? `onchange="${onchange}"` : ""}>${[...moneyModes(), ...(withBank && !moneyModes().includes("Bank") ? ["Bank"] : [])].map((m) => `<option>${escapeHtml(m)}</option>`).join("")}</select>`;
// Expense screen has two parts: a plain expense, and a salary advance to a worker (owner's request
// 2026-12-10: advances are approved by phone and were booked as expenses; now they are kept apart,
// owed by the worker and cut from the next salary).
let expKind = "expense";
function expenseScreen(v) {
  if (expKind === "advance") return advanceScreen(v);
  v.appendChild(
    makeElement(`<div class="scr">
        <div class="scrh">
          <h2>${icon("wallet2")} Expense</h2>${expKindTabs()}
        </div>
        <div class="row">
          <div class="fld"><label>Remark (what for)</label><input id="en" placeholder="e.g. staff meal, bilty, fuel"></div>
          <div class="fld sm"><label>Amount</label><input id="ea" type="number" onkeydown="if(event.key==='Enter')saveExp()"></div>
          <div class="fld"><label>Category</label><select id="ec">${appData.settings.expenseCats
            .filter((c) => !/salar|wage/i.test(c))
            .map((c) => `<option>${escapeHtml(c)}</option>`)
            .join("")}</select>
          </div>
          <div class="fld sm"><label>Paid by</label>${modeSelect("em")}
          </div>
          <div class="fld xs u-self-end"><button class="btn e" onclick="saveExp()">${icon("floppy")} Save</button>
          </div>
        </div>
        <div id="etoday" class="u-mt10"></div>
      </div>`),
  );
  const t = today(),
    list = appData.expenses.filter((e) => e.date === t && e.business === shownBusiness());
  document.getElementById("etoday").innerHTML = list.length
    ? `<div class="muted" style="font-size:11px;margin-bottom:4px">Today's expenses — total ${money(list.reduce((a, e) => a + e.amount, 0))}</div>
      <table>
        <tbody>${list
          .slice()
          .reverse()
          .map(
            (e) =>
              `<tr${revStyle(e)}><td>${escapeHtml(e.time)}</td><td>${escapeHtml(e.note || e.cat)} <span class="muted">(${escapeHtml(e.cat)} · ${escapeHtml(bizName(e.business))})</span></td><td>${escapeHtml(e.mop)}</td><td class="n">${formatNumber(e.amount)}</td><td>${revCell("expenses", e, "expense")}</td>
              </tr>`,
          )
          .join("")}</tbody>
      </table>`
    : "";
  setTimeout(() => document.getElementById("en")?.focus(), 50);
}
async function saveExp() {
  if (saving) return;
  const amt = +document.getElementById("ea").value || 0;
  if (amt <= 0) {
    toast("Enter amount");
    return;
  }
  const cat = document.getElementById("ec").value;
  if (
    !document.getElementById("en").value.trim() &&
    ((appData.settings.controls || {}).expenseNote || /^\s*misc/i.test(cat))
  ) {
    toast("Write a note: what was this expense for?", 2500);
    document.getElementById("en").focus();
    return;
  }
  saving = true;
  const id = await call("post", "expense", {
    business: shownBusiness(),
    category: document.getElementById("ec").value,
    amount: amt,
    payment_method: document.getElementById("em").value,
    note: document.getElementById("en").value,
  });
  saving = false;
  if (!id) return;
  toast(`✓ Expense saved · ${newNo("expenses", id)}`, 2500);
  await refresh();
  render();
}
const expKindTabs = () =>
  `<div class="pills" id="expkind"><button class="${expKind === "expense" ? "on" : ""}" onclick="expKind='expense';render()">Expense</button><button class="${expKind === "advance" ? "on" : ""}" onclick="expKind='advance';render()">Staff advance</button></div>`;
function advanceScreen(v) {
  const people = (appData.advStaff || []).filter((p) => p.business === shownBusiness());
  v.appendChild(
    makeElement(`<div class="scr">
        <div class="scrh">
          <h2>${icon("cash-coin")} Staff advance</h2>${expKindTabs()}
        </div>
        <div class="hint">Money given to a worker before salary day, after the owner has agreed. It is <b>not an expense</b>: the worker owes it, and it is cut from the next salary. It is listed apart in Today and in the day summary.</div>
        ${
          people.length
            ? `<div class="row">
          <div class="fld"><label>Person</label><select id="avp"><option value="">— choose —</option>${people.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}${p.job ? " · " + escapeHtml(p.job) : ""}</option>`).join("")}</select></div>
          <div class="fld sm"><label>Amount</label><input id="ava" type="number" min="1" onkeydown="if(event.key==='Enter')saveCounterAdvance()"></div>
          <div class="fld sm"><label>Paid by</label>${modeSelect("avm")}</div>
          <div class="fld"><label>Note</label><input id="avn" placeholder="e.g. owner agreed on phone"></div>
          <div class="fld xs u-self-end"><button class="btn e" onclick="saveCounterAdvance()">${icon("floppy")} Save</button></div>
        </div>`
            : `<div class="empty">Nobody is on the staff list for ${escapeHtml(bizName(shownBusiness()))} yet. The owner adds workers in Admin → User management → Staff & salaries.</div>`
        }
        <div id="atoday" class="u-mt10"></div>
      </div>`),
  );
  const t = today(),
    list = (appData.advances || []).filter((a) => a.date === t && a.business === shownBusiness());
  document.getElementById("atoday").innerHTML = list.length
    ? `<div class="muted" style="font-size:11px;margin-bottom:4px">Today's advances — total ${money(list.reduce((a, x) => a + x.amount, 0))}</div>
      <table id="advtable"><tbody>${list
        .slice()
        .reverse()
        .map(
          (a) =>
            `<tr${revStyle(a)}><td>${escapeHtml(a.time)}</td><td>${escapeHtml(a.name)}${a.note ? ` <span class="muted">(${escapeHtml(a.note)})</span>` : ""}</td><td>${escapeHtml(a.mop)}</td><td class="n">${formatNumber(a.amount)}</td><td>${revCell("staff_advances", a, "advance")}</td></tr>`,
        )
        .join("")}</tbody></table>`
    : "";
  setTimeout(() => document.getElementById("avp")?.focus(), 50);
}
async function saveCounterAdvance() {
  if (saving) return;
  const pid = +document.getElementById("avp").value || 0;
  const amt = +document.getElementById("ava").value || 0;
  if (!pid) {
    toast("Choose the person");
    return;
  }
  if (amt <= 0) {
    toast("Enter amount");
    return;
  }
  const p = (appData.advStaff || []).find((x) => x.id === pid);
  const method = document.getElementById("avm").value;
  if (
    !(await askConfirm(`Advance of ${money(amt)} to ${p?.name || "?"} from ${method}?`, {
      title: "Staff advance",
      ok: "Save",
    }))
  )
    return;
  saving = true;
  const id = await call("recordAdvance", {
    staff_id: pid,
    amount: amt,
    payment_method: method,
    note: document.getElementById("avn").value,
  });
  saving = false;
  if (!id) return;
  toast("✓ Advance saved");
  await refresh();
  render();
}
// Khosa Traders: one supplier's page inside Accounts → Suppliers (what we owe, the pay form,
// today's payments to them, and their statement of purchases and payments).
function supplierPage(v, p) {
  v.appendChild(makeElement(accountsTabs("supplier")));
  const grid = makeElement(`<div class="recgrid">
      <div class="recleft">
        <div class="scr">
          <div class="scrh">
            <h2>${icon("truck")} ${escapeHtml(p.name)}</h2><button class="btn sm sec" id="acback" onclick="accountsGo('supplier')">${icon("arrow-left")} Suppliers</button>
          </div>
          <div class="sb u-mb8">
            <span class="muted">${escapeHtml(p.whatsapp || p.phone || "")}</span>
            <span id="acbal" class="b ${p.balance > 0 ? "neg" : ""}">${p.balance < 0 ? "Advance with them: " + money(-p.balance) : "We owe: " + money(p.balance)}</span>
          </div>
          <div class="flex u-mb10">
            <button class="btn sm sec" onclick="evaluationModal(${p.id})">${icon("clipboard-data")} Evaluation</button>
            <button class="btn sm sec" onclick="newOrder('purchase',${p.id})">${icon("clipboard-plus")} Order</button>
            <button class="btn sm sec" onclick="profileModal(${p.id})">${icon("person-lines-fill")} Profile</button>
            <button class="btn sm sec" onclick="partyLedgerModal(${p.id})">${icon("journal-text")} Ledger</button>
          </div>
          <h3 class="u-m-0-0-6">${icon("cash-coin")} Pay this supplier</h3>
          <div class="hint">Reduces what you owe the supplier — not a shop expense, so profit stays correct.</div>
          <input type="hidden" id="ss" value="${p.id}">
          <div class="row">
            <div class="fld sm"><label>Amount</label><input id="sa" type="number" onkeydown="if(event.key==='Enter')saveSupPay()"></div>
            <div class="fld sm"><label>Paid by</label>${modeSelect("sm", true)}
            </div>
            <div class="fld xs"><label>Discount</label><input id="sd" type="number" placeholder="0" title="Discount the supplier gave (settles balance, no money paid)"></div>
          </div>
          <div class="row">
            <div class="fld"><label>Note / voucher</label><input id="sn"></div>
            <div class="fld xs u-self-end"><button class="btn" onclick="saveSupPay()">${icon("floppy")} Save</button>
            </div>
          </div>
        </div>
        <div class="scr u-mt10">
          <h3 class="u-m-0-0-6">Paid to this supplier today</h3>
          <div id="stoday"></div>
        </div>
      </div>
      <aside class="recright">
        <div class="scr stmtcard">
          <div class="sb">
            <h3 class="u-m0">${icon("journal-text")} Purchases and payments</h3>
            <div class="exp"><button class="btn sm sec" onclick="statementExcel(${p.id})">${icon("file-earmark-spreadsheet")} Excel</button><button class="btn sm sec" onclick="statementPdf(${p.id})">${icon("filetype-pdf")} PDF</button><button class="btn sm sec" onclick="printStatement(${p.id},'','')">${icon("printer")} Print</button></div>
          </div>
          <div id="sstmt"><div class="empty waiting">Loading…</div></div>
        </div>
      </aside>
    </div>`);
  v.appendChild(grid);
  const t = today(),
    list = appData.payments.filter(
      (x) =>
        x.direction === "out" &&
        x.date === t &&
        x.business === shownBusiness() &&
        x.partyId === p.id,
    );
  document.getElementById("stoday").innerHTML = list.length
    ? `<table>
        <tbody>${list
          .slice()
          .reverse()
          .map(
            (x) =>
              `<tr${revStyle(x)}><td>${escapeHtml(x.time)}</td><td>${escapeHtml(x.isReversal ? x.refNo : x.no)} <span class="muted">${escapeHtml(x.note || "")}</span></td><td>${escapeHtml(x.mop)}</td><td class="n">${formatNumber(x.amount)}${x.discount ? ' <span class="chip">disc ' + formatNumber(x.discount) + "</span>" : ""}</td><td class="u-nowrap">${revCell("payments", x, "supplier payment")} ${printLink("payments", x)}</td>
              </tr>`,
          )
          .join("")}</tbody>
      </table>`
    : '<div class="empty">Nothing paid to this supplier today.</div>';
  const seq = renderSeq;
  call("partyLedger", p.id, {}).then((L) => {
    const host = document.getElementById("sstmt");
    if (!L || seq !== renderSeq || !host) return;
    host.innerHTML = L.rows.length
      ? `<div class="tablewrap" style="max-height:70vh">
          <table>
            <thead>
              <tr><th>Date</th><th>Entry</th><th>Details</th><th class="n">Purchase</th><th class="n">Paid</th><th class="n">We owe</th></tr>
            </thead>
            <tbody>
              <tr class="muted"><td></td><td>Brought forward</td><td></td><td></td><td></td><td class="n">${formatNumber(L.broughtForward)}</td></tr>
              ${L.rows
                .map(
                  (r) =>
                    `<tr${r.reversal ? ' class="rev"' : ""}><td>${formatDate(r.datetime)}</td><td>${escapeHtml(r.ref)}</td><td>${entryItems(r)}</td><td class="n">${r.increase ? formatNumber(r.increase) : ""}</td><td class="n">${r.decrease ? formatNumber(r.decrease) : ""}</td><td class="n">${formatNumber(r.balance)}</td></tr>`,
                )
                .join("")}
              <tr class="tot"><td colspan="5">We owe now</td><td class="n">${formatNumber(L.balance)}</td></tr>
            </tbody>
          </table>
        </div>`
      : '<div class="empty">No purchase or payment recorded for this supplier yet.</div>';
  });
  setTimeout(() => document.getElementById("sa")?.focus(), 50);
}
function supPayScreen(v) {
  if (recoveryInAccounts()) {
    const open = party(acOpen);
    acKind = "supplier";
    if (!open) {
      cSub = "accounts";
      return accountsScreen(v);
    }
    return supplierPage(v, open);
  }
  const sup = appData.parties.filter(
    (p) =>
      (p.type === "supplier" || p.type === "both") && p.active && p.business === shownBusiness(),
  );
  if (!sup.length) {
    v.appendChild(
      makeElement(
        `<div class="scr">
            <div class="scrh">
              <h2>${icon("tag")} Supplier payment</h2><button class="btn sm sec" onclick="acKind='supplier';cSub='accounts';render()">${icon("arrow-left")} Accounts</button>
            </div>
            <div class="empty">No suppliers yet. The owner adds them in Office → Parties → Supplier (or uploads the parties Excel).</div>
          </div>`,
      ),
    );
    return;
  }
  v.appendChild(
    makeElement(`<div class="scr">
        <div class="scrh">
          <h2>${icon("tag")} Supplier payment</h2><button class="btn sm sec" onclick="acKind='supplier';cSub='accounts';render()">${icon("arrow-left")} Accounts</button>
        </div>
        <div class="hint">Reduces what you owe the supplier — not a shop expense, so profit stays correct.</div>
        <div class="row">
          <div class="fld"><label>Supplier</label><select id="ss" data-search>${sup.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}${s.balance > 0 ? " (owe " + formatNumber(s.balance) + ")" : s.balance < 0 ? " (advance " + formatNumber(-s.balance) + ")" : ""}</option>`).join("")}</select>
          </div>
          <div class="fld sm"><label>Amount</label><input id="sa" type="number" onkeydown="if(event.key==='Enter')saveSupPay()"></div>
          <div class="fld sm"><label>Paid by</label>${modeSelect("sm", true)}
          </div>
          <div class="fld xs"><label>Discount</label><input id="sd" type="number" placeholder="0" title="Discount the supplier gave (settles balance, no money paid)"></div>
          <div class="fld"><label>Note / voucher</label><input id="sn"></div>
          <div class="fld xs u-self-end"><button class="btn" onclick="saveSupPay()">${icon("floppy")} Save</button>
          </div>
        </div>
        <div id="stoday" class="u-mt10"></div>
      </div>`),
  );
  const t = today(),
    list = appData.payments.filter(
      (p) => p.direction === "out" && p.date === t && p.business === shownBusiness(),
    );
  document.getElementById("stoday").innerHTML = list.length
    ? `<div class="muted" style="font-size:11px;margin-bottom:4px">Supplier payments today</div>
      <table>
        <tbody>${list
          .slice()
          .reverse()
          .map(
            (p) =>
              `<tr${revStyle(p)}><td>${escapeHtml(p.time)}</td><td>${escapeHtml(party(p.partyId)?.name || "-")} <span class="muted">${escapeHtml(p.isReversal ? p.refNo : p.no)} ${escapeHtml(p.note || "")}</span></td><td>${escapeHtml(p.mop)}</td><td class="n">${formatNumber(p.amount)}${p.discount ? ' <span class="chip">disc ' + formatNumber(p.discount) + "</span>" : ""}</td><td class="u-nowrap">${revCell("payments", p, "supplier payment")} ${printLink("payments", p)}</td>
              </tr>`,
          )
          .join("")}</tbody>
      </table>`
    : "";
  // opened from Accounts with a supplier chosen: pick them
  if (acOpen && sup.some((x) => x.id === acOpen)) document.getElementById("ss").value = acOpen;
  acOpen = null;
  setTimeout(() => document.getElementById("sa")?.focus(), 50);
}
let supplierPaymentInProgress = false;
async function saveSupPay() {
  if (saving || supplierPaymentInProgress) return;
  supplierPaymentInProgress = true;
  try {
    await saveSupPayValidated();
  } finally {
    supplierPaymentInProgress = false;
  }
}
async function saveSupPayValidated() {
  const id = document.getElementById("ss").value;
  if (!id) {
    toast("Pick supplier");
    return;
  }
  const amt = +document.getElementById("sa").value || 0,
    disc = +document.getElementById("sd").value || 0;
  if (amt + disc <= 0) {
    toast("Enter amount");
    return;
  }
  if (disc > 0 && !document.getElementById("sn").value.trim()) {
    toast("Write why the discount was given (note)");
    document.getElementById("sn").focus();
    return;
  }
  const p = party(id);
  if (awayFor !== p.business) await loadAway();
  if (
    amt + disc > Math.max(0, p.balance) &&
    !(await askConfirm(
      `${p.name}: paying ${formatNumber(amt)} but only ${formatNumber(Math.max(0, p.balance))} is owed.\nThe extra becomes an advance.${awayText(p) ? `\n\n${p.name}: ${awayText(p)}. A payment of that is entered on that branch's PC.` : ""} Continue?`,
    ))
  )
    return;
  saving = true;
  const r = await call("post", "payment", {
    party_id: +id,
    direction: "out",
    amount: amt,
    discount: disc,
    payment_method: document.getElementById("sm").value,
    note: document.getElementById("sn").value,
  });
  saving = false;
  if (!r) return;
  toast(`✓ Supplier paid · ${newNo("payments", r, { direction: "out" })}`, 2500);
  await refresh();
  render();
  if (appData.settings.receipt.autoPrint) printReceipt("payments", r);
}
// Recovery: money received from a customer against their balance.
// Left: the form and insights about the chosen customer (owner, 2026-12-23: nothing else there).
// Right: the same customer's full statement as a document that can be saved as a picture.
const OVERDUE_DAYS = 7;
let recAges = new Map(); // party id → { daysOldest, oldest } from the ageing report

async function recoveryScreen(v) {
  // Khosa Traders: this screen is one customer's page inside Accounts → Customers
  const page = recoveryInAccounts();
  const open = page ? party(acOpen) : null;
  if (page) acKind = "customer";
  if (page && !open) {
    cSub = "accounts";
    return accountsScreen(v);
  }
  const seq = renderSeq;
  const [ages] = await Promise.all([
    call("ageing", { side: "ar", business: shownBusiness() }),
    loadAway(), // what the same customers owe in another branch's books
  ]);
  if (seq !== renderSeq) return; // the cashier moved to another screen while this loaded
  recAges = new Map((ages || []).map((a) => [a.party_id, a]));

  const eligible = customersFor(shownBusiness());
  const grid = makeElement(`<div class="recgrid">
      <div class="recleft"></div>
      <aside class="recright">
        <div class="scr stmtcard">
          <div class="sb">
            <h3 class="u-m0">${icon("journal-text")} ${page ? "Every bill and payment" : "Customer history"}</h3>
            <div class="flex" id="rsbtn"></div>
          </div>
          <div id="rstmt" class="stmtdoc"><div class="empty">Pick a customer to see every bill and payment.</div>
          </div>
        </div>
      </aside>
    </div>`);
  if (page) v.appendChild(makeElement(accountsTabs("customer")));
  v.appendChild(grid);
  const left = grid.querySelector(".recleft");

  const pick = page
    ? `<input type="hidden" id="rc" value="${open.id}">`
    : `<div class="fld"><div class="lblrow"><label for="rc">Customer</label><button class="link" id="rcnew" onclick="newRecoveryCustomer()">+ New customer</button></div><select id="rc" data-search onchange="rcBal()"><option value="">${eligible.length ? "Choose a customer" : "No active customers"}</option>${eligible
        .slice()
        .sort((a, b) => owedAll(b) - owedAll(a) || a.name.localeCompare(b.name))
        .map((c) => `<option value="${c.id}">${escapeHtml(c.name)} — ${balanceText(c)}</option>`)
        .join("")}</select>
          </div>`;
  const head = page
    ? `<div class="scrh">
          <h2>${icon("person")} ${escapeHtml(open.name)}</h2><button class="btn sm sec" id="acback" onclick="accountsGo('customer')">${icon("arrow-left")} Customers</button>
        </div>
        <div class="sb u-mb8">
          <span class="muted">${escapeHtml(open.whatsapp || open.phone || "")}</span>
          <span id="acbal" class="b ${open.balance > 0 ? "neg" : ""}">${open.balance < 0 ? "Advance with us: " + money(-open.balance) : "Owes us: " + money(open.balance)}</span>
        </div>
        <div class="flex u-mb10">
          <button class="btn sm sec" onclick="evaluationModal(${open.id})">${icon("clipboard-data")} Evaluation</button>
          <button class="btn sm sec" onclick="partyLedgerModal(${open.id})">${icon("journal-text")} Ledger</button>
          <button class="btn sm sec" onclick="newOrder('sale',${open.id})">${icon("clipboard-plus")} Order</button>
          <button class="btn sm sec" onclick="profileModal(${open.id})">${icon("person-lines-fill")} Profile</button>
          ${open.balance > 0 ? `<button class="btn sm sec" onclick="reminderModal('balance',${open.id})">${icon("chat-dots")} Reminder</button>` : ""}
        </div>
        <h3 class="u-m-0-0-6">${icon("cash-stack")} Receive payment</h3>`
    : `<div class="scrh">
          <h2>${icon("cash-stack")} Recovery</h2>
        </div>`;
  left.appendChild(
    makeElement(`<div class="scr">
        ${head}
        <div class="row">
          ${pick}
          <div class="fld sm"><label>Amount</label><input id="ra" type="number" onkeydown="if(event.key==='Enter')saveRecovery()"></div>
          <div class="fld sm"><label>Received by</label>${modeSelect("rm", true, "rcBank()")}
          </div>
        </div>
        <div class="row">
          <div class="fld sm"><label>Discount</label><input id="rd" type="number" placeholder="0" title="Discount given to settle the balance"></div>
          <div class="fld"><label>Note</label><input id="rn"></div>
          <div class="fld sm u-self-end"><button class="btn r savefull" id="rcSave" onclick="saveRecovery()">${icon("floppy")} Save</button>
          </div>
        </div>
        <div id="rbank"></div>
        <div id="rbi" class="u-fs12 u-mt6"></div>
      </div>`),
  );

  if (page) {
    // only this customer's receipts of today (to print or reverse); the day's total is on Today
    const list = appData.payments.filter(
      (p) => p.direction === "in" && p.date === today() && p.partyId === open.id,
    );
    left.appendChild(
      makeElement(
        `<div class="scr u-mt10">
          <h3 class="u-m0">Received from this customer today — ${money(list.reduce((a, p) => a + p.amount, 0))}</h3>
          ${list.length ? `<div class="tablewrap" style="max-height:30vh;margin-top:6px"><table><tbody>${recRows(list.slice().reverse())}</tbody></table></div>` : '<div class="empty">Nothing received from this customer today.</div>'}
        </div>`,
      ),
    );
    rcBal();
    rcBank();
    setTimeout(() => document.getElementById("ra")?.focus(), 50);
    return;
  }
  left.appendChild(makeElement('<div class="scr u-mt10" id="recins"></div>'));
  // opened from Accounts with a customer chosen: pick them
  const selectable = eligible.some((c) => c.id === Number(acOpen));
  const most = eligible.slice().sort((a, b) => owedAll(b) - owedAll(a))[0];
  document.getElementById("rc").value = selectable
    ? acOpen
    : most && owedAll(most) > 0
      ? most.id
      : "";
  acOpen = null;
  makeSearchable(document.getElementById("rc"));
  rcBal();
  rcBank();
  if (document.getElementById("rc").value) document.getElementById("ra")?.focus();
}

function newRecoveryCustomer() {
  profileModal(null, {
    type: "customer",
    business: shownBusiness(),
    onSaved: (id) => {
      if (cSub === "recovery") acOpen = id;
    },
  });
}

/** What a customer owes here and in the other branches' books together. */
const owedAll = (p) => p.balance + awayOf(p).reduce((a, r) => a + r.balance, 0);
function balanceText(p) {
  const n = owedAll(p);
  const places = awayOf(p)
    .filter((r) => Math.abs(r.balance) >= 0.5)
    .map((r) => r.srcName);
  if (Math.abs(n) < 0.5) return "no balance";
  return `${n > 0 ? "owes " + stMoney(n) : "advance " + stMoney(-n)}${places.length ? ` (${escapeHtml(places.join(", "))})` : ""}`;
}
function recRows(list) {
  return list
    .map(
      (p) =>
        `<tr${revStyle(p)}><td>${escapeHtml(p.time)}</td><td>${escapeHtml(party(p.partyId)?.name || "-")} <span class="muted">${escapeHtml(p.isReversal ? p.refNo : p.no)} ${escapeHtml(p.note || "")}</span></td><td>${escapeHtml(p.mop)}${p.bankRef ? ' <span class="muted">' + escapeHtml(p.bankRef) + "</span>" : ""}${p.hasReceipt ? ` <button class="link" title="Receipt photo" onclick="call('openReceipt',${p.id})">${icon("paperclip")}</button>` : ""}</td><td class="n">${formatNumber(p.amount)}${p.discount ? ' <span class="chip">disc ' + formatNumber(p.discount) + "</span>" : ""}</td><td class="u-nowrap">${revCell("payments", p, "recovery")} ${printLink("payments", p)}</td></tr>`,
    )
    .join("");
}

// A list in a full-screen pop-up, with a search box that filters the rows as you type.
function fullList(title, tools, head, rows, total) {
  openModal(`<div class="sb">
      <h3 class="u-m0">${title}</h3>
      <div class="flex">${total || ""}<button class="btn sec" onclick="closeModal()">Close</button></div>
    </div>
    <div class="row" style="margin:8px 0">
      <div class="fld"><input id="flq" placeholder="Search name, note, method…" autocomplete="off"></div>${tools || ""}
    </div>
    <div class="tablewrap fullwrap">
      <table id="flt"><thead>${head}</thead><tbody>${rows || '<tr><td class="empty" colspan="6">Nothing to show.</td></tr>'}</tbody></table>
    </div>`);
  document.getElementById("modal").classList.add("full");
  const q = document.getElementById("flq");
  q.oninput = () => {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    document.querySelectorAll("#flt tbody tr").forEach((tr) => {
      const text = tr.textContent.toLowerCase();
      tr.hidden = !words.every((w) => text.includes(w));
    });
  };
  setTimeout(() => q.focus(), 30);
}
// Below the recovery form: how the chosen customer buys on credit and pays, read from the statement
// beside it, so another branch's entries count too. age = their oldest unpaid bill.
function customerInsights(L, age) {
  const undone = new Set(L.rows.map((r) => r.reverses).filter(Boolean));
  const rows = L.rows.filter((r) => !r.reversal && !undone.has(r.ledgerId));
  const isPaid = (r) =>
    r.decrease > 0 && (r.refTable === "payments" || (r.old && !r.lines?.length));
  const isBill = (r) => r.increase > 0 && ["sales", "opd", "retailplus"].includes(r.refTable);
  const day = (r) => r.datetime.slice(0, 10);
  const daysFrom = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  const ago = (d) => {
    const n = daysFrom(d, today());
    return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
  };
  const sum = (list, k) => list.reduce((a, r) => a + r[k], 0);
  // the entries of the latest document of a kind (a payment with a discount can be two rows)
  const latest = (list, k) => {
    const last = list.at(-1);
    if (!last) return null;
    const same = list.filter((r) => r.refTable === last.refTable && r.refId === last.refId);
    return {
      row: last,
      amount: sum(
        same.filter((r) => day(r) === day(last)),
        k,
      ),
      day: day(last),
    };
  };
  const paid = rows.filter(isPaid),
    bills = rows.filter(isBill);
  const lastPaid = latest(paid, "decrease"),
    lastBill = latest(bills, "increase");
  const from = addDays(today(), -29);
  const paid30 = sum(
      paid.filter((r) => day(r) >= from),
      "decrease",
    ),
    credit30 = sum(
      bills.filter((r) => day(r) >= from),
      "increase",
    );
  const paidAll = sum(paid, "decrease");
  // what there was to pay: bills and opening balance, less goods returned and other corrections
  const owedInAll = sum(rows, "increase") - (sum(rows, "decrease") - paidAll);
  const days = [...new Set(paid.map(day))],
    gaps = days
      .slice(1)
      .map((d, i) => daysFrom(days[i], d))
      .sort((a, b) => a - b);
  const bought = new Map();
  for (const r of bills)
    for (const l of entryLines(r)) bought.set(l.name, (bought.get(l.name) || 0) + l.amount);
  const top = [...bought].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const owes = L.balance > 0.5;
  const late = owes && age ? age.daysOldest : 0;
  const item = (label, value, small = "", bad = false) =>
    `<div class="insight ${bad ? "bad" : ""}"><span>${label}</span><b>${value}</b>${small ? `<small class="muted">${small}</small>` : ""}</div>`;
  return [
    item(
      "Oldest unpaid bill",
      !owes ? "Nothing owed" : age ? `${late} day${late === 1 ? "" : "s"}` : "—",
      owes && age ? `since ${formatDate(age.oldest)}` : "",
      late > OVERDUE_DAYS,
    ),
    item(
      "Last payment",
      lastPaid ? stMoney(lastPaid.amount) : "Never paid",
      lastPaid ? `${formatDate(lastPaid.day)} · ${ago(lastPaid.day)}` : "",
      owes && !lastPaid,
    ),
    item(
      "Last credit bill",
      lastBill ? stMoney(lastBill.amount) : "None",
      lastBill ? `${formatDate(lastBill.day)} · ${ago(lastBill.day)}` : "",
    ),
    item(
      "Usually pays",
      gaps.length > 1
        ? `every ${gaps[Math.floor(gaps.length / 2)]} days`
        : "Not enough payments yet",
      days.length ? `paid on ${days.length} day${days.length === 1 ? "" : "s"} so far` : "",
    ),
    item("New credit, last 30 days", stMoney(credit30), "", credit30 > paid30),
    item("Paid, last 30 days", stMoney(paid30)),
    item(
      "Paid so far",
      stMoney(paidAll),
      owedInAll > 0.5
        ? `${paidAll <= owedInAll ? Math.floor((paidAll / owedInAll) * 100) + "% " : ""}of ${stMoney(owedInAll)}`
        : "",
    ),
    top.length
      ? item(
          "Buys most on credit",
          top
            .map(
              ([name, amount]) =>
                `${escapeHtml(name)} <small class="muted">${stMoney(amount)}</small>`,
            )
            .join("<br>"),
        )
      : "",
  ].join("");
}
function drawInsights(L, age) {
  const box = document.getElementById("recins");
  if (box)
    box.innerHTML = `<h3 class="u-m-0-0-8">${icon("lightbulb")} Insights${L ? ` · ${escapeHtml(L.party.name)}` : ""}</h3>${L ? `<div class="insights">${customerInsights(L, age)}</div>` : '<div class="empty">Choose a customer to see how they buy and pay.</div>'}`;
}

// The selected customer's statement, drawn as a document on the right.
let stmtSeq = 0;
async function loadRecStatement(id) {
  const host = document.getElementById("rstmt"),
    buttons = document.getElementById("rsbtn");
  if (!host) return;
  if (!id) {
    host.innerHTML = '<div class="empty">Pick a customer to see every bill and payment.</div>';
    buttons.innerHTML = "";
    stmtSeq++;
    drawInsights(null);
    return;
  }
  const mine = ++stmtSeq;
  const L = await call("partyLedger", +id, {});
  if (!L || mine !== stmtSeq || !document.getElementById("rstmt")) return;
  // the oldest unpaid bill, here or in another branch's books
  const ages = [
    recAges.get(+id),
    ...awayOf(party(+id)).map((r) => ({ daysOldest: r.days, oldest: r.since })),
  ];
  const age = ages.filter((a) => a?.oldest).sort((a, b) => b.daysOldest - a.daysOldest)[0];
  drawInsights(L, age);
  const body = statementDoc(L, age);
  host.innerHTML = `<div class="phoneonly"><div class="kpi ${L.balance > 0 ? "d" : ""}"><div class="l">${L.balance < 0 ? "Paid ahead" : "Balance due"}</div><div class="v s">${money(Math.abs(L.balance))}</div></div>${stmtCards(L, entryItems, "On credit", "Paid")}${slabGrid(L)}</div><div class="pconly"></div>`;
  showDoc(host.querySelector(".pconly"), body);
  window.__stmtDoc = {
    body,
    name: `Statement ${L.party.name} ${formatDate(today()).replace(/\//g, "-")}`,
  };
  buttons.innerHTML = `<button class="btn sm" onclick="statementPdf(${+id})">${icon("filetype-pdf")} PDF</button><button class="btn sm sec" onclick="statementExcel(${+id})">${icon("file-earmark-spreadsheet")} Excel</button><button class="btn sm sec" onclick="statementPicture(${+id})">${icon("image")} Save as picture</button><button class="btn sm sec" onclick="printStatement(${+id},'','')">${icon("printer")} Print</button><button class="btn sm sec" onclick="reminderModal('balance',${+id})">${icon("chat-dots")} Reminder</button>`;
}

// The saved record behind a statement line (a bill, return or visit), if this screen holds it.
function entryDoc(r) {
  if (r.away) return null; // another branch's entry: its number means another bill here
  if (r.refTable === "sales" || r.refTable === "sale_returns")
    return appData.sales.find((x) => x.id === r.refId && (x.table || "sales") === r.refTable);
  return r.refTable === "opd" ? appData.opd.find((x) => x.id === r.refId) : null;
}
// The products and services on a statement line. code = the barcode / code the item is sold by.
function entryLines(r) {
  if (r.away) return r.goods.map((g) => ({ ...g, code: g.code || "" }));
  const doc = entryDoc(r);
  if (!doc) return [];
  const product = (l) => ({
    name: prod(l.productId)?.name || "?",
    code: prod(l.productId)?.code || "",
    qty: Math.abs(l.qtyBase),
    price: l.price,
    amount: Math.abs(l.amount),
  });
  if (r.refTable !== "opd") return doc.lines.map(product);
  const service = (x) => ({
    name: x.name,
    code: "",
    qty: 1,
    price: Math.abs(x.fee),
    amount: Math.abs(x.fee),
  });
  return [...doc.services.map(service), ...doc.products.map(product)];
}
// What a statement line was: the products on a bill, or how a payment came in.
function entryItems(r) {
  const line = (text) => `<div class="it-note">${text}</div>`;
  const note = r.note ? line(escapeHtml(r.note)) : "";
  // an old Retail Plus entry: its items are already written out, one per line
  if (r.old && r.lines && r.lines.length)
    return r.lines.map((l) => `<div class="it"><span>${escapeHtml(l)}</span></div>`).join("");
  if (r.away)
    return (
      entryLines(r)
        .map(
          (l) =>
            `<div class="it"><span>${escapeHtml(l.name)}</span><span class="q">${formatQty(l.qty)} × ${formatNumber(l.price)} = ${formatNumber(l.amount)}</span></div>`,
        )
        .join("") + note
    );
  const doc = entryDoc(r);
  if (doc) {
    const owed = Math.abs(doc.total) - Math.abs(doc.paid);
    return (
      entryLines(r)
        .map(
          (l) =>
            `<div class="it"><span>${escapeHtml(l.name)}${l.code ? ` <small class="bc">Barcode ${escapeHtml(l.code)}</small>` : ""}</span><span class="q">${formatQty(l.qty)} × ${formatNumber(l.price)} = ${formatNumber(l.amount)}</span></div>`,
        )
        .join("") +
      (doc.discount ? line(`Bill discount ${formatNumber(doc.discount)}`) : "") +
      (doc.paid && owed > 0.005
        ? line(
            `Bill ${formatNumber(Math.abs(doc.total))}, paid ${formatNumber(Math.abs(doc.paid))}, on credit ${formatNumber(owed)}`,
          )
        : "") +
      note
    );
  }
  if (r.refTable === "payments") {
    const p = appData.payments.find((x) => x.id === r.refId);
    if (p)
      return line(
        escapeHtml([p.mop, p.bankRef, p.note].filter(Boolean).join(" · ")) +
          (p.discount ? " · discount " + formatNumber(p.discount) : ""),
      );
  }
  return note;
}

// Customer statement, laid out like a voucher: who, balance due, every entry, what to note.
function statementDoc(L, age) {
  const p = { ...L.party, ...(party(L.party.id) || {}) };
  const rows = L.rows;
  const billed = rows.reduce((a, r) => a + (r.increase || 0), 0),
    paid = rows.reduce((a, r) => a + (r.decrease || 0), 0);
  // money received only: a sale return also lowers the balance, but it is not a payment
  const payments = rows.filter(
    (r) =>
      r.decrease > 0 &&
      !r.reversal &&
      r.refTable !== "sale_returns" &&
      r.refTable !== "purchase_returns",
  );
  const lastPay = payments[payments.length - 1];
  const days = age?.daysOldest || 0;
  const since30 = addDays(today(), -30);
  const billed30 = rows
      .filter((r) => r.datetime.slice(0, 10) >= since30)
      .reduce((a, r) => a + (r.increase || 0), 0),
    paid30 = rows
      .filter((r) => r.datetime.slice(0, 10) >= since30)
      .reduce((a, r) => a + (r.decrease || 0), 0);
  const daysSincePay = lastPay
    ? Math.round((new Date(today()) - new Date(lastPay.datetime.slice(0, 10))) / 864e5)
    : null;

  const notes = [];
  if (L.balance > 0 && days > OVERDUE_DAYS)
    notes.push(
      `<li class="neg">Oldest unpaid bill is from ${formatDate(age.oldest)} — <b>${days} days</b> without being cleared.</li>`,
    );
  if (lastPay)
    notes.push(
      `<li>Last payment ${money(lastPay.decrease)} on ${formatDate(lastPay.datetime)} (${daysSincePay} day(s) ago).</li>`,
    );
  else if (L.balance > 0) notes.push('<li class="neg">No payment received yet.</li>');
  notes.push(
    `<li>Last 30 days: billed ${money(billed30)}, paid ${money(paid30)}${billed30 > paid30 ? ' — <span class="neg">balance is growing</span>' : ""}.</li>`,
  );
  if (L.places)
    notes.push(
      `<li>${L.places.map((x) => `${escapeHtml(x.name)}'s books: ${money(x.balance)}`).join("; ")}.</li>`,
    );
  if (stmtHistoryNote(L)) notes.push(`<li>${escapeHtml(stmtHistoryNote(L))}</li>`);
  if (L.balance < 0)
    notes.push(`<li class="ok">Customer has an advance of ${money(-L.balance)}.</li>`);

  return `${docHeader("Customer statement", "As at " + formatDate(today()))}
    <div class="doc-meta">
      <div><span>Customer</span><b>${escapeHtml(p.name)}</b></div>
      <div><span>Phone</span><b>${escapeHtml(p.whatsapp || p.phone || "—")}</b></div>
      ${p.address || p.farmName ? `<div><span>Address</span><b>${escapeHtml([p.farmName, p.address].filter(Boolean).join(", "))}</b></div>` : ""}
      <div><span>Entries</span><b>${rows.length}</b></div>
    </div>
    <div class="doc-big ${L.balance > 0 ? "due" : ""}"><span>${L.balance < 0 ? "Advance with us" : "Balance due"}</span><b>${money(Math.abs(L.balance))}</b></div>
    ${L.balance > 0 && days > OVERDUE_DAYS ? `<div class="alert bad">Payment overdue: unpaid for ${days} days (since ${formatDate(age.oldest)}).</div>` : ""}
    <table>
      <thead>
        <tr><th>Date</th><th>Entry</th><th>Products / details</th><th class="n">Bill</th><th class="n">Paid</th><th class="n">Balance</th></tr>
      </thead>
      <tbody>
        <tr class="muted"><td></td><td>Brought forward</td><td></td><td></td><td></td><td class="n">${formatNumber(L.broughtForward)}</td></tr>
        ${rows
          .map(
            (r) =>
              `<tr${r.reversal ? ' class="rev"' : ""}><td>${formatDate(r.datetime)}<div class="tm">${r.old ? "" : escapeHtml(r.datetime.slice(11, 16))}</div></td><td>${escapeHtml(r.ref)}</td><td>${entryItems(r)}</td><td class="n">${r.increase ? formatNumber(r.increase) : ""}</td><td class="n">${r.decrease ? formatNumber(r.decrease) : ""}</td><td class="n">${formatNumber(r.balance)}</td></tr>`,
          )
          .join("")}
        <tr class="tot"><td colspan="3">Total</td><td class="n">${formatNumber(billed)}</td><td class="n">${formatNumber(paid)}</td><td class="n">${formatNumber(L.balance)}</td></tr>
      </tbody>
    </table>
    <h4>Notes</h4>
    <ul class="notes">${notes.join("")}</ul>
    ${L.slabs ? `<div class="keep"><h4>Unpaid balance by days</h4>${slabTable(L)}</div>` : ""}
    ${docFooter()}`;
}

// Bank receipts: the reference / TID from the receipt the customer shares, and its photo.
let rcReceipt = null;
function rcBank() {
  const box = document.getElementById("rbank");
  if (!box) return;
  if (document.getElementById("rm")?.value !== "Bank") {
    box.innerHTML = "";
    rcReceipt = null;
    return;
  }
  const accounts = [
    ...new Set(appData.payments.filter((p) => p.bankAccount).map((p) => p.bankAccount)),
  ];
  box.innerHTML = `<div class="row u-mt6">
      <div class="fld"><label>Bank reference / TID <span class="neg">*</span></label><input id="rbr" placeholder="from the receipt the customer sent"></div>
      <div class="fld"><label>Into account (optional)</label><input id="rba" list="rbal" placeholder="e.g. HBL Khosa Traders"><datalist id="rbal">${accounts.map((a) => `<option value="${escapeHtml(a)}">`).join("")}</datalist>
      </div>
      <div class="fld u-self-end"><button class="btn sm sec" onclick="rcPickReceipt()">${icon("paperclip")} Receipt photo</button> <span class="muted u-fs12" id="rbp">${rcReceipt ? escapeHtml(rcReceipt.name) : "optional"}</span>
      </div>
    </div>
    <div class="muted u-fs11">Check the money has reached the bank before saving. The same reference cannot be entered twice.</div>`;
}
async function rcPickReceipt() {
  const label = document.getElementById("rbp");
  const customer = document.getElementById("rc");
  const customerId = customer?.value;
  if (!label || !customerId) return;
  const r = await call("pickReceipt");
  if (
    !r ||
    r === true ||
    !label.isConnected ||
    !customer.isConnected ||
    customer.value !== customerId
  )
    return;
  rcReceipt = r;
  rcReceipt.customerId = customerId;
  label.textContent = r.name;
}
function rcBal() {
  const id = document.getElementById("rc")?.value,
    info = document.getElementById("rbi");
  if (!info) return;
  if (rcReceipt && rcReceipt.customerId !== id) {
    rcReceipt = null;
    const label = document.getElementById("rbp");
    if (label) label.textContent = "optional";
  }
  const p = party(id);
  if (p && awayFor !== p.business) loadAway(() => info.isConnected && rcBal());
  const late = p && (recAges.get(p.id)?.daysOldest || 0) > OVERDUE_DAYS;
  document.getElementById("rcSave").disabled = !p;
  info.innerHTML = p
    ? (p.balance > 0
        ? `Balance owed by <b>${escapeHtml(p.name)}</b>: <b>${stMoney(p.balance)}</b>${awayText(p) ? " on this PC" : ""}${late ? ` <span class="chip danger">late ${recAges.get(p.id).daysOldest} days</span>` : ""}`
        : awayText(p)
          ? `<b>${escapeHtml(p.name)}</b> ${escapeHtml(awayText(p))}${p.balance < 0 ? `, and has an advance of ${stMoney(-p.balance)} here` : ""}. Enter the payment on that branch's PC; saved here it stays an advance in this PC's books.`
          : `${p.balance < 0 ? "Advance held: " + stMoney(-p.balance) + ". " : "No outstanding balance. "}A new payment will be recorded as an advance.`) +
      (p.balance > 0 ? awayChip(p) : "")
    : "Choose a customer to record a payment.";
  loadRecStatement(p ? p.id : null);
}
let recoveryInProgress = false;
async function saveRecovery() {
  if (saving || recoveryInProgress) return;
  recoveryInProgress = true;
  try {
    await saveRecoveryValidated();
  } finally {
    recoveryInProgress = false;
  }
}
async function saveRecoveryValidated() {
  const customer = document.getElementById("rc");
  const id = customer.value;
  if (!id) {
    toast("Pick customer");
    return;
  }
  const amt = +document.getElementById("ra").value || 0,
    disc = +document.getElementById("rd").value || 0;
  if (amt < 0 || disc < 0 || amt + disc <= 0) {
    toast("Enter amount");
    return;
  }
  if (disc > 0 && !document.getElementById("rn").value.trim()) {
    toast("Write why the discount was given (note)");
    document.getElementById("rn").focus();
    return;
  }
  const method = document.getElementById("rm").value;
  const bankRef = (document.getElementById("rbr")?.value || "").trim();
  if (method === "Bank" && amt > 0 && !bankRef) {
    toast("Enter the bank reference / TID from the receipt", 2500);
    document.getElementById("rbr")?.focus();
    return;
  }
  const payment = {
    party_id: +id,
    direction: "in",
    amount: amt,
    discount: disc,
    payment_method: method,
    note: document.getElementById("rn").value,
    ...(method === "Bank"
      ? {
          bank_ref: bankRef,
          bank_account: document.getElementById("rba")?.value || "",
          receipt_token: rcReceipt?.token,
        }
      : {}),
  };
  // the balance as it is now: someone else may have saved a payment or reversed one meanwhile
  await refresh();
  if (!customer.isConnected) return;
  const p = party(id);
  if (!p) return toast("This customer is no longer in the list");
  if (
    amt + disc > p.balance &&
    !(await askConfirm(
      `${p.name} owes ${formatNumber(p.balance)} but you entered ${formatNumber(amt)}.\nThe extra becomes an advance.${awayText(p) ? `\n\n${p.name}: ${awayText(p)}. A payment of that is entered on that branch's PC.` : ""} Continue?`,
    ))
  )
    return;
  if (!customer.isConnected || customer.value !== id || saving) return;
  saving = true;
  let r;
  try {
    r = await call("post", "payment", payment);
  } finally {
    saving = false;
  }
  if (!r) return;
  rcReceipt = null;
  toast(`✓ Recovery saved · ${newNo("payments", r, { direction: "in" })}`, 2500);
  await refresh();
  acOpen = +id; // the same customer stays chosen
  render();
  if (appData.settings.receipt.autoPrint) printReceipt("payments", r);
}
// The full profile form; the new customer is picked on the bill / visit being made.
function addCustQuick() {
  profileModal(null, {
    type: "customer",
    business: shownBusiness(),
    onSaved: (id) => {
      if (bill) bill.customerId = String(id);
      if (visit) visit.customerId = String(id);
    },
  });
}
