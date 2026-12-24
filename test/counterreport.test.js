// Counter period report (owner's request 2026-12-06): figures for any from–to period, as PDF on
// the letterhead and as Excel, from the counter's own data (no cost, markup or profit).
// The renderer code runs here in a sandbox with a small made-up snapshot S.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const XLSX = require('xlsx');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function sandbox(business = 'pets_medic') {
  const counter = read('src/renderer/counter.js');
  // moneySplit comes from the Today screen, so both add up the same way
  const a = counter.indexOf('function moneySplit(');
  const b = counter.indexOf('function moneySplitCard(');
  const sale = (id, date, total, paid, mop, extra = {}) => ({
    id,
    date,
    time: '10:00',
    business,
    total,
    paid,
    mop,
    customerId: 1,
    ...extra,
  });
  const S = {
    meta: { branch: 'Satellite Town' },
    sales: [
      sale(1, '2026-11-01', 1000, 1000, 'Cash'),
      sale(2, '2026-11-02', 500, 0, 'Credit'),
      sale(3, '2026-11-02', 300, 300, 'JazzCash'),
      sale(4, '2026-11-02', -300, -300, 'JazzCash', { isReversal: true, note: 'wrong item' }),
      sale(5, '2026-10-31', 9999, 9999, 'Cash'), // before the period
      { ...sale(6, '2026-11-01', 7777, 7777, 'Cash'), business: 'khosa_traders' }, // other business
    ],
    opd: [
      {
        id: 1,
        date: '2026-11-01',
        time: '11:00',
        business,
        total: 800,
        paid: 800,
        mop: 'Cash',
        patientName: 'Tom',
      },
    ],
    expenses: [
      {
        id: 1,
        date: '2026-11-01',
        time: '12:00',
        business,
        amount: 200,
        cat: 'Fuel / transport',
        mop: 'Cash',
        note: 'bike',
      },
      {
        id: 2,
        date: '2026-11-02',
        time: '12:00',
        business,
        amount: 100,
        cat: 'Fuel / transport',
        mop: 'Cash',
        note: '',
      },
    ],
    payments: [
      {
        id: 1,
        date: '2026-11-02',
        time: '13:00',
        business,
        direction: 'in',
        amount: 250,
        mop: 'Cash',
        partyId: 1,
      },
      {
        id: 2,
        date: '2026-11-02',
        time: '14:00',
        business,
        direction: 'out',
        amount: 400,
        mop: 'Cash',
        partyId: 2,
      },
    ],
    vouchers: [],
  };
  const ctx = {
    appData: S,
    console,
    XLSX,
    XLSX_STYLED: require('../src/xlsxstyled'),
    UNITS: require('../src/units'),
    shownBusiness: () => business,
    placeName: () => 'Satellite Town',
    today: () => '2026-11-03',
    addDays: (d, n) => {
      const x = new Date(d + 'T00:00:00Z');
      x.setUTCDate(x.getUTCDate() + n);
      return x.toISOString().slice(0, 10);
    },
    formatDate: (d) => d.split('-').reverse().join('/'),
    money: (n) => 'Rs ' + Math.round(n).toLocaleString('en-US'),
    formatNumber: (n) => Math.round(n).toLocaleString('en-US'),
    escapeHtml: (s) =>
      String(s ?? '').replace(
        /[&<>"]/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
      ),
    bizName: (b) => (b === 'khosa_traders' ? 'Khosa Traders' : 'The Pets Medic'),
    shownName: () => 'The Pets Medic',
    party: (id) => ({ 1: { name: 'Ali Farm' }, 2: { name: 'Vet Supplies' } })[id],
    moneyModes: () => ['Cash', 'JazzCash', 'EasyPaisa', 'Bank'],
    saleRev: (s) => s.total,
    opdTotal: (o) => o.total,
    VOUCHER_LABEL: { cashout: 'Cash-out', transfer: 'Transfer', income: 'Other income' },
    voucherText: () => '',
    docHeader: (t, s) => `<header>${t} ${s}</header>`,
    docFooter: () => '<footer></footer>',
    docAccent: () => '#26206b',
    reportExcel: (book) =>
      require('../src/xlsxstyled').build({
        letter: require('../src/reporthead')[business],
        ...book,
      }),
  };
  vm.createContext(ctx);
  vm.runInContext(
    counter.slice(a, b) +
      read('src/renderer/soldlist.js') +
      read('src/renderer/stocklist.js') +
      ';this.sold = { soldFrom, soldUnits };' +
      read('src/renderer/counter-report.js'),
    ctx,
  );
  return ctx;
}

