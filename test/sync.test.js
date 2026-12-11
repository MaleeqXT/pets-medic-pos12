// Online sync, end to end (owner 2026-12-11: "run locally when no internet … when the internet is
// provided it should share all the data of the 3 branches in the admin panel … fast"). Three
// clinic PCs and the owner's PC talk to a real sync server on this computer. Checks: the Admin's
// group figures equal what each clinic entered; work done while offline arrives once, in full,
// when the internet comes back; reversals and price changes travel; a restored backup or a new
// app version makes the branch send everything again; wrong keys are refused; PINs never leave.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const sync = require('../src/db/sync');
const { createSyncServer } = require('../server/sync-server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-sync-'));
const D = '2026-12-10';
const PM = 'pets_medic';
const KEYS = {
  admin: 'admin-key-test',
  branches: { ST: 'st-key-test', QR: 'qr-key-test', BH: 'bh-key-test', 'AH-39899': 'ah-key-test' },
};

function branchPc(id, business = PM) {
  const db = openDatabase(':memory:');
  branches.setThisBranch(db, id);
  const product = Number(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, is_service, business) VALUES ('F1', 'Consultation', 'PCS', 500, 1, ?)",
      )
      .run(business).lastInsertRowid,
  );
  let n = 0;
  const sale = (amount) =>
    transactions.recordSale(
      db,
      { branch_id: id, user_id: 1, datetime: `${D} 10:${String(n++).padStart(2, '0')}:00` },
      {
        business,
        payment_method: 'Cash',
        paid: amount,
        lines: [
          { product_id: product, qty: 1, unit_price: amount, price_reason: 'fee of the day' },
        ],
      },
    );
  return { db, sale, product, state: null };
}

async function startServer(dataDir) {
  const server = createSyncServer({ dataDir, config: KEYS });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}
const stop = (s) =>
  new Promise((r) => {
    if (!s.server.listening) return r();
    s.server.closeAllConnections();
    s.server.close(() => r());
  });

async function push(pc, url, key) {
  const r = await sync.pushOnce({
    db: pc.db,
    server: url,
    key,
    state: pc.state,
    appVersion: 'test',
  });
  pc.state = r.state;
  return r;
}
const groupRevenue = (owner, dir) =>
  branches
    .combined(owner, dir, { from: D, to: D, business: PM })
    .branches.reduce((a, b) => a + (b.code === 'KT' ? 0 : b.summary.revenue), 0);
const salesIn = (file) => {
  const Database = require('better-sqlite3');
  const x = new Database(file, { readonly: true });
  try {
    return x.prepare('SELECT count(*) n FROM sales').get().n;
  } finally {
    x.close();
  }
};

