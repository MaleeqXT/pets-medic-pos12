// The owner's own logos and stationery on receipts and printouts (2026-12-06).
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const reports = require('../src/db/reports');
const BRAND = require('../src/brand-data');
const letterhead = require('../src/letterhead');
const {
  receiptPreview,
  statementHtml,
  invoiceA4Html,
  prescriptionData,
  prescriptionHtml,
} = require('../src/main/receipt');

const PM = 'pets_medic';
const KT = 'khosa_traders';
const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });
const cut = at('2026-11-30 23:59:59');
const day = at('2026-12-01 10:00:00');
const ROOT = path.join(__dirname, '..');
const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function seed() {
  const db = openDatabase(':memory:');
  const id = (r) => Number(r.lastInsertRowid);
  const prod = db.prepare(
    'INSERT INTO products (code, name, company, unit, sale_price, is_service, business) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const party = db.prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)');
  const ids = {
    vac: id(prod.run('V1', 'ND vaccine', 'Hipra', 'VIAL', 1000, 0, KT)),
    pill: id(prod.run('M1', 'Dewormer', 'Vet', 'PCS', 200, 0, PM)),
    farm: id(party.run('Green Farm', 'customer', KT)),
    owner: id(party.run('Ayesha', 'customer', PM)),
  };
  transactions.recordOpening(db, cut, {
    kind: 'cash',
    business: KT,
    payment_method: 'Cash',
    amount: 10000,
  });
  transactions.recordOpening(db, cut, {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 10000,
  });
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.vac,
    qty: 100,
    unit_cost: 700,
  });
  transactions.recordOpening(db, cut, {
    kind: 'stock',
    product_id: ids.pill,
    qty: 50,
    unit_cost: 100,
  });
  ids.pet = id(
    db
      .prepare("INSERT INTO pets (party_id, name, species) VALUES (?, 'Billo', 'Cat')")
      .run(ids.owner),
  );
  return { db, ids };
}
// the words of a page, without the embedded pictures
const text = (html) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/g, '')
    .replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, '');
const lastId = (db, t) => db.prepare(`SELECT max(id) AS id FROM ${t}`).get().id;

test('the brand pictures are the owner artwork, embedded so printouts carry them', () => {
  for (const k of [
    'pm-badge',
    'pm-head',
    'pm-foot',
    'pm-bar',
    'pm-pad',
    'kt-logo',
    'kt-head',
    'kt-foot',
    'kt-pad',
  ])
    assert.match(BRAND[k], /^data:image\/(png|jpeg|svg\+xml);base64,/, k);
  for (const f of ['pm-logo.jpg', 'pm-pad.jpg', 'kt-letterhead.jpg', 'kt-logo-mockup.jpg'])
    assert.ok(fs.existsSync(path.join(ROOT, 'src/assets/brand/source', f)), f);
  const pm = letterhead.brand(PM),
    kt = letterhead.brand(KT);
  assert.equal(pm.logo, BRAND['pm-badge']);
  assert.equal(kt.logo, BRAND['kt-logo']);
  assert.equal(pm.pad, BRAND['pm-pad']);
  assert.equal(kt.bar, null); // the orange side bar is Pets Medic only
});

test('an A4 page carries its own business letterhead, top and bottom, never the other', () => {
  const pm = letterhead.a4Page(PM, { title: 'X', body: '<p>hello</p>' });
  assert.ok(
    pm.includes(BRAND['pm-head']) && pm.includes(BRAND['pm-foot']) && pm.includes(BRAND['pm-bar']),
  );
  assert.ok(!pm.includes(BRAND['kt-head']));
  const kt = letterhead.a4Page(KT, { title: 'X', body: '<p>hello</p>' });
  assert.ok(kt.includes(BRAND['kt-head']) && kt.includes(BRAND['kt-foot']));
  assert.ok(!kt.includes(BRAND['pm-head']) && !kt.includes(BRAND['pm-bar']));
  assert.match(kt, /<p>hello<\/p>/);
  assert.match(kt, /size: A4/);
});

