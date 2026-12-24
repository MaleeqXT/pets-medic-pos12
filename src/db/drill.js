// "Where does this number come from?" — the audit trail behind every figure on the owner side.
//
// Every amount the app shows is a sum of ledger rows, and every ledger row points at the record
// that made it (ref_table, ref_id). So any figure can be traced the same way:
//   trace()   the records behind a figure (ledger rows for some accounts, grouped by record)
//   lines()   the product lines behind sales figures (by product, supplier range, customer)
//   parties() who makes up a customer or supplier balance on a date
//   statement() one party's account, line by line, with the running balance
//   entry()   one record in full: its lines, its double-entry postings, who made it and when,
//             and its reversal if any
//   dayBook() everything that happened on one day, branch by branch
// They read this PC's books and every branch file brought in (branches.js). Nothing is written.

const branches = require('./branches');
const { docNumbers, docNo, KINDS, parse, matches, oldNo } = require('../docnumbers');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const endOf = (to) => (to && to.length === 10 ? `${to} 23:59:59.999` : to);
const TABLES = [
  'sales',
  'opd',
  'expenses',
  'payments',
  'purchases',
  'vouchers',
  'opening_entries',
  'sale_returns',
  'purchase_returns',
  'adjustments',
  'stock_transfers',
  'staff_advances',
  'salary_payments',
];
// a branch file from an older app has no staff tables
const hasTable = (src, t) =>
  !!src.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const NAMES = {
  sales: 'Sale',
  opd: 'OPD visit',
  expenses: 'Expense',
  payments: 'Payment',
  purchases: 'Purchase order',
  vouchers: 'Voucher',
  opening_entries: 'Opening',
  sale_returns: 'Sale return',
  purchase_returns: 'Purchase return',
  adjustments: 'Stock adjustment',
  stock_transfers: 'Stock transfer',
  staff_advances: 'Salary advance',
  salary_payments: 'Salary paid',
};

// Paperwork: no reversal. Only stock received has postings (the goods go into stock at once).
const PAPERS = {
  orders: `SELECT p.name AS product, p.unit, l.qty, l.price, 0 AS discount, round(l.qty * l.price, 2) AS amount
    FROM order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = ?`,
  stock_receipts: `SELECT p.name AS product, p.unit, l.qty, 0 AS price, 0 AS discount, 0 AS amount
    FROM stock_receipt_lines l JOIN products p ON p.id = l.product_id WHERE l.receipt_id = ?`,
};
const paperName = (table, x) =>
  table === 'stock_receipts'
    ? 'Stock received'
    : x.kind === 'purchase'
      ? 'Order to supplier'
      : 'Customer order';

// One PC has one drawer with the money of both businesses in it: its count belongs to the business of
// that PC and is not shown on the other one's pages.
const ownDrawer = (s, business) => {
  const home = s.db.prepare('SELECT business FROM branches WHERE code = ?').pluck().get(s.code);
  return !business || !home || home === business;
};

// loose: a Khosa Traders PC set to a clinic counts as that clinic (branches.isBranch)
function sourceList(db, dir, only, loose = false) {
  return (fn) =>
    branches.withSources(db, dir, (sources) =>
      fn(
        sources
          .filter((s) => !only || (loose ? branches.isBranch(db, s, only) : s.info.code === only))
          .map((s) => ({ db: s.db, code: s.info.code, name: s.info.name, self: !!s.self })),
      ),
    );
}

