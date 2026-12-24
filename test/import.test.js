// Excel imports: a bad row is left out with a warning and never stops the rest of the file.
// The one thing that stops a file is not knowing which business it belongs to.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');

const fresh = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-imp-'));
  const db = openDatabase(path.join(dir, 't.sqlite'), { backupDir: dir });
  master.setCutoff(db, '2026-11-30');
  return { db, ctx: { branch_id: 1, user_id: 2, datetime: '2026-11-30 23:59:59' } };
};
const count = (db, t) => db.prepare(`SELECT count(*) n FROM ${t}`).get().n;
const help = {
  code: 'Unique item code',
  name: 'Product name (English)',
  opening_stock: 'Current quantity on hand',
  cost: 'Purchase cost per unit',
  sale_price: 'Retail selling price',
};

test('no business column: the file waits for a business to be chosen, then imports', () => {
  const { db, ctx } = fresh();
  const rows = [
    help,
    { code: '1', name: 'A', opening_stock: 3, cost: 10 },
    { code: '2', name: 'B', opening_stock: 0, cost: 5 },
  ];
  const r = master.importProducts(db, ctx, rows);
  assert.equal(r.saved, false);
  assert.equal(r.needsBusiness, true);
  assert.equal(count(db, 'products'), 0);

  const ok = master.importProducts(db, ctx, rows, { defaultBusiness: 'KT' });
  assert.equal(ok.saved, true);
  assert.equal(ok.added, 2);
  assert.equal(ok.skipped, 1, 'help row is skipped');
  assert.ok(ok.warnings.some((w) => /every row goes to Khosa Traders/.test(w.msg)));
  assert.equal(count(db, "products WHERE business = 'khosa_traders'"), 2);
});

test('a blank or unknown business on a row leaves that row out, the rest import', () => {
  const { db, ctx } = fresh();
  const r = master.importProducts(db, ctx, [
    { code: '1', name: 'A', business: 'PM' },
    { code: '2', name: 'B', business: '' },
    { code: '3', name: 'C', business: 'XYZ' },
  ]);
  assert.equal(r.saved, true);
  assert.equal(r.added, 1);
  assert.equal(r.left, 2);
  assert.deepEqual(
    r.warnings.filter((w) => /NOT IMPORTED/.test(w.msg)).map((w) => w.line),
    [3, 4],
  );
});

test('opening stock that counts up 1 per row: products import, no stock is taken', () => {
  const { db, ctx } = fresh();
  const rows = Array.from({ length: 12 }, (_, i) => ({
    code: String(i),
    name: 'P' + i,
    business: 'KT',
    opening_stock: 100 + i,
    cost: 10,
  }));
  const r = master.importProducts(db, ctx, rows);
  assert.equal(r.saved, true);
  assert.equal(r.added, 12);
  assert.match(r.warnings[0].msg, /sample numbers/);
  assert.equal(count(db, 'ledger'), 0);
});

test('placeholder stock and duplicate codes are warnings, not stoppers', () => {
  const { db, ctx } = fresh();
  const r = master.importProducts(db, ctx, [
    { code: '1', name: 'Vaccine', business: 'KT', opening_stock: 99999, cost: 150 },
    { code: '1', name: 'Vaccine again', business: 'KT', opening_stock: 2, cost: 150 },
    { code: '2', name: 'Syringe', business: 'KT', opening_stock: 'ten', cost: 5 },
  ]);
  assert.equal(r.saved, true);
  assert.equal(r.added, 2);
  assert.equal(r.left, 1);
  assert.equal(count(db, 'stock_moves'), 0);
  assert.ok(r.warnings.some((w) => /placeholder stock/.test(w.msg)));
  assert.ok(r.warnings.some((w) => /not a count/.test(w.msg)));
});