test('80 mm receipts show the logo of the business that made the sale', () => {
  const { db, ids } = seed();
  transactions.recordSale(db, day, {
    business: KT,
    customer_id: ids.farm,
    payment_method: 'Credit',
    lines: [{ product_id: ids.vac, qty: 2, unit_price: 1000 }],
  });
  const kt = receiptPreview(db, 'sales', lastId(db, 'sales'));
  assert.equal(kt.business, KT);
  assert.ok(kt.body.includes(BRAND['kt-logo']) && !kt.body.includes(BRAND['pm-badge']));
  transactions.recordOpd(db, day, {
    business: PM,
    payment_method: 'Cash',
    services: [{ name: 'Consultation', fee: 500 }],
  });
  const pm = receiptPreview(db, 'opd', lastId(db, 'opd'));
  assert.ok(pm.body.includes(BRAND['pm-badge']) && !pm.body.includes(BRAND['kt-logo']));
});

// Reads the QR on a page back (jsQR, test-only), proving it scans and what a phone will show.
function readQr(html) {
  const jsQR = require('jsqr');
  const m = html.match(/<svg class="rp-qr"[^>]*viewBox="0 0 (\d+) \d+"[^>]*>.*?<path d="([^"]+)"/);
  assert.ok(m, 'the page has a QR');
  const S = +m[1],
    px = 5,
    W = S * px;
  const rgba = new Uint8ClampedArray(W * W * 4).fill(255);
  for (const seg of m[2].matchAll(/M(\d+) (\d+)h(\d+)/g)) {
    const [x, y, len] = [+seg[1], +seg[2], +seg[3]];
    for (let yy = y * px; yy < (y + 1) * px; yy++)
      for (let xx = x * px; xx < (x + len) * px; xx++) {
        const i = (yy * W + xx) * 4;
        rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
      }
  }
  const got = jsQR(rgba, W, W);
  assert.ok(got, 'the QR scans');
  return got.data;
}

test('Khosa Traders invoice: ledger-style page with logo, address and a QR that scans to the invoice', () => {
  const { db, ids } = seed();
  transactions.recordSale(db, day, {
    business: KT,
    customer_id: ids.farm,
    payment_method: 'Credit',
    lines: [{ product_id: ids.vac, qty: 3, unit_price: 1000 }],
  });
  const id = lastId(db, 'sales');
  const html = invoiceA4Html(db, 'sales', id);
  assert.ok(html.includes(BRAND['kt-logo']) && !html.includes(BRAND['pm-badge']));
  for (const s of [
    'KHOSA TRADERS',
    'Basement 493-A Satellite Town Sargodha',
    '03044022640',
    '03060328064',
    'Sale Invoice',
    'Green Farm',
    'ND vaccine',
    'Net balance',
  ])
    assert.ok(html.includes(s), s);
  assert.match(html, /INV-B1-0+\d/);
  assert.match(html, /Rs&nbsp; 3,000/);
  assert.match(html, /01\/Dec\/2026/); // the ledger's own date style
  assert.doesNotMatch(text(html), /\b700\b|2,100|cost|profit/i); // cost 700 a vial never shows
  assert.doesNotMatch(html, /DUPLICATE/);
  assert.match(invoiceA4Html(db, 'sales', id, { duplicate: true }), /DUPLICATE COPY/);
  const qr = readQr(html);
  for (const s of [
    'KHOSA TRADERS',
    'Sale Invoice INV-B1-',
    'Customer: Green Farm',
    'ND vaccine 3 x 1,000 = 3,000',
    'TOTAL: Rs 3,000',
    'Account balance: Rs 3,000',
  ])
    assert.ok(qr.includes(s), s);
  assert.doesNotMatch(qr, /\b700\b|cost/i);
});

test('Pets Medic A4 copy is the ledger-style page too', () => {
  const { db } = seed();
  transactions.recordOpd(db, day, {
    business: PM,
    payment_method: 'Cash',
    services: [{ name: 'Consultation', fee: 500 }],
  });
  const html = invoiceA4Html(db, 'opd', lastId(db, 'opd'));
  assert.ok(html.includes(BRAND['pm-badge']) && !html.includes(BRAND['kt-logo']));
  assert.ok(!html.includes(BRAND['pm-head']));
  for (const s of ['THE PETS MEDIC', 'OPD Invoice', 'Consultation']) assert.ok(html.includes(s), s);
  assert.match(readQr(html), /THE PETS MEDIC[\s\S]*OPD Invoice OPD-B1-/);
});

