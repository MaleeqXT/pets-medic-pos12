// Day summary for the counter: only after a count, and it compares the count with the books
// (start of day + money in − money out). Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');

const PM = 'pets_medic';
const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });

function seed() {
  const db = openDatabase(':memory:');
  transactions.recordOpening(db, at('2026-10-31 23:59:59'), {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 10000,
  });
  // The day before: one expense, so the start of the day is 9,800.
  transactions.recordExpense(db, at('2026-11-01 12:00:00'), {
    business: PM,
    category: 'Tea',
    amount: 200,
    payment_method: 'Cash',
    note: 'tea',
  });
  return db;
}

test('the day summary waits for a count, then compares it with the books', () => {
  const db = seed();
  const day = '2026-11-02';
  assert.throws(() => reports.daySummary(db, 1, day), /Count the money first/);

  transactions.recordExpense(db, at(`${day} 10:00:00`), {
    business: PM,
    category: 'Tea',
    amount: 300,
    payment_method: 'Cash',
    note: 'tea',
  });
  transactions.recordOpening(db, at(`${day} 11:00:00`), {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 1000,
  });
  // Counted 450 short of the 10,500 the books expect.
  transactions.recordCashCount(db, at(`${day} 20:00:00`), { counts: { Cash: 10050 } });
  // An entry after the count is left out of the comparison and reported.
  transactions.recordExpense(db, at(`${day} 21:00:00`), {
    business: PM,
    category: 'Tea',
    amount: 50,
    payment_method: 'Cash',
    note: 'late tea',
  });

  const s = reports.daySummary(db, 1, day);
  assert.equal(s.methods.length, 1);
  const cash = s.methods[0];
  assert.equal(cash.method, 'Cash');
  assert.equal(cash.opening, 9800);
  assert.equal(cash.in, 1000);
  assert.equal(cash.out, 300);
  assert.equal(cash.expected, 10500);
  assert.equal(cash.opening + cash.in - cash.out, cash.expected);
  assert.equal(cash.counted, 10050);
  assert.equal(cash.difference, -450);
  assert.equal(s.entriesAfterCount, 1);
});
