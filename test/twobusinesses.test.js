// The data of Khosa Traders and The Pets Medic never mixes (owner, 2026-12-19): an account whose
// role works for one business gets only that business from the server, whatever it asks for, and
// cannot change anything of the other one. Runs the real IPC handlers on books holding both.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

// the app's back end without Electron: its handlers are kept here and called directly
const handlers = new Map();
const load = Module._load;
Module._load = function (name, ...rest) {
  if (name !== 'electron') return load.call(this, name, ...rest);
  return {
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0', isPackaged: false },
    dialog: {},
    shell: {},
    safeStorage: { isEncryptionAvailable: () => false },
    BrowserWindow: class {
      static getFocusedWindow() {}
      static getAllWindows() {
        return [];
      }
    },
  };
};
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const master = require('../src/db/master');
const staff = require('../src/db/staff');
const branches = require('../src/db/branches');
const access = require('../src/main/access');
const { registerIpc } = require('../src/main/ipc');

const PM = 'pets_medic',
  KT = 'khosa_traders';
const DAY = '2026-12-01';
const range = { from: '2026-11-01', to: '2026-12-31' };

// The same records for each business; every name starts with the business's own mark.
function fill(db, business, mark, price) {
  const ctx = { branch_id: 1, user_id: 1, datetime: `${DAY} 10:00:00` };
  const id = {};
  id.product = master.saveProduct(db, ctx, {
    code: `${mark}1`,
    name: `${mark} item`,
    company: `${mark} company`,
    unit: 'PCS',
    business,
    sale_price: price,
  });
  id.customer = master.saveParty(db, ctx, {
    name: `${mark} customer`,
    type: 'customer',
    business,
    phone: '03001234567',
    whatsapp: '03001234567',
    address: `${mark} road`,
    farm_name: `${mark} farm`,
  });
  id.supplier = master.saveParty(db, ctx, { name: `${mark} supplier`, type: 'supplier', business });
  id.pet = master.savePet(db, { name: `${mark} pet`, party_id: id.customer });
  const post = (fn, x) =>
    transactions[fn](db, ctx, { business, note: `${mark} note`, ...x }).ref_id;
  post('recordVoucher', { kind: 'income', to_method: 'Cash', amount: price * 100 });
  id.purchase = post('recordPurchase', {
    supplier_id: id.supplier,
    lines: [{ product_id: id.product, qty: 50, unit_cost: price / 2 }],
    paid: 0,
    payment_method: 'Cash',
  });
  id.sale = post('recordSale', {
    customer_id: id.customer,
    payment_method: 'Credit',
    lines: [{ product_id: id.product, qty: 3 }],
  });
  id.opd = post('recordOpd', {
    customer_id: id.customer,
    patient: `${mark} patient`,
    doctor: `${mark} doctor`,
    services: [{ name: `${mark} service`, fee: 100 }],
    payment_method: 'Cash',
    paid: 100,
  });
  id.expense = post('recordExpense', {
    category: `${mark} rent`,
    amount: 50,
    payment_method: 'Cash',
  });
  id.payment = post('recordPayment', {
    party_id: id.customer,
    direction: 'in',
    amount: price,
    payment_method: 'Bank',
    bank_ref: `${mark}REF`,
  });
  id.order = transactions.recordOrder(db, ctx, {
    kind: 'sale',
    business,
    party_id: id.customer,
    note: `${mark} order`,
    lines: [{ product_id: id.product, qty: 1 }],
  });
  id.staff = staff.saveStaff(db, ctx, {
    name: `${mark} worker`,
    role: 'staff',
    business,
    salary: 900,
  });
  id.staff = id.staff.id ?? id.staff;
  staff.recordAdvance(db, ctx, {
    staff_id: id.staff,
    amount: 10,
    payment_method: 'Cash',
    note: `${mark}`,
  });
  for (const k of Object.keys(id)) id[k] = Number(id[k]?.id ?? id[k]?.ref_id ?? id[k]);
  return id;
}

