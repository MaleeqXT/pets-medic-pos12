'use strict';
// A hidden Edge or Chrome for the web version, standing in for Electron's hidden windows.
// The app draws its PDFs, pictures and printouts by loading a page into a hidden window
// (src/main/pdf.js, picture.js, receipt.js). Here the same calls go to a headless browser on
// this computer over the DevTools protocol, so the PDF and picture come out exactly as in the
// desktop app. Printing is different: the printer belongs to the person's own browser, so the
// finished page is handed back to it (onPrint) and printed there.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const CANDIDATES = [
  process.env.PM_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  process.env.LOCALAPPDATA &&
    path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let starting = null; // Promise<{ proc, port, dir }>

function start() {
  if (starting) return starting;
  starting = (async () => {
    const exe = CANDIDATES.find((f) => fs.existsSync(f));
    if (!exe)
      throw new Error(
        'PDF, pictures and printing need Microsoft Edge or Google Chrome on this computer',
      );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-web-drawing-'));
    const proc = spawn(
      exe,
      [
        '--headless=new',
        // Edge starts itself again without this: the browser we hold ends at once, the real one is
        // never closed, and every PDF opened one more (2026-12-23)
        '--edge-skip-compat-layer-relaunch',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=0',
        '--remote-allow-origins=*',
        `--user-data-dir=${dir}`,
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true },
    );
    const portFile = path.join(dir, 'DevToolsActivePort');
    for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await wait(100);
    const port = fs.existsSync(portFile)
      ? Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0])
      : 0;
    if (!port) {
      proc.kill();
      throw new Error('The hidden browser for PDF and pictures did not start');
    }
    proc.on('exit', () => {
      starting = null;
    });
    return { proc, port, dir };
  })().catch((e) => {
    starting = null;
    throw e;
  });
  return starting;
}

function stop() {
  if (!starting) return;
  starting
    .then(({ proc, dir }) => {
      proc.kill();
      setTimeout(() => fs.rm(dir, { recursive: true, force: true }, () => {}), 1500);
    })
    .catch(() => {});
  starting = null;
}

// The smallest DevTools protocol client that does the job.
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.next = 0;
    this.pending = new Map();
    this.waiters = [];
    this.opened = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error('Could not reach the hidden browser'));
    });
    this.ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && this.pending.has(d.id)) {
        const p = this.pending.get(d.id);
        this.pending.delete(d.id);
        if (d.error) p.reject(new Error(d.error.message));
        else p.resolve(d.result);
      } else if (d.method) {
        this.waiters = this.waiters.filter((w) =>
          w.method === d.method ? (w.resolve(d.params), false) : true,
        );
      }
    };
  }
  async send(method, params = {}) {
    await this.opened;
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  once(method) {
    return new Promise((resolve) => this.waiters.push({ method, resolve }));
  }
  close() {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

/**
 * Builds a BrowserWindow class with the parts of Electron's API the app uses.
 * onPrint(html, options) receives each page sent to the printer.
 */
function makeBrowserWindow({ onPrint }) {
  class HeadlessWindow {
    constructor(opts = {}) {
      this.width = opts.width || 800;
      this.height = opts.height || 600;
      this.zoom = 1;
      this.destroyed = false;
      this.metrics = null;
      this.ready = this.open();
      this.ready.catch(() => {});
      const self = this;
      this.webContents = {
        executeJavaScript: (code) => self.evaluate(code),
        insertCSS: (css) =>
          self.evaluate(
            `(()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(css)};document.head.appendChild(s)})()`,
          ),
        setZoomFactor: (z) => {
          self.zoom = z;
          self.metrics = self.applySize();
        },
        async capturePage() {
          await self.ready;
          await self.metrics;
          const r = await self.cdp.send('Page.captureScreenshot', { format: 'png' });
          const png = Buffer.from(r.data, 'base64');
          return { isEmpty: () => png.length === 0, toPNG: () => png };
        },
        async printToPDF(o = {}) {
          await self.ready;
          const r = await self.cdp.send('Page.printToPDF', {
            printBackground: o.printBackground !== false,
            preferCSSPageSize: o.preferCSSPageSize !== false,
            paperWidth: 8.27,
            paperHeight: 11.69,
            marginTop: 0,
            marginBottom: 0,
            marginLeft: 0,
            marginRight: 0,
          });
          return Buffer.from(r.data, 'base64');
        },
        print(options, done) {
          self
            .evaluate('document.documentElement.outerHTML')
            .then((html) => {
              onPrint('<!doctype html>\n' + html, options || {});
              if (done) done(true);
            })
            .catch((e) => done && done(false, e.message));
        },
        on() {},
        once() {},
        invalidate() {},
        send() {},
      };
    }
    async open() {
      const { port } = await start();
      const r = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      const target = await r.json();
      this.port = port;
      this.targetId = target.id;
      this.cdp = new Cdp(target.webSocketDebuggerUrl);
      await this.cdp.send('Page.enable');
      await this.cdp.send('Page.setBypassCSP', { enabled: true });
      await this.setMetrics();
    }
    // Electron's window size is in screen pixels and the zoom enlarges the page inside it, so the
    // page sees width / zoom CSS pixels and every CSS pixel is drawn as zoom screen pixels.
    setMetrics() {
      const z = this.zoom || 1;
      return this.cdp.send('Emulation.setDeviceMetricsOverride', {
        width: Math.max(1, Math.round(this.width / z)),
        height: Math.max(1, Math.round(this.height / z)),
        deviceScaleFactor: z,
        mobile: false,
      });
    }
    applySize() {
      return this.ready.then(() => this.setMetrics());
    }
    async evaluate(expression) {
      await this.ready;
      await this.metrics;
      const r = await this.cdp.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw new Error(r.exceptionDetails.text || 'Script failed in the hidden page');
      return r.result.value;
    }
    async loadURL(url) {
      await this.ready;
      const loaded = this.cdp.once('Page.loadEventFired');
      await this.cdp.send('Page.navigate', { url });
      await Promise.race([loaded, wait(30000)]);
      await this.evaluate('document.fonts ? document.fonts.ready.then(() => true) : true');
    }
    loadFile(file) {
      return this.loadURL(pathToFileURL(file).href);
    }
    setSize(w, h) {
      this.width = w;
      this.height = h;
      this.metrics = this.applySize();
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.ready
        .then(() => {
          this.cdp.close();
          return fetch(`http://127.0.0.1:${this.port}/json/close/${this.targetId}`);
        })
        .catch(() => {});
    }
    close() {
      this.destroy();
    }
    on() {}
    once() {}
    show() {}
    focus() {}
  }
  return HeadlessWindow;
}

module.exports = { makeBrowserWindow, start, stop };
