'use strict';
// The owner's checks in the Owner report (src/db/ownerchecks.js) and the one list behind Stock in
// and Stock out (src/renderer/stock-moves.js): the same entries, the same quantities.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const { ownerReport } = require('../src/db/ownerreport');
const { loadState } = require('../src/db/state');
const statements = require('../src/db/statements');
const UNITS = require('../src/units');

const PM = 'pets_medic';
const KT = 'khosa_traders';

function books() {
  const db = openDatabase(':memory:');
  db.prepare(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (\'ui\', \'{"controls":{"cashNeverNegative":false}}\')',
  ).run();
  branches.setThisBranch(db, 1);
  let n = 0;
  const at = (day = '2026-12-10') => ({
    branch_id: 1,
    user_id: 1,
    datetime: `${day} 10:${String(n++).padStart(2, '0')}:00`,
  });
  const product = (code, business) =>
    Number(
      db
        .prepare(
          `INSERT INTO products (code, name, unit, sale_price, business) VALUES (?, ?, 'PCS', 100, ?)`,
        )
        .run(code, 'Item ' + code, business).lastInsertRowid,
    );
  const party = (name, type, business) =>
    Number(
      db
        .prepare(`INSERT INTO parties (name, type, phone, business) VALUES (?, ?, '', ?)`)
        .run(name, type, business).lastInsertRowid,
    );
  const sell = (day, customer, pid, qty, business, price = 100) =>
    transactions.recordSale(db, at(day), {
      business,
      customer_id: customer,
      payment_method: customer ? 'Credit' : 'Cash',
      paid: customer ? 0 : qty * price,
      lines: [{ product_id: pid, qty, unit_price: price, list_price: 100, price_reason: 'Offer' }],
    }).ref_id;
  return { db, at, product, party, sell };
}

/** One month with something in every check. */
function busyMonth() {
  const b = books();
  const { db, at } = b;
  const a = b.product('A', PM),
    c = b.product('C', PM),
    other = b.product('K', KT);
  const sup = b.party('Pet Supplies', 'supplier', PM),
    ali = b.party('Ali', 'customer', PM);
  const buy = transactions.recordPurchase(db, at(), {
    business: PM,
    supplier_id: sup,
    lines: [{ product_id: a, qty: 50, unit_cost: 60 }],
    paid: 0,
  }).ref_id;
  const bill = b.sell('2026-12-11', ali, a, 5, PM);
  b.sell('2026-12-11', ali, a, 5, PM); // the same bill again
  b.sell('2026-12-12', null, a, 4, PM, 50); // below cost and below the list
  b.sell('2026-12-12', null, c, 3, PM); // never bought
  b.sell('2026-12-12', null, other, 7, KT); // the other business
  const line = db.prepare('SELECT id FROM sale_lines WHERE sale_id = ?').get(bill).id;
  transactions.recordSaleReturn(db, at('2026-12-13'), {
    sale_id: bill,
    refund_method: 'Account',
    note: 'Wrong item',
    lines: [{ sale_line_id: line, qty: 1 }],
  });
  const bought = db.prepare('SELECT id FROM purchase_lines WHERE purchase_id = ?').get(buy).id;
  transactions.recordPurchaseReturn(db, at('2026-12-13'), {
    purchase_id: buy,
    refund_method: 'Account',
    note: 'Torn',
    lines: [{ purchase_line_id: bought, qty: 2 }],
  });
  transactions.recordAdjustment(db, at('2026-12-14'), {
    product_id: a,
    qty_delta: -3,
    note: 'Damaged: bag torn',
  });
  // 50 − 5 − 5 − 4 + 1 − 2 − 3 = 32 in the books, 30 on the shelf
  transactions.recordCount(db, at('2026-12-15'), {
    business: PM,
    note: 'Month end',
    lines: [{ product_id: a, counted: 30, expected: 32 }],
  });
  db.prepare(
    `INSERT INTO cash_counts (datetime, branch_id, user_id, payment_method, counted, expected, note)
      VALUES ('2026-12-12 20:00:00', 1, 1, 'Cash', 1100, 1200, '')`,
  ).run();
  return { ...b, a, c, other };
}
const report = (db, more) =>
  ownerReport(db, '', {
    cur: { from: '2026-12-01', to: '2026-12-31' },
    today: '2026-12-20',
    ...more,
  });
const pick = (set, key) => set.checks.find((x) => x.key === key);
const cell = (check, row, heading) => check.rows[row][check.head.indexOf(heading)];

test('one stock worth everywhere: product list, Stock value, balance sheet and Owner report agree', () => {
  const { db, at, product, party } = books();
  const a = product('W1', PM);
  const s = party('Maker', 'supplier', PM);
  const buy = (qty, unit_cost, day) =>
    transactions.recordPurchase(db, at(day), {
      supplier_id: s,
      business: PM,
      paid: 0,
      lines: [{ product_id: a, qty, unit_cost }],
    });
  const sell = (qty, day) =>
    transactions.recordSale(db, at(day), {
      business: PM,
      payment_method: 'Cash',
      lines: [{ product_id: a, qty, unit_price: 100 }],
    });
  buy(10, 50, '2026-12-01');
  sell(25, '2026-12-02'); // 15 more than there were, at Rs 50 each
  buy(5, 80, '2026-12-03'); // still 10 below zero, and the average cost is now another one
  const p = loadState(db, { office: true }).products.find((x) => x.id === a);
  const sv = statements.stockValueAt(db, { business: PM, to: '2026-12-31' });
  const rep = ownerReport(db, '', {
    cur: { from: '2026-12-01', to: '2026-12-31' },
    today: '2026-12-31',
  });
  assert.equal(p.qty, -10);
  assert.equal(p.stockValue, 10 * 50 - 25 * 50 + 5 * 80);
  assert.notEqual(p.stockValue, p.qty * p.avgCost, 'quantity x average cost is another figure');
  assert.equal(sv.value, p.stockValue);
  assert.equal(sv.books, p.stockValue);
  assert.equal(rep.checks[PM].stock.worth, p.stockValue);
  assert.equal(rep.checks[PM].stock.rows[0].worth, p.stockValue);
  assert.equal(loadState(db, {}).products[0].stockValue, undefined, 'the counter never sees it');
});

test('the count difference reaches the owner: books, counted, difference, worth, reason', () => {
  const { db } = busyMonth();
  const found = pick(report(db).checks[PM], 'countdiff');
  assert.equal(found.status, 'act');
  assert.equal(found.rows.length, 1);
  assert.equal(cell(found, 0, 'In the books'), 32);
  assert.equal(cell(found, 0, 'Counted'), 30);
  assert.equal(cell(found, 0, 'Difference'), -2);
  assert.equal(cell(found, 0, 'Worth (Rs)'), -120);
  assert.equal(cell(found, 0, 'Reason'), 'Month end');
  assert.equal(cell(found, 0, 'Entry').table, 'adjustments');
  // damaged goods are not a count difference
  const lost = pick(report(db).checks[PM], 'lost');
  assert.equal(lost.rows.length, 1);
  assert.match(lost.a, /Rs 180/);
});

test('each check finds what is wrong, and only in its own business', () => {
  const { db } = busyMonth();
  const { checks } = report(db);
  const rows = (key) => pick(checks[PM], key).rows.length;
  assert.equal(rows('doubles'), 1, 'the bill entered twice');
  assert.equal(rows('belowcost'), 1);
  assert.equal(rows('cheaper'), 1);
  assert.equal(rows('nocost'), 1);
  assert.equal(rows('below'), 1, 'sold without being bought');
  assert.equal(rows('returns'), 1);
  assert.equal(rows('cashdiff'), 1);
  assert.match(pick(checks[PM], 'cashdiff').a, /Rs 100 short/);
  assert.equal(rows('phones'), 1, 'a debtor without a number');
  assert.match(pick(checks[PM], 'owing').a, /Rs 900 by 1 customer/);
  assert.match(pick(checks[PM], 'weowe').a, /Rs 2,880 to 1 supplier/);
  // Khosa Traders sold one item for cash that day; nothing of the clinics is in its answers
  assert.equal(JSON.stringify(checks[KT]).includes('Item A'), false);
  assert.equal(pick(checks[KT], 'doubles').rows.length, 0);
  assert.equal(pick(checks[KT], 'below').rows.length, 1);
  // every row has a value for every heading
  for (const set of Object.values(checks))
    for (const c of set.checks) for (const r of c.rows) assert.equal(r.length, c.head.length);
});

test('stock in and out: start + in − out = left, on every line', () => {
  const { db, a } = busyMonth();
  const { rows, value } = report(db).checks[PM].stock;
  for (const p of rows) assert.equal(p.start + p.in - p.out, p.left, p.name);
  const line = rows.find((p) => p.name === 'Item A');
  assert.deepEqual(line.by, {
    purchase: 50,
    sale: 14,
    return: 1,
    supplier: 2,
    lost: 3,
    countOut: 2,
  });
  assert.equal(line.left, transactions.stockQty(db, a, 1));
  assert.equal(value.lost, 180);
  // the next period starts where this one ended
  const next = report(db, { cur: { from: '2026-12-16', to: '2026-12-31' } });
  assert.equal(next.checks[PM].stock.rows.length, 0);
});

test('the screens list the same movements; a reversed entry cancels itself out', () => {
  const { db, a } = busyMonth();
  const loss = db.prepare("SELECT id FROM adjustments WHERE note LIKE 'Damaged%'").get().id;
  transactions.reverse(
    db,
    { branch_id: 1, user_id: 1, datetime: '2026-12-16 09:00:00' },
    'adjustments',
    loss,
    'It was fine',
  );
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/stock-moves.js'), 'utf8');
  for (const office of [true, false]) {
    const appData = loadState(db, { office });
    const find = (list) => (id) => appData[list].find((x) => x.id == id);
    const ctx = { appData, UNITS, prod: find('products'), party: find('parties') };
    const moves = vm.runInNewContext(`${src};stockMoves("${PM}")`, ctx);
    const net = (id) =>
      moves
        .filter((m) => m.productId === id)
        .reduce((t, m) => t + (m.dir === 'in' ? m.qty : -m.qty), 0);
    assert.equal(net(a), transactions.stockQty(db, a, 1));
    const sum = (kind) => moves.filter((m) => m.kind === kind).reduce((t, m) => t + m.qty, 0);
    assert.equal(sum('lost'), 0, 'damaged, then taken back');
    assert.equal(sum('sale'), 17);
    assert.equal(sum('count'), 2);
    assert.equal(moves.filter((m) => m.business !== PM).length, 0);
    if (!office) assert.equal(/cost|worth/i.test(JSON.stringify(moves)), false, 'no cost shown');
  }
  // and the owner's table agrees
  const line = report(db).checks[PM].stock.rows.find((p) => p.name === 'Item A');
  assert.equal(line.by.lost, 0);
  assert.equal(line.left, transactions.stockQty(db, a, 1));
});
