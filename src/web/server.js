#!/usr/bin/env node
'use strict';
// Pets Medic POS in a web browser (Chrome, Edge, Firefox, Safari; desktop, tablet or phone).
//
// The desktop app is Electron: its screens are web pages (src/renderer) that reach the books
// only through Electron's main process (src/main/ipc.js). Opened straight from the folder in a
// browser they have no books, which is why "it does not open in the browser". This server is
// the main process for browsers: the same back-end code, the same database, served over HTTP.
// Each browser gets its own session (its own Admin login and counter person).
//
//   npm run web          the real books on this PC (the same file the desktop app uses)
//   npm run web:dev      a fresh practice database, thrown away on exit; restarts on code changes
//   npm run web:lan      also for phones and tablets on the same Wi-Fi (needs the access key)
//
//   node src/web/server.js [--port 5180] [--data <folder>] [--demo] [--lan] [--open]
//                          [--head-office] [--public https://your-domain]
//
//   --head-office   the online dashboard (owner, 2026-12-16): no books of its own, no counter;
//                   it receives every branch over online sync (Settings → Online server) and
//                   shows them in Reports, Day book and Branches & group. Entries are refused.
//   --public URL    the https address people open (e.g. https://pos.yourname.com). The server
//                   still listens on this computer only; Caddy (server/README.md) brings the
//                   internet to it. Also env POS_PUBLIC_URL.
//
// Safety: by default only this computer can connect. With --lan another device needs the
// access key in the link printed at start (kept in <data>/web-access-key.txt). Requests from
// other web sites are refused (custom header + same-origin check), so a page on the internet
// cannot post entries into the books through this PC.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const Module = require('node:module');
const { spawn } = require('node:child_process');
const { makeElectron } = require('./electron');
const context = require('./context');
const chromium = require('./chromium');
const laravelAuth = require('./laravel-auth');
const { makePush } = require('./push');

// ---------- options ----------
// The address people open from outside: https only (books must travel encrypted); plain http
// only for this computer, for testing.
function publicAddress(text) {
  const u = new URL(String(text));
  const local = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:'))
    throw new Error('--public must be an https:// address, e.g. https://pos.yourname.com');
  return { origin: u.origin, host: u.host, secure: u.protocol === 'https:' };
}
function parseArgs(argv) {
  const o = {
    port: Number(process.env.PORT) || 5180,
    data: null,
    demo: false,
    lan: false,
    open: false,
    headOffice: false,
    publicUrl: process.env.POS_PUBLIC_URL || null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') o.port = Number(argv[++i]);
    else if (a === '--data') o.data = argv[++i];
    else if (a === '--demo') o.demo = true;
    else if (a === '--lan') o.lan = true;
    else if (a === '--open') o.open = true;
    else if (a === '--head-office') o.headOffice = true;
    else if (a === '--public') o.publicUrl = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 20).join('\n'));
      process.exit(0);
    } else {
      console.error(`Unknown option ${a} (try --help)`);
      process.exit(1);
    }
  }
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) {
    console.error('--port needs a number such as 5180');
    process.exit(1);
  }
  if (o.publicUrl) {
    try {
      o.public = publicAddress(o.publicUrl);
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  }
  return o;
}
const opts = parseArgs(process.argv.slice(2));
const ROOT = path.join(__dirname, '..', '..');

// The desktop app keeps its books in %APPDATA%\Pets Medic POS (Electron's userData).
const defaultData = () =>
  process.env.APPDATA
    ? path.join(process.env.APPDATA, 'Pets Medic POS')
    : process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'Pets Medic POS')
      : path.join(os.homedir(), '.config', 'Pets Medic POS');
const userData = opts.demo
  ? process.env.PM_PRACTICE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'pm-web-demo-'))
  : path.resolve(opts.data || defaultData());
fs.mkdirSync(userData, { recursive: true });
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-web-work-'));

