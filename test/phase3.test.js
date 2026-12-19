// Phase 3 of the owner's improvement list (2026-12-05): credit limits, pet medical history,
// whole rupees, dates, and fair period comparisons. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const { MIGRATIONS } = require('../src/db/migrations');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const master = require('../src/db/master');
const branches = require('../src/db/branches');
const { alerts } = require('../src/db/alerts');
const { ownerReport } = require('../src/db/ownerreport');
const { loadState } = require('../src/db/state');

const PM = 'pets_medic';
const KT = 'khosa_traders';
const at = (datetime, user_id = 1) => ({ branch_id: 1, user_id, datetime });
const cut = at('2026-11-30 23:59:59');
const day = at('2026-12-01 10:00:00');
const ROOT = path.join(__dirname, '..');
const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function seed() {
  const db = openDatabase(':memory:');
  const id = (r) => Number(r.lastInsertRowid);
  const prod = db.prepare(
    'INSERT INTO products (code, name, company, unit, sale_price, is_service, business) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const party = db.prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)');
  const ids = {
    vac: id(prod.run('V1', 'ND vaccine', 'Hipra', 'VIAL', 1000, 0, KT)),
    pill: id(prod.run('M1', 'Dewormer', 'Vet', 'PCS', 200, 0, PM)),
    farm: id(party.run('Green Farm', 'customer', KT)),
    owner: id(party.run('Ayesha', 'customer', PM)),
  };
  transactions.recordOpening(db, cut, {
    kind: 'cash',
    business: KT,
    payment_method: 'Cash',
    amount: 10000,
  });
  transactions.recordOpening(db, cut, {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 10000,
  });
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.vac,
    qty: 100,
    unit_cost: 700,
  });
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.pill,
    qty: 50,
    unit_cost: 100,
  });
  return { db, ids };
}
const creditSale = (db, ids, qty) =>
  transactions.recordSale(db, day, {
    business: KT,
    customer_id: ids.farm,
    payment_method: 'Credit',
    lines: [{ product_id: ids.vac, qty, unit_price: 1000 }],
  });

// ---------- v9 migration ----------
test('v9 adds credit_limit, weight, vaccines and treatment with checks', () => {
  assert.ok(MIGRATIONS.length >= 9);
  const { db, ids } = seed();
  const cols = (t) =>
    db
      .prepare(`SELECT name FROM pragma_table_info('${t}')`)
      .all()
      .map((r) => r.name);
  assert.ok(cols('parties').includes('credit_limit'));
  for (const c of ['weight_kg', 'vaccines', 'treatment']) assert.ok(cols('opd').includes(c), c);
  assert.throws(() =>
    db.prepare('UPDATE parties SET credit_limit = -5 WHERE id = ?').run(ids.farm),
  );
});

// ---------- 37. credit limit ----------
test('37: owner sets a credit limit; blank means none; bad values are refused', () => {
  const { db, ids } = seed();
  const ctx = at('2026-12-01 09:00:00');
  const p = db.prepare('SELECT * FROM parties WHERE id = ?').get(ids.farm);
  master.saveParty(db, ctx, { ...p, id: ids.farm, credit_limit: '50,000' });
  assert.equal(
    db.prepare('SELECT credit_limit c FROM parties WHERE id = ?').get(ids.farm).c,
    50000,
  );
  // a save that does not send the field keeps the limit (the counter's form never sends it)
  master.saveParty(db, ctx, {
    id: ids.farm,
    name: 'Green Farm',
    type: 'customer',
    business: KT,
    phone: '0300',
  });
  assert.equal(
    db.prepare('SELECT credit_limit c FROM parties WHERE id = ?').get(ids.farm).c,
    50000,
  );
  assert.throws(
    () => master.saveParty(db, ctx, { ...p, id: ids.farm, credit_limit: 'lots' }),
    /Credit limit/,
  );
  master.saveParty(db, ctx, { ...p, id: ids.farm, credit_limit: '' });
  assert.equal(db.prepare('SELECT credit_limit c FROM parties WHERE id = ?').get(ids.farm).c, null);
});

