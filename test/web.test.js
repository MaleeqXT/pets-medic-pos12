// The web version (src/web/server.js), started as people start it, on practice books (--demo).
// Checks: the page opens with its bridge; only the screens are served, never the back-end code;
// other web sites and wrong addresses are refused; each browser has its own Admin login; a file
// the app saves comes back as a download; a print comes back as a page for the browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const vm = require('node:vm');
const os = require('node:os');

const access = require('../src/main/access');
const { defaultRoles } = require('../src/access/permissions.json');

const PORT = 5197;
const BASE = `http://127.0.0.1:${PORT}`;

async function startServer(t, env = {}) {
  const sessions = new Map(); // token -> the account as Laravel describes it
  const requests = []; // user-management calls that reached Laravel
  const laravel = http.createServer((req, res) => {
    const token = (req.headers.cookie || '').split('=')[1];
    const account = sessions.get(token);
    if (!account) return res.writeHead(401).end();
    if (req.url === '/logout' && req.method === 'POST' && req.headers['x-csrf-token'] === token) {
      sessions.delete(token);
      return res.writeHead(204).end();
    }
    if (req.url === '/pos/riders')
      return res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          riders: [...sessions.values()]
            .filter((a) => a.role === 'Delivery boy')
            .map((a) => ({ key: a.posKey, name: a.name, username: a.username })),
        }),
      );
    if (req.url !== '/pos/session') {
      const ok =
        req.headers['x-csrf-token'] === token && account.permissions.includes('users.view');
      requests.push(`${req.method} ${req.url}`);
      const answer = ok
        ? { name: 'New person', username: 'new' }
        : { message: 'Not for this role.' };
      return res
        .writeHead(ok ? 200 : 403, { 'content-type': 'application/json' })
        .end(JSON.stringify(answer));
    }
    return res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ...account, csrfToken: token }));
  });
  await new Promise((resolve) => laravel.listen(0, '127.0.0.1', resolve));
  t.after(() => laravel.close());
  const proc = spawn(
    process.execPath,
    [path.join(__dirname, '..', 'src', 'web', 'server.js'), '--demo', '--port', String(PORT)],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        POS_LARAVEL_URL: `http://127.0.0.1:${laravel.address().port}`,
        POS_SESSION_COOKIE: 'pets_medic_laravel_session',
        ...env,
      },
    },
  );
  t.after(() => proc.kill());
  await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('server did not start: ' + out)), 20000);
    proc.stdout.on('data', (d) => {
      out += d;
      if (out.includes('Open:')) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.stderr.on('data', (d) => (out += d));
    proc.on('exit', () => reject(new Error('server stopped: ' + out)));
  });
  return { sessions, requests };
}

const ADMIN = {
  posUserId: 2,
  name: 'Owner',
  username: 'admin',
  role: 'Admin',
  permissions: access.ALL,
  branches: ['*'],
  business: null,
};
const CASHIER = {
  posUserId: null,
  posKey: '0b0f7a0e-6f0e-4c1c-9b53-3f1f4a1d2c3b',
  name: 'Test cashier',
  username: 'till',
  role: 'Cashier',
  permissions: defaultRoles.Cashier.permissions,
  business: 'pets_medic',
};

