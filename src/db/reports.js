// Read-only views over the ledger. Balances are always derived, never stored.

const { round2 } = require('./ledger');
const { docNo, docNumbers, docRef } = require('../docnumbers');

function where({ business, from, to }) {
  const cond = [];
  const params = {};
  if (business) {
    cond.push('business = @business');
    params.business = business;
  }
  if (from) {
    cond.push('datetime >= @from');
    params.from = from;
  }
  if (to) {
    cond.push('datetime <= @to');
    params.to = to.length === 10 ? to + ' 23:59:59.999' : to;
  }
  return { sql: cond.length ? 'WHERE ' + cond.join(' AND ') : '', params };
}

// Net debit balance per account (and per party for ar/ap).
function accountBalances(db, opts = {}) {
  const w = where(opts);
  return db
    .prepare(
      `
    SELECT account, party_id, round(sum(debit) - sum(credit), 2) AS bal
    FROM ledger ${w.sql}
    GROUP BY account, party_id`,
    )
    .all(w.params);
}

function trialBalance(db, opts = {}) {
  const w = where(opts);
  const r = db
    .prepare(`SELECT round(sum(debit), 2) AS dr, round(sum(credit), 2) AS cr FROM ledger ${w.sql}`)
    .get(w.params);
  return { debit: r.dr || 0, credit: r.cr || 0 };
}

const isPnl = (a) =>
  a.startsWith('revenue:') || a.startsWith('expense:') || a === 'cogs' || a === 'stock_adjust';

/**
 * Balance sheet as at `to` for one business (or both when business is omitted).
 * Party balances are classified one party at a time: a customer who has paid in
 * advance is a liability, a supplier we have over-paid is an asset.
 */
function balanceSheet(db, { business, to } = {}) {
  const bs = {
    money: {},
    inventory: 0,
    receivables: 0,
    supplierAdvances: 0,
    staffAdvances: 0, // salary advances staff still owe (staff:<id>)
    owedToStaff: 0,
    payables: 0,
    goodsReceived: 0, // in stock, the supplier's bill not entered yet (stock_received)
    customerAdvances: 0,
    capital: 0,
    drawings: 0,
    netProfit: 0,
    dueFromOtherBusiness: 0,
    dueToOtherBusiness: 0,
    dueFromBranches: 0,
    dueToBranches: 0,
  };
  let branchNet = 0;
  for (const { account, bal } of accountBalances(db, { business, to })) {
    if (account.startsWith('money:'))
      bs.money[account.slice(6)] = round2((bs.money[account.slice(6)] || 0) + bal);
    else if (account === 'inventory') bs.inventory += bal;
    else if (account === 'ar') {
      if (bal >= 0) bs.receivables += bal;
      else bs.customerAdvances += -bal;
    } else if (account === 'ap') {
      if (bal <= 0) bs.payables += -bal;
      else bs.supplierAdvances += bal;
    } else if (account === 'stock_received') bs.goodsReceived += -bal;
    else if (account === 'capital') bs.capital += -bal;
    // Drawings sit on the capital side: what the owner took out reduces their capital.
    else if (account === 'drawings') bs.drawings += bal;
    // One business owes the other. With both businesses combined these cancel out.
    else if (account === 'interco') {
      if (bal >= 0) bs.dueFromOtherBusiness += bal;
      else bs.dueToOtherBusiness += -bal;
    }
    // Stock sent to (or received from) another branch PC. Cancels out when branches are combined.
    else if (account.startsWith('branch:')) branchNet += bal;
    // Salary advances: the person owes the business until it is cut from a salary.
    else if (account.startsWith('staff:')) {
      if (bal >= 0) bs.staffAdvances += bal;
      else bs.owedToStaff += -bal;
    } else if (isPnl(account)) bs.netProfit += -bal;
    else throw new Error(`Account "${account}" is not classified in the balance sheet`);
  }
  const cash = Object.values(bs.money).reduce((a, b) => a + b, 0);
  bs.cash = round2(cash);
  if (!business) {
    // Combined view: what one business owes the other is not owed to anyone outside.
    const net = bs.dueFromOtherBusiness - bs.dueToOtherBusiness;
    bs.dueFromOtherBusiness = net > 0 ? net : 0;
    bs.dueToOtherBusiness = net < 0 ? -net : 0;
  }
  bs.dueFromBranches = round2(branchNet > 0 ? branchNet : 0);
  bs.dueToBranches = round2(branchNet < 0 ? -branchNet : 0);
  bs.assets = round2(
    cash +
      bs.inventory +
      bs.receivables +
      bs.supplierAdvances +
      bs.staffAdvances +
      bs.dueFromOtherBusiness +
      bs.dueFromBranches,
  );
  bs.liabilities = round2(
    bs.payables +
      bs.goodsReceived +
      bs.customerAdvances +
      bs.owedToStaff +
      bs.dueToOtherBusiness +
      bs.dueToBranches,
  );
  for (const k of [
    'inventory',
    'receivables',
    'supplierAdvances',
    'staffAdvances',
    'owedToStaff',
    'payables',
    'goodsReceived',
    'customerAdvances',
    'capital',
    'drawings',
    'netProfit',
    'dueFromOtherBusiness',
    'dueToOtherBusiness',
  ])
    bs[k] = round2(bs[k]);
  bs.capitalAfterDrawings = round2(bs.capital - bs.drawings);
  bs.difference = round2(bs.assets - (bs.liabilities + bs.capitalAfterDrawings + bs.netProfit));
  return bs;
}