test('37: the counter cannot change a credit limit (IPC drops it)', () => {
  const ipc = src('src/main/ipc.js');
  const i = ipc.indexOf("handle('db:saveParty'");
  assert.ok(i > 0);
  assert.match(ipc.slice(i, i + 1500), /delete p\.credit_limit/);
});

test('37: customers over their limit show in exceptions and as a red alert', () => {
  const { db, ids } = seed();
  db.prepare('UPDATE parties SET credit_limit = 5000 WHERE id = ?').run(ids.farm);
  creditSale(db, ids, 4);
  assert.deepEqual(reports.overCreditLimit(db, KT), []);
  creditSale(db, ids, 3); // owes 7000 against 5000
  const over = reports.overCreditLimit(db, KT);
  assert.equal(over.length, 1);
  assert.equal(over[0].customer, 'Green Farm');
  assert.equal(over[0].owes, 7000);
  assert.equal(over[0].over, 2000);
  assert.deepEqual(reports.overCreditLimit(db, PM), []);
  const ex = reports
    .exceptions(db, { from: '2026-12-01', to: '2026-12-31', business: KT })
    .find((x) => x.key === 'over_credit_limit');
  assert.equal(ex.rows.length, 1);
  const a = alerts(db, { branch_id: 1, now: '2026-12-01 12:00:00' }).find((x) =>
    /credit limit/.test(x.text || x.title || ''),
  );
  assert.ok(a, 'alert shown');
  assert.equal(a.level || a.kind, 'danger');
});

test('37: a party import can set or update credit limits', () => {
  const { db, ids } = seed();
  const r = master.importParties(
    db,
    at('2026-11-30 23:59:59'),
    [
      { name: 'Green Farm', type: 'customer', credit_limit: '25000' },
      { name: 'New Farm', type: 'customer', credit_limit: '10000' },
    ],
    { defaultBusiness: 'KT' },
  );
  assert.equal(r.saved, true);
  const lim = (n) => db.prepare('SELECT credit_limit c FROM parties WHERE name = ?').get(n).c;
  assert.equal(lim('Green Farm'), 25000);
  assert.equal(lim('New Farm'), 10000);
  assert.ok(ids.farm);
});

test('37: state carries the limit for the counter warning', () => {
  const { db, ids } = seed();
  db.prepare('UPDATE parties SET credit_limit = 5000 WHERE id = ?').run(ids.farm);
  const S = loadState(db, { mode: 'counter' });
  assert.equal(S.parties.find((p) => p.id === ids.farm).creditLimit, 5000);
  const people = src('src/renderer/people.js');
  assert.match(people, /async function creditLimitOk/);
  const counter = src('src/renderer/counter.js');
  assert.match(counter, /creditLimitOk\(cust, total - paid\)/);
});

// ---------- 38. pet medical history ----------
test('38: an OPD visit keeps weight, vaccines and treatment for the pet', () => {
  const { db, ids } = seed();
  const pet = Number(
    db
      .prepare("INSERT INTO pets (party_id, name, species) VALUES (?, 'Billo', 'Cat')")
      .run(ids.owner).lastInsertRowid,
  );
  transactions.recordOpd(db, day, {
    business: PM,
    customer_id: ids.owner,
    pet_id: pet,
    patient: 'Billo',
    payment_method: 'Cash',
    services: [{ name: 'Vaccination', fee: 1500 }],
    weight_kg: '4.25',
    vaccines: 'Rabies, Tricat, Rabies',
    treatment: 'Booster given',
    next_due: '2027-12-01',
    next_due_for: 'Rabies',
  });
  const o = db.prepare('SELECT * FROM opd ORDER BY id DESC').get();
  assert.equal(o.weight_kg, 4.25);
  assert.deepEqual(JSON.parse(o.vaccines), ['Rabies', 'Tricat']);
  assert.equal(o.treatment, 'Booster given');
  const S = loadState(db, { mode: 'counter' });
  const v = S.opd.find((x) => x.id === o.id);
  assert.equal(v.weight, 4.25);
  assert.deepEqual(v.vaccines, ['Rabies', 'Tricat']);
  assert.equal(v.treatment, 'Booster given');
  assert.equal(v.petId ?? v.pet_id, pet);
});

