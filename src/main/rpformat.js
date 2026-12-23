// The ledger of both businesses and the Khosa Traders invoice, in the layout of the Retail Plus
// "Customer Ledger" page (owner, 2026-12-06; for The Pets Medic's ledgers too 2026-12-23): logo on
// the left, business name, address and phones in the middle, a QR code on the right, a heavy rule;
// then the title, the fields, a dark-headed table with shaded rows and a dark closing bar; the
// printed time at the foot. A4, all vector (text, rules and the QR), so it is sharp printed or
// saved as PDF.
//
// The QR holds the document itself as plain text: any phone camera shows it with no internet
// (the app is offline; nothing is uploaded anywhere). Owner's choice, 2026-12-06.

const QRCode = require('qrcode');
const letterhead = require('../letterhead');
const HEAD = require('../reporthead'); // Pets Medic invoices keep the letterhead
const { NAME, docNumbers } = require('../docnumbers');
const { getSetting } = require('../db/state');
const reports = require('../db/reports');
const { fullLedger } = require('../db/fullledger');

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
  .rp-foot { position: fixed; left: 0; right: 0; bottom: 0; display: grid; grid-template-columns: 1fr auto 1fr; column-gap: 4mm; border-bottom: 1px solid #000; padding-bottom: 1mm; font-size: 9.5px; font-weight: 700; }
  .rp-foot span { font-weight: 400; }
  .rp-foot div:last-child { text-align: right; }
`;

const headHtml = (biz, qr) => {
  const h = HEAD[biz] || HEAD.khosa_traders;
  return `<div class="rp-head">
    <img class="rp-logo" src="${letterhead.brand(biz).logo}" alt="">
    <div class="rp-biz"><h1>${esc(h.name)}</h1>${h.lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>
    ${qr ? qrSvg(qr) : '<div></div>'}
  </div>`;
};
/** The foot of every page: printed time, copyright in the middle, business (owner, 2026-12-23). */
const footHtml = (biz, now = new Date()) => {
  const h = HEAD[biz] || HEAD.khosa_traders;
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
  return `<div class="rp-foot"><div>${esc(stamp)}</div><div>Copyright © ${now.getFullYear()} <span>All rights reserved.</span></div><div>${esc(h.name)}</div></div>`;
};

function page(biz, { title, qr, body, printedAt }) {
  const now = printedAt ? new Date(printedAt.replace(' ', 'T')) : new Date();
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
  ${headHtml(biz, qr)}
  <table class="rp-page"><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>${body}</td></tr></tbody></table>
  ${footHtml(biz, now)}
</body></html>`;
}

/** A document from the app window (docPrintPage in src/renderer/documents.js) on this template.
 *  Any other html comes back as it is. */
function reportPage(html) {
  const m = /^<!--report-page:([^ ]*?)-->/.exec(String(html));
  if (!m) return String(html ?? '');
  const { biz, title, qr } = JSON.parse(decodeURIComponent(m[1]));
  const name = (HEAD[biz] || HEAD.khosa_traders).name;
  return page(biz, {
    title,
    qr: qrText([name, ...(qr || []).map(String)]),
    body: String(html).slice(m[0].length),
  });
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

// ---- the account ledger --------------------------------------------------------------------
// The owner's template (2026-12-23), the same for both businesses and for one account or all of them:
// Date, Document Ref., Document Details, Debit, Credit, Balance. Under it the unpaid balance by days.

const LEDGER_CSS = `${CSS}
  .no { white-space: nowrap; }
  .rp-fields { grid-template-columns: 31mm 1.7fr 36mm 1fr; }
  table.rp-page + table.rp-page { break-before: page; }
  table.rp .end td { background: #4a4a4a !important; color: #fff; font-weight: 700; font-size: 12.5px; padding: 2.4mm 2mm; }
  table.rp .undo td { color: #a00; }
  table.rp td { overflow-wrap: anywhere; }
  table.rp .num, table.rp .day { overflow-wrap: normal; white-space: nowrap; }
  .rp-sub { font-weight: 400; }
  .lg-slabs { margin-top: 6mm; break-inside: avoid; }
  table.rp.lg-slabs th, table.rp.lg-slabs td { text-align: center; white-space: nowrap; font-size: 10.5px; padding: 2mm 1mm; }
`;
/** "Rs 1,309,350"; the paisa only where there are any, so the page always adds up. */
const rsx = (v) => {
  const x = Math.round((Number(v) || 0) * 100) / 100 || 0;
  const digits = Number.isInteger(x) ? 0 : 2;
  return `Rs ${x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const rsCell = (v) => rsx(v).replace(' ', '&nbsp; ');
/** What a ledger row is called in the Document Ref. column. */
const amt = (v) =>
  (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (v) =>
  Math.abs(Number(v) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  });

/** One ledger row in words: its voucher number, what it was, and the items on it. */
function voucher(db, r, who, noOf, costs = false) {
  if (r.old) {
    const no = /\bRP-\S+$/.exec(r.ref);
    const name = no ? r.ref.slice(0, no.index).trim() : r.ref;
    return {
      no: no ? no[0] : '',
      text: r.lines && r.lines.length ? name : [name, r.note].filter(Boolean).join('. '),
      items: r.lines || [],
      ref: r.ref,
      details: r.lines && r.lines.length ? r.lines : [r.note].filter(Boolean),
    };
  }
  const row = (table) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(r.refId) || {};
  const short = new Map(); // an item as the ledger's Document Details words it
  const goods = []; // the same products as figures, for the statement on the screen
  const item = (l) => {
    goods.push({
      code: l.code || '',
      name: l.name,
      unit: l.unit || '',
      qty: Math.abs(l.qty),
      price: l.unit_price,
      amount: Math.abs(l.line_total),
    });
    const name = [l.code, l.name].filter(Boolean).join(' - ');
    const off = l.discount ? ` less ${amt(Math.abs(l.discount))}` : '';
    const text = `${name} : ${amt(l.unit_price)} x ${qtyText(l.qty)}${off} = ${amt(Math.abs(l.line_total))}`;
    const less = l.discount ? ` less ${rsx(Math.abs(l.discount)).slice(3)}` : '';
    short.set(
      text,
      `${l.name} ${q(Math.abs(l.qty))}\u00a0×\u00a0${rsx(l.unit_price).slice(3)}${less}`,
    );
    return text;
  };
  const lines = (table, key, discount) =>
    db
      .prepare(
        `SELECT p.code, p.name, p.unit, l.qty, l.unit_price, ${discount} AS discount, l.line_total
          FROM ${table} l JOIN products p ON p.id = l.product_id WHERE l.${key} = ? ORDER BY l.id`,
      )
      .all(r.refId)
      .map(item);
  // what was bought, at its cost: for the admin only
  const bought = (table, key) =>
    costs
      ? db
          .prepare(
            `SELECT p.code, p.name, p.unit, l.qty, l.unit_cost AS unit_price, 0 AS discount, l.qty * l.unit_cost AS line_total
              FROM ${table} l JOIN products p ON p.id = l.product_id WHERE l.${key} = ? ORDER BY l.id`,
          )
          .all(r.refId)
          .map(item)
      : [];
  // a bill paid in part: only the rest is on this account
  const part = (total, paid, method) =>
    Math.abs(paid) > 0.004
      ? [
          `Bill ${amt(Math.abs(total))}, paid ${amt(Math.abs(paid))} by ${method}, on credit ${amt(Math.abs(total - paid))}`,
        ]
      : [];
  const made = {
    sales() {
      const x = row('sales');
      return {
        no: noOf('sales', r.refId),
        text: `Sale Invoice to ${who}`,
        items: [
          ...lines('sale_lines', 'sale_id', 'l.discount'),
          ...(x.discount ? [`Bill discount ${amt(Math.abs(x.discount))}`] : []),
          ...part(x.total, x.paid, x.payment_method),
        ],
      };
    },
    sale_returns: () => ({
      no: noOf('sale_returns', r.refId),
      text: `Goods returned by ${who}`,
      items: lines('sale_return_lines', 'return_id', '0'),
    }),
    opd() {
      const x = row('opd');
      return {
        no: noOf('opd', r.refId),
        text: 'OPD visit',
        items: [
          ...JSON.parse(x.services || '[]').map((v) => `${v.name} = ${amt(Math.abs(v.fee))}`),
          ...lines('opd_lines', 'opd_id', '0'),
          ...part(x.amount, x.paid, x.payment_method),
        ],
      };
    },
    payments() {
      const x = row('payments');
      const came = x.direction === 'in';
      const how = Math.abs(x.amount) > 0.004 ? ` by ${x.payment_method}` : '';
      return {
        no: noOf('payments', r.refId),
        text: how ? (came ? `Payment received${how}` : `Payment made${how}`) : 'Discount',
        items: [
          ...(x.bank_ref ? [`Bank reference ${x.bank_ref}`] : []),
          ...(x.bank_account ? [`Into ${x.bank_account}`] : []),
          ...(x.discount && how
            ? [`Paid ${amt(Math.abs(x.amount))}, discount ${amt(Math.abs(x.discount))}`]
            : []),
        ],
      };
    },
    opening_entries: () => ({
      no: noOf('opening_entries', r.refId),
      text: 'Opening Balance',
      items: [],
    }),
    purchases: () => ({
      no: noOf('purchases', r.refId),
      text: `Purchase from ${who}`,
      items: bought('purchase_lines', 'purchase_id'),
    }),
    purchase_returns: () => ({
      no: noOf('purchase_returns', r.refId),
      text: `Returned to ${who}`,
      items: bought('purchase_return_lines', 'return_id'),
    }),
    vouchers: () => ({
      no: noOf('vouchers', r.refId),
      text: r.note ? '' : 'Journal voucher',
      items: [],
    }),
  }[r.refTable];
  const v = made ? made() : { no: String(r.refId ?? ''), text: r.ref, items: [] };
  const text = [r.reversal ? `Reversal. ${v.text}` : v.text, r.note].filter(Boolean).join('. ');
  // Entries brought in from Retail Plus have a number here like every other; the one on their old
  // paper is kept in the details.
  const rp =
    /^Retail Plus (?:bill|receipt|purchase|supplier payment) (\d+)(?: \(return\))?(?:, *(.*))?$/.exec(
      r.note || '',
    );
  let said = rp ? rp[2] || '' : r.note || '';
  const pay = r.refTable === 'payments' ? row('payments') : null;
  const name = pay
    ? pay.direction === 'in'
      ? 'Customer Receipt'
      : 'Supplier Payment'
    : NAME[r.refTable] || r.ref;
  // the name on an old bill is not repeated under its items
  if (rp && v.items.length) said = '';
  const opening = r.refTable === 'opening_entries';
  const fromOld = opening && said === 'Opening balance in Retail Plus';
  const ref = opening ? `${name}${fromOld ? ' (Retail Plus)' : ''}` : `${name} ${v.no}`.trim();
  const details = [
    ...(pay && !rp ? [Math.abs(pay.amount) > 0.004 ? pay.payment_method : 'Discount'] : []),
    ...v.items.map((x) => short.get(x) ?? x),
    ...(said && !fromOld && said.trim().toUpperCase() !== String(who).trim().toUpperCase()
      ? [said]
      : []),
    ...(rp ? [`Old no. RP-${rp[1]}`] : []),
  ];
  // products come first in items; what follows them is a remark (discount, bank reference, …)
  return {
    ...v,
    ref,
    details,
    text,
    goods,
    notes: made && r.refTable === 'opd' ? v.items : v.items.slice(goods.length),
  };
}

/** The unpaid balance by days, at the foot of the ledger. */
function slabTable(slabs) {
  const cols = [...slabs.columns, { label: 'Slab Total', amount: slabs.total }];
  return `<table class="rp lg-slabs"><thead><tr>${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody><tr>${cols.map((c) => `<td>${rsCell(c.amount)}</td>`).join('')}</tr></tbody></table>`;
}

/** One ledger row in words, for the lists and Excel (src/main/accountledgers.js). */
const voucherOf = (db, r, who, { costs } = {}) => voucher(db, r, who, docNumbers(db), costs);

function ledgerHtml(db, partyId, { from, to, costs, place } = {}, given) {
  // given = the statement already read (with the Retail Plus rows, where there are any)
  const L = given && given.slabs ? given : fullLedger(db, partyId, { from, to });
  return ledgerBook(
    [ledgerPage(db, L, { from, to, costs, place, qr: true })],
    L.party.business,
    L.party.name,
  );
}
/** The first page of all credit customers' ledgers: everyone who owes, oldest unpaid bill first. */
function creditPage(rows, { business, asOf }) {
  const many = new Set(rows.map((x) => x.src)).size > 1;
  const total = rows.reduce((t, x) => t + x.balance, 0);
  return ledgerSheet(
    business,
    null,
    `<div class="rp-title">Credit Customers</div>
  <div class="rp-fields">
    <div>As On :</div><div class="v">${dMon(asOf)}</div><div>Total Balance :</div><div class="v r">${rsCell(total)}</div>
    <div>Customers :</div><div class="v">${rows.length}</div><div></div><div></div>
  </div>
  <table class="rp">
    <thead><tr><th>Sr.</th><th>Customer</th><th>Unpaid Since</th><th class="num">Days</th><th>Last Paid</th><th class="num">Balance</th></tr></thead>
    <tbody>${rows
      .map(
        (x, i) =>
          `<tr><td>${i + 1}</td><td>${esc(x.name)}${many ? ` (${esc(x.branch)})` : ''}</td><td class="day">${dMon(x.since)}</td><td class="num">${x.days}</td><td class="day">${x.lastPaid ? dMon(x.lastPaid) : 'never'}</td><td class="num">${rsCell(x.balance)}</td></tr>`,
      )
      .join('')}
    <tr class="end"><td>${rows.length}</td><td colspan="4" class="num">Total Balance</td><td class="num">${rsCell(total)}</td></tr></tbody>
  </table>`,
  );
}

/** One account (or list) of the document, with the business's heading. */
const ledgerSheet = (business, qr, body) =>
  `<table class="rp-page"><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>${headHtml(business, qr)}${body}</td></tr></tbody></table>`;

/** The pages of one or more accounts as a document: each account starts on its own page. */
function ledgerBook(pages, business, name = '') {
  let css = LEDGER_CSS;
  let html = pages.join('\n');
  if (pages.length > 1) {
    // Hundreds of accounts: the logo is in the document once, not again on every account's page.
    const { logo } = letterhead.brand(business);
    html = html.replaceAll(
      `<img class="rp-logo" src="${logo}" alt="">`,
      '<div class="rp-logo"></div>',
    );
    css += `div.rp-logo { background: url("${logo}") center / contain no-repeat; }`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(`Ledger ${name}`.trim())}</title><style>${css}</style></head><body>
  ${html}
  ${footHtml(business)}
</body></html>`;
}
/** One account's ledger. qr: with the QR code; place: the branch, where there is more than one. */
function ledgerPage(db, L, { from, to, costs, qr, place } = {}) {
  const noOf = docNumbers(db);
  const sup = L.party.type === 'supplier';
  const h = HEAD[L.party.business] || HEAD.khosa_traders;
  const drOf = (r) => (sup ? r.decrease : r.increase);
  const crOf = (r) => (sup ? r.increase : r.decrease);
  // An old ledger that was never brought into these books does not count in the totals.
  const counted = L.history && !L.history.chained ? L.rows.filter((r) => !r.old) : L.rows;
  const debit = counted.reduce((a, r) => a + drOf(r), 0);
  const credit = counted.reduce((a, r) => a + crOf(r), 0);
  const kind = sup ? 'Supplier Ledger' : 'Customer Ledger';
  const fromD = from || (L.rows[0] ? L.rows[0].datetime : getSetting(db, 'cutoff_date', ''));
  const toD = to || L.slabs.asOf;
  const vouchers = L.rows.map((r) => r.written || voucher(db, r, L.party.name, noOf, costs));
  const qrLines = [
    h.name,
    `${kind}: ${L.party.name}`,
    `${dMon(fromD || toD)} to ${dMon(toD)}`,
    `Previous balance: ${rsx(L.broughtForward)}`,
    `Debit: ${rsx(debit)}  Credit: ${rsx(credit)}`,
    `Closing balance: ${rsx(L.balance)}`,
    ...L.rows
      .map(
        (r, i) =>
          `${dMon(r.datetime)} ${vouchers[i].ref} ${r.increase ? '+' + rsx(r.increase).slice(3) : '-' + rsx(r.decrease).slice(3)} = ${rsx(r.balance).slice(3)}`,
      )
      .slice(-12),
  ];
  const rows = L.rows
    .map((r, i) => {
      const v = vouchers[i];
      return `<tr${r.reversal ? ' class="undo"' : ''}><td class="day">${dMon(r.datetime)}</td><td>${esc(v.ref).replace(/\S*-\d+$/, (no) => `<span class="no">${no}</span>`)}${r.reversal ? '<br>(reversal)' : ''}</td><td>${v.details.map(esc).join('<br>') || '&nbsp;'}</td><td class="num">${rsCell(drOf(r))}</td><td class="num">${rsCell(crOf(r))}</td><td class="num">${rsCell(r.balance)}</td></tr>`;
    })
    .join('');
  const phone = /0{7}/.test(L.party.phone || '') ? '' : L.party.phone; // not a made-up 92000…
  const sub = [phone, place].filter(Boolean).join(' · ');
  return ledgerSheet(
    L.party.business,
    qr ? qrText(qrLines) : null,
    `<div class="rp-title">${kind}</div>
  <div class="rp-fields">
    <div>From Date :</div><div class="v">${fromD ? dMon(fromD) : 'Start'}</div><div>To Date :</div><div class="v">${dMon(toD)}</div>
    <div>Account Name :</div><div class="v">${esc(L.party.name)}${sub ? `<div class="rp-sub">${esc(sub)}</div>` : ''}</div><div>Previous Balance :</div><div class="v r">${rsCell(L.broughtForward)}</div>
  </div>
  <table class="rp">
    <thead><tr><th style="width:21mm">Date</th><th style="width:36mm">Document Ref.</th><th>Document Details</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6">No entries in this period</td></tr>'}
    <tr class="end"><td>${L.rows.length}</td><td colspan="2" class="num">Closing Balance</td><td class="num">${rsCell(debit)}</td><td class="num">${rsCell(credit)}</td><td class="num">${rsCell(L.balance)}</td></tr></tbody>
  </table>
  ${slabTable(L.slabs)}`,
  );
}

module.exports = {
  reportPage,
  invoiceHtml,
  ledgerHtml,
  ledgerPage,
  ledgerBook,
  creditPage,
  voucherOf,
  qrSvg,
  qrText,
  dMon,
  HEAD,
};
