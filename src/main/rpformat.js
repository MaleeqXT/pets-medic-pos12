// Customer invoices and the customer ledger in the owner's chosen layout (the Retail Plus
// "Customer Ledger" page he uses, 2026-12-06): logo on the left, business name, address and phones
// in the middle, a QR code on the right, a heavy rule; then the title, the fields, a dark-headed
// table with shaded rows and a dark closing bar; the printed time at the foot. A4, all vector
// (text, rules and the QR), so it is sharp printed or saved as PDF.
//
// The QR holds the document itself as plain text: any phone camera shows it with no internet
// (the app is offline; nothing is uploaded anywhere). Owner's choice, 2026-12-06.

const QRCode = require('qrcode');
const letterhead = require('../letterhead');
const { getSetting } = require('../db/state');
const reports = require('../db/reports');

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const n = (v) => (Math.round(Number(v || 0)) || 0).toLocaleString('en-PK');
const q = (v) => Number(v || 0).toLocaleString('en-PK', { maximumFractionDigits: 3 });
const rs = (v) => `Rs&nbsp; ${n(v)}`;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-11-05 10:20:00" → "05/Nov/2026" (the ledger's own date style) */
const dMon = (dt) => `${dt.slice(8, 10)}/${MON[Number(dt.slice(5, 7)) - 1]}/${dt.slice(0, 4)}`;
const tm = (dt) => dt.slice(11, 16);

// The business as it appears at the top of the page (Khosa Traders, from its own ledger page).
// The Pets Medic keeps its prescription-pad letterhead (receipt.js), so it has no entry here.
const HEAD = {
  khosa_traders: {
    name: 'KHOSA TRADERS',
    lines: ['Basement 493-A Satellite Town Sargodha', '03044022640', '03060328064'],
  },
};

