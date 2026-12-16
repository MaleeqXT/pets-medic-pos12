// The online head office (owner 2026-12-16: "data of all branches saved in the dashboard, seen from
// my phone; if the net is down the work goes on, and as soon as it is back every entry goes to
// the dashboard"). Branch PCs keep their own books and send them to a real sync server; the head
// office keeps no books of its own, receives every branch (its own default branch number too),
// and its reports add up exactly what the branches entered. It refuses entries. The web server
// answers on the public https address only (through the proxy), never on any other name.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const sync = require('../src/db/sync');
const { ownerReport } = require('../src/db/ownerreport');
const { createSyncServer } = require('../server/sync-server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-ho-'));
const D = '2026-12-16';
const KEYS = {
  admin: 'admin-key-ho',
  branches: { ST: 'st-key-ho', QR: 'qr-key-ho', BH: 'bh-key-ho', KT: 'kt-key-ho' },
};

function branchPc(id, business = 'pets_medic') {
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
        lines: [{ product_id: product, qty: 1, unit_price: amount, price_reason: 'fee' }],
      },
    );
  return { db, sale, state: null };
}
async function startSync(dataDir) {
  const server = createSyncServer({ dataDir, config: KEYS });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}
const stopSync = (s) =>
  new Promise((r) => {
    if (!s.server.listening) return r();
    s.server.closeAllConnections();
    s.server.close(() => r());
  });
async function push(pc, url, key) {
  const r = await sync.pushOnce({ db: pc.db, server: url, key, state: pc.state, appVersion: 't' });
  pc.state = r.state;
  return r;
}
const pmRevenue = (db, dir) =>
  branches
    .combined(db, dir, { from: D, to: D, business: 'pets_medic' })
    .branches.reduce((a, b) => a + b.summary.revenue, 0);

test('the head office receives every branch, adds them up, and catches up after an outage', async (t) => {
  const dir = path.join(tmp, 'ho-branches');
  let srv = await startSync(path.join(tmp, 'server'));
  t.after(() => stopSync(srv));
  const st = branchPc(1),
    qr = branchPc(2),
    bh = branchPc(3),
    kt = branchPc(4, 'khosa_traders');
  st.sale(1000);
  qr.sale(2000);
  bh.sale(700);
  kt.sale(9000);
  for (const [pc, key] of [
    [st, 'st-key-ho'],
    [qr, 'qr-key-ho'],
    [bh, 'bh-key-ho'],
    [kt, 'kt-key-ho'],
  ])
    await push(pc, srv.url, key);

  // The head office: empty books, still numbered as branch 1 (Satellite Town) by default.
  const ho = openDatabase(':memory:');
  ho.prepare("INSERT INTO settings (key, value) VALUES ('head_office', '1')").run();
  assert.equal(branches.isHeadOffice(ho), true);
  const lines = await sync.pullOnce({ db: ho, dir, server: srv.url, key: 'admin-key-ho' });
  // Satellite Town is received too, although its number is the head office's own
  assert.deepEqual(lines.map((l) => l.code).sort(), ['BH', 'KT', 'QR', 'ST']);

  // its own (empty) books are never one of the branches
  const group = branches.combined(ho, dir, { from: D, to: D, business: 'pets_medic' });
  assert.equal(
    group.branches.some((b) => b.self),
    false,
  );
  assert.equal(pmRevenue(ho, dir), 3700);
  const rep = ownerReport(ho, dir, { cur: { from: D, to: D }, today: D });
  assert.deepEqual(
    rep.branches
      .filter((b) => b.ready)
      .map((b) => b.code)
      .sort(),
    ['BH', 'KT', 'QR', 'ST'],
  );
  const onlyST = ownerReport(ho, dir, { cur: { from: D, to: D }, today: D, branch: 'ST' });
  assert.equal(onlyST.branch, 'ST');
  assert.equal(onlyST.noBooks, false);

  // The net goes down: Satellite Town keeps selling, nothing is lost.
  await stopSync(srv);
  st.sale(400);
  st.sale(100);
  await assert.rejects(push(st, srv.url, 'st-key-ho'), (e) => e.offline === true);
  assert.equal(pmRevenue(ho, dir), 3700); // the dashboard shows what came in before

  // The net is back: the two bills arrive once, in full.
  srv = await startSync(path.join(tmp, 'server'));
  await push(st, srv.url, 'st-key-ho');
  await sync.pullOnce({ db: ho, dir, server: srv.url, key: 'admin-key-ho' });
  assert.equal(pmRevenue(ho, dir), 4200);
  await sync.pullOnce({ db: ho, dir, server: srv.url, key: 'admin-key-ho' });
  assert.equal(pmRevenue(ho, dir), 4200, 'nothing counted twice');

  // Day-end for all branches, or one (owner 2026-12-16): each branch from its own books.
  const drill = require('../src/db/drill');
  const de = drill.dayEnd(ho, dir, { day: D, business: 'pets_medic' });
  const by = Object.fromEntries(de.map((b) => [b.src, b]));
  assert.equal(by.ST.retail, 1500);
  assert.equal(by.QR.retail, 2000);
  assert.equal(by.BH.retail, 700);
  assert.equal(by.ST.sales.length, 3);
  assert.equal(by.ST.cash, 1500);
  assert.deepEqual(by.ST.payBy, { Cash: 1500 });
  assert.equal(
    de.reduce((x, b) => x + b.retail, 0),
    4200,
    'all branches = the group figure',
  );
  assert.equal(by.KT, undefined); // Khosa Traders is not one of the clinics
  // a branch whose books have not come in yet is still listed, empty
  const fresh = openDatabase(':memory:');
  const early = drill.dayEnd(fresh, path.join(tmp, 'nothing-here'), {
    day: D,
    business: 'pets_medic',
  });
  assert.deepEqual(
    early.map((b) => b.srcName),
    ['Satellite Town', 'Queens Road', 'Bhalwal'],
  );
  assert.deepEqual(
    early.map((b) => !!b.noBooks),
    [false, true, true],
  );
  assert.equal(drill.dayEnd(ho, dir, { day: D, business: 'khosa_traders' })[0].retail, 9000);
  const one = drill.dayEnd(ho, dir, { day: D, business: 'pets_medic', branch: 'QR' });
  assert.deepEqual(
    one.map((b) => [b.src, b.retail]),
    [['QR', 2000]],
  );

  // A normal branch PC still skips its own books when it receives.
  const owner = branchPc(4, 'khosa_traders');
  const own = await sync.pullOnce({
    db: owner.db,
    dir: path.join(tmp, 'kt-branches'),
    server: srv.url,
    key: 'admin-key-ho',
  });
  assert.equal(
    own.some((l) => l.code === 'KT'),
    false,
  );
});

