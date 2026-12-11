// Money received by bank transfer: the bank reference is required, used once, and listed for
// the accountant. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');

const KT = 'khosa_traders';
const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });

function seed() {
  const db = openDatabase(':memory:');
  const farm = Number(
    db
      .prepare(
        "INSERT INTO parties (name, type, business, farm_name) VALUES ('Ali Poultry', 'customer', ?, 'Ali Farms')",
      )
      .run(KT).lastInsertRowid,
  );
  transactions.recordOpening(db, at('2026-10-31 23:59:59'), {
    kind: 'party',
    party_id: farm,
    amount: 50000,
  });
  return { db, farm };
}
const pay = (db, farm, dt, extra) =>
  transactions.recordPayment(db, at(dt), {
    party_id: farm,
    direction: 'in',
    amount: 20000,
    payment_method: 'Bank',
    ...extra,
  });

test('a bank recovery needs the reference from the receipt, and each reference is used once', () => {
  const { db, farm } = seed();
  assert.throws(() => pay(db, farm, '2026-11-05 10:00:00', {}), /bank reference/);
  const first = pay(db, farm, '2026-11-05 10:00:00', {
    bank_ref: 'TID 99812',
    bank_account: 'HBL KT',
  });
  assert.throws(
    () => pay(db, farm, '2026-11-06 10:00:00', { bank_ref: 'tid  99812' }),
    /already recorded \(Ali Poultry, 2026-11-05\)/,
  );
  // A cash recovery needs no reference.
  transactions.recordPayment(db, at('2026-11-06 11:00:00'), {
    party_id: farm,
    direction: 'in',
    amount: 1000,
    payment_method: 'Cash',
  });

  let list = reports.bankReceipts(db, { from: '2026-11-01', to: '2026-11-30', business: KT });
  assert.equal(list.length, 1);
  assert.deepEqual(
    [list[0].customer, list[0].farm, list[0].amount, list[0].ref, list[0].account],
    ['Ali Poultry', 'Ali Farms', 20000, 'TID 99812', 'HBL KT'],
  );

  // Entered against the wrong customer: reverse it, and the reference can be used again.
  transactions.reverse(db, at('2026-11-07 09:00:00'), 'payments', first.ref_id, 'wrong customer');
  assert.equal(reports.bankReceipts(db, { from: '2026-11-01', to: '2026-11-30' }).length, 0);
  pay(db, farm, '2026-11-07 09:05:00', { bank_ref: 'TID 99812' });
  list = reports.bankReceipts(db, { from: '2026-11-01', to: '2026-11-30' });
  assert.equal(list.length, 1);

  assert.equal(reports.balanceSheet(db, { business: KT }).money.Bank, 20000);
  assert.ok(Math.abs(reports.balanceSheet(db, {}).difference) < 1);
});