// ---------- the back end, with the web stand-in for Electron ----------
const listeners = new Set(); // open /web/events streams
const broadcast = (channel, data, session) => {
  const msg = `event: ${channel}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of session?.events || []) res.write(msg);
};
const web = makeElectron({ userData, workDir, broadcast });
const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  return request === 'electron' ? web.electron : originalLoad.call(this, request, ...rest);
};

const { openDatabase, closeDatabase } = require('../db/connection');
const { readMySqlConfig, startBranchMySql } = require('../db/branch-mysql');
const { startProductMySql } = require('../db/product-mysql');
const { startBooksMySql } = require('../db/books-mysql');
const { startBranchCopiesMySql } = require('../db/branchcopies-mysql');
const { registerIpc } = require('../main/ipc');
const autoBackup = require('../db/autobackup');

const safely = (fn) => {
  try {
    fn();
  } catch (err) {
    console.error('auto backup:', err.message);
  }
};
const dbPath = path.join(userData, 'petsmedic.sqlite');
const backupDir = path.join(userData, 'backups');
const db = openDatabase(dbPath, { backupDir });
// The head office is set by how it is started, so a branch PC can never become one by accident.
{
  const want = opts.headOffice ? '1' : '0';
  const has = db.prepare("SELECT value FROM settings WHERE key = 'head_office'").pluck().get();
  if ((has || '0') !== want)
    db.prepare(
      "INSERT INTO settings (key, value) VALUES ('head_office', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(want);
}
const branchMySql = opts.demo
  ? null
  : startBranchMySql(db, userData, opts.data ? null : path.join(ROOT, 'branch-mysql.json'));
const productMySql =
  opts.demo || opts.headOffice
    ? null
    : startProductMySql(db, userData, opts.data ? null : path.join(ROOT, 'branch-mysql.json'));
// Practice books are copied only when Laravel started this server (php artisan serve).
const projectConfig = path.join(ROOT, 'branch-mysql.json');
// The head office's own books are empty: copying them would wipe the rows of the branch with
// the same number. It copies every branch it receives instead (branchcopies-mysql.js).
const booksMySql = opts.headOffice
  ? null
  : opts.demo
    ? process.env.POS_LARAVEL_URL && process.env.PM_PRACTICE_DIR
      ? startBooksMySql(
          db,
          { ...readMySqlConfig(userData, projectConfig), laravelUrl: process.env.POS_LARAVEL_URL },
          { practice: dbPath },
        )
      : null
    : startBooksMySql(db, readMySqlConfig(userData, opts.data ? null : projectConfig) || {});
// Every branch this PC receives (online sync or a branch file) goes to MySQL too; on a branch PC
// its own code is skipped (its own books fill those rows). Practice books are left out.
const branchCopiesMySql = opts.demo
  ? null
  : startBranchCopiesMySql(
      path.join(userData, 'branches'),
      readMySqlConfig(userData, opts.data ? null : projectConfig) || {},
      {
        skip: () =>
          opts.headOffice
            ? null
            : (
                db
                  .prepare(
                    "SELECT code FROM branches WHERE id = coalesce((SELECT value FROM settings WHERE key = 'current_branch_id'), 1)",
                  )
                  .get() || {}
              ).code,
      },
    );
safely(() => autoBackup.onOpen(db, backupDir));
const hourly = setInterval(() => safely(() => autoBackup.onTimer(db, backupDir)), 60 * 60 * 1000);
require('../main/preload'); // the list of actions the screens may call (window.db)
const api = web.exposed.db;

// The browser always gets the screens as they are on disk, but this program keeps the back-end
// code it started with. When that code has changed since, the screens ask for a restart.
const startedAt = Date.now();
const ownCode = path.join(ROOT, 'src') + path.sep;
const outOfDate = () =>
  Object.keys(require.cache).some((file) => {
    if (!file.startsWith(ownCode)) return false;
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    return !stat || stat.mtimeMs > startedAt;
  });

// ---------- sessions: one per browser ----------
const shared = {}; // one sync service for all sessions
// notifications on phones (deliveries); the online dashboard makes no entries, so it sends none
if (!opts.headOffice)
  safely(() => {
    shared.push = makePush(path.join(path.dirname(dbPath), 'push.json'), {
      site: opts.public?.secure ? opts.public.origin : null,
    });
  });
const sessions = new Map();
const newId = () => crypto.randomBytes(18).toString('base64url');
// Practice and real books can run on the same hostname. Cookies are shared across ports.
const sessionCookieName = `pmsid_${opts.port}`;
const screenCookieName = `pmscreen_${opts.port}`; // what this browser works as (src/db/screens.js)
const sessionCookie = (id) => ({
  'set-cookie': `${sessionCookieName}=${id}; Path=/; HttpOnly; SameSite=Strict${opts.public?.secure ? '; Secure' : ''}`,
});
const idleLimit = 12 * 60 * 60 * 1000;
function newSession() {
  const session = { id: newId(), last: Date.now(), uploads: new Map(), events: new Set() };
  session.handlers = web.registerSession(() => {
    session.auth = registerIpc(db, {
      dbPath,
      backupDir,
      shared,
      branchMySql,
      productMySql,
      useLaravelLogin: true,
      accessApi: (method, route, body) => {
        // Laravel would read the real books and write to real customers
        if (opts.demo && route.startsWith('/pos/whatsapp/'))
          throw new Error('The WhatsApp autobot does not run in the practice books.');
        return laravelAuth.request(context.current().identity, method, route, body);
      },
      // create = the screen is being given a place: from now on this browser has a name of its own
      screenId: (create) => {
        const { session: s } = context.current() || {};
        if (s && !s.screen && create) s.screen = newId();
        return s?.screen || null;
      },
      restartApp: () => restartSelf(),
    });
  });
  sessions.set(session.id, session);
  return session;
}
function endSessionId(session) {
  sessions.delete(session.id);
  for (const stream of session.events) stream.end();
  session.events.clear();
  session.uploads.clear();
}
function rotateSessionId(session) {
  endSessionId(session);
  session.id = newId();
  sessions.set(session.id, session);
  return sessionCookie(session.id);
}
setInterval(
  () => {
    for (const session of sessions.values())
      if (Date.now() - session.last >= idleLimit) endSessionId(session);
  },
  10 * 60 * 1000,
).unref();

// ---------- access ----------
const keyFile = path.join(userData, 'web-access-key.txt');
const accessKey = opts.lan
  ? fs.existsSync(keyFile)
    ? fs.readFileSync(keyFile, 'utf8').trim()
    : (() => {
        const k = crypto.randomBytes(9).toString('base64url');
        fs.writeFileSync(keyFile, k + '\n', { mode: 0o600 });
        return k;
      })()
  : null;
const lanAddresses = () =>
  Object.values(os.networkInterfaces())
    .flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => n.address);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const cookies = (req) =>
  Object.fromEntries(
    String(req.headers.cookie || '')
      .split(';')
      .map((c) => c.trim().split('='))
      .filter((p) => p.length === 2),
  );
const isLoopback = (req) =>
  ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
function hostOk(req) {
  if (opts.public && String(req.headers.host || '').toLowerCase() === opts.public.host) return true;
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  return LOCAL_HOSTS.has(host) || (opts.lan && lanAddresses().includes(host));
}
const sameKey = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const allowed = (req) => isLoopback(req) || (opts.lan && sameKey(cookies(req).pmkey, accessKey));
// Posts must come from our own page: a custom header (other sites cannot send it without asking
// first) and, when the browser says where it comes from, this same address.
const ownPage = (req) =>
  req.headers['x-pm-web'] === '1' &&
  (!req.headers.origin ||
    req.headers.origin === `http://${req.headers.host}` ||
    (!!opts.public && req.headers.origin === opts.public.origin));

