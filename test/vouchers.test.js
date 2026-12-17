// Vouchers (cash-out, transfer, other income, journal), payment discounts, orders and
// the comparison summaries. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: expected ${b}, got ${a}`);
const cut = { branch_id: 1, user_id: 1, datetime: '2026-11-30 23:59:59' };
const day = { branch_id: 1, user_id: 1, datetime: '2026-12-01 10:00:00' };
const PM = 'pets_medic',
  KT = 'khosa_traders';

test('sales insights respect mid-month cutoffs, business and payment reversal dates', () => {
  const { db, ids } = seed();
  const later = { ...day, datetime: '2026-12-12 10:00:00' };
  const pay = transactions.recordPayment(db, day, {
    business: PM,
    party_id: ids.farhan,
    direction: 'in',
    amount: 9999.75,
    payment_method: 'Cash',
  });
  transactions.reverse(db, later, 'payments', pay.ref_id, 'cancelled');
  transactions.recordOpd(db, later, {
    business: PM,
    payment_method: 'Cash',
    services: [{ name: 'Checkup', fee: 45.25 }],
  });
  const month = (to, business) => reports.monthlySeries(db, { to, months: 2, business }).at(-1);
  const mid = month('2026-12-05', PM);
  assert.equal(mid.opd, 0);
  assert.equal(mid.recovered, 9999.75);
  const owing = (asOf) =>
    reports.ageing(db, { business: PM, side: 'ar', asOf }).find((p) => p.party_id === ids.farhan);
  assert.equal(owing('2026-12-05').balance, 0.25);
  assert.equal(owing('2026-12-05').lastPaid, '2026-12-01');
  assert.equal(owing('2026-12-12').balance, 10000);
  assert.equal(owing('2026-12-12').lastPaid, null);
  assert.equal(month('2026-12-31', PM).opd, 45.25);
  assert.equal(month('2026-12-31', KT).opd, 0);
  db.close();
});

test('cash book includes actual payroll payments in time order and reconciles with the day book', () => {
  const { db } = seed();
  const drill = require('../src/db/drill');
  const staff = require('../src/db/staff');
  const id = staff.saveStaff(db, day, {
    name: 'Test staff',
    business: PM,
    role: 'staff',
    salary: 100,
  });
  const date = '2026-12-01';
  const at = (time) => ({ ...day, datetime: date + ' ' + time });
  transactions.recordVoucher(db, at('18:00:00'), {
    kind: 'cashout',
    business: PM,
    amount: 50.25,
    destination: 'other_business',
    taken_by: 'Ali',
    note: 'Evening transfer',
  });
  staff.recordAdvance(db, day, { staff_id: id, amount: 10.25, payment_method: 'Cash' });
  staff.paySalary(db, at('16:00:00'), {
    staff_id: id,
    month: '2026-12',
    payment_method: 'Cash',
    paid: 89.75,
    advance_cut: 10.25,
  });
  const cash = (business) =>
    drill.dayBook(db, '', { view: 'cash', business, from: date, to: date });
  const local = (business) => drill.dayBook(db, '', { day: date, business })[0];
  const pm = cash(PM);
  assert.deepEqual(
    pm.rows.map((r) => r.credit),
    [10.25, 89.75, 50.25],
  );
  assert.equal(
    pm.opening[0].balance - pm.rows.reduce((sum, r) => sum + r.credit, 0),
    local(PM).money[0].end,
  );
  assert.equal(cash(KT).rows[0].debit, 50.25);
  assert.equal(local(KT).records[0].table, 'vouchers');
  db.close();
});

test('day book retains a small opening and reconciles drawer differences against both businesses', () => {
  const { db } = seed();
  const drill = require('../src/db/drill');
  transactions.recordVoucher(db, cut, {
    kind: 'transfer',
    business: PM,
    from_method: 'Cash',
    to_method: 'Bank',
    amount: 0.25,
  });
  transactions.recordCashCount(db, day, { counts: { Cash: 120000, Safe: 0 } });
  const date = '2026-12-01';
  const local = drill.dayBook(db, '', { day: date, business: PM })[0];
  assert.equal(local.money.find((r) => r.method === 'Bank').start, 0.25);
  assert.equal(local.money.find((r) => r.method === 'Safe').end, 0);
  assert.equal(local.counts[0].expected, 119999.75);
  const checks = reports.exceptions(db, { from: date, to: date, business: PM, branch_id: 1 });
  assert.equal(checks.find((r) => r.key === 'cash_variance').rows[0].difference, 0.25);
  db.close();
});

function seed() {
  const db = openDatabase(':memory:');
  const party = db.prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)');
  const prod = db.prepare(
    'INSERT INTO products (code, name, unit, sale_price, business) VALUES (?, ?, ?, ?, ?)',
  );
  const id = (r) => Number(r.lastInsertRowid);
  const ids = {
    farhan: id(party.run('Farhan Qureshi', 'customer', PM)),
    vaksindo: id(party.run('Vaksindo', 'supplier', KT)),
    dealer: id(party.run('Ali Poultry', 'customer', KT)),
    vaccine: id(prod.run('V1', 'ND vaccine 1000 dose', 'PCS', 2000, KT)),
  };
  transactions.recordOpening(db, cut, {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 100000,
  });
  transactions.recordOpening(db, cut, {
    kind: 'cash',
    business: KT,
    payment_method: 'Cash',
    amount: 20000,
  });
  transactions.recordOpening(db, cut, { kind: 'party', party_id: ids.farhan, amount: 10000 });
  transactions.recordOpening(db, cut, { kind: 'party', party_id: ids.vaksindo, amount: 50000 });
  return { db, ids };
}

