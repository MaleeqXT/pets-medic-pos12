// Three cashiers on one clinic in one day (owner, 2026-12-20): each shift shows only that person's
// entries, the shifts add up to the day-end, and the dashboard's drawer figure ties to them.

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const staff = require('../src/db/staff');
const shifts = require('../src/db/shifts');
const drill = require('../src/db/drill');
const { ownerReport } = require('../src/db/ownerreport');

const DAY = '2026-12-20';
const PM = 'pets_medic';
const DIR = 'no-such-folder';

function clinic() {
  const db = openDatabase(':memory:');
  const person = (n, name) =>
    staff.webUser(db, { posKey: `00000000-0000-4000-8000-00000000000${n}`, name }).id;
  const ali = person(1, 'Ali'),
    sara = person(2, 'Sara'),
    umar = person(3, 'Umar');
  const at = (user_id, time, day = DAY) => ({
    branch_id: 1,
    user_id,
    datetime: `${day} ${time}:00`,
  });
  const product = (code, price) =>
    Number(
      db
        .prepare(
          "INSERT INTO products (code, name, unit, sale_price, business) VALUES (?, ?, 'PCS', ?, 'pets_medic')",
        )
        .run(code, code, price).lastInsertRowid,
    );
  const food = product('FOOD', 500),
    soap = product('SOAP', 200);
  const hamid = Number(
    db
      .prepare(
        "INSERT INTO parties (name, type, business) VALUES ('Hamid', 'customer', 'pets_medic')",
      )
      .run().lastInsertRowid,
  );
  const opening = at(1, '23:59', '2026-12-18');
  transactions.recordOpening(db, opening, {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 5000,
  });
  for (const id of [food, soap])
    transactions.recordOpening(db, opening, {
      kind: 'stock',
      product_id: id,
      qty: 50,
      unit_cost: 100,
    });
  const sell = (who, product_id, qty, unit_price, more = {}) =>
    transactions.recordSale(db, who, {
      business: PM,
      payment_method: 'Cash',
      paid: qty * unit_price,
      lines: [{ product_id, qty, unit_price }],
      ...more,
    });
  // yesterday: Ali sells two foods; one comes back today in Sara's shift
  const old = sell(at(ali, '10:00', '2026-12-19'), food, 2, 500);
  // Ali, morning: 1,500 cash + 400 by JazzCash, 100 of tea; one bill of 500 made and reversed
  sell(at(ali, '09:10'), food, 3, 500);
  sell(at(ali, '10:20'), soap, 2, 200, { payment_method: 'JazzCash' });
  const wrong = sell(at(ali, '10:30'), food, 1, 500);
  transactions.reverse(db, at(ali, '10:31'), 'sales', wrong.ref_id, 'mistake');
  transactions.recordExpense(db, at(ali, '12:00'), {
    business: PM,
    category: 'Tea',
    amount: 100,
    payment_method: 'Cash',
    note: 'tea',
  });
  // Sara, afternoon: 1,000 on credit to Hamid, 300 recovered from him, 500 given back for the old bill
  sell(at(sara, '14:00'), food, 2, 500, { customer_id: hamid, payment_method: 'Credit', paid: 0 });
  transactions.recordPayment(db, at(sara, '15:00'), {
    party_id: hamid,
    direction: 'in',
    amount: 300,
    payment_method: 'Cash',
  });
  transactions.recordSaleReturn(db, at(sara, '16:00'), {
    sale_id: old.ref_id,
    refund_method: 'Cash',
    note: 'not eaten',
    lines: [
      {
        sale_line_id: db
          .prepare('SELECT id FROM sale_lines WHERE sale_id = ?')
          .pluck()
          .get(old.ref_id),
        qty: 1,
      },
    ],
  });
  // Umar has an account and did nothing
  staff.logActivity(db, umar, 'Web login', 'Cashier');
  return { db, ali, sara, umar };
}