// One line of words for a record, as the books would describe it.
function describe(src, table, id) {
  const q = (sql) => src.prepare(sql).get(id) || {};
  const party = (pid) =>
    pid ? (src.prepare('SELECT name FROM parties WHERE id = ?').get(pid) || {}).name : null;
  if (!TABLES.includes(table) && !PAPERS[table])
    return { no: `#${id}`, what: `${table} #${id}`, party: null };
  const x = q(`SELECT * FROM ${table} WHERE id = ?`);
  const noOf = docNumbers(src);
  const no = noOf(table, id);
  if (PAPERS[table]) {
    const state =
      {
        approved: 'purchase price entered',
        pending: 'in stock, purchase price not entered',
        rejected: 'taken out of stock',
      }[x.status] || x.status;
    return {
      no,
      what: [`${paperName(table, x)} ${no}`, state, x.bill_no && `bill ${x.bill_no}`, x.note]
        .filter(Boolean)
        .join(' · '),
      party: party(x.party_id ?? x.supplier_id),
      reversal: false,
    };
  }
  let what = `${NAMES[table]} ${no}`,
    p = null;
  switch (table) {
    case 'sales': {
      p = party(x.customer_id) || 'Walk-in';
      const n = src.prepare('SELECT count(*) n FROM sale_lines WHERE sale_id = ?').get(id).n;
      const first = src
        .prepare(
          'SELECT p.name FROM sale_lines l JOIN products p ON p.id = l.product_id WHERE l.sale_id = ? ORDER BY l.id LIMIT 1',
        )
        .get(id);
      what += ` · ${x.payment_method}${first ? ` · ${first.name}${n > 1 ? ` +${n - 1}` : ''}` : ''}`;
      break;
    }
    case 'opd':
      p = party(x.customer_id) || null;
      what += ` · ${[x.patient, x.service_name, x.doctor].filter(Boolean).join(' · ')} · ${x.payment_method}`;
      break;
    case 'expenses':
      p = party(x.supplier_id);
      what += ` · ${x.category}${x.note ? ' · ' + x.note : ''}`;
      break;
    case 'payments':
      p = party(x.party_id);
      what = `${x.direction === 'in' ? 'Recovery' : 'Paid to supplier'} ${no} · ${x.payment_method}${x.discount ? ` · discount ${x.discount}` : ''}${x.bank_ref ? ' · ref ' + x.bank_ref : ''}${x.note ? ' · ' + x.note : ''}`;
      break;
    case 'purchases':
      p = party(x.supplier_id);
      what += x.note ? ` · ${x.note}` : '';
      break;
    case 'vouchers':
      what = `${{ cashout: 'Cash out', transfer: 'Transfer', income: 'Other income', journal: 'Journal' }[x.kind] || 'Voucher'} ${no}${x.destination ? ' → ' + x.destination : ''}${x.taken_by ? ' · ' + x.taken_by : ''}${x.note ? ' · ' + x.note : ''}`;
      break;
    case 'opening_entries':
      p = party(x.party_id);
      what = `Opening ${x.kind} ${no}${x.payment_method ? ' · ' + x.payment_method : ''}${
        x.product_id
          ? ' · ' +
            (src.prepare('SELECT name FROM products WHERE id = ?').get(x.product_id) || {}).name
          : ''
      }${x.note ? ' · ' + x.note : ''}`;
      break;
    case 'sale_returns':
      p = party(x.customer_id) || 'Walk-in';
      what += ` · of sale ${noOf('sales', x.sale_id)}${x.note ? ' · ' + x.note : ''}`;
      break;
    case 'purchase_returns':
      p = party(x.supplier_id);
      what += ` · of purchase ${noOf('purchases', x.purchase_id)}${x.note ? ' · ' + x.note : ''}`;
      break;
    case 'adjustments':
      what += ` · ${(src.prepare('SELECT name FROM products WHERE id = ?').get(x.product_id) || {}).name || ''} ${x.qty_delta > 0 ? '+' : ''}${x.qty_delta}${x.note ? ' · ' + x.note : ''}`;
      break;
    case 'staff_advances':
    case 'salary_payments': {
      const s = src.prepare('SELECT name FROM staff WHERE id = ?').get(x.staff_id);
      p = s ? s.name : null;
      what += table === 'salary_payments' ? ` · ${x.month}` : '';
      what += ` · ${x.payment_method}${x.note ? ' · ' + x.note : ''}`;
      break;
    }
    default:
      what += x.note ? ` · ${x.note}` : '';
  }
  if (x.reversed_of) what = `REVERSAL of ${noOf(table, x.reversed_of)} · ${what}`;
  else if (src.prepare(`SELECT 1 FROM ${table} WHERE reversed_of = ?`).get(id))
    what += ' · (reversed)';
  return { no, what, party: p, reversal: !!x.reversed_of };
}

// Account filter: exact names, or a prefix ending in "*".
function accountSql(accounts) {
  const parts = accounts.map((a, i) =>
    a.endsWith('*') ? `l.account LIKE @a${i}` : `l.account = @a${i}`,
  );
  const params = Object.fromEntries(
    accounts.map((a, i) => [`a${i}`, a.endsWith('*') ? a.slice(0, -1) + '%' : a]),
  );
  return { sql: `(${parts.join(' OR ')})`, params };
}

/**
 * The records behind a ledger figure.
 * spec: { business?, from?, to, accounts: [...], sign: 'cr'|'dr', refTables?: [...],
 *         party?: name, source?: code, limit? }
 * sign 'cr' = credit − debit (income, payables); 'dr' = debit − credit (money, costs, receivables).
 */
function trace(db, dir, spec) {
  const acc = accountSql(spec.accounts || []);
  const amount = spec.sign === 'cr' ? 'l.credit - l.debit' : 'l.debit - l.credit';
  return sourceList(
    db,
    dir,
    spec.source,
    true,
  )((srcs) => {
    let rows = [];
    for (const s of srcs) {
      const P = {
        ...acc.params,
        branch_id: Number(spec.branch_id) || null,
        from: spec.from || '0000-00-00',
        to: endOf(spec.to || '9999-12-31'),
        business: spec.business || null,
        party: spec.party ? spec.party.toUpperCase() : null,
      };
      const refs = spec.refTables && spec.refTables.length ? spec.refTables : null;
      const got = s.db
        .prepare(
          `SELECT l.ref_table AS t, l.ref_id AS id, min(l.datetime) AS datetime,
            round(sum(${amount}), 2) AS amount, group_concat(DISTINCT l.account) AS accounts
          FROM ledger l LEFT JOIN parties c ON c.id = l.party_id
          WHERE ${acc.sql} AND (@branch_id IS NULL OR l.branch_id = @branch_id) AND l.datetime BETWEEN @from AND @to
            AND (@business IS NULL OR l.business = @business)
            AND (@party IS NULL OR upper(c.name) = @party)
            ${refs ? `AND l.ref_table IN (${refs.map((r) => `'${r.replace(/'/g, '')}'`).join(',')})` : ''}
            ${spec.direction === 'in' || spec.direction === 'out' ? `AND l.ref_table = 'payments' AND EXISTS (SELECT 1 FROM payments y WHERE y.id = l.ref_id AND y.direction = '${spec.direction}')` : ''}
          GROUP BY l.ref_table, l.ref_id HAVING abs(sum(${amount})) >= 0.005
          ORDER BY datetime, l.ref_id`,
        )
        .all(P);
      for (const g of got)
        rows.push({
          src: s.code,
          srcName: s.name,
          datetime: g.datetime,
          table: g.t,
          id: g.id,
          accounts: g.accounts,
          amount: g.amount,
          ...describe(s.db, g.t, g.id),
        });
    }
    rows.sort((a, b) => (a.datetime < b.datetime ? -1 : a.datetime > b.datetime ? 1 : 0));
    if (spec.reversals) rows = rows.filter((r) => r.reversal || /(reversed)/.test(r.what));
    const total = r2(rows.reduce((t, r) => t + r.amount, 0));
    const limit = spec.limit || 5000;
    return { rows: rows.slice(0, limit), count: rows.length, total, cut: rows.length > limit };
  });
}