test('38: weight must be a sensible number of kg; blanks are fine', () => {
  assert.deepEqual(transactions.petRecord({}), {
    weight_kg: null,
    vaccines: null,
    treatment: null,
  });
  assert.equal(transactions.petRecord({ weight_kg: ' 12.345 ' }).weight_kg, 12.35);
  assert.throws(() => transactions.petRecord({ weight_kg: '0' }), /Weight/);
  assert.throws(() => transactions.petRecord({ weight_kg: 'heavy' }), /Weight/);
  assert.throws(() => transactions.petRecord({ weight_kg: 900 }), /Weight/);
  assert.equal(transactions.petRecord({ vaccines: ['DHPPi', ' ', 'DHPPi'] }).vaccines, '["DHPPi"]');
});

test('38: the vaccination card prints through the app and never shows cost', () => {
  const people = src('src/renderer/people.js');
  assert.match(people, /function vaccinationCardDoc/);
  assert.match(people, /call\(\s*"printDoc"/);
  const i = people.indexOf('function vaccinationCardDoc');
  assert.doesNotMatch(people.slice(i, i + 3000), /\bcost|profit|avgCost|markup/i);
  assert.match(src('src/main/preload.js'), /printDoc/);
});

// ---------- 39, 40, 49. sale screen ----------
test('39/40/49: change due, F8 price boxes, payment names escaped', () => {
  const counter = src('src/renderer/counter.js');
  assert.match(counter, /function drawChange/);
  assert.match(counter, /Change to return/);
  // price and discount boxes are on every line now (0.2.48); F8 jumps to the price box
  assert.doesNotMatch(counter, /priceBoxes/);
  assert.match(counter, /id="pr\$\{i\}"/);
  assert.match(counter, /function quickWeights/);
  assert.match(src('src/renderer/core.js'), /e\.key === "F8"/);
  // the method name is never put inside an onclick string, and its label is escaped
  assert.doesNotMatch(counter, /mop='\$\{m\}'/);
  assert.match(counter, /onclick="setBillMode\(\$\{i\}\)"/);
  assert.match(counter, /visit\.mop=appData\.settings\.paymentModes\[\$\{i\}\]/);
});

// ---------- 44. whole rupees ----------
function renderHelpers() {
  const core = src('src/renderer/core.js').replace(/\r\n/g, '\n');
  const pick = (name) => {
    const i = core.indexOf(`function ${name}(`);
    const j = core.indexOf('\n}\n', i);
    return core.slice(i, j + 2);
  };
  return new Function(
    `const appData = { meta: {} }; const currencySymbol = () => "Rs";
     ${pick('money')}${pick('formatNumber')}${pick('formatQty')}
     return { money, num: formatNumber, qty: formatQty };`,
  )();
}
test('44: amounts show in whole rupees; quantities keep their decimals', () => {
  const h = renderHelpers();
  assert.equal(h.money(1234.56), 'Rs 1,235');
  assert.equal(h.num(99.5), '100');
  assert.equal(h.num(-0.4), '0');
  assert.equal(h.qty(2.5), '2.5');
  assert.equal(h.qty(0.25), '0.25');
  // never shortened to "2k" or "1.2M" (owner, 2026-12-19)
  for (const f of ['core', 'owner-report', 'owner-reports', 'owner-home', 'owner-custhistory'])
    assert.doesNotMatch(src(`src/renderer/${f}.js`), /shortAmt|\+ "[kmML]"/);
  // the printed receipt too
  assert.match(src('src/main/receipt.js'), /Math\.round\(Number\(v \|\| 0\)\)/);
});

// ---------- 45. dates ----------
test('45: receipts and screens use dd/mm/yyyy', () => {
  assert.match(src('src/main/receipt.js'), /slice\(8, 10\)\}\/\$\{dt\.slice\(5, 7\)\}\//);
  assert.match(src('src/renderer/counter.js'), /Close \$\{formatDate\(day\)\}\?/);
});

// ---------- 46, 47. charts ----------
test('46/47: contents bar scrolls with the page, measured chart labels, amounts on the 7-day bars', () => {
  const rep = src('src/renderer/owner-report.js');
  assert.match(rep, /\.or-toc\{display:flex/); // not locked (owner, 2026-12-19)
  assert.match(rep, /getComputedTextLength/);
  assert.match(src('src/renderer/owner-home.js'), /class="bv">\$\{formatNumber\(per\[i\]\)\}/);
});

// ---------- 48. same number of days ----------
test('48: part of a month compares with the same days of the month before', () => {
  assert.deepEqual(branches.previousPeriod('2026-12-01', '2026-12-05'), {
    from: '2026-11-01',
    to: '2026-11-05',
  });
  assert.deepEqual(branches.previousPeriod('2026-03-01', '2026-03-31'), {
    from: '2026-02-01',
    to: '2026-02-28',
  });
  assert.deepEqual(branches.previousPeriod('2026-03-01', '2026-03-30'), {
    from: '2026-02-01',
    to: '2026-02-28',
  });
  assert.deepEqual(branches.previousPeriod('2026-01-01', '2026-01-31'), {
    from: '2025-12-01',
    to: '2025-12-31',
  });
  assert.deepEqual(branches.previousPeriod('2026-12-10', '2026-12-16'), {
    from: '2026-12-03',
    to: '2026-12-09',
  });
});

test('48: the owner report on the 5th compares with the 1st-5th of last month', () => {
  const { db } = seed();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-p3-'));
  try {
    const r = ownerReport(db, dir, { month: '2026-12', today: '2026-12-05' });
    assert.equal(r.cur.from, '2026-12-01');
    assert.equal(r.cur.daysSoFar, 5);
    assert.equal(r.prev.from, '2026-11-01');
    assert.equal(r.prev.to, '2026-11-05');
    // a finished month still compares with the whole month before
    const n = ownerReport(db, dir, { month: '2026-11', today: '2026-12-05' });
    assert.equal(n.prev.from, '2026-10-01');
    assert.equal(n.prev.to, '2026-10-31');
    // own dates are never cut
    const o = ownerReport(db, dir, {
      cur: { from: '2026-12-01', to: '2026-12-31' },
      prev: { from: '2026-10-01', to: '2026-10-31' },
      today: '2026-12-05',
    });
    assert.equal(o.prev.to, '2026-10-31');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- owner's view switch is view-only (owner's decision 2026-12-05) ----------
test('the owner header switch never changes the counter business of this PC', () => {
  const core = src('src/renderer/core.js');
  const i = core.indexOf('function setMode(b)');
  const body = core.slice(i, core.indexOf('\n}\n', i));
  assert.doesNotMatch(body, /setCounterBusiness/);
  assert.match(
    core,
    /const shownBusiness = \(\) => \(mode === "office" && bizF \? bizF : posBiz\(\) \|\| counterBusiness\(\)\);/,
  );
  // the counter business is set in Settings → This PC, owner only
  assert.match(src('src/renderer/owner-settings.js'), /call\("setCounterBusiness", b\)/);
  const ipc = src('src/main/ipc.js');
  const j = ipc.indexOf("handle('db:setCounterBusiness'");
  assert.match(ipc.slice(j, j + 120), /requireOffice\(\)/);
  // the owner's "This branch in Excel" uses the business on screen
  assert.match(
    src('src/renderer/owner-branches.js'),
    /exportBranchExcel", \{ from, to, business: bizF \}/,
  );
});

test('sale screen: one clear box for the amount received, and the change box is never an empty bar', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const counter = fs.readFileSync(path.join(__dirname, '../src/renderer/counter.js'), 'utf8');
  assert.match(counter, /Amount received from customer/);
  assert.match(counter, /type the amount received above/); // shown before anything is typed
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles/sale.css'), 'utf8');
  assert.match(css, /\.chg\[hidden\]\s*\{\s*display: none;/); // hidden wins over display:flex
});
