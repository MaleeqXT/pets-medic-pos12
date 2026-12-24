// Credit customers at the foot of the reports (owner, 2026-12-22): oldest unpaid bill first, days
// passed, and the payments received since that bill. The list always adds up to the books.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const { creditCustomers, creditCustomersAll } = require('../src/db/creditcustomers');

const PM = 'pets_medic';

function clinic() {
  const db = openDatabase(':memory:');
  const at = (day) => ({ branch_id: 1, user_id: 1, datetime: `${day} 12:00:00` });
  db.prepare(
    "INSERT INTO products (id, code, name, unit, sale_price, business) VALUES (900, 'F', 'Food', 'PCS', 100, ?)",
  ).run(PM);
  const party = (name, business = PM) =>
    Number(
      db
        .prepare("INSERT INTO parties (name, type, business) VALUES (?, 'customer', ?)")
        .run(name, business).lastInsertRowid,
    );
  const sell = (day, customer_id, qty) =>
    transactions.recordSale(db, at(day), {
      business: PM,
      customer_id,
      payment_method: 'Cash',
      is_credit: true,
      paid: 0,
      lines: [{ product_id: 900, qty, unit_price: 100 }],
    });
  const pay = (day, party_id, amount, more = {}) =>
    transactions.recordPayment(db, at(day), {
      party_id,
      direction: 'in',
      amount,
      payment_method: 'Cash',
      ...more,
    });
  return { db, at, party, sell, pay };
}

test('oldest unpaid bill first, with the payments received since it', () => {
  const { db, at, party, sell, pay } = clinic();
  const [newer, old, clear, ahead] = ['New', 'Old', 'Clear', 'Ahead'].map((n) => party(n));
  sell('2026-12-10', newer, 50);
  sell('2026-08-01', old, 10); // cleared by the first payment
  pay('2026-08-20', old, 1000);
  sell('2026-09-01', old, 20);
  pay('2026-10-05', old, 500, { discount: 50, note: 'agreed' });
  const wrong = pay('2026-10-06', old, 300);
  transactions.reverse(db, at('2026-10-07'), 'payments', wrong.ref_id, 'typed twice');
  pay('2026-11-15', old, 200);
  sell('2026-12-01', clear, 5);
  pay('2026-12-02', clear, 500);
  pay('2026-12-03', ahead, 700);

  const rows = creditCustomers(db, { business: PM, asOf: '2026-12-22' });
  assert.deepEqual(
    rows.map((x) => [x.name, x.since, x.days, x.balance]),
    [
      ['Old', '2026-09-01', 112, 1250],
      ['New', '2026-12-10', 12, 5000],
    ],
  );
  // the payment that cleared the August bill and the reversed one are not "since"
  assert.deepEqual(
    rows[0].payments.map((p) => [p.date, p.amount, p.discount]),
    [
      ['2026-10-05', 500, 50],
      ['2026-11-15', 200, 0],
    ],
  );
  assert.equal(rows[0].received, 700);
  assert.deepEqual(rows[1].payments, []);

  // the total is what the books say customers owe
  const owed = db
    .prepare(
      "SELECT sum(b) t FROM (SELECT sum(debit - credit) b FROM ledger WHERE account = 'ar' GROUP BY party_id) WHERE b > 0",
    )
    .get().t;
  assert.equal(
    rows.reduce((t, x) => t + x.balance, 0),
    owed,
  );

  // an earlier day knows nothing of what came later
  const then = creditCustomers(db, { business: PM, asOf: '2026-10-01' });
  assert.deepEqual(
    then.map((x) => [x.name, x.days, x.balance, x.payments.length]),
    [['Old', 30, 2000, 0]],
  );
  assert.deepEqual(creditCustomers(db, { business: 'khosa_traders', asOf: '2026-12-22' }), []);
  const all = creditCustomersAll(db, 'no-such-folder', { business: PM, asOf: '2026-12-22' });
  assert.equal(all.length, 2);
  assert.ok(all[0].src && all[0].branch);
});

test('colours follow the days, and long payment lists keep their total', () => {
  const box = vm.createContext({
    escapeHtml: (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    formatNumber: (v) => Math.round(v).toLocaleString('en-US'),
    money: (v) => 'Rs ' + v,
    formatDate: (d) => d.split('-').reverse().join('/'),
    bizName: (b) => b,
    shownName: () => 'Khosa Traders',
    shownBusiness: () => PM,
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../src/renderer/creditlist.js'), 'utf8') +
      ';this.api = { creditBand, creditHtml, creditPaymentLines, creditSheet };',
    box,
  );
  const { creditBand, creditHtml, creditPaymentLines, creditSheet } = box.api;
  assert.deepEqual(
    [0, 30, 31, 60, 61, 90, 91].map((d) => creditBand(d)[1]),
    [
      '0–30 days',
      '0–30 days',
      '31–60 days',
      '31–60 days',
      '61–90 days',
      '61–90 days',
      'Over 90 days',
    ],
  );
  const payments = Array.from({ length: 7 }, (_, i) => ({
    date: `2026-12-0${i + 1}`,
    method: 'Cash',
    amount: 100,
    discount: 0,
  }));
  const x = { name: '<b>Ali', phone: '', balance: 900, since: '2026-09-01', days: 112, payments };
  const lines = creditPaymentLines(x);
  assert.equal(lines.length, 6);
  assert.match(lines[0], /07\/12\/2026/);
  assert.equal(lines[5], '+ 2 earlier · 200');
  const html = creditHtml({ asOf: '2026-12-22', rows: [x] });
  assert.match(html, /112 days/);
  assert.ok(html.includes('&lt;b>Ali') && !html.includes('<b>Ali'));
  // the bar above the list: groups are buttons, the name opens the ledger, the choice is written
  const picked = creditHtml(
    { asOf: '2026-12-22', rows: [], note: '2 days old' },
    { all: [{ ...x, src: 'ST', id: 5 }], ledger: true },
  );
  assert.match(picked, /cpBand\('91',''\)/);
  assert.match(picked, /2 days old/);
  assert.match(picked, /No customer for this choice/);
  const sheet = creditSheet({ asOf: '2026-12-22', rows: [x] });
  assert.equal(sheet.blocks[0].rows[0].red, true);
  assert.equal(sheet.blocks[1].rows.length, 7); // Excel has every payment
});
