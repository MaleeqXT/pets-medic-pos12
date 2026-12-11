// Products across branches (owner 2026-12-10): high / low runners, not sold, stopped, falling and
// stock stuck at a branch, from this PC plus the other branches' files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const master = require('../src/db/master');
const statements = require('../src/db/statements');
const groupProducts = require('../src/db/groupproducts');

const PM = 'pets_medic';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-gp-'));

function pc(id, business = PM) {
  const db = openDatabase(':memory:');
  branches.setThisBranch(db, id);
  master.setCutoff(db, '2026-09-30');
  const at = (dt) => ({ branch_id: id, user_id: 1, datetime: dt });
  const c0 = at('2026-09-30 23:59:59');
  const ids = {};
  // the same products on every PC, matched by code
  for (const [code, name, price, cost] of [
    ['F1', 'Cat food 2kg', 5000, 4000],
    ['F2', 'Dog food 3kg', 6000, 5000],
    ['A1', 'Collar', 1000, 500],
    ['A2', 'Bird cage', 12000, 9000],
    ['A3', 'Shampoo', 1500, 900],
  ]) {
    ids[code] = master.saveProduct(db, c0, {
      code,
      name,
      unit: 'PCS',
      sale_price: price,
      business,
    });
    transactions.recordOpening(db, c0, {
      kind: 'stock',
      product_id: ids[code],
      qty: 50,
      unit_cost: cost,
    });
  }
  const sell = (dt, code, qty) =>
    transactions.recordSale(db, at(dt), {
      business,
      payment_method: 'Cash',
      lines: [{ product_id: ids[code], qty }],
    });
  return { db, at, ids, sell };
}

test('products across branches: classes, not sold, stopped, falling, stuck; returns and KT left out', () => {
  const st = pc(1),
    qr = pc(2),
    kt = pc(4, 'khosa_traders');
  // October (the period before)
  st.sell('2026-10-05 10:00:00', 'F1', 10);
  st.sell('2026-10-06 10:00:00', 'A3', 10); // shampoo sells in October only: stopped
  qr.sell('2026-10-07 10:00:00', 'F2', 20); // dog food falls from 20 to 5
  // November
  st.sell('2026-11-03 10:00:00', 'F1', 20);
  qr.sell('2026-11-03 11:00:00', 'F1', 15);
  qr.sell('2026-11-04 11:00:00', 'F2', 5);
  const s = st.sell('2026-11-05 10:00:00', 'A1', 3); // collar: ST sells, QR holds 50 and sells none
  const line = st.db
    .prepare('SELECT id FROM sale_lines WHERE sale_id = ?')
    .get(s.ref_id ?? s.id ?? s);
  transactions.recordSaleReturn(st.db, st.at('2026-11-06 10:00:00'), {
    sale_id: s.ref_id ?? s.id ?? s,
    lines: [{ sale_line_id: line.id, qty: 1 }],
    refund_method: 'Cash',
    note: 'wrong size',
  });
  const bad = st.sell('2026-11-07 10:00:00', 'F2', 4);
  transactions.reverse(
    st.db,
    st.at('2026-11-07 11:00:00'),
    'sales',
    bad.ref_id ?? bad.id ?? bad,
    'entered twice',
  );
  kt.sell('2026-11-03 10:00:00', 'F1', 40); // Khosa Traders must never count for Pets Medic

  const dir = path.join(tmp, 'branches');
  for (const [x, n] of [
    [qr, 'QR.pmbranch'],
    [kt, 'KT.pmbranch'],
  ]) {
    const f = path.join(tmp, n);
    branches.exportBranchFile(x.db, f);
    branches.importBranchFile(st.db, { user_id: 1 }, f, dir);
  }

  const r = groupProducts.groupProducts(st.db, dir, { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(r.prev, { from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(
    r.branches.map((b) => b.code),
    ['ST', 'QR'],
  );
  const row = (name) => r.rows.find((x) => x.name === name);

  const cat = row('Cat food 2kg');
  assert.equal(cat.qty, 35, 'ST 20 + QR 15; the KT file is left out');
  assert.equal(cat.by.ST.qty, 20);
  assert.equal(cat.by.QR.qty, 15);
  assert.equal(cat.amount, 175000);
  assert.equal(cat.prevAmount, 50000);
  assert.equal(cat.class, 'high');
  assert.equal(cat.stock, 55); // ST 50 - 10 - 20, QR 50 - 15
  assert.equal(cat.lastSold, '2026-11-03');

  const collar = row('Collar');
  assert.equal(collar.qty, 2, 'three sold, one returned');
  assert.equal(collar.amount, 2000);
  assert.equal(collar.class, 'low');
  const dog = row('Dog food 3kg');
  assert.equal(dog.qty, 5, 'the reversed bill nets out');
  assert.equal(dog.change, -75);
  assert.equal(dog.by.ST.lastSold, null, 'a reversed bill is not a sale');

  const names = (k) => r.lists[k].map((x) => x.name);
  assert.deepEqual(names('high'), ['Cat food 2kg']);
  assert.ok(names('low').includes('Collar'));
  assert.deepEqual(names('notSold'), ['Bird cage', 'Shampoo']);
  assert.deepEqual(names('stopped'), ['Shampoo']);
  assert.deepEqual(names('falling'), ['Dog food 3kg']);
  const stuck = r.lists.stuck.find((x) => x.name === 'Collar');
  assert.equal(stuck.at, 'QR');
  assert.equal(stuck.stock, 50);
  assert.deepEqual(stuck.sellsAt, ['ST']);
  assert.ok(r.lists.stuck.some((x) => x.name === 'Dog food 3kg' && x.at === 'ST'));

  // stock value per branch ties with the books' Stock value on that PC
  const own = r.rows.reduce((a, x) => a + (x.by.ST ? x.by.ST.stockValue : 0), 0);
  assert.equal(
    Math.round(own),
    Math.round(statements.stockValueAt(st.db, { business: PM, to: '2026-11-30' }).value),
  );
  assert.equal(r.totals.amount, 175000 + 2000 + 30000);

  // Khosa Traders on its own PC: only its own books
  const k = groupProducts.groupProducts(kt.db, path.join(tmp, 'none'), {
    from: '2026-11-01',
    to: '2026-11-30',
    business: 'khosa_traders',
  });
  assert.deepEqual(
    k.branches.map((b) => b.code),
    ['KT'],
  );
  assert.equal(k.rows.find((x) => x.name === 'Cat food 2kg').qty, 40);
  assert.throws(
    () => groupProducts.groupProducts(st.db, dir, { from: '2026-11-30', to: '2026-11-01' }),
    /period/,
  );
});
