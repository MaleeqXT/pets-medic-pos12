// The owner's monthly report: what the October–November auditor's dashboard showed, built from
// the books themselves, for one month against the month before.
//
// It reads this PC's books and the newest file of every other branch (see branches.js), so the
// clinics are compared branch by branch and Khosa Traders is complete wherever it was entered.
// Nothing here writes anything. "Red flags" are questions for the staff, not proof.

const branches = require('./branches');
const reports = require('./reports');
const shower = require('./shower');
const { factsOf, ownerChecks } = require('./ownerchecks');

const PM = 'pets_medic';
const KT = 'khosa_traders';
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const sum = (a, f = (x) => x) => r2(a.reduce((t, x) => t + (Number(f(x)) || 0), 0));

function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { month: ym, from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}`, days: last };
}
function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
// A period still running counts only the days so far, so "days of sales owed" stays fair.
const dayN = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;
function daysSoFar(range, today) {
  if (today < range.from) return 0;
  return dayN(today > range.to ? range.to : today) - dayN(range.from) + 1;
}
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
// Any period, named the way an owner would say it.
function rangeOf(from, to) {
  const days = dayN(to) - dayN(from) + 1;
  const m1 = monthRange(from.slice(0, 7)),
    m2 = monthRange(to.slice(0, 7));
  const wholeMonths = from === m1.from && to === m2.to;
  const y1 = from.slice(0, 4),
    y2 = to.slice(0, 4);
  const mo = (d) => +d.slice(5, 7) - 1;
  const dm = (d, withYear) =>
    `${Number(d.slice(8, 10))} ${SHORT[mo(d)]}${withYear ? ' ' + d.slice(0, 4) : ''}`;
  let label, short;
  if (wholeMonths && from.slice(0, 7) === to.slice(0, 7)) {
    label = `${MONTHS[mo(from)]} ${y1}`;
    short = MONTHS[mo(from)];
  } else if (wholeMonths && from.endsWith('-01-01') && to.endsWith('-12-31') && y1 === y2) {
    label = short = y1;
  } else if (wholeMonths) {
    label = `${SHORT[mo(from)]}${y1 !== y2 ? ' ' + y1 : ''} – ${SHORT[mo(to)]} ${y2}`;
    short = `${SHORT[mo(from)]}–${SHORT[mo(to)]}`;
  } else if (from === to) {
    label = dm(from, true);
    short = dm(from, false);
  } else {
    label = `${dm(from, y1 !== y2)} – ${dm(to, true)}`;
    short = `${dm(from, false)}–${dm(to, false)}`;
  }
  return { from, to, days, month: from.slice(0, 7), label, short, wholeMonths };
}
const iso = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
// The period of the same length just before (whole months stay whole months).
function periodBefore(r) {
  const s = branches.previousPeriod(r.from, r.to);
  if (!r.wholeMonths) return rangeOf(s.from, s.to);
  if (r.wholeMonths) {
    const n =
      (+r.to.slice(0, 4) - +r.from.slice(0, 4)) * 12 +
      (+r.to.slice(5, 7) - +r.from.slice(5, 7)) +
      1;
    return rangeOf(
      monthRange(shiftMonth(r.month, -n)).from,
      monthRange(shiftMonth(r.to.slice(0, 7), -n)).to,
    );
  }
  return rangeOf(iso(dayN(r.from) - r.days), iso(dayN(r.from) - 1));
}
// The same dates a year earlier.
function sameDaysSoFar(prev, n) {
  if (!n || n >= prev.days) return prev;
  return rangeOf(prev.from, iso(dayN(prev.from) + n - 1));
}
function yearBefore(r) {
  const y = (d) => `${+d.slice(0, 4) - 1}${d.slice(4)}`;
  const fix = (d) => (d.endsWith('-02-29') ? d.slice(0, 8) + '28' : d);
  return rangeOf(fix(y(r.from)), fix(y(r.to)));
}

// The same method of several branches, added up.
function onlineOf(parts) {
  const all = new Map();
  for (const o of parts.flatMap((p) => p.online)) {
    const key = o.method + o.recovery;
    const x = all.get(key) || { ...o, v: 0 };
    x.v = r2(x.v + o.v);
    all.set(key, x);
  }
  return [...all.values()].sort((a, b) => b.v - a.v);
}

// ---------- one branch's books, one business, one month ----------
function partOf(src, business, r) {
  const P = { from: r.from, to: `${r.to} 23:59:59.999`, business };
  const all = (sql) => src.prepare(sql).all(P);
  const one = (sql) => src.prepare(sql).get(P) || {};
  const when = (t = 'x') => `${t}.datetime BETWEEN @from AND @to AND ${t}.business = @business`;

  const summary = reports.periodSummary(src, { from: r.from, to: r.to, business });
  const bs = reports.balanceSheet(src, { business, to: r.to });
  // Money that really went out: a discount given or an advance cut from a salary is an expense
  // but no money leaves for it.
  const moneyOut = (tables) =>
    one(`SELECT round(coalesce(sum(x.credit - x.debit), 0), 2) AS v FROM ledger x
      WHERE x.account >= 'money:' AND x.account < 'money;' AND x.ref_table IN (${tables}) AND ${when()}`)
      .v;
  const cashBought = moneyOut("'purchases', 'purchase_returns'");
  // The cash drawer over the period. What was in it when the books began counts as the start.
  const cash = (cond) =>
    one(`SELECT round(coalesce(sum(x.debit - x.credit), 0), 2) AS v FROM ledger x
      WHERE x.account = 'money:Cash' AND x.business = @business AND x.datetime <= @to AND ${cond}`)
      .v;
  const inPeriod = 'x.datetime >= @from';
  const drawer = {
    start: cash("(x.datetime < @from OR x.ref_table = 'opening_entries')"),
    sales: cash(`${inPeriod} AND x.ref_table IN ('sales', 'opd')`),
    recovered: cash(`${inPeriod} AND x.ref_table = 'payments'
      AND EXISTS (SELECT 1 FROM payments y WHERE y.id = x.ref_id AND y.direction = 'in')`),
    returns: r2(-cash(`${inPeriod} AND x.ref_table = 'sale_returns'`)),
    end: cash('1 = 1'),
  };
  drawer.out = r2(drawer.start + drawer.sales + drawer.recovered - drawer.returns - drawer.end);
  // Goods brought back, as they were taken off the sales.
  const returned = one(`SELECT round(coalesce(sum(x.debit - x.credit), 0), 2) AS v FROM ledger x
    WHERE x.account >= 'revenue:' AND x.account < 'revenue;' AND x.ref_table = 'sale_returns' AND ${when()}`).v;
  // Taken from customers by bank or wallet: on bills and visits, and old credit paid back.
  const online = all(`SELECT substr(x.account, 7) AS method, x.ref_table = 'payments' AS recovery,
      round(sum(x.debit - x.credit), 2) AS v
    FROM ledger x WHERE x.account >= 'money:' AND x.account < 'money;' AND x.account <> 'money:Cash' AND ${when()}
      AND (x.ref_table IN ('sales', 'opd') OR (x.ref_table = 'payments'
        AND EXISTS (SELECT 1 FROM payments y WHERE y.id = x.ref_id AND y.direction = 'in')))
    GROUP BY 1, 2`).filter((o) => o.v);
  const staffPaid = moneyOut("'salary_payments', 'staff_advances'");
  const expensePaid = r2(moneyOut("'expenses'") + staffPaid);

  // What sold: product, its company (the supplier range at Khosa Traders), quantity, value, cost.
  const products = all(`SELECT p.name, coalesce(nullif(trim(p.company), ''), 'Other') AS company,
      p.unit, round(sum(t.qty), 3) AS qty, round(sum(t.amount), 2) AS value,
      round(sum(t.qty * t.cost), 2) AS cost
    FROM (
      SELECT l.product_id, l.qty, l.line_total AS amount, l.cost_at_sale AS cost
        FROM sale_lines l JOIN sales x ON x.id = l.sale_id WHERE ${when()}
      UNION ALL
      SELECT l.product_id, l.qty, l.line_total, l.cost_at_sale
        FROM opd_lines l JOIN opd x ON x.id = l.opd_id WHERE ${when()}
      UNION ALL
      SELECT l.product_id, -l.qty, -l.line_total, l.cost_at_sale
        FROM sale_return_lines l JOIN sale_returns x ON x.id = l.return_id WHERE ${when()}
    ) t JOIN products p ON p.id = t.product_id
    GROUP BY p.id HAVING abs(sum(t.amount)) >= 0.5 ORDER BY value DESC`);

  const daily = {};
  for (const d of all(`SELECT substr(x.datetime, 1, 10) AS d, round(sum(x.v), 2) AS v
      FROM (SELECT datetime, business, total AS v FROM sales
        UNION ALL SELECT datetime, business, -total FROM sale_returns) x WHERE ${when()} GROUP BY d`))
    (daily[d.d] = daily[d.d] || { shop: 0, opd: 0 }).shop = d.v;
  for (const d of all(`SELECT substr(x.datetime, 1, 10) AS d, round(sum(x.amount), 2) AS v
      FROM opd x WHERE ${when()} GROUP BY d`))
    (daily[d.d] = daily[d.d] || { shop: 0, opd: 0 }).opd = d.v;

  // Money paid out: to suppliers (and anyone paid like one), and expenses by head.
  const payees = all(`SELECT c.name, round(sum(x.amount), 2) AS amount,
      EXISTS (SELECT 1 FROM purchases b WHERE b.supplier_id = c.id) AS hasPurchases
    FROM payments x JOIN parties c ON c.id = x.party_id
    WHERE x.direction = 'out' AND ${when()} GROUP BY c.id HAVING abs(sum(x.amount)) >= 0.5`).map(
    (p) => ({ ...p, kind: 'supplier', hasPurchases: !!p.hasPurchases }),
  );
  const expenses = all(`SELECT x.category AS name, round(sum(x.amount), 2) AS amount
    FROM expenses x WHERE ${when()} GROUP BY x.category HAVING abs(sum(x.amount)) >= 0.5`);

  const suppliers = all(`SELECT c.name,
      (SELECT round(coalesce(sum(total), 0), 2) FROM purchases x WHERE x.supplier_id = c.id AND ${when()}) AS bought,
      (SELECT round(coalesce(sum(amount), 0), 2) FROM payments x WHERE x.party_id = c.id AND x.direction = 'out' AND ${when()}) AS paid,
      (SELECT round(coalesce(sum(credit - debit), 0), 2) FROM ledger WHERE account = 'ap' AND party_id = c.id AND datetime <= @to) AS owed
    FROM parties c WHERE c.business = @business AND c.type IN ('supplier', 'both')`).filter(
    (s) => s.bought || s.paid || Math.abs(s.owed) >= 1,
  );

  // Customers: balance at the start and end, what they bought on credit, paid, and what was
  // taken off their balance without money (discounts and journal vouchers) or by returns.
  const customers = all(`SELECT c.id, c.name, c.phone,
      (SELECT round(coalesce(sum(debit - credit), 0), 2) FROM ledger WHERE account = 'ar' AND party_id = c.id AND datetime < @from) AS start,
      (SELECT round(coalesce(sum(debit - credit), 0), 2) FROM ledger WHERE account = 'ar' AND party_id = c.id AND datetime <= @to) AS end,
      (SELECT round(coalesce(sum(debit - credit), 0), 2) FROM ledger WHERE account = 'ar' AND party_id = c.id AND ref_table IN ('sales', 'opd') AND datetime BETWEEN @from AND @to) AS bought,
      (SELECT round(coalesce(sum(amount), 0), 2) FROM payments x WHERE x.party_id = c.id AND x.direction = 'in' AND x.datetime BETWEEN @from AND @to) AS paid,
      (SELECT round(coalesce(sum(discount), 0), 2) FROM payments x WHERE x.party_id = c.id AND x.direction = 'in' AND x.datetime BETWEEN @from AND @to) AS discount,
      (SELECT round(coalesce(sum(credit - debit), 0), 2) FROM ledger WHERE account = 'ar' AND party_id = c.id AND ref_table = 'vouchers' AND datetime BETWEEN @from AND @to) AS journal,
      (SELECT round(coalesce(sum(credit - debit), 0), 2) FROM ledger WHERE account = 'ar' AND party_id = c.id AND ref_table = 'sale_returns' AND datetime BETWEEN @from AND @to) AS returned,
      (SELECT max(substr(datetime, 1, 10)) FROM payments x WHERE x.party_id = c.id AND x.direction = 'in' AND x.datetime <= @to) AS lastPaid
    FROM parties c WHERE c.business = @business AND c.type IN ('customer', 'both')`).filter(
    (c) => Math.abs(c.start) >= 1 || Math.abs(c.end) >= 1 || c.bought || c.paid,
  );

  // Every line's net price, to find prices given well below the usual one.
  const lines = all(`SELECT p.name AS product, coalesce(c.name, 'Walk-in') AS customer,
      l.qty, l.line_total / l.qty AS price, l.cost_at_sale AS cost, p.sale_price AS list
    FROM sale_lines l JOIN sales x ON x.id = l.sale_id JOIN products p ON p.id = l.product_id
    LEFT JOIN parties c ON c.id = x.customer_id
    WHERE ${when()} AND x.reversed_of IS NULL AND l.qty > 0 AND p.is_service = 0
      AND NOT EXISTS (SELECT 1 FROM sales v WHERE v.reversed_of = x.id)`);

  return {
    summary,
    bs: {
      cash: bs.cash,
      inventory: bs.inventory,
      receivables: bs.receivables,
      payables: bs.payables,
      customerAdvances: bs.customerAdvances,
      dueFromOtherBusiness: bs.dueFromOtherBusiness,
      dueToOtherBusiness: bs.dueToOtherBusiness,
      difference: bs.difference,
    },
    collected: r2(summary.revenue - summary.creditGiven + summary.recovered),
    paidOut: r2(summary.supplierPaid + expensePaid + cashBought),
    expensePaid,
    staffPaid,
    drawer,
    returned,
    online,
    products,
    daily,
    payees,
    expenses,
    suppliers,
    customers,
    lines,
  };
}

// ---------- adding branches together ----------
function mergeBy(list, key, fields) {
  const m = new Map();
  for (const x of list) {
    const k = key(x);
    const t = m.get(k) || { ...x, ...Object.fromEntries(fields.map((f) => [f, 0])) };
    for (const f of fields) t[f] = r2(t[f] + (Number(x[f]) || 0));
    m.set(k, t);
  }
  return [...m.values()];
}
function businessTotal(parts) {
  const s = (f) => sum(parts, (p) => p.summary[f]);
  const b = (f) => sum(parts, (p) => p.bs[f]);
  const summary = {};
  for (const k of [
    'sales',
    'opd',
    'otherIncome',
    'revenue',
    'cogs',
    'stockAdjust',
    'grossProfit',
    'expenses',
    'netProfit',
    'creditGiven',
    'recovered',
    'purchases',
    'supplierPaid',
    'drawings',
    'salesBills',
    'opdVisits',
  ])
    summary[k] = s(k);
  summary.marginPct = summary.revenue ? r2((summary.grossProfit / summary.revenue) * 100) : 0;
  const expenseByCat = {};
  for (const p of parts)
    for (const [k, v] of Object.entries(p.summary.expenseByCat || {}))
      expenseByCat[k] = r2((expenseByCat[k] || 0) + v);
  summary.expenseByCat = expenseByCat;
  const products = mergeBy(
    parts.flatMap((p) => p.products),
    (x) => x.name.toUpperCase(),
    ['qty', 'value', 'cost'],
  ).sort((a, b) => b.value - a.value);
  const byCompany = mergeBy(products, (x) => x.company, ['qty', 'value', 'cost'])
    .map((c) => ({ company: c.company, qty: c.qty, value: c.value, cost: c.cost }))
    .sort((a, b) => b.value - a.value);
  return {
    summary,
    bs: Object.fromEntries(
      [
        'cash',
        'inventory',
        'receivables',
        'payables',
        'customerAdvances',
        'dueFromOtherBusiness',
        'dueToOtherBusiness',
        'difference',
      ].map((k) => [k, b(k)]),
    ),
    collected: sum(parts, (p) => p.collected),
    paidOut: sum(parts, (p) => p.paidOut),
    expensePaid: sum(parts, (p) => p.expensePaid),
    returned: sum(parts, (p) => p.returned),
    online: onlineOf(parts),
    drawer: Object.fromEntries(
      ['start', 'sales', 'recovered', 'returns', 'out', 'end'].map((k) => [
        k,
        sum(parts, (p) => p.drawer[k]),
      ]),
    ),
    products,
    byCompany,
    payees: [
      ...mergeBy(
        parts.flatMap((p) => p.payees),
        (x) => x.name.toUpperCase(),
        ['amount'],
      ),
      ...mergeBy(
        parts.flatMap((p) => p.expenses),
        (x) => x.name,
        ['amount'],
      ).map((e) => ({
        name: `Expense: ${e.name}`,
        amount: e.amount,
        kind: 'expense',
        hasPurchases: true,
      })),
      ...[sum(parts, (p) => p.staffPaid)]
        .filter((v) => Math.abs(v) >= 0.5)
        .map((amount) => ({
          name: 'Salaries and staff advances',
          amount,
          kind: 'staff',
          hasPurchases: true,
        })),
    ].sort((a, b) => b.amount - a.amount),
    suppliers: mergeBy(
      parts.flatMap((p) => p.suppliers),
      (x) => x.name.toUpperCase(),
      ['bought', 'paid', 'owed'],
    ),
  };
}

// Each customer's month in one word, as the auditor sorted them.
function segment(c) {
  if (c.end < -0.5) return 'Paid in advance';
  if (c.start > 0.5 && c.end <= 0.5) return 'Settled';
  if (c.paid > 0) return 'Paid in period';
  if (c.reducedNoReceipt > 0) return 'Reduced, no receipt';
  if (c.bought > 0) return 'Bought, unpaid';
  if (c.end > 0.5) return 'No activity';
  return 'Settled';
}
function customersOf(curParts, prevParts, multi) {
  const tag = (p, c) => (multi ? `${c.name} (${p.branch})` : c.name);
  const prevPaid = new Map();
  for (const p of prevParts) for (const c of p.part.customers) prevPaid.set(tag(p, c), c.paid);
  return curParts
    .flatMap((p) =>
      p.part.customers.map((c) => {
        const reducedNoReceipt = r2(c.discount + Math.max(0, c.journal));
        const row = {
          name: tag(p, c),
          party: c.name,
          id: c.id,
          src: p.code,
          branch: p.branch,
          phone: c.phone || '',
          start: c.start,
          end: c.end,
          bought: c.bought,
          paid: c.paid,
          paidBefore: prevPaid.get(tag(p, c)) || 0,
          discount: c.discount,
          journal: c.journal,
          returned: c.returned,
          reducedNoReceipt,
          lastPaid: c.lastPaid,
        };
        row.seg = segment(row);
        return row;
      }),
    )
    .sort((a, b) => b.end - a.end);
}

// Sales well below the product's usual (middle) price this month, by customer and product.
function lowPrices(lines) {
  const byProduct = new Map();
  for (const l of lines)
    (byProduct.get(l.product) || byProduct.set(l.product, []).get(l.product)).push(l);
  const out = [],
    spread = [];
  for (const [product, ls] of byProduct) {
    const prices = ls.map((l) => l.price).sort((a, b) => a - b);
    const usual = prices[Math.floor(prices.length / 2)];
    const lo = prices[0],
      hi = prices[prices.length - 1];
    if (ls.length >= 3 && lo > 0 && hi / lo >= 1.3)
      spread.push({ product, lo: r2(lo), hi: r2(hi), bills: ls.length });
    const cheap = new Map();
    for (const l of ls)
      if (usual > 0 && l.price <= usual * 0.9) {
        const t = cheap.get(l.customer) || {
          customer: l.customer,
          product,
          qty: 0,
          value: 0,
          cost: 0,
        };
        t.qty += l.qty;
        t.value += l.qty * l.price;
        t.cost += l.qty * l.cost;
        cheap.set(l.customer, t);
      }
    for (const t of cheap.values())
      out.push({
        customer: t.customer,
        product,
        qty: r2(t.qty),
        price: r2(t.value / t.qty),
        usual: r2(usual),
        cost: r2(t.cost / t.qty),
        given: r2((usual - t.value / t.qty) * t.qty),
      });
  }
  return {
    low: out.sort((a, b) => b.given - a.given).slice(0, 15),
    spread: spread.sort((a, b) => b.hi / b.lo - a.hi / a.lo),
  };
}

// ---------- red flags ----------
const fmt = (n) => Math.round(n).toLocaleString('en-US');
function redFlags(rep, exc) {
  const out = [];
  const add = (sev, business, t, x, ask, rs = null) => out.push({ sev, business, t, x, ask, rs });
  const names = (list, f, n = 4) =>
    list
      .slice(0, n)
      .map((c) => `${c.name} ${fmt(f(c))}`)
      .join('; ') + (list.length > n ? `; and ${list.length - n} more` : '');

  for (const biz of [KT, PM]) {
    const cur = rep[biz].cur,
      prev = rep[biz].prev;
    const custs = rep.customers[biz];
    const cut = custs
      .filter((c) => c.reducedNoReceipt >= 1)
      .sort((a, b) => b.reducedNoReceipt - a.reducedNoReceipt);
    if (cut.length)
      add(
        'High',
        biz,
        'Customer balances cut with no receipt',
        `${names(cut, (c) => c.reducedNoReceipt)} (discounts and journal vouchers in this period).`,
        'Receipts or approved credit notes',
        sum(cut, (c) => c.reducedNoReceipt),
      );
    const stalled = custs.filter((c) => c.end > 0.5 && c.bought > 0 && !c.paid && !c.paidBefore);
    if (cur.bs.receivables > prev.bs.receivables + 1 && cur.collected < prev.collected)
      add(
        'High',
        biz,
        'Customer debt rising, collections falling',
        `Customers owe ${fmt(cur.bs.receivables)} (was ${fmt(prev.bs.receivables)}); collected ${fmt(cur.collected)} (was ${fmt(prev.collected)}).${stalled.length ? ` ${stalled.length} customer(s) owing ${fmt(sum(stalled, (c) => c.end))} kept buying and paid nothing in either period.` : ''}`,
        'Credit stop and payment plans',
        r2(cur.bs.receivables - prev.bs.receivables),
      );
    else if (stalled.length)
      add(
        'Medium',
        biz,
        'Customers buying on credit and not paying',
        `${names(stalled, (c) => c.end)} bought in this period and paid nothing in it or the period before.`,
        'Credit stop and payment plans',
        sum(stalled, (c) => c.end),
      );
    const unpaid = cur.suppliers.filter(
      (s) => s.owed >= 1 && !s.paid && (s.bought || prevPaidZero(prev, s)),
    );
    for (const s of unpaid.slice(0, 3))
      add(
        'High',
        biz,
        `${s.name}: bought ${fmt(s.bought)} in this period, nothing paid`,
        `We owe ${s.name} ${fmt(s.owed)} and paid nothing in this period${prevPaidZero(prev, s) ? ' or the one before' : ''}.`,
        `${s.name} statement`,
        s.owed,
      );
    const noRecord = cur.payees.filter((p) => p.kind === 'supplier' && !p.hasPurchases);
    if (noRecord.length)
      add(
        'Medium',
        biz,
        'Payments to payees with no purchase record',
        `${names(noRecord, (p) => p.amount)}. Nothing was ever bought from them in the books.`,
        'Invoices',
        sum(noRecord, (p) => p.amount),
      );
    for (const [cat, v] of Object.entries(cur.summary.expenseByCat)) {
      const before = prev.summary.expenseByCat[cat] || 0;
      if (before > 0 && Math.abs(v - before) >= 5000 && Math.abs(v - before) / before >= 0.5)
        add(
          'Medium',
          biz,
          `${cat} swings: ${fmt(before)} → ${fmt(v)}`,
          `${cat} changed ${(((v - before) / before) * 100).toFixed(0)}% on the period before.`,
          'Original bills',
          r2(v - before),
        );
    }
    const due = r2(cur.bs.dueFromOtherBusiness - cur.bs.dueToOtherBusiness);
    if (biz === PM && Math.abs(due) >= 1)
      add(
        'Medium',
        null,
        due > 0
          ? "The clinics carry Khosa Traders' costs"
          : "Khosa Traders carries the clinics' costs",
        `Between the businesses: ${fmt(Math.abs(due))} ${due > 0 ? 'owed to The Pets Medic by Khosa Traders' : 'owed to Khosa Traders by The Pets Medic'}.`,
        'Monthly settlement between the businesses',
        Math.abs(due),
      );
    if (cur.bs.customerAdvances >= 1)
      add(
        'Medium',
        biz,
        'Customers paid more than they owed',
        `${names(
          custs.filter((c) => c.end < -0.5).sort((a, b) => a.end - b.end),
          (c) => -c.end,
        )}.`,
        'Receipt slips',
        cur.bs.customerAdvances,
      );
    const { spread } = rep.prices[biz];
    if (spread.length)
      add(
        'Low',
        biz,
        'Prices not controlled',
        spread
          .slice(0, 4)
          .map((s) => `${s.product} sold from ${fmt(s.lo)} to ${fmt(s.hi)}`)
          .join('; ') + '.',
        'Approved price list',
      );
    const personal = Object.entries(cur.summary.expenseByCat).filter(([k]) =>
      /home|ghar|personal|owner|family/i.test(k),
    );
    if (personal.length || cur.summary.drawings)
      add(
        'Medium',
        biz,
        'Home and personal costs',
        [
          cur.summary.drawings ? `Owner drawings ${fmt(cur.summary.drawings)}` : '',
          ...personal.map(([k, v]) => `"${k}" expenses ${fmt(v)}`),
        ]
          .filter(Boolean)
          .join('; ') + '.',
        'Keep them in drawings, not expenses',
        r2(cur.summary.drawings + sum(personal, (p) => p[1])),
      );
  }

  // The checks the Exceptions report makes, for every branch's books.
  for (const { branch, list } of exc) {
    const get = (k) => (list.find((x) => x.key === k) || { rows: [] }).rows;
    const late = get('backdated');
    if (late.length)
      add(
        'High',
        null,
        `${branch}: entries dated earlier than they were made`,
        `${late.length} entr${late.length === 1 ? 'y' : 'ies'}, e.g. ${late
          .slice(0, 3)
          .map((r) => `${r.entry} dated ${r.dated}, entered ${r.entered}`)
          .join('; ')}.`,
        'Why each was entered late',
      );
    const short = get('cash_variance').filter((r) => r.difference < 0);
    if (short.length)
      add(
        sum(short, (r) => -r.difference) >= 1000 ? 'High' : 'Medium',
        null,
        `${branch}: cash short at day close`,
        `${short.length} count(s) short, ${short
          .slice(0, 3)
          .map((r) => `${r.when.slice(0, 10)} ${r.method} ${fmt(r.difference)}`)
          .join('; ')}.`,
        'A written reason for each shortage',
        sum(short, (r) => -r.difference),
      );
    const corr = get('corrections').filter((r) => /reversed/.test(r.what));
    if (corr.length)
      add(
        corr.length >= 5 ? 'Medium' : 'Low',
        null,
        `${branch}: ${corr.length} entr${corr.length === 1 ? 'y' : 'ies'} reversed`,
        corr
          .slice(0, 3)
          .map(
            (r) =>
              `${r.what} (${fmt(Math.abs(r.amount))}${r.reason ? ', "' + r.reason + '"' : ''})`,
          )
          .join('; ') + '.',
        'The reason and the original bill for each',
        sum(corr, (r) => Math.abs(r.amount)),
      );
    const below = get('below_cost');
    if (below.length)
      add(
        'Medium',
        null,
        `${branch}: sold below cost`,
        `${below.length} line(s), e.g. ${below
          .slice(0, 3)
          .map((r) => `${r.product} at ${fmt(r.price)} (cost ${fmt(r.cost)})`)
          .join('; ')}.`,
        'Who approved the price',
      );
    const noCost = get('sold_no_cost');
    if (noCost.length)
      add(
        'Medium',
        null,
        `${branch}: items sold with no cost`,
        `${noCost.length} product(s) had no cost, so their whole price counts as profit: ${noCost
          .slice(0, 3)
          .map((r) => r.product)
          .join(', ')}.`,
        'Enter the stock with its purchase cost',
        sum(noCost, (r) => r.amount),
      );
    const neg = get('negative_stock');
    if (neg.length)
      add(
        'Medium',
        null,
        `${branch}: more sold than in stock`,
        `${neg.length} product(s) below zero, e.g. ${neg
          .slice(0, 3)
          .map((r) => `${r.product} ${r.qty}`)
          .join(', ')}.`,
        'Purchase invoices not entered',
      );
    const open = get('unclosed_days');
    if (open.length)
      add(
        'Low',
        null,
        `${branch}: ${open.length} day(s) never closed`,
        `Days with entries and no Close day: ${open
          .slice(0, 5)
          .map((r) => r.day)
          .join(', ')}.`,
        'Count and close every day',
      );
    const reo = get('reopened_days');
    if (reo.length)
      add(
        'Medium',
        null,
        `${branch}: closed days opened again`,
        reo
          .slice(0, 3)
          .map((r) => `${r.day}: "${r.reason}"`)
          .join('; ') + '.',
        'What was added after closing',
      );
    const dup = [...get('duplicate_parties'), ...get('duplicate_products')];
    const junk = get('junk_products');
    if (dup.length || junk.length)
      add(
        'Low',
        null,
        `${branch}: messy product and customer lists`,
        [
          dup.length ? `${dup.length} possible duplicate name(s), e.g. ${dup[0].names}` : '',
          junk.length ? `${junk.length} product(s) with a test or empty name` : '',
        ]
          .filter(Boolean)
          .join('; ') + '.',
        'Clean the lists',
      );
    const leak = get('cross_business');
    if (leak.length)
      add(
        'High',
        null,
        `${branch}: entries booked against the other business`,
        `${leak.length} row(s) where a customer, supplier or product of one business was used in the other.`,
        'Correct them',
      );
    const priced = get('price_changed');
    if (priced.length) {
      const lost = sum(priced, (r) => Math.min(0, r.difference));
      add(
        priced.length >= 10 || lost <= -5000 ? 'Medium' : 'Low',
        null,
        `${branch}: ${priced.length} price(s) changed at the counter`,
        priced
          .slice(0, 3)
          .map(
            (r) =>
              `${r.user || 'Counter'}: ${r.product} list ${fmt(r['list price'])}, given ${fmt(r['price given'])}${r.reason ? ` ("${r.reason}")` : ''}`,
          )
          .join('; ') +
          (priced.length > 3 ? `; and ${priced.length - 3} more` : '') +
          '.',
        'Who approved each price',
        lost ? -lost : null,
      );
    }
    const free = get('zero_opd_stock');
    if (free.length)
      add(
        'Medium',
        null,
        `${branch}: ${free.length} OPD visit(s) at Rs 0 that used stock`,
        free
          .slice(0, 3)
          .map(
            (r) =>
              `visit #${r.visit} ${r.when.slice(0, 10)}${r.patient ? ' ' + r.patient : ''}: ${r.medicines}`,
          )
          .join('; ') + '.',
        'Why nothing was charged',
      );
    const clock = get('clock_behind');
    if (clock.length)
      add(
        'High',
        null,
        `${branch}: PC clock went backwards`,
        `${clock.length} entr${clock.length === 1 ? 'y was' : 'ies were'} saved at a time earlier than the entry before, e.g. ${clock[0].entry} saved ${clock[0]['saved at']} after one saved ${clock[0]['an earlier entry was saved at']}.`,
        'Set the PC date and time right; ask who changed it',
      );
  }
  // A clinic whose gross margin is far from the other clinics (same products, same prices).
  for (const f of marginOutliers(rep.clinics || []))
    add(
      'Medium',
      PM,
      `${f.name}: margin ${f.margin.toFixed(1)}%, other branches ${f.lo === f.hi ? f.lo.toFixed(1) : f.lo.toFixed(1) + '–' + f.hi.toFixed(1)}%`,
      `At least ${Math.abs(f.margin - f.others).toFixed(1)} points ${f.margin < f.others ? 'below' : 'above'} every other branch, on sales of ${fmt(f.sales)}. Check prices, discounts, costs and missing stock.`,
      'Price list, stock count and purchase costs for this branch',
    );
  for (const s of rep.sources) {
    if (Math.abs(s.difference) >= 1)
      add(
        'High',
        null,
        `${s.name}: books do not balance`,
        `Off by ${fmt(s.difference)}.`,
        'Check the Exceptions report',
      );
    if (
      s.exportedAt &&
      s.lastEntry &&
      s.lastEntry.slice(0, 10) < rep.cur.to &&
      s.exportedAt.slice(0, 10) < rep.cur.to
    )
      add(
        'Low',
        null,
        `${s.name}: file only covers up to ${s.lastEntry.slice(0, 10)}`,
        `The latest branch file was made ${s.exportedAt.slice(0, 16)}; later days are missing from this report.`,
        'A new branch file',
      );
  }
  for (const f of out) f.drill = drillFor(f, rep);
  const rank = { High: 0, Medium: 1, Low: 2 };
  return out.sort((a, b) => rank[a.sev] - rank[b.sev] || (b.rs || 0) - (a.rs || 0));
}
const MARGIN_GAP = 15; // percentage points
function marginOutliers(clinics) {
  const live = clinics.filter((c) => c.cur && c.cur.sales > 0);
  if (live.length < 2) return [];
  const out = [];
  // Flagged only when it is more than MARGIN_GAP points from EVERY other branch, so one odd
  // branch does not drag the others into the list.
  for (const c of live) {
    const margin = c.cur.marginPct;
    const rest = live.filter((x) => x !== c).map((x) => x.cur.marginPct);
    if (rest.every((m) => Math.abs(margin - m) > MARGIN_GAP)) {
      const near = rest.reduce((a, m) => (Math.abs(m - margin) < Math.abs(a - margin) ? m : a));
      out.push({
        code: c.code,
        name: c.name,
        margin,
        others: near,
        lo: Math.min(...rest),
        hi: Math.max(...rest),
        sales: c.cur.sales,
      });
    }
  }
  return out;
}
// What "Show the entries" opens for a red flag (see drill.js); null when there is no list.
function drillFor(f, rep) {
  const P = { from: rep.cur.from, to: rep.cur.to };
  const biz = f.business || undefined;
  const src = rep.sources.find((s) => f.t.startsWith(s.name + ':'));
  const source = src ? src.code : undefined;
  let m;
  if (/balances cut with no receipt/.test(f.t))
    return {
      kind: 'trace',
      spec: {
        ...P,
        business: biz,
        accounts: ['expense:Discount allowed', 'ar'],
        sign: 'dr',
        refTables: ['payments', 'vouchers'],
      },
    };
  if (/debt rising|buying on credit|paid more than they owed/.test(f.t))
    return { kind: 'parties', spec: { business: biz, side: 'ar', to: P.to } };
  if ((m = f.t.match(/^(.+): bought .* nothing paid$/)))
    return {
      kind: 'trace',
      spec: { to: P.to, business: biz, accounts: ['ap'], sign: 'cr', party: m[1] },
    };
  if (/Payments to payees with no purchase record/.test(f.t))
    return {
      kind: 'trace',
      spec: { ...P, business: biz, accounts: ['money:*'], sign: 'cr', direction: 'out' },
    };
  if ((m = f.t.match(/^(.+) swings: /)))
    return {
      kind: 'trace',
      spec: { ...P, business: biz, accounts: [`expense:${m[1]}`], sign: 'dr' },
    };
  if (/the clinics carry|carries the clinics/i.test(f.t))
    return { kind: 'trace', spec: { to: P.to, accounts: ['interco'], sign: 'dr' } };
  if (/Home and personal costs/.test(f.t))
    return { kind: 'trace', spec: { ...P, business: biz, accounts: ['drawings'], sign: 'dr' } };
  if (/items sold with no cost/.test(f.t))
    return { kind: 'lines', spec: { ...P, source, noCost: true } };
  if (/sold below cost/.test(f.t)) return { kind: 'lines', spec: { ...P, source } };
  if (/entr(y|ies) reversed/.test(f.t))
    return {
      kind: 'trace',
      spec: { ...P, source, accounts: ['money:*', 'ar', 'ap'], sign: 'dr', reversals: true },
    };
  if ((m = f.x.match(/(\d{4}-\d{2}-\d{2})/)) && /never closed|opened again|cash short/.test(f.t))
    return { kind: 'day', spec: { day: m[1] } };
  return null;
}
function prevPaidZero(prev, s) {
  const p = prev.suppliers.find((x) => x.name.toUpperCase() === s.name.toUpperCase());
  return !!p && !p.paid && (p.bought > 0 || p.owed > 0);
}

