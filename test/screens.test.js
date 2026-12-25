// Each screen works as one of the four places (owner, 2026-12-24): switching never touches the books,
// never moves another screen, and every entry stays with the place it was made for. Two browsers share
// one set of books here, as on a hosted server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let handlers; // of the screen being opened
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
const { hashPin } = require('../src/db/migrations');
const master = require('../src/db/master');
const transactions = require('../src/db/transactions');
const access = require('../src/main/access');
const { registerIpc } = require('../src/main/ipc');

const PM = 'pets_medic',
  KT = 'khosa_traders';
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
  .toISOString()
  .slice(0, 10);

// Khosa Traders' PC, whose clinic entries go by Satellite Town, as on the owner's computer.
function setUp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-screens-'));
  const dbPath = path.join(dir, 'petsmedic.sqlite');
  const db = openDatabase(dbPath);
  for (const [k, v] of Object.entries({
    current_branch_id: '4',
    counter_business: KT,
    pm_branch: 'ST',
    branch_locked: '1',
  }))
    master.setSetting(db, k, v);
  db.prepare("UPDATE users SET pin_hash = ? WHERE role = 'office'").run(hashPin('4321'));
  const ctx = { branch_id: 4, user_id: 1 };
  const ids = {};
  for (const [business, mark, price] of [
    [PM, 'Clinic', 100],
    [KT, 'Vaccine', 7000],
  ]) {
    const product = master.saveProduct(db, ctx, {
      code: mark,
      name: `${mark} item`,
      unit: 'PCS',
      business,
      sale_price: price,
    });
    const customer = master.saveParty(db, ctx, {
      name: `${mark} customer`,
      type: 'customer',
      business,
    });
    ids[business] = { product, customer };
    const lines = [{ product_id: product, qty: 1 }];
    transactions.recordSale(db, ctx, { business, payment_method: 'Cash', lines });
  }
  const shared = {};
  const open = (name) => {
    handlers = new Map();
    const mine = handlers;
    const ipc = registerIpc(db, {
      dbPath,
      backupDir: path.join(dir, 'backups'),
      shared,
      useLaravelLogin: true,
      screenId: () => name,
    });
    const call = async (action, ...args) => mine.get(`db:${action}`)(null, ...args);
    const get = async (action, ...args) => {
      const r = await call(action, ...args);
      assert.ok(r.ok, `${action}: ${r.error}`);
      return r.data;
    };
    const signIn = (business = null, more = {}) => {
      assert.ok(
        ipc.bindLaravelUser({
          posKey: '0b0f7a0e-6f0e-4c1c-9b53-'.padEnd(
            36,
            business === PM ? '1' : business ? '2' : '3',
          ),
          name: 'Someone',
          role: 'Role',
          permissions: access.ALL,
          branches: ['*'],
          business,
          ...more,
        }),
      );
      return get('setWorkspace', 'office');
    };
    return { call, get, signIn };
  };
  t.after(() => {
    shared.syncService?.stop?.();
    for (const x of Object.values(shared.limitedBooks || {})) x.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
  });
  return { db, ids, open, dir };
}
// every row of every table, except the log of who signed in
const everything = (db) =>
  JSON.stringify(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'activity_log'")
      .pluck()
      .all()
      .map((name) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
  );
const sell = async (screen, business, ids, qty = 1, method = 'Cash') => {
  await screen.get('setWorkspace', 'counter');
  const id = await screen.get('post', 'sale', {
    business,
    customer_id: method === 'Credit' ? ids[business].customer : null,
    payment_method: method,
    lines: [{ product_id: ids[business].product, qty }],
  });
  await screen.get('setWorkspace', 'office');
  return id;
};

test('switching the place changes that screen only and not one row of the books', async (t) => {
  const { db, open, dir } = setUp(t);
  const owner = open('laptop'),
    shop = open('shop');
  await owner.signIn();
  await shop.signIn();
  const before = everything(db);
  for (const [code, name, business] of [
    ['QR', 'Queens Road', PM],
    ['BH', 'Bhalwal', PM],
    ['ST', 'Satellite Town', PM],
    ['KT', 'Khosa Traders', KT],
    ['QR', 'Queens Road', PM],
  ]) {
    assert.equal((await owner.get('setScreenPlace', code, '4321')).name, name);
    const meta = (await owner.get('state')).meta;
    assert.equal(meta.counterBusiness, business);
    assert.equal(meta.places[business], name);
    const other = (await shop.get('state')).meta;
    assert.equal(other.counterBusiness, KT, 'the other screen stays');
    assert.equal(other.branch, 'Khosa Traders');
  }
  assert.equal(everything(db), before);
  assert.ok(fs.existsSync(path.join(dir, 'screens.json')));
  // the choice is still there when the screen is opened again
  const again = open('laptop');
  await again.signIn();
  assert.equal((await again.get('state')).meta.branch, 'Queens Road');
});

test('the owner code, the permission and the branches of the login decide', async (t) => {
  const { open } = setUp(t);
  const s = open('a');
  await s.signIn();
  assert.match((await s.call('setScreenPlace', 'QR', '1111')).error, /Wrong owner code/);
  assert.match((await s.call('setScreenPlace', 'QR')).error, /Wrong owner code/);
  assert.equal((await s.get('state')).meta.branch, 'Khosa Traders');
  for (let i = 0; i < 3; i++) await s.call('setScreenPlace', 'QR', '1111');
  assert.match((await s.call('setScreenPlace', 'QR', '4321')).error, /Too many/);

  const { open: open2 } = setUp(t);
  const clinic = open2('b');
  await clinic.signIn(PM, { branches: ['BH'] });
  assert.match((await clinic.call('setScreenPlace', 'KT', '4321')).error, /do not have access/);
  assert.match((await clinic.call('setScreenPlace', 'QR', '4321')).error, /do not have access/);
  assert.equal((await clinic.get('setScreenPlace', 'BH', '4321')).code, 'BH');
  await clinic.signIn(PM, { permissions: access.ALL.filter((p) => p !== 'admin.pcbranch') });
  assert.equal((await clinic.call('setScreenPlace', 'QR', '4321')).code, 'FORBIDDEN');
});

test('an entry stays with the place it was made for, whatever the screen works as later', async (t) => {
  const { db, ids, open } = setUp(t);
  const s = open('laptop'),
    shop = open('shop');
  await s.signIn();
  await shop.signIn();
  const branchOf = (id) => db.prepare('SELECT branch_id FROM sales WHERE id = ?').pluck().get(id);
  const seen = async (x) =>
    (await x.get('state')).sales.filter((r) => r.business === PM).map((r) => r.id);
  const first = (await seen(s))[0]; // Satellite Town's, from before
  await s.get('setScreenPlace', 'QR', '4321');
  assert.deepEqual(await seen(s), [], 'Queens Road starts empty');
  const qr = await sell(s, PM, ids, 3);
  assert.equal(branchOf(qr), 2);
  assert.equal(
    (await s.get('state')).sales.find((r) => r.id === qr).no,
    'INV-B2-' + String(qr).padStart(6, '0'),
  );
  assert.equal((await s.get('state')).products.find((p) => p.id === ids[PM].product).qty, -3);
  // Khosa Traders' work done from the same screen is Khosa Traders'
  const kt = await sell(s, KT, ids, 1, 'Credit');
  assert.equal(branchOf(kt), 4);

  await s.get('setScreenPlace', 'BH', '4321');
  assert.deepEqual(await seen(s), []);
  const bh = await sell(s, PM, ids, 5);
  // a correction goes to the branch of the entry it corrects
  assert.equal(branchOf(await s.get('reverse', 'sales', qr, 'typed wrong')), 2);
  const moves = db
    .prepare('SELECT sum(qty_delta) FROM stock_moves WHERE branch_id = ? AND product_id = ?')
    .pluck();
  assert.equal(moves.get(2, ids[PM].product), 0);
  assert.equal(moves.get(3, ids[PM].product), -5);

  // Satellite Town keeps its own number and sees its own entry only
  await s.get('setScreenPlace', 'ST', '4321');
  assert.deepEqual(await seen(s), [first]);
  assert.equal(branchOf(await sell(s, PM, ids)), 4);
  assert.deepEqual(
    await seen(shop),
    await seen(s),
    'the screen nobody touched shows the same clinic',
  );
  assert.equal(branchOf(bh), 3);
  assert.equal(db.prepare('SELECT round(sum(debit - credit), 2) FROM ledger').pluck().get(), 0);
});

test("reports show every place's entries once, whichever place the screen works as", async (t) => {
  const { ids, open } = setUp(t);
  const s = open('laptop');
  await s.signIn();
  await s.get('setScreenPlace', 'QR', '4321');
  await sell(s, PM, ids, 3); // 300
  await s.get('setScreenPlace', 'BH', '4321');
  await sell(s, PM, ids, 5); // 500
  const range = { from: today, to: today };
  for (const code of ['KT', 'ST', 'QR', 'BH']) {
    await s.get('setScreenPlace', code, '4321');
    const both = await s.get('combined', { ...range, business: PM });
    assert.deepEqual(
      Object.fromEntries(both.branches.map((b) => [b.name, b.summary.revenue])),
      { 'Satellite Town': 100, 'Queens Road': 300, Bhalwal: 500 },
      code,
    );
    assert.equal(both.total.summary.revenue, 900);
    const kt = await s.get('combined', { ...range, business: KT });
    assert.deepEqual(
      kt.branches.map((b) => [b.name, b.summary.revenue]),
      [['Khosa Traders', 7000]],
    );
    assert.equal((await s.get('combined', range)).total.summary.revenue, 7900);

    const scoped = async (business, branch) =>
      (await s.get('scopeState', { business, scope: { branch } })).sales
        .filter((r) => !business || r.business === business)
        .reduce((a, r) => a + r.total, 0);
    assert.equal(await scoped(PM, ''), 900, code);
    assert.equal(await scoped(PM, 'ST'), 100);
    assert.equal(await scoped(PM, 'QR'), 300);
    assert.equal(await scoped(PM, 'BH'), 500);
    assert.equal(await scoped(KT, ''), 7000);
    assert.equal(await scoped('', ''), 7900);
    const rep = await s.get('ownerReport', { cur: range, prev: 'before', scope: { branch: '' } });
    assert.ok(rep, code);
    const tb = await s.get('trialBalance', { business: PM, to: today, scope: { branch: 'QR' } });
    assert.ok(JSON.stringify(tb).includes('300'), 'trial balance of Queens Road');
  }
  // a login of one clinic does not see the others
  await s.get('setScreenPlace', 'QR', '4321');
  await s.signIn(PM, { branches: ['QR'] });
  const own = await s.get('combined', { ...range, business: PM });
  assert.deepEqual(
    own.branches.map((b) => b.name),
    ['Queens Road'],
  );
});

test('each clinic counts its own drawer and closes its own day', async (t) => {
  const { db, ids, open } = setUp(t);
  const s = open('laptop');
  await s.signIn();
  await s.get('setScreenPlace', 'QR', '4321');
  await sell(s, PM, ids, 3);
  await s.get('setWorkspace', 'counter');
  await s.get('cashCount', { counts: { Cash: 300 } });
  const count = db.prepare('SELECT branch_id, expected FROM cash_counts').get();
  assert.deepEqual(count, { branch_id: 2, expected: 300 });
  await s.get('closeDay', today);
  const again = sell(s, PM, ids, 1);
  await assert.rejects(again, /closed/i);
  await s.get('setWorkspace', 'office');
  await s.get('setScreenPlace', 'BH', '4321');
  await sell(s, PM, ids, 1); // Bhalwal's day is still open
});

test('a locked screen makes entries for its own place only, until the owner code unlocks it', async (t) => {
  const { db, ids, open } = setUp(t);
  const s = open('bhalwal'),
    other = open('shop');
  await s.signIn();
  await other.signIn();
  const old = db.prepare("SELECT id FROM sales WHERE business = 'pets_medic'").pluck().get();
  assert.equal((await s.get('state')).meta.lock, null);
  await s.get('setScreenPlace', 'BH', '4321', true);
  assert.equal((await s.get('state')).meta.lock.code, 'BH');
  assert.equal((await other.get('state')).meta.lock, null, 'the other screen is not locked');

  const mine = await sell(s, PM, ids, 2);
  assert.equal(db.prepare('SELECT branch_id FROM sales WHERE id = ?').pluck().get(mine), 3);
  const before = everything(db);
  const no = async (name, ...args) =>
    assert.match((await s.call(name, ...args)).error || '', /locked to Bhalwal/, name);
  await assert.rejects(sell(s, KT, ids), /locked to Bhalwal/);
  // the customer or item of the other company, with no company named
  await no('post', 'payment', { party_id: ids[KT].customer, direction: 'in', amount: 5 });
  await no('saveParty', { name: 'x', type: 'customer', business: KT });
  await no('reverse', 'sales', old, 'an entry of Satellite Town');
  await s.get('setWorkspace', 'office');
  await no('reverse', 'sales', old, 'an entry of Satellite Town');
  await no('approveStockReceipt', 1, {});
  await no('saveProduct', { id: ids[KT].product, code: 'V', name: 'x', business: KT });
  assert.equal(everything(db), before, 'nothing of it was saved');
  // the PC's other screens go on as before
  await sell(other, KT, ids);
  // its own entry can be put right
  await s.get('reverse', 'sales', mine, 'typed wrong');

  // a login of the other company cannot work here either
  await s.signIn(KT);
  await s.get('setWorkspace', 'counter');
  await no('cashCount', { counts: { Cash: 1 } });
  await no('post', 'sale', { business: KT, lines: [{ product_id: ids[KT].product, qty: 1 }] });

  await s.signIn();
  await s.get('setWorkspace', 'office');
  assert.match((await s.call('setScreenPlace', 'BH', '1111', false)).error, /Wrong owner code/);
  assert.equal((await s.get('state')).meta.lock.code, 'BH');
  await s.get('setScreenPlace', 'BH', '4321', false);
  const meta = (await s.get('state')).meta;
  assert.equal(meta.lock, null);
  assert.equal(meta.branch, 'Bhalwal', 'unlocked, it still works as the same place');
  await sell(s, KT, ids);
  assert.equal(db.prepare('SELECT round(sum(debit - credit), 2) FROM ledger').pluck().get(), 0);
});
