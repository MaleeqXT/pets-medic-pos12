// One PC that works for both businesses, a whole day worked out by hand (owner, 2026-12-20):
// every report must show the same figures as the hand calculation.

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const staff = require('../src/db/staff');
const drill = require('../src/db/drill');
const branches = require('../src/db/branches');
const workbook = require('../src/db/workbook');
const { ownerReport } = require('../src/db/ownerreport');

const DAY = '2026-12-20';
const PM = 'pets_medic';
const KT = 'khosa_traders';

test('day-end, business report, branch figures and the Excel agree with a day worked by hand', () => {
  const db = openDatabase(':memory:');
  const open = { branch_id: 1, user_id: 1, datetime: '2026-12-18 23:59:59' };
  const now = { branch_id: 1, user_id: 1, datetime: `${DAY} 11:00:00` };
  const product = (code, business, price) =>
    Number(
      db
        .prepare(
          "INSERT INTO products (code, name, unit, sale_price, business) VALUES (?, ?, 'PCS', ?, ?)",
        )
        .run(code, code, price, business).lastInsertRowid,
    );
  const party = (name, type, business) =>
    Number(
      db
        .prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)')
        .run(name, type, business).lastInsertRowid,
    );
  const food = product('FOOD', PM, 850);
  const vaccine = product('VACCINE', KT, 1200);
  const ali = party('Ali', 'customer', PM);
  const farm = party('Farm', 'customer', KT);
  transactions.recordOpening(db, open, {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 10000,
  });
  transactions.recordOpening(db, open, { kind: 'party', party_id: ali, amount: 2000 });
  transactions.recordOpening(db, open, {
    kind: 'stock',
    product_id: food,
    qty: 10,
    unit_cost: 500,
  });
  transactions.recordOpening(db, open, {
    kind: 'stock',
    product_id: vaccine,
    qty: 5,
    unit_cost: 900,
  });

  // 3 × 850 = 2,550 − 50 bill discount = 2,500: 1,000 by JazzCash, 1,500 on credit
  const bill = transactions.recordSale(db, now, {
    business: PM,
    customer_id: ali,
    payment_method: 'JazzCash',
    paid: 1000,
    discount: 50,
    lines: [{ product_id: food, qty: 3, unit_price: 850 }],
  });
  const line = db.prepare('SELECT id FROM sale_lines WHERE sale_id = ?').pluck().get(bill.ref_id);
  // one comes back, 700 given back in cash
  transactions.recordSaleReturn(db, now, {
    sale_id: bill.ref_id,
    refund_method: 'Cash',
    note: 'opened',
    lines: [{ sale_line_id: line, qty: 1, amount: 700 }],
  });
  transactions.recordExpense(db, now, {
    business: PM,
    category: 'Tea',
    amount: 300,
    payment_method: 'Cash',
    note: 'tea',
  });
  // a discount at recovery is an expense, but no money goes out for it
  transactions.recordPayment(db, now, {
    party_id: ali,
    direction: 'in',
    amount: 500,
    payment_method: 'Cash',
    discount: 100,
    note: 'rounding',
  });
  // more discount than is still owed would invent an advance
  assert.throws(
    () =>
      transactions.recordPayment(db, now, {
        party_id: ali,
        direction: 'in',
        amount: 0,
        payment_method: 'Cash',
        discount: 99999,
        note: 'x',
      }),
    /only Rs 2,900 is left to settle/,
  );
  const worker = staff.saveStaff(db, now, {
    name: 'Worker',
    business: PM,
    role: 'staff',
    salary: 2000,
  });
  staff.recordAdvance(db, now, {
    staff_id: worker.id || worker,
    amount: 500,
    payment_method: 'Cash',
    note: 'asked',
  });
  // Khosa Traders' sale, kept on this same PC (its branch is a clinic)
  transactions.recordSale(db, now, {
    business: KT,
    customer_id: farm,
    payment_method: 'Credit',
    is_credit: true,
    paid: 0,
    lines: [{ product_id: vaccine, qty: 2, unit_price: 1200 }],
  });

  const dir = 'no-such-folder';
  const pm = drill.dayEnd(db, dir, { day: DAY, business: PM }).find((b) => b.src === 'ST');
  assert.equal(pm.revenue, 1800); // 2,500 − 700
  assert.deepEqual(pm.payBy, { JazzCash: 1000, Credit: 1500, Cash: -700 });
  // what sold, by unit: the return taken out, the bill discount shared, so it ties to the sales
  assert.deepEqual(
    pm.products.map((p) => [p.name, p.qty, p.returned, p.amount]),
    [['FOOD', 2, 1, 1800]],
  );
  assert.equal(pm.cash, 300); // 1,000 in, 700 given back
  const kt = drill.dayEnd(db, dir, { day: DAY, business: KT });
  assert.equal(kt.length, 1, 'no "no data yet" row beside the real one');
  assert.equal(kt[0].revenue, 2400);
  assert.deepEqual(kt[0].payBy, { Credit: 2400 });

  const report = ownerReport(db, dir, { cur: { from: DAY, to: DAY } });
  const cur = report.pets_medic.cur;
  assert.deepEqual(
    cur.products.map((p) => [p.name, p.qty, p.value, p.cost]),
    [['FOOD', 2, 1850, 1000]], // 2,550 − 700
  );
  assert.equal(cur.collected, 800); // 300 + 500 recovered
  assert.equal(cur.paidOut, 800); // 300 tea + 500 advance, not the 100 discount
  assert.equal(report.clinics.find((c) => c.code === 'ST').daily[DAY].shop, 1800);

  const all = branches.combined(db, dir, { from: DAY, to: DAY, business: PM });
  const st = all.branches.find((b) => b.code === 'ST');
  assert.equal(st.daily[DAY], 1800);
  assert.equal(st.top[0].qty, 2);

  const rows = Object.fromEntries(
    workbook
      .branchSheets(db, {
        from: DAY,
        to: DAY,
        business: PM,
        branch: { id: 1, name: 'Satellite Town' },
      })
      ['Money summary'].filter((r) => r.length === 2),
  );
  assert.equal(rows['Returned by customers'], -700);
  assert.equal(rows['Sales after returns'], 1800);
  assert.equal(rows['Sold on credit'], 1500);
});
