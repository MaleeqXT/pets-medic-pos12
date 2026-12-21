// Khosa Traders' pages. The ledger follows the sample the owner chose on 2026-12-20 (ledgerHtml,
// below). Invoices keep the layout of the Retail Plus "Customer Ledger" page (2026-12-06): logo on the left, business name, address and phones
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

// ---- the account ledger --------------------------------------------------------------------
// Laid out like the sample ledger the owner chose (2026-12-20): one boxed entry per voucher with
// its items underneath, Dr in green, Cr in red, the total row, then the unpaid balance by days.

const LEDGER_CSS = `
  @page { size: A4; margin: 9mm 9mm 8mm; }
  html, body { margin: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font: 10.5px/1.4 Verdana, "DejaVu Sans", Arial, sans-serif; color: #000; }
  .rp-head { display: flex; align-items: flex-end; justify-content: space-between; padding-bottom: 1.5mm;
    border-bottom: 1mm solid #1f4f9e; font-size: 20px; line-height: 1; }
  .lg-who { display: flex; justify-content: space-between; align-items: flex-start; gap: 6mm; margin: 5mm 2mm 2mm; }
  .lg-who h1 { font-size: 20px; line-height: 1.25; margin: 0 0 1mm; }
  .lg-who .lg-period { font-weight: 700; }
  .lg-who .lg-acc { font-size: 14.5px; margin-top: 1mm; }
  .lg-marks { display: flex; gap: 3mm; flex: none; }
  .lg-marks img { width: 22mm; height: 22mm; object-fit: contain; }
  .lg-open { text-align: right; margin: 0 2mm 1.5mm; }
  table.lg { width: calc(100% - 1mm); margin: 0 auto; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  .lg th, .lg td { border: .5mm solid #ddd; padding: 1.1mm 1.3mm; }
  .lg th { font-weight: 700; text-align: center; }
  .lg td { font-weight: 700; vertical-align: middle; overflow-wrap: anywhere; }
  .lg tbody { break-inside: avoid; }
  .lg .mid { text-align: center; }
  .lg .num { text-align: right; white-space: nowrap; overflow-wrap: normal; }
  .lg .items { font-weight: 400; font-style: italic; }
  .dr { color: #17803d; } .cr { color: #a01c1c; }
  .lg .undo td { color: #a01c1c; }
  table.lg-slabs { width: 97%; margin: 8mm auto 0; border-collapse: collapse; break-inside: avoid;
    font-variant-numeric: tabular-nums; }
  .lg-slabs th, .lg-slabs td { border: .5mm solid #ddd; padding: 1.5mm 1mm; text-align: center; white-space: nowrap; }
  table.rp-page { width: 100%; border-collapse: collapse; }
  table.rp-page > tfoot > tr > td { height: 12mm; padding: 0; } /* room for the foot on every page */
  table.rp-page > tbody > tr > td { padding: 0; }
  .rp-foot { position: fixed; left: 0; right: 0; bottom: 0; display: flex; justify-content: space-between; gap: 6mm;
    border-top: .3mm solid #bbb; padding-top: 1.5mm; font-size: 9px; }
`;
const amt = (v) =>
  (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (v) =>
  Math.abs(Number(v) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  });
