// Stock received at the counter (owner's request 2026-12-06): the counter writes down a delivery
// (products, quantities, supplier, bill no.) with no cost. It is in stock at once (2026-12-24), at the
// last known cost; when the owner enters the bill an ordinary purchase takes its place. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const receiving = require('../src/db/receiving');
const { loadState } = require('../src/db/state');
const { alerts } = require('../src/db/alerts');
const { stockBook } = require('../src/db/stockbook');

const PM = 'pets_medic',
  KT = 'khosa_traders';
const counter = { branch_id: 1, user_id: null, datetime: '2026-12-06 10:00:00' };
const owner = { branch_id: 1, user_id: 1, datetime: '2026-12-06 18:00:00' };
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function seed() {
  const db = openDatabase(':memory:');
  const id = (r) => Number(r.lastInsertRowid);
  const party = db.prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)');
  const prod = db.prepare(
    'INSERT INTO products (code, name, unit, sale_price, business, expiry_req) VALUES (?, ?, ?, ?, ?, ?)',
  );
  return {
    db,
    sup: id(party.run('Vet Supplies', 'supplier', PM)),
    ktSup: id(party.run('Vaksindo', 'supplier', KT)),
    food: id(prod.run('F1', 'Dog food', 'bag', 3000, PM, 0)),
    drops: id(prod.run('D1', 'Eye drops', 'pcs', 500, PM, 1)),
    vac: id(prod.run('V1', 'ND vaccine', 'pcs', 2000, KT, 0)),
  };
}
const stock = (db, pid) =>
  db.prepare('SELECT coalesce(sum(qty_delta),0) q FROM stock_moves WHERE product_id = ?').get(pid)
    .q;
// the stock is worth what the books say, the books balance, and nothing is left on the holding account
function sound(db, business, received = 0) {
  const bs = reports.balanceSheet(db, { business });
  assert.ok(Math.abs(bs.difference) < 0.01, 'books balance');
  assert.ok(Math.abs(bs.goodsReceived - received) < 0.01, `goods received ${bs.goodsReceived}`);
  const worth = db
    .prepare('SELECT coalesce(sum(qty_delta * cost), 0) v FROM stock_moves WHERE business = ?')
    .pluck()
    .get(business);
  assert.ok(Math.abs(bs.inventory - worth) < 0.01, `stock ${bs.inventory} = ${worth}`);
  return bs;
}

test('a counter delivery is in stock at once; the bill takes its place', () => {
  const s = seed();
  const id = receiving.recordStockReceipt(s.db, counter, {
    business: PM,
    supplier_id: s.sup,
    bill_no: 'VS-881',
    lines: [
      { product_id: s.food, qty: 10 },
      { product_id: s.drops, qty: 24, expiry: '2027-06-30' },
    ],
  });
  assert.equal(stock(s.db, s.food), 10);
  assert.equal(stock(s.db, s.drops), 24);
  sound(s.db, PM);
  // the counter sees it, with no cost anywhere
  const st = loadState(s.db, { office: false });
  assert.equal(st.stockReceipts[0].status, 'pending');
  assert.doesNotMatch(JSON.stringify(st.stockReceipts), /cost/i);
  assert.equal(st.products.find((p) => p.id === s.food).qty, 10);
  // owner alert
  assert.ok(
    alerts(s.db, { branch_id: 1 }).some((a) =>
      /1 delivery added to stock by the cashier/.test(a.title),
    ),
  );

  // the owner enters the bill: counted 10 bags, only 9 were good
  const pid = receiving.approveStockReceipt(s.db, owner, id, {
    lines: [
      { product_id: s.food, qty: 9, unit_cost: 2500 },
      { product_id: s.drops, qty: 24, unit_cost: 300 },
    ],
    paid: 0,
  });
  assert.equal(stock(s.db, s.food), 9);
  assert.equal(stock(s.db, s.drops), 24);
  const pu = s.db.prepare('SELECT * FROM purchases WHERE id = ?').get(pid);
  assert.equal(pu.total, 9 * 2500 + 24 * 300);
  assert.equal(pu.supplier_id, s.sup);
  assert.match(pu.note, /counter GRN-B1-000001.*VS-881/);
  const r = s.db.prepare('SELECT * FROM stock_receipts WHERE id = ?').get(id);
  assert.equal(r.status, 'approved');
  assert.equal(r.purchase_id, pid);
  assert.match(r.decided_note, /Dog food 10 → 9/);
  // owed to the supplier; books balance
  assert.equal(sound(s.db, PM).payables, pu.total);
  // decided once
  assert.throws(
    () => receiving.rejectStockReceipt(s.db, owner, id, 'x'),
    /already entered as a purchase/,
  );
  assert.throws(
    () => s.db.prepare("UPDATE stock_receipts SET note = 'x' WHERE id = ?").run(id),
    /approved or rejected once/,
  );
  assert.throws(() => s.db.prepare('DELETE FROM stock_receipts').run(), /never deleted/);
  assert.throws(() => s.db.prepare('DELETE FROM stock_receipt_lines').run(), /cannot change/);
});

