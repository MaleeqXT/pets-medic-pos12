// A statement gives every debit and credit of the account: the old Retail Plus ledger (read-only
// history) followed by the entries in these books (owner, 2026-12-07). Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const history = require('../src/db/history');
const fullLedger = require('../src/db/fullledger');

function historyFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-fullledger-'));
  const csv = (name, rows) =>
    fs.writeFileSync(
      path.join(dir, name + '.csv'),
      rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n') +
        '\r\n',
    );
  csv('tblcus', [
    ['cus_id', 'cus_name'],
    [1, 'Farhan Qureshi'],
    [2, ' ALI POULTRY '],
  ]);
  csv('tblcleadger', [
    ['c_id', 'v_date', 'v_id', 'v_type', 'v_detail', 'dr', 'cr'],
    // a back-dated receipt sits before the account's opening balance in Retail Plus
    [
      2,
      '2026-09-28 00:00:00',
      7,
      'Customer Reciept',
      ' Customer Receipt Voucher # 7 and Received By  , UBL ACCOUNT',
      0,
      500,
    ],
    [2, '2026-10-01 00:00:00', '', 'Opening Balance', 'Opening Balance', 1000, 0],
    [
      2,
      '2026-10-03 00:00:00',
      12,
      'Sale Invoice',
      'ND VACCINE ( 2.000@2000.0000)\r\nIB VACCINE ( 1.000@500.0000)\r\n | ',
      4500,
      0,
    ],
    [
      2,
      '2026-11-05 00:00:00',
      9,
      'Customer Reciept',
      ' Customer Receipt Voucher # 9 and Received By  , ',
      0,
      2500,
    ],
    // entered in Retail Plus after the cut-off: these books already have that day
    [2, '2026-12-05 00:00:00', 30, 'Sale Invoice', 'ND VACCINE ( 1.000@2000.0000)\r\n | ', 2000, 0],
    [1, '2026-10-10 00:00:00', 13, 'Sale Invoice', 'IB VACCINE ( 2.000@450.0000)\r\n | ', 900, 0],
  ]);
  csv('tblsupp', [
    ['sup_id', 'sup_name'],
    [1, 'HIVET International'],
  ]);
  csv('tblsupleadger', [
    ['s_id', 'v_id', 'v_type', 'v_det', 'dr', 'cr', 'v_date', 'l_det'],
    [1, '', 'Opening Balance', 'Opening Balance', 0, 0, '2026-09-01 00:00:00', ''],
    [
      1,
      5,
      'Purchase Invoice',
      ' Purchase Invoice # 5 | Supplier Bill # ',
      9500,
      0,
      '2026-10-01 00:00:00',
      'ND VACCINE ( 10.000@950.0000)\r\n',
    ],
    [
      1,
      5,
      'Purchase Invoice',
      ' Supplier Payment Against Purchase Invoice # 5',
      0,
      9500,
      '2026-10-01 00:00:00',
      '',
    ],
    [
      1,
      3,
      'Supplier Payment',
      'Supplier Payment Voucher # 3 ,',
      0,
      40000,
      '2026-10-15 00:00:00',
      '',
    ],
  ]);
  const file = path.join(dir, 'history.sqlite');
  history.importFolder(dir, file);
  return file;
}

const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });
const cutoffCtx = at('2026-11-30 23:59:59');

function books() {
  const db = openDatabase(':memory:');
  master.setCutoff(db, '2026-11-30');
  const ids = {
    ali: master.saveParty(db, cutoffCtx, {
      name: 'Ali Poultry',
      type: 'customer',
      business: 'khosa_traders',
      opening: 2500, // = 1000 − 500 + 4500 − 2500, what Retail Plus held at the cut-off
    }),
    farhan: master.saveParty(db, cutoffCtx, {
      name: 'Farhan Qureshi',
      type: 'customer',
      business: 'khosa_traders',
      opening: 300, // NOT what Retail Plus held (900)
    }),
    walk: master.saveParty(db, cutoffCtx, {
      name: 'New Customer',
      type: 'customer',
      business: 'khosa_traders',
    }),
    hivet: master.saveParty(db, cutoffCtx, {
      name: 'HIVET International',
      type: 'supplier',
      business: 'khosa_traders',
    }),
  };
  return { db, ids };
}

const pay = (db, when, party, amount) =>
  transactions.recordPayment(db, at(when), {
    party_id: party,
    direction: 'in',
    amount,
    payment_method: 'Cash',
  });

