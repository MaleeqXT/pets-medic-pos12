// Phase 1 of the owner's improvement list (2026-12-05): bugs, counter controls, new red flags
// and data health. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { openDatabase, migrate } = require('../src/db/connection');
const { MIGRATIONS } = require('../src/db/migrations');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const master = require('../src/db/master');
const controlsDb = require('../src/db/controls');
const errors = require('../src/db/errors');
const { alerts } = require('../src/db/alerts');
const { marginOutliers } = require('../src/db/ownerreport');
const { loadState } = require('../src/db/state');

const PM = 'pets_medic';
const at = (datetime, user_id = 1) => ({ branch_id: 1, user_id, datetime });
const cut = at('2026-11-30 23:59:59');
const day = at('2026-12-01 10:00:00');

function seed() {
  const db = openDatabase(':memory:');
  const prod = db.prepare(
    'INSERT INTO products (code, name, company, unit, sale_price, is_service, business) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const party = db.prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)');
  const id = (r) => Number(r.lastInsertRowid);
  const ids = {
    food: id(prod.run('F1', 'Cat food 1kg', 'Royal', 'PCS', 1000, 0, PM)),
    pill: id(prod.run('M1', 'Dewormer', 'Vet', 'PCS', 200, 0, PM)),
    farhan: id(party.run('Farhan Qureshi', 'customer', PM)),
  };
  transactions.recordOpening(db, cut, {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 50000,
  });
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.food,
    qty: 20,
    unit_cost: 600,
  });
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.pill,
    qty: 50,
    unit_cost: 100,
  });
  transactions.recordOpening(db, cut, { kind: 'party', party_id: ids.farhan, amount: 3000 });
  return { db, ids };
}
const balanced = (db) => {
  const r = db.prepare('SELECT round(sum(debit) - sum(credit), 2) d FROM ledger').get();
  assert.equal(r.d, 0, 'debits equal credits');
};

// ---------- 1. day check used by "This branch in Excel" and the day-end Excel ----------
test('1: the day check accepts real dates (it used to reject every one)', () => {
  assert.equal(controlsDb.isDay('2026-12-05'), true);
  assert.equal(controlsDb.isDay('dddd-dd-dd'), false);
  assert.equal(controlsDb.isDay('2026-12-5'), false);
  assert.equal(controlsDb.isDay(''), false);
  // the IPC file uses the shared check, not its own copy
  const ipc = fs.readFileSync(path.join(__dirname, '../src/main/ipc.js'), 'utf8');
  assert.match(ipc, /const isDay = controls\.isDay;/);
  assert.doesNotMatch(ipc, /\/\^d\{4\}/);
});

// ---------- 2. write-off: amount 0 with a discount ----------
test('2: a recovery of 0 with a discount (write-off) is saved and balances', () => {
  const { db, ids } = seed();
  assert.throws(
    () =>
      transactions.recordPayment(db, day, {
        party_id: ids.farhan,
        direction: 'in',
        amount: 0,
        discount: 500,
        payment_method: 'Cash',
      }),
    /Say why the discount/,
  );
  const r = transactions.recordPayment(db, day, {
    party_id: ids.farhan,
    direction: 'in',
    amount: 0,
    discount: 500,
    payment_method: 'Cash',
    note: 'bad debt written off, owner approved',
  });
  const row = db.prepare('SELECT amount, discount FROM payments WHERE id = ?').get(r.ref_id);
  assert.deepEqual(row, { amount: 0, discount: 500 });
  const ar = db
    .prepare("SELECT round(sum(debit-credit),2) b FROM ledger WHERE account='ar'")
    .get().b;
  assert.equal(ar, 2500);
  balanced(db);
  // still refused: nothing at all
  assert.throws(
    () =>
      transactions.recordPayment(db, day, {
        party_id: ids.farhan,
        direction: 'in',
        amount: 0,
        payment_method: 'Cash',
      }),
    /more than 0/,
  );
  // and the write-off can be reversed like any entry
  transactions.reverse(db, day, 'payments', r.ref_id, 'written off by mistake');
  balanced(db);
});