test('three clinics sync to the Admin: live, offline catch-up, reversals, restarts, keys', async (t) => {
  const dataDir = path.join(tmp, 'server');
  const dir = path.join(tmp, 'owner-branches');
  let srv = await startServer(dataDir);
  t.after(() => stop(srv));
  const st = branchPc(1),
    qr = branchPc(2),
    bh = branchPc(3),
    owner = branchPc(4, 'khosa_traders');
  st.sale(1000);
  st.sale(500);
  qr.sale(2000);
  bh.sale(700);

  // First contact: each clinic sends everything.
  for (const [pc, key] of [
    [st, 'st-key-test'],
    [qr, 'qr-key-test'],
    [bh, 'bh-key-test'],
  ]) {
    const r = await push(pc, srv.url, key);
    assert.equal(r.reset, true);
    assert.ok(r.sent > 10);
  }
  // Nothing new: an empty send (the branch shows as online), nothing repeated.
  assert.equal((await push(st, srv.url, 'st-key-test')).sent, 0);

  let lines = await sync.pullOnce({ db: owner.db, dir, server: srv.url, key: 'admin-key-test' });
  assert.deepEqual(lines.map((l) => [l.code, l.rebuilt, !!l.error]).sort(), [
    ['BH', true, false],
    ['QR', true, false],
    ['ST', true, false],
  ]);
  assert.equal(groupRevenue(owner.db, dir), 1000 + 500 + 2000 + 700);
  const status = branches.fileStatus(dir);
  assert.equal(status.length, 3);
  assert.ok(status.every((s) => s.daysOld === 0));

  // A live copy is a normal branch file to the rest of the app.
  const info = branches.readInfo(path.join(dir, 'ST.sqlite'));
  assert.equal(info.code, 'ST');
  assert.equal(info.live, true);
  assert.equal(info.counts.sales, 2);

  // Internet off: the server is down, the clinic keeps working, the send waits.
  await stop(srv);
  st.sale(300);
  st.sale(200);
  await assert.rejects(push(st, srv.url, 'st-key-test'), (e) => e.offline === true);
  // Internet back (same server data, new address): everything waiting goes, once.
  srv = await startServer(dataDir);
  const back = await push(st, srv.url, 'st-key-test');
  assert.equal(back.reset, false);
  assert.ok(back.sent >= 2 && back.sent < 40, `sent ${back.sent}`);
  lines = await sync.pullOnce({ db: owner.db, dir, server: srv.url, key: 'admin-key-test' });
  assert.equal(
    lines.find((l) => l.code === 'ST').rebuilt,
    false,
    lines.find((l) => l.code === 'ST').rebuildReason,
  );
  assert.equal(salesIn(path.join(dir, 'ST.sqlite')), 4);
  assert.equal(groupRevenue(owner.db, dir), 1000 + 500 + 300 + 200 + 2000 + 700);
  // Pulling again brings nothing twice.
  lines = await sync.pullOnce({ db: owner.db, dir, server: srv.url, key: 'admin-key-test' });
  assert.ok(lines.every((l) => l.rows === 0));
  assert.equal(groupRevenue(owner.db, dir), 4700);

  // A reversal and a price change travel too.
  const first = qr.db.prepare('SELECT id FROM sales ORDER BY id LIMIT 1').get().id;
  transactions.reverse(
    qr.db,
    { branch_id: 2, user_id: 1, datetime: `${D} 15:00:00` },
    'sales',
    first,
    'wrong bill',
  );
  qr.db.prepare('UPDATE products SET sale_price = 650 WHERE id = ?').run(qr.product);
  await push(qr, srv.url, 'qr-key-test');
  await sync.pullOnce({ db: owner.db, dir, server: srv.url, key: 'admin-key-test' });
  assert.equal(groupRevenue(owner.db, dir), 4700 - 2000);
  const Database = require('better-sqlite3');
  const q = new Database(path.join(dir, 'QR.sqlite'), { readonly: true });
  assert.equal(
    q.prepare('SELECT sale_price FROM products WHERE id = ?').get(qr.product).sale_price,
    650,
  );
  q.close();

  // A restored backup at the clinic (the last row sent is not there any more): it sends
  // everything again and the Admin rebuilds that copy; totals stay right.
  bh.state.tables.sales.lastHash = 'not-this-one';
  const again = await push(bh, srv.url, 'bh-key-test');
  assert.equal(again.reset, true);
  lines = await sync.pullOnce({ db: owner.db, dir, server: srv.url, key: 'admin-key-test' });
  assert.equal(lines.find((l) => l.code === 'BH').rebuilt, true);
  assert.equal(groupRevenue(owner.db, dir), 2700);

  // A new app version that adds a table: the clinic starts over by itself.
  st.db.exec('CREATE TABLE sync_test_extra (id INTEGER PRIMARY KEY, x TEXT)');
  assert.equal((await push(st, srv.url, 'st-key-test')).reset, true);
  await sync.pullOnce({ db: owner.db, dir, server: srv.url, key: 'admin-key-test' });
  assert.equal(groupRevenue(owner.db, dir), 2700);

  // PINs never leave the clinic.
  const s = new Database(path.join(dir, 'ST.sqlite'), { readonly: true });
  assert.ok(s.prepare('SELECT count(*) n FROM users').get().n >= 1);
  assert.equal(s.prepare('SELECT count(*) n FROM users WHERE pin_hash IS NOT NULL').get().n, 0);
  s.close();

  // Keys: a wrong key, another branch's key, a branch key reading, plain http to the internet.
  await assert.rejects(push({ ...st, state: st.state }, srv.url, 'wrong'), (e) => e.status === 401);
  await assert.rejects(
    push({ ...st, state: st.state }, srv.url, 'qr-key-test'),
    (e) => e.status === 403,
  );
  await assert.rejects(
    sync.pullOnce({ db: owner.db, dir, server: srv.url, key: 'st-key-test' }),
    (e) => e.status === 401,
  );
  assert.throws(() => sync.checkServer('http://sync.example.com'), /https/);
  assert.equal(sync.checkServer('https://sync.example.com/'), 'https://sync.example.com');

  await stop(srv);
});

test('a branch file brought in by hand that is newer than the online copy is kept', async (t) => {
  const dataDir = path.join(tmp, 'server2');
  const dir = path.join(tmp, 'owner2');
  const srv = await startServer(dataDir);
  t.after(() => stop(srv));
  const st = branchPc(1),
    owner = branchPc(4, 'khosa_traders');
  st.sale(100);
  await push(st, srv.url, 'st-key-test');
  // later the clinic sends a file by USB with more in it
  await new Promise((r) => setTimeout(r, 20));
  st.sale(900);
  const file = path.join(tmp, 'ST_by_hand.pmbranch');
  branches.exportBranchFile(st.db, file, { appVersion: 'test' });
  branches.importBranchFile(owner.db, { user_id: 1 }, file, dir);
  const lines = await sync.pullOnce({ db: owner.db, dir, server: srv.url, key: 'admin-key-test' });
  assert.match(lines[0].note, /newer than the online copy/);
  assert.equal(groupRevenue(owner.db, dir), 1000);
  await stop(srv);
});

test('online sync accepts a branch code with a dash', async (t) => {
  const srv = await startServer(path.join(tmp, 'server-hyphenated'));
  t.after(() => stop(srv));
  const source = openDatabase(':memory:');
  const owner = openDatabase(':memory:');
  t.after(() => {
    source.close();
    owner.close();
  });
  const spec = { business: PM, name: 'Pets Medic 1', code: 'AH-39899' };
  const { id } = branches.createBranch(source, spec);
  branches.setThisBranch(source, id);
  branches.createBranch(owner, spec);
  await push({ db: source, state: null }, srv.url, KEYS.branches[spec.code]);

  const dir = path.join(tmp, 'owner-hyphenated');
  const [line] = await sync.pullOnce({ db: owner, dir, server: srv.url, key: KEYS.admin });
  assert.equal(line.error, undefined);
  assert.equal(line.code, spec.code);
  assert.deepEqual(
    branches.fileStatus(dir).map((entry) => entry.code),
    [spec.code],
  );
});
