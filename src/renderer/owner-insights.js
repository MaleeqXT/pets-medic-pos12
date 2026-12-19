"use strict";
/* Owner side: Insights & forecast. Reads the sales already in the books and turns them into
   plain advice: what sells best, what next month will probably look like, what to order,
   what to stop buying. Everything is worked out on this PC from the saved entries.

   How the forecast works (kept simple so it can be explained to anyone):
   - Each product's sales are added up per calendar month.
   - Next month = the last three full months, the most recent counting most (3 : 2 : 1).
   - If this month has run at least a week, its pace is blended in half and half.
   - With six months of history, a rising or falling trend nudges it (at most ±30%).
   Months before the first sale in the app are not counted as zero. */

const INSIGHT_PERIODS = [
  ["month", "Monthly", 30],
  ["quarter", "Quarterly", 91],
  ["year", "Annual", 365],
];
let insightPeriod = "month";
const TEXT_COLUMNS = ["Product", "Last sold"]; // every other column is a number

const monthKey = (day) => day.slice(0, 7);
function addMonths(key, n) {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const pctChange = (now, before) => (before > 0 ? ((now - before) / before) * 100 : null);

// Allocate the bill discount once. A return already carries the discounted amount.
// Round cumulative shares so the last line absorbs only the remaining paisas.
function netSaleLines(s) {
  if (!s.discount || !s.subtotal) return s.lines;
  let subtotal = 0,
    allocated = 0;
  return s.lines.map((l) => {
    subtotal += l.amount;
    const through = Math.round((100 * subtotal * s.total) / s.subtotal);
    const amount = (through - allocated) / 100;
    allocated = through;
    return { ...l, amount };
  });
}
function soldLines(business) {
  const out = [];
  for (const bill of [...appData.sales, ...appData.opd]) {
    if (business && bill.business !== business) continue;
    for (const l of bill.lines ? netSaleLines(bill) : bill.products || []) {
      out.push({
        date: bill.date,
        productId: l.productId,
        qty: l.qtyBase,
        amount: l.amount,
        cost: l.qtyBase * (l.costAtSale || 0),
        sold: !bill.isReturn && !bill.isReversal && !bill.reversedBy && l.qtyBase > 0,
      });
    }
  }
  return out;
}

// Next-month figure from monthly totals: { months: { "2026-11": n, … }, firstMonth }.
function forecastFrom(monthly, firstMonth) {
  const t = today(),
    thisMonth = monthKey(t);
  const full = [];
  for (let k = 1; k <= 6; k++) {
    const m = addMonths(thisMonth, -k);
    if (firstMonth && m >= firstMonth) full.push(monthly[m] || 0);
  }
  const weights = [3, 2, 1];
  const recent = full.slice(0, 3);
  const weighted = recent.length
    ? recent.reduce((a, q, i) => a + q * weights[i], 0) /
      weights.slice(0, recent.length).reduce((a, w) => a + w, 0)
    : null;
  const daysIn = Number(t.slice(8, 10));
  const pace = daysIn >= 7 ? ((monthly[thisMonth] || 0) / daysIn) * 30 : null;
  let base =
    weighted != null && pace != null ? (weighted + pace) / 2 : weighted != null ? weighted : pace;
  if (base == null) base = ((monthly[thisMonth] || 0) / Math.max(daysIn, 1)) * 30;
  let trend = 1;
  if (full.length >= 6) {
    const last3 = full.slice(0, 3).reduce((a, x) => a + x, 0),
      prev3 = full.slice(3, 6).reduce((a, x) => a + x, 0);
    if (prev3 > 0) trend = Math.min(1.3, Math.max(0.7, last3 / prev3));
  }
  const confidence = full.length >= 3 ? "good" : full.length >= 1 ? "fair" : "low";
  return { value: Math.max(0, base * trend), confidence, months: full.length, trend };
}

/** The whole analysis for one business ("" = both) over the chosen period length. */
function insightsFor(business, days) {
  const t = today(),
    from = addDays(t, -(days - 1)),
    prevFrom = addDays(from, -days),
    prevTo = addDays(from, -1);
  const lines = soldLines(business);
  const bills = [...appData.sales, ...appData.opd].filter(
    (b) => (!business || b.business === business) && b.date <= t,
  );
  const firstSale = bills.reduce((a, l) => (!a || l.date < a ? l.date : a), null);
  const firstMonth = firstSale ? monthKey(firstSale) : null;

  // Per product: this period, the period before, per month, last sale.
  const per = new Map();
  const get = (id) => {
    if (!per.has(id))
      per.set(id, {
        qty: 0,
        amount: 0,
        cost: 0,
        prevQty: 0,
        prevAmount: 0,
        months: {},
        last: null,
      });
    return per.get(id);
  };
  const revenueByMonth = {};
  for (const l of lines) {
    if (l.date > t) continue;
    const r = get(l.productId);
    if (l.sold && (!r.first || l.date < r.first)) r.first = l.date;
    if (l.date >= from && l.date <= t) {
      r.qty += l.qty;
      r.amount += l.amount;
      r.cost += l.cost;
    } else if (l.date >= prevFrom && l.date <= prevTo) {
      r.prevQty += l.qty;
      r.prevAmount += l.amount;
    }
    const m = monthKey(l.date);
    r.months[m] = (r.months[m] || 0) + l.qty;
    if (l.sold && (!r.last || l.date > r.last)) r.last = l.date;
  }
  for (const bill of bills) {
    const key = monthKey(bill.date);
    revenueByMonth[key] = (revenueByMonth[key] || 0) + bill.total;
  }
  const billsIn = (f, to) =>
    bills.filter((x) => x.date >= f && x.date <= to).reduce((a, x) => a + x.total, 0);
  const salesNow = billsIn(from, t),
    salesBefore = billsIn(prevFrom, prevTo);
  const salesForecast = forecastFrom(revenueByMonth, firstMonth);

  const products = appData.products.filter(
    (p) => (!business || p.business === business) && p.active && !p.isService,
  );
  const rows = products.map((p) => {
    const r = per.get(p.id) || {
      qty: 0,
      amount: 0,
      cost: 0,
      prevQty: 0,
      prevAmount: 0,
      months: {},
      last: null,
    };
    const f = forecastFrom(r.months, r.first ? monthKey(r.first) : null);
    const stock = Math.max(0, p.qty);
    const cover = f.value > 0 ? stock / f.value : null; // months the stock will last
    return { p, ...r, forecast: f.value, confidence: f.confidence, stock, cover };
  });

  const highRunners = rows
    .filter((r) => r.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 10);
  const orderSoon = rows
    .filter(
      (r) =>
        r.forecast > 0 &&
        r.stock < r.forecast &&
        !(r.stock > 0 && r.forecast < 0.5 && (!r.last || r.last < addDays(t, -60))),
    )
    .map((r) => ({ ...r, suggest: Math.ceil(r.forecast * 1.25 - r.stock) }))
    .sort((a, b) => (a.cover ?? 0) - (b.cover ?? 0));
  const overstock = rows
    .filter(
      (r) =>
        r.forecast > 0 &&
        r.cover > 3 &&
        r.stock > Math.ceil(r.forecast * 2) &&
        !(r.forecast < 0.5 && (!r.last || r.last < addDays(t, -60))),
    )
    .map((r) => {
      const keep = Math.ceil(r.forecast * 2);
      const extra = r.stock - keep;
      return { ...r, extra, extraValue: extra * (r.p.avgCost || 0) };
    })
    .sort((a, b) => b.extraValue - a.extraValue);
  const notSelling = rows
    .filter((r) => r.stock > 0 && r.forecast < 0.5 && (!r.last || r.last < addDays(t, -60)))
    .map((r) => ({ ...r, value: r.stock * (r.p.avgCost || 0) }))
    .sort((a, b) => b.value - a.value);
  const falling = rows
    .filter((r) => r.prevQty >= 3 && r.qty <= r.prevQty * 0.6)
    .sort((a, b) => b.prevQty - b.qty - (a.prevQty - a.qty));
  const rising = rows
    .filter((r) => r.qty >= 3 && r.qty > Math.max(r.prevQty, 1) * 1.5)
    .sort((a, b) => b.qty - b.prevQty - (a.qty - a.prevQty));

  return {
    from,
    to: t,
    prevFrom,
    prevTo,
    days,
    firstSale,
    salesNow,
    salesBefore,
    salesForecast,
    highRunners,
    orderSoon,
    overstock,
    notSelling,
    falling,
    rising,
    profitNow:
      salesNow - lines.filter((l) => l.date >= from && l.date <= t).reduce((a, l) => a + l.cost, 0),
  };
}

// The few sentences an owner wants first.
function insightHeadlines(I, label = "period") {
  const out = [];
  const ch = pctChange(I.salesNow, I.salesBefore);
  out.push(
    `Sales ${stMoney(I.salesNow)} in the last ${I.days} days` +
      (ch == null
        ? "."
        : `, <b class="${ch >= 0 ? "pos" : "neg"}">${ch >= 0 ? "up" : "down"} ${Math.abs(ch).toFixed(0)}%</b> on the ${I.days} days before (${stMoney(I.salesBefore)}).`),
  );
  if (I.highRunners[0])
    out.push(
      `Best seller: <b>${escapeHtml(I.highRunners[0].p.name)}</b> — ${formatQty(I.highRunners[0].qty)} ${escapeHtml(I.highRunners[0].p.unit || "")} for ${stMoney(I.highRunners[0].amount)}.`,
    );
  out.push(
    `Next month: about <b>${stMoney(I.salesForecast.value)}</b> in sales (forecast confidence: ${I.salesForecast.confidence}${I.salesForecast.trend !== 1 ? `, trend ${I.salesForecast.trend > 1 ? "rising" : "falling"}` : ""}).`,
  );
  if (I.orderSoon.length)
    out.push(
      `<b class="neg">${I.orderSoon.length} item(s)</b> will run out within a month at the current rate — ${I.orderSoon
        .slice(0, 3)
        .map((r) => escapeHtml(r.p.name))
        .join(", ")}${I.orderSoon.length > 3 ? "…" : ""}.`,
    );
  const tied =
    I.notSelling.reduce((a, r) => a + r.value, 0) +
    I.overstock.reduce((a, r) => a + Math.max(0, r.extraValue), 0);
  if (tied > 0)
    out.push(
      `<b class="neg">${stMoney(tied)}</b> (at cost) is sitting in stock that is not selling or is more than 3 months' worth — reduce buying.`,
    );
  if (I.falling.length)
    out.push(
      `Selling much less than before: ${I.falling
        .slice(0, 3)
        .map((r) => `${escapeHtml(r.p.name)} (${formatQty(r.prevQty)} → ${formatQty(r.qty)})`)
        .join(", ")}.`,
    );
  if (I.rising.length)
    out.push(
      `Picking up: ${I.rising
        .slice(0, 3)
        .map((r) => `${escapeHtml(r.p.name)} (${formatQty(r.prevQty)} → ${formatQty(r.qty)})`)
        .join(", ")} — keep enough on the shelf.`,
    );
  if (!I.firstSale) return ["No sales in the books yet. Insights start once sales are entered."];
  return out;
}

// Reports → Insights & forecast.
reportPages.insights = (box) => {
  const [, label, days] = INSIGHT_PERIODS.find((x) => x[0] === insightPeriod);
  const I = insightsFor(bizF, days);
  const word = { month: "month", quarter: "quarter", year: "year" }[insightPeriod];
  const item = (p) =>
    `<button class="link" data-insight-product="${p.id}" onclick="productLedgerModal(${p.id},'${I.from}','${I.to}')">${escapeHtml(p.name)}</button>`;
  const metric = (label, value, accounts, from = I.from, to = I.to) =>
    `<div class="kpi"><div class="l">${label}</div><div class="v s">${
      accounts
        ? explainLink(
            {
              kind: "trace",
              title: label,
              financial: true,
              spec: { business: bizF, source: xpSelf(), accounts, sign: "cr", from, to },
            },
            stMoney(value),
          )
        : stMoney(value)
    }</div></div>`;
  const salesAccounts = ["revenue:retail", "revenue:opd", "revenue:opd_products"];
  const pctCell = (now, before) => {
    const c = pctChange(now, before);
    return c == null
      ? '<span class="muted">new</span>'
      : `<span class="${c >= 0 ? "pos" : "neg"}">${c >= 0 ? "+" : ""}${c.toFixed(0)}%</span>`;
  };
  const table = (head, rows, empty) =>
    rows.length
      ? `<div class="tablewrap" style="max-height:46vh">
          <table>
            <thead><tr>${head.map((h) => `<th${TEXT_COLUMNS.includes(h) ? "" : ' class="n"'}>${h}</th>`).join("")}</tr></thead>
            <tbody>${rows.join("")}</tbody>
          </table>
        </div>`
      : `<div class="empty">${empty}</div>`;
  const unit = (p) => `<span class="muted">${escapeHtml(p.unit || "")}</span>`;

  box.innerHTML = `
    <div class="card">
      <div class="sb">
        <div class="seg" id="insPeriods">${INSIGHT_PERIODS.map(([k, l, d]) => `<button class="${k === insightPeriod ? "on" : ""}" onclick="insightPeriod='${k}';reportPages.insights(document.getElementById('rb'))">${l} <small>(${d} days)</small></button>`).join("")}</div>
        <span class="muted u-fs12">${formatDate(I.from)} – ${formatDate(I.to)} compared with ${formatDate(I.prevFrom)} – ${formatDate(I.prevTo)} · ${escapeHtml(bizName(bizF))}</span>
      </div>
      <div class="kpi-row u-mt8" id="insMetrics">
        ${metric("Net sales incl. services", I.salesNow, salesAccounts)}
        ${metric("Previous period", I.salesBefore, salesAccounts, I.prevFrom, I.prevTo)}
        ${metric("Sales less cost of goods", I.profitNow, [...salesAccounts, "cogs"])}
        ${metric("Next month forecast", I.salesForecast.value)}
      </div>
      <ul class="headlines">${insightHeadlines(I, word)
        .map((h) => `<li>${h}</li>`)
        .join("")}</ul>
    </div>

    <div class="card">
      <h3>${icon("trophy")} High runners — best sellers this ${word}</h3>
      ${table(
        ["#", "Product", "Qty", "Sales Rs", "Margin", "Change", "Forecast next month"],
        I.highRunners.map(
          (r, i) =>
            `<tr><td class="n">${i + 1}</td><td><b>${item(r.p)}</b></td><td class="n">${formatQty(r.qty)} ${unit(r.p)}</td><td class="n">${stNumber(r.amount)}</td><td class="n">${r.amount > 0 ? (((r.amount - r.cost) / r.amount) * 100).toFixed(0) + "%" : ""}</td><td class="n">${pctCell(r.amount, r.prevAmount)}</td><td class="n">${stNumber(r.forecast)} ${unit(r.p)}</td></tr>`,
        ),
        "No product sales in this period.",
      )}
    </div>

    <div class="grid2">
      <div class="card">
        <h3>${icon("cart-plus")} Order soon <span class="chip ${I.orderSoon.length ? "danger" : "ok"}">${I.orderSoon.length}</span></h3>
        <p class="muted u-fs12 u-m-0-0-6 help">Stock is less than one month of expected sales. Suggested order covers about five weeks.</p>
        ${table(
          ["Product", "Stock", "Forecast / month", "Suggest"],
          I.orderSoon.map(
            (r) =>
              `<tr><td>${item(r.p)}</td><td class="n">${formatQty(r.stock)}</td><td class="n">${stNumber(r.forecast)}</td><td class="n b">${formatQty(r.suggest)} ${unit(r.p)}</td></tr>`,
          ),
          "Nothing is about to run out.",
        )}
      </div>
      <div class="card">
        <h3>${icon("arrow-down-circle")} Reduce stock <span class="chip ${I.overstock.length ? "warn" : "ok"}">${I.overstock.length}</span></h3>
        <p class="muted u-fs12 u-m-0-0-6 help">More than 3 months of stock. Don't reorder; keep about 2 months and sell the rest down.</p>
        ${table(
          ["Product", "Stock", "Months", "Extra", "Value Rs"],
          I.overstock.map(
            (r) =>
              `<tr><td>${item(r.p)}</td><td class="n">${formatQty(r.stock)}</td><td class="n">${r.cover > 24 ? "over 24" : r.cover.toFixed(1)}</td><td class="n">${formatQty(r.extra)}</td><td class="n">${stNumber(r.extraValue)}</td></tr>`,
          ),
          "No item has too much stock.",
        )}
      </div>
    </div>

    <div class="grid2">
      <div class="card">
        <h3>${icon("exclamation-triangle")} Not selling <span class="chip ${I.notSelling.length ? "danger" : "ok"}">${I.notSelling.length}</span></h3>
        <p class="muted u-fs12 u-m-0-0-6 help">In stock but no sale for 60 days. Stop buying; try a discount, a return to the supplier or a transfer to another branch.</p>
        ${table(
          ["Product", "Stock", "Last sold", "Value Rs"],
          I.notSelling.map(
            (r) =>
              `<tr><td>${item(r.p)}</td><td class="n">${formatQty(r.stock)} ${unit(r.p)}</td><td>${r.last ? formatDate(r.last) : '<span class="muted">never</span>'}</td><td class="n">${stNumber(r.value)}</td></tr>`,
          ),
          "Every item in stock has sold recently.",
        )}
      </div>
      <div class="card">
        <h3>${icon("graph-down-arrow")} Selling less than before <span class="chip ${I.falling.length ? "warn" : "ok"}">${I.falling.length}</span></h3>
        <p class="muted u-fs12 u-m-0-0-6 help">Down by 40% or more compared with the ${word} before. Check price, quality or a competitor.</p>
        ${table(
          ["Product", "Before", "Now", "Change"],
          I.falling.map(
            (r) =>
              `<tr><td>${item(r.p)}</td><td class="n">${formatQty(r.prevQty)}</td><td class="n">${formatQty(r.qty)}</td><td class="n">${pctCell(r.qty, r.prevQty)}</td></tr>`,
          ),
          "No item has dropped sharply.",
        )}
      </div>
    </div>
    <p class="muted u-fs11 help">How the forecast works: the last three full months (the latest counts most), blended with this month's pace once a week has passed, and nudged by the six-month trend. With less history the forecast is rougher.</p>`;
  const reportRows = [
    ["Summary", "Net sales", "", "", I.salesNow],
    ["Summary", "Previous sales", "", "", I.salesBefore],
    ["Summary", "Sales less cost of goods", "", "", I.profitNow],
    ["Summary", "Next month forecast", "", "", I.salesForecast.value],
  ];
  for (const [section, list] of [
    ["High runner", I.highRunners],
    ["Order soon", I.orderSoon],
    ["Reduce stock", I.overstock],
    ["Not selling", I.notSelling],
    ["Selling less", I.falling],
    ["Picking up", I.rising],
  ])
    for (const r of list)
      reportRows.push([
        section,
        r.p.name,
        r.p.code,
        r.p.unit,
        r.amount,
        r.qty,
        r.prevQty,
        r.stock,
        r.forecast,
        r.suggest ?? "",
        r.extra ?? "",
        r.value ?? r.extraValue ?? "",
        r.last || "",
      ]);
  const head = [
    "Section",
    "Product / metric",
    "Code",
    "Unit",
    "Sales / Rs",
    "Qty",
    "Previous qty",
    "Stock",
    "Forecast qty",
    "Order",
    "Extra",
    "Stock value Rs",
    "Last sold",
  ];
  _reportData["Insights " + label] = {
    head,
    rows: reportRows.map((row) => head.map((_, i) => row[i] ?? "")),
    financial: true,
    extra: `${bizName(bizF)} · ${formatDate(I.from)} to ${formatDate(I.to)} · previous ${formatDate(I.prevFrom)} to ${formatDate(I.prevTo)}`,
  };
  document.getElementById("rx").innerHTML = expBar("Insights " + label);
  // Month by month (was the Monthly trend report)
  box.insertAdjacentHTML("beforeend", '<div id="trendbox"></div>');
  trendCard(document.getElementById("trendbox"));
  // Month summary of every product (all branches for The Pets Medic)
  box.insertAdjacentHTML("beforeend", '<div id="gpbox"></div>');
  gpInsightsCard();
};

// Small block for other screens (Home, Sales report, monthly report): headlines + a link.
function insightStrip(days = 30, word = "month", max = 4) {
  const I = insightsFor(bizF, days);
  return `<div class="card insightstrip">
      <div class="sb">
        <h3 class="u-m0">${icon("lightbulb")} Insights</h3>
        <button class="btn sm sec" onclick="openOwnerPage('Reports','sales')">Insights &amp; forecast ${icon("arrow-right")}</button>
      </div>
      <ul class="headlines">${insightHeadlines(I, word)
        .slice(0, max)
        .map((h) => `<li>${h}</li>`)
        .join("")}</ul>
    </div>`;
}
