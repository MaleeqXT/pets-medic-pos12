// The unit decides how a product is priced, counted and sold (owner's decision 2026-12-07).
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { openDatabase } = require('../src/db/connection');
const { MIGRATIONS } = require('../src/db/migrations');
const master = require('../src/db/master');
const units = require('../src/units');
const xlsxStyled = require('../src/xlsxstyled');

const ctx = { branch_id: 1, user_id: 1, datetime: '2026-12-07 11:00:00' };
const row = (db, code) => db.prepare('SELECT * FROM products WHERE code = ?').get(code);

test('unit spellings: KG, PCS and VIAL; anything else is kept', () => {
  for (const s of ['kg', 'Kgs', ' KG ', 'kilo', 'Kilogram']) assert.equal(units.normUnit(s), 'KG');
  for (const s of ['pcs', 'pc', 'Piece', 'PIECES', '']) assert.equal(units.normUnit(s), 'PCS');
  for (const s of ['vial', 'Vials', 'VAILS']) assert.equal(units.normUnit(s), 'VIAL');
  assert.equal(units.normUnit('LTR'), 'LTR');
  for (const [typed, unit] of [
    ['boxes', 'BOX'],
    ['gm', 'GRAM'],
    ['pkt', 'PACKET'],
    ['Litre', 'LTR'],
    ['Tin', 'Tin'],
  ])
    assert.equal(units.normUnit(typed), unit);
  assert.equal(units.label('PCS'), 'Pieces (PCS)');
  assert.deepEqual(
    [units.say(5, 'PCS'), units.say(1, 'BOX'), units.say(12.5, 'KG'), units.say(3, 'Tin')],
    ['5 pieces', '1 box', '12.5 kg', '3 Tin'],
  );
  assert.equal(units.normUnit('1 KG'), '1 KG', 'a pack size is not the unit KG');
  assert.equal(units.byWeight('kgs'), true);
  assert.equal(units.byWeight('1 KG'), false);
  assert.equal(units.byWeight('VIAL'), false);
  assert.equal(units.looksLikePackSize('250 gm'), true);
  assert.equal(units.looksLikePackSize('KG'), false);
  assert.match(units.rule('kg').text, /for 1 kg.*Stock is in kg.*by weight/);
  assert.match(units.rule('PCS').text, /for 1 piece.*number of pieces/);
  assert.match(units.rule('vials').text, /for 1 vial.*number of vials/);
});

test('saving a product: the unit alone decides sold-by-weight', () => {
  const db = openDatabase(':memory:');
  const base = { sale_price: 500, business: 'pets_medic' };
  master.saveProduct(db, ctx, { ...base, code: 'A', name: 'Mr Pet loose', unit: 'kgs' });
  master.saveProduct(db, ctx, {
    ...base,
    code: 'B',
    name: 'Collar',
    unit: 'pc',
    sell_by_weight: true,
  });
  master.saveProduct(db, ctx, { ...base, code: 'C', name: 'ND vaccine', unit: 'Vails' });
  master.saveProduct(db, ctx, { ...base, code: 'D', name: 'Shampoo', unit: '' });
  assert.deepEqual([row(db, 'A').unit, row(db, 'A').sell_by_weight], ['KG', 1]);
  assert.deepEqual([row(db, 'B').unit, row(db, 'B').sell_by_weight], ['PCS', 0], 'flag ignored');
  assert.deepEqual([row(db, 'C').unit, row(db, 'C').sell_by_weight], ['VIAL', 0]);
  assert.deepEqual([row(db, 'D').unit, row(db, 'D').sell_by_weight], ['PCS', 0]);
  // changing the unit changes how it sells, and both changes are logged
  master.saveProduct(db, ctx, { ...row(db, 'B'), id: row(db, 'B').id, unit: 'KG' });
  assert.equal(row(db, 'B').sell_by_weight, 1);
  const log = master.productChanges(db, { product_id: row(db, 'B').id }).map((c) => c.field);
  assert.ok(log.includes('unit') && log.includes('sell_by_weight'));
});