test('every document of the app window is put on the ledger template', () => {
  const { reportPage } = require('../src/main/rpformat');
  const info = { biz: PM, title: 'Day report', qr: ['Day report', 'Sales: Rs 100'] };
  const html = reportPage(
    `<!--report-page:${encodeURIComponent(JSON.stringify(info))}--><div class="doc">hello</div>`,
  );
  for (const s of ['THE PETS MEDIC', 'rp-foot', '<div class="doc">hello</div>'])
    assert.ok(html.includes(s), s);
  assert.match(readQr(html), /Sales: Rs 100/);
  assert.equal(reportPage('<p>x</p>'), '<p>x</p>'); // anything else is left alone
});

test('every ledger, of both businesses, is the Customer Ledger page', () => {
  const { db, ids } = seed();
  transactions.recordSale(db, day, {
    business: KT,
    customer_id: ids.farm,
    payment_method: 'Credit',
    lines: [{ product_id: ids.vac, qty: 1, unit_price: 1000 }],
  });
  transactions.recordPayment(db, at('2026-12-02 10:00:00'), {
    party_id: ids.farm,
    direction: 'in',
    amount: 400,
    payment_method: 'Cash',
  });
  const html = statementHtml(db, reports.partyLedger(db, ids.farm, {}), {});
  for (const s of [
    'KHOSA TRADERS',
    'Customer Ledger',
    'From Date :',
    'Green Farm',
    'Previous Balance :',
    'Document Ref.',
    'Document Details',
    'Closing Balance',
    'ND vaccine 1\u00a0×\u00a01,000',
    'Customer Receipt <span class="no">REC-B1-',
    'Slab Total',
  ])
    assert.ok(html.includes(s), s);
  assert.match(html, /INV-B1-0+\d/); // the same number as on the invoice
  assert.match(
    html,
    /<td class="num">Rs&nbsp; 1,000<\/td><td class="num">Rs&nbsp; 400<\/td><td class="num">Rs&nbsp; 600<\/td>/,
  ); // closing
  assert.ok(html.includes(BRAND['kt-logo']));
  const qr = readQr(html);
  assert.ok(
    qr.includes('Customer Ledger: Green Farm') && qr.includes('Closing balance: Rs 600'),
    qr,
  );
  transactions.recordOpd(db, day, {
    business: PM,
    customer_id: ids.owner,
    payment_method: 'Credit',
    services: [{ name: 'Visit', fee: 800 }],
  });
  const pm = statementHtml(db, reports.partyLedger(db, ids.owner, {}), {});
  for (const s of [
    'THE PETS MEDIC',
    'Customer Ledger',
    'OPD Visit <span class="no">OPD-',
    'Visit = 800',
    '0313-7234808',
  ])
    assert.ok(pm.includes(s), s);
  assert.ok(!/KHOSA TRADERS/.test(pm));
});

test('a long invoice keeps its QR short enough to scan, ending with "+ N more"', () => {
  const RP = require('../src/main/rpformat');
  const lines = Array.from({ length: 60 }, (_, i) => `Product number ${i + 1} 10 x 1,000 = 10,000`);
  const t = RP.qrText(lines);
  assert.ok(t.length <= 540);
  assert.match(t, /\+ \d+ more line\(s\)$/);
  assert.match(RP.qrSvg(t), /<svg class="rp-qr"/);
});

