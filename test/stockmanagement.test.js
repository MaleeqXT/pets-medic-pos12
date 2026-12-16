'use strict';
// Stock management: purchases, weighted cost, returns, reversals, counts, transfers, and the
// checks that stop stock going below zero. Every case also checks the books still balance.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const reports = require('../src/db/reports');

const PM = 'pets_medic';
const KT = 'khosa_traders';

function books() {
  const db = openDatabase(':memory:');
  // these books are about something else: they pay cash without first having any (the
  // cash-drawer rule has its own test, cashdrawer.test.js)
  db.prepare(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (\'ui\', \'{"controls":{"cashNeverNegative":false}}\')',
  ).run();
  branches.setThisBranch(db, 1);
  let n = 0;
  // each entry a minute later, all on one open day
  const at = () => ({
    branch_id: 1,
    user_id: 1,
    datetime: `2026-12-10 10:${String(n++).padStart(2, '0')}:00`,
  });
  const product = (code, business = PM) =>
    Number(
      db
        .prepare(
          `INSERT INTO products (code, name, unit, sale_price, business) VALUES (?, ?, 'PCS', 1000, ?)`,
        )
        .run(code, 'Item ' + code, business).lastInsertRowid,
    );
  const supplier = (name, business = PM) =>
    Number(
      db
        .prepare(`INSERT INTO parties (name, type, phone, business) VALUES (?, 'supplier', '', ?)`)
        .run(name, business).lastInsertRowid,
    );
  const qty = (id) => transactions.stockQty(db, id, 1);
  const cost = (id) => db.prepare('SELECT cost FROM products WHERE id = ?').get(id).cost;
  const balanced = () => {
    const t = db.prepare('SELECT sum(debit) d, sum(credit) c FROM ledger').get();
    assert.ok(Math.abs((t.d || 0) - (t.c || 0)) < 0.01, 'ledger debits = credits');
    for (const business of [PM, KT]) {
      const bs = reports.balanceSheet(db, { business, to: '2026-12-31' });
      assert.ok(Math.abs(bs.difference) < 1, `${business} balance sheet balances`);
    }
  };
  return { db, at, product, supplier, qty, cost, balanced };
}

test('purchases: paid in full, part paid, no supplier, several products, weighted cost', () => {
  const b = books();
  const a = b.product('A'),
    c = b.product('C');
  const sup = b.supplier('Pet Supplies');
  // paid in full, no supplier
  transactions.recordPurchase(b.db, b.at(), {
    business: PM,
    paid: 6000,
    payment_method: 'Cash',
    lines: [{ product_id: a, qty: 10, unit_cost: 600 }],
  });
  // unpaid without a supplier is refused
  assert.throws(
    () =>
      transactions.recordPurchase(b.db, b.at(), {
        business: PM,
        paid: 100,
        payment_method: 'Cash',
        lines: [{ product_id: a, qty: 1, unit_cost: 600 }],
      }),
    /needs a supplier/,
  );
  // part paid, two products: 10 more of A at 900 → average (6000 + 9000) / 20 = 750
  transactions.recordPurchase(b.db, b.at(), {
    business: PM,
    supplier_id: sup,
    paid: 5000,
    payment_method: 'Cash',
    lines: [
      { product_id: a, qty: 10, unit_cost: 900 },
      { product_id: c, qty: 4, unit_cost: 250 },
    ],
  });
  assert.equal(b.qty(a), 20);
  assert.equal(b.qty(c), 4);
  assert.equal(b.cost(a), 750);
  // the supplier is owed the unpaid part: 9000 + 1000 − 5000
  const owed = reports.partyBalances(b.db, { business: PM }).find((p) => p.id === sup);
  assert.equal(owed.ap, 5000);
  // paid more than the bill is refused
  assert.throws(
    () =>
      transactions.recordPurchase(b.db, b.at(), {
        business: PM,
        supplier_id: sup,
        paid: 99999,
        payment_method: 'Cash',
        lines: [{ product_id: a, qty: 1, unit_cost: 10 }],
      }),
    /more than the purchase total/,
  );
  // a product of the other business is refused
  const kt = b.product('K', KT);
  assert.throws(
    () =>
      transactions.recordPurchase(b.db, b.at(), {
        business: PM,
        paid: 10,
        payment_method: 'Cash',
        lines: [{ product_id: kt, qty: 1, unit_cost: 10 }],
      }),
    /belongs to/,
  );
  b.balanced();
});

test('returns and reversal: part and full return, over-return refused, reversal brings stock back', () => {
  const b = books();
  const a = b.product('A');
  const sup = b.supplier('Pet Supplies');
  const p = transactions.recordPurchase(b.db, b.at(), {
    business: PM,
    supplier_id: sup,
    paid: 0,
    lines: [{ product_id: a, qty: 10, unit_cost: 500 }],
  }).ref_id;
  const line = b.db.prepare('SELECT id FROM purchase_lines WHERE purchase_id = ?').get(p).id;
  const ret = (qty) =>
    transactions.recordPurchaseReturn(b.db, b.at(), {
      purchase_id: p,
      note: 'damaged',
      refund_method: 'Account',
      lines: [{ purchase_line_id: line, product_id: a, qty }],
    });
  ret(3);
  assert.equal(b.qty(a), 7);
  assert.throws(() => ret(8), /./, 'more than is left of the bill');
  ret(7);
  assert.equal(b.qty(a), 0);
  b.balanced();

  // a fresh purchase reversed: stock comes back off, the original row is kept
  const p2 = transactions.recordPurchase(b.db, b.at(), {
    business: PM,
    paid: 1000,
    payment_method: 'Cash',
    lines: [{ product_id: a, qty: 2, unit_cost: 500 }],
  }).ref_id;
  assert.equal(b.qty(a), 2);
  transactions.reverse(b.db, b.at(), 'purchases', p2, 'wrong supplier');
  assert.equal(b.qty(a), 0);
  assert.throws(
    () => transactions.reverse(b.db, b.at(), 'purchases', p2, 'again'),
    /./,
    'a purchase is reversed only once',
  );
  assert.equal(b.db.prepare('SELECT count(*) n FROM purchases').get().n, 3);
  b.balanced();
});

test('sales take stock off and a sale return puts it back', () => {
  const b = books();
  const a = b.product('A');
  transactions.recordPurchase(b.db, b.at(), {
    business: PM,
    paid: 5000,
    payment_method: 'Cash',
    lines: [{ product_id: a, qty: 10, unit_cost: 500 }],
  });
  const s = transactions.recordSale(b.db, b.at(), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: a, qty: 4 }],
  }).ref_id;
  assert.equal(b.qty(a), 6);
  const sl = b.db.prepare('SELECT id FROM sale_lines WHERE sale_id = ?').get(s).id;
  transactions.recordSaleReturn(b.db, b.at(), {
    sale_id: s,
    note: 'not needed',
    refund_method: 'Cash',
    lines: [{ sale_line_id: sl, product_id: a, qty: 1 }],
  });
  assert.equal(b.qty(a), 7);
  // one stock move per line: the sale is never taken off twice
  assert.equal(
    b.db.prepare(`SELECT count(*) n FROM stock_moves WHERE ref_table = 'sales'`).get().n,
    1,
  );
  b.balanced();
});

