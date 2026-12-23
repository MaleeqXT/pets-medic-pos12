// Staff, named logins and salaries (owner 2026-12-10). Money rules from the owner: salary is an
// expense when PAID; an advance is owed by the person and cut from the next salary.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const staff = require('../src/db/staff');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');

const at = (datetime, user_id = 2) => ({ branch_id: 1, user_id, datetime });
// these books are about something else: they pay cash without first having any (the
// cash-drawer rule has its own test, cashdrawer.test.js)
const fresh = () => {
  const db = openDatabase(':memory:');
  db.prepare(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (\'ui\', \'{"controls":{"cashNeverNegative":false}}\')',
  ).run();
  return db;
};
const bal = (db, acc) =>
  db
    .prepare('SELECT coalesce(sum(debit) - sum(credit), 0) b FROM ledger WHERE account = ?')
    .get(acc).b;

test('the owner login is the first person; logins are off until switched on', () => {
  const db = fresh();
  const list = staff.listStaff(db);
  assert.equal(list.length, 1);
  assert.equal(list[0].role, 'owner');
  assert.equal(list[0].user_id, 2);
  assert.equal(staff.loginsOn(db), false);
  assert.throws(() => staff.setLoginsOn(db, at(), true), /at least one cashier or manager/);
});

test('people, roles and PINs: every PIN is different; a role without login has no PIN', () => {
  const db = fresh();
  const c = at('2026-12-01 09:00:00');
  const cash = staff.saveStaff(db, c, {
    name: 'Imran',
    role: 'cashier',
    business: 'khosa_traders',
    salary: 30000,
    pin: '2468',
  });
  const man = staff.saveStaff(db, c, {
    name: 'Bilal',
    role: 'manager',
    business: 'khosa_traders',
    salary: 60000,
    pin: '1357',
  });
  const boy = staff.saveStaff(db, c, {
    name: 'Asif',
    role: 'staff',
    job: 'delivery',
    business: 'khosa_traders',
    salary: 20000,
  });
  assert.throws(
    () => staff.saveStaff(db, c, { name: 'X', role: 'cashier', pin: '2468' }),
    /already has this PIN/,
  );
  assert.throws(
    () => staff.saveStaff(db, c, { name: 'Y', role: 'staff', salary: 100 }),
    /which business/,
  );
  assert.throws(() => staff.setStaffPin(db, c, boy, '9999'), /has no login/);
  assert.throws(() => staff.setStaffPin(db, c, cash, '12'), /4–8 digits/);
  const owner = staff.listStaff(db).find((s) => s.role === 'owner');
  assert.throws(() => staff.saveStaff(db, c, { ...owner, role: 'manager' }), /always be an owner/);
  const u = (id) =>
    db.prepare('SELECT u.* FROM users u JOIN staff s ON s.user_id = u.id WHERE s.id = ?').get(id);
  assert.equal(u(cash).role, 'counter');
  assert.equal(u(man).role, 'office');
  assert.equal(u(boy), undefined);
  // a manager sees the list without salaries
  assert.ok(staff.listStaff(db, { salaries: false }).every((s) => s.salary === null));
  // the salary change is kept as a record (value not shown in the activity list)
  staff.saveStaff(db, c, { ...staff.listStaff(db).find((s) => s.id === cash), salary: 32000 });
  const ch = db
    .prepare("SELECT * FROM staff_changes WHERE staff_id = ? AND field = 'salary'")
    .get(cash);
  assert.deepEqual([ch.old_value, ch.new_value], ['30000', '32000']);
  assert.throws(() => db.prepare('DELETE FROM staff_changes').run(), /record/);
  // leaving: the login stops working
  staff.saveStaff(db, c, {
    ...staff.listStaff(db).find((s) => s.id === cash),
    left_on: '2026-12-31',
  });
  assert.equal(staff.verifyCounterPin(db, cash, '2468'), null);
});

test('logins: off = only the owner opens admin; on = a manager too; wrong PINs are logged', () => {
  const db = fresh();
  const c = at('2026-12-01 09:00:00');
  const cash = staff.saveStaff(db, c, { name: 'Imran', role: 'cashier', pin: '2468' });
  staff.saveStaff(db, c, { name: 'Bilal', role: 'manager', pin: '1357' });
  assert.equal(staff.verifyAdminPin(db, '1234').staffRole, 'owner');
  assert.equal(
    staff.verifyAdminPin(db, '1357'),
    null,
    'logins off: the manager PIN does not open admin',
  );
  staff.setLoginsOn(db, c, true);
  assert.equal(staff.verifyAdminPin(db, '1357').staffRole, 'manager');
  assert.equal(staff.verifyAdminPin(db, '2468'), null, 'a cashier never opens admin');
  assert.equal(staff.verifyCounterPin(db, cash, '0000'), null);
  assert.equal(staff.verifyCounterPin(db, cash, '2468').staffName, 'Imran');
  const acts = db
    .prepare('SELECT action FROM activity_log ORDER BY id')
    .all()
    .map((a) => a.action);
  assert.ok(
    acts.includes('Wrong admin PIN') &&
      acts.includes('Wrong counter PIN') &&
      acts.includes('Counter login'),
  );
  assert.deepEqual(
    staff.counterPeople(db).map((p) => p.name),
    ['Imran', 'Bilal', 'Owner'],
  );
});

test('advance, then salary with the advance cut: books balance, expense = full salary', () => {
  const db = fresh();
  const c = at('2026-12-01 09:00:00');
  const id = staff.saveStaff(db, c, {
    name: 'Asif',
    role: 'staff',
    business: 'khosa_traders',
    salary: 30000,
  });
  transactions.recordVoucher(db, at('2026-12-01 09:00:00'), {
    kind: 'income',
    business: 'khosa_traders',
    to_method: 'Cash',
    amount: 100000,
    note: 'float',
  });
  staff.recordAdvance(db, at('2026-12-05 10:00:00'), {
    staff_id: id,
    amount: 5000,
    payment_method: 'Cash',
  });
  assert.equal(bal(db, 'staff:' + id), 5000);
  let bs = reports.balanceSheet(db, { business: 'khosa_traders' });
  assert.equal(bs.staffAdvances, 5000);
  assert.equal(bs.difference, 0);
  let pl = reports.profitAndLoss(db, {
    business: 'khosa_traders',
    from: '2026-12-01',
    to: '2026-12-31',
  });
  assert.ok(!pl.expenses.Salaries, 'an advance is not an expense');

  let sh = staff.salarySheet(db, { business: 'khosa_traders', month: '2026-12' });
  assert.deepEqual(
    [sh.rows[0].earned, sh.rows[0].advance, sh.rows[0].suggestedCut, sh.rows[0].toPay],
    [30000, 5000, 5000, 25000],
  );
  // the staff list shows the same: salary 30,000 − advance 5,000 = 25,000
  const due = (month) => staff.listStaff(db, { month }).find((s) => s.id === id).due;
  assert.deepEqual([due('2026-12').suggestedCut, due('2026-12').toPay], [5000, 25000]);
  assert.equal(
    staff.listStaff(db, { salaries: false }).find((s) => s.id === id).due,
    null,
    'a manager does not see salaries',
  );
  const pay = (p) =>
    staff.paySalary(db, at('2026-12-31 18:00:00'), {
      staff_id: id,
      month: '2026-12',
      payment_method: 'Cash',
      ...p,
    });
  assert.throws(() => pay({ paid: 26000, advance_cut: 5000 }), /left to pay/);
  assert.throws(() => pay({ paid: 1000, advance_cut: 6000 }), /owes only 5000/);
  assert.throws(() => pay({ paid: 1000, deduction: 1000 }), /Say why/);
  const sp = pay({
    paid: 24000,
    advance_cut: 5000,
    deduction: 1000,
    deduction_reason: '1 day absent',
  }).ref_id;
  assert.equal(bal(db, 'staff:' + id), 0);
  assert.deepEqual([due('2026-12').left, due('2026-12').toPay], [0, 0]);
  assert.equal(due('2027-01').toPay, 30000, 'next month starts with the full salary');
  // advance details: the exact time, who entered it, and the salary that cut it
  const L = staff.staffLedger(db, id);
  assert.deepEqual(
    L.rows.map((r) => [r.kind, r.datetime, r.amount, r.cut, r.advanceAfter, r.reversed]),
    [
      ['advance', '2026-12-05 10:00:00', 5000, 0, 5000, 0],
      ['salary', '2026-12-31 18:00:00', 24000, 5000, 0, 0],
    ],
  );
  assert.ok(L.rows[0].by_name, 'who entered it');
  pl = reports.profitAndLoss(db, {
    business: 'khosa_traders',
    from: '2026-12-01',
    to: '2026-12-31',
  });
  assert.equal(pl.expenses.Salaries, 29000, 'paid 24,000 + advance 5,000 cut = 29,000 expense');
  bs = reports.balanceSheet(db, { business: 'khosa_traders' });
  assert.equal(bs.staffAdvances, 0);
  assert.equal(bs.difference, 0);
  sh = staff.salarySheet(db, { business: 'khosa_traders', month: '2026-12' });
  assert.deepEqual([sh.rows[0].earned, sh.rows[0].paidSoFar, sh.rows[0].left], [29000, 29000, 0]);
  assert.throws(() => pay({ paid: 1 }), /left to pay/);

  // reversals: the advance cannot be reversed while a salary has cut it; reverse the salary first
  const adv = db.prepare('SELECT id FROM staff_advances').get().id;
  assert.throws(
    () => transactions.reverse(db, at('2026-12-31 19:00:00'), 'staff_advances', adv, 'wrong'),
    /already cut/,
  );
  transactions.reverse(
    db,
    at('2026-12-31 19:00:00'),
    'salary_payments',
    sp,
    'paid the wrong person',
  );
  sh = staff.salarySheet(db, { business: 'khosa_traders', month: '2026-12' });
  assert.deepEqual([sh.rows[0].earned, sh.rows[0].paidSoFar, sh.rows[0].advance], [30000, 0, 5000]);
  transactions.reverse(db, at('2026-12-31 19:05:00'), 'staff_advances', adv, 'entered twice');
  assert.equal(bal(db, 'staff:' + id), 0);
  assert.equal(reports.balanceSheet(db, { business: 'khosa_traders' }).difference, 0);
  assert.ok(reports.trialBalance(db).debit === reports.trialBalance(db).credit);
  assert.throws(() => db.prepare('UPDATE salary_payments SET paid = 1').run(), /append-only/);
});

test('activity: who did what, newest first; salary values are not shown', () => {
  const db = fresh();
  const c = at('2026-12-01 09:00:00');
  const id = staff.saveStaff(db, c, {
    name: 'Asif',
    role: 'staff',
    business: 'pets_medic',
    salary: 25000,
  });
  staff.recordAdvance(db, at('2026-12-02 10:00:00'), {
    staff_id: id,
    amount: 2000,
    payment_method: 'Cash',
  });
  const a = staff.activity(db, { from: '2026-12-01', to: '2026-12-31' });
  const adv = a.find((r) => /Staff advance ADV-B1-000001/.test(r.action));
  assert.equal(adv.who, 'Owner');
  assert.match(adv.detail, /money out 2000/);
  assert.ok(!a.some((r) => /25000/.test(r.detail || '')), 'salary amounts are not listed');
  assert.ok(String(a[0].at) >= String(a[a.length - 1].at));
});

test('day book and the entry view know staff records and who entered them', () => {
  const DR = require('../src/db/drill');
  const os = require('node:os'),
    fs = require('node:fs'),
    path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staffdrill-'));
  const db = fresh();
  const id = staff.saveStaff(db, at('2026-12-01 09:00:00'), {
    name: 'Asif',
    role: 'staff',
    business: 'khosa_traders',
    salary: 25000,
  });
  staff.recordAdvance(db, at('2026-12-02 10:00:00'), {
    staff_id: id,
    amount: 2000,
    payment_method: 'Cash',
  });
  const day = DR.dayBook(db, dir, { day: '2026-12-02' });
  const rec = day[0].records.find((r) => r.table === 'staff_advances');
  assert.equal(rec.amount, 2000);
  assert.equal(rec.party, 'Asif');
  assert.equal(rec.who, 'Owner');
  const e = DR.entry(db, dir, { source: day[0].src, table: 'staff_advances', id: 1 });
  assert.equal(
    e.ledger.reduce((t, l) => t + l.debit - l.credit, 0),
    0,
  );
});

test('the counter may reverse a staff advance the same day, not an older one', () => {
  const C = require('../src/db/controls');
  const db = fresh();
  const id = staff.saveStaff(db, at('2026-12-01 09:00:00'), {
    name: 'Asif',
    role: 'staff',
    business: 'khosa_traders',
    salary: 25000,
  });
  const a = staff.recordAdvance(db, at('2026-12-02 10:00:00'), {
    staff_id: id,
    amount: 2000,
    payment_method: 'Cash',
  }).ref_id;
  assert.equal(C.counterReverseRefusal(db, 'staff_advances', a, '2026-12-02'), null);
  assert.match(
    C.counterReverseRefusal(db, 'staff_advances', a, '2026-12-05') || '',
    /today|month|owner/i,
  );
  const S = require('../src/db/state').loadState(db, { office: false });
  assert.deepEqual(
    S.advStaff.map((p) => p.name),
    ['Asif'],
  );
  assert.equal(S.advances[0].name, 'Asif');
  assert.equal(S.advances[0].amount, 2000);
  assert.equal(S.staff.length, 0, 'the counter gets no salaries');
});
