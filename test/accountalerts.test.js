// Account alerts for the Reminders bell: dead money, never paid, overdue, no payment, waiting
// orders, and the ABC (Pareto) classes (owner, 2026-12-08). Read-only. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const transactions = require('../src/db/transactions');
const accountAlerts = require('../src/db/accountalerts');

const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });
const pay = (db, when, party, amount, direction = 'in') =>
  transactions.recordPayment(db, at(when), {
    party_id: party,
    direction,
    amount,
    payment_method: 'Cash',
  });

test('ABC: the few accounts holding 80% are A, the next 15% B, the rest C', () => {
  const list = [
    { id: 1, balance: 500 },
    { id: 2, balance: 300 },
    { id: 3, balance: 100 },
    { id: 4, balance: 60 },
    { id: 5, balance: 40 },
    { id: 6, balance: 0 },
    { id: 7, balance: -50 },
  ];
  const c = accountAlerts.abc(list);
  // total 1,000: 500 (0→50%) A, 300 (50→80%) A, 100 (80→90%) B, 60 (90→96%) B, 40 C
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7].map((i) => c.get(i) || '-'),
    ['A', 'A', 'B', 'B', 'C', '-', '-'],
  );
});

test('alerts: who to chase first, with amounts that add up', () => {
  const db = openDatabase(':memory:');
  master.setCutoff(db, '2026-08-31');
  const cut = at('2026-08-31 23:59:59');
  const mk = (name, type, opening) =>
    master.saveParty(db, cut, { name, type, business: 'khosa_traders', opening });
  const never = mk('Never Paid Farm', 'customer', 50000);
  const payer = mk('Good Payer', 'customer', 20000);
  const quiet = mk('Quiet Payer', 'customer', 8000);
  const clear = mk('All Clear', 'customer');
  const adv = mk('Advance Farm', 'customer');
  mk('Pets Customer', 'customer'); // no entries
  const other = master.saveParty(db, cut, {
    name: 'Clinic Client',
    type: 'customer',
    business: 'pets_medic',
    opening: 999,
  });
  pay(db, '2026-12-05 10:00:00', payer, 15000);
  pay(db, '2026-10-01 10:00:00', quiet, 1000);
  pay(db, '2026-12-01 10:00:00', adv, 700);
  const before = db.prepare('SELECT count(*) n FROM ledger').get().n;

  const r = accountAlerts.accountAlerts(db, {
    business: 'khosa_traders',
    historyPath: null,
    today: '2026-12-10',
  });
  assert.equal(db.prepare('SELECT count(*) n FROM ledger').get().n, before, 'it only reads');
  const of = (id) =>
    r.alerts
      .filter((a) => a.party_id === id)
      .map((a) => a.kind)
      .sort();
  // an opening balance with no bill for over 90 days and no payment: dead money
  assert.deepEqual(of(never), ['dead']);
  assert.deepEqual(of(quiet), ['dead'], 'paid once, then nothing for 70 days and no bill for 101');
  assert.deepEqual(of(payer), ['dead'], 'still no bill since the opening: dead even though paying');
  assert.deepEqual(of(clear), []);
  assert.deepEqual(of(adv), ['advance']);
  assert.ok(!r.alerts.some((a) => a.party_id === other), 'the other business is not mixed in');
  assert.equal(r.summary.receivable, 50000 + 5000 + 7000);
  assert.equal(r.summary.dead, 62000);
  assert.equal(r.summary.deadPct, 100);
  assert.equal(r.counts.urgent, 3);
  assert.equal(r.counts.urgentAccounts, 3);
  assert.equal(r.alerts[0].party_id, never, 'biggest urgent amount first');
  assert.deepEqual(r.summary.abc.A, { n: 1, amount: 50000 });
  assert.equal(
    r.summary.abc.A.amount + r.summary.abc.B.amount + r.summary.abc.C.amount,
    r.summary.receivable,
  );
  assert.ok(r.groups.every((g) => g.count > 0 && accountAlerts.KINDS[g.kind]));
  assert.ok(!JSON.stringify(r).match(/cost|profit|margin/i), 'no cost or profit');

  // a customer order left waiting
  const prod = master.saveProduct(db, at('2026-12-01 09:00:00'), {
    code: 'P1',
    name: 'Vaccine',
    unit: 'PCS',
    sale_price: 100,
    business: 'khosa_traders',
  });
  db.prepare(
    "INSERT INTO orders (datetime, branch_id, user_id, business, kind, party_id) VALUES ('2026-12-07 10:00:00', 1, 1, 'khosa_traders', 'sale', ?)",
  ).run(clear);
  void prod;
  const r2 = accountAlerts.accountAlerts(db, {
    business: 'khosa_traders',
    historyPath: null,
    today: '2026-12-10',
  });
  const o = r2.alerts.find((a) => a.kind === 'order');
  assert.equal(o.party_id, clear);
  assert.match(o.text, /waiting 3 day/);
  // the same day it was noted: not an alert yet
  const r3 = accountAlerts.accountAlerts(db, {
    business: 'khosa_traders',
    historyPath: null,
    today: '2026-12-07',
  });
  assert.ok(!r3.alerts.some((a) => a.kind === 'order'));
});

// The owner sets the numbers (Settings → Shop → Account rules).
test("rules: the owner's own numbers change the classes and the alerts; bad numbers keep the usual ones", () => {
  assert.deepEqual(accountAlerts.cleanRules(null), accountAlerts.DEFAULT_RULES);
  assert.deepEqual(
    accountAlerts.cleanRules({ slowDays: 'x', deadDays: -5, abcA: 300, lateDays: 0 }),
    accountAlerts.DEFAULT_RULES,
  );
  const r = accountAlerts.cleanRules({
    slowDays: 60,
    deadDays: 40,
    noPayDays: 90,
    abcA: 90,
    abcB: 85,
  });
  assert.equal(r.slowDays, 60);
  assert.equal(r.deadDays, 61, 'dormant always comes after slowing');
  assert.equal(r.noPayDays, 90);
  assert.equal(r.abcB, 91, 'class B always ends after class A');

  const list = [500, 300, 100, 60, 40].map((balance, i) => ({ id: i + 1, balance }));
  const c = accountAlerts.abc(list, { abcA: 50, abcB: 95 });
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((i) => c.get(i)),
    ['A', 'B', 'B', 'B', 'C'],
  );

  const db = openDatabase(':memory:');
  master.setCutoff(db, '2026-09-30');
  const quiet = master.saveParty(db, at('2026-09-30 23:59:59'), {
    name: 'Quiet Payer',
    type: 'customer',
    business: 'khosa_traders',
    opening: 8000,
  });
  pay(db, '2026-10-10 10:00:00', quiet, 1000); // 61 days before "today"
  const run = (rules) =>
    accountAlerts.accountAlerts(db, {
      business: 'khosa_traders',
      historyPath: null,
      today: '2026-12-10',
      rules,
    });
  const usual = run();
  assert.ok(usual.alerts.some((a) => a.kind === 'nopay' && a.party_id === quiet));
  assert.equal(
    usual.groups.find((g) => g.kind === 'nopay').title,
    'No payment for more than 30 days',
  );
  assert.deepEqual(usual.rules, accountAlerts.DEFAULT_RULES);
  const patient = run({ noPayDays: 90 });
  assert.ok(
    !patient.alerts.some((a) => a.kind === 'nopay'),
    'no alert before 90 days without a payment',
  );
  assert.equal(patient.rules.noPayDays, 90);
});
