// Cash flow, trial balance, stock value at a date, expenses by month (owner's request 2026-12-06).
// Each must tie to the books: start + change = end, debits = credits, stock = balance sheet.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const statements = require('../src/db/statements');

const PM = 'pets_medic';
const at = (d, t = '10:00:00') => ({ branch_id: 1, user_id: 1, datetime: `${d} ${t}` });
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.01, `${m}: expected ${b}, got ${a}`);

function seed() {
  const db = openDatabase(':memory:');
  const id = (r) => Number(r.lastInsertRowid);
  const party = db.prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)');
  const cust = id(party.run('Farhan', 'customer', PM));
  const sup = id(party.run('Vet Supplies', 'supplier', PM));
  const food = id(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('F1','Dog food','bag',3000,?)",
      )
      .run(PM),
  );
  transactions.recordOpening(db, at('2026-10-31', '23:59:59'), {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 50000,
  });
  // November
  transactions.recordPurchase(db, at('2026-11-02'), {
    business: PM,
    supplier_id: sup,
    paid: 0,
    lines: [{ product_id: food, qty: 10, unit_cost: 2000 }],
  });
  transactions.recordSale(db, at('2026-11-03'), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: food, qty: 3 }],
  }); // 9000 cash
  transactions.recordSale(db, at('2026-11-04'), {
    business: PM,
    customer_id: cust,
    payment_method: 'Credit',
    lines: [{ product_id: food, qty: 2 }],
  }); // 6000 credit
  transactions.recordPayment(db, at('2026-11-05'), {
    party_id: cust,
    direction: 'in',
    amount: 4000,
    payment_method: 'Cash',
  });
  transactions.recordPayment(db, at('2026-11-06'), {
    party_id: sup,
    direction: 'out',
    amount: 15000,
    payment_method: 'Cash',
  });
  transactions.recordExpense(db, at('2026-11-07'), {
    business: PM,
    category: 'Rent',
    amount: 5000,
    payment_method: 'Cash',
    note: 'Nov rent',
  });
  transactions.recordVoucher(db, at('2026-11-08'), {
    kind: 'cashout',
    business: PM,
    amount: 2000,
    destination: 'drawings',
    taken_by: 'Adil',
    note: 'home',
  });
  transactions.recordVoucher(db, at('2026-11-09'), {
    kind: 'cashout',
    business: PM,
    amount: 10000,
    destination: 'Safe',
    taken_by: 'Adil',
    note: 'safe',
  });
  // December
  transactions.recordExpense(db, at('2026-12-02'), {
    business: PM,
    category: 'Rent',
    amount: 5000,
    payment_method: 'Cash',
    note: 'Dec rent',
  });
  transactions.recordExpense(db, at('2026-12-03'), {
    business: PM,
    category: 'Electricity',
    amount: 1200,
    payment_method: 'Cash',
    note: 'bill',
  });
  return { db, food };
}

test('cash flow: start + change = end, each line in its place, profit explained', () => {
  const { db } = seed();
  const r = statements.cashFlow(db, { business: PM, from: '2026-11-01', to: '2026-11-30' });
  near(r.openingTotal, 50000, 'opening');
  near(r.openingTotal + r.netChange, r.closingTotal, 'start + change = end');
  const line = (k) => r.lines.find((l) => l.key === k)?.net || 0;
  near(line('sales'), 9000, 'cash sales');
  near(line('customers'), 4000, 'recovery');
  near(line('suppliers'), -15000, 'paid to supplier');
  near(line('expenses'), -5000, 'expenses');
  near(line('drawings'), -2000, 'drawings');
  near(r.movedBetweenAccounts, 10000, 'cash to safe is not a flow');
  near(
    r.closingTotal,
    50000 + 9000 + 4000 - 15000 - 5000 - 2000,
    'closing (safe counted as money)',
  );
  assert.equal(r.expenseHeads[0].head, 'Rent');
  // profit → cash: last line equals cash from the business
  const last = r.bridge.at(-1);
  assert.equal(last[0], 'Cash from the business');
  near(last[1], r.fromBusiness, 'bridge ends at cash from business');
  near(
    r.bridge.slice(0, -1).reduce((a, b) => a + b[1], 0),
    r.fromBusiness,
    'bridge adds up',
  );
  const pl = reports.profitAndLoss(db, { business: PM, from: '2026-11-01', to: '2026-11-30' });
  near(r.bridge[0][1], pl.netProfit, 'starts from the P&L net profit');
});

