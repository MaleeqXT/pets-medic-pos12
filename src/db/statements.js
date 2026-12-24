// Financial statements added 2026-12-06 (owner's request "Build 1–4"): cash flow, trial balance,
// stock value at a date and expenses month by month. All read-only, all from the ledger and the
// stock moves, so every figure ties back to the P&L and the balance sheet.

const { round2 } = require('./ledger');

const endOf = (d) => (d && d.length === 10 ? `${d} 23:59:59.999` : d);
const bizSql = (business) => (business ? 'AND business = @business' : '');

/* ---------------- 1. Cash flow (direct method) ----------------
   Every money:* ledger row in the period is put under what the other side of the same record was:
   a sale, a customer paying, a supplier being paid, an expense head, the owner, the other business.
   Money moved between Cash / Bank / Safe / wallets is not a flow (shown separately). */
const CF_LINES = [
  // [key, label, section]
  ['sales', 'Received from shop sales', 'business'],
  ['opd', 'Received for OPD (services & medicines)', 'business'],
  ['customers', 'Received from customers (recoveries)', 'business'],
  ['otherIncome', 'Other income received', 'business'],
  ['suppliers', 'Paid to suppliers', 'business'],
  ['expenses', 'Expenses paid', 'business'],
  ['staffAdv', 'Salary advances to staff', 'business'],
  ['capital', 'Owner put money in (capital)', 'owner'],
  ['drawings', 'Owner took money out (drawings)', 'owner'],
  ['interco', 'Between the two businesses', 'owner'],
  ['opening', 'Opening balances entered', 'owner'],
  ['other', 'Other', 'business'],
];

function classify(accounts, refTable) {
  if (refTable === 'opening_entries') return 'opening';
  const has = (p) => accounts.some((a) => (p.endsWith(':') ? a.startsWith(p) : a === p));
  if (has('revenue:opd') || has('revenue:opd_products')) return 'opd';
  if (has('revenue:retail')) return 'sales';
  if (has('ar')) return 'customers';
  if (has('ap') || has('inventory')) return 'suppliers';
  if (has('drawings')) return 'drawings';
  if (has('capital')) return 'capital';
  if (has('interco')) return 'interco';
  if (has('revenue:other')) return 'otherIncome';
  if (accounts.some((a) => a.startsWith('expense:'))) return 'expenses';
  if (accounts.some((a) => a.startsWith('staff:'))) return 'staffAdv';
  return accounts.length ? 'other' : 'transfer';
}