test('period report adds up the Today figures over the chosen days, one business only', () => {
  const c = sandbox();
  const r = c.counterPeriod('2026-11-01', '2026-11-02');
  assert.equal(r.days.length, 2);
  assert.equal(r.total.sales, 1500); // 1000 + 500 + 300 − 300 reversed; other business / other days left out
  assert.equal(r.total.opd, 800);
  assert.equal(r.total.expenses, 300);
  assert.equal(r.total.recoveries, 250);
  assert.equal(r.total.supplier, 400);
  assert.equal(r.total.credit, 500);
  assert.equal(r.total.collected, 1000 + 800 + 250); // JazzCash sale and its reversal net to 0
  assert.equal(r.total.bills, 4); // the reversal is not a bill
  assert.equal(r.days[0].sales + r.days[1].sales, r.total.sales); // days add up to the total
  assert.equal(
    JSON.stringify(r.heads),
    JSON.stringify([{ head: 'Fuel / transport', count: 2, amount: 300 }]),
  );
  assert.equal(r.corrections.length, 1);
  assert.equal(r.entries[0].date, '2026-11-01'); // oldest first
});

test('the dashboard pop-up adds up the entries of the branches it was given', () => {
  const c = sandbox();
  const own = c.counterPeriod('2026-11-01', '2026-11-02');
  const books = { ...c.appData, branch: 'All branches' };
  books.sales = [...books.sales, { ...books.sales[0], customerId: 'QR:9', total: 70, paid: 70 }];
  const r = c.counterPeriod('2026-11-01', '2026-11-02', books);
  assert.equal(r.total.sales, own.total.sales + 70);
  assert.equal(r.branch, 'All branches');
  assert.equal(c.counterPeriod('2026-11-01', '2026-11-02').total.sales, own.total.sales); // put back
});

test('period report document: letterhead-ready, every section, no cost or profit', () => {
  const c = sandbox();
  const r = c.counterPeriod('2026-11-01', '2026-11-02');
  const doc = c.counterReportDoc(r, { entries: true });
  for (const s of [
    'Counter report',
    'Money collected by method',
    'Expenses by head',
    'Day by day',
    'Recoveries from customers',
    'Payments to suppliers',
    'Corrections',
    'All entries',
    'Checked by (Admin)',
  ])
    assert.ok(doc.includes(s), s);
  const text = doc.replace(/<style>[\s\S]*?<\/style>/g, '');
  assert.doesNotMatch(text, /cost|profit|markup|margin/i);
  // a long period leaves the entry list to Excel instead of a 30-page PDF
  const short = c.counterReportDoc(r, { entries: false });
  assert.ok(!short.includes('<h4>All entries</h4>') && short.includes('listed in the Excel file'));
  // Khosa Traders has no OPD
  const kt = sandbox('khosa_traders');
  const ktDoc = kt.counterReportDoc(kt.counterPeriod('2026-11-01', '2026-11-02'));
  assert.ok(!ktDoc.includes('<span>OPD</span>') && !ktDoc.includes('<th class="n">OPD</th>'));
});

test('period report Excel has a sheet per section with every entry', () => {
  const c = sandbox();
  const r = c.counterPeriod('2026-11-01', '2026-11-02');
  const file = c.counterReportXlsx(r);
  const wb = XLSX.read(file);
  assert.deepEqual(wb.SheetNames, [
    'Sales summary',
    'Money summary',
    'Day by day',
    'Expenses by head',
    'Recoveries',
    'Supplier payments',
    'All entries',
  ]);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['All entries'], { header: 1 });
  // dates are real Excel dates (serial numbers shown as dd/mm/yyyy), so they sort and filter
  const dated = rows.filter((x) => typeof x[0] === 'number');
  assert.equal(dated.length, r.entries.length);
  assert.equal(XLSX.SSF.format('dd/mm/yyyy', dated[0][0]), '01/11/2026');
  assert.equal(rows.at(-1)[0], 'Total');
  assert.equal(
    rows.at(-1)[6],
    r.entries.reduce((a, e) => a + e.amount, 0),
  );
  const days = XLSX.utils.sheet_to_json(wb.Sheets['Day by day'], { header: 1 });
  assert.equal(days.at(-1)[0], 'Total');
  assert.equal(days.at(-1)[2], 1500); // sales total, a real number
  assert.equal(rows[0][0], 'THE PETS MEDIC'); // the business's heading, then the title
  assert.ok(rows.slice(0, 7).some((x) => /The Pets Medic — Counter report/.test(x[0])));
});