/**
 * Product lines behind sales: spec { business, from, to, product?, company?, customer?, source?, withCost }
 * Sales, OPD medicines and sale returns (negative), net of reversals (they are lines too).
 */
function lines(db, dir, spec) {
  return sourceList(
    db,
    dir,
    spec.source,
    true,
  )((srcs) => {
    const rows = [];
    for (const s of srcs) {
      const noOf = docNumbers(s.db);
      const P = {
        from: spec.from || '0000-00-00',
        to: endOf(spec.to || '9999-12-31'),
        business: spec.business || null,
        product: spec.product ? spec.product.toUpperCase() : null,
        company: spec.company || null,
        customer: spec.customer ? spec.customer.toUpperCase() : null,
        noCost: spec.noCost ? 1 : 0,
      };
      const filt = `(@business IS NULL OR x.business = @business)
        AND (@product IS NULL OR upper(p.name) = @product)
        AND (@company IS NULL OR coalesce(nullif(trim(p.company), ''), 'Other') = @company)
        AND (@customer IS NULL OR upper(coalesce(c.name, 'Walk-in')) = @customer)
        AND x.datetime BETWEEN @from AND @to
        AND (@noCost = 0 OR (l.cost_at_sale = 0 AND p.is_service = 0))`;
      const got = s.db
        .prepare(
          `SELECT 'sales' AS t, x.id, x.datetime, coalesce(c.name, 'Walk-in') AS customer, p.name AS product,
              coalesce(nullif(trim(p.company), ''), 'Other') AS company, p.unit, l.qty, l.unit_price AS price,
              l.discount, l.line_total AS amount, l.cost_at_sale AS cost, x.reversed_of AS rev
            FROM sale_lines l JOIN sales x ON x.id = l.sale_id JOIN products p ON p.id = l.product_id
            LEFT JOIN parties c ON c.id = x.customer_id WHERE ${filt}
          UNION ALL
          SELECT 'opd', x.id, x.datetime, coalesce(c.name, 'Walk-in'), p.name,
              coalesce(nullif(trim(p.company), ''), 'Other'), p.unit, l.qty, l.unit_price, 0, l.line_total, l.cost_at_sale, x.reversed_of
            FROM opd_lines l JOIN opd x ON x.id = l.opd_id JOIN products p ON p.id = l.product_id
            LEFT JOIN parties c ON c.id = x.customer_id WHERE ${filt}
          UNION ALL
          SELECT 'sale_returns', x.id, x.datetime, coalesce(c.name, 'Walk-in'), p.name,
              coalesce(nullif(trim(p.company), ''), 'Other'), p.unit, -l.qty, l.unit_price, 0, -l.line_total, l.cost_at_sale, x.reversed_of
            FROM sale_return_lines l JOIN sale_returns x ON x.id = l.return_id JOIN products p ON p.id = l.product_id
            LEFT JOIN parties c ON c.id = x.customer_id WHERE ${filt}
          ORDER BY 3`,
        )
        .all(P);
      for (const g of got)
        rows.push({
          src: s.code,
          srcName: s.name,
          table: g.t,
          id: g.id,
          no: noOf(g.t, g.id),
          datetime: g.datetime,
          customer: g.customer,
          product: g.product,
          company: g.company,
          unit: g.unit,
          qty: g.qty,
          price: g.price,
          discount: g.discount,
          amount: g.amount,
          ...(spec.withCost ? { cost: r2(g.qty * g.cost) } : {}),
          reversal: !!g.rev,
        });
    }
    rows.sort((a, b) => (a.datetime < b.datetime ? -1 : 1));
    return {
      rows,
      count: rows.length,
      total: r2(rows.reduce((t, r) => t + r.amount, 0)),
      qty: r2(rows.reduce((t, r) => t + r.qty, 0)),
      cost: spec.withCost ? r2(rows.reduce((t, r) => t + r.cost, 0)) : undefined,
    };
  });
}

// Who makes up the customers' (ar) or suppliers' (ap) balance on a date.
function parties(db, dir, { business, side = 'ar', to, source } = {}) {
  return sourceList(
    db,
    dir,
    source,
    true,
  )((srcs) => {
    const rows = [];
    for (const s of srcs) {
      const got = s.db
        .prepare(
          `SELECT c.id, c.name, c.phone, round(sum(${side === 'ar' ? 'l.debit - l.credit' : 'l.credit - l.debit'}), 2) AS balance,
              max(l.datetime) AS last
            FROM ledger l JOIN parties c ON c.id = l.party_id
            WHERE l.account = @side AND l.datetime <= @to AND (@business IS NULL OR l.business = @business)
            GROUP BY c.id HAVING abs(balance) >= 0.5 ORDER BY balance DESC`,
        )
        .all({ side, to: endOf(to || '9999-12-31'), business: business || null });
      for (const g of got) rows.push({ src: s.code, srcName: s.name, ...g });
    }
    rows.sort((a, b) => b.balance - a.balance);
    return { rows, total: r2(rows.reduce((t, r) => t + r.balance, 0)) };
  });
}