test('adjustments: plus and minus, a reason is needed, never below zero', () => {
  const b = books();
  const a = b.product('A');
  transactions.recordPurchase(b.db, b.at(), {
    business: PM,
    paid: 2500,
    payment_method: 'Cash',
    lines: [{ product_id: a, qty: 5, unit_cost: 500 }],
  });
  transactions.recordAdjustment(b.db, b.at(), { product_id: a, qty_delta: 2, note: 'found' });
  transactions.recordAdjustment(b.db, b.at(), { product_id: a, qty_delta: -3, note: 'damage' });
  assert.equal(b.qty(a), 4);
  assert.throws(
    () => transactions.recordAdjustment(b.db, b.at(), { product_id: a, qty_delta: -1, note: '' }),
    /needs a reason/,
  );
  assert.throws(
    () =>
      transactions.recordAdjustment(b.db, b.at(), { product_id: a, qty_delta: -5, note: 'loss' }),
    /only 4 in stock/,
  );
  assert.equal(b.qty(a), 4);
  b.balanced();
});

test('count sheet: every difference posted at once, matching lines skipped, all or nothing', () => {
  const b = books();
  const a = b.product('A'),
    c = b.product('C'),
    d = b.product('D');
  transactions.recordPurchase(b.db, b.at(), {
    business: PM,
    paid: 4000,
    payment_method: 'Cash',
    lines: [
      { product_id: a, qty: 5, unit_cost: 400 },
      { product_id: c, qty: 5, unit_cost: 400 },
    ],
  });
  const r = transactions.recordCount(b.db, b.at(), {
    business: PM,
    note: 'Month-end count',
    lines: [
      { product_id: a, counted: 3 },
      { product_id: c, counted: 5 },
      { product_id: d, counted: 2 },
    ],
  });
  assert.equal(r.changed, 2);
  assert.equal(b.qty(a), 3);
  assert.equal(b.qty(c), 5);
  assert.equal(b.qty(d), 2);
  const notes = b.db.prepare('SELECT note FROM adjustments ORDER BY id').all();
  assert.match(notes[0].note, /^Physical count: Month-end count \(counted 3\)/);
  // Prevent an old count from overwriting another counter's intervening sale.
  for (const counted of [null, '', undefined, Infinity]) {
    assert.throws(
      () =>
        transactions.recordCount(b.db, b.at(), {
          business: PM,
          note: 'Invalid',
          lines: [{ product_id: a, counted }],
        }),
      /counted quantity/,
    );
  }
  assert.throws(
    () =>
      transactions.recordCount(b.db, b.at(), {
        business: PM,
        note: 'Stale',
        lines: [
          { product_id: a, counted: 0, expected: 3 },
          { product_id: c, counted: 0, expected: 6 },
        ],
      }),
    /Stock changed/,
  );
  assert.throws(
    () =>
      transactions.recordAdjustment(b.db, b.at(), {
        product_id: a,
        expected: 5,
        qty_delta: -1,
        note: 'Stale',
      }),
    /Stock changed/,
  );
  assert.equal(b.qty(a), 3);
  assert.equal(b.qty(c), 5);
  // a bad line saves nothing
  assert.throws(
    () =>
      transactions.recordCount(b.db, b.at(), {
        business: PM,
        note: 'again',
        lines: [
          { product_id: a, counted: 1 },
          { product_id: c, counted: -1 },
        ],
      }),
    /cannot be negative/,
  );
  assert.equal(b.qty(a), 3);
  assert.throws(
    () =>
      transactions.recordCount(b.db, b.at(), {
        business: PM,
        note: '',
        lines: [{ product_id: a, counted: 1 }],
      }),
    /needs a reason/,
  );
  assert.throws(
    () =>
      transactions.recordCount(b.db, b.at(), {
        business: PM,
        note: 'x',
        lines: [
          { product_id: a, counted: 1 },
          { product_id: a, counted: 2 },
        ],
      }),
    /counted twice/,
  );
  b.balanced();
});

test('branch transfer: not to itself, never more than this branch has', () => {
  const b = books();
  const a = b.product('A');
  transactions.recordPurchase(b.db, b.at(), {
    business: PM,
    paid: 3000,
    payment_method: 'Cash',
    lines: [{ product_id: a, qty: 6, unit_cost: 500 }],
  });
  assert.throws(
    () =>
      transactions.recordTransferOut(b.db, b.at(), {
        business: PM,
        to_branch_id: 1,
        lines: [{ product_id: a, qty: 1 }],
      }),
    /another branch/,
  );
  assert.throws(
    () =>
      transactions.recordTransferOut(b.db, b.at(), {
        business: PM,
        to_branch_id: 2,
        lines: [
          { product_id: a, qty: 4 },
          { product_id: a, qty: 3 },
        ],
      }),
    /only 6 in stock here/,
  );
  transactions.recordTransferOut(b.db, b.at(), {
    business: PM,
    to_branch_id: 2,
    lines: [{ product_id: a, qty: 4 }],
  });
  assert.equal(b.qty(a), 2);
  b.balanced();
});