function assertBooks(db) {
  for (const business of [PM, KT, undefined]) {
    const bs = reports.balanceSheet(db, { business });
    assert.ok(
      Math.abs(bs.difference) < 1,
      `${business || 'combined'} does not balance: ${JSON.stringify(bs)}`,
    );
  }
  const unbalanced = db
    .prepare(
      `SELECT ref_table, ref_id, business FROM ledger GROUP BY ref_table, ref_id, business
                                 HAVING abs(sum(debit) - sum(credit)) > 0.001`,
    )
    .all();
  assert.deepEqual(unbalanced, []);
}
const cash = (db, business, m = 'Cash') => reports.balanceSheet(db, { business }).money[m] || 0;

test('cash-out to safe, bank and owner', () => {
  const { db } = seed();
  transactions.recordVoucher(db, day, {
    kind: 'cashout',
    business: PM,
    amount: 30000,
    destination: 'Safe',
    taken_by: 'Rashid',
    note: 'too much in drawer',
  });
  transactions.recordVoucher(db, day, {
    kind: 'cashout',
    business: PM,
    amount: 20000,
    destination: 'Bank',
    taken_by: 'Rashid',
    note: 'deposit',
  });
  transactions.recordVoucher(db, day, {
    kind: 'cashout',
    business: PM,
    amount: 5000,
    destination: 'drawings',
    taken_by: 'Adil',
    note: 'home expense',
  });
  near(cash(db, PM), 45000, 'till');
  near(cash(db, PM, 'Safe'), 30000, 'safe');
  near(cash(db, PM, 'Bank'), 20000, 'bank');
  const bs = reports.balanceSheet(db, { business: PM });
  near(bs.drawings, 5000, 'drawings');
  near(reports.profitAndLoss(db, { business: PM }).netProfit, 0, 'drawings are not an expense');
  assertBooks(db);

  assert.throws(
    () =>
      transactions.recordVoucher(db, day, {
        kind: 'cashout',
        business: PM,
        amount: 100,
        destination: 'Safe',
        note: 'x',
      }),
    /Who took/,
  );
  assert.throws(
    () =>
      transactions.recordVoucher(db, day, {
        kind: 'cashout',
        business: PM,
        amount: 100,
        destination: 'Safe',
        taken_by: 'R',
      }),
    /reason/,
  );
  assert.throws(
    () =>
      transactions.recordVoucher(db, day, {
        kind: 'cashout',
        business: PM,
        amount: 100,
        destination: 'Moon',
        taken_by: 'R',
        note: 'x',
      }),
    /where/,
  );
});

test('cash-out to the other business: each side owes / is owed, combined nets to zero', () => {
  const { db } = seed();
  const v = transactions.recordVoucher(db, day, {
    kind: 'cashout',
    business: PM,
    amount: 15000,
    destination: 'other_business',
    taken_by: 'Rashid',
    note: 'Vaksindo payment',
  });
  near(cash(db, PM), 85000, 'PM till');
  near(cash(db, KT), 35000, 'KT cash');
  near(reports.balanceSheet(db, { business: PM }).dueFromOtherBusiness, 15000, 'KT owes PM');
  near(
    reports.balanceSheet(db, { business: KT }).dueToOtherBusiness,
    15000,
    'KT owes PM (KT side)',
  );
  const both = reports.balanceSheet(db, {});
  assert.equal(both.dueFromOtherBusiness, 0);
  assert.equal(both.dueToOtherBusiness, 0);
  assertBooks(db);

  // Reversal undoes both sides.
  transactions.reverse(db, day, 'vouchers', v.ref_id, 'wrong business');
  near(cash(db, PM), 100000, 'PM till after reversal');
  near(cash(db, KT), 20000, 'KT cash after reversal');
  assert.equal(reports.balanceSheet(db, { business: KT }).dueToOtherBusiness, 0);
  assertBooks(db);
});