// One party's account, with the balance brought forward and a running balance.
function statement(db, dir, { source, party_id, from, to }) {
  return sourceList(
    db,
    dir,
    source,
  )((srcs) => {
    const s = srcs[0];
    if (!s) throw new Error('That branch file is not here any more');
    const p = s.db.prepare('SELECT * FROM parties WHERE id = ?').get(party_id);
    if (!p) throw new Error('No such customer or supplier');
    const side = p.type === 'supplier' ? 'ap' : 'ar';
    const sign = side === 'ar' ? 'l.debit - l.credit' : 'l.credit - l.debit';
    const P = { id: party_id, from: from || '0000-00-00', to: endOf(to || '9999-12-31') };
    const open = s.db
      .prepare(
        `SELECT round(coalesce(sum(${sign}), 0), 2) v FROM ledger l WHERE l.party_id = @id AND l.account IN ('ar','ap') AND l.datetime < @from`,
      )
      .get(P).v;
    const got = s.db
      .prepare(
        `SELECT l.ref_table AS t, l.ref_id AS id, min(l.datetime) AS datetime, round(sum(${sign}), 2) AS amount
        FROM ledger l WHERE l.party_id = @id AND l.account IN ('ar','ap') AND l.datetime BETWEEN @from AND @to
        GROUP BY l.ref_table, l.ref_id ORDER BY datetime, l.ref_id`,
      )
      .all(P);
    let bal = open;
    const rows = got.map((g) => {
      bal = r2(bal + g.amount);
      return {
        src: s.code,
        table: g.t,
        id: g.id,
        datetime: g.datetime,
        amount: g.amount,
        balance: bal,
        ...describe(s.db, g.t, g.id),
      };
    });
    return {
      party: { id: p.id, name: p.name, type: p.type, phone: p.phone, business: p.business },
      side,
      src: s.code,
      srcName: s.name,
      opening: open,
      closing: bal,
      rows,
    };
  });
}

// One record in full.
function entry(db, dir, { source, table, id }, { withCost = true } = {}) {
  if (!TABLES.includes(table) && !PAPERS[table] && table !== 'cash_counts')
    throw new Error('Unknown record');
  return sourceList(
    db,
    dir,
    source,
  )((srcs) => {
    const s = srcs[0];
    if (!s) throw new Error('That branch file is not here any more');
    const rec = s.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!rec) throw new Error(`${NAMES[table] || 'Record'} ${id} is not in ${s.name}'s books`);
    const user = rec.user_id
      ? (s.db.prepare('SELECT name FROM users WHERE id = ?').get(rec.user_id) || {}).name
      : null;
    const pid = rec.customer_id || rec.party_id || rec.supplier_id;
    const party = pid
      ? s.db.prepare('SELECT id, name, type FROM parties WHERE id = ?').get(pid)
      : null;
    const lineSql = {
      sales: `SELECT p.name AS product, p.unit, l.qty, l.unit_price AS price, l.discount, l.line_total AS amount, l.cost_at_sale AS cost FROM sale_lines l JOIN products p ON p.id = l.product_id WHERE l.sale_id = ?`,
      opd: `SELECT p.name AS product, p.unit, l.qty, l.unit_price AS price, 0 AS discount, l.line_total AS amount, l.cost_at_sale AS cost FROM opd_lines l JOIN products p ON p.id = l.product_id WHERE l.opd_id = ?`,
      purchases: `SELECT p.name AS product, p.unit, l.qty, l.unit_cost AS price, 0 AS discount, round(l.qty * l.unit_cost, 2) AS amount, l.unit_cost AS cost FROM purchase_lines l JOIN products p ON p.id = l.product_id WHERE l.purchase_id = ?`,
      sale_returns: `SELECT p.name AS product, p.unit, l.qty, l.unit_price AS price, 0 AS discount, l.line_total AS amount, l.cost_at_sale AS cost FROM sale_return_lines l JOIN products p ON p.id = l.product_id WHERE l.return_id = ?`,
      purchase_returns: `SELECT p.name AS product, p.unit, l.qty, l.unit_cost AS price, 0 AS discount, round(l.qty * l.unit_cost, 2) AS amount, l.unit_cost AS cost FROM purchase_return_lines l JOIN products p ON p.id = l.product_id WHERE l.return_id = ?`,
      ...PAPERS,
    }[table];
    const plain = table === 'cash_counts' || PAPERS[table]; // nothing posted
    let items = [];
    if (lineSql)
      try {
        items = s.db.prepare(lineSql).all(id);
      } catch {
        items = [];
      }
    if (!withCost) items = items.map(({ cost, ...l }) => l);
    if (table === 'opd' && rec.services)
      try {
        for (const sv of JSON.parse(rec.services))
          items.unshift({
            product: sv.name,
            unit: 'service',
            qty: 1,
            price: sv.fee,
            discount: 0,
            amount: sv.fee,
          });
      } catch {
        /* old visit without the services list */
      }
    const ledger =
      plain && table !== 'stock_receipts'
        ? []
        : s.db
            .prepare(
              `SELECT l.datetime, l.account, l.debit, l.credit, l.business, c.name AS party, l.note
              FROM ledger l LEFT JOIN parties c ON c.id = l.party_id WHERE l.ref_table = ? AND l.ref_id = ? ORDER BY l.id`,
            )
            .all(table, id)
            .filter((l) => withCost || !/^(cogs|inventory|stock_received)$/.test(l.account));
    const rev = plain
      ? null
      : s.db.prepare(`SELECT id, datetime, note FROM ${table} WHERE reversed_of = ?`).get(id);
    const no = docNo(table, rec);
    const { what } =
      table === 'cash_counts' ? { what: `Cash count ${no}` } : describe(s.db, table, id);
    return {
      src: s.code,
      srcName: s.name,
      table,
      title: PAPERS[table] ? paperName(table, rec) : NAMES[table] || table,
      no,
      reversesNo: rec.reversed_of ? docNumbers(s.db)(table, rec.reversed_of) : null,
      what,
      record: rec,
      user,
      party,
      items,
      ledger,
      reversedBy: rev ? { ...rev, no: docNumbers(s.db)(table, rev.id) } : null,
      day: (rec.datetime || rec.created_at || '').slice(0, 10),
    };
  });
}