// A browser: keeps its own cookies.
function browser(initialCookie = '') {
  let cookie = initialCookie;
  let laravelCookie = '';
  const call = async (name, ...args) => {
    const r = await fetch(`${BASE}/web/ipc`, {
      method: 'POST',
      headers: { 'x-pm-web': '1', 'content-type': 'application/json', cookie: call.cookie() },
      body: JSON.stringify({ name, args }),
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return r.json();
  };
  call.cookie = () => [cookie, laravelCookie].filter(Boolean).join('; ');
  call.authenticate = (token) => {
    laravelCookie = `pets_medic_laravel_session=${token}`;
  };
  return call;
}

test('the app runs in a browser: pages, sign-in, workspaces and downloads', async (t) => {
  const { sessions, requests } = await startServer(t);

  // The address opens the app, and the page carries the web bridge.
  const home = await fetch(`${BASE}/`, { redirect: 'manual' });
  assert.equal(home.status, 302);
  assert.equal(home.headers.get('location'), '/src/renderer/index.html');
  // the app icon on a phone or desktop opens the address itself
  const icon = await fetch(new URL('/pos-auth/app.webmanifest', home.url));
  assert.equal(icon.headers.get('content-type'), 'application/manifest+json');
  const app = await icon.json();
  assert.deepEqual([app.start_url, app.display], ['/', 'standalone']);
  for (const i of app.icons) assert.equal((await fetch(new URL(i.src, home.url))).status, 200);
  assert.equal((await fetch(new URL('/pos-auth/login.js', home.url))).status, 404);
  const page = await (await fetch(`${BASE}/src/renderer/index.html`)).text();
  assert.match(page, /<script src="web-bridge.js"><\/script>/);
  for (const lib of [
    '/node_modules/xlsx/dist/xlsx.full.min.js',
    '/src/renderer/core.js',
    '/src/letterhead.js',
    '/src/renderer/styles/responsive.css',
  ])
    assert.equal((await fetch(BASE + lib)).status, 200, lib);

  // Never the back-end code or the database.
  for (const p of [
    '/src/db/connection.js',
    '/src/web/server.js',
    '/package.json',
    '/src/../package.json',
    '/src/main/ipc.js',
  ])
    assert.equal((await fetch(BASE + p)).status, 404, p);

  // Posts from another web site, or without the app's header, are refused.
  const evil = await fetch(`${BASE}/web/ipc`, {
    method: 'POST',
    headers: {
      'x-pm-web': '1',
      'content-type': 'application/json',
      origin: 'https://evil.example',
    },
    body: JSON.stringify({ name: 'state', args: [] }),
  });
  assert.equal(evil.status, 403);
  const plain = await fetch(`${BASE}/web/ipc`, {
    method: 'POST',
    body: JSON.stringify({ name: 'state', args: [] }),
  });
  assert.equal(plain.status, 403);
  // A page reached under another host name (DNS rebinding) is refused.
  const rebind = await new Promise((resolve, reject) =>
    http
      .get(
        {
          host: '127.0.0.1',
          port: PORT,
          path: '/web/health',
          headers: { host: `evil.example:${PORT}` },
        },
        (r) => {
          r.resume();
          resolve(r.statusCode);
        },
      )
      .on('error', reject),
  );
  assert.equal(rebind, 421);

  const a = browser();
  const b = browser();
  assert.equal((await a('authStatus')).data.signedIn, false);
  const beforeLogin = a.cookie();
  assert.match(beforeLogin, new RegExp(`^pmsid_${PORT}=`));
  assert.equal((await a('state')).code, 'AUTH_REQUIRED');
  assert.equal((await a('signIn', null, '1234')).ok, false);
  sessions.set('admin-test-session', ADMIN);
  a.authenticate('admin-test-session');
  const login = await a('authStatus');
  // signing in opens the POS for everyone; the dashboard is one press away for those who may use it
  assert.deepEqual([login.data.workspace, login.data.canManage], ['counter', true]);
  assert.equal((await a('setWorkspace', 'office')).data.workspace, 'office');
  assert.equal((await a('authStatus')).data.workspace, 'office'); // a page reload stays there
  assert.notEqual(a.cookie(), beforeLogin);
  assert.equal((await browser(beforeLogin)('state')).code, 'AUTH_REQUIRED');
  const st = await a('state');
  assert.equal(st.outOfDate, false); // started after the last code change: no restart notice
  // Excel products need no cut-off date: the opening stock is dated today and the preview says so
  const sheet = [
    { code: 'XL1', name: 'From Excel', business: 'PM', opening_stock: 4, cost: 10, sale_price: 20 },
  ];
  const preview = await a('importProducts', sheet, { dryRun: true });
  assert.equal(preview.ok, true, preview.error);
  assert.equal(preview.data.opened, 1);
  assert.match(preview.data.warnings[0].msg, /No cut-off date/);
  assert.equal(st.ok, true);
  assert.ok(st.data && typeof st.data === 'object');

  // Each browser has its own Admin login.
  const asAdmin = await a('trialBalance', { asOf: '2026-12-31' });
  assert.equal(asAdmin.ok, true, asAdmin.error);
  const other = await b('trialBalance', { asOf: '2026-12-31' });
  assert.equal(other.ok, false, 'the second browser is not logged in');
  const branch = { business: 'pets_medic', name: 'Pets Medic 1', code: 'AH-39899' };
  assert.equal((await b('createBranch', branch)).code, 'AUTH_REQUIRED');
  const added = await a('createBranch', branch);
  assert.equal(added.ok, true, added.error);
  assert.deepEqual(
    (await a('state')).data.meta.branches.find((row) => row.code === 'AH-39899'),
    added.data,
  );
  const newBranch = { ...branch, name: 'Renamed clinic', code: 'AH-42' };
  assert.equal((await b('updateBranch', added.data.id, newBranch)).code, 'AUTH_REQUIRED');
  const edited = await a('updateBranch', added.data.id, newBranch);
  assert.equal(edited.ok, true, edited.error);
  assert.equal(edited.data.name, newBranch.name);
  assert.equal((await b('deleteBranch', edited.data.id)).code, 'AUTH_REQUIRED');
  assert.equal((await a('deleteBranch', edited.data.id)).ok, true);
  assert.equal(
    (await a('state')).data.meta.branches.some((row) => row.id === edited.data.id),
    false,
  );

  // A file the app saves comes back as a download.
  const saved = await a('exportBranchFile', {});
  assert.equal(saved.ok, true, saved.error);
  assert.equal(saved.web.downloads.length, 1);
  assert.match(saved.web.downloads[0].name, /\.xlsx$/);
  const downloadUrl = BASE + saved.web.downloads[0].url;
  assert.equal((await fetch(downloadUrl)).status, 404);
  const file = await fetch(downloadUrl, { headers: { cookie: a.cookie() } });
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition'), /^attachment/);
  const workbook = require('xlsx').read(await file.arrayBuffer(), { type: 'array' });
  assert.ok(workbook.SheetNames.length > 0);

  assert.equal((await a('setWorkspace', 'counter')).data.workspace, 'counter');
  assert.equal((await a('state')).ok, true);
  assert.equal((await a('trialBalance', {})).ok, false);
  assert.equal((await a('setWorkspace', 'office')).data.workspace, 'office');

  // A cashier account: its own screens only, and no cost figures.
  sessions.set('cashier-test-session', CASHIER);
  b.authenticate('cashier-test-session');
  const till = (await b('authStatus')).data;
  assert.equal(till.workspace, 'counter');
  assert.deepEqual(till.permissions, CASHIER.permissions);
  assert.deepEqual(till.account, { name: 'Test cashier', username: 'till', role: 'Cashier' });
  assert.equal((await b('setWorkspace', 'office')).ok, false);
  for (const [name, ...args] of [
    ['trialBalance', {}],
    ['exportBranchFile', {}],
    ['saveProduct', {}],
    ['post', 'purchase', {}],
  ])
    assert.equal((await b(name, ...args)).code, 'FORBIDDEN', name);
  const counterState = (await b('state')).data;
  assert.equal(counterState.meta.office, false);
  assert.equal(counterState.staff.length, 0);
  const spent = await b('post', 'expense', {
    business: 'pets_medic',
    category: 'Tea',
    amount: 50,
    payment_method: 'JazzCash', // the practice books start with no cash in the drawer
    note: 'guests',
  });
  assert.equal(spent.ok, true, spent.error);
  const done = (await a('activity', {})).data;
  assert.ok(
    done.some((r) => r.who === 'Test cashier' && /^Expense/.test(r.action)),
    'saved under the name',
  );

  // User management goes to Laravel as the person signed in; its refusal is passed on.
  assert.equal((await b('userAccess', 'list')).error, 'Not for this role.');
  assert.equal((await a('userAccess', 'createUser', null, { name: 'New person' })).ok, true);
  assert.equal((await a('userAccess', 'deleteUser', 7)).ok, true);
  assert.equal((await a('userAccess', 'deleteUser', '../../logout')).ok, false);
  assert.equal((await a('userAccess', 'constructor')).ok, false);
  assert.deepEqual(requests, ['GET /pos/access', 'POST /pos/users', 'DELETE /pos/users/7']);
  assert.ok(
    (await a('activity', {})).data.some((r) => r.action === 'User deleted' && r.who === 'Owner'),
  );

  // A role changed in the app counts from the next request; someone who only manages users sees no books.
  sessions.set('cashier-test-session', { ...CASHIER, role: 'HR', permissions: ['users.view'] });
  await a('userAccess', 'updateUser', 7, { name: 'Test cashier' });
  assert.equal((await b('post', 'expense', {})).code, 'FORBIDDEN');
  const hr = (await b('state')).data;
  assert.deepEqual([hr.meta.workspace, hr.meta.office], ['office', false]);
  assert.ok(hr.products.every((p) => p.avgCost === undefined));
  sessions.set('cashier-test-session', { ...CASHIER, permissions: [] });
  await a('userAccess', 'updateUser', 7, { name: 'Test cashier' });
  assert.equal((await b('state')).code, 'AUTH_REQUIRED');
  assert.match((await b('authStatus')).data.loginError, /no access/);
  assert.equal((await fetch(downloadUrl, { headers: { cookie: b.cookie() } })).status, 404);

  const oldCookie = a.cookie();
  assert.equal((await a('signOut')).ok, true);
  assert.equal((await a('state')).code, 'AUTH_REQUIRED');
  assert.equal((await browser(oldCookie)('state')).code, 'AUTH_REQUIRED');
  assert.equal((await fetch(downloadUrl, { headers: { cookie: oldCookie } })).status, 404);
});

// Owner, 2026-12-19: one branch's people do not see another branch; the Admin sees all, and the
// Admin ticks the branches anyone else (an accountant) may see. Checked on the server's answers.
test('each account sees only its own branch and the branches ticked for it', async (t) => {
  const { openDatabase, closeDatabase } = require('../src/db/connection');
  const branches = require('../src/db/branches');
  const transactions = require('../src/db/transactions');
  const books = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-seen-'));
  const DAY = '2026-12-01';
  const sell = (db, branch_id, amount) =>
    transactions.recordVoucher(
      db,
      { branch_id, user_id: 1, datetime: `${DAY} 10:00:00` },
      { kind: 'income', business: 'pets_medic', to_method: 'Cash', amount, note: 'x' },
    );
  const main = openDatabase(path.join(books, 'petsmedic.sqlite'));
  branches.setThisBranch(main, 1);
  sell(main, 1, 100);
  for (const [id, code, amount] of [
    [2, 'QR', 2000],
    [3, 'BH', 30000],
  ]) {
    const other = openDatabase(':memory:');
    branches.setThisBranch(other, id);
    sell(other, id, amount);
    branches.exportBranchFile(other, path.join(books, `${code}.pmbranch`));
    other.close();
    if (code === 'QR')
      branches.importBranchFile(
        main,
        { user_id: 1 },
        path.join(books, 'QR.pmbranch'),
        path.join(books, 'branches'),
      );
    else
      branches.importBranchFile(
        main,
        { user_id: 1 },
        path.join(books, 'BH.pmbranch'),
        path.join(books, 'branches'),
      );
  }
  closeDatabase(main);

  const { sessions } = await startServer(t, { PM_PRACTICE_DIR: books });
  t.after(() => fs.rmSync(books, { recursive: true, force: true, maxRetries: 20 })); // server stopped first
  const range = { from: DAY, to: DAY, business: 'pets_medic' };
  // every way the app shows other branches' figures
  const seen = async (who) => {
    const token = `seen-${Math.random()}`;
    sessions.set(token, who);
    const call = browser();
    call.authenticate(token);
    await call('authStatus');
    await call('setWorkspace', 'office');
    const ask = async (...args) => {
      const r = await call(...args);
      assert.equal(r.ok, true, `${args[0]}: ${r.error}`);
      return r.data;
    };
    const codes = (list, key = 'code') => [...new Set(list.map((x) => x[key]))].sort().join(' ');
    const group = await ask('combined', range);
    const cur = { from: DAY, to: DAY };
    return {
      group: codes(group.branches),
      notes: group.checks.map((c) => c.text).join(' '),
      report: codes((await ask('ownerReport', { cur })).branches.filter((b) => b.code !== 'KT')),
      asked: codes((await ask('ownerReport', { cur, branch: 'BH' })).sources, 'code'),
      dayEnd: codes(await ask('dayEnd', { day: DAY, business: 'pets_medic' }), 'src'),
      dayEndBH: codes(
        (await ask('dayEnd', { day: DAY, business: 'pets_medic', branch: 'BH' })).filter(
          (b) => !b.noBooks,
        ),
        'src',
      ),
      dayBook: codes(await ask('dayBook', { ...range, day: DAY }), 'src'),
      products: codes((await ask('groupProducts', range)).branches),
      files: codes((await ask('branchFiles')).files),
      recent: codes((await ask('branchFiles')).recent),
      entryBH: (await call('entry', { source: 'BH', src: 'BH', table: 'vouchers', id: 1 })).ok,
      editBH: (await call('updateBranch', 3, { name: 'Mine', code: 'BH' })).error || 'changed',
      meta: (await ask('state')).meta.seesBranches,
    };
  };
  const person = (extra) => ({
    posUserId: null,
    posKey: `0b0f7a0e-6f0e-4c1c-9b53-${String(Math.random()).slice(2, 14).padEnd(12, '0')}`,
    name: 'Accountant',
    username: 'acc',
    role: 'Accountant',
    business: 'pets_medic',
    permissions: access.ALL.filter((p) => p.startsWith('admin.')),
    ...extra,
  });

  const none = await seen(person({})); // nothing ticked (or an older sign-in service): own branch only
  for (const k of ['group', 'report', 'dayEnd', 'products']) assert.equal(none[k], 'ST', k);
  assert.equal(none.dayEndBH, '');
  assert.equal(none.files + none.recent, '');
  assert.equal(none.entryBH, false);
  assert.match(none.editBH, /do not have access/);
  assert.doesNotMatch(none.notes, /Queens|Bhalwal/);
  assert.ok(!/QR|BH/.test(none.dayBook + none.asked));
  assert.deepEqual(none.meta, ['ST']);

  const one = await seen(person({ branches: ['QR'] }));
  for (const k of ['group', 'report', 'dayEnd', 'products']) assert.equal(one[k], 'QR ST', k);
  assert.equal(one.files, 'QR');
  assert.ok(!/BH/.test(one.dayBook + one.asked + one.dayEndBH));

  for (const who of [person({ branches: ['*'] }), ADMIN]) {
    const all = await seen(who);
    for (const k of ['group', 'report', 'dayEnd', 'products']) assert.equal(all[k], 'BH QR ST', k);
    assert.equal(all.dayEndBH, 'BH');
    assert.equal(all.meta, null);
  }
});

test('signed-in users can open the browser printout', async (t) => {
  const { sessions } = await startServer(t);
  const a = browser();
  sessions.set('admin-print-session', ADMIN);
  a.authenticate('admin-print-session');
  await a('authStatus');
  await a('setWorkspace', 'office');

  // A printout comes back as a page for the browser to print.
  const printed = await a(
    'printDoc',
    '<!doctype html><html><head></head><body><h1>Print me</h1></body></html>',
  );
  assert.equal(printed.ok, true, printed.error);
  assert.equal(printed.web.prints.length, 1);
  assert.match(
    await (await fetch(BASE + printed.web.prints[0], { headers: { cookie: a.cookie() } })).text(),
    /Print me/,
  );

  const state = await a('state');
  const business = state.data.meta.counterBusiness || 'pets_medic';
  const created = await a('saveProduct', {
    code: 'PRINT-AUDIT',
    name: 'Receipt audit item',
    unit: 'PCS',
    business,
    sale_price: 125.5,
  });
  assert.equal(created.ok, true, created.error);
  assert.equal((await a('setWorkspace', 'counter')).data.workspace, 'counter');
  const sale = await a('post', 'sale', {
    business,
    payment_method: 'Cash',
    lines: [{ product_id: created.data, qty: 1 }],
  });
  assert.equal(sale.ok, true, sale.error);
  const receipt = await a('printReceipt', 'sales', sale.data);
  assert.equal(receipt.ok, true, receipt.error);
  assert.equal(receipt.web.prints.length, 1);
  const receiptPage = await fetch(BASE + receipt.web.prints[0], {
    headers: { cookie: a.cookie() },
  });
  assert.equal(receiptPage.status, 200);
  assert.match(await receiptPage.text(), /Receipt audit item/);

  const whatsapp = await a('openWhatsApp', '03000000000', 'POS test & reminder');
  assert.equal(whatsapp.ok, true, whatsapp.error);
  assert.deepEqual(whatsapp.web.opens, [
    'https://wa.me/923000000000?text=POS%20test%20%26%20reminder',
  ]);
});

test('the browser reserves a WhatsApp tab during the click and reports blocked pop-ups', async () => {
  const events = [];
  const url = 'https://wa.me/923000000000?text=POS%20test';
  const tab = {
    opener: {},
    location: { replace: (value) => events.push(value) },
    close: () => events.push('close'),
  };
  const window = {
    open: () => {
      events.push('open');
      return tab;
    },
  };
  let respond;
  let requests = 0;
  const response = new Promise((resolve) => {
    respond = resolve;
  });
  window.addEventListener = () => {};
  const document = {
    documentElement: { classList: { add() {} } },
    head: { append() {} },
    createElement: () => ({}),
  };
  const fetch = () => {
    requests++;
    return response;
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '../src/renderer/web-bridge.js'), 'utf8'),
    { window, document, fetch },
  );
  const result = window.db.openWhatsApp('03000000000', 'POS test');
  assert.deepEqual(events, ['open']);
  assert.equal(tab.opener, null);
  respond({ json: async () => ({ ok: true, web: { opens: [url] } }) });
  assert.equal((await result).ok, true);
  assert.deepEqual(events, ['open', url]);
  window.open = () => null;
  assert.match((await window.db.openWhatsApp('03000000000', 'POS test')).error, /Allow pop-ups/);
  assert.equal(requests, 1);
});

