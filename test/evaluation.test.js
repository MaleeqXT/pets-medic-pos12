// The evaluation of an account: how it buys and pays, what is open and how old (owner, 2026-12-08).
// Worked out from the full ledger; it only reads. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const history = require('../src/db/history');
const evaluation = require('../src/db/evaluation');

function historyFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-eval-'));
  const csv = (name, rows) =>
    fs.writeFileSync(
      path.join(dir, name + '.csv'),
      rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n') +
        '\r\n',
    );
  csv('tblcus', [
    ['cus_id', 'cus_name'],
    [2, 'ALI POULTRY'],
  ]);
  csv('tblcleadger', [
    ['c_id', 'v_date', 'v_id', 'v_type', 'v_detail', 'dr', 'cr'],
    [2, '2026-09-28 00:00:00', 7, 'Customer Reciept', ' Customer Receipt Voucher # 7', 0, 500],
    [2, '2026-10-01 00:00:00', '', 'Opening Balance', 'Opening Balance', 1000, 0],
    [2, '2026-10-03 00:00:00', 12, 'Sale Invoice', 'ND VACCINE ( 2.000@2250.0000)\r\n | ', 4500, 0],
    [2, '2026-11-05 00:00:00', 9, 'Customer Reciept', ' Customer Receipt Voucher # 9', 0, 2500],
  ]);
  csv('tblsupp', [
    ['sup_id', 'sup_name'],
    [1, 'HIVET International'],
  ]);
  csv('tblsupleadger', [
    ['s_id', 'v_id', 'v_type', 'v_det', 'dr', 'cr', 'v_date', 'l_det'],
    [
      1,
      3,
      'Supplier Payment',
      'Supplier Payment Voucher # 3 ,',
      0,
      40000,
      '2026-10-15 00:00:00',
      '',
    ],
  ]);
  const file = path.join(dir, 'history.sqlite');
  history.importFolder(dir, file);
  return file;
}
const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });
const cutoffCtx = at('2026-11-30 23:59:59');
function books() {
  const db = openDatabase(':memory:');
  // these books are about something else: they pay cash without first having any (the
  // cash-drawer rule has its own test, cashdrawer.test.js)
  db.prepare(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (\'ui\', \'{"controls":{"cashNeverNegative":false}}\')',
  ).run();
  master.setCutoff(db, '2026-11-30');
  const mk = (name, type, opening) =>
    master.saveParty(db, cutoffCtx, { name, type, business: 'khosa_traders', opening });
  return {
    db,
    ali: mk('Ali Poultry', 'customer', 2500),
    late: mk('Late Farm', 'customer', 9000),
    fresh: mk('Fresh Farm', 'customer'),
    hivet: mk('HIVET International', 'supplier'),
  };
}
const pay = (db, when, party, amount, direction = 'in') =>
  transactions.recordPayment(db, at(when), {
    party_id: party,
    direction,
    amount,
    payment_method: 'Cash',
  });

test('a customer with Retail Plus history: totals, rhythm, ageing and verdicts', () => {
  const historyPath = historyFile();
  const { db, ali } = books();
  pay(db, '2026-12-02 10:00:00', ali, 700);
  const before = db.prepare('SELECT count(*) n FROM ledger').get().n;
  const e = evaluation.evaluate(db, ali, { historyPath, today: '2026-12-10' });
  assert.equal(db.prepare('SELECT count(*) n FROM ledger').get().n, before, 'it only reads');

  assert.equal(e.balance, 1800);
  assert.equal(e.balance, reports.partyLedger(db, ali).balance, 'the balance is the books');
  assert.equal(e.since, '2026-09-28');
  assert.deepEqual(
    [e.totals.opening, e.totals.billed, e.totals.paid, e.totals.bills, e.totals.payments],
    [1000, 4500, 3700, 1, 3],
  );
  // opening + billed − paid = balance
  assert.equal(e.totals.opening + e.totals.billed - e.totals.paid, e.balance);
  assert.equal(e.totals.collected, 67.27);
  assert.deepEqual(e.lastPayment, {
    date: '2026-12-02',
    amount: 700,
    ref: e.lastPayment.ref,
    days: 8,
  });
  assert.equal(e.lastBill.date, '2026-10-03');
  assert.equal(e.lastBill.days, 68);
  assert.equal(e.rhythm.paymentGap, 33, 'gaps of 38 and 27 days');
  assert.equal(e.rhythm.longestPaymentGap, 38);
  // payments clear the oldest amount first: what is left is 1,800 of the 3 Oct bill
  assert.equal(e.open.oldest, '2026-10-03');
  assert.equal(e.open.days, 68);
  assert.deepEqual(
    e.open.ageing.map((a) => a.amount),
    [0, 0, 1800, 0],
  );
  assert.equal(
    e.open.ageing.reduce((a, b) => a + b.amount, 0),
    e.balance,
    'the ageing adds up to the balance',
  );
  assert.equal(e.activity.key, 'slow', 'no bill for 68 days');
  assert.equal(e.paying.key, 'slow', 'oldest unpaid older than 45 days');
  assert.equal(e.peak.balance, 5000);
  // month by month: the last month is this one and ends on the balance
  assert.equal(e.months.length, 12);
  assert.equal(e.months[11].month, '2026-12');
  assert.equal(e.months[11].paid, 700);
  assert.equal(e.months[11].balance, 1800);
  const oct = e.months.find((m) => m.month === '2026-10');
  assert.deepEqual([oct.billed, oct.paid, oct.balance], [4500, 0, 5000]);
  assert.ok(Array.isArray(e.products));
  assert.ok(e.notes.some((n) => /oldest unpaid bill is 68 days/.test(n.text)));
  assert.ok(!JSON.stringify(e).match(/cost|profit|margin/i), 'no cost or profit');
});

test('never paid and dormant: flagged; nothing due and suppliers: plain', () => {
  const historyPath = historyFile();
  const { db, late, fresh, hivet } = books();
  const l = evaluation.evaluate(db, late, { historyPath, today: '2027-03-15' });
  assert.equal(l.balance, 9000);
  assert.equal(l.lastPayment, null);
  assert.equal(l.paying.key, 'poor');
  assert.equal(l.open.ageing[3].amount, 9000, 'all of it is older than 90 days');
  assert.ok(l.notes.some((n) => n.tone === 'bad' && /never paid/.test(n.text)));

  const f = evaluation.evaluate(db, fresh, { historyPath, today: '2026-12-10' });
  assert.equal(f.balance, 0);
  assert.equal(f.activity.key, 'none');
  assert.equal(f.paying.key, 'clear');
  assert.deepEqual(
    f.open.ageing.map((a) => a.amount),
    [0, 0, 0, 0],
  );

  // a supplier: what we owe; the old Retail Plus ledger was not brought in, so it is not counted
  pay(db, '2026-12-05 09:00:00', hivet, 3000, 'out');
  const s = evaluation.evaluate(db, hivet, { historyPath, today: '2026-12-10' });
  assert.equal(s.supplier, true);
  assert.equal(s.balance, -3000);
  assert.equal(s.paying.key, 'advance');
  assert.equal(s.totals.paid, 3000, 'the 40,000 paid in Retail Plus is not in these books');
  assert.ok(s.notes.some((n) => /not brought into these books/.test(n.text)));
  const counter = evaluation.evaluate(db, hivet, {
    historyPath,
    suppliers: false,
    today: '2026-12-10',
  });
  assert.equal(counter.totals.paid, 3000);
  assert.equal(counter.history, null, "the counter does not get a supplier's old ledger");
  // no history file at all: still works
  assert.equal(
    evaluation.evaluate(db, hivet, { historyPath: null, today: '2026-12-10' }).balance,
    -3000,
  );
});
