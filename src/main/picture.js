// Saves a document (customer statement, day summary) as a PNG picture, so it can be sent on
// WhatsApp or kept. The page is drawn in a hidden off-screen window at double size for sharp
// text, then the owner/cashier picks where to save it. Nothing goes online.

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, dialog } = require('electron');
const { loadHtml, isLetterheadPage } = require('./htmlfile');

// A4 is 210 mm = 794 css pixels wide. Pages made for printing (a letterhead page, the Khosa
// Traders ledger) are drawn exactly as the PDF shows them: the ledger gets its @page margins as
// padding, and letterhead sheets are stacked with a thin grey line between pages.
const A4_PX = 794;
const isPrintPage = (html) => isLetterheadPage(html) || String(html).includes('.rp-head');
function picturePage(html) {
  if (!isPrintPage(html)) return html;
  const css = isLetterheadPage(html)
    ? '@media screen{.lhp-sheet+.lhp-sheet{border-top:4px solid #c9cdd2}}'
    : '@media screen{body{width:210mm;box-sizing:border-box;padding:9mm 9mm 14mm}.rp-foot{left:9mm;right:9mm;bottom:6mm}}';
  return String(html).replace('</head>', `<style>${css}</style></head>`);
}

// Drawn at 3x the page size (an A4 page becomes about 2160 x 3050 pixels, print quality); very
// long documents drop to 2x so the picture stays within what the screen capture can make.
const ZOOM = 3;
const MAX_PIXELS = 16000;
const MAX_HEIGHT = 8000; // css pixels; longer documents are cut (a statement that long is a report)

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function drawPicture(html, width) {
  const win = new BrowserWindow({
    show: false,
    width: width * ZOOM,
    height: 600,
    // JavaScript stays on: this window measures the page height itself (executeJavaScript), and
    // letterhead pages are laid out on sheets. Our pages carry no scripts of their own.
    webPreferences: { sandbox: true, contextIsolation: true, javascript: true, offscreen: true },
  });
  // The hidden window must never outlive the job.
  const guard = setTimeout(() => !win.isDestroyed() && win.destroy(), 60 * 1000);
  try {
    await loadHtml(win, html);
    // no scrollbars in the picture
    await win.webContents.insertCSS(
      'html,body{overflow:hidden!important}::-webkit-scrollbar{display:none}',
    );
    win.webContents.setZoomFactor(ZOOM);
    await wait(150);
    const height = await win.webContents.executeJavaScript(
      'Math.ceil(document.documentElement.scrollHeight)',
    );
    const h = Math.min(height, MAX_HEIGHT);
    const zoom = h * ZOOM <= MAX_PIXELS ? ZOOM : 2;
    if (zoom !== ZOOM) win.webContents.setZoomFactor(zoom);
    win.setSize(width * zoom, h * zoom);
    await wait(400);
    let image = await win.webContents.capturePage();
    if (image.isEmpty()) {
      // Some systems only hand over the off-screen frame through the paint event.
      image = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), 3000);
        win.webContents.once('paint', (_event, _dirty, frame) => {
          clearTimeout(timer);
          resolve(frame);
        });
        win.webContents.invalidate();
      });
    }
    if (!image || image.isEmpty()) throw new Error('Could not draw the picture');
    return image.toPNG();
  } finally {
    clearTimeout(guard);
    if (!win.isDestroyed()) win.destroy();
  }
}

/** html: a whole page; opts: { name: file name without .png, width: page width in px } */
async function savePicture(html, { name = 'Pets Medic', width = 720 } = {}) {
  const w = isPrintPage(html) ? A4_PX : Math.max(320, Math.min(Number(width) || 720, 1400));
  const png = await drawPicture(picturePage(html), w);
  const folder = path.join(app.getPath('pictures'), 'Pets Medic POS');
  fs.mkdirSync(folder, { recursive: true });
  const safe =
    String(name)
      .replace(/[\\/:*?"<>|]+/g, '-')
      .slice(0, 120) || 'picture';
  const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow(), {
    title: 'Save as picture',
    defaultPath: path.join(folder, safe + '.png'),
    filters: [{ name: 'Picture (PNG)', extensions: ['png'] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, png);
  return filePath;
}

module.exports = { savePicture, drawPicture, picturePage, isPrintPage, A4_PX };