test('a clean file imports, splits the businesses and flags placeholder prices', () => {
  const { db, ctx } = fresh();
  const rows = [
    help,
    { code: '1', name: 'Vaccine', business: 'KT', opening_stock: 20, cost: 150, sale_price: 220 },
    { code: '2', name: 'Shampoo', business: 'pm', opening_stock: 4, cost: 250, sale_price: 400 },
    {
      code: '3',
      name: 'ACCESORIES',
      business: 'PM',
      opening_stock: 0,
      cost: 433100,
      sale_price: 600000,
    },
  ];
  const r = master.importProducts(db, ctx, rows);
  assert.equal(r.saved, true);
  assert.equal(r.openingValue, 4000);
  assert.ok(r.warnings.some((w) => /placeholder/.test(w.msg)));
  assert.deepEqual(
    db
      .prepare('SELECT business, count(*) n FROM products GROUP BY business ORDER BY business')
      .all(),
    [
      { business: 'khosa_traders', n: 1 },
      { business: 'pets_medic', n: 2 },
    ],
  );
});

test('parties: no business column waits for a choice; bad rows are left out', () => {
  const { db, ctx } = fresh();
  const r = master.importParties(db, ctx, [
    { name: 'Farm', type: 'customer', opening_balance: 500 },
  ]);
  assert.equal(r.saved, false);
  assert.equal(count(db, 'parties'), 0);
  const ok = master.importParties(
    db,
    ctx,
    [
      { name: 'Farm', type: 'customer', opening_balance: 500 },
      { name: 'Odd', type: 'both' },
    ],
    { defaultBusiness: 'PM' },
  );
  assert.equal(ok.saved, true);
  assert.equal(ok.added, 1);
  assert.equal(ok.left, 1);
});

test('parties: the template has every field of the New customer form, and the import reads them all', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/owner-products.js'), 'utf8');
  const tpl = new Function('return ' + /const PARTY_TEMPLATE = (\[[^\]]*\]);/.exec(src)[1])();
  assert.deepEqual(tpl, master.PARTY_COLUMNS, 'download template = import columns');
  for (const f of ['whatsapp', 'farm_name', 'address', 'notes', 'credit_limit'])
    assert.ok(tpl.includes(f), f);
  assert.match(src, /contact\$\{i\}_name/);

  const { db, ctx } = fresh();
  const r = master.importParties(db, ctx, [
    {
      name: 'Zafar Dholka',
      type: 'customer',
      business: 'KT',
      phone: 3001234567, // Excel dropped the leading 0
      whatsapp: '',
      farm_name: 'Dholka Poultry',
      address: '105 Chak',
      notes: 'pays monthly',
      credit_limit: '200,000',
      opening_balance: 1000,
      contact1_name: 'Ali',
      contact1_role: 'manager',
      contact1_phone: '03111111111',
      contact2_name: '',
      contact2_role: '',
      contact2_phone: '',
    },
    { name: 'No Farm', type: 'customer', business: 'KT', phone: '03009999999' },
  ]);
  assert.equal(r.saved, true);
  assert.equal(r.added, 2);
  const p = db.prepare("SELECT * FROM parties WHERE name = 'Zafar Dholka'").get();
  assert.equal(p.phone, '03001234567');
  assert.equal(p.whatsapp, '03001234567', 'blank WhatsApp = phone, as in the form');
  assert.equal(p.farm_name, 'Dholka Poultry');
  assert.equal(p.address, '105 Chak');
  assert.equal(p.notes, 'pays monthly');
  assert.equal(p.credit_limit, 200000);
  assert.deepEqual(JSON.parse(p.contacts), [
    { name: 'Ali', phone: '03111111111', role: 'manager' },
  ]);
  assert.ok(
    r.warnings.some((w) => w.name === 'No Farm' && /without farm name, address/.test(w.msg)),
    'KT customer missing the form-required fields is warned, still imported',
  );

  // Re-upload: filled cells update, blank cells keep, balance untouched.
  const before = count(db, 'ledger');
  const u = master.importParties(db, ctx, [
    {
      name: 'zafar dholka',
      type: 'customer',
      business: 'KT',
      address: 'Chak 105, Sargodha',
      farm_name: '',
      credit_limit: 'lots',
      opening_balance: 5,
    },
  ]);
  assert.equal(u.updated, 1);
  const q = db.prepare("SELECT * FROM parties WHERE name = 'Zafar Dholka'").get();
  assert.equal(q.address, 'Chak 105, Sargodha');
  assert.equal(q.farm_name, 'Dholka Poultry');
  assert.equal(q.credit_limit, 200000, 'a bad limit leaves the old one');
  assert.equal(JSON.parse(q.contacts).length, 1);
  assert.equal(count(db, 'ledger'), before, 'no balance change on re-upload');
  assert.ok(u.warnings.some((w) => /credit_limit "lots"/.test(w.msg)));
});

