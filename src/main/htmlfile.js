// Loads a whole HTML page into a hidden window from a short-lived temp file. A data: URL has a
// size limit, and printouts now carry the letterhead pictures inside the page.
// Letterhead pages (src/letterhead.js a4Page) are then laid out on A4 sheets: top band on the
// first sheet, bottom band on the last. Only those pages get JavaScript, and the page itself
// blocks every script of its own (Content-Security-Policy), so only our layout step runs.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const letterhead = require('../letterhead');

/** True for a page made by a4Page (it needs the layout step). */
const isLetterheadPage = (html) => String(html).includes('<div id="lh-src"');

/** webPreferences for a hidden print/PDF window showing `html`. */
function printPrefs(html) {
  return { sandbox: true, contextIsolation: true, javascript: isLetterheadPage(html) };
}

async function loadHtml(win, html) {
  const file = path.join(
    os.tmpdir(),
    `pmpos-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.html`,
  );
  fs.writeFileSync(file, html);
  try {
    await win.loadFile(file);
    if (isLetterheadPage(html)) await win.webContents.executeJavaScript(letterhead.PAGINATE);
  } finally {
    setTimeout(() => fs.rm(file, { force: true }, () => {}), 2000);
  }
}

module.exports = { loadHtml, printPrefs, isLetterheadPage };
