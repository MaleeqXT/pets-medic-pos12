// The owner's drop-down (owner, 2026-12-24): all businesses, one business, or one branch. The joined
// books must give exactly the sum of each branch's own books, and never mix the two businesses.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const { accounts, loadState } = require('../src/db/state');
const { cashFlow, trialBalanceAt, stockValueAt } = require('../src/db/statements');
const { makeScopes, SLOT } = require('../src/db/scopebooks');

const PM = 'pets_medic';
const KT = 'khosa_traders';
const DAY = '2026-11-05';
const range = { from: '2026-11-01', to: '2026-11-30' };

// One PC: the same product (same code) everywhere, a customer of the same name, a sale on credit.
function pc(file, branchId, list) {
  const db = openDatabase(file);
  branches.setThisBranch(db, branchId);
  const ctx = { branch_id: branchId, user_id: 1, datetime: `${DAY} 10:00:00` };
  for (const [business, qty, price] of list) {
    const product = Number(
      db
        .prepare(
          `INSERT INTO products (code, name, unit, sale_price, business) VALUES ('P1', 'Vaccine', 'VIAL', ?, ?)`,
        )
        .run(price, business).lastInsertRowid,
    );
    const customer = Number(
      db
        .prepare(`INSERT INTO parties (name, type, business) VALUES ('Ali', 'customer', ?)`)
        .run(business).lastInsertRowid,
    );
    transactions.recordOpening(
      db,
      { ...ctx, datetime: '2026-10-31 23:59:59' },
      {
        kind: 'cash',
        business,
        payment_method: 'Cash',
        amount: 10000,
      },
    );
    transactions.recordPurchase(db, ctx, {
      business,
      paid: price * 5,
      payment_method: 'Cash',
      lines: [{ product_id: product, qty: 10, unit_cost: price / 2 }],
    });
    transactions.recordSale(db, ctx, {
      business,
      customer_id: customer,
      payment_method: 'Credit',
      paid: 0,
      lines: [{ product_id: product, qty, unit_price: price }],
    });
    transactions.recordExpense(db, ctx, {
      business,
      category: 'Rent',
      amount: 30,
      note: 'rent',
      payment_method: 'Cash',
    });
  }
  return db;
}

function group(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-scope-'));
  const here = pc(path.join(dir, 'kt.sqlite'), 4, [[KT, 4, 100]]);
  const files = path.join(dir, 'branches');
  for (const [id, code, qty, price] of [
    [1, 'ST', 2, 200],
    [2, 'QR', 3, 300],
  ]) {
    const db = pc(path.join(dir, `${code}.sqlite`), id, [[PM, qty, price]]);
    const file = path.join(dir, `${code}.pmbranch`);
    branches.exportBranchFile(db, file);
    db.close();
    branches.importBranchFile(here, { user_id: 1 }, file, files);
  }
  t.after(() => {
    here.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
  });
  const scopes = makeScopes();
  const open = (business, branch) =>
    scopes.open(here, branches.limitTo(files, null, null, business), { business, branch });
  return { here, open };
}
const revenue = (db, business) => accounts(db, { ...range, business }).revenue;

test('all businesses = the sum of every branch, and each business keeps its own', (t) => {
  const { here, open } = group(t);
  const all = open(null).db;
  assert.equal(revenue(all, KT), 400);
  assert.equal(revenue(all, PM), 2 * 200 + 3 * 300);
  assert.equal(accounts(all, range).revenue, 1700);
  for (const business of [PM, KT]) {
    const a = accounts(all, { business, to: range.to });
    assert.ok(Math.abs(a.difference) < 0.01, `${business} reconciles`);
    assert.equal(stockValueAt(all, { business, to: range.to }).value, a.inv);
    const cash = cashFlow(all, { ...range, business });
    assert.ok(Math.abs(cash.closingTotal - a.cash) < 0.01);
    assert.ok(trialBalanceAt(all, { business, to: range.to }).balanced);
  }
  assert.equal(accounts(here, range).revenue, 400); // the real books are untouched
});

test('The Pets Medic joins its branches; one branch is that branch alone', (t) => {
  const { open } = group(t);
  const clinics = open(PM).db;
  assert.equal(revenue(clinics, PM), 1300);
  assert.equal(revenue(clinics, KT), 0);
  const state = loadState(clinics, { office: true });
  assert.equal(state.sales.length, 2);
  // one product for both branches, two customers called Ali (each owes its own branch)
  assert.equal(state.products.filter((p) => p.business === PM).length, 1);
  assert.equal(state.products.find((p) => p.business === PM).qty, 8 + 7);
  // worth of the joined stock = the branches' own books (2026-12-24)
  assert.equal(
    state.products.filter((p) => p.business === PM).reduce((a, p) => a + p.stockValue, 0),
    accounts(clinics, { business: PM, to: range.to }).inv,
  );
  assert.deepEqual(
    state.parties
      .filter((p) => p.name === 'Ali')
      .map((p) => p.balance)
      .sort(),
    [400, 900],
  );
  assert.ok(state.sales.every((s) => s.id > SLOT)); // no id of this PC: nothing can be reversed here
  assert.deepEqual(state.sales.map((s) => s.no).sort(), ['INV-B1-000001', 'INV-B2-000001']);

  assert.equal(revenue(open(PM, 'ST').db, PM), 400);
  assert.equal(revenue(open(PM, 'QR').db, PM), 900);
});

test('Khosa Traders alone is this PC itself: the real books are read, no copy is made', (t) => {
  const { open } = group(t);
  assert.equal(open(KT).db, null);
});

test('the joined books cannot be written to', (t) => {
  const { open } = group(t);
  const { db } = open(null);
  assert.throws(
    () => db.prepare(`UPDATE products SET sale_price = 1`).run(),
    /readonly|attempt to write/i,
  );
});