function profitAndLoss(db, { business, from, to } = {}) {
  const pl = {
    revenueRetail: 0,
    revenueOpd: 0,
    revenueOpdProducts: 0,
    otherIncome: 0,
    cogs: 0,
    stockAdjust: 0,
    expenses: {},
  };
  for (const { account, bal } of accountBalances(db, { business, from, to })) {
    if (account === 'revenue:retail') pl.revenueRetail += -bal;
    else if (account === 'revenue:opd') pl.revenueOpd += -bal;
    else if (account === 'revenue:opd_products') pl.revenueOpdProducts += -bal;
    else if (account === 'revenue:other') pl.otherIncome += -bal;
    else if (account.startsWith('revenue:'))
      throw new Error(`Revenue account "${account}" is not in the P&L`);
    else if (account === 'cogs') pl.cogs += bal;
    else if (account === 'stock_adjust') pl.stockAdjust += -bal;
    else if (account.startsWith('expense:'))
      pl.expenses[account.slice(8)] = round2((pl.expenses[account.slice(8)] || 0) + bal);
  }
  for (const k of [
    'revenueRetail',
    'revenueOpd',
    'revenueOpdProducts',
    'otherIncome',
    'cogs',
    'stockAdjust',
  ])
    pl[k] = round2(pl[k]);
  pl.revenue = round2(pl.revenueRetail + pl.revenueOpd + pl.revenueOpdProducts);
  pl.grossProfit = round2(pl.revenue - pl.cogs + pl.stockAdjust);
  pl.totalExpenses = round2(Object.values(pl.expenses).reduce((a, b) => a + b, 0));
  pl.netProfit = round2(pl.grossProfit + pl.otherIncome - pl.totalExpenses);
  return pl;
}

// Receivable (ar) and payable (ap) per party; negative = advance.
function partyBalances(db, { business } = {}) {
  const w = where({ business });
  return db
    .prepare(
      `
    SELECT p.id, p.name, p.type, p.business,
           round(coalesce(sum(CASE WHEN l.account = 'ar' THEN l.debit - l.credit END), 0), 2) AS ar,
           round(coalesce(sum(CASE WHEN l.account = 'ap' THEN l.credit - l.debit END), 0), 2) AS ap
    FROM parties p LEFT JOIN ledger l ON l.party_id = p.id
    ${w.sql.replace('business', 'p.business')}
    GROUP BY p.id ORDER BY p.name`,
    )
    .all(w.params);
}

// ---------- ledgers ----------

const endOf = (d) => (d && d.length === 10 ? d + ' 23:59:59.999' : d);

/** Statement for one party: brought-forward balance, then every entry with a running balance.
 *  Customer balance = what they owe us; supplier balance = what we owe them (negative = advance). */
function partyLedger(db, partyId, { from, to } = {}) {
  const p = db.prepare('SELECT * FROM parties WHERE id = ?').get(partyId);
  if (!p) throw new Error('Party not found');
  const sign = p.type === 'supplier' ? -1 : 1; // supplier: credit increases what we owe
  const account = p.type === 'supplier' ? 'ap' : 'ar';
  const rows = db
    .prepare(
      `SELECT l.*, u.name AS user_name FROM ledger l LEFT JOIN users u ON u.id = l.user_id
      WHERE l.party_id = @id AND l.account = @account ${from ? 'AND l.datetime >= @from' : ''} ${to ? 'AND l.datetime <= @to' : ''}
      ORDER BY CASE WHEN l.ref_table = 'opening_entries' THEN substr(l.datetime, 1, 10) ELSE l.datetime END, l.id`,
    )
    // An opening balance is stamped 23:59:59 on the cut-off day. If the shop also enters bills on
    // that day, the statement must still start with the opening balance, not end with it.
    .all({ id: partyId, account, from, to: endOf(to) });
  let run = round2(
    sign *
      (from
        ? db
            .prepare(
              'SELECT coalesce(sum(debit - credit), 0) AS b FROM ledger WHERE party_id = ? AND account = ? AND datetime < ?',
            )
            .get(partyId, account, from).b
        : 0),
  );
  const broughtForward = run;
  const noOf = docNumbers(db);
  const out = rows.map((r) => {
    const amt = sign * (r.debit - r.credit);
    run = round2(run + amt);
    return {
      ledgerId: r.id,
      reverses: r.reversed_of,
      datetime: r.datetime,
      ref: docRef(r.ref_table, noOf(r.ref_table, r.ref_id)),
      refTable: r.ref_table,
      refId: r.ref_id,
      note: r.note || '',
      reversal: r.reversed_of != null,
      increase: amt > 0 ? round2(amt) : 0,
      decrease: amt < 0 ? round2(-amt) : 0,
      balance: run,
      user: r.user_name || '',
    };
  });
  return {
    party: { id: p.id, name: p.name, type: p.type, business: p.business, phone: p.phone },
    broughtForward,
    rows: out,
    balance: run,
  };
}

/** Stock card for one product: every movement with running quantity. */
function productLedger(db, productId, { branch_id, from, to } = {}) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!p) throw new Error('Product not found');
  const bq = from
    ? db
        .prepare(
          'SELECT coalesce(sum(qty_delta), 0) AS q FROM stock_moves WHERE product_id = ? AND branch_id = ? AND datetime < ?',
        )
        .get(productId, branch_id, from).q
    : 0;
  let run = bq;
  const noOf = docNumbers(db);
  const rows = db
    .prepare(
      `SELECT * FROM stock_moves WHERE product_id = @id AND branch_id = @b ${from ? 'AND datetime >= @from' : ''} ${to ? 'AND datetime <= @to' : ''} ORDER BY datetime, id`,
    )
    .all({ id: productId, b: branch_id, from, to: endOf(to) })
    .map((m) => {
      run = Math.round((run + m.qty_delta) * 1e9) / 1e9;
      return {
        datetime: m.datetime,
        ref: docRef(m.ref_table, noOf(m.ref_table, m.ref_id)),
        reversal: m.reversed_of != null,
        qtyIn: m.qty_delta > 0 ? m.qty_delta : 0,
        qtyOut: m.qty_delta < 0 ? -m.qty_delta : 0,
        balance: run,
        cost: m.cost,
      };
    });
  return {
    product: { id: p.id, code: p.code, name: p.name, unit: p.unit, cost: p.cost },
    broughtForward: bq,
    rows,
    balance: run,
  };
}

// ---------- exception checks (owner) ----------
// Each check returns { key, title, why, rows: [...] }. Empty rows = passed.