test('2: the v8 migration keeps every payment, index and the append-only guard', () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (let v = 0; v < 7; v++) {
    MIGRATIONS[v](db);
    db.pragma(`user_version = ${v + 1}`);
  }
  db.prepare(
    "INSERT INTO parties (id, name, type, business) VALUES (1, 'A', 'customer', 'pets_medic')",
  ).run();
  const ins = db.prepare(
    `INSERT INTO payments (datetime, branch_id, business, party_id, direction, amount, payment_method, note, reversed_of)
     VALUES ('2026-11-01 10:00:00', 1, 'pets_medic', 1, 'in', ?, 'Cash', ?, ?)`,
  );
  ins.run(100, null, null);
  ins.run(-100, 'mistake', 1);
  assert.throws(() => ins.run(0, 'x', null), /CHECK/); // v7 refused a 0 recovery
  migrate(db);
  assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length);
  assert.deepEqual(db.prepare('SELECT id, amount, reversed_of FROM payments ORDER BY id').all(), [
    { id: 1, amount: 100, reversed_of: null },
    { id: 2, amount: -100, reversed_of: 1 },
  ]);
  const names = db
    .prepare("SELECT name FROM sqlite_master WHERE tbl_name = 'payments' ORDER BY name")
    .all()
    .map((r) => r.name);
  for (const n of [
    'payments_no_update',
    'payments_no_delete',
    'ux_payments_reversed_of',
    'ix_payments_dt',
    'ix_payments_bank_ref',
  ])
    assert.ok(names.includes(n), n);
  assert.throws(() => db.prepare('DELETE FROM payments WHERE id = 1').run(), /append-only/);
  assert.throws(() => ins.run(-50, 'again', 1), /UNIQUE/); // reversed at most once
  assert.equal(db.pragma('foreign_key_check').length, 0);
  // a 0 amount without a discount is still refused by the database itself
  assert.throws(() => ins.run(0, 'x', null), /CHECK/);
});

// ---------- 3. plain sentences instead of raw SQL errors ----------
test('3: database errors become plain sentences and go to the error log', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-err-'));
  const db = new Database(':memory:');
  db.exec('CREATE TABLE t (a INTEGER CHECK (a > 0))');
  let raw;
  try {
    db.prepare('INSERT INTO t VALUES (0)').run();
  } catch (e) {
    raw = e;
  }
  const msg = errors.friendly(raw, { logDir: dir, where: 'db:post' });
  assert.doesNotMatch(msg, /constraint|SQLITE/i);
  assert.match(msg, /books do not allow/);
  const log = fs.readFileSync(path.join(dir, 'errors.log'), 'utf8');
  assert.match(log, /db:post: SQLITE_CONSTRAINT_CHECK .*CHECK constraint failed/);
  // our own messages are already plain and pass through unchanged, without logging
  const own = new (require('../src/db/ledger').PostingError)('Add at least one item');
  assert.equal(errors.friendly(own, { logDir: dir }), own.message);
  assert.equal(
    errors.friendly(new Error('Owner PIN required'), { logDir: dir }),
    'Owner PIN required',
  );
  // a bug becomes the general sentence
  assert.equal(
    errors.friendly(new TypeError("Cannot read properties of undefined (reading 'x')")),
    errors.GENERIC,
  );
  // append-only trigger
  const ao = Object.assign(new Error('sales is append-only: post a reversal instead'), {
    name: 'SqliteError',
    code: 'SQLITE_CONSTRAINT_TRIGGER',
  });
  assert.match(errors.friendly(ao), /cannot be changed or deleted/);
});