test('transfer, other income and journal', () => {
  const { db, ids } = seed();
  transactions.recordVoucher(db, day, {
    kind: 'transfer',
    business: PM,
    from_method: 'Cash',
    to_method: 'JazzCash',
    amount: 4000,
  });
  near(cash(db, PM, 'JazzCash'), 4000, 'wallet');
  transactions.recordVoucher(db, day, {
    kind: 'income',
    business: PM,
    to_method: 'Cash',
    amount: 1200,
    note: 'scrap cartons sold',
  });
  near(reports.profitAndLoss(db, { business: PM }).otherIncome, 1200, 'other income');
  near(
    reports.profitAndLoss(db, { business: PM }).netProfit,
    1200,
    'net profit includes other income',
  );

  // Write off 500 of Farhan's balance as a bad debt.
  transactions.recordVoucher(db, day, {
    kind: 'journal',
    business: PM,
    note: 'Farhan: old balance written off (owner approved)',
    lines: [
      { account: 'expense:Bad debts', debit: 500 },
      { account: 'ar', party_id: ids.farhan, credit: 500 },
    ],
  });
  assert.equal(reports.partyLedger(db, ids.farhan).balance, 9500);
  assertBooks(db);

  assert.throws(
    () =>
      transactions.recordVoucher(db, day, {
        kind: 'journal',
        business: PM,
        note: 'x',
        lines: [
          { account: 'inventory', debit: 1 },
          { account: 'capital', credit: 1 },
        ],
      }),
    /cannot be used/,
  );
  assert.throws(
    () =>
      transactions.recordVoucher(db, day, {
        kind: 'journal',
        business: PM,
        note: 'x',
        lines: [
          { account: 'capital', debit: 2 },
          { account: 'drawings', credit: 1 },
        ],
      }),
    /Unbalanced/,
  );
  assert.throws(
    () =>
      transactions.recordVoucher(db, day, {
        kind: 'journal',
        business: PM,
        note: 'x',
        lines: [
          { account: 'ar', party_id: ids.vaksindo, debit: 1 },
          { account: 'capital', credit: 1 },
        ],
      }),
    /not a customer|belongs to/,
  );
});

test('recovery with discount allowed, supplier payment with discount received', () => {
  const { db, ids } = seed();
  transactions.recordPayment(db, day, {
    party_id: ids.farhan,
    direction: 'in',
    amount: 9500,
    discount: 500,
    payment_method: 'Cash',
    note: 'settled, 500 off',
  });
  assert.equal(reports.partyLedger(db, ids.farhan).balance, 0);
  near(
    reports.profitAndLoss(db, { business: PM }).expenses['Discount allowed'],
    500,
    'discount allowed',
  );
  transactions.recordPayment(db, day, {
    party_id: ids.vaksindo,
    direction: 'out',
    amount: 49000,
    discount: 1000,
    payment_method: 'Cash',
    note: 'early payment discount',
  });
  assert.equal(reports.partyLedger(db, ids.vaksindo).balance, 0);
  near(reports.profitAndLoss(db, { business: KT }).otherIncome, 1000, 'discount received');
  assert.throws(
    () =>
      transactions.recordPayment(db, day, {
        party_id: ids.farhan,
        direction: 'in',
        amount: 10,
        discount: 5,
        payment_method: 'Cash',
      }),
    /why/,
  );
  assertBooks(db);
});

test('orders are paperwork: no ledger rows, only status can change', () => {
  const { db, ids } = seed();
  const id = transactions.recordOrder(db, day, {
    kind: 'purchase',
    party_id: ids.vaksindo,
    lines: [{ product_id: ids.vaccine, qty: 50, price: 1500 }],
  });
  assert.equal(db.prepare("SELECT count(*) n FROM ledger WHERE ref_table = 'orders'").get().n, 0);
  assert.throws(
    () => db.prepare('UPDATE orders SET party_id = ? WHERE id = ?').run(ids.dealer, id),
    /status/,
  );
  assert.throws(() => db.prepare('DELETE FROM orders WHERE id = ?').run(id), /never deleted/);
  assert.throws(() => transactions.setOrderStatus(db, id, 'cancelled', {}), /why/);
  transactions.setOrderStatus(db, id, 'done', { done_ref: 'purchases #1' });
  assert.throws(
    () => transactions.setOrderStatus(db, id, 'cancelled', { note: 'x' }),
    /already done/,
  );
  assert.throws(
    () =>
      transactions.recordOrder(db, day, {
        kind: 'sale',
        party_id: ids.vaksindo,
        lines: [{ product_id: ids.vaccine, qty: 1 }],
      }),
    /not a customer/,
  );
});

test('period summary and monthly series', () => {
  const { db, ids } = seed();
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.vaccine,
    qty: 100,
    unit_cost: 1500,
  });
  transactions.recordSale(db, day, {
    business: KT,
    customer_id: ids.dealer,
    payment_method: 'Credit',
    lines: [{ product_id: ids.vaccine, qty: 10 }],
  });
  transactions.recordSale(
    db,
    { ...day, datetime: '2026-11-15 10:00:00' },
    { business: KT, payment_method: 'Cash', lines: [{ product_id: ids.vaccine, qty: 2 }] },
  );
  const dec = reports.periodSummary(db, { from: '2026-12-01', to: '2026-12-31', business: KT });
  assert.equal(dec.sales, 20000);
  assert.equal(dec.creditGiven, 20000);
  assert.equal(dec.grossProfit, 5000);
  assert.equal(dec.salesBills, 1);
  const series = reports.monthlySeries(db, { to: '2026-12-31', months: 3, business: KT });
  assert.deepEqual(
    series.map((m) => m.month),
    ['2026-10', '2026-11', '2026-12'],
  );
  assert.equal(series[1].sales, 4000);
});
