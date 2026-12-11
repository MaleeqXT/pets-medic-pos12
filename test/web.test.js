// The web version (src/web/server.js), started as people start it, on practice books (--demo).
// Checks: the page opens with its bridge; only the screens are served, never the back-end code;
// other web sites and wrong addresses are refused; each browser has its own Admin login; a file
// the app saves comes back as a download; a print comes back as a page for the browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const PORT = 5197;
const BASE = `http://127.0.0.1:${PORT}`;

async function startServer(t) {
  const sessions = new Map();
  const laravel = http.createServer((req, res) => {
    const token = (req.headers.cookie || '').split('=')[1];
    const id = sessions.get(token);
    if (!id) return res.writeHead(401).end();
    if (req.url === '/logout' && req.method === 'POST' && req.headers['x-csrf-token'] === token) {
      sessions.delete(token);
      return res.writeHead(204).end();
    }
    if (req.url !== '/pos/session') return res.writeHead(404).end();
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ posUserId: id, csrfToken: token }));
  });
  await new Promise((resolve) => laravel.listen(0, '127.0.0.1', resolve));
  t.after(() => laravel.close());
  const proc = spawn(
    process.execPath,
    [path.join(__dirname, '..', 'src', 'web', 'server.js'), '--demo', '--port', String(PORT)],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, POS_LARAVEL_URL: `http://127.0.0.1:${laravel.address().port}`, POS_SESSION_COOKIE: 'pets_medic_laravel_session' },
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
  return { sessions };
}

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
  call.authenticate = (token) => { laravelCookie = `pets_medic_laravel_session=${token}`; };
  return call;
}

test('the app runs in a browser: pages, sign-in, workspaces and downloads', async (t) => {
  const { sessions } = await startServer(t);

  // The address opens the app, and the page carries the web bridge.
  const home = await fetch(`${BASE}/`, { redirect: 'manual' });
  assert.equal(home.status, 302);
  assert.equal(home.headers.get('location'), '/src/renderer/index.html');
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
  sessions.set('admin-test-session', 2);
  a.authenticate('admin-test-session');
  const login = await a('authStatus');
  assert.equal(login.data.workspace, 'office');
  assert.notEqual(a.cookie(), beforeLogin);
  assert.equal((await browser(beforeLogin)('state')).code, 'AUTH_REQUIRED');
  const st = await a('state');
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
  assert.ok((await file.arrayBuffer()).byteLength > 1000);

  assert.equal((await a('setWorkspace', 'counter')).data.workspace, 'counter');
  assert.equal((await a('state')).ok, true);
  assert.equal((await a('trialBalance', {})).ok, false);
  assert.equal((await a('setWorkspace', 'office')).data.workspace, 'office');

  assert.equal((await a('saveStaff', { name: 'Test cashier', role: 'cashier', business: 'pets_medic', pin: '6789' })).ok, true);
  assert.equal((await a('setLogins', true)).ok, true);
  sessions.set('cashier-test-session', 3);
  b.authenticate('cashier-test-session');
  assert.equal((await b('authStatus')).data.workspace, 'counter');
  assert.equal((await b('setWorkspace', 'office')).ok, false);
  assert.equal((await b('trialBalance', {})).ok, false);
  assert.equal((await fetch(downloadUrl, { headers: { cookie: b.cookie() } })).status, 404);

  const oldCookie = a.cookie();
  assert.equal((await a('signOut')).ok, true);
  assert.equal((await a('state')).code, 'AUTH_REQUIRED');
  assert.equal((await browser(oldCookie)('state')).code, 'AUTH_REQUIRED');
  assert.equal((await fetch(downloadUrl, { headers: { cookie: oldCookie } })).status, 404);
});

test('signed-in users can open the browser printout', async (t) => {
  const { sessions } = await startServer(t);
  const a = browser();
  sessions.set('admin-print-session', 2);
  a.authenticate('admin-print-session');

  // A printout comes back as a page for the browser to print.
  const printed = await a(
    'printDoc',
    '<!doctype html><html><head></head><body><h1>Print me</h1></body></html>',
  );
  assert.equal(printed.ok, true, printed.error);
  assert.equal(printed.web.prints.length, 1);
  assert.match(await (await fetch(BASE + printed.web.prints[0], { headers: { cookie: a.cookie() } })).text(), /Print me/);
});