test('customer statement: Retail Plus entries first, then these books, one running balance', () => {
  const historyPath = historyFile();
  const { db, ids } = books();
  pay(db, '2026-12-02 10:00:00', ids.ali, 700);
  const ledgerRows = db.prepare('SELECT count(*) n FROM ledger').get().n;

  const L = fullLedger.fullLedger(db, ids.ali, { historyPath });
  assert.equal(db.prepare('SELECT count(*) n FROM ledger').get().n, ledgerRows, 'it only reads');
  assert.deepEqual(
    L.rows.map((r) => [r.datetime.slice(0, 10), r.ref, r.increase, r.decrease, r.balance]),
    [
      ['2026-10-01', 'Opening Balance (Retail Plus)', 1000, 0, 1000],
      ['2026-09-28', 'Customer Receipt RP-7', 0, 500, 500],
      ['2026-10-03', 'Sale Invoice RP-12', 4500, 0, 5000],
      ['2026-11-05', 'Customer Receipt RP-9', 0, 2500, 2500],
      ['2026-11-30', L.rows[4].ref, 0, 0, 2500], // the opening of these books adds nothing
      ['2026-12-02', L.rows[5].ref, 0, 700, 1800],
    ],
  );
  assert.equal(L.rows[4].refTable, 'opening_entries');
  assert.match(L.rows[4].note, /carried forward from Retail Plus/);
  assert.equal(L.rows[1].note, 'UBL ACCOUNT');
  assert.equal(L.rows[2].note, 'ND VACCINE 2 × 2000; IB VACCINE 1 × 500');
  assert.deepEqual(L.rows[2].lines, ['ND VACCINE 2 × 2000', 'IB VACCINE 1 × 500']);
  assert.equal(L.rows[3].note, '');
  assert.ok(L.rows.slice(0, 4).every((r) => r.old && r.refTable === 'retailplus'));
  // the balance is exactly what the books say: the old rows change nothing
  assert.equal(L.balance, 1800);
  assert.equal(L.balance, reports.partyLedger(db, ids.ali).balance);
  assert.equal(L.broughtForward, 0);
  assert.deepEqual(
    { ...L.history },
    {
      account: 'ALI POULTRY',
      entries: 4,
      closing: 2500,
      opening: 2500,
      chained: true,
      upTo: '2026-11-30',
    },
  );
  // debits − credits of the whole statement = the balance
  const net = L.rows.reduce((a, r) => a + r.increase - r.decrease, 0);
  assert.equal(L.broughtForward + net, L.balance);
  // the days table counts from the old bills' own dates, not from the cut-off
  const aged = fullLedger.fullLedger(db, ids.ali, { historyPath, to: '2026-12-20' }).slabs;
  assert.deepEqual(
    aged.columns.map((c) => c.amount),
    [0, 0, 0, 0, 0, 1800, 0],
  );

  // a period inside the old months
  const oct = fullLedger.fullLedger(db, ids.ali, {
    historyPath,
    from: '2026-10-02',
    to: '2026-10-31',
  });
  assert.equal(oct.broughtForward, 500);
  assert.deepEqual(
    oct.rows.map((r) => r.balance),
    [5000],
  );
  assert.equal(oct.balance, 5000);
  // a period that starts in the old months and ends in these books
  const mix = fullLedger.fullLedger(db, ids.ali, { historyPath, from: '2026-11-01' });
  assert.equal(mix.broughtForward, 5000);
  assert.deepEqual(
    mix.rows.map((r) => r.balance),
    [2500, 2500, 1800],
  );
  // a period after the cut-off: the books alone, same figures as before
  const dec = fullLedger.fullLedger(db, ids.ali, { historyPath, from: '2026-12-01' });
  assert.equal(dec.broughtForward, 2500);
  assert.deepEqual(
    dec.rows.map((r) => r.balance),
    [1800],
  );
  assert.deepEqual(dec.rows, reports.partyLedger(db, ids.ali, { from: '2026-12-01' }).rows);
});

test('where the Retail Plus balance was not brought in, the old ledger stands apart', () => {
  const historyPath = historyFile();
  const { db, ids } = books();
  pay(db, '2026-12-02 10:00:00', ids.farhan, 100);

  const L = fullLedger.fullLedger(db, ids.farhan, { historyPath });
  assert.equal(L.history.chained, false);
  assert.deepEqual(
    L.rows.map((r) => [r.ref.replace(/ [A-Z]+-B\d+-\d+$/, ''), r.increase, r.decrease, r.balance]),
    [
      ['Sale Invoice RP-13', 900, 0, 900],
      ['These books start here', 0, 0, 0],
      ['Opening Balance', 300, 0, 300],
      ['Customer Receipt', 0, 100, 200],
    ],
  );
  assert.match(L.rows[1].note, /ended at 900.*not brought into these books/);
  assert.equal(L.slabs.total, 200, 'the old ledger is not in the days table either');
  assert.equal(L.balance, 200, 'the closing balance is the books, never Retail Plus');

  // a supplier: purchases and payments of the old ledger, for the admin only
  const S = fullLedger.fullLedger(db, ids.hivet, { historyPath });
  assert.deepEqual(
    S.rows.map((r) => [r.ref, r.note, r.increase, r.decrease, r.balance]),
    [
      ['Opening Balance (Retail Plus)', '', 0, 0, 0],
      ['Purchase Order RP-5', 'ND VACCINE 10 × 950', 9500, 0, 9500],
      ['Purchase Order RP-5', 'Paid with the invoice', 0, 9500, 0],
      ['Supplier Payment RP-3', '', 0, 40000, -40000],
      ['These books start here', S.rows[4].note, 0, 0, 0],
    ],
  );
  assert.equal(S.balance, 0);
  assert.deepEqual(
    fullLedger.fullLedger(db, ids.hivet, { historyPath, suppliers: false, slabs: false }),
    reports.partyLedger(db, ids.hivet),
    "the counter does not get a supplier's old ledger",
  );
});

