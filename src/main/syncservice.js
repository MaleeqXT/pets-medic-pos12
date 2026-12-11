'use strict';
// Runs online sync in the background (main process). The counter never waits for it: entries
// are saved on this PC first, and this service sends them when it can.
//
//   Sending (a branch PC):   checks every 10 seconds whether anything was saved; if so it sends
//                            at once, otherwise it says "still here" every 2 minutes.
//   Receiving (owner's PC):  fetches the other branches every 30 seconds, and at once when the
//                            Admin presses "Refresh now".
//   No internet:             tries again after 30 s, 1 min, then every 2 min; nothing is lost,
//                            because what was sent is only marked as sent once the server has it.
//
// Settings live in userData/sync/config.json, not in the books (the books are what gets sent).
// Keys are encrypted with Windows' own protection (Electron safeStorage) when it is available.

const fs = require('node:fs');
const path = require('node:path');
const sync = require('../db/sync');

const SEND_CHECK_MS = 10 * 1000;
const HEARTBEAT_MS = 2 * 60 * 1000;
const RECEIVE_MS = 30 * 1000;
const BACKOFF_MS = [30 * 1000, 60 * 1000, 120 * 1000];

function keyBox(safeStorage) {
  const can = () => {
    try {
      return !!safeStorage && safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  };
  return {
    seal: (s) =>
      !s
        ? null
        : can()
          ? { v: 'ss', d: safeStorage.encryptString(s).toString('base64') }
          : { v: 'plain', d: s },
    open: (box) => {
      if (!box) return '';
      if (box.v === 'ss') {
        if (!can()) throw new Error('This key was saved by the desktop app: type it again here');
        return safeStorage.decryptString(Buffer.from(box.d, 'base64'));
      }
      return box.d || '';
    },
  };
}

function createSyncService({
  db,
  userData,
  branchDir,
  appVersion,
  safeStorage = null,
  fetchFn = fetch,
}) {
  const dir = path.join(userData, 'sync');
  const cfgFile = path.join(dir, 'config.json');
  const stateFile = path.join(dir, 'state.json');
  const box = keyBox(safeStorage);
  const readJson = (f, dflt) => {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      return dflt;
    }
  };
  const writeJson = (f, v) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${f}.part`, JSON.stringify(v));
    fs.renameSync(`${f}.part`, f);
  };
  let cfg = readJson(cfgFile, {});
  let state = readJson(stateFile, null);
  const sendKey = () => box.open(cfg.sendKey);
  const adminKey = () => box.open(cfg.adminKey);

  const status = {
    send: { on: false, state: 'off', lastOk: null, lastTry: null, sent: 0, error: null },
    receive: {
      on: false,
      state: 'off',
      lastOk: null,
      lastTry: null,
      branches: [],
      error: null,
      version: 0,
    },
  };
  const totalChanges = () => db.prepare('SELECT total_changes() AS n').get().n;
  let lastSentChanges = -1;
  let sendFails = 0,
    recvFails = 0;
  let sending = null,
    receiving = null;
  let nextSendAt = 0,
    nextRecvAt = 0;

  async function sendNow(force = false) {
    if (sending) return sending;
    const s = status.send;
    s.on = !!(cfg.send && cfg.server && cfg.sendKey);
    if (!s.on) {
      s.state = 'off';
      return null;
    }
    const changes = totalChanges();
    const quiet =
      changes === lastSentChanges && s.lastOk && Date.now() - Date.parse(s.lastOk) < HEARTBEAT_MS;
    if (!force && (quiet || Date.now() < nextSendAt)) return null;
    sending = (async () => {
      s.lastTry = new Date().toISOString();
      try {
        const r = await sync.pushOnce({
          db,
          server: cfg.server,
          key: sendKey(),
          state,
          appVersion,
          fetchFn,
        });
        state = r.state;
        writeJson(stateFile, state);
        lastSentChanges = changes;
        Object.assign(s, { state: 'ok', lastOk: s.lastTry, sent: r.sent, error: null });
        sendFails = 0;
        nextSendAt = 0;
      } catch (e) {
        Object.assign(s, { state: e.offline ? 'offline' : 'error', error: e.message });
        nextSendAt = Date.now() + BACKOFF_MS[Math.min(sendFails++, BACKOFF_MS.length - 1)];
      } finally {
        sending = null;
      }
      return s;
    })();
    return sending;
  }

  async function receiveNow(force = false) {
    if (receiving) return receiving;
    const s = status.receive;
    s.on = !!(cfg.receive && cfg.server && cfg.adminKey);
    if (!s.on) {
      s.state = 'off';
      return null;
    }
    if (!force && Date.now() < nextRecvAt) return null;
    receiving = (async () => {
      s.lastTry = new Date().toISOString();
      try {
        const lines = await sync.pullOnce({
          db,
          dir: branchDir,
          server: cfg.server,
          key: adminKey(),
          fetchFn,
        });
        if (lines.some((l) => l.rows || l.rebuilt)) s.version++;
        Object.assign(s, { state: 'ok', lastOk: s.lastTry, branches: lines, error: null });
        recvFails = 0;
        nextRecvAt = Date.now() + RECEIVE_MS;
      } catch (e) {
        Object.assign(s, { state: e.offline ? 'offline' : 'error', error: e.message });
        nextRecvAt = Date.now() + BACKOFF_MS[Math.min(recvFails++, BACKOFF_MS.length - 1)];
      } finally {
        receiving = null;
      }
      return s;
    })();
    return receiving;
  }

  const safely = (p) => Promise.resolve(p).catch(() => {});
  const timer = setInterval(() => {
    safely(sendNow());
    safely(receiveNow());
  }, SEND_CHECK_MS);
  if (timer.unref) timer.unref();
  setTimeout(() => {
    safely(sendNow(true));
    safely(receiveNow(true));
  }, 3000).unref?.();

  return {
    status: () => JSON.parse(JSON.stringify(status)),
    // What the settings card shows: never the keys themselves.
    settings: () => ({
      server: cfg.server || '',
      send: !!cfg.send,
      receive: !!cfg.receive,
      hasSendKey: !!cfg.sendKey,
      hasAdminKey: !!cfg.adminKey,
      encrypted: !!(cfg.sendKey?.v === 'ss' || cfg.adminKey?.v === 'ss'),
    }),
    // A blank key keeps the one saved; clearKeys removes them.
    async save({ server, send, receive, sendKey: sk, adminKey: ak, clearKeys } = {}) {
      const next = { ...cfg };
      if (server !== undefined) next.server = server ? sync.checkServer(server) : '';
      if (send !== undefined) next.send = !!send;
      if (receive !== undefined) next.receive = !!receive;
      if (clearKeys) {
        delete next.sendKey;
        delete next.adminKey;
      }
      if (sk) next.sendKey = box.seal(String(sk).trim());
      if (ak) next.adminKey = box.seal(String(ak).trim());
      if (next.send && !next.sendKey) throw new Error("Type this PC's key to send");
      if (next.receive && !next.adminKey)
        throw new Error('Type the Admin key to receive the other branches');
      if ((next.send || next.receive) && !next.server) throw new Error('Type the server address');
      if (next.server !== cfg.server) state = null; // a new server needs everything
      cfg = next;
      writeJson(cfgFile, cfg);
      nextSendAt = nextRecvAt = 0;
      await Promise.all([sendNow(true), receiveNow(true)]);
      return JSON.parse(JSON.stringify(status));
    },
    async now() {
      await Promise.all([sendNow(true), receiveNow(true)]);
      return JSON.parse(JSON.stringify(status));
    },
    stop: () => clearInterval(timer),
  };
}

module.exports = { createSyncService };
