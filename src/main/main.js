// Electron main process: owns the window and the SQLite database.
// The renderer never touches the DB; it calls window.db (see preload.js),
// which goes through the IPC handlers registered in ipc.js.

const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { openDatabase, closeDatabase } = require('../db/connection');
const { readMySqlConfig, startBranchMySql } = require('../db/branch-mysql');
const { startProductMySql } = require('../db/product-mysql');
const { startBooksMySql } = require('../db/books-mysql');
const { registerIpc } = require('./ipc');
const autoBackup = require('../db/autobackup');

// English (UK): date boxes show day/month/year, as used in Pakistan, whatever the Windows region.
app.commandLine.appendSwitch('lang', 'en-GB');

let db = null;
let backupDir = null;
let branchMySql = null;
let productMySql = null;
let booksMySql = null;

// A backup problem is logged, never allowed to stop the shop from working.
function safely(fn) {
  try {
    fn();
  } catch (err) {
    console.error('auto backup:', err.message);
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'Pets Medic POS',
    icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWin = win;
  // Closing the main window closes the app, even if a hidden print window is still open
  // (otherwise the app keeps running unseen and opening it again shows nothing).
  win.on('closed', () => {
    mainWin = null;
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy();
  });
}
let mainWin = null;

// Only one copy of the app may run at a time (two writers on one DB file is a risk).
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWin || mainWin.isDestroyed()) {
      createWindow();
      return;
    }
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
  });

  app.whenReady().then(() => {
    const dbPath = path.join(app.getPath('userData'), 'petsmedic.sqlite');
    backupDir = path.join(app.getPath('userData'), 'backups');
    db = openDatabase(dbPath, { backupDir });
    branchMySql = startBranchMySql(db, path.dirname(dbPath));
    productMySql = startProductMySql(db, path.dirname(dbPath));
    booksMySql = startBooksMySql(db, readMySqlConfig(path.dirname(dbPath)) || {});
    safely(() => autoBackup.onOpen(db, backupDir));
    setInterval(() => safely(() => autoBackup.onTimer(db, backupDir)), 60 * 60 * 1000);
    registerIpc(db, { dbPath, backupDir, branchMySql, productMySql });
    createWindow();
  });

  app.on('window-all-closed', () => {
    branchMySql?.stop();
    productMySql?.stop();
    booksMySql?.stop();
    if (db) {
      safely(() => autoBackup.onClose(db, backupDir));
      closeDatabase(db);
    }
    app.quit();
  });
  // Any other way out (an update, Windows shutting down): still flush and close the database.
  app.on('will-quit', () => {
    branchMySql?.stop();
    productMySql?.stop();
    booksMySql?.stop();
    safely(() => closeDatabase(db));
  });
}