test('no Retail Plus account or no history file: the statement of these books, unchanged', () => {
  const historyPath = historyFile();
  const { db, ids } = books();
  pay(db, '2026-12-02 10:00:00', ids.ali, 700);
  assert.deepEqual(
    fullLedger.fullLedger(db, ids.walk, { historyPath, slabs: false }),
    reports.partyLedger(db, ids.walk),
  );
  assert.deepEqual(
    fullLedger.fullLedger(db, ids.ali, {
      historyPath: path.join(os.tmpdir(), 'no-such-history.sqlite'),
      slabs: false,
    }),
    reports.partyLedger(db, ids.ali),
  );
  assert.deepEqual(
    fullLedger.fullLedger(db, ids.ali, { historyPath: null, slabs: false }),
    reports.partyLedger(db, ids.ali),
  );
  assert.deepEqual(
    fullLedger.fullLedger(db, ids.ali, { historyPath, old: false, slabs: false }),
    reports.partyLedger(db, ids.ali),
  );
});

test('Retail Plus item lines are tidied', () => {
  assert.deepEqual(
    fullLedger.itemLines(
      'VAKSIMUNE ND+IB ( 31.000@950.0000)\r\nMASTER BLUE ( 2.500@1150.5000)\r\n | ',
    ),
    ['VAKSIMUNE ND+IB 31 × 950', 'MASTER BLUE 2.5 × 1150.5'],
  );
});

test('balances on any date: Retail Plus before the cut-off, these books after; every statement at once', () => {
  const BAL = require('../src/db/balances');
  const historyPath = historyFile();
  const { db, ids } = books();
  pay(db, '2026-12-02 10:00:00', ids.ali, 700);
  const KT = 'khosa_traders';
  const bal = (asOf, side = 'ar') =>
    BAL.balancesAsOf(db, { side, business: KT, asOf, historyPath });
  const by = (r) => Object.fromEntries(r.rows.map((x) => [x.name, x.balance]));

  const oct = bal('2026-10-31');
  assert.equal(oct.source, 'retailplus');
  assert.deepEqual(by(oct), { 'Ali Poultry': 5000, 'Farhan Qureshi': 900, 'New Customer': 0 });
  assert.equal(oct.rows.find((r) => r.name === 'Ali Poultry').lastBill, '2026-10-03');

  const nov = bal('2026-11-30');
  assert.equal(nov.source, 'books');
  assert.deepEqual(by(nov), { 'Ali Poultry': 2500, 'Farhan Qureshi': 300, 'New Customer': 0 });

  const dec = bal('2026-12-31');
  assert.equal(by(dec)['Ali Poultry'], 1800);
  assert.equal(dec.rows.find((r) => r.name === 'Ali Poultry').lastPaid, '2026-12-02');
  assert.equal(dec.totals.owed, 2100);
  assert.equal(dec.rows.length, 3, 'zero balances are listed too');

  const sup = bal('2026-10-31', 'ap');
  assert.equal(sup.source, 'none');
  assert.match(sup.message, /No supplier balances before 30\/11\/2026/);
  assert.equal(bal('2026-12-31', 'ap').rows[0].name, 'HIVET International');

  const all = BAL.allStatements(db, {
    side: 'ar',
    business: KT,
    from: '2026-11-01',
    to: '2026-12-31',
    historyPath,
  });
  const ali = all.parties.find((p) => p.name === 'Ali Poultry');
  assert.equal(ali.broughtForward, 5000);
  assert.deepEqual(
    ali.rows.map((r) => [r.date, r.increase, r.decrease, r.balance]),
    [
      ['2026-11-05', 0, 2500, 2500],
      ['2026-11-30', 0, 0, 2500],
      ['2026-12-02', 0, 700, 1800],
    ],
  );
  assert.equal(ali.closing, 1800);
  assert.ok(
    !all.parties.some((p) => p.name === 'New Customer'),
    'nothing in the period, zero balance',
  );
});