function open(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-two-'));
  const dbPath = path.join(dir, 'petsmedic.sqlite');
  const db = openDatabase(dbPath);
  master.setSetting(db, 'current_branch_id', '1');
  master.setSetting(db, 'counter_business', PM);
  const ids = { [PM]: fill(db, PM, 'CLINIC', 1000), [KT]: fill(db, KT, 'VACCINE', 70000) };
  // a branch file from Queens Road that holds entries of both businesses as well
  const other = openDatabase(':memory:');
  branches.setThisBranch(other, 2);
  fill(other, PM, 'CLINIC', 2000);
  fill(other, KT, 'VACCINE', 90000);
  branches.exportBranchFile(other, path.join(dir, 'QR.pmbranch'));
  other.close();
  branches.importBranchFile(
    db,
    { user_id: 1 },
    path.join(dir, 'QR.pmbranch'),
    path.join(dir, 'branches'),
  );

  const shared = {};
  const ipc = registerIpc(db, {
    dbPath,
    backupDir: path.join(dir, 'backups'),
    shared,
    useLaravelLogin: true,
  });
  const call = (name, ...args) => handlers.get(`db:${name}`)(null, ...args);
  const signIn = (business, permissions = access.ALL) => {
    assert.ok(
      ipc.bindLaravelUser({
        posKey: `0b0f7a0e-6f0e-4c1c-9b53-${business ? (business === PM ? '1' : '2').repeat(12) : '3'.repeat(12)}`,
        name: 'Someone',
        username: 'someone',
        role: 'Role',
        permissions,
        branches: ['*'],
        business,
      }),
    );
    return call('setWorkspace', 'office'); // signing in opens the POS
  };
  t.after(() => {
    shared.syncService?.stop?.();
    for (const x of Object.values(shared.limitedBooks || {})) x.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
  });
  return { db, ids, call, signIn };
}

// Everything that shows figures, asked in every way: for the other business, for both, by id.
function questions(wanted, id) {
  const spec = { ...range, business: wanted };
  const money = ['money:Cash', 'ar', 'ap', 'inventory', 'revenue:retail', 'cogs'];
  return [
    ['state'],
    // the drop-down at the top of the owner's pages, for all branches and for one
    ...['', 'QR'].flatMap((branch) => {
      const scope = { branch };
      return [
        ['scopeState', { business: wanted, scope }],
        ['accounts', { ...spec, scope }],
        ['cashFlow', { ...spec, scope }],
        ['trialBalance', { business: wanted, to: range.to, scope }],
        ['stockValueAt', { business: wanted, to: range.to, includeZero: true, scope }],
        ['expensesByMonth', { business: wanted, to: range.to, scope }],
        ['exceptions', { ...spec, scope }],
        ['bankReceipts', { ...spec, scope }],
        ['balancesAsOf', { side: 'ar', business: wanted, scope }],
        ['dayBook', { ...spec, day: DAY, scope }],
        ['returnsList', { ...spec, scope }],
        ['trace', { ...spec, accounts: money, scope }],
      ];
    }),
    ['ageing', { side: 'ar', business: wanted }],
    ['ageing', { side: 'ap', business: wanted }],
    ['accountAlerts', wanted],
    ['periods'],
    ['productChanges', {}],
    ['dayBook', { ...spec, day: DAY }],
    ['dayBook', { ...spec, view: 'cash' }],
    ['dayEnd', { day: DAY, business: wanted }],
    ['soldBetween', { from: DAY, to: DAY, business: wanted }],
    ['cashierShifts', { day: DAY, business: wanted }],
    ['returnsList', spec],
    ['trace', { ...spec, accounts: money }],
    ['traceLines', spec],
    ['traceParties', { business: wanted, side: 'ar' }],
    ['traceParties', { business: wanted, side: 'ap' }],
    ['latestDay'],
    ['alerts'],
    ['dataHealth'],
    ['exceptions', spec],
    ['accounts', spec],
    ['ownerReport', { cur: range }],
    ['ownerReport', { cur: range, branch: 'QR' }],
    ['compare', [range], wanted],
    ['monthly', { to: '2026-12-31', business: wanted }],
    ['bankReceipts', spec],
    ['balancesAsOf', { side: 'ar', business: wanted }],
    ['balancesAsOf', { side: 'ap', business: wanted }],
    ['allStatements', { side: 'ar', business: wanted }],
    ['accountLedgers', { side: 'ar', business: wanted, rows: true }],
    ['accountLedgers', { side: 'ap', business: wanted, rows: true }],
    ['cashFlow', spec],
    ['trialBalance', { business: wanted, to: range.to }],
    ['stockValueAt', { business: wanted, to: range.to, includeZero: true }],
    ['expensesByMonth', { business: wanted, to: range.to }],
    ['combined', spec],
    ['groupProducts', { ...range, business: wanted || PM }],
    ['branchFiles'],
    ['staffList'],
    ['salarySheet', { business: wanted || PM, month: '2026-12' }],
    ['activity', {}],
    ['historyQuery', 'parties', {}],
    ['partyLedger', id.customer],
    ['partyEvaluation', id.customer],
    ['followUps', id.customer],
    ['customerPurchases', { party_id: id.customer }],
    ['customerPurchases', { party_id: id.customer, src: 'QR' }],
    ['productLedger', id.product],
    ['staffLedger', id.staff],
    ['statementOf', { party_id: id.customer }],
    ['statementOf', { party_id: id.customer, source: 'QR' }],
    ['receiptPreview', 'sales', id.sale],
    ['receiptPreview', 'opd', id.opd],
    ...['sales', 'opd', 'expenses', 'payments', 'purchases'].flatMap((table, i) =>
      [undefined, 'QR'].map((source) => [
        'entry',
        { source, table, id: [id.sale, id.opd, id.expense, id.payment, id.purchase][i] },
      ]),
    ),
  ];
}

