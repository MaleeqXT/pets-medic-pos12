// Serves the real renderer in an ordinary browser, for checking screens on a PC where
// Smart App Control will not start the unsigned Electron binary from node_modules.
// The IPC handlers from src/main/ipc.js run here in plain Node against a throwaway
// database; window.db in the page posts each call to /ipc. Printing and file dialogs
// are stubbed. Run with: node test/ui-serve.js [port]   then open http://localhost:<port>/

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const Module = require('node:module');

// A stand-in for the parts of Electron the main-process code touches.
const handlers = {};
let lastExternal = null; // links the app asked the OS to open (WhatsApp), for checking
const fakeElectron = {
  ipcMain: {
    handle: (channel, fn) => {
      handlers[channel] = fn;
    },
  },
  // Events from main to the page (Retail Plus progress) are not carried over HTTP.
  ipcRenderer: {
    invoke: (channel, ...args) => handlers[channel]({}, ...args),
    on: () => {},
    removeAllListeners: () => {},
  },
  contextBridge: {
    exposeInMainWorld: (name, api) => {
      fakeElectron.exposed[name] = api;
    },
  },
  exposed: {},
  // The file picker returns argv[3] when given (a Retail Plus export folder to test with), or
  // the files listed in UI_PICK (separated by ";"), e.g. branch files to bring in.
  dialog: {
    showOpenDialog: async (_, options) => {
      const fixture = process.env.UI_TRANSFER_FIXTURE;
      if (fixture && options?.title === 'Open the transfer file' && fs.existsSync(fixture))
        return { canceled: false, filePaths: [fixture] };
      const picked = process.env.UI_PICK
        ? process.env.UI_PICK.split(';')
        : process.argv.slice(3, 4);
      return picked.length
        ? { canceled: false, filePaths: picked }
        : { canceled: true, filePaths: [] };
    },
    showSaveDialog: async () => ({ canceled: true }),
  },
  shell: {
    showItemInFolder: () => {},
    openExternal: (url) => {
      lastExternal = url;
    },
  },
  BrowserWindow: Object.assign(
    function BrowserWindow() {
      return {
        loadURL: async () => {},
        webContents: { print: (_o, cb) => cb && cb(true), on: () => {} },
        close: () => {},
        on: () => {},
        once: () => {},
      };
    },
    { getFocusedWindow: () => null, getAllWindows: () => [] },
  ),
  app: { getPath: () => os.tmpdir() },
};
const origLoad = Module._load;
Module._load = function load(request, ...rest) {
  return request === 'electron' ? fakeElectron : origLoad.call(this, request, ...rest);
};

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-ui-'));
const { openDatabase } = require('../src/db/connection');
const { registerIpc } = require('../src/main/ipc');
const dbPath = path.join(tmp, 'petsmedic.sqlite');
// UI_DB=<file> starts from a copy of that database (and its "branches" folder beside it).
if (process.env.UI_DB) {
  fs.copyFileSync(process.env.UI_DB, dbPath);
  const br = path.join(path.dirname(process.env.UI_DB), 'branches');
  if (fs.existsSync(br)) fs.cpSync(br, path.join(tmp, 'branches'), { recursive: true });
  const hist = path.join(path.dirname(process.env.UI_DB), 'retailplus_history.sqlite');
  if (fs.existsSync(hist)) fs.copyFileSync(hist, path.join(tmp, 'retailplus_history.sqlite'));
}
const db = openDatabase(dbPath, { backupDir: path.join(tmp, 'backups') });
// Fresh test books have no cash, and the screen steps pay cash out: the cash-drawer rule is off
// here (it has its own step in ui-browser.js and its own test, cashdrawer.test.js).
if (!process.env.UI_DB) {
  const ui = JSON.parse(
    db.prepare("SELECT value FROM settings WHERE key = 'ui'").pluck().get() || '{}',
  );
  ui.controls = { ...(ui.controls || {}), cashNeverNegative: false };
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('ui', ?)").run(
    JSON.stringify(ui),
  );
}
registerIpc(db, { dbPath, backupDir: path.join(tmp, 'backups'), requireLogin: false });
require('../src/main/preload');
const api = fakeElectron.exposed.db;

const shim = `<script>window.db = new Proxy({}, { get: (_, name) => async (...args) => {
  const r = await fetch('/ipc', { method: 'POST', body: JSON.stringify({ name, args }) });
  return r.json();
} });</script>`;
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

http
  .createServer(async (req, res) => {
    try {
      if (req.method === 'POST' && req.url === '/ipc') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { name, args } = JSON.parse(body);
        const out = api[name]
          ? await api[name](...args)
          : { ok: false, error: `no channel ${name}` };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out));
        return;
      }
      if (req.url === '/last-external') {
        res.end(JSON.stringify(lastExternal));
        return;
      }
      if (req.url === '/') {
        res.writeHead(302, { location: '/src/renderer/index.html' });
        res.end();
        return;
      }
      const url = decodeURIComponent(req.url.split('?')[0]);
      const file = path.join(root, url);
      if (!file.startsWith(root) || !fs.existsSync(file)) {
        res.writeHead(404);
        res.end();
        return;
      }
      let data = fs.readFileSync(file);
      if (file.endsWith('index.html'))
        data = data.toString().replace('<script src="core.js">', shim + '<script src="core.js">');
      res.writeHead(200, {
        'content-type': types[path.extname(file)] || 'application/octet-stream',
      });
      res.end(data);
    } catch (err) {
      res.writeHead(500);
      res.end(String(err && err.stack));
    }
  })
  .listen(Number(process.argv[2]) || 5178, '127.0.0.1', () =>
    console.log(`UI on http://localhost:${Number(process.argv[2]) || 5178}/  (db ${dbPath})`),
  );