// Who entered a record (the person's login name; "Counter" when staff logins are off).
const userName = (src, id) =>
  id == null
    ? null
    : (src.prepare('SELECT name FROM users WHERE id = ?').get(id) || {}).name || null;

// Everything on one day, branch by branch.
// The local cash book uses postings, including payroll, journal lines and both legs of transfers.
function cashBook(db, { from, to, business }) {
  const p = { from, to: endOf(to), business: business || null };
  const where = "account LIKE 'money:%' AND (@business IS NULL OR business = @business)";
  const opening = db
    .prepare(
      `SELECT substr(account,7) method, round(sum(debit-credit),2) balance
    FROM ledger WHERE ${where} AND datetime < @from GROUP BY account`,
    )
    .all(p);
  const rows = db
    .prepare(
      `SELECT datetime, ref_table AS "table", ref_id AS id,
    substr(account,7) method, debit, credit FROM ledger
    WHERE ${where} AND datetime BETWEEN @from AND @to ORDER BY datetime, ledger.id`,
    )
    .all(p);
  const details = new Map();
  for (const row of rows) {
    const key = row.table + ':' + row.id;
    if (!details.has(key)) details.set(key, describe(db, row.table, row.id));
    Object.assign(row, details.get(key));
  }
  return { opening, rows };
}

// What came back later from a sale, in words: the sheet of the day it was sold shows it.
function returnedLater(src, saleId) {
  if (!hasTable(src, 'sale_returns')) return '';
  return src
    .prepare(
      `SELECT p.name, l.qty, l.line_total AS amount, substr(r.datetime, 1, 10) AS day
        FROM sale_returns r JOIN sale_return_lines l ON l.return_id = r.id JOIN products p ON p.id = l.product_id
        WHERE r.sale_id = ? AND r.reversed_of IS NULL
          AND NOT EXISTS (SELECT 1 FROM sale_returns z WHERE z.reversed_of = r.id) ORDER BY r.id, l.id`,
    )
    .all(saleId)
    .map(
      (x) =>
        `${x.name} × ${r2(x.qty)} returned on ${x.day.split('-').reverse().join('/')} (Rs ${r2(x.amount).toLocaleString('en-PK')})`,
    )
    .join('; ');
}

function dayBook(db, dir, spec) {
  if (spec.view === 'cash') return cashBook(db, spec);
  const { day, business } = spec;
  return sourceList(
    db,
    dir,
  )((srcs) =>
    srcs.map((s) => {
      const P = { from: day, to: `${day} 23:59:59.999`, business: business || null };
      const recs = [];
      for (const t of TABLES) {
        const amt = {
          sales: 'total',
          opd: 'amount',
          expenses: 'amount',
          payments: 'amount',
          purchases: 'total',
          vouchers: 'amount',
          opening_entries: 'amount',
          sale_returns: 'total',
          purchase_returns: 'total',
          adjustments: 'qty_delta * cost',
          stock_transfers: 'total',
          staff_advances: 'amount',
          salary_payments: 'gross',
        }[t];
        if (!hasTable(s.db, t)) continue;
        const got = s.db
          .prepare(
            `SELECT id, datetime, created_at, user_id, ${amt} AS amount FROM ${t}
            WHERE datetime BETWEEN @from AND @to AND (@business IS NULL OR business = @business ${t === 'vouchers' ? 'OR to_business = @business' : ''}) ORDER BY datetime, id`,
          )
          .all(P);
        for (const g of got)
          recs.push({
            table: t,
            id: g.id,
            datetime: g.datetime,
            entered: g.created_at,
            amount: r2(g.amount),
            who: userName(s.db, g.user_id),
            ...describe(s.db, t, g.id),
            returned: t === 'sales' ? returnedLater(s.db, g.id) : '',
          });
      }
      recs.sort((a, b) => a.datetime.localeCompare(b.datetime));
      const money = s.db
        .prepare(
          `SELECT substr(account, 7) AS method, round(sum(debit), 2) AS inn, round(sum(credit), 2) AS out
          FROM ledger WHERE account LIKE 'money:%' AND datetime BETWEEN @from AND @to
            AND (@business IS NULL OR business = @business) GROUP BY account`,
        )
        .all(P);
      const before = s.db
        .prepare(
          `SELECT substr(account, 7) AS method, round(sum(debit - credit), 2) AS bal FROM ledger
          WHERE account LIKE 'money:%' AND datetime < @from AND (@business IS NULL OR business = @business) GROUP BY account`,
        )
        .all(P);
      const counts = s.db
        .prepare(
          `SELECT id, datetime, payment_method AS method, counted, expected, note FROM cash_counts WHERE datetime BETWEEN @from AND @to ORDER BY datetime, id`,
        )
        .all(P)
        .filter(() => ownDrawer(s, P.business));
      const close = s.db
        .prepare(
          `SELECT action, created_at, note FROM day_closes WHERE day = ? ORDER BY id DESC LIMIT 1`,
        )
        .get(day);
      const sumOf = (t, f = () => true) =>
        r2(recs.filter((r) => r.table === t && f(r)).reduce((a, r) => a + r.amount, 0));
      return {
        src: s.code,
        srcName: s.name,
        self: s.self,
        records: recs,
        products: soldProducts(s.db, P), // what was sold, product by product
        totals: {
          sales: sumOf('sales'),
          purchases: sumOf('purchases'),
          purchaseReturns: sumOf('purchase_returns'),
          opd: sumOf('opd'),
          expenses: sumOf('expenses'),
          returns: sumOf('sale_returns'),
          recovered: r2(
            s.db
              .prepare(
                `SELECT coalesce(sum(amount),0) v FROM payments WHERE direction='in' AND datetime BETWEEN @from AND @to AND (@business IS NULL OR business = @business)`,
              )
              .get(P).v,
          ),
          supplierPaid: r2(
            s.db
              .prepare(
                `SELECT coalesce(sum(amount),0) v FROM payments WHERE direction='out' AND datetime BETWEEN @from AND @to AND (@business IS NULL OR business = @business)`,
              )
              .get(P).v,
          ),
        },
        // Every money method with a balance or a movement: start + in − out = end.
        money: [
          ...new Set(
            [...before.filter((b) => Math.abs(b.bal) >= 0.005), ...money, ...counts].map(
              (m) => m.method,
            ),
          ),
        ].map((method) => {
          const m = money.find((x) => x.method === method) || { inn: 0, out: 0 };
          const start = (before.find((b) => b.method === method) || {}).bal || 0;
          return { method, inn: m.inn, out: m.out, start, end: r2(start + m.inn - m.out) };
        }),
        counts,
        closed: close ? close.action === 'close' : false,
        closeNote: close || null,
      };
    }),
  );
}

