// Returns, day-close cash count, party/product ledgers and exception checks.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const { loadState } = require('../src/db/state');
const drill = require('../src/db/drill');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: expected ${b}, got ${a}`);
const cut = { branch_id: 1, user_id: 1, datetime: '2026-11-30 23:59:59' };
const day = { branch_id: 1, user_id: 1, datetime: '2026-12-01 10:00:00' };

function seed() {
  const db = openDatabase(':memory:');
  const prod = db.prepare(
    'INSERT INTO products (code, name, company, unit, sale_price, is_service, business) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const party = db.prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)');
  const id = (r) => Number(r.lastInsertRowid);
  const ids = {
    food: id(prod.run('F1', 'Cat food 1kg', 'Royal', 'PCS', 1500, 0, 'pets_medic')),
    collar: id(prod.run('A1', 'Collar', 'Generic', 'PCS', 250, 0, 'pets_medic')),
    farhan: id(party.run('Farhan Qureshi', 'customer', 'pets_medic')),
    hivet: id(party.run('HIVET International', 'supplier', 'pets_medic')),
  };
  transactions.recordOpening(db, cut, {
    kind: 'cash',
    business: 'pets_medic',
    payment_method: 'Cash',
    amount: 50000,
  });
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.food,
    qty: 10,
    unit_cost: 1000,
  });
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.collar,
    qty: 20,
    unit_cost: 150,
  });
  return { db, ids };
}

// Owner, 2026-12-20: an item sold days ago comes back today.
test('returning an older sale: the cash leaves today, the day of the sale keeps its figures', () => {
  const { db, ids } = seed();
  const at = (d, t = '11:00:00') => ({ branch_id: 1, user_id: 1, datetime: `${d} ${t}` });
  const sale = transactions.recordSale(db, at('2026-12-01'), {
    business: 'pets_medic',
    payment_method: 'Cash',
    paid: 3250,
    lines: [
      { product_id: ids.food, qty: 2, unit_price: 1500 },
      { product_id: ids.collar, qty: 1, unit_price: 250 },
    ],
  });
  const line = db
    .prepare('SELECT id FROM sale_lines WHERE sale_id = ? AND product_id = ?')
    .pluck()
    .get(sale.ref_id, ids.food);
  const back = transactions.recordSaleReturn(db, at('2026-12-04'), {
    sale_id: sale.ref_id,
    refund_method: 'Cash',
    note: 'wrong size',
    lines: [{ sale_line_id: line, qty: 1 }],
  });
  assertBooks(db);
  const cash = (d) =>
    db
      .prepare(
        "SELECT coalesce(sum(debit - credit), 0) FROM ledger WHERE account = 'money:Cash' AND substr(datetime, 1, 10) = ?",
      )
      .pluck()
      .get(d);
  near(cash('2026-12-01'), 3250, 'the day of the sale is untouched');
  near(cash('2026-12-04'), -1500, 'the money leaves the day of the return');

  const list = (from, to, business) =>
    drill.returnsList(db, 'no-such-folder', { from, to, business });
  assert.equal(list('2026-12-01', '2026-12-03').length, 0);
  assert.equal(list('2026-12-04', '2026-12-04', 'khosa_traders').length, 0);
  const [r] = list('2026-12-01', '2026-12-04', 'pets_medic');
  assert.deepEqual(
    [r.id, r.sale_id, r.date, r.soldOn, r.days, r.total, r.refund, r.method, r.note, r.reversed],
    [
      back.ref_id,
      sale.ref_id,
      '2026-12-04',
      '2026-12-01',
      3,
      1500,
      1500,
      'Cash',
      'wrong size',
      false,
    ],
  );
  assert.deepEqual(
    r.items.map((l) => [l.name, l.qty, l.amount]),
    [['Cat food 1kg', 1, 1500]],
  );
  // the sheet of the day it was sold is marked; its amount stays
  const sheet = (d) => drill.dayBook(db, 'no-such-folder', { day: d })[0].records;
  const sold = sheet('2026-12-01').find((x) => x.table === 'sales');
  assert.equal(sold.amount, 3250);
  assert.equal(sold.returned, 'Cat food 1kg × 1 returned on 04/12/2026 (Rs 1,500)');
  // less than was paid may be given back (a worn item), never more
  const giving = (amount, hour) =>
    transactions.recordSaleReturn(db, at('2026-12-05', `${hour}:00:00`), {
      sale_id: sale.ref_id,
      refund_method: 'Cash',
      note: 'opened bag',
      lines: [{ sale_line_id: line, qty: 1, amount }],
    });
  assert.throws(() => giving(1501, 10), /no more than that/);
  assert.throws(() => giving(0, 10), /Amount to give back/);
  giving(1200, 11);
  near(cash('2026-12-05'), -1200, 'only what was given back leaves the drawer');
  assert.match(
    list('2026-12-05', '2026-12-05')[0].note,
    /opened bag \(given back Rs 1200 of Rs 1500\)/,
  );
  assertBooks(db);
  transactions.reverse(
    db,
    at('2026-12-04', '12:00:00'),
    'sale_returns',
    back.ref_id,
    'typed twice',
  );
  assert.deepEqual(
    list('2026-12-04', '2026-12-04').map((x) => x.reversed),
    [true], // listed once, marked; its reversal is not a second return
  );
  db.close();
});

function assertBooks(db) {
  for (const business of ['pets_medic', undefined]) {
    const bs = reports.balanceSheet(db, { business });
    assert.ok(
      Math.abs(bs.difference) < 1,
      `${business || 'combined'} does not balance: ${JSON.stringify(bs)}`,
    );
  }
  const unbalanced = db
    .prepare(
      `SELECT ref_table, ref_id FROM ledger GROUP BY ref_table, ref_id
                                 HAVING abs(sum(debit) - sum(credit)) > 0.001`,
    )
    .all();
  assert.deepEqual(unbalanced, []);
  const moves = db
    .prepare("SELECT sum(qty_delta * cost) AS v FROM stock_moves WHERE business = 'pets_medic'")
    .get().v;
  near(
    reports.balanceSheet(db, { business: 'pets_medic' }).inventory,
    moves,
    'inventory vs stock moves',
  );
}

const line = (db, saleId, productId) =>
  db
    .prepare('SELECT id FROM sale_lines WHERE sale_id = ? AND product_id = ?')
    .get(saleId, productId).id;

test('sale returns keep weighed quantity and reject repeated lines in one refund', () => {
  const { db, ids } = seed();
  const qty = 0.769231;
  const sale = transactions.recordSale(db, day, {
    business: 'pets_medic',
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty, unit_price: 650, price_reason: 'test rate' }],
  });
  const sale_line_id = line(db, sale.ref_id, ids.food);
  const payload = { sale_id: sale.ref_id, refund_method: 'Cash', note: 'return' };
  assert.throws(
    () =>
      transactions.recordSaleReturn(db, day, {
        ...payload,
        lines: [
          { sale_line_id, qty },
          { sale_line_id, qty },
        ],
      }),
    /same return line/,
  );
  const returned = transactions.recordSaleReturn(db, day, {
    ...payload,
    lines: [{ sale_line_id, qty }],
  });
  assert.equal(
    db.prepare('SELECT refund FROM sale_returns WHERE id = ?').get(returned.ref_id).refund,
    500,
  );
  near(transactions.stockQty(db, ids.food, 1), 10, 'returned stock');
  db.close();
});

test('sale returns: refund, on account, partial, over-return, reversals', () => {
  const { db, ids } = seed();
  // 2 food @1500 + 4 collars @250 = 4000, bill discount 400 → 3600 (factor 0.9)
  const bill = transactions.recordSale(db, day, {
    business: 'pets_medic',
    payment_method: 'Cash',
    discount: 400,
    lines: [
      { product_id: ids.food, qty: 2 },
      { product_id: ids.collar, qty: 4 },
    ],
  }).ref_id;
  const cashBefore = reports.balanceSheet(db, { business: 'pets_medic' }).money.Cash;

  // Partial cash refund of 1 food: 1500 × 0.9 = 1350 back; stock +1 at cost 1000.
  const r1 = transactions.recordSaleReturn(db, day, {
    sale_id: bill,
    refund_method: 'Cash',
    note: 'bag torn',
    lines: [{ sale_line_id: line(db, bill, ids.food), qty: 1 }],
  });
  const ret = db.prepare('SELECT * FROM sale_returns WHERE id = ?').get(r1.ref_id);
  assert.equal(ret.total, 1350);
  assert.equal(ret.refund, 1350);
  near(
    reports.balanceSheet(db, { business: 'pets_medic' }).money.Cash,
    cashBefore - 1350,
    'cash after refund',
  );
  assert.equal(transactions.stockQty(db, ids.food, 1), 9);
  assertBooks(db);

  // Guards — and nothing written when refused.
  const n = () => db.prepare('SELECT count(*) n FROM ledger').get().n;
  const before = n();
  assert.throws(
    () =>
      transactions.recordSaleReturn(db, day, {
        sale_id: bill,
        refund_method: 'Cash',
        note: 'x',
        lines: [{ sale_line_id: line(db, bill, ids.food), qty: 2 }],
      }),
    /only 1 left/,
  );
  assert.throws(
    () =>
      transactions.recordSaleReturn(db, day, {
        sale_id: bill,
        refund_method: 'Cash',
        note: '  ',
        lines: [{ sale_line_id: line(db, bill, ids.food), qty: 1 }],
      }),
    /needs a reason/,
  );
  assert.throws(
    () =>
      transactions.recordSaleReturn(db, day, {
        sale_id: bill,
        refund_method: 'Account',
        note: 'x',
        lines: [{ sale_line_id: line(db, bill, ids.food), qty: 1 }],
      }),
    /walk-in/,
  );
  assert.throws(() => transactions.reverse(db, day, 'sales', bill, 'wrong bill'), /return\(s\)/);
  assert.equal(n(), before);

  // Reverse the return → stock and cash restored, quantity can be returned again.
  transactions.reverse(db, day, 'sale_returns', r1.ref_id, 'item was fine');
  assert.equal(transactions.stockQty(db, ids.food, 1), 8);
  near(
    reports.balanceSheet(db, { business: 'pets_medic' }).money.Cash,
    cashBefore,
    'cash after reversing the refund',
  );
  assertBooks(db);
  // With every return reversed, the whole bill can be reversed.
  transactions.reverse(db, day, 'sales', bill, 'wrong bill');
  assert.equal(transactions.stockQty(db, ids.food, 1), 10);
  assertBooks(db);

  // Credit customer: return taken off their balance.
  const credit = transactions.recordSale(db, day, {
    business: 'pets_medic',
    payment_method: 'Credit',
    customer_id: ids.farhan,
    lines: [{ product_id: ids.collar, qty: 4 }],
  }).ref_id;
  transactions.recordSaleReturn(db, day, {
    sale_id: credit,
    refund_method: 'Account',
    note: 'wrong size',
    lines: [{ sale_line_id: line(db, credit, ids.collar), qty: 3 }],
  });
  const farhan = reports.partyBalances(db).find((p) => p.name === 'Farhan Qureshi');
  assert.equal(farhan.ar, 250);
  assert.equal(transactions.stockQty(db, ids.collar, 1), 19);
  // P&L nets the return out of retail revenue and COGS.
  const pl = reports.profitAndLoss(db, { business: 'pets_medic' });
  assert.equal(pl.revenueRetail, 250);
  assert.equal(pl.cogs, 150);
  assertBooks(db);

  // State: the return shows in the sales list as a negative entry for that bill.
  const S = loadState(db, { office: false });
  const shown = S.sales.find((s) => s.isReturn && s.returnOf === credit);
  assert.ok(shown, 'return listed');
  assert.equal(shown.total, -750);
  assert.equal(shown.lines[0].costAtSale, undefined, 'no cost in counter mode');
});

test('purchase returns: on account and cash, stock checks, cost', () => {
  const { db, ids } = seed();
  const pur = transactions.recordPurchase(db, day, {
    business: 'pets_medic',
    supplier_id: ids.hivet,
    paid: 0,
    payment_method: 'Cash',
    lines: [{ product_id: ids.food, qty: 10, unit_cost: 1200 }],
  }).ref_id;
  near(
    db.prepare('SELECT cost FROM products WHERE id = ?').get(ids.food).cost,
    1100,
    'avg after purchase',
  );
  const pl = db.prepare('SELECT id FROM purchase_lines WHERE purchase_id = ?').get(pur).id;

  transactions.recordPurchaseReturn(db, day, {
    purchase_id: pur,
    refund_method: 'Account',
    note: 'expired',
    lines: [{ purchase_line_id: pl, qty: 4 }],
  });
  assert.equal(
    reports.partyBalances(db).find((p) => p.name === 'HIVET International').ap,
    12000 - 4800,
  );
  assert.equal(transactions.stockQty(db, ids.food, 1), 16);
  near(
    db.prepare('SELECT cost FROM products WHERE id = ?').get(ids.food).cost,
    (20 * 1100 - 4 * 1200) / 16,
    'avg after return',
  );
  assertBooks(db);

  assert.throws(
    () =>
      transactions.recordPurchaseReturn(db, day, {
        purchase_id: pur,
        refund_method: 'Cash',
        note: 'x',
        lines: [{ purchase_line_id: pl, qty: 7 }],
      }),
    /only 6 left/,
  );
  transactions.recordPurchaseReturn(db, day, {
    purchase_id: pur,
    refund_method: 'Cash',
    note: 'damaged',
    lines: [{ purchase_line_id: pl, qty: 2 }],
  });
  near(
    reports.balanceSheet(db, { business: 'pets_medic' }).money.Cash,
    50000 + 2400,
    'cash refund from supplier',
  );
  assertBooks(db);
  assert.throws(() => transactions.reverse(db, day, 'purchases', pur, 'oops'), /return\(s\)/);
});

test('cash count stores the expected figure; ledgers and exceptions', () => {
  const { db, ids } = seed();
  transactions.recordSale(db, day, {
    business: 'pets_medic',
    payment_method: 'Cash',
    lines: [{ product_id: ids.collar, qty: 2 }],
  });
  transactions.recordSale(db, day, {
    business: 'pets_medic',
    payment_method: 'Credit',
    customer_id: ids.farhan,
    lines: [{ product_id: ids.food, qty: 1, unit_price: 900, price_reason: 'old rate' }],
  });
  transactions.recordPayment(db, day, {
    party_id: ids.farhan,
    direction: 'in',
    amount: 400,
    payment_method: 'Cash',
  });
  // a count can take stock down to 0, never below it (src/db/transactions.js recordAdjustment)
  assert.throws(
    () =>
      transactions.recordAdjustment(db, day, {
        product_id: ids.collar,
        qty_delta: -20,
        note: 'count',
      }),
    /only 18 in stock/,
  );
  transactions.recordAdjustment(db, day, { product_id: ids.collar, qty_delta: -18, note: 'count' });

  assert.equal(
    transactions.recordCashCount(
      db,
      { branch_id: 1, user_id: 1, datetime: '2026-12-01 21:00:00' },
      { counts: { Cash: 50000 } },
    ),
    1,
  );
  const cc = db.prepare('SELECT * FROM cash_counts').get();
  assert.equal(cc.expected, 50000 + 500 + 400);
  assert.equal(cc.counted, 50000);
  assert.throws(() => transactions.recordCashCount(db, day, { counts: {} }), /at least one/);
  assert.throws(() => db.prepare('DELETE FROM cash_counts').run(), /append-only/);

  const led = reports.partyLedger(db, ids.farhan, {});
  assert.equal(led.balance, 500);
  assert.deepEqual(
    led.rows.map((r) => [r.increase, r.decrease]),
    [
      [900, 0],
      [0, 400],
    ],
  );
  const led2 = reports.partyLedger(db, ids.farhan, { from: '2026-12-02' });
  assert.equal(led2.broughtForward, 500);
  assert.equal(led2.rows.length, 0);

  // the counter may still sell more than the books show (owner's rule): stock goes below 0
  // and the Exceptions report flags it
  transactions.recordSale(
    db,
    { ...day, datetime: '2026-12-01 22:00:00' },
    {
      business: 'pets_medic',
      payment_method: 'Cash',
      lines: [{ product_id: ids.collar, qty: 2 }],
    },
  );
  const card = reports.productLedger(db, ids.collar, { branch_id: 1 });
  assert.deepEqual(
    card.rows.map((r) => r.balance),
    [20, 18, 0, -2],
  );

  const ex = Object.fromEntries(
    reports.exceptions(db, { branch_id: 1, cutoff: '2026-11-30' }).map((e) => [e.key, e]),
  );
  assert.equal(ex.negative_stock.rows.length, 1);
  assert.equal(ex.below_cost.rows.length, 1); // food sold at 900, cost 1000
  assert.equal(ex.cash_variance.rows.length, 1); // 900 short
  assert.ok(ex.adjustments.rows.length >= 1);
});
