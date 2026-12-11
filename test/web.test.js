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

function startServer() {
  const proc = spawn(
    process.execPath,
    [path.join(__dirname, '..', 'src', 'web', 'server.js'), '--demo', '--port', String(PORT)],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('server did not start: ' + out)), 20000);
    proc.stdout.on('data', (d) => {
      out += d;
      if (out.includes('Open:')) {
        clearTimeout(timer);
        resolve(proc);
      }
    });
    proc.stderr.on('data', (d) => (out += d));
    proc.on('exit', () => reject(new Error('server stopped: ' + out)));
  });
}

// A browser: keeps its own cookies.
function browser() {
  let cookie = '';
  return async (name, ...args) => {
    const r = await fetch(`${BASE}/web/ipc`, {
      method: 'POST',
      headers: { 'x-pm-web': '1', 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name, args }),
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return r.json();
  };
}

test('the app runs in a browser: pages, safety, sessions, downloads, printing', async (t) => {
  const proc = await startServer();
  t.after(() => proc.kill());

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

  // The books are there.
  const a = browser();
  const st = await a('state');
  assert.equal(st.ok, true);
  assert.ok(st.data && typeof st.data === 'object');

  // Each browser has its own Admin login.
  const b = browser();
  assert.equal((await a('unlock', '1234')).ok, true);
  const asAdmin = await a('trialBalance', { asOf: '2026-12-31' });
  assert.equal(asAdmin.ok, true, asAdmin.error);
  const other = await b('trialBalance', { asOf: '2026-12-31' });
  assert.equal(other.ok, false, 'the second browser is not logged in');
  const branch = { business: 'pets_medic', name: 'Pets Medic 1', code: 'AH-39899' };
  assert.match((await b('createBranch', branch)).error, /Owner PIN required/);
  const added = await a('createBranch', branch);
  assert.equal(added.ok, true, added.error);
  assert.deepEqual(
    (await a('state')).data.meta.branches.find((row) => row.code === 'AH-39899'),
    added.data,
  );
  const newBranch = { ...branch, name: 'Renamed clinic', code: 'AH-42' };
  assert.match((await b('updateBranch', added.data.id, newBranch)).error, /Owner PIN required/);
  const edited = await a('updateBranch', added.data.id, newBranch);
  assert.equal(edited.ok, true, edited.error);
  assert.equal(edited.data.name, newBranch.name);
  assert.match((await b('deleteBranch', edited.data.id)).error, /Owner PIN required/);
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
  const file = await fetch(BASE + saved.web.downloads[0].url);
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition'), /^attachment/);
  assert.ok((await file.arrayBuffer()).byteLength > 1000);

  // A printout comes back as a page for the browser to print.
  const printed = await a(
    'printDoc',
    '<!doctype html><html><head></head><body><h1>Print me</h1></body></html>',
  );
  assert.equal(printed.ok, true, printed.error);
  assert.equal(printed.web.prints.length, 1);
  assert.match(await (await fetch(BASE + printed.web.prints[0])).text(), /Print me/);
});