test('an account of one business is never shown anything of the other', async (t) => {
  const { ids, call, signIn } = open(t);
  for (const [mine, other, own, hidden] of [
    [KT, PM, 'VACCINE', 'CLINIC'],
    [PM, KT, 'CLINIC', 'VACCINE'],
  ]) {
    await signIn(mine);
    for (const wanted of [other, undefined, mine])
      for (const [name, ...args] of questions(wanted, ids[other])) {
        const text = JSON.stringify(await call(name, ...args));
        assert.ok(
          !text.includes(hidden),
          `${mine} ${name} ${JSON.stringify(args)}: ${text.slice(0, 300)}`,
        );
      }
    // its own business is all there
    const refused = ['historyQuery']; // no Retail Plus books here
    for (const [name, ...args] of questions(mine, ids[mine])) {
      const r = await call(name, ...args);
      if (!refused.includes(name) && !args[0]?.source && !args[0]?.src)
        assert.ok(r.ok, `${name}: ${r.error}`);
    }
    const state = (await call('state')).data;
    assert.equal(state.meta.onlyBusiness, mine);
    assert.equal(state.meta.counterBusiness, mine); // this PC is set to The Pets Medic
    assert.equal(state.meta.otherDrawer, mine === KT);
    for (const list of [
      'products',
      'parties',
      'sales',
      'opd',
      'purchases',
      'expenses',
      'payments',
      'vouchers',
      'pets',
      'orders',
      'staff',
      'advances',
    ])
      assert.ok(
        JSON.stringify(state[list]).includes(own) || ['opd', 'sales', 'purchases'].includes(list),
        list,
      );
    assert.ok(state.sales.length && state.opd.length && state.purchases.length);
    const all = (await call('accounts', range)).data;
    assert.deepEqual(all, (await call('accounts', { ...range, business: mine })).data);
    assert.equal(all.retailRev, mine === KT ? 210000 : 3000);
    assert.equal((await call('accounts', { ...range, business: other })).data.revenue, 0);
  }
  await signIn(null); // Admin: both
  const both = JSON.stringify((await call('state')).data);
  assert.ok(both.includes('CLINIC') && both.includes('VACCINE'));
  assert.equal((await call('accounts', range)).data.retailRev, 213000);
});