// ---------- 9–11. counter controls ----------
test('9: a price different from the list price needs a reason, and is kept', () => {
  const { db, ids } = seed();
  const sale = (extra = {}) =>
    transactions.recordSale(db, day, {
      business: PM,
      payment_method: 'Cash',
      lines: [{ product_id: ids.food, qty: 1, unit_price: 800, ...extra }],
    });
  assert.throws(() => sale(), /price of "Cat food 1kg" was changed: say why/);
  const r = sale({ price_reason: 'regular customer' });
  const l = db
    .prepare('SELECT list_price, unit_price, price_reason FROM sale_lines WHERE sale_id = ?')
    .get(r.ref_id);
  assert.deepEqual(l, { list_price: 1000, unit_price: 800, price_reason: 'regular customer' });
  // list price itself: no reason
  transactions.recordSale(db, day, {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty: 1 }],
  });
  // OPD medicines too
  assert.throws(
    () =>
      transactions.recordOpd(db, day, {
        payment_method: 'Cash',
        services: [{ name: 'Consultation', fee: 500 }],
        lines: [{ product_id: ids.pill, qty: 1, unit_price: 150 }],
      }),
    /price of "Dewormer" was changed/,
  );
  // the owner can switch the control off
  master.saveUi(db, {
    controls: controlsDb.cleanControls({
      priceReason: false,
      discountPct: 10,
      expenseNote: true,
      counterTodayOnly: true,
    }),
  });
  sale();
  balanced(db);
});

test('10: a discount above the limit (10% by default) needs a reason', () => {
  const { db, ids } = seed();
  const sale = (discount, extra = {}) =>
    transactions.recordSale(db, day, {
      business: PM,
      payment_method: 'Cash',
      discount,
      lines: [{ product_id: ids.food, qty: 2 }],
      ...extra,
    });
  sale(200); // exactly 10% of 2,000: allowed
  assert.throws(() => sale(201), /more than 10% of the bill: say why/);
  const r = sale(500, { discount_reason: 'damaged pack' });
  assert.equal(
    db.prepare('SELECT discount_reason FROM sales WHERE id = ?').get(r.ref_id).discount_reason,
    'damaged pack',
  );
  // line discounts count too
  assert.throws(
    () =>
      transactions.recordSale(db, day, {
        business: PM,
        payment_method: 'Cash',
        lines: [{ product_id: ids.food, qty: 1, discount: 150 }],
      }),
    /discount reason/,
  );
  // the owner sets the limit
  master.saveUi(db, {
    controls: { priceReason: true, discountPct: 30, expenseNote: true, counterTodayOnly: true },
  });
  sale(500);
  assert.equal(controlsDb.getControls(db).discountPct, 30);
  balanced(db);
});

test('11 / 23: expenses need a note; "Miscellaneous" always does', () => {
  const { db } = seed();
  const exp = (category, note) =>
    transactions.recordExpense(db, day, {
      business: PM,
      category,
      amount: 300,
      payment_method: 'Cash',
      note,
    });
  assert.throws(() => exp('Tea', ''), /Write a note/);
  exp('Tea', 'staff tea');
  master.saveUi(db, {
    controls: { priceReason: true, discountPct: 10, expenseNote: false, counterTodayOnly: true },
  });
  exp('Tea', ''); // the owner switched the note off
  assert.throws(() => exp('Miscellaneous', ' '), /Miscellaneous" expense needs a note/);
  assert.throws(() => exp('Misc. exp', null), /Miscellaneous/);
  exp('Miscellaneous', 'padlock for the store');
  balanced(db);
});

// ---------- 12–13. reversal rules at the counter ----------
test("12: the counter reverses only today's entries; 13: stock transfers need the owner", () => {
  const { db, ids } = seed();
  const old = transactions.recordSale(db, at('2026-12-01 10:00:00'), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty: 1 }],
  });
  const now = transactions.recordSale(db, at('2026-12-03 09:00:00'), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty: 1 }],
  });
  assert.equal(controlsDb.counterReverseRefusal(db, 'sales', now.ref_id, '2026-12-03'), null);
  assert.match(
    controlsDb.counterReverseRefusal(db, 'sales', old.ref_id, '2026-12-03'),
    /Only today's entries/,
  );
  assert.match(
    controlsDb.counterReverseRefusal(db, 'stock_transfers', 1, '2026-12-03'),
    /owner only/,
  );
  assert.ok(!controlsDb.COUNTER_REVERSIBLE.includes('stock_transfers'));
  // switched off: the old month rule
  master.saveUi(db, {
    controls: { priceReason: true, discountPct: 10, expenseNote: true, counterTodayOnly: false },
  });
  assert.equal(controlsDb.counterReverseRefusal(db, 'sales', old.ref_id, '2026-12-03'), null);
  assert.match(
    controlsDb.counterReverseRefusal(db, 'sales', old.ref_id, '2027-01-02'),
    /this month/,
  );
});

