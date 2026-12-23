// Closing days and months: what is locked, how a later correction is recorded. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const periods = require('../src/db/periods');
const reports = require('../src/db/reports');

const PM = 'pets_medic';
const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });

function seed() {
  const db = openDatabase(':memory:');
  transactions.recordOpening(db, at('2026-10-31 23:59:59'), {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 50000,
  });
  return db;
}
const expense = (db, datetime, amount = 100) =>
  transactions.recordExpense(db, at(datetime), {
    business: PM,
    category: 'Tea',
    amount,
    payment_method: 'Cash',
    note: 'tea',
  }).ref_id;

test('a closed day takes no new entries until it is reopened with a reason', () => {
  const db = seed();
  expense(db, '2026-11-02 10:00:00');
  periods.closeDay(db, at(), '2026-11-02');
  assert.throws(() => expense(db, '2026-11-02 18:00:00'), /has been closed/);
  assert.throws(() => periods.reopenDay(db, at(), '2026-11-02', ''), /why/);
  periods.reopenDay(db, at(), '2026-11-02', 'late bill');
  expense(db, '2026-11-02 18:30:00');
  assert.throws(
    () => periods.closeDay(db, at(), '2026-11-02') && periods.closeDay(db, at(), '2026-11-02'),
    /already closed/,
  );
});

test('an entry from a closed day is corrected today; the closed day keeps its figures', () => {
  const db = seed();
  const id = expense(db, '2026-11-02 10:00:00', 300);
  periods.closeDay(db, at(), '2026-11-02');
  const before = reports.periodSummary(db, {
    from: '2026-11-02',
    to: '2026-11-02',
    business: PM,
  }).expenses;
  transactions.reverse(db, at('2026-11-05 09:00:00'), 'expenses', id, 'wrong amount');
  assert.equal(
    reports.periodSummary(db, { from: '2026-11-02', to: '2026-11-02', business: PM }).expenses,
    before,
  );
  assert.equal(
    reports.periodSummary(db, { from: '2026-11-05', to: '2026-11-05', business: PM }).expenses,
    -300,
  );
});

test('a closed month takes nothing new and cannot be reversed into', () => {
  const db = seed();
  const id = expense(db, '2026-11-10 10:00:00');
  periods.closeMonth(db, at(), '2026-11');
  assert.throws(() => expense(db, '2026-11-20 10:00:00'), /closed/);
  assert.throws(
    () => transactions.reverse(db, at('2026-12-02 10:00:00'), 'expenses', id, 'oops'),
    /reopen that month/,
  );
  assert.throws(() => periods.reopenDay(db, at(), '2026-11-10', 'x'), /not closed|month/);
  expense(db, '2026-12-02 10:00:00');
  periods.reopenMonth(db, at(), '2026-11', 'supplier bill found');
  transactions.reverse(db, at('2026-12-02 11:00:00'), 'expenses', id, 'oops');
  const h = periods.history(db, 1);
  assert.deepEqual(
    h.months.map((m) => m.action),
    ['reopen', 'close'],
  );
});

test('close and reopen events can never be edited or deleted', () => {
  const db = seed();
  periods.closeDay(db, at(), '2026-11-03');
  assert.throws(() => db.prepare("UPDATE day_closes SET action = 'reopen'").run(), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM day_closes').run(), /append-only/);
});

test('ageing sets payments against the oldest bills first', () => {
  const db = seed();
  const farm = Number(
    db
      .prepare(
        "INSERT INTO parties (name, type, business) VALUES ('Ali Poultry', 'customer', 'khosa_traders')",
      )
      .run().lastInsertRowid,
  );
  const sup = Number(
    db
      .prepare(
        "INSERT INTO parties (name, type, business) VALUES ('HIVET', 'supplier', 'pets_medic')",
      )
      .run().lastInsertRowid,
  );
  transactions.recordOpening(db, at('2026-10-31 23:59:59'), {
    kind: 'party',
    party_id: farm,
    amount: 10000,
  }); // 10,000 from October
  transactions.recordOpening(db, at('2026-10-31 23:59:59'), {
    kind: 'party',
    party_id: sup,
    amount: 7000,
  });
  const prod = Number(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('V1', 'Vaccine', 'PCS', 1000, 'khosa_traders')",
      )
      .run().lastInsertRowid,
  );
  transactions.recordSale(db, at('2026-12-20 10:00:00'), {
    business: 'khosa_traders',
    payment_method: 'Credit',
    customer_id: farm,
    lines: [{ product_id: prod, qty: 4 }],
  });
  transactions.recordPayment(db, at('2026-12-21 10:00:00'), {
    party_id: farm,
    direction: 'in',
    amount: 6000,
    payment_method: 'Bank',
    bank_ref: 'TID 1',
  });
  const [r] = reports.ageing(db, { side: 'ar', asOf: '2027-01-05' });
  assert.equal(r.balance, 8000);
  assert.equal(r.d61_90, 4000); // what is left of the October balance (66 days old)
  assert.equal(r.d0_30, 4000); // the December bill
  assert.equal(r.lastPaid, '2026-12-21');
  const [s] = reports.ageing(db, { side: 'ap', asOf: '2027-01-05' });
  assert.equal(s.name, 'HIVET');
  assert.equal(s.d61_90, 7000);
});

