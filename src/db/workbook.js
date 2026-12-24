// The branch's Excel workbook: a day's (or a period's) sales, OPD, expenses, recoveries,
// money by method and stock on hand, for the owner to open in Excel.
//
// The counter makes this file too, so it holds selling figures only: no cost, no profit.
// The branch file is this same workbook with the complete books packed into a hidden sheet
// (see branches.js), so people read the sheets and the app reads the data.

const fs = require('fs');
const XLSX = require('xlsx');
const { creditCustomers } = require('./creditcustomers');
const { soldProducts } = require('./drill');
const { stockBook } = require('./stockbook');
const UNITS = require('../units');
const { STOCK_IN, STOCK_OUT } = require('./ownerchecks');
const { docNumbers } = require('../docnumbers');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const endOf = (to) => (to && to.length === 10 ? `${to} 23:59:59.999` : to);
const BIZ_NAMES = { pets_medic: 'The Pets Medic', khosa_traders: 'Khosa Traders' };

function branchSheets(db, { from, to, business, branch }) {
  const P = { from, to: endOf(to), business };
  const all = (sql) => db.prepare(sql).all(P);
  const one = (sql) => db.prepare(sql).get(P) || {};
  const when = (col = 'x.datetime') => `${col} BETWEEN @from AND @to AND x.business = @business`;
  const noOf = docNumbers(db);
  const reversal = (table, text) => text.replace(/#(\d+)$/, (_, id) => noOf(table, Number(id)));
  const status = (table) =>
    `CASE WHEN x.reversed_of IS NOT NULL THEN 'Reversal of #' || x.reversed_of
          WHEN EXISTS (SELECT 1 FROM ${table} r WHERE r.reversed_of = x.id) THEN 'Reversed'
          ELSE '' END`;

  const sales = all(`SELECT x.id, x.datetime, coalesce(c.name, 'Walk-in') AS customer,
      p.name AS product, coalesce(p.company, '') AS company, p.unit, l.qty, l.unit_price,
      l.discount, l.line_total, x.payment_method, x.is_credit, ${status('sales')} AS status
    FROM sales x JOIN sale_lines l ON l.sale_id = x.id JOIN products p ON p.id = l.product_id
    LEFT JOIN parties c ON c.id = x.customer_id
    WHERE ${when()} ORDER BY x.datetime, x.id, l.id`);
  const opd = all(`SELECT x.id, x.datetime, coalesce(c.name, 'Walk-in') AS customer,
      coalesce(x.patient, '') AS patient, coalesce(x.doctor, '') AS doctor, x.service_name,
      x.amount, x.paid, x.payment_method, ${status('opd')} AS status
    FROM opd x LEFT JOIN parties c ON c.id = x.customer_id
    WHERE ${when()} ORDER BY x.datetime, x.id`);
  const expenses = all(`SELECT x.id, x.datetime, x.category, x.amount, x.payment_method,
      coalesce(x.note, '') AS note, ${status('expenses')} AS status
    FROM expenses x WHERE ${when()} ORDER BY x.datetime, x.id`);
  const recoveries = all(`SELECT x.id, x.datetime, c.name AS customer, x.amount, x.discount,
      x.payment_method, coalesce(x.bank_ref, '') AS bank_ref, coalesce(x.note, '') AS note,
      ${status('payments')} AS status
    FROM payments x JOIN parties c ON c.id = x.party_id
    WHERE x.direction = 'in' AND ${when()} ORDER BY x.datetime, x.id`);
  const methods = all(`SELECT substr(account, 7) AS method,
      round(sum(debit), 2) AS inn, round(sum(credit), 2) AS out
    FROM ledger x WHERE x.account LIKE 'money:%' AND ${when()}
    GROUP BY account ORDER BY account`);
  const stock = db
    .prepare(
      `SELECT p.code, p.name, coalesce(p.company, '') AS company, p.unit,
        round(coalesce(sum(m.qty_delta), 0), 3) AS qty
      FROM products p LEFT JOIN stock_moves m ON m.product_id = p.id AND m.branch_id = @branch
      WHERE p.business = @business AND p.is_service = 0 AND p.active = 1
      GROUP BY p.id ORDER BY p.name`,
    )
    .all({ business, branch: branch.id });
  const t = one(`SELECT
      (SELECT round(coalesce(sum(total), 0), 2) FROM sales x WHERE ${when()}) AS sales,
      (SELECT count(*) FROM sales x WHERE x.reversed_of IS NULL AND ${when()}) AS bills,
      (SELECT round(coalesce(sum(total - paid), 0), 2) FROM sales x WHERE ${when()}) AS salesCredit,
      (SELECT round(coalesce(sum(total), 0), 2) FROM sale_returns x WHERE ${when()}) AS returned,
      (SELECT round(coalesce(sum(total - refund), 0), 2) FROM sale_returns x WHERE ${when()}) AS returnedCredit,
      (SELECT round(coalesce(sum(amount), 0), 2) FROM opd x WHERE ${when()}) AS opd,
      (SELECT count(*) FROM opd x WHERE x.reversed_of IS NULL AND ${when()}) AS visits,
      (SELECT round(coalesce(sum(amount - paid), 0), 2) FROM opd x WHERE ${when()}) AS opdCredit,
      (SELECT round(coalesce(sum(amount), 0), 2) FROM expenses x WHERE ${when()}) AS expenses,
      (SELECT round(coalesce(sum(amount), 0), 2) FROM payments x WHERE x.direction = 'in' AND ${when()}) AS recovered`);

  const day = (dt) => dt.slice(0, 10);
  const time = (dt) => dt.slice(11, 16);
  const isPM = business === 'pets_medic';
  const summary = [
    [`${BIZ_NAMES[business] || business} — ${branch.name}`],
    [from === to ? `Day ${from}` : `From ${from} to ${to}`],
    [],
    ['Measure', 'Amount'],
    ['Sales', t.sales],
    ['Returned by customers', r2(-t.returned)],
    ['Sales after returns', r2(t.sales - t.returned)],
    ['Sale bills', t.bills],
    ...(isPM
      ? [
          ['OPD / services', t.opd],
          ['OPD visits', t.visits],
        ]
      : []),
    ['Sold on credit', r2(t.salesCredit - t.returnedCredit + (isPM ? t.opdCredit : 0))],
    ['Recovered from customers', t.recovered],
    ['Expenses', t.expenses],
    [],
    ['Money by method', 'In', 'Out', 'Net'],
    ...methods.map((m) => [m.method, m.inn, m.out, r2(m.inn - m.out)]),
  ];
  const sheets = {
    'Sales summary': salesSummary(soldProducts(db, P)),
    'Money summary': summary,
    Sales: [
      [
        'Date',
        'Time',
        'Bill',
        'Customer',
        'Product',
        ...(isPM ? [] : ['Company']),
        'Unit',
        'Qty',
        'Price',
        'Discount',
        'Amount',
        'Paid by',
        'Credit',
        'Status',
      ],
      ...sales.map((s) => [
        day(s.datetime),
        time(s.datetime),
        noOf('sales', s.id),
        s.customer,
        s.product,
        ...(isPM ? [] : [s.company]),
        s.unit,
        s.qty,
        s.unit_price,
        s.discount,
        s.line_total,
        s.payment_method,
        s.is_credit ? 'Credit' : '',
        reversal('sales', s.status),
      ]),
    ],
  };
  if (isPM)
    sheets.OPD = [
      [
        'Date',
        'Time',
        'No.',
        'Customer',
        'Patient',
        'Doctor',
        'Service',
        'Amount',
        'Paid',
        'Paid by',
        'Status',
      ],
      ...opd.map((o) => [
        day(o.datetime),
        time(o.datetime),
        noOf('opd', o.id),
        o.customer,
        o.patient,
        o.doctor,
        o.service_name,
        o.amount,
        o.paid,
        o.payment_method,
        reversal('opd', o.status),
      ]),
    ];
  sheets.Expenses = [
    ['Date', 'Time', 'No.', 'Head', 'Amount', 'Paid by', 'Note', 'Status'],
    ...expenses.map((e) => [
      day(e.datetime),
      time(e.datetime),
      noOf('expenses', e.id),
      e.category,
      e.amount,
      e.payment_method,
      e.note,
      reversal('expenses', e.status),
    ]),
  ];
  sheets.Recoveries = [
    [
      'Date',
      'Time',
      'No.',
      'Customer',
      'Amount',
      'Discount',
      'Paid by',
      'Bank ref',
      'Note',
      'Status',
    ],
    ...recoveries.map((p) => [
      day(p.datetime),
      time(p.datetime),
      noOf('payments', p.id),
      p.customer,
      p.amount,
      p.discount,
      p.payment_method,
      p.bank_ref,
      p.note,
      reversal('payments', p.status),
    ]),
  ];
  const book = stockBook(db, { business, from, to: to.slice(0, 10) });
  const reason = Object.fromEntries([...STOCK_IN, ...STOCK_OUT]);
  const STATUS = { pending: 'Waiting for the owner', approved: 'Added', rejected: 'Rejected' };
  sheets['Stock written down'] = [
    [
      'Date',
      'Time',
      'No.',
      'Product',
      'Qty',
      'Unit',
      'Bags or boxes',
      'Expiry',
      'Supplier',
      'Bill',
      'By',
      'Status',
      'Note',
    ],
    ...book.noted.flatMap((x) =>
      x.lines.map((l) => [
        x.date,
        x.time,
        x.no,
        l.name,
        l.qty,
        l.unit,
        l.packs ? `${l.packs} x ${UNITS.say(l.packSize, l.unit)}` : '',
        l.expiry,
        x.supplier,
        x.billNo,
        x.by,
        STATUS[x.status],
        [x.note, x.decidedNote].filter(Boolean).join(' · '),
      ]),
    ),
  ];
  sheets['Stock moved, not sold'] = [
    ['Date', 'Time', 'No.', 'Product', 'Reason', 'Qty', 'Unit', 'From / to', 'By', 'Note'],
    ...book.moved.map((x) => [
      x.date,
      x.time,
      x.no,
      x.name,
      reason[x.kind] + (x.reversal ? ' (reversed)' : ''),
      x.qty,
      x.unit,
      x.party,
      x.by,
      x.note,
    ]),
  ];
  sheets['Stock on hand'] = [
    ['Code', 'Product', ...(isPM ? [] : ['Company']), 'Unit', 'Qty'],
    ...stock.map((s) => [s.code, s.name, ...(isPM ? [] : [s.company]), s.unit, s.qty]),
  ];
  // everyone who owes at the end of the day, the oldest unpaid bill first
  sheets['Credit customers'] = [
    [
      'Customer',
      'Phone',
      'Unpaid since',
      'Days passed',
      'Received since',
      'Last bill',
      'Last bill amount',
      'Last paid',
      'Last paid amount',
      'Balance',
    ],
    ...creditCustomers(db, { business, asOf: to }).map((x) => [
      x.name,
      x.phone,
      x.since,
      x.days,
      x.received,
      x.lastBill?.date || '',
      x.lastBill?.amount ?? '',
      x.lastPaid,
      x.lastPayment?.amount ?? '',
      x.balance,
    ]),
  ];
  return sheets;
}

// The first sheet: what was sold, by category and then by item (owner, 2026-12-23).
function salesSummary(rows) {
  const total = r2(rows.reduce((a, x) => a + x.amount, 0));
  const share = (v) => (total > 0 ? Math.round((v / total) * 1000) / 10 : 0);
  const cats = new Map();
  for (const x of rows) {
    const name = (x.category || '').trim() || 'No category';
    const c = cats.get(name) || { items: 0, amount: 0, units: {} };
    c.items += 1;
    c.amount += x.amount;
    c.units[x.unit] = (c.units[x.unit] || 0) + x.qty;
    cats.set(name, c);
  }
  return [
    ['Category', 'Quantity sold', 'Items', 'Amount', 'Share %'],
    ...[...cats]
      .sort((a, b) => b[1].amount - a[1].amount)
      .map(([name, c]) => [
        name,
        Object.entries(c.units)
          .map(([unit, qty]) => `${Math.round(qty * 1000) / 1000} ${unit}`)
          .join(' · '),
        c.items,
        r2(c.amount),
        share(c.amount),
      ]),
    ['Total', '', rows.length, total, ''],
    [],
    ['Item', 'Category', 'Quantity sold', 'Unit', 'Amount', 'Share %', 'Returned (taken out)'],
    ...rows.map((x) => [
      x.name,
      x.category,
      x.qty,
      x.unit,
      x.amount,
      share(x.amount),
      x.returned || '',
    ]),
    ['Total', '', '', '', total, '', ''],
  ];
}

// Column widths from the longest value, so the file opens readable.
function sheetFrom(aoa) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const widths = [];
  for (const row of aoa)
    row.forEach(
      (v, i) => (widths[i] = Math.max(widths[i] || 6, Math.min(40, String(v ?? '').length + 2))),
    );
  ws['!cols'] = widths.map((wch) => ({ wch }));
  return ws;
}

// Formatted like every other Excel file in the app (src/xlsxstyled.js): title, letterhead-colour
// header, banded rows, totals, whole rupees, real dates, A4 print setup.
// opts: { title, subtitle, business } — the business picks the heading (logo, address, phones).
function writeWorkbook(file, sheets, opts = {}) {
  const XS = require('../xlsxstyled');
  const REPORT_HEAD = require('../reporthead');
  const list = Object.entries(sheets).map(([name, aoa]) =>
    XS.fromAoa(
      name.slice(0, 31),
      aoa,
      // a sheet that starts with its own title line keeps it
      aoa[0] && aoa[0].length === 1
        ? { footer: opts.title || name }
        : {
            title: opts.title ? `${opts.title} — ${name}` : name,
            subtitle: opts.subtitle,
            footer: opts.title || name,
          },
    ),
  );
  fs.writeFileSync(
    file,
    XS.build({
      letter: REPORT_HEAD[opts.business] || REPORT_HEAD.pets_medic,
      sheets: list,
      hidden: opts.hidden || [],
    }),
  );
  return file;
}

module.exports = { branchSheets, writeWorkbook, sheetFrom };
