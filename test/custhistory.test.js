// Customer purchase history: old Retail Plus bills and the bills in these books, joined for one
// customer, by product and by month. Read-only. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const history = require('../src/db/history');
const custHistory = require('../src/db/custhistory');

function historyFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-custhist-'));
  const csv = (name, rows) =>
    fs.writeFileSync(
      path.join(dir, name + '.csv'),
      rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n') +
        '\r\n',
    );
  csv('tblsi', [
    ['s_id', 'cus_id', 's_date', 'mop', 'n_total', 'wc_name'],
    [1, 2, '2026-10-03 00:00:00', 'Credit', 4000, 'ALI POULTRY '],
    [2, 2, '2026-11-20 00:00:00', 'Credit', 6500, 'Son of Ali'],
    [3, '', '2026-11-21 00:00:00', 'Cash', 700, ''], // a cash bill: Retail Plus kept no name
    [4, 1, '2026-11-22 00:00:00', 'Credit', 900, ''], // another customer
    [5, 2, '2026-11-25 00:00:00', 'Credit', -2000, ''], // goods taken back
  ]);
  csv('tblsdetail', [
    ['s_id', 'p_code', 'qty', 's_price', 'l_total'],
    [1, 'V1', 2, 2000, 4000],
    [2, 'V1', 2, 2250, 4500],
    [2, 'V2', 4, 500, 2000],
    [3, 'V2', 1, 700, 700],
    [4, 'V2', 2, 450, 900],
    [5, 'V1', -1, 2000, -2000],
  ]);
  csv('tblpro', [
    ['p_code', 'p_nameeng'],
    ['V1', 'ND  Vaccine 1000 ds'],
    ['V2', 'IB vaccine'],
  ]);
  csv('tblcus', [
    ['cus_id', 'cus_name'],
    [1, 'Farhan Qureshi'],
    [2, ' ALI POULTRY '],
  ]);
  const file = path.join(dir, 'history.sqlite');
  history.importFolder(dir, file);
  return file;
}

function books() {
  const db = openDatabase(':memory:');
  const id = (r) => Number(r.lastInsertRowid);
  const prod = db.prepare(
    'INSERT INTO products (code, name, company, unit, sale_price, is_service, business) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const party = db.prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)');
  const ids = {
    nd: id(prod.run('V1', 'ND Vaccine 1000 ds', 'Vaksindo', 'VIAL', 2400, 0, 'khosa_traders')),
    feed: id(prod.run('F9', 'Layer feed', 'Feeds', 'KG', 200, 0, 'khosa_traders')),
    ali: id(party.run('Ali Poultry', 'customer', 'khosa_traders')),
    other: id(party.run('Somebody Else', 'customer', 'khosa_traders')),
  };
  const cut = { branch_id: 1, user_id: 1, datetime: '2026-11-30 23:59:59' };
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.nd,
    qty: 50,
    unit_cost: 1500,
  });
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.feed,
    qty: 500,
    unit_cost: 120,
  });
  return { db, ids };
}

const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });
const sale = (db, when, customer, lines, discount = 0) =>
  transactions.recordSale(db, at(when), {
    business: 'khosa_traders',
    customer_id: customer,
    payment_method: 'Cash',
    is_credit: true,
    paid: 0,
    discount,
    lines,
  }).ref_id;

test('customer history preserves bill paisas and respects the reversal date', () => {
  const { db, ids } = books();
  const bill = sale(
    db,
    '2026-12-02 10:00:00',
    ids.ali,
    [
      { product_id: ids.nd, qty: 1 },
      { product_id: ids.feed, qty: 12 },
    ],
    0.01,
  );
  transactions.reverse(db, at('2026-12-12 10:00:00'), 'sales', bill, 'cancelled');
  const total = (to) => custHistory.purchases(db, null, { party_id: ids.ali, to }).totals.here;
  assert.equal(total('2026-12-05'), 4799.99);
  assert.equal(total('2026-12-12'), 0);
  db.close();
});