test('trial balance balances and stock value equals the balance sheet on any day', () => {
  const { db } = seed();
  for (const to of ['2026-11-03', '2026-11-30', '2026-12-31']) {
    const tb = statements.trialBalanceAt(db, { business: PM, to });
    assert.ok(tb.balanced, `TB ${to}`);
    near(tb.debit, tb.credit, 'debits = credits');
    const sv = statements.stockValueAt(db, { business: PM, to });
    const bs = reports.balanceSheet(db, { business: PM, to });
    near(sv.value, bs.inventory, `stock value = balance sheet ${to}`);
    near(sv.difference, 0, 'no difference');
  }
  const sv = statements.stockValueAt(db, { business: PM, to: '2026-11-03' });
  assert.equal(sv.rows[0].qty, 7); // 10 bought, 3 sold by the 3rd
  near(sv.rows[0].avgCost, 2000, 'avg cost');
  near(sv.rows[0].saleValue, 7 * 3000, 'at sale price');
  assert.equal(statements.stockValueAt(db, { business: PM, to: '2026-11-01' }).rows.length, 0); // before the purchase
});

test('expenses by month: heads × months, totals match the P&L', () => {
  const { db } = seed();
  const r = statements.expensesByMonth(db, { business: PM, to: '2026-12-31', months: 3 });
  assert.deepEqual(r.months, ['2026-10', '2026-11', '2026-12']);
  const rent = r.heads.find((h) => h.head === 'Rent');
  assert.equal(JSON.stringify(rent.byMonth), JSON.stringify([0, 5000, 5000]));
  near(r.monthTotals[2], 6200, 'December total');
  const pl = reports.profitAndLoss(db, { business: PM, from: '2026-10-01', to: '2026-12-31' });
  near(r.total, pl.totalExpenses, 'same as P&L expenses');
  assert.equal(
    statements.expensesByMonth(db, { business: PM, to: '2026-12-31', months: 3, branch_id: 2 })
      .total,
    0,
  );
});

test('wiring: four new statement pills, owner-only, script loaded', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const rep = read('src/renderer/owner-reports.js');
  for (const k of ['cashflow', 'tb', 'stockval', 'expmonth'])
    assert.ok(rep.includes(`["${k}", `), k);
  assert.ok(
    read('src/renderer/index.html').includes('<script src="owner-statements.js"></script>'),
  );
  const ipc = read('src/main/ipc.js');
  for (const ch of ['db:cashFlow', 'db:trialBalance', 'db:stockValueAt', 'db:expensesByMonth']) {
    const i = ipc.indexOf(`handle('${ch}'`);
    assert.ok(i > 0 && ipc.slice(i, i + 120).includes('requireOffice()'), ch);
  }
});

test('report Excel turns screen amounts ("1,234") back into numbers, codes with leading zeros stay text', () => {
  const core = fs.readFileSync(path.join(__dirname, '../src/renderer/core.js'), 'utf8');
  const at = core.indexOf('const asNumber');
  const src = core.slice(at, core.indexOf('window.__x =', at));
  const asNumber = new Function(src + 'return asNumber;')();
  assert.equal(
    JSON.stringify(
      ['1,234', '-720', '0', '12.5', '0012', 'Rent', '2026-11-01', '1,23'].map(asNumber),
    ),
    JSON.stringify([1234, -720, 0, 12.5, '0012', 'Rent', '2026-11-01', '1,23']),
  );
});

test('statement dates include closing entries, preserve paisas and isolate businesses', () => {
  const { db } = seed();
  const { accounts } = require('../src/db/state');
  const opts = { business: PM, from: '2026-11-01', to: '2026-11-30' };
  const before = accounts(db, opts);
  assert.equal(before.supplierPaid, 15000);
  assert.equal(accounts(db, { ...opts, to: '2026-11-05' }).supplierPaid, 0);
  for (const [business, amount] of [
    [PM, 0.25],
    ['khosa_traders', 9.75],
  ]) {
    transactions.recordExpense(db, at(opts.to, '23:59:59.500'), {
      business,
      amount,
      category: 'Fees',
      note: 'Closing',
      payment_method: 'Cash',
    });
  }
  const after = accounts(db, opts);
  near(after.netProfit, before.netProfit - 0.25, 'closing profit');
  near(after.cash, before.cash - 0.25, 'closing cash');
  near(after.difference, 0, 'balance sheet');
  const flow = statements.cashFlow(db, opts);
  near(flow.closingTotal, after.cash, 'cash flow closing');
  near(flow.bridge[0][1], after.netProfit, 'cash flow opening profit');
  const monthly = statements.expensesByMonth(db, { ...opts, months: 1, branch_id: 1 });
  near(monthly.total, after.expenses, 'monthly total');
  near(monthly.heads.find((h) => h.head === 'Fees').total, 0.25, 'fees');
  assert.deepEqual(
    monthly.branches.map((b) => b.id),
    [1],
  );
  assert.equal(statements.trialBalanceAt(db, opts).balanced, true);
  db.close();
});

test('stock statement includes zero products on request without changing historical value', () => {
  const { db, food } = seed();
  const opts = { business: PM, to: '2026-11-01' };
  const visible = statements.stockValueAt(db, { ...opts, includeZero: true });
  assert.equal(visible.rows.find((p) => p.id === food).qty, 0);
  assert.equal(visible.value, statements.stockValueAt(db, opts).value);
  assert.equal(visible.books, 0);
  db.close();
});
