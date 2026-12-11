// A statement starts with the opening balance even when bills are entered on the cut-off day
// (found while checking the app on real Khosa Traders data, 2026-12-07). Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');

test('statement: the opening balance comes first on the cut-off day', () => {
  const db = openDatabase(':memory:');
  master.setCutoff(db, '2026-12-07');
  const opening = { branch_id: 1, user_id: 2, datetime: '2026-12-07 23:59:59' };
  const id = master.saveParty(db, opening, {
    name: 'Maher Tehseen',
    type: 'customer',
    business: 'khosa_traders',
    opening: 100000,
  });
  // the shop takes a payment the same afternoon, before the opening's time stamp
  transactions.recordPayment(
    db,
    { branch_id: 1, user_id: 1, datetime: '2026-12-07 17:50:00' },
    { party_id: id, direction: 'in', amount: 30000, payment_method: 'Cash' },
  );
  const st = reports.partyLedger(db, id);
  assert.equal(st.rows[0].refTable, 'opening_entries');
  assert.deepEqual(
    st.rows.map((r) => r.balance),
    [100000, 70000],
    'the running balance never goes negative',
  );
  assert.equal(st.balance, 70000);
  // a statement that starts the next day brings the whole balance forward
  const next = reports.partyLedger(db, id, { from: '2026-12-08' });
  assert.equal(next.broughtForward, 70000);
  assert.equal(next.rows.length, 0);
});
