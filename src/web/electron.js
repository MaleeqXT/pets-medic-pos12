'use strict';
// The web version's stand-in for Electron. The back end (src/main/ipc.js and the modules it
// uses) was written for the desktop app and asks Electron for file dialogs, a printer, links
// and hidden windows. Here each of those is answered the web way, for the browser call being
// handled (src/web/context.js):
//   open dialog  → the files the person picked in their browser and uploaded
//   save dialog  → a temporary folder; whatever the app writes there is downloaded by the browser
//   print        → the finished page goes back to the browser, which prints it
//   open a link / a saved photo → the browser opens it in a new tab
//   hidden windows (PDF, pictures) → a headless Edge or Chrome (src/web/chromium.js)

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const context = require('./context');
const chromium = require('./chromium');

const id = () => crypto.randomBytes(12).toString('hex');

function makeElectron({ userData, workDir, broadcast }) {
  // Files the browser may fetch once: downloads, pages to print, photos to open.
  const served = new Map(); // id → { file?, html?, name, inline, expires, sessionId }
  const serve = (entry, sessionId = context.current()?.sessionId) => {
    const key = id();
    served.set(key, {
      ...entry,
      expires: Date.now() + 30 * 60 * 1000,
      sessionId,
    });
    return key;
  };
  setInterval(() => {
    for (const [k, v] of served) if (v.expires < Date.now()) served.delete(k);
  }, 60 * 1000).unref();

  const effects = () => {
    const call = context.current();
    return call ? call.effects : { downloads: [], prints: [], opens: [] };
  };

  let registry = null; // the session whose handlers are being registered right now
  const ipcMain = {
    handle(channel, fn) {
      if (!registry) throw new Error(`ipcMain.handle(${channel}) outside a session`);
      registry[channel] = fn;
    },
    on() {},
    removeHandler() {},
  };

  // Main → page messages (Retail Plus progress) reach the browser over server-sent events.
  const mainWindow = {
    isDestroyed: () => false,
    destroy() {},
    webContents: { send: (channel, data) => broadcast(channel, data, context.current()?.session) },
  };
  const HeadlessWindow = chromium.makeBrowserWindow({
    onPrint: (html) =>
      effects().prints.push(`/web/file/${serve({ html, name: 'print.html', inline: true })}`),
  });
  HeadlessWindow.getFocusedWindow = () => null;
  HeadlessWindow.getAllWindows = () => [mainWindow];

  const dialog = {
    async showOpenDialog(_win, opts = {}) {
      const call = context.current();
      const picked = (call && call.picks) || [];
      if (!picked.length) return { canceled: true, filePaths: [] };
      const multi = (opts.properties || []).includes('multiSelections');
      return { canceled: false, filePaths: multi ? picked : picked.slice(0, 1) };
    },
    async showSaveDialog(_win, opts = {}) {
      const call = context.current();
      if (!call) return { canceled: true };
      const dir = fs.mkdtempSync(path.join(workDir, 'save-'));
      call.saveDirs.push(dir);
      const name = path.basename(String(opts.defaultPath || 'file')) || 'file';
      return { canceled: false, filePath: path.join(dir, name) };
    },
    showMessageBox: async () => ({ response: 0 }),
    showErrorBox() {},
  };

  const shell = {
    async openExternal(url) {
      if (/^https?:\/\//i.test(String(url))) effects().opens.push(String(url));
    },
    async openPath(file) {
      if (!fs.existsSync(file)) return 'The file is not there any more';
      effects().opens.push(`/web/file/${serve({ file, name: path.basename(file), inline: true })}`);
      return '';
    },
    showItemInFolder() {},
  };

  const documents = path.join(os.homedir(), 'Documents');
  const app = {
    isPackaged: false,
    getPath: (name) =>
      name === 'userData'
        ? userData
        : name === 'documents' || name === 'pictures'
          ? documents
          : os.tmpdir(),
    getVersion: () => require('../../package.json').version,
    quit() {},
    exit() {},
    on() {},
    whenReady: () => Promise.resolve(),
    commandLine: { appendSwitch() {} },
  };

  const exposed = {};
  const electron = {
    ipcMain,
    ipcRenderer: {
      invoke(channel, ...args) {
        const call = context.current();
        const handlers = call && call.session && call.session.handlers;
        if (!handlers || !handlers[channel])
          return Promise.resolve({ ok: false, error: `Unknown action ${channel}` });
        return handlers[channel]({ sender: mainWindow.webContents }, ...args);
      },
      on() {},
      removeAllListeners() {},
    },
    contextBridge: { exposeInMainWorld: (name, api) => (exposed[name] = api) },
    dialog,
    shell,
    app,
    BrowserWindow: HeadlessWindow,
    safeStorage: null, // keys typed in the web version are kept on this PC only
  };

  return {
    electron,
    exposed,
    served,
    serve,
    /** Registers one browser session's handlers (runs src/main/ipc.js registerIpc for it). */
    registerSession(register) {
      const handlers = {};
      registry = handlers;
      try {
        register();
      } finally {
        registry = null;
      }
      return handlers;
    },
    /** After a call: every file the app wrote into a save folder becomes a download. */
    collectSaved(call) {
      for (const dir of call.saveDirs) {
        for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
          const file = path.join(dir, name);
          if (fs.statSync(file).isFile())
            call.effects.downloads.push({
              url: `/web/file/${serve({ file, name, inline: false }, call.sessionId)}`,
              name,
            });
        }
      }
    },
  };
}

module.exports = { makeElectron };