test('purchase history joins Retail Plus bills and these books for one customer', () => {
  const file = historyFile();
  const { db, ids } = books();
  // 2 vials @2400 + 10 kg @200 = 6800, bill discount 680 → 6120 (each line 10% less)
  const b1 = sale(
    db,
    '2026-12-02 10:00:00',
    ids.ali,
    [
      { product_id: ids.nd, qty: 2 },
      { product_id: ids.feed, qty: 10 },
    ],
    680,
  );
  // a bill entered by mistake and reversed: must not count
  const wrong = sale(db, '2026-12-03 10:00:00', ids.ali, [{ product_id: ids.nd, qty: 5 }]);
  transactions.reverse(db, at('2026-12-03 11:00:00'), 'sales', wrong, 'wrong customer');
  // another customer's bill: must not count
  sale(db, '2026-12-03 12:00:00', ids.other, [{ product_id: ids.feed, qty: 3 }]);
  // 1 vial comes back: 2400 × 0.9 = 2160
  const line = db
    .prepare('SELECT id FROM sale_lines WHERE sale_id = ? AND product_id = ?')
    .get(b1, ids.nd).id;
  transactions.recordSaleReturn(db, at('2026-12-04 09:00:00'), {
    sale_id: b1,
    refund_method: 'Account',
    note: 'vial broken',
    lines: [{ sale_line_id: line, qty: 1 }],
  });

  const before = db.prepare('SELECT count(*) n FROM ledger').get().n;
  const h = custHistory.purchases(db, file, { party_id: ids.ali });
  assert.equal(db.prepare('SELECT count(*) n FROM ledger').get().n, before, 'it only reads');

  // matched to the Retail Plus account by name, whatever the spacing and capitals
  assert.equal(h.rp.id, '2');
  assert.equal(h.rp.name, 'ALI POULTRY');

  // old: 4000 + 6500 − 2000 = 8500; here: 6120 − 2160 = 3960
  assert.equal(h.totals.old, 8500);
  assert.equal(h.totals.here, 3960);
  assert.equal(h.totals.amount, 12460);
  assert.equal(h.totals.bills, 3);
  assert.equal(h.totals.returns, 2);
  assert.equal(h.totals.first, '2026-10-03');
  assert.equal(h.totals.last, '2026-12-04');
  assert.equal(
    h.bills.some((b) => b.source === 'rp' && (b.bill === '3' || b.bill === '4')),
    false,
    'cash bills without a name and other customers stay out',
  );

  // the vaccine is ONE product across both systems (name matched, spelling of these books kept)
  const nd = h.products.find((p) => /ND/.test(p.product));
  assert.equal(nd.product, 'ND Vaccine 1000 ds');
  assert.equal(nd.unit, 'VIAL');
  assert.equal(nd.qty, 2 + 2 - 1 + 2 - 1);
  assert.equal(nd.amount, 4000 + 4500 - 2000 + 4320 - 2160);
  assert.equal(nd.lastPrice, 2400, 'the last price charged, not a return');
  assert.equal(nd.first, '2026-10-03');
  assert.equal(nd.last, '2026-12-04');
  assert.deepEqual(nd.byMonth, { '2026-10': 4000, '2026-11': 2500, '2026-12': 2160 });
  assert.equal(h.products.find((p) => p.product === 'Layer feed').amount, 1800);
  assert.equal(h.products.length, 3);

  // products, months and bills all add up to the same total
  const sum = (list, k) => Math.round(list.reduce((a, x) => a + x[k], 0) * 100) / 100;
  assert.equal(sum(h.products, 'amount'), 12460);
  assert.equal(sum(h.months, 'amount'), 12460);
  assert.equal(sum(h.bills, 'total'), 12460);
  assert.deepEqual(
    h.months.map((m) => [m.month, m.old, m.here]),
    [
      ['2026-10', 4000, 0],
      ['2026-11', 4500, 0],
      ['2026-12', 0, 3960],
    ],
  );
  // who collected the goods, when it was not the account holder
  assert.equal(h.bills.find((b) => b.source === 'rp' && b.bill === '2').taken_by, 'Son of Ali');
  assert.equal(h.bills.find((b) => b.source === 'rp' && b.bill === '1').taken_by, '');

  // a period cuts both sides
  const nov = custHistory.purchases(db, file, {
    party_id: ids.ali,
    from: '2026-11-01',
    to: '2026-11-30',
  });
  assert.equal(nov.totals.amount, 4500);
  assert.equal(nov.totals.here, 0);
});

