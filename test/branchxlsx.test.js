// Branch files travel as Excel workbooks (owner, 2026-12-07): people open them in Excel, and any
// PC (Satellite Town, Queens Road, Bhalwal, Khosa Traders) brings in any other PC's file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const workbook = require('../src/db/workbook');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-brx-'));
const DAY = '2026-12-07';

function pc(branchId, business, amount) {
  const db = openDatabase(':memory:');
  branches.setThisBranch(db, branchId);
  const p = Number(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, is_service, business) VALUES ('S1', 'Service', 'PCS', ?, 1, ?)",
      )
      .run(amount, business).lastInsertRowid,
  );
  transactions.recordSale(
    db,
    { branch_id: branchId, user_id: 1, datetime: `${DAY} 10:00:00` },
    {
      business,
      payment_method: 'Cash',
      paid: amount,
      lines: [{ product_id: p, qty: 1, unit_price: amount }],
    },
  );
  return db;
}
function save(db, name) {
  const file = path.join(tmp, name);
  const b = branches.thisBranch(db);
  const business = b.code === 'KT' ? 'khosa_traders' : 'pets_medic';
  branches.exportBranchFile(db, file, {
    appVersion: 'test',
    sheets: {
      'Read me': [['Read me'], [], ['Branch', b.name]],
      ...workbook.branchSheets(db, { from: DAY, to: DAY, business, branch: b }),
    },
    business,
    title: 'Test',
  });
  return file;
}

test('the branch file is a real Excel workbook: visible sheets for people, data hidden from them', () => {
  const f = save(pc(2, 'pets_medic', 1500), 'QR_2026-12-07.xlsx');
  const wb = XLSX.readFile(f);
  assert.ok(wb.SheetNames.includes('Read me'));
  assert.ok(wb.SheetNames.includes(branches.DATA_SHEET));
  const hidden = wb.Workbook.Sheets.find((s) => s.name === branches.DATA_SHEET).Hidden;
  assert.equal(hidden, 2); // veryHidden: not even listed under Unhide in Excel
  const visible = wb.Workbook.Sheets.filter((s) => !s.Hidden).map((s) => s.name);
  assert.ok(visible.length >= 2 && !visible.includes(branches.DATA_SHEET));
  assert.equal(branches.readInfo(f).code, 'QR');
});

test("every PC brings in every other PC's Excel file, not only Satellite Town", () => {
  const files = {
    ST: save(pc(1, 'pets_medic', 1000), 'ST_2026-12-07.xlsx'),
    QR: save(pc(2, 'pets_medic', 2000), 'QR_2026-12-07b.xlsx'),
    BH: save(pc(3, 'pets_medic', 3000), 'BH_2026-12-07.xlsx'),
    KT: save(pc(4, 'khosa_traders', 4000), 'KT_2026-12-07.xlsx'),
  };
  for (const [me, id] of Object.entries({ ST: 1, QR: 2, BH: 3, KT: 4 })) {
    const db = openDatabase(':memory:');
    branches.setThisBranch(db, id);
    const dir = fs.mkdtempSync(path.join(tmp, `in-${me}-`));
    for (const [code, f] of Object.entries(files)) {
      if (code === me) {
        assert.throws(() => branches.importBranchFile(db, { user_id: 1 }, f, dir), /this PC/);
        continue;
      }
      const r = branches.importBranchFile(db, { user_id: 1 }, f, dir);
      assert.equal(r.code, code);
    }
    const names = branches
      .combined(db, dir, { from: DAY, to: DAY, business: 'pets_medic' })
      .branches.map((b) => b.code)
      .sort();
    assert.deepEqual(names, ['BH', 'KT', 'QR', 'ST'], `${me} sees all four`);
    const logged = db
      .prepare('SELECT file_name FROM branch_imports')
      .all()
      .map((r) => r.file_name);
    assert.ok(logged.every((n) => n.endsWith('.xlsx')));
  }
});

test('opened and saved again in Excel: still brought in; the hidden data changed: refused', () => {
  const f = save(pc(3, 'pets_medic', 700), 'BH_resaved.xlsx');
  // someone opens it, edits a visible sheet and saves (SheetJS re-writes the whole file)
  const wb = XLSX.readFile(f);
  const first = wb.SheetNames.find((n) => n !== branches.DATA_SHEET);
  XLSX.utils.sheet_add_aoa(wb.Sheets[first], [['edited by hand']], { origin: 'A1' });
  const resaved = path.join(tmp, 'BH_resaved2.xlsx');
  XLSX.writeFile(wb, resaved);
  assert.equal(branches.readInfo(resaved).code, 'BH');
  // someone changes the packed data itself
  const ws = wb.Sheets[branches.DATA_SHEET];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1 });
  const at = rows.findIndex((r) => r[0] === 'part');
  const cell = ws[XLSX.utils.encode_cell({ r: at, c: 1 })];
  cell.v = cell.v.slice(0, 100) + (cell.v[100] === 'A' ? 'B' : 'A') + cell.v.slice(101);
  const tampered = path.join(tmp, 'BH_tampered.xlsx');
  XLSX.writeFile(wb, tampered);
  const db = openDatabase(':memory:');
  assert.throws(
    () => branches.importBranchFile(db, { user_id: 1 }, tampered, path.join(tmp, 'in-t')),
    /changed or damaged/,
  );
  // an ordinary spreadsheet is not a branch file
  const plain = path.join(tmp, 'plain.xlsx');
  workbook.writeWorkbook(
    plain,
    {
      Sheet: [
        ['a', 'b'],
        [1, 2],
      ],
    },
    {},
  );
  assert.throws(
    () => branches.importBranchFile(db, { user_id: 1 }, plain, path.join(tmp, 'in-p')),
    /not a branch file/,
  );
});

test('old .pmbranch files still load', () => {
  const db = pc(2, 'pets_medic', 900);
  const f = path.join(tmp, 'QR_old.pmbranch');
  branches.exportBranchFile(db, f, { appVersion: 'old' });
  const st = openDatabase(':memory:');
  assert.equal(
    branches.importBranchFile(st, { user_id: 1 }, f, path.join(tmp, 'in-old')).code,
    'QR',
  );
});