// Day-end of one day for each branch whose books are here (this PC + branch copies), or one
// branch (`branch` = its code). Same figures as the old this-PC Day-end: sales and returns at
// their total (reversals carry their own minus), OPD at its amount, expense records, money
// collected = paid on every bill / visit not on credit, profit from that branch's ledger.
// Every branch of the business is listed (owner 2026-12-16), also one whose books have not come
// in yet: that one has `noBooks: true` and zeros.
function dayEnd(db, dir, { day, business, branch }) {
  const found = dayEndOf(db, dir, { day, business, branch });
  const all = db
    .prepare(
      'SELECT code, name, business FROM branches WHERE (@b IS NULL OR business = @b) ORDER BY id',
    )
    .all({ b: business || null })
    .filter((b) => branches.maySee(dir, db, b.code));
  // a business with a single site whose entries are kept on another branch's PC has its books here
  const kept = all.length === 1 && found.length > 0;
  for (const b of all)
    if (!kept && !found.some((x) => x.src === b.code) && (!branch || branch === b.code))
      found.push({
        src: b.code,
        srcName: b.name,
        self: false,
        noBooks: true,
        retail: 0,
        opd: 0,
        expenses: 0,
        revenue: 0,
        otherIncome: 0,
        grossProfit: 0,
        netProfit: 0,
        cash: 0,
        payBy: {},
        products: [],
        sales: [],
        opdList: [],
        expenseList: [],
        counts: [],
        closed: false,
      });
  const order = all.map((b) => b.code);
  const at = (c) => (order.includes(c) ? order.indexOf(c) : order.length);
  return found.sort((a, b) => at(a.src) - at(b.src));
}
// What each product sold (owner, 2026-12-23): bills and OPD medicines, returns and reversals taken
// out, a discount on the whole bill shared over its lines. P = { from, to, business }.
function soldProducts(sdb, P) {
  const when = 'x.datetime BETWEEN @from AND @to AND (@business IS NULL OR x.business = @business)';
  const rows = sdb
    .prepare(
      `SELECT p.name, p.unit, coalesce(p.category, '') AS category, round(sum(g.qty), 3) AS qty, round(sum(g.back), 3) AS returned,
          round(sum(g.amount), 2) AS amount
        FROM (
          SELECT l.product_id, l.qty, 0 AS back,
              l.line_total * CASE WHEN x.subtotal <> 0 THEN x.total / x.subtotal ELSE 1 END AS amount
            FROM sale_lines l JOIN sales x ON x.id = l.sale_id WHERE ${when}
          UNION ALL
          SELECT l.product_id, l.qty, 0, l.line_total
            FROM opd_lines l JOIN opd x ON x.id = l.opd_id WHERE ${when}
          ${
            hasTable(sdb, 'sale_returns')
              ? `UNION ALL
          SELECT l.product_id, -l.qty, l.qty, -l.line_total
            FROM sale_return_lines l JOIN sale_returns x ON x.id = l.return_id WHERE ${when}`
              : ''
          }
        ) g JOIN products p ON p.id = g.product_id
        GROUP BY p.name, p.unit, category
        HAVING abs(sum(g.qty)) > 0.0005 OR abs(sum(g.amount)) > 0.005 OR sum(g.back) > 0.0005
        ORDER BY sum(g.amount) DESC, p.name`,
    )
    .all(P);
  // consultation, vaccination…: with them the list adds up to the sales and OPD of the period
  const services = sdb
    .prepare(
      `SELECT json_extract(j.value, '$.name') AS name, 'SERVICE' AS unit, 'OPD services' AS category,
          sum(CASE WHEN x.reversed_of IS NULL THEN 1 ELSE -1 END) AS qty, 0 AS returned,
          round(sum(json_extract(j.value, '$.fee') * CASE WHEN x.reversed_of IS NULL THEN 1 ELSE -1 END), 2) AS amount
        FROM opd x, json_each(CASE WHEN json_valid(x.services) THEN x.services ELSE '[]' END) j
        WHERE ${when}
        GROUP BY 1 HAVING sum(CASE WHEN x.reversed_of IS NULL THEN 1 ELSE -1 END) <> 0
        ORDER BY 6 DESC, 1`,
    )
    .all(P);
  return [...rows, ...services];
}
/** What was sold between two dates, of one branch or of all: the products of each, by branch. */
function soldBetween(db, dir, { from, to, business, branch } = {}) {
  if (!['pets_medic', 'khosa_traders'].includes(business)) throw new Error('Pick the business');
  for (const d of [from, to])
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) throw new Error('Pick both dates');
  if (from > to) throw new Error('The From date is after the To date');
  return branches.withSources(db, dir, (all) =>
    all
      .filter((s) => !branch || s.info.code === branch)
      .flatMap((s) =>
        branches
          .remember(s, `sold|${business}|${from}|${to}`, () =>
            soldProducts(s.db, { from, to: `${to} 23:59:59.999`, business }),
          )
          .map((x) => ({ ...x, branch: s.info.name })),
      ),
  );
}
function dayEndOf(db, dir, { day, business, branch }) {
  const reports = require('./reports');
  return sourceList(
    db,
    dir,
    branch || null,
    true,
  )((srcs) =>
    srcs
      // A branch of the other business is shown only when this business has entries in its books:
      // one PC may work for both (the owner's PC is Satellite Town and also sells for Khosa Traders).
      .filter((s) => {
        if (!business) return true;
        const b = s.db.prepare('SELECT business FROM branches WHERE code = ?').get(s.code);
        if (!b || !b.business || b.business === business) return true;
        return !!s.db.prepare('SELECT 1 FROM ledger WHERE business = ? LIMIT 1').get(business);
      })
      .map((s) => {
        const P = { from: day, to: `${day} 23:59:59.999`, business: business || null };
        const inDay = `datetime BETWEEN @from AND @to AND (@business IS NULL OR business = @business)`;
        const party = s.db.prepare('SELECT name FROM parties WHERE id = ?');
        const who = (id) => (id ? (party.get(id) || {}).name || null : null);
        const tm = (dt) => String(dt || '').slice(11, 16);
        const sales = s.db
          .prepare(`SELECT * FROM sales WHERE ${inDay} ORDER BY datetime, id`)
          .all(P)
          .map((x) => ({
            table: 'sales',
            id: x.id,
            no: docNo('sales', x),
            time: tm(x.datetime),
            customer: who(x.customer_id),
            mop: x.payment_method,
            total: x.total,
            paid: x.paid,
            note: x.note || '',
            isReversal: x.reversed_of != null,
            isReturn: false,
            returned: returnedLater(s.db, x.id),
          }));
        if (hasTable(s.db, 'sale_returns'))
          for (const x of s.db
            .prepare(`SELECT * FROM sale_returns WHERE ${inDay} ORDER BY datetime, id`)
            .all(P))
            sales.push({
              table: 'sale_returns',
              id: x.id,
              no: docNo('sale_returns', x),
              time: tm(x.datetime),
              customer: who(x.customer_id),
              mop: x.refund_method === 'Account' ? 'Credit' : x.refund_method,
              total: -x.total,
              paid: -x.refund,
              note: x.note || '',
              isReversal: x.reversed_of != null,
              isReturn: true,
            });
        sales.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
        const opd = s.db
          .prepare(`SELECT * FROM opd WHERE ${inDay} ORDER BY datetime, id`)
          .all(P)
          .map((x) => ({
            id: x.id,
            no: docNo('opd', x),
            time: tm(x.datetime),
            patient: x.patient || '',
            doctor: x.doctor || '',
            mop: x.payment_method,
            total: x.amount,
            paid: x.paid,
            isReversal: x.reversed_of != null,
          }));
        const expenses = s.db
          .prepare(`SELECT * FROM expenses WHERE ${inDay} ORDER BY datetime, id`)
          .all(P)
          .map((x) => ({
            id: x.id,
            no: docNo('expenses', x),
            time: tm(x.datetime),
            cat: x.category,
            note: x.note || '',
            mop: x.payment_method,
            amount: x.amount,
            isReversal: x.reversed_of != null,
          }));
        const counts = s.db
          .prepare(
            `SELECT c.id, c.datetime, c.payment_method AS mop, c.counted, c.expected, c.note, u.name AS user
          FROM cash_counts c LEFT JOIN users u ON u.id = c.user_id
          WHERE c.datetime BETWEEN @from AND @to ORDER BY c.id`,
          )
          .all(P)
          .filter(() => ownDrawer(s, P.business))
          .map((c) => ({ ...c, time: tm(c.datetime) }));
        const payBy = {};
        let cash = 0;
        for (const x of [...sales, ...opd]) {
          // only what was paid counts under its method; the rest of the bill is credit
          const paid = x.mop === 'Credit' ? 0 : x.paid;
          if (paid) payBy[x.mop] = r2((payBy[x.mop] || 0) + paid);
          if (r2(x.total - paid)) payBy.Credit = r2((payBy.Credit || 0) + x.total - paid);
          cash += paid;
        }
        const pl = reports.profitAndLoss(s.db, {
          business: business || undefined,
          from: day,
          to: day,
        });
        const sum = (l, f) => r2(l.reduce((a, x) => a + x[f], 0));
        const close = s.db
          .prepare('SELECT action FROM day_closes WHERE day = ? ORDER BY id DESC LIMIT 1')
          .get(day);
        return {
          src: s.code,
          srcName: s.name,
          self: s.self,
          retail: sum(sales, 'total'),
          opd: sum(opd, 'total'),
          expenses: sum(expenses, 'amount'),
          // from the ledger, so the day-end ties to the Profit & loss of that day
          revenue: r2(pl.revenue),
          otherIncome: r2(pl.otherIncome),
          grossProfit: r2(pl.grossProfit),
          netProfit: r2(pl.netProfit),
          cash: r2(cash),
          payBy,
          products: soldProducts(s.db, P),
          sales,
          opdList: opd,
          expenseList: expenses,
          counts,
          closed: close ? close.action === 'close' : false,
        };
      }),
  );
}