/** A QR code as an SVG (dark squares merged per row, so it stays crisp at any size). */
function qrSvg(text, sizeMm = 27) {
  const qr = QRCode.create(String(text), { errorCorrectionLevel: 'M' });
  const N = qr.modules.size;
  const d = qr.modules.data;
  const quiet = 2;
  let path = '';
  for (let y = 0; y < N; y++) {
    let x = 0;
    while (x < N) {
      if (!d[y * N + x]) {
        x++;
        continue;
      }
      let e = x;
      while (e < N && d[y * N + e]) e++;
      path += `M${x + quiet} ${y + quiet}h${e - x}v1h${x - e}z`;
      x = e;
    }
  }
  const S = N + quiet * 2;
  return `<svg class="rp-qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${sizeMm}mm" height="${sizeMm}mm" shape-rendering="crispEdges"><rect width="${S}" height="${S}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
/** QR text kept short enough to scan easily from paper (long lists end with "+ N more"). */
function qrText(lines, max = 520) {
  const out = [];
  let len = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (len + l.length + 1 > max) {
      out.push(`+ ${lines.length - i} more line(s)`);
      break;
    }
    out.push(l);
    len += l.length + 1;
  }
  return out.join('\n');
}

const CSS = `
  @page { size: A4; margin: 9mm 9mm 8mm; }
  html, body { margin: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font: 11.5px Arial, Helvetica, sans-serif; color: #000; }
  .rp-head { display: grid; grid-template-columns: 34mm 1fr 34mm; align-items: center; gap: 4mm;
    padding: 1mm 1mm 2.5mm; border-bottom: 2px solid #000; }
  .rp-logo { width: 30mm; height: 30mm; object-fit: contain; }
  .rp-biz { text-align: center; }
  .rp-biz h1 { font-size: 22px; font-weight: 700; margin: 0 0 4mm; letter-spacing: .02em; }
  .rp-biz div { font-size: 13.5px; line-height: 1.3; }
  .rp-qr { display: block; margin-left: auto; }
  .rp-title { text-align: center; font-size: 18px; font-weight: 700; margin: 3mm 0 2.5mm; }
  .rp-dup { text-align: center; font-weight: 700; letter-spacing: .1em; margin: -1mm 0 2mm; }
  .rp-fields { display: grid; grid-template-columns: 34mm 1fr 38mm 1fr; gap: 1.6mm 2mm; margin: 0 1mm 2.5mm;
    font-size: 13px; font-weight: 700; align-items: baseline; }
  .rp-fields .v { font-weight: 700; }
  .rp-fields .r { text-align: right; }
  table.rp { width: 100%; border-collapse: separate; border-spacing: 2px 0; font-variant-numeric: tabular-nums; }
  table.rp th { background: #4a4a4a; color: #fff; font-weight: 700; font-size: 11.5px; text-align: left;
    padding: 2.4mm 2mm; }
  table.rp td { padding: 2.2mm 2mm; vertical-align: middle; font-size: 11.5px; line-height: 1.25; }
  table.rp tbody tr:nth-child(even) td { background: #e6e6e6; }
  table.rp .num { text-align: right; white-space: nowrap; }
  table.rp tfoot td { background: #4a4a4a; color: #fff; font-weight: 700; font-size: 12.5px; padding: 2.4mm 2mm; }
  table.rp tr { break-inside: avoid; }
  .rp-sum { margin: 3mm 0 0 auto; width: 44%; font-size: 13px; border-collapse: collapse; }
  .rp-sum td { padding: 1.4mm 2mm; }
  .rp-sum td + td { text-align: right; font-weight: 700; white-space: nowrap; }
  .rp-sum tr.big td { background: #4a4a4a; color: #fff; font-weight: 700; font-size: 14px; }
  .rp-note { margin: 3mm 1mm 0; font-size: 12px; }
  .rp-sign { display: flex; gap: 20mm; margin: 18mm 1mm 0; }
  .rp-sign div { flex: 1; border-top: 1px solid #000; padding-top: 1mm; text-align: center; font-size: 11.5px; }
  .rp-thanks { text-align: center; margin-top: 6mm; font-size: 12px; }
  table.rp-page { width: 100%; border-collapse: collapse; }
  table.rp-page > tfoot > tr > td { height: 9mm; padding: 0; } /* room for the foot line on every page */
  table.rp-page > tbody > tr > td { padding: 0; }
  .rp-foot { position: fixed; left: 0; right: 0; bottom: 0; display: flex; gap: 6mm; font-size: 9.5px; font-weight: 700; }
  .rp-foot div { flex: 1; border-bottom: 1px solid #000; padding-bottom: 1mm; }
  .rp-foot div + div { text-align: right; }
`;

function page(biz, { title, qr, body, printedAt }) {
  const h = HEAD[biz] || HEAD.khosa_traders;
  const now = printedAt ? new Date(printedAt.replace(' ', 'T')) : new Date();
  const stamp = now
    .toLocaleString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
    .replace(' at ', ' ');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
  <div class="rp-head">
    <img class="rp-logo" src="${letterhead.brand(biz).logo}" alt="">
    <div class="rp-biz"><h1>${esc(h.name)}</h1>${h.lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>
    ${qrSvg(qr)}
  </div>
  <table class="rp-page"><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>${body}</td></tr></tbody></table>
  <div class="rp-foot"><div>${esc(stamp)}</div><div>${esc(h.name)}</div></div>
</body></html>`;
}

// ---- the invoice ----------------------------------------------------------------------------

const KIND = {
  sales: 'Sale Invoice',
  opd: 'OPD Invoice',
  sale_returns: 'Sale Return',
  payments: 'Customer Receipt',
  vouchers: 'Voucher',
  orders: 'Order',
};

/** The customer's balance just before and just after this entry (null if no account). */
function balanceAround(db, table, id) {
  if (!['sales', 'opd', 'sale_returns', 'payments'].includes(table)) return null;
  const rec = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  const pid = rec && (rec.customer_id ?? rec.party_id);
  if (!pid) return null;
  const L = reports.partyLedger(db, pid, {});
  const rows = L.rows.filter((r) => r.refTable === table && r.refId === id);
  if (!rows.length) {
    const before = L.rows.filter((r) => r.datetime <= rec.datetime);
    const b = before.length ? before[before.length - 1].balance : L.broughtForward;
    return { before: b, after: b };
  }
  const first = L.rows.indexOf(rows[0]);
  const before = first > 0 ? L.rows[first - 1].balance : L.broughtForward;
  return { before, after: rows[rows.length - 1].balance };
}

/** receiptData() comes from receipt.js (the same facts the 80 mm receipt prints). */
function invoiceHtml(db, d, table, id, { duplicate = false, footer } = {}) {
  const kind = KIND[table] || 'Receipt';
  const bal = balanceAround(db, table, id);
  const who = d.customerHtml ? String(d.customer).replace(/<[^>]*>/g, '') : d.customer;
  const totals = d.totals.some((t) => t[2] === 'grand')
    ? d.totals
    : d.totals.map((t, i) => (i === 0 ? [t[0], t[1], 'grand'] : t));
  const grand = totals.find((t) => t[2] === 'grand');
  const qrLines = [
    (HEAD[d.business] || HEAD.khosa_traders).name,
    `${kind} ${d.title}`,
    `Date: ${dMon(d.datetime)} ${tm(d.datetime)}`,
    ...(who ? [`Customer: ${who}`] : []),
    ...d.lines.map((l) => `${l.name} ${q(l.qty)} x ${n(l.price)} = ${n(l.amount)}`),
    ...totals.map(([k, v]) => `${k.replace(/ Rs$/, '')}: Rs ${n(v)}`),
    ...(bal ? [`Account balance: Rs ${n(bal.after)}`] : []),
  ];
  const fields = [
    ['Invoice No :', esc(d.title), 'Date :', `${dMon(d.datetime)} ${tm(d.datetime)}`],
    ['Customer :', esc(who || 'Walk-in'), 'Branch :', esc(d.branch)],
    ...(d.doctor || d.cashier
      ? [
          [
            d.doctor ? 'Doctor :' : '',
            esc(d.doctor || ''),
            d.cashier ? 'Cashier :' : '',
            esc(d.cashier || ''),
          ],
        ]
      : []),
  ];
  const body = `
  <div class="rp-title">${esc(kind)}</div>
  ${duplicate ? '<div class="rp-dup">DUPLICATE COPY</div>' : ''}
  <div class="rp-fields">${fields.map(([a, b, c, e]) => `<div>${a}</div><div class="v">${b}</div><div>${c}</div><div class="v r">${e}</div>`).join('')}</div>
  ${
    d.lines.length
      ? `<table class="rp"><thead><tr><th style="width:9mm">Sr.</th><th>Product</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Discount</th><th class="num">Amount</th></tr></thead>
  <tbody>${d.lines
    .map(
      (l, i) =>
        `<tr><td>${i + 1}</td><td>${esc(l.name)}</td><td class="num">${q(l.qty)}${l.unit ? ' ' + esc(l.unit) : ''}</td><td class="num">${rs(l.price)}</td><td class="num">${l.disc ? rs(l.disc) : ''}</td><td class="num">${rs(l.amount)}</td></tr>`,
    )
    .join('')}</tbody>
  <tfoot><tr><td>${d.lines.length}</td><td colspan="4" class="num">${esc(grand ? grand[0].replace(/ Rs$/, '') : 'Total')}</td><td class="num">${rs(grand ? grand[1] : 0)}</td></tr></tfoot></table>`
      : ''
  }
  <table class="rp-sum">
    ${totals
      .filter((t) => !(d.lines.length && t[2] === 'grand'))
      .filter((t) => !(t[0] === 'Subtotal' && grand && Math.abs(t[1] - grand[1]) < 0.005))
      .map(
        ([k, v, g]) =>
          `<tr class="${g === 'grand' ? 'big' : ''}"><td>${esc(k.replace(/ Rs$/, ''))}</td><td>${rs(v)}</td></tr>`,
      )
      .join('')}
    ${d.method ? `<tr><td>Paid by</td><td>${esc(d.method)}</td></tr>` : ''}
    ${bal ? `<tr><td>Previous balance</td><td>${rs(bal.before)}</td></tr><tr class="big"><td>Net balance</td><td>${rs(bal.after)}</td></tr>` : ''}
  </table>
  ${d.note ? `<div class="rp-note"><b>Note:</b> ${esc(d.note)}</div>` : ''}
  <div class="rp-sign">${(d.signatures && d.signatures.length ? d.signatures : ['Received by', 'Authorised by']).map((s) => `<div>${esc(s)}</div>`).join('')}</div>
  ${footer ? `<div class="rp-thanks">${esc(footer)}</div>` : ''}`;
  return page(d.business, { title: `${kind} ${d.title}`, qr: qrText(qrLines), body });
}

// ---- the customer ledger --------------------------------------------------------------------

/** What each ledger line was: the products on a bill, or how a payment came in. */
function details(db, r) {
  const prod = db.prepare('SELECT name, code FROM products WHERE id = ?');
  const it = (p, qty, price) =>
    `${p?.name || '?'}${p?.code ? ` [${p.code}]` : ''} ( ${q(qty)}@${n(price)} )`; // [barcode]
  try {
    if (r.refTable === 'sales')
      return db
        .prepare('SELECT product_id, qty, unit_price FROM sale_lines WHERE sale_id = ?')
        .all(r.refId)
        .map((l) => it(prod.get(l.product_id), Math.abs(l.qty), l.unit_price));
    if (r.refTable === 'sale_returns')
      return db
        .prepare('SELECT product_id, qty, unit_price FROM sale_return_lines WHERE return_id = ?')
        .all(r.refId)
        .map((l) => 'Return: ' + it(prod.get(l.product_id), Math.abs(l.qty), l.unit_price));
    if (r.refTable === 'opd') {
      const o = db.prepare('SELECT services FROM opd WHERE id = ?').get(r.refId);
      const svc = JSON.parse(o?.services || '[]').map((x) => x.name);
      const meds = db
        .prepare('SELECT product_id, qty, unit_price FROM opd_lines WHERE opd_id = ?')
        .all(r.refId)
        .map((l) => it(prod.get(l.product_id), Math.abs(l.qty), l.unit_price));
      return [...svc, ...meds];
    }
    if (r.refTable === 'payments') {
      const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(r.refId);
      if (p)
        return [
          `Customer Receipt Voucher # ${p.id}` + (p.payment_method ? ` — ${p.payment_method}` : ''),
        ];
    }
  } catch {
    /* an older entry without detail: the note below is enough */
  }
  return [];
}

const REF_NAME = {
  sales: 'Sale Invoice #',
  sale_returns: 'Sale Return #',
  opd: 'OPD #',
  payments: 'Customer Receipt #',
  opening_entries: 'Opening Balance',
  purchases: 'Purchase Invoice #',
  purchase_returns: 'Purchase Return #',
  vouchers: 'Voucher #',
};

function ledgerHtml(db, partyId, { from, to } = {}, given) {
  const branchId = Number(getSetting(db, 'current_branch_id', '1'));
  const saleBranch = (sid) =>
    db.prepare('SELECT branch_id FROM sales WHERE id = ?').get(sid)?.branch_id ?? branchId;
  const invNo = (id) => `INV-B${saleBranch(id)}-${String(id).padStart(6, '0')}`;
  const L = given || reports.partyLedger(db, partyId, { from, to }); // given = with the Retail Plus rows
  const p = db.prepare('SELECT * FROM parties WHERE id = ?').get(partyId) || {};
  const sup = L.party.type === 'supplier';
  const debit = L.rows.reduce((a, r) => a + (sup ? r.decrease : r.increase), 0);
  const credit = L.rows.reduce((a, r) => a + (sup ? r.increase : r.decrease), 0);
  const first = L.rows[0]?.datetime;
  const fromD = from ? from + ' 00:00' : first || getSetting(db, 'cutoff_date', '') || '';
  const toD = to ? to + ' 00:00' : new Date().toISOString().slice(0, 10) + ' 00:00';
  const biz = L.party.business;
  const qrLines = [
    (HEAD[biz] || HEAD.khosa_traders).name,
    `${sup ? 'Supplier' : 'Customer'} Ledger: ${L.party.name}`,
    `${fromD ? dMon(fromD) : 'Start'} to ${dMon(toD)}`,
    `Previous balance: Rs ${n(L.broughtForward)}`,
    `Debit: Rs ${n(debit)}  Credit: Rs ${n(credit)}`,
    `Closing balance: Rs ${n(L.balance)}`,
    ...L.rows
      .slice(-12)
      .map(
        (r) =>
          `${dMon(r.datetime)} ${r.ref} ${r.increase ? '+' + n(r.increase) : '-' + n(r.decrease)} = ${n(r.balance)}`,
      ),
  ];
  const rows = L.rows
    .map((r) => {
      const det = r.old ? r.lines || [] : details(db, r);
      const lines = [...det, ...(r.note && !det.length ? [r.note] : [])];
      const dr = sup ? r.decrease : r.increase;
      const cr = sup ? r.increase : r.decrease;
      const no = r.refTable === 'sales' ? invNo(r.refId) : r.refId; // the number printed on the invoice
      const ref = REF_NAME[r.refTable]
        ? REF_NAME[r.refTable] + (r.refTable === 'opening_entries' ? '' : ' ' + no)
        : r.ref;
      return `<tr${r.reversal ? ' style="color:#a00"' : ''}><td>${dMon(r.datetime)}${r.old || r.refTable === 'opening_entries' ? '' : '<br>' + tm(r.datetime)}</td><td>${esc(ref)}${r.reversal ? '<br>(reversal)' : ''}</td><td>${lines.map(esc).join('<br>') || '&nbsp;'}</td><td class="num">${rs(dr)}</td><td class="num">${rs(cr)}</td><td class="num">${rs(r.balance)}</td></tr>`;
    })
    .join('');
  const body = `
  <div class="rp-title">${sup ? 'Supplier' : 'Customer'} Ledger</div>
  <div class="rp-fields">
    <div>From Date :</div><div class="v">${fromD ? dMon(fromD) : 'Start'}</div><div>To Date :</div><div class="v">${dMon(toD)}</div>
    <div>Account Name :</div><div class="v">${esc(L.party.name)}${p.phone ? ' <span style="font-weight:400">· ' + esc(p.phone) + '</span>' : ''}</div><div>Previous Balance :</div><div class="v r">${rs(L.broughtForward)}</div>
  </div>
  <table class="rp">
    <thead><tr><th style="width:21mm">Date</th><th style="width:37mm">Document Ref.</th><th>Document Details</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6">No entries in this period</td></tr>'}</tbody>
    <tfoot><tr><td>${L.rows.length}</td><td colspan="2" class="num">Closing Balance</td><td class="num">${rs(debit)}</td><td class="num">${rs(credit)}</td><td class="num">${rs(L.balance)}</td></tr></tfoot>
  </table>`;
  return page(biz, {
    title: `${sup ? 'Supplier' : 'Customer'} Ledger ${L.party.name}`,
    qr: qrText(qrLines),
    body,
  });
}

module.exports = { invoiceHtml, ledgerHtml, qrSvg, qrText, dMon, HEAD };
