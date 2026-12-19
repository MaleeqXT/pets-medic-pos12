'use strict';
// The online demo on Vercel: practice books with invented data, behind one password.
//
// It starts the ordinary web server (src/web/server.js --demo) inside this function and passes
// requests on to it. The books are a file in /tmp: Vercel throws that away whenever it likes, so
// NEVER use this for real entries. Each start makes fresh sample books (seed.js).
// The small sign-in service below answers in place of Laravel: there is one demo account.

process.env.TZ = 'Asia/Karachi'; // the server's clock is UTC; the shop's day is not

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const PORT = 5180;
const PASSWORD = (process.env.DEMO_PASSWORD || '').trim();
const COOKIE = 'pm_demo';
const token = crypto.createHmac('sha256', PASSWORD).update('pets-medic-demo').digest('hex');
const same = (a, b) => {
  const hash = (v) =>
    crypto
      .createHash('sha256')
      .update(String(v || ''))
      .digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
};

const { groups } = require('../src/access/permissions.json');
// Everything but user management, which needs the real sign-in service.
const permissions = groups
  .filter((g) => g.key !== 'users')
  .flatMap((g) => g.permissions.map((p) => p.name));
const account = {
  posUserId: null,
  posKey: '00000000-0000-4000-8000-000000000001',
  name: 'Demo Admin',
  username: 'demo',
  role: 'Demo',
  permissions,
  branches: ['*'],
  business: null, // both
  csrfToken: 'demo',
};

const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });

let starting = null;
function start() {
  starting ??= (async () => {
    const signIn = http.createServer((req, res) => {
      const ok = String(req.headers.cookie || '').includes(token);
      res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify(ok ? account : {}));
    });
    process.env.POS_LARAVEL_URL = `http://127.0.0.1:${await listen(signIn, 0)}`;
    process.env.POS_SESSION_COOKIE = COOKIE;
    const books = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-demo-'));
    require('../seed').seed(path.join(books, 'petsmedic.sqlite'));
    process.env.PM_PRACTICE_DIR = books;
    process.argv = [process.argv[0], 'server.js', '--demo', '--port', String(PORT)];
    require('../src/web/server.js');
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${PORT}/web/health`)).ok) return;
      } catch {
        /* not listening yet */
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('The demo did not start');
  })().catch((e) => {
    starting = null;
    throw e;
  });
  return starting;
}

const loginPage = (wrong) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Pets Medic POS demo</title><style>
body{font:15px "Segoe UI",system-ui,sans-serif;background:#eef4f0;color:#1d2b24;display:grid;place-items:center;min-height:100vh;margin:0}
form{background:#fff;padding:28px;border-radius:14px;width:min(320px,86vw);box-shadow:0 8px 30px #0d3b2420}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 16px;color:#52635a;font-size:13px}label{font-size:13px}
input,button{box-sizing:border-box;width:100%;font:inherit;padding:10px;border-radius:8px;margin-top:6px}
input{border:1px solid #b9c9c0}button{border:0;background:#1f7a4d;color:#fff;margin-top:14px;cursor:pointer}.w{color:#b3261e}
</style></head><body><form method="post" action="/login"><h1>Pets Medic POS demo</h1>
<p>Sample data only. Anything you enter here is deleted after a while.</p>
${wrong ? '<p class="w" role="alert">That password is not correct.</p>' : ''}
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus>
<button>Sign in</button></form></body></html>`;

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}
const cookieOf = (req) =>
  String(req.headers.cookie || '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(COOKIE + '='))
    ?.slice(COOKIE.length + 1);
const setCookie = (value, age) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;

module.exports = async (req, res) => {
  try {
    const route = new URL(req.url, 'http://x').pathname;
    const send = (code, type, text, headers = {}) => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...headers });
      res.end(text);
    };
    const html = 'text/html; charset=utf-8';
    if (!PASSWORD) return send(503, 'text/plain', 'DEMO_PASSWORD is not set');
    // Requests must come from this site's own pages.
    const own = !req.headers.origin || req.headers.origin === `https://${req.headers.host}`;
    if (req.method === 'POST' && !own) return send(403, 'text/plain', 'Refused');
    if (route === '/login') {
      if (req.method !== 'POST') return send(200, html, loginPage(false));
      const typed = new URLSearchParams((await readBody(req)).toString('utf8')).get('password');
      if (!same(typed, PASSWORD)) {
        await new Promise((r) => setTimeout(r, 800));
        return send(401, html, loginPage(true));
      }
      return send(303, 'text/plain', '', {
        location: '/src/renderer/index.html',
        'set-cookie': setCookie(token, 60 * 60 * 24 * 7),
      });
    }
    if (route === '/') return send(302, 'text/plain', '', { location: '/src/renderer/index.html' });
    if (!same(cookieOf(req), token)) {
      if (route === '/web/ipc') {
        const asked = JSON.parse((await readBody(req)).toString('utf8')).name;
        const answer =
          asked === 'authStatus'
            ? {
                ok: true,
                data: { required: true, signedIn: false, people: [], loginUrl: '/login' },
              }
            : { ok: false, code: 'AUTH_REQUIRED', error: 'Sign in again.' };
        return send(200, 'application/json', JSON.stringify(answer));
      }
      return send(401, 'text/plain', 'Sign in first');
    }
    // A stream that stays open all day would keep the function running: 204 tells the page to stop.
    if (route === '/web/events') {
      res.writeHead(204);
      return res.end();
    }

    await start();
    const body = req.method === 'GET' || req.method === 'HEAD' ? null : await readBody(req);
    const headers = { ...req.headers, host: `localhost:${PORT}` };
    delete headers.origin;
    delete headers['transfer-encoding'];
    delete headers['accept-encoding'];
    if (body) headers['content-length'] = body.length;
    const signingOut =
      route === '/web/ipc' && body && JSON.parse(body.toString('utf8')).name === 'signOut';
    await new Promise((resolve, reject) => {
      const up = http.request(
        { host: '127.0.0.1', port: PORT, method: req.method, path: req.url, headers },
        (answer) => {
          const out = { ...answer.headers };
          if (signingOut) out['set-cookie'] = [].concat(out['set-cookie'] || [], setCookie('', 0));
          res.writeHead(answer.statusCode, out);
          answer.pipe(res);
          answer.on('end', resolve);
          answer.on('error', reject);
        },
      );
      up.on('error', reject);
      up.end(body || undefined);
    });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Server error' }));
    }
  }
};
