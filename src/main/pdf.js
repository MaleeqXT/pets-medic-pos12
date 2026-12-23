// Saves a whole HTML page as a PDF (A4, as laid out by its own @page rule). Text and the
// Khosa Traders letterhead stay vector, so the PDF is sharp at any zoom; pictures keep their
// full resolution. The owner/cashier picks where to save. Nothing goes online.

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, dialog } = require('electron');
const { loadHtml, printPrefs } = require('./htmlfile');

async function makePdf(html, minutes = 1) {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: printPrefs(html),
  });
  const guard = setTimeout(() => !win.isDestroyed() && win.destroy(), minutes * 60 * 1000);
  try {
    await loadHtml(win, html);
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margins: { marginType: 'none' },
    });
  } finally {
    clearTimeout(guard);
    if (!win.isDestroyed()) win.destroy();
  }
}

/** html: a whole page; opts: { name: file name without .pdf } → saved path, or null */
async function savePdf(html, { name = 'Pets Medic', minutes } = {}) {
  const pdf = await makePdf(html, minutes);
  const folder = path.join(app.getPath('documents'), 'Pets Medic POS');
  fs.mkdirSync(folder, { recursive: true });
  const safe =
    String(name)
      .replace(/[\/:*?"<>|]+/g, '-')
      .slice(0, 120) || 'document';
  const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow(), {
    title: 'Save as PDF',
    defaultPath: path.join(folder, safe + '.pdf'),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, pdf);
  return filePath;
}

module.exports = { savePdf, makePdf };