test('the prescription is written onto the business pad, with no prices', () => {
  const { db, ids } = seed();
  db.prepare(
    "UPDATE pets SET breed = 'Persian', sex = 'Female', colour = 'White', birth_date = '2024-09-23' WHERE id = ?",
  ).run(ids.pet);
  transactions.recordOpd(db, day, {
    business: PM,
    customer_id: ids.owner,
    pet_id: ids.pet,
    patient: 'Billo',
    doctor: 'Dr. Rashid Khosa',
    payment_method: 'Cash',
    services: [{ name: 'Vaccination', fee: 1500 }],
    lines: [{ product_id: ids.pill, qty: 2, unit_price: 200 }],
    weight_kg: '4.25',
    vaccines: 'Rabies',
    treatment: 'Booster given',
    note: 'Not eating since 2 days',
    next_due: '2027-12-01',
    next_due_for: 'Rabies',
  });
  const id = lastId(db, 'opd');
  const p = prescriptionData(db, id);
  assert.equal(p.date, '01/12/2026');
  assert.equal(p.owner, 'Ayesha');
  assert.equal(p.pet, 'Billo (Cat)');
  assert.equal(p.weight, '4.25 kg');
  assert.equal(p.about, 'Persian, Female, 2 yr 2 mo, White'); // the age on the day of the visit
  assert.equal(p.nextDue, '01/12/2027 — Rabies');
  const html = prescriptionHtml(db, id);
  assert.ok(html.includes(BRAND['pm-pad']));
  for (const s of [
    'Ayesha',
    'Billo (Cat)',
    '4.25 kg',
    'Vaccination',
    'Booster given',
    'Not eating',
    'Dr. Rashid Khosa',
  ])
    assert.ok(html.includes(s), s);
  assert.doesNotMatch(text(html), /1,500|Rs\b/); // a prescription carries no fees
  assert.ok(!html.includes(BRAND['kt-pad']));
  // a Khosa Traders farm visit goes on the Khosa Traders pad
  transactions.recordOpd(db, day, {
    business: KT,
    customer_id: ids.farm,
    payment_method: 'Cash',
    services: [{ name: 'Farm visit', fee: 900 }],
    treatment: 'Coccidiosis suspected',
  });
  const kt = prescriptionHtml(db, lastId(db, 'opd'));
  assert.ok(kt.includes(BRAND['kt-pad']) && !kt.includes(BRAND['pm-pad']));
  for (const s of ['Green Farm', 'Farm visit', 'Coccidiosis suspected'])
    assert.ok(kt.includes(s), s);
  assert.doesNotMatch(text(kt), /\b900\b/);
});