// The latest day with an entry (this PC or any branch file): where the owner report opens.
function latestDay(db, dir) {
  return sourceList(
    db,
    dir,
  )((srcs) => {
    let max = null;
    for (const s of srcs) {
      const v = s.db
        .prepare(`SELECT max(datetime) v FROM ledger WHERE ref_table <> 'opening_entries'`)
        .get().v;
      if (v && (!max || v > max)) max = v;
    }
    return max ? max.slice(0, 10) : null;
  });
}

// Sale returns of a period, every branch: what came back, when it was sold, the money given back.
// A return belongs to the day it is made: its money leaves that day's drawer and the day of the
// sale keeps its figures (owner, 2026-12-20). Returns that were reversed are listed but not counted.
function returnsList(db, dir, { from, to, business, branch }) {
  return sourceList(
    db,
    dir,
    branch || null,
    true,
  )((srcs) =>
    srcs
      .flatMap((s) => {
        if (!hasTable(s.db, 'sale_returns')) return [];
        const items = s.db.prepare(
          `SELECT p.code, p.name, p.unit, l.qty, l.line_total AS amount
            FROM sale_return_lines l JOIN products p ON p.id = l.product_id WHERE l.return_id = ? ORDER BY l.id`,
        );
        const noOf = docNumbers(s.db);
        return s.db
          .prepare(
            `SELECT r.id, r.datetime, r.business, r.sale_id, r.refund_method AS method, r.total, r.refund,
                r.note, c.name AS customer, u.name AS person, x.datetime AS sold,
                EXISTS (SELECT 1 FROM sale_returns z WHERE z.reversed_of = r.id) AS reversed
              FROM sale_returns r
              LEFT JOIN sales x ON x.id = r.sale_id
              LEFT JOIN parties c ON c.id = r.customer_id
              LEFT JOIN users u ON u.id = r.user_id
              WHERE r.reversed_of IS NULL AND r.datetime BETWEEN @from AND @to
                AND (@business IS NULL OR r.business = @business)`,
          )
          .all({ from, to: `${to} 23:59:59.999`, business: business || null })
          .map((r) => {
            const soldOn = (r.sold || '').slice(0, 10);
            const days = soldOn
              ? Math.round((Date.parse(r.datetime.slice(0, 10)) - Date.parse(soldOn)) / 86400000)
              : 0;
            return {
              ...r,
              no: noOf('sale_returns', r.id),
              saleNo: noOf('sales', r.sale_id),
              reversed: !!r.reversed,
              src: s.code,
              srcName: s.name,
              date: r.datetime.slice(0, 10),
              time: r.datetime.slice(11, 16),
              soldOn,
              days,
              items: items.all(r.id),
            };
          });
      })
      .sort((a, b) => b.datetime.localeCompare(a.datetime) || b.id - a.id),
  );
}