function cashFlow(db, { business, from, to }) {
  const p = { business, from, to: endOf(to) };
  const moneyAt = (sql, params) =>
    db
      .prepare(
        `SELECT substr(account, 7) AS method, round(sum(debit) - sum(credit), 2) AS bal FROM ledger
         WHERE account LIKE 'money:%' ${bizSql(business)} AND ${sql} GROUP BY account`,
      )
      .all(params);
  const opening = moneyAt('datetime < @from', p);
  const closing = moneyAt('datetime <= @to', p);
  const rows = db
    .prepare(
      `SELECT ref_table, ref_id, business, account, debit, credit FROM ledger
       WHERE datetime >= @from AND datetime <= @to ${bizSql(business)}
         AND (ref_table, ref_id, business) IN (
           SELECT ref_table, ref_id, business FROM ledger
           WHERE account LIKE 'money:%' AND datetime >= @from AND datetime <= @to ${bizSql(business)})`,
    )
    .all(p);
  const recs = new Map();
  for (const r of rows) {
    const k = `${r.ref_table}|${r.ref_id}|${r.business}`;
    if (!recs.has(k)) recs.set(k, { ref: r.ref_table, money: [], other: [] });
    const x = recs.get(k);
    if (r.account.startsWith('money:')) x.money.push(r);
    else x.other.push(r);
  }
  const lines = Object.fromEntries(CF_LINES.map(([k]) => [k, { in: 0, out: 0 }]));
  const heads = {}; // expense head → paid
  let moved = 0; // between money accounts
  for (const x of recs.values()) {
    const net = round2(x.money.reduce((a, r) => a + r.debit - r.credit, 0));
    const kind = classify([...new Set(x.other.map((r) => r.account))], x.ref);
    if (kind === 'transfer') {
      moved += x.money.reduce((a, r) => a + r.debit, 0);
      continue;
    }
    if (!net) continue;
    const L = lines[kind];
    if (net > 0) L.in += net;
    else L.out += -net;
    if (kind === 'expenses') {
      // split by head, in proportion to each expense account on the record
      const ex = x.other.filter((r) => r.account.startsWith('expense:'));
      const tot = ex.reduce((a, r) => a + r.debit - r.credit, 0) || 1;
      for (const r of ex) {
        const h = r.account.slice(8);
        heads[h] = round2((heads[h] || 0) + (-net * (r.debit - r.credit)) / tot);
      }
    }
  }
  const out = CF_LINES.map(([key, label, section]) => ({
    key,
    label,
    section,
    in: round2(lines[key].in),
    out: round2(lines[key].out),
    net: round2(lines[key].in - lines[key].out),
  })).filter((l) => l.in || l.out);
  const sum = (s) => round2(out.filter((l) => l.section === s).reduce((a, l) => a + l.net, 0));
  const total = (list) => round2(list.reduce((a, m) => a + m.bal, 0));

  // Why the cash from the business differs from the profit (changes in what is owed and stocked).
  const ch = (acct) =>
    round2(
      db
        .prepare(
          `SELECT coalesce(sum(debit) - sum(credit), 0) AS v FROM ledger
           WHERE account = @a AND datetime >= @from AND datetime <= @to ${bizSql(business)}`,
        )
        .get({ ...p, a: acct }).v,
    );
  const pnl = db
    .prepare(
      `SELECT coalesce(sum(credit) - sum(debit), 0) AS v FROM ledger
       WHERE (account LIKE 'revenue:%' OR account LIKE 'expense:%' OR account IN ('cogs','stock_adjust'))
         AND datetime >= @from AND datetime <= @to ${bizSql(business)}`,
    )
    .get(p).v;
  const fromBusiness = sum('business');
  const ar = -ch('ar'),
    inv = -ch('inventory'),
    ap = -ch('ap'),
    received = -ch('stock_received');
  const bridge = [
    ['Net profit (Profit & loss)', round2(pnl)],
    [
      ar < 0
        ? 'Less: customers now owe more (sold on credit, not yet paid)'
        : 'Add: customers paid off what they owed before',
      ar,
    ],
    [
      inv < 0
        ? 'Less: more money tied up in stock'
        : 'Add: stock sold from what was already on the shelf',
      inv,
    ],
    [ap < 0 ? 'Less: paid off what we owed suppliers' : 'Add: bought on credit, not yet paid', ap],
    [
      received < 0
        ? 'Less: bills entered for goods received earlier'
        : "Add: goods received, supplier's bill not entered yet",
      received,
    ],
  ].filter((b, i) => i === 0 || Math.abs(b[1]) >= 0.01);
  const explained = round2(bridge.reduce((a, b) => a + b[1], 0));
  if (round2(fromBusiness - explained) !== 0)
    bridge.push([
      'Other (stock sent to branches, refunds, write-offs…)',
      round2(fromBusiness - explained),
    ]);
  bridge.push(['Cash from the business', fromBusiness]);

  return {
    from,
    to,
    business: business || null,
    opening,
    closing,
    openingTotal: total(opening),
    closingTotal: total(closing),
    lines: out,
    expenseHeads: Object.entries(heads)
      .map(([head, amount]) => ({ head, amount }))
      .sort((a, b) => b.amount - a.amount),
    fromBusiness,
    fromOwner: sum('owner'),
    netChange: round2(fromBusiness + sum('owner')),
    movedBetweenAccounts: round2(moved),
    bridge,
  };
}

/* ---------------- 2. Trial balance as at a date ---------------- */
const TB_ORDER = (a) =>
  a.startsWith('money:')
    ? 0
    : a === 'inventory'
      ? 1
      : a === 'ar'
        ? 2
        : a.startsWith('branch:')
          ? 3
          : a === 'interco'
            ? 4
            : a === 'ap' || a === 'stock_received'
              ? 5
              : a === 'capital'
                ? 6
                : a === 'drawings'
                  ? 7
                  : a.startsWith('revenue:')
                    ? 8
                    : a === 'cogs' || a === 'stock_adjust'
                      ? 9
                      : 10;
function trialBalanceAt(db, { business, to }) {
  const rows = db
    .prepare(
      `SELECT account, round(sum(debit), 2) AS dr, round(sum(credit), 2) AS cr FROM ledger
       WHERE datetime <= @to ${bizSql(business)} GROUP BY account`,
    )
    .all({ business, to: endOf(to) })
    .map((r) => {
      const bal = round2(r.dr - r.cr);
      return { account: r.account, debit: bal > 0 ? bal : 0, credit: bal < 0 ? -bal : 0 };
    })
    .filter((r) => r.debit || r.credit)
    .sort(
      (a, b) => TB_ORDER(a.account) - TB_ORDER(b.account) || a.account.localeCompare(b.account),
    );
  const debit = round2(rows.reduce((a, r) => a + r.debit, 0));
  const credit = round2(rows.reduce((a, r) => a + r.credit, 0));
  return {
    to,
    business: business || null,
    rows,
    debit,
    credit,
    balanced: Math.abs(debit - credit) < 0.01,
  };
}