test("12: an older entry reversed by the owner shows in that day's report and on Home", () => {
  const { db, ids } = seed();
  const old = transactions.recordSale(db, at('2026-12-01 10:00:00'), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty: 1 }],
  });
  transactions.reverse(
    db,
    at('2026-12-03 11:15:00', 2),
    'sales',
    old.ref_id,
    'customer returned it unopened',
  );
  const late = reports.lateCorrections(db, 1, '2026-12-03');
  assert.equal(late.length, 1);
  assert.deepEqual(
    {
      entry: late[0].entry,
      dated: late[0].dated,
      amount: late[0].amount,
      reason: late[0].reason,
      at: late[0].at,
    },
    {
      entry: `Sale INV-B1-${String(old.ref_id).padStart(6, '0')}`,
      dated: '2026-12-01',
      amount: 1000,
      reason: 'customer returned it unopened',
      at: '11:15',
    },
  );
  transactions.recordCashCount(db, at('2026-12-03 20:00:00'), { counts: { Cash: 50000 } });
  assert.equal(reports.daySummary(db, 1, '2026-12-03').lateCorrections.length, 1);
  const home = alerts(db, { branch_id: 1, now: '2026-12-03 21:00:00' });
  assert.ok(home.some((a) => /1 older entry reversed today/.test(a.title)));
  // a same-day reversal is not a late correction
  const same = transactions.recordSale(db, at('2026-12-03 12:00:00'), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty: 1 }],
  });
  transactions.reverse(db, at('2026-12-03 12:05:00'), 'sales', same.ref_id, 'wrong item');
  assert.equal(reports.lateCorrections(db, 1, '2026-12-03').length, 1);
});

// ---------- 17–20. new red flags ----------
test('17: prices changed at the counter are listed with who, list price, price given and why', () => {
  const { db, ids } = seed();
  transactions.recordSale(db, day, {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty: 2, unit_price: 900, price_reason: 'bulk' }],
  });
  const rows = reports
    .exceptions(db, { from: '2026-12-01', to: '2026-12-31', branch_id: 1 })
    .find((x) => x.key === 'price_changed').rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].user, 'Counter');
  assert.equal(rows[0].product, 'Cat food 1kg');
  assert.equal(rows[0]['list price'], 1000);
  assert.equal(rows[0]['price given'], 900);
  assert.equal(rows[0].difference, -200);
  assert.equal(rows[0].reason, 'bulk');
});

test('18: a clinic far from every other clinic on margin is flagged, alone', () => {
  const c = (code, sales, marginPct) => ({
    code,
    name: code,
    cur: { sales, marginPct, grossProfit: (sales * marginPct) / 100 },
  });
  const out = marginOutliers([c('ST', 2500000, 86.7), c('QR', 2100000, 43), c('BH', 670000, 47)]);
  assert.deepEqual(
    out.map((x) => x.code),
    ['ST'],
  );
  assert.equal(out[0].lo, 43);
  assert.equal(out[0].hi, 47);
  assert.deepEqual(marginOutliers([c('ST', 100, 40), c('QR', 100, 50), c('BH', 100, 45)]), []);
  assert.deepEqual(marginOutliers([c('ST', 100, 40)]), []); // nothing to compare with
});

test('19: OPD visits at Rs 0 that used stock are listed', () => {
  const { db, ids } = seed();
  transactions.recordOpd(db, day, {
    patient: 'Tom (cat)',
    payment_method: 'Cash',
    lines: [{ product_id: ids.pill, qty: 2, unit_price: 0, price_reason: 'free sample' }],
  });
  transactions.recordOpd(db, day, {
    payment_method: 'Cash',
    services: [{ name: 'Consultation', fee: 500 }],
  });
  const rows = reports
    .exceptions(db, { from: '2026-12-01', to: '2026-12-31', branch_id: 1 })
    .find((x) => x.key === 'zero_opd_stock').rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].patient, 'Tom (cat)');
  assert.match(rows[0].medicines, /Dewormer × 2/);
});