/** "2026-11-05 10:20:00" → "05-Nov-2026" */
const dDash = (dt) => dMon(dt).replace(/\//g, '-');

/** One ledger row in words: its voucher number, what it was, and the items on it. */
function voucher(db, r, who, invNo) {
  if (r.old) {
    const no = /\bRP-\S+$/.exec(r.ref);
    const name = no ? r.ref.slice(0, no.index).trim() : r.ref;
    return {
      no: no ? no[0] : '',
      text: r.lines && r.lines.length ? name : [name, r.note].filter(Boolean).join('. '),
      items: r.lines || [],
    };
  }
  const row = (table) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(r.refId) || {};
  const item = (l) => {
    const name = [l.code, l.name].filter(Boolean).join(' - ');
    const off = l.discount ? ` less ${amt(Math.abs(l.discount))}` : '';
    return `${name} : ${amt(l.unit_price)} x ${qtyText(l.qty)}${off} = ${amt(Math.abs(l.line_total))}`;
  };
  const lines = (table, key, discount) =>
    db
      .prepare(
        `SELECT p.code, p.name, l.qty, l.unit_price, ${discount} AS discount, l.line_total
          FROM ${table} l JOIN products p ON p.id = l.product_id WHERE l.${key} = ? ORDER BY l.id`,
      )
      .all(r.refId)
      .map(item);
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
        no: invNo(r.refId),
        text: `Sale Invoice to ${who}`,
        items: [
          ...lines('sale_lines', 'sale_id', 'l.discount'),
          ...(x.discount ? [`Bill discount ${amt(Math.abs(x.discount))}`] : []),
          ...part(x.total, x.paid, x.payment_method),
        ],
      };
    },
    sale_returns: () => ({
      no: `SR-${r.refId}`,
      text: `Goods returned by ${who}`,
      items: lines('sale_return_lines', 'return_id', '0'),
    }),
    opd() {
      const x = row('opd');
      return {
        no: `OPD-${r.refId}`,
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
        no: `${came ? 'CRV' : 'CPV'}-${r.refId}`,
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
    opening_entries: () => ({ no: `OB-${r.refId}`, text: 'Opening Balance', items: [] }),
    purchases: () => ({ no: `PUR-${r.refId}`, text: `Purchase from ${who}`, items: [] }),
    purchase_returns: () => ({ no: `PR-${r.refId}`, text: `Returned to ${who}`, items: [] }),
    vouchers: () => ({ no: `JV-${r.refId}`, text: r.note ? '' : 'Journal voucher', items: [] }),
  }[r.refTable];
  const v = made ? made() : { no: String(r.refId ?? ''), text: r.ref, items: [] };
  const text = [r.reversal ? `Reversal. ${v.text}` : v.text, r.note].filter(Boolean).join('. ');
  return { ...v, text };
}

/** The unpaid balance by days, at the foot of the ledger. side(amount) adds the Dr / Cr mark. */
function slabTable(slabs, side) {
  const cols = [...slabs.columns, { label: 'Slab Total', amount: slabs.total }];
  return `<table class="lg-slabs"><thead><tr>${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody><tr>${cols.map((c) => `<td>${side(c.amount)}</td>`).join('')}</tr></tbody></table>`;
}