test('an account of one business cannot change the other', async (t) => {
  const { db, ids, call, signIn } = open(t);
  const a = ids[KT],
    b = ids[PM];
  const count = () =>
    db
      .prepare('SELECT (SELECT count(*) FROM ledger) + (SELECT count(*) FROM parties)')
      .pluck()
      .get();
  await signIn(KT);
  const before = count();
  const line = [{ product_id: b.product, qty: 1 }];
  for (const [name, ...args] of [
    ['post', 'sale', { business: PM, payment_method: 'Cash', lines: line }],
    ['post', 'sale', { business: KT, payment_method: 'Cash', lines: line }], // another's product
    [
      'post',
      'sale',
      {
        business: KT,
        customer_id: b.customer,
        payment_method: 'Credit',
        lines: [{ product_id: a.product, qty: 1 }],
      },
    ],
    [
      'post',
      'payment',
      { party_id: b.customer, direction: 'in', amount: 5, payment_method: 'Cash' },
    ],
    [
      'post',
      'expense',
      { business: PM, category: 'Tea', amount: 5, payment_method: 'Cash', note: 'x' },
    ],
    ['post', 'saleReturn', { sale_id: b.sale, lines: [], note: 'x' }],
    [
      'post',
      'voucher',
      {
        kind: 'cashout',
        destination: 'other_business',
        from_method: 'Cash',
        to_method: 'Cash',
        amount: 1,
        taken_by: 'x',
        note: 'x',
      },
    ],
    ['reverse', 'sales', b.sale, 'x'],
    ['reverse', 'ledger', 1, 'x'],
    ['saveParty', { id: b.customer, name: 'Mine now', type: 'customer', business: KT }],
    ['saveParty', { name: 'New', type: 'customer', business: PM }],
    ['deleteParty', b.supplier],
    ['savePet', { id: b.pet, name: 'x', party_id: a.customer }],
    ['saveProduct', { id: b.product, code: 'x', name: 'x', unit: 'PCS', business: KT }],
    ['saveProductSheet', [{ id: b.product, sale_price: 1 }]],
    ['deleteProduct', b.product],
    ['addFollowUp', { party_id: b.customer, kind: 'note', note: 'x' }],
    ['orderStatus', b.order, 'done'],
    ['printReceipt', 'sales', b.sale],
    ['paySalary', { staff_id: b.staff, month: '2026-12', paid: 1 }],
    ['saveStaff', { id: b.staff, name: 'x', role: 'staff', business: KT }],
    ['recordAdvance', { staff_id: b.staff, amount: 1, payment_method: 'Cash', note: 'x' }],
    ['exportBranchFile', {}], // holds both businesses
    ['closeMonth', '2026-11', ''],
    ['setCounterBusiness', KT],
    ['setThisBranch', 4, {}], // the PC is The Pets Medic's
    ['setThisBranch', 2, {}],
    ['setClinic', 'QR', {}],
    ['cashCount', { Cash: 1 }], // this PC's drawer is The Pets Medic's
    ['closeDay', DAY],
  ]) {
    for (const side of ['office', 'counter']) {
      await call('setWorkspace', side);
      const r = await call(name, ...args);
      assert.equal(r.ok, false, `${side} ${name} ${JSON.stringify(args)}`);
    }
  }
  assert.equal(count(), before);

  // Its own work goes through, also where the screen did not name the business.
  await call('setWorkspace', 'counter');
  const sold = await call('post', 'sale', {
    customer_id: a.customer,
    payment_method: 'Credit',
    lines: [{ product_id: a.product, qty: 1 }],
  });
  assert.ok(sold.ok, sold.error);
  assert.equal(db.prepare('SELECT business FROM sales WHERE id = ?').pluck().get(sold.data), KT);
  assert.equal((await call('state')).data.sales.at(-1).id, sold.data); // the limited books are up to date
  assert.ok(
    (
      await call('recordAdvance', {
        staff_id: a.staff,
        amount: 1,
        payment_method: 'Cash',
        note: 'x',
      })
    ).ok,
  );
  await call('setWorkspace', 'office');
  const file = [
    { code: 'N1', name: 'Own row', business: 'KT', unit: 'PCS', sale_price: 5 },
    { code: 'N2', name: 'Their row', business: 'PM', unit: 'PCS', sale_price: 5 },
    { code: 'CLINIC1', name: 'Taken over', business: 'KT', unit: 'PCS', sale_price: 5 },
  ];
  const done = await call('importProducts', file, {});
  assert.ok(done.ok, done.error);
  assert.deepEqual([done.data.added, done.data.left], [1, 2]);
  assert.equal(
    db.prepare("SELECT business FROM products WHERE code = 'CLINIC1'").pluck().get(),
    PM,
  );

  // an answer without a business (an older sign-in service) is this PC's business, never both
  await signIn(undefined);
  assert.equal((await call('state')).data.meta.onlyBusiness, PM);
});