test('import: unit decides; pack sizes and the old column give warnings, nothing is blocked', () => {
  const db = openDatabase(':memory:');
  master.setCutoff(db, '2026-11-30');
  const octx = { ...ctx, datetime: '2026-11-30 23:59:59' };
  const res = master.importProducts(
    db,
    octx,
    [
      {
        code: 'F1',
        name: 'Mr Pet',
        unit: 'Kg',
        opening_stock: 120,
        cost: 400,
        sale_price: 500,
        business: 'PM',
      },
      {
        code: 'F2',
        name: 'Biscuit',
        unit: '250 gm',
        opening_stock: 10,
        cost: 90,
        sale_price: 120,
        business: 'PM',
      },
      {
        code: 'F3',
        name: 'Lead',
        unit: 'PCS',
        sell_by_weight: 'Y',
        opening_stock: 5,
        cost: 200,
        sale_price: 300,
        business: 'PM',
      },
      {
        code: 'F4',
        name: 'Vaccine',
        unit: 'vials',
        opening_stock: 30,
        cost: 150,
        sale_price: 220,
        business: 'KT',
      },
    ],
    {},
  );
  assert.equal(res.added, 4);
  assert.equal(res.left, 0);
  assert.deepEqual([row(db, 'F1').unit, row(db, 'F1').sell_by_weight], ['KG', 1]);
  assert.deepEqual([row(db, 'F2').unit, row(db, 'F2').sell_by_weight], ['250 gm', 0]);
  assert.equal(row(db, 'F3').sell_by_weight, 0);
  assert.equal(row(db, 'F4').unit, 'VIAL');
  const msgs = res.warnings.map((w) => `${w.name}: ${w.msg}`).join('\n');
  assert.match(msgs, /Biscuit: unit "250 gm" looks like a pack size/);
  assert.match(msgs, /Lead: sell_by_weight is no longer used/);
  assert.doesNotMatch(msgs, /Mr Pet/);
  // 120 kg at Rs 400 a kg = 48,000 of opening stock
  const stock = db
    .prepare("SELECT sum(debit - credit) v FROM ledger WHERE account = 'inventory'")
    .get().v;
  assert.equal(stock, 120 * 400 + 10 * 90 + 5 * 200 + 30 * 150);
});

test('v14: existing products follow the unit; quantities and prices are untouched', () => {
  const file = path.join(require('node:os').tmpdir(), `units_${process.pid}.sqlite`);
  fs.rmSync(file, { force: true });
  const raw = new Database(file);
  raw.transaction(() => {
    for (let i = 0; i < 13; i++) MIGRATIONS[i](raw);
    raw.pragma('user_version = 13');
  })();
  const ins = raw.prepare(
    "INSERT INTO products (code, name, unit, sell_by_weight, sale_price, business) VALUES (?, ?, ?, ?, 100, 'pets_medic')",
  );
  ins.run('K', 'Loose feed', 'KG', 0);
  ins.run('V', 'Vaccine', 'VAILS', 0);
  ins.run('P', '1 kg pack', '1 KG', 0);
  ins.run('G', 'Old by-weight', 'GM', 1);
  ins.run('S', 'Collar', 'PCS', 0);
  raw.close();
  const db = openDatabase(file);
  assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length);
  assert.deepEqual([row(db, 'K').unit, row(db, 'K').sell_by_weight], ['KG', 1]);
  assert.deepEqual([row(db, 'V').unit, row(db, 'V').sell_by_weight], ['VIAL', 0]);
  assert.deepEqual([row(db, 'P').unit, row(db, 'P').sell_by_weight], ['1 KG', 0]);
  assert.deepEqual([row(db, 'G').unit, row(db, 'G').sell_by_weight], ['KG', 1]);
  assert.equal(row(db, 'S').sale_price, 100);
  const n = db.prepare('SELECT count(*) n FROM product_changes').get().n;
  assert.equal(n, 3, 'K by-weight flag, V unit, G unit: each change is in the log');
  db.close();
  for (const s of ['', '-wal', '-shm']) fs.rmSync(file + s, { force: true });
});

test('template: rules sheet first, Products sheet has no by-weight column and loads back', () => {
  const XLSX = require('xlsx');
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/owner-products.js'), 'utf8');
  assert.doesNotMatch(
    src.slice(src.indexOf('function dlTemplate'), src.indexOf('function uploadXls')),
    /sell_by_weight/,
  );
  const cols = ['code', 'name', 'unit', 'opening_stock', 'cost', 'sale_price', 'business'];
  const buf = xlsxStyled.build({
    accent: '#26206b',
    sheets: [
      xlsxStyled.fromAoa('How to fill', units.TEMPLATE_RULES, {}),
      xlsxStyled.fromAoa('Products', [cols, ['F1', 'Mr Pet', 'KG', 120, 400, 500, 'PM']], {
        plain: true,
      }),
    ],
  });
  const wb = XLSX.read(buf, { type: 'array' });
  assert.deepEqual(wb.SheetNames, ['How to fill', 'Products']);
  const help = XLSX.utils.sheet_to_csv(wb.Sheets['How to fill']);
  for (const want of [
    'KG',
    'for 1 kg',
    'in kg',
    'PCS',
    'for 1 piece',
    'VIAL',
    'for 1 vial',
    'number of vials',
    'Only unit KG is sold by weight',
  ])
    assert.ok(help.includes(want), `rules sheet says: ${want}`);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets.Products, { defval: '' });
  assert.deepEqual(rows[0], {
    code: 'F1',
    name: 'Mr Pet',
    unit: 'KG',
    opening_stock: 120,
    cost: 400,
    sale_price: 500,
    business: 'PM',
  });
});