function ledgerHtml(db, partyId, { from, to } = {}, given) {
  const branchId = Number(getSetting(db, 'current_branch_id', '1'));
  const saleBranch = (sid) =>
    db.prepare('SELECT branch_id FROM sales WHERE id = ?').get(sid)?.branch_id ?? branchId;
  const invNo = (id) => `INV-B${saleBranch(id)}-${String(id).padStart(6, '0')}`; // as printed on the invoice
  // given = the statement already read (with the Retail Plus rows, where there are any)
  const L = given && given.slabs ? given : fullLedger(db, partyId, { from, to });
  const sup = L.party.type === 'supplier';
  const h = HEAD[L.party.business] || HEAD.khosa_traders;
  const drOf = (r) => (sup ? r.decrease : r.increase);
  const crOf = (r) => (sup ? r.increase : r.decrease);
  // An old ledger that was never brought into these books does not count in the totals.
  const counted = L.history && !L.history.chained ? L.rows.filter((r) => !r.old) : L.rows;
  const debit = counted.reduce((a, r) => a + drOf(r), 0);
  const credit = counted.reduce((a, r) => a + crOf(r), 0);
  // A customer who owes is Dr; a supplier we owe is Cr.
  const mark = (v) => (Math.abs(v) < 0.005 ? '' : v > 0 === !sup ? 'Dr' : 'Cr');
  const bal = (v) => `${amt(Math.abs(v))} ${mark(v)}`.trim();
  const tone = (v) => (mark(v) === 'Cr' ? 'cr' : 'dr');
  const side = (v) => amt(Math.abs(v)) + (mark(v) ? ` <b class="${tone(v)}">${mark(v)}</b>` : '');

  const fromD = from || (L.rows[0] ? L.rows[0].datetime : getSetting(db, 'cutoff_date', ''));
  const toD = to || L.slabs.asOf;
  const period = `Showing from ${fromD ? dDash(fromD) : 'Start'} To ${dDash(toD)}`;
  const vouchers = L.rows.map((r) => voucher(db, r, L.party.name, invNo));
  const qrLines = [
    h.name,
    `Ledger: ${L.party.name}`,
    `${dDash(fromD || toD)} to ${dDash(toD)}`,
    `Opening balance: Rs ${bal(L.broughtForward)}`,
    `Dr: Rs ${amt(debit)}  Cr: Rs ${amt(credit)}`,
    `Closing balance: Rs ${bal(L.balance)}`,
    ...L.rows
      .map(
        (r, i) =>
          `${dDash(r.datetime)} ${vouchers[i].no} ${r.increase ? '+' + amt(r.increase) : '-' + amt(r.decrease)} = ${bal(r.balance)}`,
      )
      .slice(-12),
  ];
  const rows = L.rows
    .map((r, i) => {
      const v = vouchers[i];
      const span = v.items.length ? ' rowspan="2"' : '';
      return `<tbody${r.reversal ? ' class="undo"' : ''}><tr><td${span}>${i + 1}</td><td class="mid">${dDash(r.datetime)}</td><td class="mid">${esc(v.no)}</td><td>${esc(v.text)}</td><td class="num"${span}><span class="dr">${amt(drOf(r))}</span></td><td class="num"${span}><span class="cr">${amt(crOf(r))}</span></td><td class="num"${span}><span class="${tone(r.balance)}">${bal(r.balance)}</span></td></tr>${span ? `<tr><td colspan="3" class="items">${v.items.map(esc).join('<br>')}</td></tr>` : ''}</tbody>`;
    })
    .join('');
  const stamp = new Date()
    .toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
    .toUpperCase();
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(`Ledger ${L.party.name}`)}</title><style>${LEDGER_CSS}</style></head><body>
  <table class="rp-page"><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>
  <div class="rp-head">Ledger</div>
  <div class="lg-who">
    <div>
      <h1>${esc(h.name)}</h1>
      <div class="lg-period">${esc(period)}</div>
      <div class="lg-acc"><b>Account:</b> ${esc(L.party.name)}</div>
      ${L.party.phone ? `<div>${esc(L.party.phone)}</div>` : ''}
    </div>
    <div class="lg-marks"><img src="${letterhead.brand(L.party.business).logo}" alt="">${qrSvg(qrText(qrLines), 22)}</div>
  </div>
  <div class="lg-open">Opening Balance : <b>${bal(L.broughtForward)}</b></div>
  <table class="lg">
    <colgroup><col style="width:5%"><col style="width:13%"><col style="width:15%"><col style="width:26%"><col style="width:12.5%"><col style="width:12.5%"><col style="width:16%"></colgroup>
    <thead><tr><th>Sr#</th><th>Voucher Date</th><th>Voucher No.</th><th>Narration</th><th>Dr</th><th>Cr</th><th>Closing Balance</th></tr></thead>
    ${rows || '<tbody><tr><td colspan="7" class="mid">No entries in this period</td></tr></tbody>'}
    <tbody><tr><td colspan="4" class="mid">Total</td><td class="num">${amt(debit)}</td><td class="num">${amt(credit)}</td><td class="num">${bal(L.balance)}</td></tr></tbody>
  </table>
  ${slabTable(L.slabs, side)}
  </td></tr></tbody></table>
  <div class="rp-foot"><div><b>${esc(h.name)}</b> · ${h.lines.map(esc).join(' · ')}</div><div><b>Last Updated: ${esc(stamp)}</b></div></div>
</body></html>`;
}

module.exports = { invoiceHtml, ledgerHtml, qrSvg, qrText, dMon, HEAD };