/**
 * Any document by its number, in this PC's books and every branch copy the person may see: the
 * number itself ("REC-B4-000045", "po 12", "123"), the old Retail Plus number ("RP-6") or a
 * payment's bank reference. → [{ src, srcName, self, table, id, no, what, party, … }]
 */
const PLAIN = 'sales orders payments purchases sale_returns purchase_returns opd expenses vouchers';
const AMOUNT = {
  sales: 'total',
  purchases: 'total',
  sale_returns: 'total',
  purchase_returns: 'total',
};
function findDocument(db, dir, { text, business } = {}) {
  const typed = String(text || '').trim();
  const asked = parse(typed);
  if (!asked && typed.length < 4) return [];
  const tables = !asked
    ? []
    : asked.prefix && asked.prefix !== 'RP'
      ? [KINDS[asked.prefix][0]]
      : PLAIN.split(' ');
  return sourceList(
    db,
    dir,
  )((srcs) =>
    srcs.flatMap((s) => {
      const found = [];
      const add = (table, x) => {
        if (business && x.business && x.business !== business) return;
        if (found.some((f) => f.table === table && f.id === x.id)) return;
        const d = table === 'cash_counts' ? {} : describe(s.db, table, x.id);
        found.push({
          src: s.code,
          srcName: s.name,
          self: s.self,
          table,
          id: x.id,
          no: docNo(table, x),
          oldNo: oldNo(x.note)?.no ?? null,
          datetime: x.datetime,
          business: x.business,
          amount: x[AMOUNT[table] || 'amount'] ?? null,
          party: d.party || null,
          what: d.what || '',
        });
      };
      for (const t of tables) {
        if (!hasTable(s.db, t)) continue;
        const one =
          asked.prefix !== 'RP' && s.db.prepare(`SELECT * FROM ${t} WHERE id = ?`).get(asked.id);
        if (one && matches(asked, { ...one, no: docNo(t, one) })) add(t, one);
        // the number on the old Retail Plus paper stands in the note
        if ((!asked.prefix || asked.prefix === 'RP') && /^(sales|payments|purchases)$/.test(t))
          for (const x of s.db
            .prepare(
              `SELECT * FROM ${t} WHERE note GLOB 'Retail Plus * ' || @n OR note GLOB 'Retail Plus * ' || @n || '[^0-9]*'`,
            )
            .all({ n: String(asked.id) }))
            if (oldNo(x.note)?.no === asked.id) add(t, x);
      }
      if (typed.length >= 4)
        for (const x of s.db
          .prepare('SELECT * FROM payments WHERE bank_ref = ? COLLATE NOCASE LIMIT 20')
          .all(typed))
          add('payments', x);
      return found;
    }),
  );
}

module.exports = {
  findDocument,
  returnsList,
  trace,
  lines,
  parties,
  statement,
  entry,
  dayBook,
  dayEnd,
  soldProducts,
  soldBetween,
  latestDay,
  describe,
  NAMES,
};