// ---------- the report ----------
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
/**
 * opts: { cur: {from, to}, prev: {from, to} | 'before' | 'year', month: 'YYYY-MM', today }
 * With no period it opens on the month of the latest entry (this PC or any branch file).
 */
const hasEntries = (part, facts) =>
  !!(
    part.summary.revenue ||
    part.summary.expenses ||
    part.summary.purchases ||
    facts.stock.some((p) => p.moves) ||
    facts.owing.length ||
    facts.owed.length
  );
function ownerReport(db, dir, { month, cur: c0, prev: p0, today, branch } = {}) {
  const now = today || new Date().toISOString().slice(0, 10);
  let cur;
  if (c0 && isDay(c0.from) && isDay(c0.to) && c0.from <= c0.to) cur = rangeOf(c0.from, c0.to);
  else {
    const latest = require('./drill').latestDay(db, dir);
    const ym = /^\d{4}-\d{2}$/.test(month || '')
      ? month
      : (latest && latest <= now ? latest : now).slice(0, 7);
    const m = monthRange(ym);
    cur = rangeOf(m.from, m.to);
  }
  const ownPrev =
    p0 && typeof p0 === 'object' && isDay(p0.from) && isDay(p0.to) && p0.from <= p0.to;
  let prev = ownPrev
    ? rangeOf(p0.from, p0.to)
    : p0 === 'year'
      ? yearBefore(cur)
      : periodBefore(cur);
  // A period still running (e.g. this month on the 5th) is compared with the same number of
  // days of the period before (1st–5th of last month), not all of it (owner's list, item 48).
  const soFar = daysSoFar(cur, now);
  if (!ownPrev && soFar > 0 && soFar < cur.days) prev = sameDaysSoFar(prev, soFar);
  return branches.withSources(db, dir, (allSources) => {
    // Every branch the owner can pick: the books on hand (this PC + the newest file or live copy
    // of each other branch), then the branches that have sent nothing yet.
    const have = allSources.map((s) => ({
      code: s.info.code,
      name: s.info.name,
      self: !!s.self,
      exportedAt: s.info.exported_at || null,
      ready: true,
    }));
    const missing = db
      .prepare('SELECT code, name, business FROM branches ORDER BY id')
      .all()
      .filter((b) => !dir?.view || b.business === dir.view)
      .filter((b) => !have.some((h) => h.code === b.code) && branches.maySee(dir, db, b.code))
      .map((b) => ({ code: b.code, name: b.name, self: false, exportedAt: null, ready: false }));
    // One branch picked: the whole report is that branch's books only. A branch with no books
    // on this PC yet still opens (empty, with `noBooks`); a code that is no branch at all = all.
    const known = [...have, ...missing].some((b) => b.code === branch);
    const pick = branch && known ? branch : null;
    const sources = pick ? allSources.filter((s) => branches.isBranch(db, s, pick)) : allSources;
    const rep = {
      cur: { ...cur, daysSoFar: daysSoFar(cur, now) },
      prev: { ...prev, daysSoFar: daysSoFar(prev, now) },
      branch: pick,
      noBooks: !!pick && !sources.length,
      branches: [...have, ...missing],
      sources: [],
      customers: {},
      prices: {},
      sold: { [PM]: [], [KT]: [] }, // each product: how much of it was sold in the period
      checks: {}, // the owner's questions, answered per business (ownerchecks.js)
    };
    const parts = { [PM]: { cur: [], prev: [] }, [KT]: { cur: [], prev: [] } };
    const facts = { [PM]: [], [KT]: [] };
    const exc = [];
    const branchRows = [];
    // showers, branch by branch; what is ticked on this PC counts for every branch
    const showers = { pct: shower.showerMarkup(db), branches: [] };
    const ownShowers = shower.showerNames(db);
    for (const s of sources) {
      const info = s.info;
      const one = { cur: {}, prev: {} };
      for (const biz of [PM, KT]) {
        const part = (r) =>
          branches.remember(s, `part|${biz}|${r.from}|${r.to}`, () => partOf(s.db, biz, r));
        one.cur[biz] = part(cur);
        one.prev[biz] = part(prev);
        const soldIn = (r) =>
          branches.remember(s, `sold|${biz}|${r.from}|${r.to}`, () =>
            require('./drill').soldProducts(s.db, {
              from: r.from,
              to: `${r.to} 23:59:59.999`,
              business: biz,
            }),
          );
        const sold = soldIn(cur);
        const names = biz === PM && new Set([...ownShowers, ...shower.showerNames(s.db)]);
        if (names.size) {
          const inCur = shower.showersIn(sold, names);
          const inPrev = shower.showersIn(soldIn(prev), names);
          if (inCur.qty || inCur.amount || inPrev.qty || inPrev.amount)
            showers.branches.push({ name: info.name, cur: inCur, prev: inPrev });
        }
        rep.sold[biz].push(...sold.map((x) => ({ ...x, branch: info.name })));
        // books of the other business's PC go by the clinic it is set to
        const name =
          s.self && !dir?.view && branches.homeBusiness(s.db, info.branch_id) !== biz
            ? branches.placeName(s.db, biz, 'This PC')
            : info.name;
        facts[biz].push({
          branch: name,
          code: info.code,
          facts: branches.remember(s, `facts|${biz}|${cur.from}|${cur.to}|${now}`, () =>
            factsOf(s.db, biz, { ...cur, today: now, branch_id: info.branch_id, code: info.code }),
          ),
        });
        parts[biz].cur.push({ branch: name, code: info.code, part: one.cur[biz] });
        parts[biz].prev.push({ branch: name, code: info.code, part: one.prev[biz] });
      }
      const bs = branches.remember(s, `bs|${cur.to}`, () =>
        reports.balanceSheet(s.db, { to: cur.to }),
      );
      rep.sources.push({
        code: info.code,
        name: info.name,
        self: !!s.self,
        exportedAt: info.exported_at,
        lastEntry: info.last_entry,
        difference: bs.difference,
      });
      exc.push({
        branch: info.name,
        list: branches.remember(s, `exceptions|${cur.from}|${cur.to}`, () =>
          reports.exceptions(s.db, { from: cur.from, to: cur.to, branch_id: info.branch_id }),
        ),
      });
      // The clinics, branch by branch.
      const c = one.cur[PM],
        p = one.prev[PM];
      if (c.summary.revenue || c.summary.expenses || p.summary.revenue)
        branchRows.push({
          code: info.code,
          name: info.name,
          self: !!s.self,
          cur: branchFigures(c),
          prev: branchFigures(p),
          daily: c.daily,
          dailyPrev: p.daily,
          items: c.products.map(({ name, unit, qty, value }) => ({ name, unit, qty, value })),
          itemsPrev: p.products.map(({ name, qty, value }) => ({ name, qty, value })),
        });
    }
    for (const biz of [PM, KT]) {
      rep[biz] = {
        cur: businessTotal(parts[biz].cur.map((x) => x.part)),
        prev: businessTotal(parts[biz].prev.map((x) => x.part)),
      };
      const withData = parts[biz].cur.filter((x) => x.part.customers.length).length;
      rep.customers[biz] = customersOf(parts[biz].cur, parts[biz].prev, withData > 1);
      rep.prices[biz] = lowPrices(parts[biz].cur.flatMap((x) => x.part.lines));
    }
    // a PC with nothing of a business in its books is not one of its branches here
    for (const biz of [PM, KT]) {
      const used = facts[biz].filter((_, i) =>
        hasEntries(parts[biz].cur[i].part, facts[biz][i].facts),
      );
      if (used.length) rep.checks[biz] = ownerChecks(rep, biz, used);
    }
    rep.clinics = branchRows;
    for (const b of showers.branches)
      for (const x of [b.cur, b.prev]) x.profit = shower.showerProfit(x.amount, showers.pct);
    rep.showers = showers;
    rep.flags = redFlags(rep, exc);
    return rep;
  });
}
// Each expense head goes to exactly one row (first match wins); the rest are "other".
const HEAD_ROWS = [
  ['rent', (k) => /\brent/i.test(k)],
  ['salaries', (k) => /salar|wage/i.test(k) || /^staff$/i.test(k.trim())],
  ['electricity', (k) => /electric|bijli|power|\blight\b/i.test(k)],
];
function headRow(k) {
  const hit = HEAD_ROWS.find(([, t]) => t(k));
  return hit ? hit[0] : 'otherExpenses';
}
function branchFigures(part) {
  const s = part.summary,
    e = s.expenseByCat || {};
  const headsBy = { rent: [], salaries: [], electricity: [], otherExpenses: [] };
  for (const k of Object.keys(e)) headsBy[headRow(k)].push(k);
  const head = (row) => r2(sum(headsBy[row], (k) => e[k]));
  const rent = head('rent'),
    salaries = head('salaries'),
    electricity = head('electricity');
  return {
    sales: s.revenue,
    shop: s.sales,
    opd: s.opd,
    cogs: s.cogs,
    stockAdjust: s.stockAdjust || 0,
    otherIncome: s.otherIncome,
    grossProfit: s.grossProfit,
    marginPct: s.marginPct,
    rent,
    salaries,
    electricity,
    otherExpenses: r2(s.expenses - rent - salaries - electricity),
    expenses: s.expenses,
    supplierPaid: s.supplierPaid,
    netProfit: s.netProfit,
    cash: part.bs.cash,
    receivables: part.bs.receivables,
    heads: Object.keys(e),
    headsBy,
    expenseByCat: e,
    bills: s.salesBills,
    visits: s.opdVisits,
  };
}

module.exports = {
  marginOutliers,
  ownerReport,
  monthRange,
  shiftMonth,
  rangeOf,
  periodBefore,
  yearBefore,
};
