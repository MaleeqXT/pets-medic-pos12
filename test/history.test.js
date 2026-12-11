// Retail Plus history import from an export folder (CSV per table). Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const history = require('../src/db/history');

function exportFolder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-export-'));
  const csv = (name, rows) =>
    fs.writeFileSync(
      path.join(dir, name + '.csv'),
      '﻿' +
        rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n') +
        '\r\n',
    );
  csv('tblsi', [
    ['s_id', 'cus_id', 's_date', 'mop', 'n_total', 't_cost', 'rec', 'bal', 'wc_name'],
    [1, 1, '2026-10-03 00:00:00', 'Cash', 1500, 1000, 1500, 0, ''],
    [2, 2, '2026-10-20 00:00:00', 'Credit', 4000, 3000, 0, 4000, ''],
    [3, '', '2026-11-02 00:00:00', 'Cash', 700, 450, 700, 0, 'Walk "in", with comma'],
  ]);
  csv('tblsdetail', [
    ['s_id', 'p_code', 'qty', 's_price', 'total_dis', 'l_total'],
    [1, 'F1', 1, 1500, 0, 1500],
    [2, 'V1', 2, 2000, 0, 4000],
  ]);
  csv('tblpro', [
    ['p_code', 'p_nameeng'],
    ['F1', 'Cat food 1kg'],
    ['V1', 'ND vaccine\nmulti-line name'],
  ]);
  csv('tblcus', [
    ['cus_id', 'cus_name'],
    [1, 'Farhan Qureshi'],
    [2, 'Ali Poultry'],
  ]);
  csv('tblcleadger', [
    ['c_id', 'v_date', 'v_type', 'dr', 'cr'],
    [2, '2026-10-20 00:00:00', 'SI', 4000, 0],
    [2, '2026-11-05 00:00:00', 'REC', 0, 1500],
  ]);
  csv('tblcusrecpt', [
    ['v_no', 'cus_date', 'cus_amt'],
    [1, '2026-11-05 00:00:00', 1500],
  ]);
  csv('tblacctran', [
    ['v_date', 'ac_head', 'v_amt'],
    ['2026-10-31 00:00:00', 3, 250],
    ['2026-11-30 00:00:00', 3, 300],
  ]);
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      format: 'retailplus-export-v1',
      exportedAt: '2026-12-03 09:00:00',
      server: 'RPSERVER',
    }),
  );
  return dir;
}

test('CSV parser handles quotes, commas, newlines and BOM', () => {
  assert.deepEqual(history.parseCsv('﻿"a","b ""x""",c\r\n"1,2","line\nbreak",\r\n'), [
    ['a', 'b "x"', 'c'],
    ['1,2', 'line\nbreak', ''],
  ]);
});

test('imports an export folder and answers history questions', () => {
  const dir = exportFolder();
  const file = path.join(dir, 'history.sqlite');
  const info = history.importFolder(dir, file);
  assert.equal(info.tables, 7);
  assert.equal(info.firstSale, '2026-10-03');
  assert.equal(info.lastSale, '2026-11-02');
  assert.equal(info.exportedAt, '2026-12-03 09:00:00');

  const m = history.monthly(file, {});
  assert.deepEqual(
    m.months.map((x) => x.month),
    ['2026-10', '2026-11'],
  );
  assert.equal(m.months[0].sales, 5500);
  assert.equal(m.months[0].grossProfit, 1500);
  assert.equal(m.months[0].expenses, 250);
  assert.equal(m.months[0].netProfit, 1250);
  assert.equal(m.months[1].recovered, 1500);

  const sales = history.query(file, 'sales', { from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(
    sales.map((s) => s.customer),
    ['Ali Poultry', 'Farhan Qureshi'],
  );
  assert.equal(
    history.query(file, 'sales', {}).find((s) => s.bill === '3').walk_in,
    'Walk "in", with comma',
  );
  assert.equal(history.query(file, 'invoice', { id: 2 })[0].product, 'ND vaccine\nmulti-line name');
  assert.equal(
    history.query(file, 'parties', { kind: 'customer' }).find((p) => p.name === 'Ali Poultry')
      .balance,
    2500,
  );
  assert.deepEqual(
    history.query(file, 'ledger', { kind: 'customer', id: 2 }).map((r) => r.running),
    [4000, 2500],
  );
  assert.equal(history.query(file, 'table', { name: 'tblpro', search: 'cat' }).total, 1);

  // A second import replaces the copy and keeps the previous one.
  history.importFolder(dir, file);
  assert.ok(fs.existsSync(file + '.previous'));
});

test('a folder without CSV files is refused and leaves the old copy alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-empty-'));
  assert.throws(() => history.importFolder(dir, path.join(dir, 'h.sqlite')), /No CSV files/);
  assert.equal(history.monthly(path.join(dir, 'h.sqlite')), null);
});