test('the Excel file is formatted: colours, borders, number formats, frozen header, A4 print', () => {
  const XS = require('../src/xlsxstyled');
  const file = XS.build({
    accent: '#26206b',
    sheets: [
      {
        name: 'A & B',
        title: 'Title <1>',
        blocks: [
          {
            cols: [{ h: 'Name' }, { h: 'Amount', t: 'money' }],
            rows: [['x', 1234.5], { v: ['y', -2], red: true }],
            total: ['Total', 1232.5],
          },
        ],
        landscape: true,
      },
    ],
  });
  const zip = XLSX.CFB.read(file, { type: 'buffer' });
  const part = (p) =>
    Buffer.from(
      zip.FileIndex[zip.FullPaths.findIndex((f) => f.endsWith('/' + p))].content,
    ).toString();
  const styles = part('xl/styles.xml');
  assert.ok(styles.includes('FF26206B')); // the letterhead colour on the header row
  assert.ok(styles.includes('#,##0;[Red]\\-#,##0')); // whole rupees, separators, negatives red
  assert.ok(styles.includes('patternType="solid"') && styles.includes('style="thin"'));
  const sheet = part('xl/worksheets/sheet1.xml');
  assert.ok(sheet.includes('showGridLines="0"'));
  assert.ok(sheet.includes('state="frozen"'));
  assert.ok(sheet.includes('paperSize="9" orientation="landscape" fitToWidth="1"'));
  assert.ok(sheet.includes('Title &lt;1&gt;')); // text is escaped
  assert.ok(sheet.includes('<v>1234.5</v>')); // amounts stay numbers
  assert.ok(part('xl/workbook.xml').includes('name="A &amp; B"'));
  assert.equal(XLSX.read(file).Sheets['A & B'].B4.v, 1234.5);
});

test('Today has its own PDF and the Period button; the dashboard day-end has it too', () => {
  const today = read('src/renderer/counter.js');
  assert.ok(today.includes('onclick="dayReportPdf(this)"'));
  assert.ok(today.includes('onclick="counterReportModal()"')); // the Period button (2026-12-24)
  assert.match(read('src/renderer/owner-reports.js'), /id="deday"[\s\S]{0,400}Period report/);
  assert.ok(read('src/renderer/index.html').includes('<script src="counter-report.js"></script>'));
  const m = read('src/renderer/counter-report.js');
  assert.ok(m.includes('saveDocPdf(doc(), crName(r), r.business)'));
  assert.ok(m.includes('call("printDoc", docPrintPage('));
});

test('staff advances are listed apart from expenses in the period report', () => {
  const c = sandbox();
  c.appData.advances = [
    {
      id: 1,
      date: '2026-11-02',
      time: '15:00',
      business: 'pets_medic',
      name: 'Asif',
      amount: 3000,
      mop: 'Cash',
      note: 'owner agreed on phone',
    },
    {
      id: 2,
      date: '2026-11-02',
      time: '15:10',
      business: 'khosa_traders',
      name: 'Other',
      amount: 999,
      mop: 'Cash',
      note: '',
    },
  ];
  const r = c.counterPeriod('2026-11-01', '2026-11-02');
  assert.equal(r.total.advances, 3000);
  assert.equal(r.total.expenses, 300, 'an advance is not an expense');
  assert.equal(r.days[1].advances, 3000);
  assert.equal(r.advances.length, 1);
  assert.match(r.advances[0].detail, /Asif · owner agreed/);
  const doc = c.counterReportDoc(r, { entries: true });
  assert.match(doc, /Staff advances \(owed by the worker/);
  // without advances nothing extra is shown
  c.appData.advances = [];
  assert.doesNotMatch(
    c.counterReportDoc(c.counterPeriod('2026-11-01', '2026-11-02')),
    /Staff advances/,
  );
});

test('products sold: per unit, the bill discount shared, returns and reversals taken out', () => {
  const ctx = sandbox();
  const units = { 1: { name: 'Feed', unit: 'KG' }, 2: { name: 'Toy', unit: 'PCS' } };
  ctx.prod = (id) => units[id];
  const l = (productId, qtyBase, amount) => ({ productId, qtyBase, amount });
  const rows = ctx.sold.soldFrom(
    [
      { subtotal: 1200, total: 1080, lines: [l(1, 2.125, 850), l(2, 4, 350)] },
      { subtotal: 100, total: 100, lines: [l(2, 1, 100)] },
      { subtotal: -100, total: -100, isReversal: true, lines: [l(2, -1, -100)] },
      { subtotal: -90, total: -90, isReturn: true, lines: [l(2, -1, -90)] },
    ],
    [{ products: [l(1, 0.5, 200)] }],
  );
  assert.equal(
    JSON.stringify(rows.map((r) => [r.name, r.qty, r.unit, r.returned, r.amount])),
    '[["Feed",2.625,"KG",0,965],["Toy",3,"PCS",1,225]]',
  );
  assert.equal(ctx.sold.soldUnits(rows), '2.625 kg · 3 pieces');
});
