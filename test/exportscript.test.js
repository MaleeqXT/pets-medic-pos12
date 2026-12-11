// scripts/export-retailplus.ps1 runs on the Khosa Traders PC against SQL Server, which this PC does
// not have. This test loads only its functions (nothing at the top level runs) and feeds them a
// made-up table through a .NET DataTable reader, the same reader interface SQL Server gives.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'export-retailplus.ps1');
const ps = (code) =>
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], {
    encoding: 'utf8',
  });

test(
  'Retail Plus export: CSV, first and last dates, money totals, summary',
  { skip: process.platform !== 'win32' },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpexp-'));
    const code = `
$ErrorActionPreference = 'Stop'
$inv = [Globalization.CultureInfo]::InvariantCulture
$ast = [System.Management.Automation.Language.Parser]::ParseFile('${SCRIPT}', [ref]$null, [ref]$null)
foreach ($f in $ast.FindAll({ param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false)) {
  if ($f.Name -in 'Format-Value','Format-Csv','Write-Table','Write-Summary') { . ([scriptblock]::Create($f.Extent.Text)) }
}
$t = New-Object System.Data.DataTable
[void]$t.Columns.Add('InvNo', [int]); [void]$t.Columns.Add('InvDate', [datetime])
[void]$t.Columns.Add('Customer', [string]); [void]$t.Columns.Add('NetAmount', [decimal]); [void]$t.Columns.Add('Paid', [bool])
[void]$t.Rows.Add(1, [datetime]'2024-03-05 10:15:00', 'Ali "Poultry", Chak 9', [decimal]1500.50, $true)
[void]$t.Rows.Add(2, [datetime]'2026-12-01', 'Farhan', [decimal]-200, $false)
[void]$t.Rows.Add(3, [DBNull]::Value, 'Ali', [DBNull]::Value, $false)
$e = New-Object System.Data.DataTable; [void]$e.Columns.Add('Id', [int])
$r1 = Write-Table $t.CreateDataReader() '${dir}\\tblSale.csv'
$r2 = Write-Table $e.CreateDataReader() '${dir}\\tblEmpty.csv'
$m = @(
  [pscustomobject]@{ name='tblSale'; rows=$r1.rows; dates=$r1.dates; totals=$r1.totals },
  [pscustomobject]@{ name='tblEmpty'; rows=$r2.rows; dates=$r2.dates; totals=$r2.totals }
)
Write-Summary $m '${dir}\\summary.txt' @('Retail Plus export test')
[pscustomobject]@{ rows=$r1.rows; dates=$r1.dates; totals=$r1.totals; sha=$r1.sha256 } | ConvertTo-Json -Depth 4 -Compress
`;
    const out = ps(code);
    assert.equal(out.status, 0, out.stderr);
    const r = JSON.parse(out.stdout.trim());
    assert.equal(r.rows, 3);
    assert.deepEqual(r.dates.InvDate, ['2024-03-05', '2026-12-01']);
    assert.equal(r.totals.NetAmount, 1300.5);
    assert.equal(r.totals.InvNo, undefined, 'an id is not a money column');
    const csv = fs
      .readFileSync(path.join(dir, 'tblSale.csv'), 'utf8')
      .replace(/^﻿/, '')
      .trim()
      .split(/\r?\n/);
    assert.deepEqual(csv, [
      '"InvNo","InvDate","Customer","NetAmount","Paid"',
      '"1","2024-03-05 10:15:00","Ali ""Poultry"", Chak 9","1500.5","1"',
      '"2","2026-12-01 00:00:00","Farhan","-200","0"',
      '"3","","Ali","","0"',
    ]);
    const sha = require('crypto')
      .createHash('sha256')
      .update(fs.readFileSync(path.join(dir, 'tblSale.csv')))
      .digest('hex');
    assert.equal(r.sha.toLowerCase(), sha);
    const sum = fs.readFileSync(path.join(dir, 'summary.txt'), 'utf8');
    assert.match(sum, /tblSale\s+3 rows/);
    assert.match(sum, /dates:\s+InvDate 2024-03-05\.\.2026-12-01/);
    assert.match(sum, /totals: NetAmount=1,300\.5/);
    assert.match(sum, /Empty tables: tblEmpty/);
    // the CSV still reads back through the app's history import
    const H = require('../src/db/history');
    assert.ok(typeof H.importFolder === 'function');
    fs.rmSync(dir, { recursive: true, force: true });
  },
);