test('an invoice goes to a delivery boy, who sees only his own page', async (t) => {
  const { sessions } = await startServer(t);
  const rider = (n) => ({
    posUserId: null,
    posKey: `0b0f7a0e-6f0e-4c1c-9b53-${String(n).repeat(12)}`,
    name: `Rider ${n}`,
    username: `rider${n}`,
    role: 'Delivery boy',
    permissions: defaultRoles['Delivery boy'].permissions,
    business: 'khosa_traders',
  });
  const cashier = {
    ...rider(6),
    name: 'Cashier',
    username: 'cashier',
    role: 'Khosa Traders Cashier',
    permissions: ['counter.sale'],
  };
  const people = { boss: ADMIN, one: rider(7), two: rider(8), till: cashier };
  const as = {};
  for (const [token, account] of Object.entries(people)) {
    sessions.set(token, account);
    as[token] = browser();
    as[token].authenticate(token);
  }
  assert.equal((await as.one('authStatus')).data.rider, true);
  assert.equal((await as.boss('authStatus')).data.rider, false);
  const need = async (r) => {
    const x = await r;
    assert.ok(x.ok, x.error);
    return x.data;
  };

  await need(as.boss('setWorkspace', 'office'));
  const id = (x) => Number(x?.id ?? x);
  const product = id(
    await need(
      as.boss('saveProduct', {
        code: 'DL1',
        name: 'Vaccine',
        unit: 'VIAL',
        sale_price: 900,
        business: 'khosa_traders',
      }),
    ),
  );
  const farm = id(
    await need(
      as.boss('saveParty', {
        type: 'customer',
        business: 'khosa_traders',
        name: 'Malik Farm',
        phone: '03001234567',
        whatsapp: '03001234567',
        address: 'Chak 40',
        farm_name: 'Malik',
      }),
    ),
  );
  await need(as.boss('setWorkspace', 'counter'));
  const since = (await need(as.boss('deliveryNews', null))).last;
  const sale = (delivery) =>
    as.boss('post', 'sale', {
      business: 'khosa_traders',
      customer_id: farm,
      payment_method: 'Credit',
      lines: [{ product_id: product, qty: 2 }],
      delivery,
    });
  const bills = async () => (await need(as.boss('state'))).sales.length;

  // refused as a whole: an account that is not a delivery boy
  const before = await bills();
  assert.match((await sale({ rider: 'somebody' })).error, /delivery boy/);
  assert.equal(await bills(), before);

  await need(sale({ rider: people.one.posKey, message: 'Keep cold' }));
  assert.equal(await bills(), before + 1);
  assert.equal((await need(as.two('myDeliveries'))).rows.length, 0);
  const [mine] = (await need(as.one('myDeliveries'))).rows;
  assert.deepEqual(
    [mine.customer, mine.address, mine.message, mine.items[0].qty],
    ['Malik Farm', 'Chak 40', 'Keep cold', 2],
  );

  for (const [name, ...args] of [
    ['state'],
    ['deliveries', {}],
    ['setWorkspace', 'counter'],
    ['creditCustomers', {}],
  ])
    assert.equal((await as.one(name, ...args)).ok, false, name);
  assert.equal((await as.two('deliveryStep', mine.id, 'packed')).ok, false);
  await need(as.one('deliveryStep', mine.id, 'packed'));
  await need(as.one('deliveryStep', mine.id, 'delivered'));
  const news = await need(as.boss('deliveryNews', since));
  assert.deepEqual(
    news.rows.map((r) => r.status),
    ['delivered', 'packed'],
  );
  // a cashier hears only of the orders they sent
  assert.deepEqual((await need(as.till('deliveryNews', since))).rows, []);
  await need(
    as.till('post', 'sale', {
      business: 'khosa_traders',
      customer_id: farm,
      payment_method: 'Credit',
      lines: [{ product_id: product, qty: 1 }],
      delivery: { rider: people.two.posKey },
    }),
  );
  const [second] = (await need(as.two('myDeliveries'))).rows;
  await need(as.two('deliveryStep', second.id, 'packed'));
  await need(as.two('deliveryStep', second.id, 'delivered'));
  const told = (await need(as.till('deliveryNews', since))).rows;
  assert.deepEqual(
    told.map((r) => [r.no === second.no, r.status]),
    [
      [true, 'delivered'],
      [true, 'packed'],
    ],
  );
  assert.equal((await need(as.boss('deliveryNews', since))).rows.length, 4);
  // phone notifications: the shop's key, and only a browser's own push service as address
  assert.match(await need(as.one('pushKey')), /^[\w-]{87}$/);
  assert.equal(
    (await as.one('pushSave', { endpoint: 'https://evil.example/x', keys: {} })).ok,
    false,
  );
});