/* ---------------- 3. Stock value at a date ----------------
   Quantity and value from the stock moves up to that day. Each move carries the cost it went in or
   out at, so Σ qty × cost is the stock account in the books on that day, product by product. */
function stockValueAt(db, { business, to, includeZero = false }) {
  const rows = db
    .prepare(
      `SELECT p.id, p.code, p.name, p.company, p.unit, p.sale_price, p.business,
         round(coalesce(sum(m.qty_delta), 0), 9) AS qty,
         round(coalesce(sum(m.qty_delta * m.cost), 0), 2) AS value
       FROM products p LEFT JOIN stock_moves m ON m.product_id = p.id AND m.datetime <= @to
       WHERE p.is_service = 0 ${business ? 'AND p.business = @business' : ''}
       GROUP BY p.id ORDER BY p.name`,
    )
    .all({ business, to: endOf(to) })
    .filter((r) => includeZero || Math.abs(r.qty) > 1e-9 || Math.abs(r.value) >= 0.01)
    .map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      company: r.company || '',
      unit: r.unit,
      business: r.business,
      qty: r.qty,
      avgCost: r.qty > 0 ? round2(r.value / r.qty) : 0,
      value: r.value,
      salePrice: r.sale_price || 0,
      saleValue: round2(Math.max(0, r.qty) * (r.sale_price || 0)),
    }));
  const books = round2(
    db
      .prepare(
        `SELECT coalesce(sum(debit) - sum(credit), 0) AS v FROM ledger
         WHERE account = 'inventory' AND datetime <= @to ${bizSql(business)}`,
      )
      .get({ business, to: endOf(to) }).v,
  );
  const value = round2(rows.reduce((a, r) => a + r.value, 0));
  return {
    to,
    business: business || null,
    rows,
    value,
    saleValue: round2(rows.reduce((a, r) => a + r.saleValue, 0)),
    books,
    difference: round2(value - books),
  };
}

/* ---------------- 4. Expenses month by month ---------------- */
function monthsUpTo(to, n) {
  const out = [];
  let [y, m] = to.slice(0, 7).split('-').map(Number);
  for (let i = 0; i < n; i++) {
    out.unshift(`${y}-${String(m).padStart(2, '0')}`);
    if (--m === 0) {
      m = 12;
      y--;
    }
  }
  return out;
}
function expensesByMonth(db, { business, to, months = 12, branch_id = null }) {
  const list = monthsUpTo(to, Math.max(1, Math.min(36, Math.trunc(Number(months)) || 12)));
  const rows = db
    .prepare(
      `SELECT substr(account, 9) AS head, substr(datetime, 1, 7) AS month,
         round(sum(debit) - sum(credit), 2) AS amount
       FROM ledger
       WHERE account LIKE 'expense:%' AND datetime >= @from AND datetime <= @to ${bizSql(business)}
         ${branch_id ? 'AND branch_id = @branch_id' : ''}
       GROUP BY head, month`,
    )
    .all({ business, branch_id, from: `${list[0]}-01`, to: endOf(to) });
  const heads = new Map();
  for (const r of rows) {
    if (!heads.has(r.head)) heads.set(r.head, Object.fromEntries(list.map((m) => [m, 0])));
    heads.get(r.head)[r.month] = r.amount;
  }
  const out = [...heads.entries()]
    .map(([head, by]) => {
      const total = round2(Object.values(by).reduce((a, v) => a + v, 0));
      const used = list.filter((m) => by[m]).length;
      return {
        head,
        byMonth: list.map((m) => by[m]),
        total,
        average: round2(total / list.length),
        used,
      };
    })
    .filter((h) => h.total || h.byMonth.some((v) => v))
    .sort((a, b) => b.total - a.total);
  const monthTotals = list.map((_, i) => round2(out.reduce((a, h) => a + h.byMonth[i], 0)));
  return {
    months: list,
    heads: out,
    monthTotals,
    total: round2(monthTotals.reduce((a, v) => a + v, 0)),
    business: business || null,
    branch_id,
    // branches with entries in these books (for the branch filter)
    branches: db
      .prepare(
        `SELECT id, name FROM branches WHERE id IN (SELECT DISTINCT branch_id FROM ledger
           WHERE account LIKE 'expense:%' ${bizSql(business)}) ORDER BY id`,
      )
      .all({ business }),
  };
}

module.exports = { cashFlow, trialBalanceAt, stockValueAt, expensesByMonth, classify };