test('purchase history without a Retail Plus match or without any history', () => {
  const file = historyFile();
  const { db, ids } = books();
  sale(db, '2026-12-02 10:00:00', ids.other, [{ product_id: ids.feed, qty: 3 }]);

  const none = custHistory.purchases(db, file, { party_id: ids.other });
  assert.equal(none.rp.loaded, true);
  assert.equal(none.rp.id, undefined);
  assert.equal(none.totals.amount, 600);
  assert.equal(none.totals.old, 0);

  // the owner picks the Retail Plus account by hand
  const picked = custHistory.purchases(db, file, { party_id: ids.other, rp_id: '1' });
  assert.equal(picked.rp.name, 'Farhan Qureshi');
  assert.equal(picked.totals.old, 900);

  // no history file on this PC: the app's own bills still show
  const bare = custHistory.purchases(db, path.join(os.tmpdir(), 'no-such-history.sqlite'), {
    party_id: ids.other,
  });
  assert.equal(bare.rp.loaded, false);
  assert.equal(bare.totals.amount, 600);

  assert.throws(() => custHistory.purchases(db, file, { party_id: 99999 }), /Choose a customer/);
});

// Owner report: periods before the books began show what Retail Plus recorded (0.2.64).
test('old-books totals for a report: only up to the cut-off day, nothing when the period is later', () => {
  const file = historyFile();
  const nov = history.rangeTotals(file, { from: '2026-11-01', to: '2026-11-30' });
  assert.equal(nov.sales, 6100); // 6500 + 700 + 900 − 2000 taken back
  assert.equal(nov.salesBills, 4);
  assert.equal(nov.recovered, undefined); // a table Retail Plus did not give is left out, not zero

  const cur = { from: '2026-11-01', to: '2026-11-30' };
  const prev = { from: '2026-10-01', to: '2026-10-31' };
  const whole = history.forPeriods(file, '2026-11-30', cur, prev);
  assert.equal(whole.cur.sales, 6100);
  assert.equal(whole.cur.whole, true);
  assert.equal(whole.prev.sales, 4000);

  // the books began after 21 Nov: only 1–21 Nov is old
  const part = history.forPeriods(file, '2026-11-21', cur, prev);
  assert.equal(part.cur.sales, 7200); // 6500 + 700
  assert.equal(part.cur.to, '2026-11-21');
  assert.equal(part.cur.whole, false);

  // a period wholly after the cut-off has no old side; with neither side there is no block at all
  const later = history.forPeriods(file, '2026-10-31', cur, prev);
  assert.equal(later.cur, null);
  assert.equal(later.prev.sales, 4000);
  assert.equal(history.forPeriods(file, '2026-09-30', cur, prev), null);
  assert.equal(history.forPeriods(file, null, cur, prev), null);
  assert.equal(
    history.forPeriods(path.join(os.tmpdir(), 'no-such-history.sqlite'), '2026-11-30', cur, prev),
    null,
  );
});

test('bills loaded into the books are not counted again from Retail Plus: old lines stop at the cut-off', () => {
  const file = historyFile();
  const { db, ids } = books();
  const oldBills = () =>
    custHistory.purchases(db, file, { party_id: ids.ali }).lines.filter((l) => l.source === 'rp');
  assert.ok(oldBills().some((l) => l.date === '2026-11-20'));
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('cutoff_date', '2026-10-31') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run();
  assert.deepEqual([...new Set(oldBills().map((l) => l.date))], ['2026-10-03']);
  db.close();
});
