// In-app price sheet and product change log (v10), owner's request 2026-12-05. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const transactions = require('../src/db/transactions');

const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });
const now = at('2026-12-05 11:00:00');

function seed() {
  const db = openDatabase(':memory:');
  const id = (r) => Number(r.lastInsertRowid);
  const ins = db.prepare(
    'INSERT INTO products (code, name, company, unit, sale_price, trade_price, is_service, business) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
  );
  const a = id(ins.run('F1', 'Cat food 1kg', 'Royal', 'PCS', 1000, 900, 'pets_medic'));
  const b = id(ins.run('V1', 'ND vaccine', 'Hipra', 'VIAL', 500, 450, 'khosa_traders'));
  const row = (pid) => db.prepare('SELECT * FROM products WHERE id = ?').get(pid);
  const payload = (pid, over = {}) => ({ ...row(pid), id: pid, ...over });
  return { db, a, b, row, payload };
}

test('v10: product_changes exists and is append-only', () => {
  const { db, a } = seed();
  db.prepare(
    "INSERT INTO product_changes (product_id, field, old_value, new_value, user_id, source, changed_at) VALUES (?, 'sale_price', '1', '2', 1, 'sheet', '2026-12-05 10:00:00')",
  ).run(a);
  assert.throws(() => db.prepare('UPDATE product_changes SET new_value = 3').run(), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM product_changes').run(), /append-only/);
  assert.throws(() =>
    db
      .prepare(
        "INSERT INTO product_changes (product_id, field, source, changed_at) VALUES (?, 'x', 'hack', 'now')",
      )
      .run(a),
  );
});

test('the sheet saves several products at once and logs each changed field', () => {
  const { db, a, b, row, payload } = seed();
  const r = master.saveProductSheet(db, now, [
    payload(a, { sale_price: '1100', company: 'Royal Canin' }),
    payload(b, { trade_price: 470 }),
  ]);
  assert.equal(r.saved, 2);
  assert.equal(row(a).sale_price, 1100);
  assert.equal(row(a).company, 'Royal Canin');
  assert.equal(row(b).trade_price, 470);
  const log = master.productChanges(db);
  assert.equal(log.length, 3);
  const price = log.find((x) => x.product_id === a && x.field === 'sale_price');
  assert.equal(price.old_value, '1000');
  assert.equal(price.new_value, '1100');
  assert.equal(price.source, 'sheet');
  assert.equal(price.changed_at, '2026-12-05 11:00:00');
  assert.equal(price.code, 'F1');
  // unchanged fields are not logged
  assert.ok(!log.some((x) => x.field === 'name'));
  assert.equal(master.productChanges(db, { product_id: b }).length, 1);
});

test('one bad row saves nothing and names the product', () => {
  const { db, a, b, row, payload } = seed();
  assert.throws(
    () =>
      master.saveProductSheet(db, now, [
        payload(a, { sale_price: 1200 }),
        payload(b, { sale_price: 'abc' }),
      ]),
    /V1.*sale price must be a number/,
  );
  assert.equal(row(a).sale_price, 1000, 'first row rolled back');
  assert.equal(master.productChanges(db).length, 0);
  assert.throws(
    () => master.saveProductSheet(db, now, [payload(a, { code: 'V1' })]),
    /already exists/,
  );
  assert.throws(
    () => master.saveProductSheet(db, now, [{ code: 'NEW', name: 'x' }]),
    /already exist/,
  );
  assert.throws(() => master.saveProductSheet(db, now, []), /Nothing/);
});

test('the sheet cannot touch stock, cost or the business of a product with history', () => {
  const { db, a, row, payload } = seed();
  transactions.recordOpening(db, at('2026-11-30 23:59:59'), {
    kind: 'stock',
    product_id: a,
    qty: 10,
    unit_cost: 600,
  });
  const moves = db.prepare('SELECT count(*) c FROM stock_moves').get().c;
  master.saveProductSheet(db, now, [
    payload(a, { sale_price: 1050, opening_qty: 99, opening_cost: 1 }),
  ]);
  assert.equal(db.prepare('SELECT count(*) c FROM stock_moves').get().c, moves, 'no stock added');
  assert.throws(
    () => master.saveProductSheet(db, now, [payload(a, { business: 'khosa_traders' })]),
    /cannot change/,
  );
  assert.equal(row(a).business, 'pets_medic');
});

test('the product form and Excel import are logged too, with their source', () => {
  const { db, a, payload } = seed();
  master.saveProduct(db, now, payload(a, { sale_price: 990 }));
  const r = master.importProducts(
    db,
    at('2026-11-30 23:59:59'),
    [{ code: 'F1', name: 'Cat food 1kg', sale_price: 980, business: 'PM' }],
    {},
  );
  assert.equal(r.saved, true);
  const src = master
    .productChanges(db)
    .filter((x) => x.field === 'sale_price')
    .map((x) => x.source)
    .sort();
  assert.deepEqual(src, ['form', 'import']);
});

test('only the owner can use the sheet; the screen is wired in', () => {
  const ipc = fs.readFileSync(path.join(__dirname, '../src/main/ipc.js'), 'utf8');
  const i = ipc.indexOf("handle('db:saveProductSheet'");
  assert.ok(i > 0);
  assert.match(ipc.slice(i, i + 300), /requireOffice\(\);[\s\S]*backupDatabase/);
  const j = ipc.indexOf("handle('db:productChanges'");
  assert.match(ipc.slice(j, j + 120), /requireOffice\(\)/);
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  assert.match(html, /owner-pricesheet\.js/);
});

test('product form: blank or taken code gets the next free code, nothing refused', () => {
  const { db, a, row } = seed();
  const r1 = master.saveProductFromForm(db, now, { name: 'Dog lead', business: 'pets_medic' });
  assert.equal(r1.code, '1001');
  assert.equal(r1.codeChanged, true);
  const r2 = master.saveProductFromForm(db, now, {
    code: 'F1',
    name: 'Cat litter',
    business: 'pets_medic',
  });
  assert.equal(r2.code, '1002', 'a new product with a taken code gets a free one');
  assert.equal(row(a).name, 'Cat food 1kg', 'the existing product is untouched');
  const r3 = master.saveProductFromForm(db, now, {
    code: '777',
    name: 'Bowl',
    business: 'pets_medic',
  });
  assert.deepEqual([r3.code, r3.codeChanged], ['777', false]);
  const r4 = master.saveProductFromForm(db, now, {
    ...row(a),
    id: a,
    code: '777',
    company: 'Royal',
  });
  assert.equal(r4.code, 'F1', 'an edit to a taken code keeps its own code');
  assert.equal(master.nextProductCode(db), '1003');
  // the strict save (price sheet, imports) still refuses
  assert.throws(() => master.saveProduct(db, now, { code: 'F1', name: 'x' }), /already exists/);
});

test('delete: an unused product is erased, a used one is only switched off', () => {
  const { db } = seed();
  const fresh = master.saveProduct(db, now, {
    code: 'DEL1',
    name: 'Never used',
    business: 'pets_medic',
  });
  assert.equal(master.deleteProduct(db, now, fresh).erased, true);
  assert.equal(db.prepare('SELECT count(*) n FROM products WHERE id = ?').get(fresh).n, 0);

  const used = master.saveProduct(db, now, {
    code: 'DEL2',
    name: 'Has stock',
    business: 'pets_medic',
    opening_qty: 3,
    opening_cost: 10,
  });
  const rows = db.prepare('SELECT count(*) n FROM ledger').get().n;
  assert.equal(master.deleteProduct(db, now, used).erased, false);
  assert.equal(db.prepare('SELECT active FROM products WHERE id = ?').get(used).active, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM ledger').get().n, rows);
  assert.equal(master.productChanges(db, { product_id: used })[0].field, 'active');
  assert.throws(() => master.deleteProduct(db, now, 99999), /not found/);
});