const normName = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/\.{2,}|…/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function exceptions(db, { from, to, business, branch_id, cutoff } = {}) {
  const noOf = docNumbers(db);
  const P = {
    from: from || '0000-01-01',
    to: endOf(to || '9999-12-31'),
    business: business || null,
    branch: branch_id,
  };
  const biz = (col = 'business') => `(@business IS NULL OR ${col} = @business)`;
  const out = [];
  const add = (key, title, why, rows) => out.push({ key, title, why, rows });

  const stock = db
    .prepare(
      `SELECT p.id, p.code, p.name, p.business, p.cost, p.is_service, p.active,
      coalesce((SELECT sum(qty_delta) FROM stock_moves m WHERE m.product_id = p.id AND m.branch_id = @branch), 0) AS qty
      FROM products p WHERE ${biz('p.business')}`,
    )
    .all(P);

  add(
    'negative_stock',
    'Negative stock',
    'More was sold than the system had — stock was not entered, or a sale is wrong.',
    stock
      .filter((p) => !p.is_service && p.qty < -1e-9)
      .map((p) => ({ code: p.code, product: p.name, qty: p.qty })),
  );

  add(
    'below_cost',
    'Sold below cost',
    'Net price on the bill was less than the cost at the time.',
    db
      .prepare(
        `SELECT s.id AS bill, substr(s.datetime,1,16) AS "when", p.name AS product, l.qty, round(l.line_total / l.qty, 2) AS price, l.cost_at_sale AS cost
      FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN products p ON p.id = l.product_id
      WHERE s.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM sales r WHERE r.reversed_of = s.id) AND l.qty > 0 AND p.is_service = 0
        AND l.cost_at_sale > 0 AND l.line_total / l.qty < l.cost_at_sale - 0.005 AND s.datetime BETWEEN @from AND @to AND ${biz('s.business')}
      ORDER BY s.datetime DESC`,
      )
      .all(P),
  );

  add(
    'sold_no_cost',
    'Sold with no cost',
    'These items had no cost when sold, so their full price counted as profit. Enter stock with its cost.',
    db
      .prepare(
        `SELECT p.code, p.name AS product, round(sum(l.qty), 3) AS qty, round(sum(l.line_total), 2) AS amount, count(*) AS bills
      FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN products p ON p.id = l.product_id
      WHERE s.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM sales r WHERE r.reversed_of = s.id) AND p.is_service = 0 AND l.cost_at_sale = 0
        AND s.datetime BETWEEN @from AND @to AND ${biz('s.business')}
      GROUP BY p.id ORDER BY amount DESC`,
      )
      .all(P),
  );

  add(
    'stock_no_cost',
    'Stock with no cost',
    'In stock but valued at 0 — the balance sheet understates stock and profit will be overstated when sold.',
    stock
      .filter((p) => !p.is_service && p.qty > 0 && !(p.cost > 0))
      .map((p) => ({ code: p.code, product: p.name, qty: p.qty })),
  );

  add(
    'placeholder_stock',
    'Placeholder stock',
    'Quantities this large are Retail Plus placeholders, not counts.',
    stock.filter((p) => p.qty >= 90000).map((p) => ({ code: p.code, product: p.name, qty: p.qty })),
  );

  add(
    'junk_products',
    'Non-product entries still active',
    'Entries like TEST / RENT / PREVIOUS RECEIVE are not products.',
    stock
      .filter((p) => p.active && /^(test\b|rent\b|previous rec)/i.test(p.name))
      .map((p) => ({ code: p.code, product: p.name })),
  );

  const dupes = (rows, label) => {
    const groups = new Map();
    for (const r of rows) {
      const k = `${r.business}|${normName(r.name)}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    // also catch "FARHAN QURESHI ..." vs "FARHAN QURESHI": one name is the start of the other
    const keys = [...groups.keys()].sort();
    for (let i = 0; i + 1 < keys.length; i++) {
      const [ba, a] = keys[i].split('|'),
        [bb, b] = keys[i + 1].split('|');
      if (
        ba === bb &&
        a.length >= 6 &&
        b.startsWith(a + ' ') &&
        b.split(' ').length - a.split(' ').length <= 1
      ) {
        groups.get(keys[i + 1]).push(...groups.get(keys[i]));
        groups.set(keys[i], []);
      }
    }
    return [...groups.values()]
      .filter((g) => g.length > 1)
      .map((g) => ({
        [label]: g.map((r) => r.name).join('  |  '),
        business: g[0].business,
        count: g.length,
      }));
  };
  add(
    'duplicate_parties',
    'Possible duplicate customers / suppliers',
    'Same or near-same name in one business — balances may be split across them.',
    dupes(
      db.prepare(`SELECT name, business FROM parties WHERE active = 1 AND ${biz()}`).all(P),
      'names',
    ),
  );
  add(
    'duplicate_products',
    'Possible duplicate products',
    'Same name under different codes — stock may be split.',
    dupes(
      db.prepare(`SELECT name, business FROM products WHERE active = 1 AND ${biz()}`).all(P),
      'names',
    ),
  );

  const bal = partyBalances(db, { business });
  add(
    'supplier_advances',
    'Supplier over-payments (advances)',
    'We paid more than we owed these suppliers.',
    bal
      .filter((p) => p.type !== 'customer' && p.ap < -0.005)
      .map((p) => ({ supplier: p.name, business: p.business, advance: -p.ap })),
  );
  add(
    'customer_advances',
    'Customer advances',
    'These customers paid more than they owed — we hold their money.',
    bal
      .filter((p) => p.type !== 'supplier' && p.ar < -0.005)
      .map((p) => ({ customer: p.name, business: p.business, advance: -p.ar })),
  );

  add(
    'adjustments',
    'Stock adjustments',
    'Manual stock corrections — check large or round-number ones.',
    db
      .prepare(
        `SELECT a.id, substr(a.datetime,1,16) AS "when", p.name AS product, a.qty_delta AS qty, round(a.qty_delta * a.cost, 2) AS value, a.note AS reason, u.name AS user
      FROM adjustments a JOIN products p ON p.id = a.product_id LEFT JOIN users u ON u.id = a.user_id
      WHERE a.reversed_of IS NULL AND a.datetime BETWEEN @from AND @to AND ${biz('a.business')} ORDER BY abs(a.qty_delta * a.cost) DESC`,
      )
      .all(P)
      .map((r) => ({
        ...r,
        flag:
          Math.abs(r.value) >= 10000
            ? 'large'
            : Math.abs(r.value) >= 1000 && Math.abs(r.value) % 1000 === 0
              ? 'round number'
              : '',
      })),
  );

  const corr = [];
  for (const [t, label, amt] of [
    ['sales', 'Sale', 'total'],
    ['opd', 'OPD', 'amount'],
    ['expenses', 'Expense', 'amount'],
    ['payments', 'Payment', 'amount'],
    ['purchases', 'Purchase order', 'total'],
    ['adjustments', 'Adjustment', 'qty_delta'],
    ['opening_entries', 'Opening', 'amount'],
    ['sale_returns', 'Sale return', 'total'],
    ['purchase_returns', 'Purchase return', 'total'],
    ['vouchers', 'Voucher', 'amount'],
  ]) {
    for (const r of db
      .prepare(
        `SELECT x.id, x.reversed_of, substr(x.datetime,1,16) AS "when", x.${amt} AS amount, x.note, u.name AS user, x.business
        FROM ${t} x LEFT JOIN users u ON u.id = x.user_id
        WHERE (x.reversed_of IS NOT NULL ${t.endsWith('returns') ? 'OR 1' : ''}) AND x.datetime BETWEEN @from AND @to AND ${biz('x.business')}`,
      )
      .all(P)) {
      corr.push({
        when: r.when,
        what:
          r.reversed_of != null
            ? `${label} ${noOf(t, r.reversed_of)} reversed`
            : `${label} ${noOf(t, r.id)}`,
        amount: r.amount,
        reason: r.note || '',
        user: r.user || '',
      });
    }
  }
  add(
    'corrections',
    'Reversals and returns (correction log)',
    'Every correction, with who, when and why.',
    corr.sort((a, b) => b.when.localeCompare(a.when)),
  );

  const late = [];
  for (const [t, label] of [
    ['sales', 'Sale'],
    ['opd', 'OPD'],
    ['expenses', 'Expense'],
    ['payments', 'Payment'],
    ['purchases', 'Purchase order'],
    ['adjustments', 'Adjustment'],
  ]) {
    for (const r of db
      .prepare(
        `SELECT x.id, substr(x.datetime,1,10) AS dated, substr(x.created_at,1,16) AS entered, u.name AS user
        FROM ${t} x LEFT JOIN users u ON u.id = x.user_id
        WHERE julianday(substr(x.created_at,1,10)) - julianday(substr(x.datetime,1,10)) >= 1 AND x.created_at BETWEEN @from AND @to AND ${biz('x.business')}`,
      )
      .all(P)) {
      late.push({
        entry: `${label} ${noOf(t, r.id)}`,
        dated: r.dated,
        entered: r.entered,
        user: r.user || '',
      });
    }
  }
  if (cutoff) {
    for (const r of db
      .prepare(
        `SELECT id, kind, amount, substr(created_at,1,16) AS entered FROM opening_entries
        WHERE julianday(substr(created_at,1,10)) - julianday(@cutoff) > 7 AND created_at BETWEEN @from AND @to AND ${biz()}`,
      )
      .all({ ...P, cutoff })) {
      late.push({
        entry: `Opening ${r.kind} ${noOf('opening_entries', r.id)} (${r.amount})`,
        dated: cutoff,
        entered: r.entered,
        user: '',
      });
    }
  }
  add(
    'backdated',
    'Back-dated entries',
    'Entered a day or more after the date they carry — legitimate for late invoices, but check them.',
    late,
  );

  add(
    'cash_variance',
    'Cash count differences',
    'Counted at day close vs what the system expected.',
    db
      .prepare(
        `SELECT substr(c.datetime,1,16) AS "when", c.payment_method AS method, c.expected, c.counted, round(c.counted - c.expected, 2) AS difference, u.name AS user, c.note
      FROM cash_counts c LEFT JOIN users u ON u.id = c.user_id
      WHERE c.branch_id = @branch AND c.datetime BETWEEN @from AND @to AND abs(c.counted - c.expected) >= 0.005 ORDER BY c.datetime DESC`,
      )
      .all(P),
  );

  add(
    'reopened_days',
    'Days reopened after closing',
    'A closed day was opened again to add entries. Check the reason and what was added.',
    db
      .prepare(
        `SELECT d.day, substr(d.created_at,1,16) AS "reopened at", d.note AS reason, u.name AS user
      FROM day_closes d LEFT JOIN users u ON u.id = d.user_id
      WHERE d.action = 'reopen' AND d.branch_id = @branch AND d.day BETWEEN substr(@from,1,10) AND substr(@to,1,10)
      ORDER BY d.id DESC`,
      )
      .all(P),
  );

  // Past days that had entries but were never closed at the counter (no cash count either, usually).
  add(
    'unclosed_days',
    'Days never closed',
    'Each day should end with a cash count and Close day at the counter.',
    db
      .prepare(
        `SELECT substr(l.datetime,1,10) AS day, count(DISTINCT l.ref_table || l.ref_id) AS entries
      FROM ledger l
      WHERE l.branch_id = @branch AND l.datetime BETWEEN @from AND @to AND substr(l.datetime,1,10) < date('now','localtime')
        AND l.ref_table <> 'opening_entries'
        AND coalesce((SELECT action FROM day_closes d WHERE d.branch_id = l.branch_id AND d.day = substr(l.datetime,1,10) ORDER BY d.id DESC LIMIT 1), '') <> 'close'
      GROUP BY day ORDER BY day DESC`,
      )
      .all(P),
  );

  add(
    'cash_outs',
    'Cash taken out of the till',
    'Every cash-out: to the safe, the bank, the owner or the other business, with who took it and why.',
    db
      .prepare(
        `SELECT v.id AS voucher, substr(v.datetime,1,16) AS "when", v.business, v.from_method AS "from",
        CASE v.destination WHEN 'drawings' THEN 'Owner (drawings)' WHEN 'other_business' THEN 'Other business' ELSE v.destination END AS "to",
        v.amount, v.taken_by, v.note AS reason, u.name AS user
      FROM vouchers v LEFT JOIN users u ON u.id = v.user_id
      WHERE v.kind = 'cashout' AND v.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM vouchers r WHERE r.reversed_of = v.id)
        AND v.datetime BETWEEN @from AND @to AND ${biz('v.business')}
      ORDER BY v.datetime DESC`,
      )
      .all(P),
  );

  add(
    'journals',
    'Journal vouchers and discounts',
    'Manual book entries and discounts given or received. Check each has a good reason.',
    db
      .prepare(
        `SELECT 'Journal #' || v.id AS entry, substr(v.datetime,1,16) AS "when", v.business, v.amount, v.note AS reason, u.name AS user
      FROM vouchers v LEFT JOIN users u ON u.id = v.user_id
      WHERE v.kind = 'journal' AND v.reversed_of IS NULL AND v.datetime BETWEEN @from AND @to AND ${biz('v.business')}
      UNION ALL
      SELECT CASE p.direction WHEN 'in' THEN 'Discount allowed #' ELSE 'Discount received #' END || p.id,
             substr(p.datetime,1,16), p.business, p.discount, p.note, u.name
      FROM payments p LEFT JOIN users u ON u.id = p.user_id
      WHERE p.discount > 0 AND p.reversed_of IS NULL AND p.datetime BETWEEN @from AND @to AND ${biz('p.business')}
      ORDER BY 2 DESC`,
      )
      .all(P),
  );

  add(
    'cross_business',
    'Cross-business leakage',
    'A record booked against a customer/supplier or product of the other business.',
    db
      .prepare(
        `SELECT l.id AS ledger_row, l.ref_table, l.ref_id, l.business, p.business AS party_business, p.name AS party
      FROM ledger l JOIN parties p ON p.id = l.party_id WHERE l.business <> p.business`,
      )
      .all()
      .concat(
        db
          .prepare(
            `SELECT m.id AS stock_row, m.ref_table, m.ref_id, m.business, p.business AS product_business, p.name AS product
      FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE m.business <> p.business`,
          )
          .all(),
      ),
  );

  add(
    'price_changed',
    'Prices changed at the counter',
    'A price different from the list price, with who changed it and why.',
    priceChanges(db, P, biz),
  );

  add(
    'zero_opd_stock',
    'OPD visits at Rs 0 that used stock',
    'Medicines left the shelf on a visit that charged nothing.',
    db
      .prepare(
        `SELECT o.id AS visit, substr(o.datetime,1,16) AS "when", coalesce(o.patient,'') AS patient,
        group_concat(p.name || ' × ' || l.qty, ', ') AS medicines, u.name AS user
      FROM opd o JOIN opd_lines l ON l.opd_id = o.id JOIN products p ON p.id = l.product_id
      LEFT JOIN users u ON u.id = o.user_id
      WHERE o.amount = 0 AND o.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM opd r WHERE r.reversed_of = o.id)
        AND o.datetime BETWEEN @from AND @to AND ${biz('o.business')}
      GROUP BY o.id ORDER BY o.datetime DESC`,
      )
      .all(P),
  );

  add(
    'over_credit_limit',
    'Customers over their credit limit',
    'They owe more than the limit the owner set for them.',
    overCreditLimit(db, business),
  );

  add(
    'clock_behind',
    'PC clock went backwards',
    'An entry was saved at a time earlier than an entry saved before it: the PC clock was wrong or changed.',
    clockJumps(db, P),
  );

  return out;
}

/** Customers whose balance is above their credit limit (limits from v9 on). */
function overCreditLimit(db, business) {
  if (!hasCol(db, 'parties', 'credit_limit')) return [];
  const lim = new Map(
    db
      .prepare('SELECT id, credit_limit FROM parties WHERE credit_limit IS NOT NULL')
      .all()
      .map((r) => [r.id, r.credit_limit]),
  );
  if (!lim.size) return [];
  return partyBalances(db, { business })
    .filter((p) => lim.has(p.id) && p.type !== 'supplier' && p.ar > lim.get(p.id) + 0.5)
    .map((p) => ({
      customer: p.name,
      business: p.business,
      limit: lim.get(p.id),
      owes: round2(p.ar),
      over: round2(p.ar - lim.get(p.id)),
    }))
    .sort((a, b) => b.over - a.over);
}

const hasCol = (db, table, col) =>
  db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(col) != null;

// Bill lines whose price differs from the list price at the time (recorded from v8 on).
function priceChanges(db, P, biz) {
  if (!hasCol(db, 'sale_lines', 'list_price')) return [];
  const one = (lines, head, fk, label) =>
    db
      .prepare(
        `SELECT '${label} #' || h.id AS bill, substr(h.datetime,1,16) AS "when", coalesce(u.name,'') AS user,
          p.name AS product, l.qty, l.list_price AS "list price", l.unit_price AS "price given",
          round((l.unit_price - l.list_price) * l.qty, 2) AS difference, coalesce(l.price_reason,'') AS reason
        FROM ${lines} l JOIN ${head} h ON h.id = l.${fk} JOIN products p ON p.id = l.product_id
        LEFT JOIN users u ON u.id = h.user_id
        WHERE h.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM ${head} r WHERE r.reversed_of = h.id)
          AND l.list_price > 0 AND abs(l.unit_price - l.list_price) > 0.005
          AND h.datetime BETWEEN @from AND @to AND ${biz('h.business')}`,
      )
      .all(P);
  return [
    ...one('sale_lines', 'sales', 'sale_id', 'Sale'),
    ...one('opd_lines', 'opd', 'opd_id', 'OPD'),
  ].sort((a, b) => b.when.localeCompare(a.when));
}

// Entries saved at a clock time earlier than one saved before them (5 minutes' grace).
function clockJumps(db, P) {
  // nearly always every entry was saved after the one before it: then there is nothing to look for
  let newest = '';
  let jumped = false;
  for (const at of db.prepare('SELECT created_at FROM ledger ORDER BY id').pluck().iterate()) {
    if (at < newest) {
      jumped = true;
      break;
    }
    newest = at;
  }
  if (!jumped) return [];
  return db
    .prepare(
      `SELECT ref_table || ' #' || ref_id AS entry, substr(created_at,1,16) AS "saved at",
        substr(prev,1,16) AS "an earlier entry was saved at"
      FROM (SELECT ref_table, ref_id, created_at, datetime,
              max(created_at) OVER (ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev
            FROM ledger)
      WHERE prev IS NOT NULL AND julianday(created_at) < julianday(prev) - 5.0 / 1440
        AND datetime BETWEEN @from AND @to
      GROUP BY ref_table, ref_id ORDER BY created_at DESC`,
    )
    .all(P);
}

/** This PC's clock against the last saved entry. behind = the clock is earlier than it. */
function clockCheck(db, now = null) {
  const last = db.prepare('SELECT max(created_at) AS t FROM ledger').get().t;
  const n =
    now || db.prepare("SELECT strftime('%Y-%m-%d %H:%M:%f','now','localtime') AS t").get().t;
  const behind = !!last && last.slice(0, 19) > n.slice(0, 19);
  return { behind, last: last ? last.slice(0, 16) : null, now: n.slice(0, 16) };
}

// Entries from an earlier day reversed on `day` (the owner can do that; it shows in the day's report).
const LATE_TABLES = [
  ['sales', 'Sale', 'total'],
  ['opd', 'OPD', 'amount'],
  ['expenses', 'Expense', 'amount'],
  ['payments', 'Payment', 'amount'],
  ['vouchers', 'Voucher', 'amount'],
  ['sale_returns', 'Sale return', 'total'],
  ['purchases', 'Purchase order', 'total'],
  ['purchase_returns', 'Purchase return', 'total'],
  ['adjustments', 'Adjustment', 'qty_delta'],
  ['stock_transfers', 'Stock transfer', 'total'],
];
function lateCorrections(db, branchId, day) {
  const noOf = docNumbers(db);
  const out = [];
  for (const [t, label, amt] of LATE_TABLES) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)) continue;
    for (const r of db
      .prepare(
        `SELECT o.id, substr(o.datetime,1,10) AS dated, x.${amt} AS amount, x.note AS reason,
          substr(x.datetime,12,5) AS at, coalesce(u.name,'') AS user
        FROM ${t} x JOIN ${t} o ON o.id = x.reversed_of LEFT JOIN users u ON u.id = x.user_id
        WHERE x.branch_id = ? AND substr(x.datetime,1,10) = ? AND substr(o.datetime,1,10) < ?`,
      )
      .all(branchId, day, day))
      out.push({
        entry: `${label} ${noOf(t, r.id)}`,
        dated: r.dated,
        amount: Math.abs(r.amount),
        reason: r.reason || '',
        at: r.at,
        user: r.user,
      });
  }
  return out;
}

const DATA_HEALTH_PLACEHOLDER = /^(test( ?\d+)?|rent|accesories|accessories|previous reci?eve)$/i;
/** Owner Home "Data health": what in the master data needs tidying before the numbers can be trusted. */
function dataHealth(db, branchId, today) {
  const products = db
    .prepare(
      `SELECT p.id, p.code, p.name, p.business, p.cost, p.sale_price, p.company, p.is_service,
        coalesce((SELECT sum(qty_delta) FROM stock_moves m WHERE m.product_id = p.id), 0) AS qty
      FROM products p WHERE p.active = 1`,
    )
    .all();
  const goods = products.filter((p) => !p.is_service);
  const item = (p, extra = '') => ({
    code: p.code,
    name: p.name,
    business: p.business,
    detail: extra,
  });
  const groups = new Map();
  for (const p of products) {
    const k = `${p.business}|${normName(p.name)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const unclosed = db
    .prepare(
      `SELECT substr(l.datetime,1,10) AS day FROM ledger l
      WHERE l.branch_id = ? AND substr(l.datetime,1,10) < ? AND l.ref_table <> 'opening_entries'
        AND coalesce((SELECT action FROM day_closes d WHERE d.branch_id = l.branch_id AND d.day = substr(l.datetime,1,10) ORDER BY d.id DESC LIMIT 1), '') <> 'close'
      GROUP BY day ORDER BY day DESC`,
    )
    .all(branchId, today);
  const big = (p) => Math.max(p.sale_price, p.cost) >= 100000;
  return [
    {
      key: 'no_cost',
      title: 'Items with no cost',
      rows: goods.filter((p) => !(p.cost > 0)).map((p) => item(p)),
    },
    {
      key: 'no_price',
      title: 'Price 0',
      rows: products.filter((p) => !(p.sale_price > 0)).map((p) => item(p)),
    },
    {
      key: 'duplicates',
      title: 'Duplicate products',
      rows: [...groups.values()]
        .filter((g) => g.length > 1)
        .map((g) => ({
          code: g.map((p) => p.code).join(', '),
          name: g[0].name,
          business: g[0].business,
          detail: `${g.length} entries`,
        })),
    },
    {
      key: 'placeholders',
      title: 'Placeholders, not real products',
      rows: products
        .filter((p) => DATA_HEALTH_PLACEHOLDER.test(p.name.trim()) || big(p) || p.qty >= 90000)
        .map((p) =>
          item(
            p,
            big(p)
              ? `price ${Math.round(p.sale_price).toLocaleString('en-US')}`
              : p.qty >= 90000
                ? `stock ${Math.round(p.qty).toLocaleString('en-US')}`
                : '',
          ),
        ),
    },
    {
      key: 'unclosed_days',
      title: 'Days never closed',
      rows: unclosed.map((d) => ({ code: '', name: d.day, business: '', detail: '' })),
    },
    {
      key: 'kt_no_company',
      title: 'Khosa Traders products with no company',
      rows: products
        .filter((p) => p.business === 'khosa_traders' && !String(p.company || '').trim())
        .map((p) => item(p)),
    },
  ];
}

// ---------- comparisons ----------

/** The headline figures for one period, used by the comparison and trend reports. */
function periodSummary(db, { from, to, business } = {}) {
  const pl = profitAndLoss(db, { business, from, to });
  const P = { from, to: endOf(to), business: business || null };
  // plain "= @business", so SQLite can use the index of the business
  const biz = (col) => (business ? `${col} = @business` : '1 = 1');
  const one = (sql) => db.prepare(sql).get(P) || {};

  const pay = one(`SELECT
      round(coalesce(sum(CASE WHEN direction = 'in'  THEN amount END), 0), 2) AS recovered,
      round(coalesce(sum(CASE WHEN direction = 'out' THEN amount END), 0), 2) AS supplierPaid
    FROM payments WHERE datetime BETWEEN @from AND @to AND ${biz('business')}`);
  // Sold on credit, net of reversed credit bills and returns taken off the account, so that
  // sales − credit given + recovered = money actually collected.
  const credit = one(`SELECT round(coalesce(sum(debit - credit), 0), 2) AS v FROM ledger
    WHERE account = 'ar' AND ref_table IN ('sales','opd','sale_returns') AND datetime BETWEEN @from AND @to AND ${biz('business')}`);
  const bought = one(`SELECT round(coalesce(sum(total), 0), 2) AS v FROM purchases
    WHERE datetime BETWEEN @from AND @to AND ${biz('business')}`);
  const bills = one(`SELECT
      (SELECT count(*) FROM sales WHERE reversed_of IS NULL AND datetime BETWEEN @from AND @to AND ${biz('business')}) AS sales,
      (SELECT count(*) FROM opd   WHERE reversed_of IS NULL AND datetime BETWEEN @from AND @to AND ${biz('business')}) AS opd`);
  const taken = one(`SELECT round(coalesce(sum(amount), 0), 2) AS v FROM vouchers
    WHERE kind = 'cashout' AND destination = 'drawings' AND datetime BETWEEN @from AND @to AND ${biz('business')}`);

  return {
    from,
    to,
    sales: pl.revenueRetail,
    opd: round2(pl.revenueOpd + pl.revenueOpdProducts),
    otherIncome: pl.otherIncome,
    revenue: pl.revenue,
    cogs: pl.cogs,
    stockAdjust: pl.stockAdjust,
    grossProfit: pl.grossProfit,
    expenses: pl.totalExpenses,
    netProfit: pl.netProfit,
    marginPct: pl.revenue ? round2((pl.grossProfit / pl.revenue) * 100) : 0,
    creditGiven: credit.v || 0,
    recovered: pay.recovered || 0,
    purchases: bought.v || 0,
    supplierPaid: pay.supplierPaid || 0,
    drawings: taken.v || 0,
    salesBills: bills.sales || 0,
    opdVisits: bills.opd || 0,
    expenseByCat: pl.expenses,
  };
}

/** Month-by-month summaries for the last `months` months up to `to` (YYYY-MM-DD). */
function monthlySeries(db, { to, months = 12, business } = {}) {
  months = Math.max(1, Math.min(36, Math.trunc(Number(months)) || 12));
  const end = to || new Date().toISOString().slice(0, 10);
  let y = Number(end.slice(0, 4)),
    m = Number(end.slice(5, 7));
  const out = [];
  for (let i = 0; i < months; i++) {
    const mm = String(m).padStart(2, '0');
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    out.unshift({
      month: `${y}-${mm}`,
      ...periodSummary(db, {
        from: `${y}-${mm}-01`,
        to: i === 0 ? end : `${y}-${mm}-${last}`,
        business,
      }),
    });
    if (--m === 0) {
      m = 12;
      y--;
    }
  }
  return out;
}

/**
 * Ageing of what customers owe us (side 'ar') or what we owe suppliers (side 'ap').
 * Money received is set against the oldest bills first (first in, first out), so what is
 * left unpaid is the newest part of the account. A reversed entry and its reversal both
 * drop out. Returns one row per party with a balance, oldest debt first.
 */
const AGE_BUCKETS = [
  [0, 30, 'd0_30'],
  [31, 60, 'd31_60'],
  [61, 90, 'd61_90'],
  [91, Infinity, 'd90_plus'],
];
function ageing(db, { side = 'ar', business, asOf } = {}) {
  const until = endOf(asOf || '9999-12-31');
  const ref = asOf ? new Date(`${asOf}T00:00:00`) : new Date();
  const rows = db
    .prepare(
      `
    SELECT l.party_id, l.business, substr(l.datetime,1,10) AS day, l.debit, l.credit
    FROM ledger l
    WHERE l.account = ? AND l.party_id IS NOT NULL AND l.datetime <= ? AND (? IS NULL OR l.business = ?)
      AND l.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM ledger r WHERE r.reversed_of = l.id AND r.datetime <= ?)
    ORDER BY l.datetime, l.id`,
    )
    .all(side, until, business || null, business || null, until);
  const byParty = new Map();
  for (const r of rows) {
    if (!byParty.has(r.party_id))
      byParty.set(r.party_id, { owed: [], paid: 0, business: r.business });
    const p = byParty.get(r.party_id);
    // For a customer a debit is a bill; for a supplier a credit is a bill.
    const bill = side === 'ar' ? r.debit - r.credit : r.credit - r.debit;
    if (bill > 0) p.owed.push({ day: r.day, amount: bill });
    else p.paid += -bill;
  }
  const names = new Map(
    db
      .prepare('SELECT id, name, phone, whatsapp FROM parties')
      .all()
      .map((p) => [p.id, p]),
  );
  const out = [];
  for (const [partyId, p] of byParty) {
    let paid = p.paid;
    const open = [];
    for (const b of p.owed) {
      const used = Math.min(paid, b.amount);
      paid -= used;
      if (b.amount - used > 0.004) open.push({ day: b.day, amount: b.amount - used });
    }
    const balance = round2(open.reduce((a, b) => a + b.amount, 0) - paid);
    if (Math.abs(balance) < 0.005) continue;
    const row = {
      party_id: partyId,
      name: names.get(partyId)?.name || '?',
      phone: names.get(partyId)?.whatsapp || names.get(partyId)?.phone || '',
      business: p.business,
      balance,
      oldest: open[0]?.day || null,
      d0_30: 0,
      d31_60: 0,
      d61_90: 0,
      d90_plus: 0,
      advance: balance < 0 ? -balance : 0,
    };
    for (const b of open) {
      const days = Math.floor((ref - new Date(`${b.day}T00:00:00`)) / 864e5);
      const bucket = AGE_BUCKETS.find(([lo, hi]) => days >= lo && days <= hi) || AGE_BUCKETS[0];
      row[bucket[2]] = round2(row[bucket[2]] + b.amount);
    }
    row.daysOldest = row.oldest
      ? Math.floor((ref - new Date(`${row.oldest}T00:00:00`)) / 864e5)
      : 0;
    // The last time money came in (or went out, for a supplier).
    row.lastPaid = db
      .prepare(
        `SELECT max(substr(datetime,1,10)) d FROM ledger l WHERE account = ? AND party_id = ? AND l.datetime <= ? AND l.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM ledger rev WHERE rev.reversed_of = l.id AND rev.datetime <= ?) AND ${side === 'ar' ? 'credit' : 'debit'} > 0 AND ref_table = 'payments'`,
      )
      .get(side, partyId, until, until).d;
    out.push(row);
  }
  return out.sort((a, b) => b.daysOldest - a.daysOldest || b.balance - a.balance);
}

// Money received into the bank, for the accountant: one line per receipt with the bank's
// reference, so it can be ticked against the bank statement. Reversed receipts are left out.
function bankReceipts(db, { from, to, business } = {}) {
  return db
    .prepare(
      `SELECT p.id, p.branch_id, p.direction, substr(p.datetime, 1, 10) AS date, p.business, pa.name AS customer, pa.farm_name AS farm,
      p.amount, p.bank_ref AS ref, p.bank_account AS account, p.note, p.receipt_file IS NOT NULL AS photo, b.name AS branch
    FROM payments p JOIN parties pa ON pa.id = p.party_id LEFT JOIN branches b ON b.id = p.branch_id
    WHERE p.direction = 'in' AND p.payment_method = 'Bank' AND p.reversed_of IS NULL
      AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reversed_of = p.id)
      AND p.datetime BETWEEN @from AND @to AND (@business IS NULL OR p.business = @business)
    ORDER BY p.datetime, p.id`,
    )
    .all({ from: from || '0000-01-01', to: endOf(to || '9999-12-31'), business: business || null })
    .map(({ branch_id, direction, ...r }) => ({
      ...r,
      no: docNo('payments', { id: r.id, branch_id, direction }),
    }));
}

/**
 * Day summary for the counter, available only once the money has been counted that day
 * (so the count itself stays blind). For each money method: what was there at the start of
 * the day, what came in and went out up to the count, what should be there, what was counted.
 * One drawer for both businesses, as in the count itself.
 */
function daySummary(db, branchId, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) throw new Error('Pick a day');
  const counts = db
    .prepare(
      `SELECT payment_method AS method, datetime, counted, expected FROM cash_counts
      WHERE branch_id = ? AND substr(datetime, 1, 10) = ? ORDER BY id`,
    )
    .all(branchId, day);
  if (!counts.length) throw new Error('Count the money first: the summary opens after the count');
  // The latest count of each method is the one that stands.
  const latest = new Map();
  for (const c of counts) latest.set(c.method, c);

  const dayStart = `${day} 00:00:00`;
  const balanceBefore = db.prepare(
    `SELECT round(coalesce(sum(debit) - sum(credit), 0), 2) AS bal FROM ledger
    WHERE account = ? AND branch_id = ? AND datetime < ?`,
  );
  const movesUntil = db.prepare(
    `SELECT round(coalesce(sum(debit), 0), 2) AS inn, round(coalesce(sum(credit), 0), 2) AS out
    FROM ledger WHERE account = ? AND branch_id = ? AND datetime >= ? AND datetime <= ?`,
  );
  const methods = [...latest.values()].map((c) => {
    const account = `money:${c.method}`;
    const opening = balanceBefore.get(account, branchId, dayStart).bal;
    const { inn, out } = movesUntil.get(account, branchId, dayStart, c.datetime);
    return {
      method: c.method,
      countedAt: c.datetime.slice(11, 16),
      opening,
      in: inn,
      out,
      expected: round2(c.expected),
      counted: round2(c.counted),
      difference: round2(c.counted - c.expected),
    };
  });

  // Money entries made after the last count are not in the comparison; say how many.
  const lastCount = counts[counts.length - 1].datetime;
  const after = db
    .prepare(
      `SELECT count(DISTINCT ref_table || ':' || ref_id) AS n FROM ledger
      WHERE account LIKE 'money:%' AND branch_id = ? AND datetime > ? AND datetime <= ?`,
    )
    .get(branchId, lastCount, `${day} 23:59:59`).n;

  return {
    day,
    countedAt: lastCount.slice(11, 16),
    counts: counts.length,
    methods,
    entriesAfterCount: after,
    lateCorrections: lateCorrections(db, branchId, day),
  };
}

module.exports = {
  overCreditLimit,
  daySummary,
  lateCorrections,
  clockCheck,
  dataHealth,
  priceChanges,
  bankReceipts,
  accountBalances,
  trialBalance,
  balanceSheet,
  profitAndLoss,
  partyBalances,
  partyLedger,
  productLedger,
  exceptions,
  periodSummary,
  monthlySeries,
  ageing,
  AGE_BUCKETS,
};