test('the app shows the logos and offers the A4 copy and prescription', () => {
  const html = src('src/renderer/index.html');
  assert.ok(html.indexOf('../brand-data.js') < html.indexOf('../letterhead.js'));
  assert.ok(html.indexOf('../letterhead.js') < html.indexOf('core.js'));
  const core = src('src/renderer/core.js');
  assert.match(
    core,
    /class="cbrand"><img class="lg" src="\$\{LETTERHEAD\.brand\(shownBusiness\(\)\)\.logo\}"/,
  );
  assert.match(
    core,
    /class="sbrand"><img class="lg" src="\$\{LETTERHEAD\.brand\(shownBusiness\(\)\)\.logo\}"/,
  );
  assert.match(core, /printInvoiceA4\('\$\{table\}',\$\{id\}\)/);
  assert.match(core, /table === "opd" \? `<button class="btn sec" onclick="printPrescription/);
  const docs = src('src/renderer/documents.js');
  assert.match(docs, /LETTERHEAD\.brand\(shownBusiness\(\)\)/);
  assert.match(docs, /function docPrintPage/);
  const pre = src('src/main/preload.js');
  assert.match(pre, /printInvoiceA4: call\('db:printInvoiceA4'\)/);
  assert.match(pre, /printPrescription: call\('db:printPrescription'\)/);
  const pkg = require('../package.json');
  assert.ok(pkg.build.files.includes('!src/assets/brand/source/**'));
});

test('every document keeps a full A4 page length, however little is written on it', () => {
  const docs = src('src/renderer/documents.js');
  assert.match(docs, /aspect-ratio: 210 \/ 297/); // on screen and in saved pictures
  assert.match(docs, /\.doc-foot \{ margin-top: auto !important/); // the bottom band at the foot
  const pm = letterhead.a4Page(PM, { body: 'x' });
  assert.match(pm, /@page \{ size: A4; margin: 0; \}/); // printouts are A4 pages
  assert.ok(pm.includes('.lhp-sheet > .lhp-foot { bottom: 0;')); // footer pinned to the foot of its sheet
  assert.match(prescriptionHtml.toString(), /size: A4/);
});

test('the Khosa Traders letterhead is vector artwork, sharp at any size, with the same wording', () => {
  const KT = require('../scripts/kt-letterhead-svg');
  for (const k of ['kt-head', 'kt-foot', 'kt-pad'])
    assert.match(BRAND[k], /^data:image\/svg\+xml;base64,/, k);
  const head = KT.ktHead(BRAND['kt-logo']);
  for (const s of [
    'KHOSA TRADERS',
    'ANIMAL HEALTH PROFESSIONALS',
    'Dr Rashid Khosa',
    'Dr Nadir Khosa',
    '0306-0328064',
    '0304-4022640',
  ])
    assert.ok(head.includes(s), s);
  assert.match(head, /viewBox="0 0 588 112"/); // the compact band (owner asked for a smaller header)
  assert.doesNotMatch(head, /lengthAdjust="spacingAndGlyphs"/); // letters are never squeezed
  assert.doesNotMatch(head, /<circle/); // the same clean logo as everywhere else
  assert.match(KT.ktFoot(), /493-A Satellite Town Sargodha\. Ph: 048-2154849/);
  const pad = KT.ktPad(BRAND['kt-logo']);
  for (const s of ['>Name<', '>Date<', '>Diagnosis<']) assert.ok(pad.includes(s), s);
});

test('ledgers save as an A4 PDF, and print the same page', () => {
  const has = (text, s) => assert.ok(text.includes(s), s);
  const core = src('src/renderer/core.js');
  has(core, 'onclick="statementPdf()"');
  has(core, 'async function statementPdf(');
  has(core, 'saveLedger("ledgerPdf"');
  has(core, 'call("printStatement", +id');
  has(src('src/renderer/counter.js'), 'onclick="statementPdf(${+id})"');
  has(
    src('src/renderer/documents.js'),
    'async function saveDocPdf(bodyHtml, name, biz = shownBusiness())',
  );
  has(src('src/main/preload.js'), "savePdf: call('db:savePdf')");
  const pdf = src('src/main/pdf.js');
  has(pdf, 'printToPDF(');
  assert.match(pdf, /printBackground: true/);
  assert.match(pdf, /preferCSSPageSize: true/);
});

test('the Khosa Traders logo is traced vector outlines, so zooming a PDF never breaks its edges', () => {
  assert.match(BRAND['kt-logo'], /^data:image\/svg\+xml;base64,/);
  const svg = Buffer.from(BRAND['kt-logo'].split(',')[1], 'base64').toString();
  assert.equal((svg.match(/<path /g) || []).length, 2); // navy and orange, each one outline set
  assert.match(svg, /linearGradient/); // the orange keeps its light-to-deep shading
  assert.match(svg, /<image href="data:image\/png/); // only the hen and chick stay a picture
  assert.ok(fs.existsSync(path.join(ROOT, 'src/assets/brand/kt-logo.png'))); // raster copy kept
});

test('on-screen documents keep their plain look; the letterhead is only for print, PDF and picture', () => {
  const d = src('src/renderer/documents.js');
  assert.ok(d.includes('${docCss(docScreenAccent())}${SCREEN_CSS}'));
  assert.ok(d.includes('.doc .lh-img,.doc .lh-bar{display:none}'));
  assert.ok(d.includes('.on-page{display:none}.on-screen{display:inline}'));
});

test('a long printout: letterhead top band on the first page only, bottom band on the last page only', () => {
  const H = require('../src/main/htmlfile');
  const pm = letterhead.a4Page(PM, {
    title: 'X',
    body: '<table><tbody><tr><td>1</td></tr></tbody></table>',
  });
  // the page blocks scripts of its own; only the app's layout step runs in the print window
  assert.ok(pm.includes("script-src 'none'"));
  assert.equal(H.isLetterheadPage(pm), true);
  assert.equal(H.printPrefs(pm).javascript, true);
  assert.equal(H.printPrefs('<html><body>receipt</body></html>').javascript, false); // no scripts at all
  assert.ok(!pm.includes('position: fixed')); // fixed bands would repeat on every page
  const p = letterhead.PAGINATE;
  assert.ok(p.includes("if (i === 0) p.s.appendChild(img('.lhp-head'"));
  assert.ok(p.includes("if (last) p.s.appendChild(img('.lhp-foot'"));
  assert.ok(p.includes('pages = run(pages.length - 1)')); // rows move on so the footer always fits
  assert.ok(src('src/main/htmlfile.js').includes('executeJavaScript(letterhead.PAGINATE)'));
});