test('a branch transfer moves stock at the sender cost and the branch accounts cancel out', () => {
  // Two PCs: Satellite Town (branch 1) sends to Queens Road (branch 2).
  const st = seed(),
    qr = openDatabase(':memory:');
  const st1 = (dt) => ({ branch_id: 1, user_id: 1, datetime: dt }),
    qr1 = (dt) => ({ branch_id: 2, user_id: 1, datetime: dt });
  const add = (db) =>
    Number(
      db
        .prepare(
          "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('F1', 'Cat food', 'PCS', 1500, 'pets_medic')",
        )
        .run().lastInsertRowid,
    );
  const pST = add(st),
    pQR = add(qr);
  transactions.recordPurchase(st, st1('2026-11-01 10:00:00'), {
    business: PM,
    paid: 10000,
    payment_method: 'Cash',
    lines: [{ product_id: pST, qty: 10, unit_cost: 1000 }],
  });
  const out = transactions.recordTransferOut(st, st1('2026-11-03 10:00:00'), {
    business: PM,
    to_branch_id: 2,
    lines: [{ product_id: pST, qty: 4 }],
  });
  const note = transactions.transferNote(st, out.ref_id);
  assert.equal(note.transfer_no, 'ST-1');
  assert.throws(
    () => transactions.recordTransferIn(st, st1('2026-11-03 12:00:00'), note),
    /sent to Queens Road/,
  );
  const got = transactions.recordTransferIn(qr, qr1('2026-11-04 10:00:00'), note, {
    received: { F1: 3 },
  });
  assert.deepEqual(got.short, ['Cat food short 1']);
  assert.throws(
    () => transactions.recordTransferIn(qr, qr1('2026-11-04 11:00:00'), note),
    /already been received/,
  );
  const a = reports.balanceSheet(st, { business: PM }),
    b = reports.balanceSheet(qr, { business: PM });
  assert.equal(a.dueFromBranches, 4000);
  assert.equal(b.dueToBranches, 3000);
  assert.equal(b.inventory, 3000);
  assert.ok(Math.abs(a.difference) < 1 && Math.abs(b.difference) < 1);
  // Unknown product codes are refused unless the owner adds them while receiving.
  const p2 = Number(
    st
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('X9', 'Collar', 'PCS', 300, 'pets_medic')",
      )
      .run().lastInsertRowid,
  );
  transactions.recordPurchase(st, st1('2026-11-05 10:00:00'), {
    business: PM,
    paid: 200,
    payment_method: 'Cash',
    lines: [{ product_id: p2, qty: 2, unit_cost: 100 }],
  });
  const n2 = transactions.transferNote(
    st,
    transactions.recordTransferOut(st, st1('2026-11-05 11:00:00'), {
      business: PM,
      to_branch_id: 2,
      lines: [{ product_id: p2, qty: 2 }],
    }).ref_id,
  );
  assert.throws(
    () => transactions.recordTransferIn(qr, qr1('2026-11-06 10:00:00'), n2),
    /Not in this branch/,
  );
  transactions.recordTransferIn(qr, qr1('2026-11-06 10:00:00'), n2, { create_missing: true });
  assert.equal(
    transactions.stockQty(qr, qr.prepare("SELECT id FROM products WHERE code = 'X9'").get().id, 2),
    2,
  );
});

test('when the date changes the app closes the earlier days itself; today stays open', () => {
  const db = seed();
  expense(db, '2026-11-01 10:00:00');
  expense(db, '2026-11-02 10:00:00');
  transactions.recordCashCount(db, at('2026-11-02 20:00:00'), { counts: { Cash: 49800 } });
  periods.closeDay(db, at('2026-11-02 20:05:00'), '2026-11-02'); // closed at the counter already
  expense(db, '2026-11-03 10:00:00');
  const done = periods.autoCloseDays(db, 1, '2026-11-03');
  assert.deepEqual(done, [{ day: '2026-11-01', counted: false }]);
  assert.ok(periods.isDayClosed(db, 1, '2026-11-01'));
  assert.ok(!periods.isDayClosed(db, 1, '2026-11-03'), 'today stays open');
  assert.deepEqual(periods.autoCloseDays(db, 1, '2026-11-03'), [], 'nothing twice');
  assert.deepEqual(periods.autoClosedUncounted(db, 1), ['2026-11-01']);
  assert.throws(() => expense(db, '2026-11-01 18:00:00'), /closed/);
  // the next day: 3 Nov is closed too (and a counted day is not listed as uncounted)
  transactions.recordCashCount(db, at('2026-11-03 20:00:00'), { counts: { Cash: 49700 } });
  assert.deepEqual(periods.autoCloseDays(db, 1, '2026-11-04'), [
    { day: '2026-11-03', counted: true },
  ]);
  assert.deepEqual(periods.autoClosedUncounted(db, 1), ['2026-11-01']);
  // a day reopened today for a late entry stays open until the date changes again
  periods.reopenDay(
    db,
    { branch_id: 1, user_id: 1, datetime: '2026-11-04 09:00:00' },
    '2026-11-03',
    'late customer',
  );
  const reopenedToday = db
    .prepare("SELECT substr(created_at,1,10) d FROM day_closes WHERE action = 'reopen'")
    .get().d;
  assert.deepEqual(periods.autoCloseDays(db, 1, reopenedToday), []);
  assert.deepEqual(
    periods.autoCloseDays(db, 1, '2099-01-01').map((d) => d.day),
    ['2026-11-03'],
  );
});