test('sold before the bill came: the price difference is in the profit, not left in the stock', () => {
  const s = seed();
  transactions.recordPurchase(s.db, counter, {
    business: PM,
    supplier_id: s.sup,
    lines: [{ product_id: s.food, qty: 5, unit_cost: 2000 }],
  });
  const id = receiving.recordStockReceipt(s.db, counter, {
    business: PM,
    supplier_id: s.sup,
    lines: [{ product_id: s.food, qty: 10 }],
  });
  sound(s.db, PM, 20000); // at the last known cost
  transactions.recordSale(
    s.db,
    { ...counter, datetime: '2026-12-06 12:00:00' },
    {
      business: PM,
      lines: [{ product_id: s.food, qty: 12, unit_price: 3000 }],
      payment_method: 'Cash',
      paid: 36000,
    },
  );
  const bill = (cost) => ({ lines: [{ product_id: s.food, qty: 10, unit_cost: cost }] });
  assert.throws(
    () =>
      receiving.approveStockReceipt(
        s.db,
        { ...owner, datetime: '2026-12-05 10:00:00' },
        id,
        bill(1),
      ),
    /before the day the goods came/,
  );
  receiving.approveStockReceipt(s.db, owner, id, bill(2500));
  const bs = sound(s.db, PM);
  assert.equal(stock(s.db, s.food), 3);
  assert.equal(bs.inventory, 3 * 2500);
  // 5 at 2000 and 7 at 2500 were sold
  assert.equal(bs.netProfit, 36000 - 5 * 2000 - 7 * 2500);
  assert.equal(bs.payables, 5 * 2000 + 10 * 2500);
});

test('a delivery from before the change goes into stock once', () => {
  const s = seed();
  s.db
    .prepare(
      "INSERT INTO stock_receipts (id, datetime, branch_id, business) VALUES (1, '2026-12-05 09:00:00', 1, ?)",
    )
    .run(KT);
  s.db
    .prepare('INSERT INTO stock_receipt_lines (receipt_id, product_id, qty) VALUES (1, ?, 5)')
    .run(s.vac);
  assert.equal(receiving.stockWaiting(s.db, 2), 0); // another branch's PC
  assert.equal(receiving.stockWaiting(s.db, 1), 1);
  assert.equal(receiving.stockWaiting(s.db, 1), 0);
  assert.equal(stock(s.db, s.vac), 5);
});

