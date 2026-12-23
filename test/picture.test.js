// "Save as picture" saves the same page as the PDF (owner, 2026-12-06).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const letterhead = require('../src/letterhead');
const { statementHtml } = require('../src/main/receipt');
const { picturePage, isPrintPage } = require('../src/main/picture');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });

test('the KT ledger and a letterhead page are drawn as print pages', () => {
  const db = openDatabase(':memory:');
  const farm = Number(
    db
      .prepare(
        "INSERT INTO parties (name, type, business) VALUES ('Green Farm', 'customer', 'khosa_traders')",
      )
      .run().lastInsertRowid,
  );
  transactions.recordOpening(db, at('2026-11-30 23:59:59'), {
    kind: 'party',
    party_id: farm,
    amount: 500,
  });
  const kt = statementHtml(db, reports.partyLedger(db, farm, {}), {});
  assert.ok(isPrintPage(kt));
  const ktPic = picturePage(kt);
  assert.match(ktPic, /padding:9mm 9mm 14mm/); // the PDF's @page margins
  assert.ok(ktPic.includes('Previous Balance'));

  const pad = letterhead.a4Page('pets_medic', { title: 'x', body: '<p>Hello</p>' });
  assert.ok(isPrintPage(pad));
  assert.match(picturePage(pad), /\.lhp-sheet\+\.lhp-sheet/);
  // any other page is left as it was
  assert.equal(
    picturePage('<html><head></head><body>x</body></html>'),
    '<html><head></head><body>x</body></html>',
  );
});

test('picture buttons save the PDF page', () => {
  const docs = src('src/renderer/documents.js');
  const fn = docs.slice(docs.indexOf('async function saveDocPicture'));
  assert.match(fn.slice(0, 300), /docPrintPage\(bodyHtml, name, biz\)/);
  const core = src('src/renderer/core.js');
  assert.match(core, /async function statementPicture[\s\S]{0,120}saveLedger\("ledgerPicture"/);
  assert.match(src('src/renderer/counter.js'), /onclick="statementPicture\(/);
  assert.match(src('src/main/ipc.js'), /db:ledgerPicture[\s\S]{0,200}savePicture\(ledgerPageOf/);
  assert.match(src('src/main/preload.js'), /ledgerPicture: call\('db:ledgerPicture'\)/);
});

test('the picture window can measure every page (scripts on, no scrollbars)', () => {
  // 0.2.38 turned scripts off for the KT ledger, so measuring the height failed ("Script failed to execute")
  const pic = src('src/main/picture.js');
  assert.match(pic, /javascript: true/);
  assert.doesNotMatch(pic, /printPrefs\(html\)/);
  assert.match(pic, /overflow:hidden!important/);
});
