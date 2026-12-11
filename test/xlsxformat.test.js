// Every Excel download is formatted (owner's request 2026-12-06 "format all"): one converter,
// src/xlsxstyled.js fromAoa, turns the plain row lists the app already builds into a styled
// sheet — title, header in the letterhead colour, banded rows, totals, real numbers and dates.
// Import templates (products, parties) stay "plain": column names in row 1 so they load back.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');
const xlsxStyled = require('../src/xlsxstyled');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const part = (file, p) => {
  const zip = XLSX.CFB.read(file, { type: 'buffer' });
  return Buffer.from(
    zip.FileIndex[zip.FullPaths.findIndex((f) => f.endsWith('/' + p))].content,
  ).toString();
};

test('fromAoa reads title, header, blocks and total from a plain row list', () => {
  const sh = xlsxStyled.fromAoa('Comparison', [
    ['The Pets Medic — all branches'],
    ['Measure', 'Satellite Town', 'All branches'],
    ['Sales', 1000, 1500],
    ['Margin (%)', 21.5, 20.1],
    [],
    ['Balance sheet at 30/11/2026'],
    ['Cash', 200, 300],
    ['Total', 200, 300],
  ]);
  assert.equal(sh.title, 'The Pets Medic — all branches');
  assert.equal(sh.blocks.length, 2);
  assert.equal(sh.blocks[0].cols[1].t, 'money');
  assert.ok(sh.blocks[0].rows[1].num); // a % row is not shown as rupees
  assert.equal(sh.blocks[1].heading, 'Balance sheet at 30/11/2026');
  assert.ok(sh.blocks[1].noHead);
  assert.equal(JSON.stringify(sh.blocks[1].total), JSON.stringify(['Total', 200, 300]));
  const file = xlsxStyled.build({ accent: '#1f4f9e', sheets: [sh] });
  assert.ok(part(file, 'xl/styles.xml').includes('FF1F4F9E'));
  const back = XLSX.read(file).Sheets.Comparison;
  assert.equal(back.A1.v, 'The Pets Medic — all branches');
  assert.equal(back.B4.v, 1000); // amounts stay numbers
});

test('dates become real Excel dates; codes and phones stay as typed', () => {
  const sh = xlsxStyled.fromAoa('Sales', [
    ['Date', 'Code', 'Phone', 'Amount'],
    ['2026-11-01', '00123', '03001234567', 500],
  ]);
  const t = Object.fromEntries(sh.blocks[0].cols.map((c) => [c.h, c.t]));
  assert.equal(t.Date, 'date');
  assert.ok(['text', 'plain'].includes(t.Code)); // typed text, never turned into a number
  assert.ok(['text', 'plain'].includes(t.Phone));
  assert.equal(t.Amount, 'money');
  const ws = XLSX.read(xlsxStyled.build({ sheets: [sh] })).Sheets.Sales;
  const row = XLSX.utils.sheet_to_json(ws, { header: 1 }).find((r) => r[3] === 500);
  assert.equal(typeof row[0], 'number');
  assert.equal(XLSX.SSF.format('dd/mm/yyyy', row[0]), '01/11/2026');
  assert.equal(String(row[1]), '00123'); // leading zeros kept
});

test('import templates stay loadable: column names in row 1, every row back as typed', () => {
  const aoa = [
    ['Code', 'Name', 'Unit', 'Price'],
    ['P1', 'Dog food', 'bag', 2500],
    ['P2', 'Cat litter', 'pack', 900],
  ];
  const file = xlsxStyled.build({ sheets: [xlsxStyled.fromAoa('Products', aoa, { plain: true })] });
  const wb = XLSX.read(file);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
  assert.equal(
    JSON.stringify(rows),
    JSON.stringify([
      { Code: 'P1', Name: 'Dog food', Unit: 'bag', Price: 2500 },
      { Code: 'P2', Name: 'Cat litter', Unit: 'pack', Price: 900 },
    ]),
  );
});

test('the branch workbook written on the PC is formatted in the business colour', () => {
  const W = require('../src/db/workbook');
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xf-')), 'kt.xlsx');
  W.writeWorkbook(
    out,
    {
      Summary: [
        ['Khosa Traders — Satellite Town'],
        ['Day 2026-11-01'],
        [],
        ['Measure', 'Amount'],
        ['Sales', 7000],
      ],
      Sales: [
        ['Date', 'Time', 'Amount'],
        ['2026-11-01', '10:00', 7000],
      ],
    },
    { business: 'khosa_traders', title: 'Khosa Traders', subtitle: 'Satellite Town · 01/11/2026' },
  );
  const file = fs.readFileSync(out);
  assert.ok(part(file, 'xl/styles.xml').includes('FF1F4F9E'));
  assert.ok(part(file, 'xl/worksheets/sheet2.xml').includes('showGridLines="0"'));
  const wb = XLSX.read(file);
  assert.deepEqual(wb.SheetNames, ['Summary', 'Sales']);
  assert.equal(wb.Sheets.Summary.A1.v, 'Khosa Traders — Satellite Town'); // its own title kept
  assert.equal(wb.Sheets.Sales.A1.v, 'Khosa Traders — Sales');
});

test('no Excel download is left plain', () => {
  for (const f of [
    'src/renderer/core.js',
    'src/renderer/owner-branches.js',
    'src/renderer/owner-report.js',
    'src/renderer/counter-report.js',
  ]) {
    const s = read(f);
    assert.ok(s.includes('XLSX_STYLED.build('), f);
    assert.ok(!/XLSX\.write\(|aoa_to_sheet/.test(s), f + ' still writes a plain sheet');
  }
  const prod = read('src/renderer/owner-products.js');
  assert.ok(prod.includes('XLSX_STYLED.fromAoa("Products", aoa, { plain: true })'));
  assert.ok(
    prod.includes(
      'xlsxDownload("Parties", partyTemplateRows(bizRows(appData.parties)), { plain: true })',
    ),
  );
  assert.ok(
    !/XLSX\.write\(/.test(
      read('src/renderer/owner-explain.js') + read('src/renderer/owner-pricesheet.js'),
    ),
  );
  assert.ok(read('src/db/workbook.js').includes("require('../xlsxstyled')"));
});