test('taking a wrong delivery out needs a reason and undoes it', () => {
  const s = seed();
  const id = receiving.recordStockReceipt(s.db, counter, {
    business: KT,
    supplier_id: s.ktSup,
    lines: [{ product_id: s.vac, qty: 50 }],
  });
  assert.throws(() => receiving.rejectStockReceipt(s.db, owner, id, ' '), /Say why/);
  assert.equal(stock(s.db, s.vac), 50);
  receiving.rejectStockReceipt(s.db, owner, id, 'entered twice');
  sound(s.db, KT);
  assert.equal(stock(s.db, s.vac), 0);
  assert.throws(
    () =>
      receiving.approveStockReceipt(s.db, owner, id, {
        lines: [{ product_id: s.vac, qty: 50, unit_cost: 1 }],
      }),
    /already taken out/,
  );
});

test('the counter cannot mix businesses, skip an expiry date or send nothing', () => {
  const s = seed();
  const bad = (input, re) =>
    assert.throws(
      () => receiving.recordStockReceipt(s.db, counter, { business: PM, ...input }),
      re,
    );
  bad({ lines: [] }, /at least one/);
  bad({ lines: [{ product_id: s.vac, qty: 1 }] }, /other business/);
  bad(
    { supplier_id: s.ktSup, lines: [{ product_id: s.food, qty: 1 }] },
    /other business's supplier/,
  );
  bad({ lines: [{ product_id: s.drops, qty: 5 }] }, /expiry date/);
  bad({ lines: [{ product_id: s.food, qty: 0 }] }, /more than 0/);
  bad(
    {
      lines: [
        { product_id: s.food, qty: 1 },
        { product_id: s.food, qty: 2 },
      ],
    },
    /twice/,
  );
  assert.equal(s.db.prepare('SELECT count(*) n FROM stock_receipts').get().n, 0);
});

test('bags, whole pieces and the same bill twice', () => {
  const s = seed();
  const kg = Number(
    s.db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('K1', 'Loose feed', 'KG', 500, ?)",
      )
      .run(PM).lastInsertRowid,
  );
  const save = (line, more) =>
    receiving.recordStockReceipt(s.db, counter, { business: PM, lines: [line], ...more });
  save({ product_id: kg, packs: 10, pack_size: 7.5 }, { bill_no: 'A-77' });
  const [l] = loadState(s.db, { office: false }).stockReceipts[0].lines;
  assert.deepEqual([l.qty, l.packs, l.packSize], [75, 10, 7.5]);
  save({ product_id: kg, qty: 2.5 });
  assert.throws(() => save({ product_id: s.food, qty: 2.5 }), /counted in bags: write a whole/);
  assert.throws(() => save({ product_id: kg, packs: 2 }), /each bag or box/);
  assert.throws(() => save({ product_id: kg, packs: 1.5, pack_size: 10 }), /whole number/);
  assert.throws(() => save({ product_id: kg, packs: -2, pack_size: -10 }), /each bag or box/);
  // the same bill, typed another way, with or without the supplier
  assert.throws(
    () => save({ product_id: kg, qty: 5 }, { bill_no: 'a 77', supplier_id: s.sup }),
    /already written down \(GRN-B1-000001/,
  );
  // rejected: it may be written again
  receiving.rejectStockReceipt(s.db, owner, 1, 'wrong');
  save({ product_id: kg, qty: 5 }, { bill_no: 'A-77' });
});

test('a supplier who is not on the list is kept by name', () => {
  const s = seed();
  const save = (more) =>
    receiving.recordStockReceipt(s.db, counter, {
      business: PM,
      lines: [{ product_id: s.food, qty: 1 }],
      supplier_name: ' Ali Feeds ',
      ...more,
    });
  save({});
  save({ supplier_id: s.sup }); // chosen from the list: that is the name
  assert.deepEqual(
    loadState(s.db, { office: false }).stockReceipts.map((r) => [r.supplierName, r.supplierId]),
    [
      ['Ali Feeds', null],
      ['', s.sup],
    ],
  );
  const day = loadState(s.db, { office: false }).stockReceipts[0].date;
  assert.equal(
    stockBook(s.db, { business: PM, from: day, to: day }).noted[0].supplier,
    'Ali Feeds',
  );
});

