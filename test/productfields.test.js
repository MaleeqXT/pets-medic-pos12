// The owner's own product fields (v19, 2026-12-12). Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const fields = require('../src/db/productfields');
const { loadState } = require('../src/db/state');

const now = { branch_id: 1, user_id: 1, datetime: '2026-12-12 11:00:00' };
const setup = () => {
  const db = openDatabase(':memory:');
  fields.saveField(db, {
    name: 'Pack  Size',
    type: 'list',
    options: ['Small', ' Large ', 'Small', ''],
  });
  fields.saveField(db, { name: 'Weight', type: 'number' });
  fields.saveField(db, { name: 'Expiry', type: 'date', show: false });
  const id = master.saveProduct(db, now, {
    code: 'A',
    name: 'Feed',
    business: 'pets_medic',
    extra: { pack_size: 'Small', weight: '2.5', unknown: 'x' },
  });
  const extra = () =>
    JSON.parse(db.prepare('SELECT extra FROM products WHERE id = ?').get(id).extra);
  return { db, id, extra, base: { id, code: 'A', name: 'Feed', business: 'pets_medic' } };
};

test('a field is made, checked and renamed', () => {
  const { db } = setup();
  assert.deepEqual(fields.listFields(db)[0], {
    key: 'pack_size',
    name: 'Pack Size',
    type: 'list',
    options: ['Small', 'Large'],
    show: true,
  });
  assert.throws(() => fields.saveField(db, { name: 'pack size', type: 'text' }), /already a field/);
  for (const name of ['Cost', 'sale price', '__proto__'])
    assert.throws(() => fields.saveField(db, { name, type: 'text' }), /already part/);
  assert.throws(
    () => fields.saveField(db, { name: 'Taste', type: 'list', options: [' '] }),
    /at least one/,
  );
  assert.equal(
    fields.saveField(db, { key: 'weight', name: 'Net weight', type: 'number' }).key,
    'weight',
  );
});

test('values are saved, kept by saves that do not mention them, and logged', () => {
  const { db, id, extra, base } = setup();
  assert.deepEqual(extra(), { pack_size: 'Small', weight: 2.5 });
  master.saveProduct(db, now, { ...base, sale_price: 50 }); // e.g. the price sheet
  assert.deepEqual(extra(), { pack_size: 'Small', weight: 2.5 });
  master.saveProduct(db, now, {
    ...base,
    sale_price: 50,
    extra: { pack_size: 'Large', weight: '' },
  });
  assert.deepEqual(extra(), { pack_size: 'Large' });
  const log = master.productChanges(db, { product_id: id });
  assert.ok(
    log.some((c) => c.field === 'Pack Size' && c.old_value === 'Small' && c.new_value === 'Large'),
  );
  assert.throws(
    () => master.saveProduct(db, now, { ...base, extra: { weight: 'heavy' } }),
    /Weight must be a number/,
  );
  assert.throws(
    () => master.saveProduct(db, now, { ...base, extra: { expiry: '2026-99-01' } }),
    /must be a date/,
  );
});

test('deleting a field hides it; adding the same name brings the values back', () => {
  const { db, extra } = setup();
  fields.deleteField(db, 'weight');
  assert.equal(fields.listFields(db).length, 2);
  assert.equal(extra().weight, 2.5);
  assert.equal(fields.saveField(db, { name: 'Weight', type: 'number' }).key, 'weight');
});

test('Excel: own columns are read, a bad value only warns, a missing column keeps the value', () => {
  const { db, extra } = setup();
  const row = { code: 'A', name: 'Feed', business: 'PM', unit: 'PCS', sale_price: 10 };
  const r = master.importProducts(db, now, [
    { ...row, 'Pack Size': 'Large', Weight: 'abc', Expiry: 46388 },
  ]);
  assert.equal(r.updated, 1);
  assert.ok(r.warnings.some((w) => /Weight must be a number/.test(w.msg)));
  assert.deepEqual(extra(), { pack_size: 'Large', weight: 2.5, expiry: '2027-01-01' });
  master.importProducts(db, now, [row]);
  assert.equal(extra().pack_size, 'Large');
});

test('the counter does not receive own fields', () => {
  const { db } = setup();
  const counter = loadState(db, { office: false });
  assert.deepEqual(counter.productFields, []);
  assert.equal(counter.products[0].extra, undefined);
  assert.equal(loadState(db, { office: true }).products[0].extra.pack_size, 'Small');
});

test('Excel without a company column keeps the saved company; with one it is read', () => {
  const { db, id } = setup();
  const row = { code: 'A', name: 'Feed', business: 'PM', unit: 'PCS', sale_price: 10 };
  const company = () => db.prepare('SELECT company FROM products WHERE id = ?').get(id).company;
  master.importProducts(db, now, [{ ...row, company: 'Zoetis' }]);
  assert.equal(company(), 'Zoetis');
  master.importProducts(db, now, [{ ...row, sale_price: 12 }]);
  assert.equal(company(), 'Zoetis');
});