test('the short product template: purchase_price, one business, missing columns keep what is there', () => {
  const { openDatabase } = require('../src/db/connection');
  const master = require('../src/db/master');
  const db = openDatabase(':memory:');
  const ctx = { branch_id: 1, user_id: 1, datetime: '2026-12-01 10:00:00' };
  master.saveProduct(db, ctx, {
    code: 'A',
    name: 'Old',
    urdu_name: 'purana',
    trade_price: 70,
    is_service: true,
    sale_price: 90,
    business: 'pets_medic',
  });
  master.saveProduct(db, ctx, {
    code: 'K',
    name: 'Theirs',
    sale_price: 10,
    business: 'khosa_traders',
  });
  const r = master.importProducts(
    db,
    ctx,
    [
      { code: 'A', name: 'Old', unit: 'PCS', sale_price: 95 },
      { code: 'K', name: 'Ours', unit: 'PCS', sale_price: 99 },
      {
        code: 'B',
        name: 'New',
        unit: 'boxes',
        opening_stock: 4,
        purchase_price: 50,
        sale_price: 80,
      },
    ],
    { defaultBusiness: 'pets_medic' },
  );
  assert.equal(r.openingValue, 200);
  const row = (c) => db.prepare('SELECT * FROM products WHERE code = ?').get(c);
  const a = row('A'),
    b = row('B');
  assert.deepEqual([a.urdu_name, a.trade_price, a.is_service, a.sale_price], ['purana', 70, 1, 95]);
  assert.deepEqual([row('K').name, row('K').sale_price], ['Theirs', 10], 'the other business');
  assert.equal(r.left, 1);
  assert.deepEqual([b.unit, b.cost, b.business], ['BOX', 50, 'pets_medic']);
  db.close();
});

test('the supplier column: spelled as the account, kept when a file or a save leaves it out', () => {
  const { openDatabase } = require('../src/db/connection');
  const master = require('../src/db/master');
  const db = openDatabase(':memory:');
  const ctx = { branch_id: 1, user_id: 1, datetime: '2026-12-01 10:00:00' };
  const party = { type: 'supplier', business: 'khosa_traders' };
  const id = master.saveParty(db, ctx, { ...party, name: 'HIVET INTERNATIONAL' });
  const load = (rows) => master.importProducts(db, ctx, rows, { defaultBusiness: 'khosa_traders' });
  const supplier = (code) =>
    db.prepare('SELECT supplier FROM products WHERE code = ?').pluck().get(code);
  const r = load([
    { code: 'V1', name: 'Vaccine 1', unit: 'VIAL', supplier: ' hivet international ' },
    { code: 'V2', name: 'Vaccine 2', unit: 'VIAL', supplier: 'New Seller' },
    { code: 'V3', name: 'Vaccine 3', unit: 'VIAL', supplier: 'new seller' },
  ]);
  assert.equal(supplier('V1'), 'HIVET INTERNATIONAL');
  assert.equal(r.warnings.filter((w) => /no account yet/.test(w.msg)).length, 1, 'told once');
  assert.equal(r.left, 0);
  load([{ code: 'V1', name: 'Vaccine 1', unit: 'VIAL', sale_price: 5 }]);
  assert.equal(supplier('V1'), 'HIVET INTERNATIONAL', 'an old file has no supplier column');
  load([{ code: 'V2', name: 'Vaccine 2', unit: 'VIAL', supplier: '' }]);
  assert.equal(supplier('V2'), null, 'an empty cell takes it off');
  // a renamed supplier: the products follow, and it is in the change log
  master.saveParty(db, ctx, { ...party, id, name: 'Hivet Intl' });
  assert.equal(supplier('V1'), 'Hivet Intl');
  assert.ok(
    master.productChanges(db).some((c) => c.field === 'supplier' && c.new_value === 'Hivet Intl'),
  );
  db.close();
});