test('the reports name every delivery and every stock change that is not a sale', () => {
  const s = seed();
  s.db.prepare("INSERT INTO users (id, name, role) VALUES (7, 'Ali', 'counter')").run();
  const by = { ...counter, user_id: 7 };
  const note = (more) =>
    receiving.recordStockReceipt(s.db, by, {
      business: PM,
      supplier_id: s.sup,
      lines: [{ product_id: s.food, qty: 10 }],
      ...more,
    });
  const a = note({ bill_no: '1' });
  note({ bill_no: '2' });
  receiving.approveStockReceipt(s.db, owner, a, {
    lines: [{ product_id: s.food, qty: 9, unit_cost: 100 }],
  });
  transactions.recordAdjustment(s.db, owner, {
    product_id: s.food,
    qty_delta: -2,
    note: 'Damaged: torn',
  });
  transactions.recordSale(
    s.db,
    { ...counter, datetime: '2026-12-06 19:00:00' },
    {
      business: PM,
      lines: [{ product_id: s.food, qty: 1, unit_price: 3000 }],
      paid: 3000,
      payment_method: 'Cash',
    },
  );
  const day = (from, business = PM) => stockBook(s.db, { business, from, to: from });
  const book = day('2026-12-06');
  assert.deepEqual(
    book.noted.map((x) => [x.by, x.status, x.lines[0].qty]),
    [
      ['Ali', 'approved', 10],
      ['Ali', 'pending', 10],
    ],
  );
  assert.match(book.noted[0].decidedNote, /10 → 9/);
  assert.deepEqual(
    book.moved.map((x) => [x.kind, x.qty]),
    [
      ['purchase', -1], // the bill said 9 of the 10 that were written down
      ['lost', -2],
    ],
  );
  assert.doesNotMatch(JSON.stringify(book), /cost/i);
  // each delivery is in the report of its own day; the other business sees nothing
  assert.equal(day('2026-12-07').noted.length, 0);
  assert.deepEqual(day('2026-12-06', KT), { noted: [], moved: [] });
});

test('a bill that cannot be saved (e.g. unpaid with no supplier) leaves the delivery as it was', () => {
  const s = seed();
  const id = receiving.recordStockReceipt(s.db, counter, {
    business: PM,
    lines: [{ product_id: s.food, qty: 2 }],
  });
  assert.throws(
    () =>
      receiving.approveStockReceipt(s.db, owner, id, {
        lines: [{ product_id: s.food, qty: 2, unit_cost: 100 }],
      }),
    /needs a supplier/,
  );
  assert.equal(
    s.db.prepare('SELECT status FROM stock_receipts WHERE id = ?').get(id).status,
    'pending',
  );
  assert.equal(stock(s.db, s.food), 2);
  sound(s.db, PM);
});

test('wiring: counter Stock tab, prices only with the PIN, no cost on the counter screen', () => {
  const core = read('src/renderer/core.js');
  assert.equal((core.match(/\["stock", "Stock", "", 1\]/g) || []).length, 2); // PM and KT
  assert.ok(read('src/renderer/index.html').includes('<script src="counter-stock.js"></script>'));
  const cs = read('src/renderer/counter-stock.js');
  assert.doesNotMatch(
    cs.replace(/\/\*[\s\S]*?\*\//g, ''),
    /avgCost|unit_cost|\btp\b|profit|markup/,
  );
  assert.ok(cs.includes('call("saveStockReceipt"'));
  const ipc = read('src/main/ipc.js');
  for (const ch of ['db:approveStockReceipt', 'db:rejectStockReceipt']) {
    const at = ipc.indexOf(`handle('${ch}'`);
    assert.ok(at > 0 && ipc.slice(at, at + 160).includes('requireOffice()'), ch);
  }
  assert.ok(read('src/renderer/owner-stock.js').includes('stockPages.counter = '));
});