test('each cashier shows only their own shift, and the shifts add up to the day-end', () => {
  const { db, ali, sara, umar } = clinic();
  const rows = shifts.list(db, DIR, { day: DAY, business: PM });
  assert.deepEqual(
    rows.map((r) => [r.name, r.type, r.worked]),
    [
      ['Ali', 'Counter', true],
      ['Sara', 'Counter', true],
      ['Umar', 'Cashier', false],
    ],
  );
  const of = (id) => rows.find((r) => r.user_id === id);
  const a = of(ali),
    s = of(sara);
  assert.deepEqual(
    [a.start, a.end, a.bills, a.sales, a.returned, a.expenses, a.credit, a.cash, a.money.JazzCash],
    ['09:10', '12:00', 2, 1900, 0, 100, 0, 1400, 400],
  );
  assert.deepEqual(
    [s.start, s.end, s.bills, s.sales, s.returns, s.returned, s.credit, s.recovered, s.cash],
    ['14:00', '16:00', 1, 1000, 1, 500, 1000, 300, -200],
  );
  assert.equal(of(umar).cash, 0);
  // cash and online taken from customers; with returns and expenses out it is the cash to hand over
  assert.deepEqual([a.received, s.received], [{ Cash: 1500, JazzCash: 400 }, { Cash: 300 }]);
  assert.equal(s.received.Cash - s.returnedCash, s.cash);

  const dayEnd = drill.dayEnd(db, DIR, { day: DAY, business: PM }).find((b) => b.src === 'ST');
  const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
  assert.equal(
    sum((r) => r.sales + r.opd - r.returned),
    dayEnd.retail + dayEnd.opd,
  );
  assert.equal(
    sum((r) => r.expenses),
    dayEnd.expenses,
  );

  // the dashboard: 5,000 + yesterday's 1,000 at the start, then both shifts
  const range = { from: DAY, to: DAY };
  const { drawer } = ownerReport(db, DIR, { cur: range, prev: 'before' }).pets_medic.cur;
  assert.deepEqual(drawer, {
    start: 6000,
    sales: 1500,
    recovered: 300,
    returns: 500,
    out: 100,
    end: 7200,
  });
  assert.equal(
    drawer.end - drawer.start,
    sum((r) => r.cash),
  );
  // the five tiles: total sale 2,900 − returns 500 = the sales of the books; online by method
  const kpi = ownerReport(db, DIR, { cur: range, prev: 'before' }).pets_medic.cur;
  assert.equal(kpi.summary.revenue + kpi.returned, 2900);
  assert.equal(kpi.returned, 500);
  assert.deepEqual(kpi.online, [{ method: 'JazzCash', recovery: 0, v: 400 }]);
  // the opening cash is the start, also when the report begins before the books
  const all = ownerReport(db, DIR, { cur: { from: '2026-12-01', to: DAY }, prev: 'before' });
  assert.deepEqual([all.pets_medic.cur.drawer.start, all.pets_medic.cur.drawer.end], [5000, 7200]);
});

test('who counted the money and closed the day is shown under that person', () => {
  const periods = require('../src/db/periods');
  const { db, ali, sara, umar } = clinic();
  const count = (user_id, time, Cash) =>
    transactions.recordCashCount(
      db,
      { branch_id: 1, user_id, datetime: `${DAY} ${time}:00` },
      { counts: { Cash }, note: 'evening' },
    );
  count(sara, '20:00', 7000);
  count(sara, '20:10', 7100); // counted again: the last one stands
  periods.closeDay(db, { branch_id: 1, user_id: umar }, DAY);
  const P = { day: DAY, business: PM };
  const of = (id) => shifts.list(db, DIR, P).find((r) => r.user_id === id).dayClose;
  assert.equal(of(ali), null);
  const cash = { method: 'Cash', time: '20:10', expected: 7200, counted: 7100 };
  assert.deepEqual(of(sara), {
    counts: [{ ...cash, difference: -100, note: 'evening' }],
    events: [],
    difference: -100,
  });
  // Umar sold nothing and only closed the day: still there
  const u = shifts.detail(db, DIR, { ...P, src: 'ST', user_id: umar }).dayClose;
  assert.deepEqual([u.events.length, u.events[0].action, u.counts.length], [1, 'close', 0]);
  const [st] = shifts.closings(db, DIR, P);
  assert.deepEqual([st.src, st.last.name, st.last.action], ['ST', 'Umar', 'close']);
  // one PC, one drawer: the closing shows for its other business too
  const [kt] = shifts.closings(db, DIR, { ...P, business: 'khosa_traders' });
  assert.equal(kt.last.name, 'Umar');
  assert.equal(shifts.closings(db, DIR, { ...P, day: '2026-12-19' })[0].last, null);
});

test("one person's shift lists what they sold, what came back, every entry and their other days", () => {
  const { db, ali, sara } = clinic();
  const open = (user_id, day = DAY) =>
    shifts.detail(db, DIR, { src: 'ST', user_id, day, business: PM });
  const a = open(ali);
  assert.deepEqual(
    a.items.map((x) => [x.name, x.qty, x.amount, x.backQty, x.stock]),
    [
      ['FOOD', 3, 1500, 0, 44],
      ['SOAP', 2, 400, 0, 48],
    ],
  );
  assert.deepEqual(
    a.entries.map((e) => [e.time, e.kind, e.amount, e.state]),
    [
      ['12:00', 'Expense', -100, ''],
      ['10:31', 'Sale', -500, 'reversal'],
      ['10:30', 'Sale', 500, 'reversed'],
      ['10:20', 'Sale', 400, ''],
      ['09:10', 'Sale', 1500, ''],
    ],
  );
  assert.deepEqual(
    a.days.map((d) => [d.day, d.sales, d.cash]),
    [
      [DAY, 1900, 1400],
      ['2026-12-19', 1000, 1000],
    ],
  );
  const s = open(sara);
  assert.deepEqual(
    s.items.map((x) => [x.name, x.qty, x.backQty, x.backAmount]),
    [['FOOD', 2, 1, 500]],
  );
  assert.equal(open(ali, '2026-12-19').totals.sales, 1000);
  assert.throws(() => open(999), /not in the books/);
  assert.throws(() => open(ali, 'today'), /Pick a day/);
  // nothing of the other business
  assert.equal(
    shifts.list(db, DIR, { day: DAY, business: 'khosa_traders' }).some((r) => r.worked),
    false,
  );
});