test('20: a PC clock earlier than the last entry is caught, at start and in the books', () => {
  const { db, ids } = seed();
  transactions.recordSale(db, day, {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty: 1 }],
  });
  const last = db.prepare('SELECT max(created_at) t FROM ledger').get().t;
  assert.equal(reports.clockCheck(db).behind, false);
  assert.equal(reports.clockCheck(db, '2020-01-01 09:00:00').behind, true);
  assert.equal(reports.clockCheck(db, '2020-01-01 09:00:00').last, last.slice(0, 16));
  const home = alerts(db, { branch_id: 1, now: '2020-01-01 09:00:00' });
  assert.ok(home.some((a) => a.level === 'danger' && /clock is behind/.test(a.title)));
  // an entry saved at an earlier clock time than the one before it
  db.prepare(
    `INSERT INTO ledger (created_at, datetime, branch_id, user_id, business, account, debit, credit, ref_table, ref_id)
     VALUES ('2020-01-01 09:00:00.000', '2026-12-01 11:00:00', 1, 1, 'pets_medic', 'money:Cash', 1, 0, 'vouchers', 99),
            ('2020-01-01 09:00:00.000', '2026-12-01 11:00:00', 1, 1, 'pets_medic', 'capital', 0, 1, 'vouchers', 99)`,
  ).run();
  const rows = reports
    .exceptions(db, { from: '2026-12-01', to: '2026-12-31', branch_id: 1 })
    .find((x) => x.key === 'clock_behind').rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].entry, 'vouchers #99');
});

// ---------- 22. data health ----------
test('22: data health lists no cost, price 0, duplicates, placeholders, unclosed days, KT without company', () => {
  const db = openDatabase(':memory:');
  const prod = db.prepare(
    'INSERT INTO products (code, name, company, sale_price, cost, business) VALUES (?, ?, ?, ?, ?, ?)',
  );
  prod.run('1', 'NOURVET', 'X', 500, 300, PM);
  prod.run('2', 'Nourvet', 'X', 500, 300, PM);
  prod.run('3', 'TEST 1', '', 0, 0, PM);
  prod.run('4', 'ACCESORIES', '', 600000, 0, PM);
  prod.run('5', 'VITACID', '', 35000, 20000, 'khosa_traders');
  transactions.recordOpening(db, at('2026-11-30 23:59:59'), {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 10,
  });
  transactions.recordSale(db, at('2026-12-01 10:00:00'), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: 1, qty: 1 }],
  });
  const h = Object.fromEntries(reports.dataHealth(db, 1, '2026-12-05').map((g) => [g.key, g.rows]));
  assert.deepEqual(h.no_cost.map((r) => r.name).sort(), ['ACCESORIES', 'TEST 1']);
  assert.deepEqual(
    h.no_price.map((r) => r.name),
    ['TEST 1'],
  );
  assert.equal(h.duplicates.length, 1);
  assert.match(h.duplicates[0].code, /1, 2/);
  assert.deepEqual(h.placeholders.map((r) => r.name).sort(), ['ACCESORIES', 'TEST 1']);
  assert.match(h.placeholders.find((r) => r.name === 'ACCESORIES').detail, /600,000/);
  assert.deepEqual(
    h.unclosed_days.map((r) => r.name),
    ['2026-12-01'],
  );
  assert.deepEqual(
    h.kt_no_company.map((r) => r.name),
    ['VITACID'],
  );
});

test('the counter screen receives the controls (and still no cost)', () => {
  const { db } = seed();
  const s = loadState(db, { office: false });
  assert.deepEqual(s.settings.controls, controlsDb.DEFAULTS);
  assert.ok(!('cost' in s.products[0]));
});
