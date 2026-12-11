// Headless reconciliation test: seed two businesses, run a realistic day of postings
// (including reversals and blocked mistakes), then prove the books balance.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1, `${msg}: expected ${b}, got ${a}`);

function seed() {
  const db = openDatabase(':memory:');
  const prod = db.prepare(
    `INSERT INTO products (code, name, company, unit, sale_price, is_service, business) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const party = db.prepare(`INSERT INTO parties (name, type, business) VALUES (?, ?, ?)`);
  const id = (r) => Number(r.lastInsertRowid);
  const ids = {
    food: id(prod.run('F1', 'Cat food 1kg', 'Royal', 'PCS', 1500, 0, 'pets_medic')),
    collar: id(prod.run('A1', 'Collar', 'Generic', 'PCS', 250, 0, 'pets_medic')),
    consult: id(prod.run('S1', 'Consultation', '', 'SVC', 500, 1, 'pets_medic')),
    vaccine: id(prod.run('V1', 'ND vaccine 1000ds', 'Vaksindo', 'VIAL', 300, 0, 'khosa_traders')),
    farhan: id(party.run('Farhan Qureshi', 'customer', 'pets_medic')),
    ali: id(party.run('Ali', 'customer', 'pets_medic')),
    hivet: id(party.run('HIVET International', 'supplier', 'pets_medic')),
    farm: id(party.run('Green Poultry Farm', 'customer', 'khosa_traders')),
    vaksindo: id(party.run('Vaksindo Animal Health', 'supplier', 'khosa_traders')),
  };
  return { db, ids };
}

test('books reconcile after a full day of postings', () => {
  const { db, ids } = seed();
  const ctx = { branch_id: 1, user_id: 1, datetime: '2026-11-30 23:59:00' };
  const day = { branch_id: 1, user_id: 1, datetime: '2026-12-01 10:00:00' };
  const ledgerCount = () => db.prepare('SELECT count(*) AS n FROM ledger').get().n;
  const salesCount = () => db.prepare('SELECT count(*) AS n FROM sales').get().n;

  // --- opening balances at cut-off ---
  transactions.recordOpening(db, ctx, {
    kind: 'cash',
    business: 'pets_medic',
    payment_method: 'Cash',
    amount: 50000,
  });
  transactions.recordOpening(db, ctx, {
    kind: 'cash',
    business: 'pets_medic',
    payment_method: 'JazzCash',
    amount: 5000,
  });
  transactions.recordOpening(db, ctx, {
    kind: 'cash',
    business: 'khosa_traders',
    payment_method: 'Cash',
    amount: 20000,
  });
  transactions.recordOpening(db, ctx, {
    kind: 'stock',
    product_id: ids.food,
    qty: 10,
    unit_cost: 1000,
  });
  transactions.recordOpening(db, ctx, {
    kind: 'stock',
    product_id: ids.collar,
    qty: 20,
    unit_cost: 150,
  });
  transactions.recordOpening(db, ctx, {
    kind: 'stock',
    product_id: ids.vaccine,
    qty: 100,
    unit_cost: 200,
  });
  transactions.recordOpening(db, ctx, { kind: 'party', party_id: ids.farhan, amount: 3000 });
  transactions.recordOpening(db, ctx, { kind: 'party', party_id: ids.ali, amount: -500 }); // customer advance
  transactions.recordOpening(db, ctx, { kind: 'party', party_id: ids.hivet, amount: 12000 });
  transactions.recordOpening(db, ctx, { kind: 'party', party_id: ids.farm, amount: 10000 });
  transactions.recordOpening(db, ctx, { kind: 'party', party_id: ids.vaksindo, amount: -2000 }); // supplier advance

  // Opening capital = cash + inventory + AR − AP (advances included with their sign)
  near(
    reports.balanceSheet(db, { business: 'pets_medic' }).capital,
    55000 + 13000 + 3000 - 500 - 12000,
    'PM opening capital',
  );
  near(
    reports.balanceSheet(db, { business: 'khosa_traders' }).capital,
    20000 + 20000 + 10000 + 2000,
    'KT opening capital',
  );

  // --- Pets Medic day ---
  transactions.recordPurchase(db, day, {
    business: 'pets_medic',
    supplier_id: ids.hivet,
    paid: 5000,
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty: 10, unit_cost: 1200 }],
  });
  near(
    db.prepare('SELECT cost FROM products WHERE id = ?').get(ids.food).cost,
    1100,
    'weighted-average cost after purchase',
  );

  const cashSale = transactions.recordSale(db, day, {
    business: 'pets_medic',
    payment_method: 'Cash',
    discount: 100,
    lines: [
      { product_id: ids.food, qty: 2 },
      { product_id: ids.collar, qty: 3, discount: 50 },
    ],
  });
  const cashSaleRow = db.prepare('SELECT * FROM sales WHERE id = ?').get(cashSale.ref_id);
  assert.equal(cashSaleRow.total, 3600);
  assert.equal(
    db
      .prepare('SELECT sum(cost_at_sale * qty) AS c FROM sale_lines WHERE sale_id = ?')
      .get(cashSale.ref_id).c,
    2650,
  );

  transactions.recordSale(db, day, {
    business: 'pets_medic',
    payment_method: 'Credit',
    customer_id: ids.farhan,
    lines: [
      { product_id: ids.food, qty: 1 },
      { product_id: ids.consult, qty: 1 },
    ],
  });
  transactions.recordSale(db, day, {
    business: 'pets_medic',
    payment_method: 'JazzCash',
    paid: 300,
    customer_id: ids.ali,
    lines: [{ product_id: ids.collar, qty: 2 }],
  });

  // Blocked: credit with no named customer — nothing may be written.
  const before = [salesCount(), ledgerCount()];
  assert.throws(
    () =>
      transactions.recordSale(db, day, {
        business: 'pets_medic',
        payment_method: 'Credit',
        lines: [{ product_id: ids.collar, qty: 1 }],
      }),
    /named customer/,
  );
  assert.throws(
    () =>
      transactions.recordSale(db, day, {
        business: 'pets_medic',
        payment_method: 'Cash',
        paid: 100,
        lines: [{ product_id: ids.collar, qty: 1 }],
      }),
    /named customer/,
  );
  // Blocked: mixing businesses on one bill.
  assert.throws(
    () =>
      transactions.recordSale(db, day, {
        business: 'pets_medic',
        payment_method: 'Cash',
        lines: [{ product_id: ids.vaccine, qty: 1 }],
      }),
    /belongs to khosa_traders/,
  );
  assert.throws(
    () =>
      transactions.recordSale(db, day, {
        business: 'khosa_traders',
        payment_method: 'Credit',
        customer_id: ids.farhan,
        lines: [{ product_id: ids.vaccine, qty: 1 }],
      }),
    /businesses must not be mixed/,
  );
  assert.deepEqual([salesCount(), ledgerCount()], before, 'blocked postings left no rows');

  transactions.recordOpd(db, day, {
    doctor: 'Dr. A',
    service_name: 'Consultation',
    amount: 800,
    payment_method: 'Cash',
  });
  transactions.recordOpd(db, day, {
    doctor: 'Dr. A',
    service_name: 'Surgery',
    amount: 1000,
    payment_method: 'Credit',
    customer_id: ids.farhan,
  });
  assert.throws(
    () =>
      transactions.recordOpd(db, day, {
        service_name: 'Dressing',
        amount: 600,
        payment_method: 'Credit',
      }),
    /named customer/,
  );
  // OPD visit with a service and a medicine from stock.
  transactions.recordOpd(db, day, {
    patient: 'Tom (cat)',
    doctor: 'Dr. A',
    payment_method: 'Cash',
    services: [{ name: 'Consultation', fee: 500 }],
    lines: [{ product_id: ids.collar, qty: 1, unit_price: 300, price_reason: 'OPD rate' }],
  });

  transactions.recordExpense(db, day, {
    business: 'pets_medic',
    category: 'Rent',
    amount: 15000,
    note: 'November rent',
    payment_method: 'Cash',
  });
  transactions.recordPayment(db, day, {
    party_id: ids.farhan,
    direction: 'in',
    amount: 4000,
    payment_method: 'Cash',
  });
  transactions.recordPayment(db, day, {
    party_id: ids.hivet,
    direction: 'out',
    amount: 20000,
    payment_method: 'Cash',
  }); // over-payment
  transactions.recordAdjustment(db, day, {
    product_id: ids.collar,
    qty_delta: -1,
    note: 'damaged',
  });

  // --- reversal rules ---
  assert.throws(
    () => transactions.reverse(db, day, 'sales', cashSale.ref_id, '   '),
    /needs a comment/,
  );
  const rev = transactions.reverse(db, day, 'sales', cashSale.ref_id, 'wrong items entered');
  assert.throws(
    () => transactions.reverse(db, day, 'sales', cashSale.ref_id, 'again'),
    /already reversed/,
  );
  assert.throws(
    () => transactions.reverse(db, day, 'sales', rev.ref_id, 'undo'),
    /cannot itself be reversed/,
  );
  const revRow = db.prepare('SELECT * FROM sales WHERE id = ?').get(rev.ref_id);
  assert.equal(revRow.total, -3600);
  assert.equal(revRow.reversed_of, cashSale.ref_id);
  assert.equal(revRow.note, 'wrong items entered');

  // --- Khosa Traders day ---
  transactions.recordSale(db, day, {
    business: 'khosa_traders',
    payment_method: 'Credit',
    customer_id: ids.farm,
    lines: [{ product_id: ids.vaccine, qty: 10 }],
  });
  transactions.recordPayment(db, day, {
    party_id: ids.farm,
    direction: 'in',
    amount: 5000,
    payment_method: 'EasyPaisa',
  });
  const freight = transactions.recordExpense(db, day, {
    business: 'khosa_traders',
    category: 'Freight / bilty',
    amount: 500,
    note: 'bilty',
    payment_method: 'Cash',
  });
  transactions.reverse(db, day, 'expenses', freight.ref_id, 'booked twice');

  // --- append-only is enforced by the database itself ---
  assert.throws(
    () => db.prepare('UPDATE sales SET total = 1 WHERE id = ?').run(cashSale.ref_id),
    /append-only/,
  );
  assert.throws(() => db.prepare('DELETE FROM ledger').run(), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM sale_lines').run(), /append-only/);

  // ===== the checks =====
  for (const business of ['pets_medic', 'khosa_traders', undefined]) {
    const label = business || 'combined';
    const tb = reports.trialBalance(db, { business });
    near(tb.debit, tb.credit, `${label} trial balance`);
    const bs = reports.balanceSheet(db, { business });
    assert.ok(
      Math.abs(bs.difference) < 1,
      `${label}: assets ${bs.assets} ≠ liabilities ${bs.liabilities} + capital ${bs.capital} + profit ${bs.netProfit}`,
    );
  }

  // Every ledger reference must balance on its own (no half-posted transactions).
  const unbalanced = db
    .prepare(
      `SELECT ref_table, ref_id FROM ledger GROUP BY ref_table, ref_id
                                 HAVING abs(sum(debit) - sum(credit)) > 0.001`,
    )
    .all();
  assert.deepEqual(unbalanced, []);

  // Cash per method from the business records (independently of the ledger) must match the ledger.
  for (const business of ['pets_medic', 'khosa_traders']) {
    const fromRecords = db
      .prepare(
        `
      SELECT m, round(sum(v), 2) AS v FROM (
        SELECT payment_method AS m, amount AS v FROM opening_entries WHERE kind = 'cash' AND business = @b
        UNION ALL SELECT payment_method, paid FROM sales WHERE business = @b AND payment_method <> 'Credit'
        UNION ALL SELECT payment_method, paid FROM opd WHERE business = @b AND payment_method <> 'Credit'
        UNION ALL SELECT payment_method, CASE direction WHEN 'in' THEN amount ELSE -amount END FROM payments WHERE business = @b
        UNION ALL SELECT payment_method, -amount FROM expenses WHERE business = @b
        UNION ALL SELECT payment_method, -paid FROM purchases WHERE business = @b AND paid <> 0
      ) GROUP BY m`,
      )
      .all({ b: business });
    const money = reports.balanceSheet(db, { business }).money;
    for (const { m, v } of fromRecords) near(money[m] || 0, v, `${business} ${m} balance`);
  }

  // Inventory in the ledger must equal the value of the stock moves.
  for (const business of ['pets_medic', 'khosa_traders']) {
    const moves = db
      .prepare('SELECT sum(qty_delta * cost) AS v FROM stock_moves WHERE business = ?')
      .get(business).v;
    near(
      reports.balanceSheet(db, { business }).inventory,
      moves,
      `${business} inventory vs stock moves`,
    );
  }

  // Expected figures, worked out by hand.
  assert.equal(transactions.stockQty(db, ids.food, 1), 19); // 10 + 10 − 2 − 1 + 2 (reversal)
  assert.equal(transactions.stockQty(db, ids.collar, 1), 16); // 20 − 3 − 2 − 1 (OPD) − 1 (adjust) + 3 (reversal)
  assert.equal(transactions.stockQty(db, ids.vaccine, 1), 90);

  const parties = Object.fromEntries(reports.partyBalances(db).map((p) => [p.name, p]));
  assert.equal(parties['Farhan Qureshi'].ar, 2000); // 3000 + 2000 + 1000 − 4000
  assert.equal(parties['Ali'].ar, -300); // −500 advance + 200 credit
  assert.equal(parties['HIVET International'].ap, -1000); // 12000 + 7000 − 20000 → advance
  assert.equal(parties['Green Poultry Farm'].ar, 8000); // 10000 + 3000 − 5000

  const pm = reports.profitAndLoss(db, { business: 'pets_medic' });
  assert.equal(pm.revenueRetail, 2500);
  assert.equal(pm.revenueOpd, 1800 + 500);
  assert.equal(pm.revenueOpdProducts, 300);
  assert.equal(pm.cogs, 1400 + 150);
  assert.equal(pm.stockAdjust, -150);
  assert.equal(pm.netProfit, 2500 + 2300 + 300 - 1550 - 150 - 15000);
  const kt = reports.profitAndLoss(db, { business: 'khosa_traders' });
  assert.equal(kt.netProfit, 3000 - 2000);

  const pmBs = reports.balanceSheet(db, { business: 'pets_medic' });
  assert.equal(pmBs.customerAdvances, 300);
  assert.equal(pmBs.supplierAdvances, 1000);
  assert.equal(reports.balanceSheet(db, { business: 'khosa_traders' }).supplierAdvances, 2000);
});

test('a failed posting writes nothing at all', () => {
  const { db, ids } = seed();
  const ctx = { branch_id: 1, user_id: 1 };
  transactions.recordOpening(db, ctx, {
    kind: 'stock',
    product_id: ids.food,
    qty: 5,
    unit_cost: 1000,
  });
  const counts = () =>
    ['sales', 'sale_lines', 'stock_moves', 'ledger'].map(
      (t) => db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n,
    );
  const before = counts();
  // Second line is invalid: the first line's sale row, line and stock move must be rolled back too.
  assert.throws(() =>
    transactions.recordSale(db, ctx, {
      business: 'pets_medic',
      payment_method: 'Cash',
      lines: [
        { product_id: ids.food, qty: 1 },
        { product_id: ids.collar, qty: 0 },
      ],
    }),
  );
  assert.deepEqual(counts(), before);
  assert.equal(transactions.stockQty(db, ids.food, 1), 5);
});
