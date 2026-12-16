// Recovery end to end (audit 2026-12-16): a credit sale, then a part payment in cash and the rest
// by bank with a reference. After every step the customer's balance must agree in the ledger, the
// party balances, the statement, Who owes (ageing and balances as on a day) and the bank receipts.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const balances = require('../src/db/balances');

const PM = 'pets_medic';
const DAY = '2026-12-10';
const at = (time) => ({ branch_id: 1, user_id: 1, datetime: `${DAY} ${time}` });

function seed() {
  const db = openDatabase(':memory:');
  const id = (r) => Number(r.lastInsertRowid);
  const food = id(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('F1', 'Cat food', 'PCS', 1000, ?)",
      )
      .run(PM),
  );
  const add = db.prepare("INSERT INTO parties (name, type, business) VALUES (?, 'customer', ?)");
  return { db, food, farm: id(add.run('Recovery Farm', PM)), other: id(add.run('Other', PM)) };
}

// Every place that shows what the customer owes.
function owed(db, partyId) {
  const ledger = db
    .prepare(
      "SELECT round(coalesce(sum(debit) - sum(credit), 0), 2) FROM ledger WHERE account = 'ar' AND party_id = ?",
    )
    .pluck()
    .get(partyId);
  const party = reports.partyBalances(db, { business: PM }).find((p) => p.id === partyId);
  const statement = reports.partyLedger(db, partyId, {});
  const ageing = reports.ageing(db, { side: 'ar', business: PM, asOf: DAY });
  const aged = (ageing.rows || ageing).find((r) => (r.id ?? r.party_id) === partyId);
  const asOf = balances.balancesAsOf(db, { side: 'ar', business: PM, asOf: DAY });
  const listed = (asOf.rows || asOf).find((r) => (r.id ?? r.party_id) === partyId);
  return {
    ledger,
    party: party ? party.ar : 0,
    statement: statement.balance ?? statement.closing,
    ageing: aged ? (aged.balance ?? aged.total) : 0,
    whoOwes: listed ? listed.balance : 0,
    rows: (statement.rows || statement.entries).length,
  };
}
function expectOwed(db, partyId, amount, rows) {
  const o = owed(db, partyId);
  for (const k of ['ledger', 'party', 'statement', 'ageing', 'whoOwes'])
    assert.ok(
      Math.abs(o[k] - amount) < 0.001,
      `${k}: expected ${amount}, got ${JSON.stringify(o)}`,
    );
  assert.equal(o.rows, rows, 'statement lines');
  const books = db.prepare('SELECT round(sum(debit) - sum(credit), 2) FROM ledger').pluck().get();
  assert.equal(books, 0, 'books balance');
}

test('credit sale, part cash, rest by bank with a reference: every view agrees', () => {
  const { db, food, farm, other } = seed();
  transactions.recordSale(db, at('09:00:00'), {
    business: PM,
    payment_method: 'Credit',
    customer_id: farm,
    lines: [{ product_id: food, qty: 1 }],
  });
  expectOwed(db, farm, 1000, 1);

  transactions.recordPayment(db, at('10:00:00'), {
    party_id: farm,
    direction: 'in',
    amount: 400,
    payment_method: 'Cash',
  });
  expectOwed(db, farm, 600, 2);

  // a reference already used by another customer, in any case or spacing, is refused
  transactions.recordPayment(db, at('10:30:00'), {
    party_id: other,
    direction: 'in',
    amount: 50,
    payment_method: 'Bank',
    bank_ref: 'TID-777',
  });
  const bank = (ref) =>
    transactions.recordPayment(db, at('11:00:00'), {
      party_id: farm,
      direction: 'in',
      amount: 600,
      payment_method: 'Bank',
      bank_ref: ref,
    });
  assert.throws(() => bank(''), /bank reference/);
  assert.throws(() => bank('   '), /bank reference/);
  assert.throws(() => bank('TID-777'), /already recorded/);
  assert.throws(() => bank('  tid-777 '), /already recorded/);
  expectOwed(db, farm, 600, 2); // nothing was saved by the refused tries

  const paid = bank('TID-778');
  expectOwed(db, farm, 0, 3);
  assert.throws(
    () => bank('TID-778'),
    /already recorded/,
    'the same receipt cannot be saved twice',
  );

  const listed = reports.bankReceipts(db, { from: DAY, to: DAY, business: PM });
  assert.deepEqual(listed.map((r) => r.ref).sort(), ['TID-777', 'TID-778']);

  // a reversed bank payment frees its reference, and the customer owes again
  transactions.reverse(
    db,
    at('12:00:00'),
    'payments',
    paid.ref_id ?? paid.id ?? paid,
    'wrong amount',
  );
  expectOwed(db, farm, 600, 4);
  bank('TID-778');
  expectOwed(db, farm, 0, 5);
});