// ---------- files the browser may load ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
// Only the screens and the libraries they load; never the back-end code or the books.
const PUBLIC = [
  /^\/src\/renderer\//,
  /^\/src\/assets\//,
  /^\/src\/[a-z-]+\.js$/,
  /^\/pos-auth\/app[\w-]*\.(webmanifest|png)$/, // the shortcut on a phone or desktop
  /^\/node_modules\/(xlsx|jspdf|jspdf-autotable)\/dist\//,
];
function sendStatic(req, res, url) {
  if (!PUBLIC.some((re) => re.test(url))) return notFound(res);
  const file = path.join(ROOT, url.startsWith('/pos-auth/') ? 'public' : '', url);
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
    return notFound(res);
  // The browser keeps its copy and asks "still this one?" each time (no-cache + ETag): a changed
  // screen file has a new size or time, so it is sent again at once; an unchanged one costs a
  // "304 Not Modified" instead of the whole file (the logos alone are 4 MB). Text is sent gzipped.
  const st = fs.statSync(file);
  const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = {
    'content-type': type,
    'cache-control': 'no-cache',
    etag,
    'last-modified': st.mtime.toUTCString(),
    vary: 'accept-encoding',
    'x-content-type-options': 'nosniff',
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  const text = /^(text\/|application\/json|image\/svg)/.test(type);
  if (text && st.size > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    let z = zipped.get(file);
    if (!z || z.etag !== etag) {
      z = { etag, body: zlib.gzipSync(fs.readFileSync(file)) };
      zipped.set(file, z);
    }
    res.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': z.body.length });
    return res.end(req.method === 'HEAD' ? undefined : z.body);
  }
  res.writeHead(200, { ...headers, 'content-length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}
const zipped = new Map(); // file → { etag, body } (gzipped once per version of the file)
function notFound(res) {
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found');
}
const json = (res, code, value, headers = {}) => {
  res.writeHead(code, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(value));
};
async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Too large'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
// A relative path from the browser, made safe to use under a folder.
const safeRel = (rel) =>
  String(rel || '')
    .split(/[\\/]+/)
    .filter((p) => p && p !== '.' && p !== '..')
    .map((p) => p.replace(/[<>:"|?*\x00-\x1f]/g, '_'))
    .join(path.sep);

// ---------- the server ----------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const route = decodeURIComponent(url.pathname);
    if (!hostOk(req))
      return json(res, 421, {
        error:
          'Open the app at ' + (opts.public ? opts.public.origin : 'http://localhost:' + opts.port),
      });

    // A phone or tablet opens the link with ?key=…: remember it in a cookie.
    if (
      opts.lan &&
      url.searchParams.get('key') &&
      sameKey(url.searchParams.get('key'), accessKey)
    ) {
      res.writeHead(302, {
        'set-cookie': `pmkey=${accessKey}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`,
        location: '/src/renderer/index.html',
      });
      return res.end();
    }
    if (!allowed(req)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end(
        'This Pets Medic POS needs its access key: open the link shown on the PC that runs it.',
      );
    }
    if (route === '/' || route === '/index.html') {
      res.writeHead(302, { location: '/src/renderer/index.html' });
      return res.end();
    }
    if (route === '/favicon.ico') return sendStatic(req, res, '/src/assets/icon.ico');
    if (route === '/web/health')
      return json(res, 200, { ok: true, version: require('../../package.json').version });

    // Which browser is this: its session cookie, or a new session.
    let session = sessions.get(cookies(req)[sessionCookieName]);
    let setCookie = {};
    const needsSession = route.startsWith('/web/');
    if (session && Date.now() - session.last >= idleLimit) {
      endSessionId(session);
      session = null;
    }
    if (needsSession && !session) {
      session = newSession();
      setCookie = sessionCookie(session.id);
    }
    if (needsSession && session) {
      session.last = Date.now();
      session.screen = cookies(req)[screenCookieName] || session.screen || null;
    }
    let identity = null;
    let unlinkedAccount = false;
    if (needsSession) {
      const previousUser = session.auth.userId();
      identity = await laravelAuth.readIdentity(cookies(req));
      if (identity) unlinkedAccount = !session.auth.bindLaravelUser(identity);
      else session.auth.clearSession();
      if (previousUser !== session.auth.userId()) setCookie = rotateSessionId(session);
    }
    const requestSessionId = session?.id;

    if (req.method === 'POST' && route === '/web/ipc') {
      if (!ownPage(req))
        return json(res, 403, { ok: false, error: 'Refused: not from the app page' });
      const {
        name,
        args = [],
        picks = null,
      } = JSON.parse((await readBody(req, 20 * 1024 * 1024)).toString('utf8'));
      if (sessions.get(requestSessionId) !== session) {
        return json(res, 200, { ok: false, code: 'AUTH_REQUIRED', error: 'Sign in again.' });
      }
      if (
        typeof name !== 'string' ||
        typeof api[name] !== 'function' ||
        name === 'onRetailPlusProgress'
      )
        return json(res, 200, { ok: false, error: `Unknown action ${name}` }, setCookie);
      if (name === 'signOut' && identity && !(await laravelAuth.signOut(identity))) {
        return json(
          res,
          200,
          { ok: false, error: 'Could not sign out of Laravel. Try again.' },
          setCookie,
        );
      }
      const { out, call } = await context.run(
        session,
        resolvePicks(session, picks),
        () => api[name](...args),
        identity,
      );
      // kept for a year, also after signing out: the place belongs to the screen, not the person
      if (out?.ok && name === 'setScreenPlace')
        setCookie = {
          'set-cookie': `${screenCookieName}=${session.screen}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${opts.public?.secure ? '; Secure' : ''}`,
        };
      if (out?.ok && name === 'signOut') setCookie = rotateSessionId(session);
      if (out?.ok && name === 'authStatus') {
        out.data.loginUrl = laravelAuth.loginUrl(
          req.headers.host,
          opts.demo,
          unlinkedAccount,
          opts.public && req.headers.host === opts.public.host ? opts.public.origin : null,
        );
        if (unlinkedAccount)
          out.data.loginError =
            'This account has no access to the POS. Ask an Admin to check its role.';
      }
      web.collectSaved(call);
      const e = call.effects;
      const result = out && typeof out === 'object' ? { ...out } : { ok: true, data: out };
      if (name === 'state') result.outOfDate = outOfDate();
      if (e.downloads.length || e.prints.length || e.opens.length) result.web = e;
      return json(res, 200, result, setCookie);
    }
    if (req.method === 'POST' && route === '/web/upload') {
      // One picked file per request; files of one pick share a batch folder.
      if (!ownPage(req)) return json(res, 403, { error: 'Refused: not from the app page' });
      if (!session.auth.isSignedIn()) {
        return json(
          res,
          200,
          { ok: false, code: 'AUTH_REQUIRED', error: 'Sign in to upload a file.' },
          setCookie,
        );
      }
      let batch = url.searchParams.get('batch');
      if (!batch || !session.uploads.has(batch)) {
        batch = newId();
        session.uploads.set(batch, fs.mkdtempSync(path.join(workDir, 'upload-')));
      }
      const rel = safeRel(url.searchParams.get('path'));
      if (!rel) return json(res, 400, { error: 'No file name' });
      const file = path.join(session.uploads.get(batch), rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, await readBody(req, 300 * 1024 * 1024));
      return json(res, 200, { batch }, setCookie);
    }
    if (route.startsWith('/web/file/')) {
      const entry = web.served.get(route.slice('/web/file/'.length));
      if (!entry || entry.sessionId !== requestSessionId || !session.auth.isSignedIn())
        return notFound(res);
      const type = entry.html
        ? TYPES['.html']
        : TYPES[path.extname(entry.name).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, {
        'content-type': type,
        'cache-control': 'no-store',
        'content-disposition': `${entry.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(entry.name)}`,
      });
      if (entry.html) return res.end(entry.html);
      return fs.createReadStream(entry.file).pipe(res);
    }
    if (route === '/web/events') {
      if (!session.auth.isSignedIn()) return json(res, 401, { error: 'Sign in first.' }, setCookie);
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        ...setCookie,
      });
      res.write(': connected\n\n');
      listeners.add(res);
      session.events.add(res);
      req.on('close', () => {
        listeners.delete(res);
        session.events.delete(res);
      });
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') return sendStatic(req, res, route);
    return notFound(res);
  } catch (err) {
    if (!res.headersSent)
      json(res, err.status || 500, { ok: false, error: err.status ? err.message : 'Server error' });
    if (!err.status) console.error(err);
  }
});

// What the browser picked: uploaded files, an uploaded folder, or a folder path typed on this PC.
function resolvePicks(session, picks) {
  if (!picks || !session) return [];
  const dir = picks.batch && session.uploads.get(picks.batch);
  if (picks.files && dir) return picks.files.map((f) => path.join(dir, safeRel(f)));
  if (picks.folder && dir) return [path.join(dir, safeRel(picks.folder))];
  if (picks.path && path.isAbsolute(String(picks.path))) return [String(picks.path)];
  return [];
}

// ---------- start and stop ----------
// After a restart (a backup put back) the old server may still hold the port for a moment.
let listenTries = 0;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && process.env.PM_RESTART_WAIT && listenTries++ < 40) {
    setTimeout(listen, 500);
    return;
  }
  if (err.code === 'EADDRINUSE')
    console.error(
      `Port ${opts.port} is busy: the web version may already be running. Open http://localhost:${opts.port}`,
    );
  else console.error(err.message);
  process.exit(1);
});
const listen = () => server.listen(opts.port, opts.lan ? '0.0.0.0' : '127.0.0.1', onListening);
listen();
function onListening() {
  const link = `http://localhost:${opts.port}`;
  console.log('Pets Medic POS is running in the browser.');
  if (process.send) process.send('ready');
  console.log(`  Open:   ${link}`);
  if (opts.lan)
    for (const ip of lanAddresses())
      console.log(`  Phone / tablet on this Wi-Fi: http://${ip}:${opts.port}/?key=${accessKey}`);
  if (opts.public) console.log(`  Online: ${opts.public.origin} (through the https proxy)`);
  if (opts.headOffice)
    console.log('  Mode:   online head office: shows the branches it receives, makes no entries');
  console.log(`  Books:  ${opts.demo ? 'practice books (thrown away when stopped)' : dbPath}`);
  console.log('  Stop:   Ctrl+C (the books are backed up and closed properly)');
  if (opts.open && !process.env.PM_RESTART_WAIT) {
    // Google Chrome when it is installed, otherwise the computer's default browser.
    const chrome = [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      process.env.LOCALAPPDATA &&
        path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    ].find((f) => f && fs.existsSync(f));
    if (chrome) spawn(chrome, [link], { stdio: 'ignore', detached: true }).unref();
    else if (process.platform === 'win32')
      spawn('cmd', ['/c', 'start', '', link], { stdio: 'ignore', windowsHide: true });
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [link], { stdio: 'ignore' });
  }
}

