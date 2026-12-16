// Cash never goes below zero (owner, 2026-12-16): an entry may not take more cash out of a
// branch's drawer than it holds. One drawer per branch for both businesses (as at the day
// count); Bank and the other methods are not checked; reversals and openings never get stuck;
// the owner can switch the rule off in Settings → Shop → Counter controls.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const controls = require('../src/db/controls');

let n = 0;
const at = (branch_id = 1) => ({
  branch_id,
  user_id: 1,
  datetime: `2026-12-16 10:${String(n++).padStart(2, '0')}:00`,
});
function books() {
  const db = openDatabase(':memory:');
  const product = (business) =>
    Number(
      db
        .prepare(
          "INSERT INTO products (code, name, unit, sale_price, is_service, business) VALUES (?, 'Fee', 'PCS', 1000, 1, ?)",
        )
        .run(`F-${business}`, business).lastInsertRowid,
    );
  const ids = { pets_medic: product('pets_medic'), khosa_traders: product('khosa_traders') };
  const sale = (amount, { business = 'pets_medic', branch = 1, method = 'Cash' } = {}) =>
    transactions.recordSale(db, at(branch), {
      business,
      payment_method: method,
      paid: amount,
      lines: [{ product_id: ids[business], qty: 1, unit_price: amount, price_reason: 'test' }],
    });
  const expense = (amount, { business = 'pets_medic', method = 'Cash' } = {}) =>
    transactions.recordExpense(db, at(), {
      business,
      category: 'Tea',
      amount,
      payment_method: method,
      note: 'test',
    });
  return { db, sale, expense };
}
const drawer = /cash is in the drawer/;

test('an empty drawer pays nothing out in cash; other methods are not a drawer', () => {
  const { expense } = books();
  assert.throws(() => expense(500), /Only Rs 0 cash is in the drawer, so Rs 500 cannot be paid/);
  assert.doesNotThrow(() => expense(500, { method: 'Bank' }));
  assert.doesNotThrow(() => expense(500, { method: 'JazzCash' }));
});

test('cash out up to what came in, not a rupee more', () => {
  const { db, sale, expense } = books();
  sale(1000);
  expense(600);
  assert.throws(() => expense(600), /Only Rs 400 cash is in the drawer, so Rs 600/);
  expense(400); // exactly what is left
  const left = db
    .prepare("SELECT sum(debit) - sum(credit) v FROM ledger WHERE account = 'money:Cash'")
    .get().v;
  assert.equal(left, 0);
  // a refused entry leaves nothing behind
  assert.equal(db.prepare('SELECT count(*) n FROM expenses').get().n, 2);
});

test('one drawer per branch for both businesses; another branch does not fill it', () => {
  const { sale, expense } = books();
  sale(1000, { business: 'pets_medic' });
  // Khosa Traders paying from the same drawer is fine while the drawer holds it
  assert.doesNotThrow(() => expense(700, { business: 'khosa_traders' }));
  sale(5000, { branch: 2 }); // Queens Road's cash is in Queens Road's drawer
  assert.throws(() => expense(500), drawer);
});

test('reversals and opening cash are never stopped', () => {
  const { db, sale, expense } = books();
  const s = sale(1000);
  expense(1000);
  // the drawer is empty, but a wrong cash bill must still be correctable
  assert.doesNotThrow(() => transactions.reverse(db, at(), 'sales', s.ref_id, 'Wrong bill'));
  assert.doesNotThrow(() =>
    transactions.recordOpening(
      db,
      { branch_id: 1, user_id: 1, datetime: '2026-11-30 23:59:59' },
      {
        kind: 'cash',
        business: 'pets_medic',
        payment_method: 'Cash',
        amount: 2000,
      },
    ),
  );
  assert.doesNotThrow(() => expense(1000)); // the opening cash is in the drawer now
});

test('the owner can switch the rule off; it is on unless switched off', () => {
  const { db, expense } = books();
  assert.equal(controls.getControls(db).cashNeverNegative, true);
  assert.equal(controls.cleanControls({}).cashNeverNegative, true);
  db.prepare(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (\'ui\', \'{"controls":{"cashNeverNegative":false}}\')',
  ).run();
  assert.equal(controls.getControls(db).cashNeverNegative, false);
  assert.doesNotThrow(() => expense(500));
});
