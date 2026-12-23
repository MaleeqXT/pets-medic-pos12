// Stock received at the counter (owner's request 2026-12-06): the counter writes down a delivery
// (products, quantities, supplier, bill no.) with no cost. Nothing changes in stock or the books
// until the owner approves it with costs — then it is an ordinary purchase. Run with: npm test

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
const ledgerRows = (db) => db.prepare('SELECT count(*) n FROM ledger').get().n;

test('a counter delivery changes nothing until the owner approves it with costs', () => {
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
  assert.equal(stock(s.db, s.food), 0);
  assert.equal(ledgerRows(s.db), 0);
  // the counter sees it, with no cost anywhere
  const st = loadState(s.db, { office: false });
  assert.equal(st.stockReceipts[0].status, 'pending');
  assert.doesNotMatch(JSON.stringify(st.stockReceipts), /cost/i);
  // owner alert
  assert.ok(
    alerts(s.db, { branch_id: 1 }).some((a) => /1 delivery from the counter/.test(a.title)),
  );

  // owner approves: counted 10 bags, only 9 were good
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
  const bs = reports.balanceSheet(s.db, { business: PM });
  assert.ok(Math.abs(bs.difference) < 0.01);
  // decided once
  assert.throws(() => receiving.rejectStockReceipt(s.db, owner, id, 'x'), /already approved/);
  assert.throws(
    () => s.db.prepare("UPDATE stock_receipts SET note = 'x' WHERE id = ?").run(id),
    /approved or rejected once/,
  );
  assert.throws(() => s.db.prepare('DELETE FROM stock_receipts').run(), /never deleted/);
  assert.throws(() => s.db.prepare('DELETE FROM stock_receipt_lines').run(), /cannot change/);
});

test('rejecting needs a reason and leaves stock alone', () => {
  const s = seed();
  const id = receiving.recordStockReceipt(s.db, counter, {
    business: KT,
    supplier_id: s.ktSup,
    lines: [{ product_id: s.vac, qty: 50 }],
  });
  assert.throws(() => receiving.rejectStockReceipt(s.db, owner, id, ' '), /Say why/);
  receiving.rejectStockReceipt(s.db, owner, id, 'entered twice');
  assert.equal(stock(s.db, s.vac), 0);
  assert.throws(
    () =>
      receiving.approveStockReceipt(s.db, owner, id, {
        lines: [{ product_id: s.vac, qty: 50, unit_cost: 1 }],
      }),
    /already rejected/,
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

test('approval that fails (e.g. unpaid with no supplier) leaves the delivery pending', () => {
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
  assert.equal(stock(s.db, s.food), 0);
});

test('wiring: counter Stock tab, owner approval only with the PIN, no cost on the counter screen', () => {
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