let stopping = false;
// Settings → Backups → Restore: close everything, then start again so the books are opened anew
// (src/db/restore.js puts the chosen backup in place at that moment). A supervisor (practice.js,
// Start Pets Medic.cmd) starts it again on exit code 75; otherwise this program starts itself.
let restartWanted = false;
function restartSelf() {
  restartWanted = true;
  console.log('Putting a backup back: starting again…');
  shutdown();
}
function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(hourly);
  branchMySql?.stop();
  productMySql?.stop();
  booksMySql?.stop();
  branchCopiesMySql?.stop();
  if (shared.syncService) shared.syncService.stop();
  for (const res of listeners) res.end();
  server.close();
  safely(() => autoBackup.onClose(db, backupDir));
  closeDatabase(db);
  chromium.stop();
  fs.rm(workDir, { recursive: true, force: true }, () => {});
  if (opts.demo && !process.env.PM_PRACTICE_DIR && !restartWanted)
    fs.rmSync(userData, { recursive: true, force: true });
  console.log('Stopped. The books are closed.');
  if (restartWanted && !process.env.PM_SUPERVISED) {
    spawn(
      process.execPath,
      [...process.execArgv, ...process.argv.slice(1).filter((a) => a !== '--open')],
      {
        // detached: on Windows a child that is not detached is ended together with this program
        stdio: 'inherit',
        detached: true,
        windowsHide: true,
        env: {
          ...process.env,
          PM_RESTART_WAIT: '1',
          ...(opts.demo ? { PM_PRACTICE_DIR: userData } : {}),
        },
      },
    ).unref();
  }
  setTimeout(() => process.exit(restartWanted && process.env.PM_SUPERVISED ? 75 : 0), 300);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, shutdown);
// Run by practice.js: stop when it says so, and never outlive it.
if (process.env.PM_PRACTICE_DIR && process.send) {
  process.on('message', (m) => m === 'stop' && shutdown());
  process.on('disconnect', shutdown);
}