test('the head office refuses entries: they are made on the branch PCs', () => {
  const ho = branchPc(1);
  ho.db.prepare("INSERT INTO settings (key, value) VALUES ('head_office', '1')").run();
  assert.throws(() => ho.sale(100), /online head office/);
  assert.equal(ho.db.prepare('SELECT count(*) n FROM sales').get().n, 0);
});

// ---- the web server on the public address, as Caddy hands requests to it ----
function request(port, { method = 'GET', url, host, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: url, headers: { host, ...headers } },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, data }));
      },
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('the online server answers on its https address only, with secure cookies', async (t) => {
  const PORT = 5198;
  const proc = spawn(
    process.execPath,
    [
      path.join(__dirname, '..', 'src', 'web', 'server.js'),
      '--demo',
      '--head-office',
      '--public',
      'https://pos.example.test',
      '--port',
      String(PORT),
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, POS_LARAVEL_URL: 'http://127.0.0.1:9' },
    },
  );
  t.after(() => proc.kill());
  const started = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('did not start: ' + out)), 20000);
    proc.stdout.on('data', (d) => {
      out += d;
      if (out.includes('Books:')) {
        clearTimeout(timer);
        resolve(out);
      }
    });
    proc.stderr.on('data', (d) => (out += d));
    proc.on('exit', () => reject(new Error('stopped: ' + out)));
  });
  assert.match(started, /Online: https:\/\/pos\.example\.test/);
  assert.match(started, /online head office/);

  const host = 'pos.example.test';
  assert.equal((await request(PORT, { url: '/web/health', host })).status, 200);
  assert.equal((await request(PORT, { url: '/web/health', host: 'evil.example' })).status, 421);

  const ipc = (origin) =>
    request(PORT, {
      method: 'POST',
      url: '/web/ipc',
      host,
      headers: { 'x-pm-web': '1', origin, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'authStatus', args: [] }),
    });
  const ok = await ipc('https://pos.example.test');
  assert.equal(ok.status, 200);
  assert.match(String(ok.headers['set-cookie']), /; Secure/);
  const login = JSON.parse(ok.data).data.loginUrl;
  assert.ok(login.startsWith('https://pos.example.test/login?'), login);
  assert.equal((await ipc('https://evil.example')).status, 403);
});

test('a wrong public address is refused at start', () => {
  const r = require('node:child_process').spawnSync(
    process.execPath,
    [
      path.join(__dirname, '..', 'src', 'web', 'server.js'),
      '--demo',
      '--public',
      'http://pos.example.test',
    ],
    { encoding: 'utf8', timeout: 20000 },
  );
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /must be an https/);
});
