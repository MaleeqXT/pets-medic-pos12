// Customer receipts (80 mm roll or any printer). Built in the main process from the saved
// record, so a receipt always shows exactly what is in the books — and never cost or profit.

const { BrowserWindow } = require('electron');
const { getSetting, getUi } = require('../db/state');
const { loadHtml, printPrefs } = require('./htmlfile');
const letterhead = require('../letterhead');
const rpFormat = require('./rpformat');
const { placeName } = require('../db/branches');
const { docNumbers, docNo } = require('../docnumbers');

const BUSINESS_NAMES = { pets_medic: 'The Pets Medic', khosa_traders: 'Khosa Traders' };
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
// Amounts in whole rupees; q() keeps decimals for quantities.
const n = (v) => (Math.round(Number(v || 0)) || 0).toLocaleString('en-PK');
// weights sold loose keep the gram: 0.769 KG
const q = (v) => Number(v || 0).toLocaleString('en-PK', { maximumFractionDigits: 3 });

function receiptData(db, table, id) {
  const of = ['sales', 'opd', 'sale_returns', 'payments', 'vouchers', 'orders'].includes(table)
    ? db.prepare(`SELECT business FROM ${table} WHERE id = ?`).pluck().get(id)
    : null;
  // a clinic whose entries were made on another branch's PC keeps its own name
  const own =
    of &&
    db
      .prepare(
        `SELECT b.name FROM ${table} x JOIN branches b ON b.id = x.branch_id WHERE x.id = ? AND b.business = ?`,
      )
      .pluck()
      .get(id, of);
  const branch = own || placeName(db, of, BUSINESS_NAMES[of]);
  // the number of any document (src/docnumbers.js), as in the ledgers and the search
  const noOf = docNumbers(db);
  const invNo = (n) => noOf('sales', n);
  const cashier = (uid) =>
    uid ? db.prepare('SELECT name FROM users WHERE id = ?').get(uid)?.name : null;
  const party = (pid) =>
    pid ? db.prepare('SELECT name FROM parties WHERE id = ?').get(pid)?.name : null;
  const prod = db.prepare('SELECT name, unit, sell_by_weight FROM products WHERE id = ?');
  if (table === 'sales') {
    const s = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
    if (!s) throw new Error(`Bill #${id} not found`);
    const lines = db
      .prepare('SELECT * FROM sale_lines WHERE sale_id = ?')
      .all(id)
      .map((l) => {
        const p = prod.get(l.product_id) || {};
        return {
          name: p.name,
          qty: l.qty,
          unit: p.sell_by_weight ? p.unit || 'KG' : '',
          price: l.unit_price,
          disc: l.discount,
          amount: l.line_total,
        };
      });
    const sub = lines.reduce((a, l) => a + l.qty * l.price, 0),
      disc = Math.round((sub - s.total) * 100) / 100;
    const credit = s.payment_method === 'Credit';
    return {
      title: s.reversed_of ? `REVERSAL of ${invNo(s.reversed_of)}` : invNo(s.id),
      business: s.business,
      branch,
      datetime: s.datetime,
      cashier: cashier(s.user_id),
      customer: party(s.customer_id) || 'Walk-in',
      method: null,
      note: s.note,
      lines,
      totals: [
        ['Subtotal', sub],
        ...(Math.abs(disc) > 0.005 ? [['Discount', -disc]] : []),
        ['TOTAL Rs', s.total, 'grand'],
        ...(credit ? [] : [[s.payment_method, s.paid]]),
        ...(s.total - s.paid > 0.005 ? [['On account', s.total - s.paid]] : []),
      ],
    };
  }
  if (table === 'opd') {
    const o = db.prepare('SELECT * FROM opd WHERE id = ?').get(id);
    if (!o) throw new Error(`OPD #${id} not found`);
    const svc = JSON.parse(o.services || '[]').map((x) => ({
      name: x.name,
      qty: 1,
      unit: '',
      price: x.fee,
      disc: 0,
      amount: x.fee,
    }));
    const meds = db
      .prepare('SELECT * FROM opd_lines WHERE opd_id = ?')
      .all(id)
      .map((l) => ({
        name: prod.get(l.product_id)?.name,
        qty: l.qty,
        unit: '',
        price: l.unit_price,
        disc: 0,
        amount: l.line_total,
      }));
    return {
      title: o.reversed_of ? `REVERSAL of ${noOf('opd', o.reversed_of)}` : noOf('opd', o.id),
      business: o.business,
      branch,
      datetime: o.datetime,
      customer: [o.patient, party(o.customer_id)].filter(Boolean).join(' — ') || 'Walk-in',
      doctor: o.doctor,
      method: o.payment_method,
      note: o.note,
      lines: [...svc, ...meds],
      totals: [
        ['Total', o.amount],
        ['Received', o.paid],
        ...(o.amount - o.paid > 0.005 ? [['On account', o.amount - o.paid]] : []),
      ],
    };
  }
  if (table === 'sale_returns') {
    const r = db.prepare('SELECT * FROM sale_returns WHERE id = ?').get(id);
    if (!r) throw new Error(`Return #${id} not found`);
    return {
      title: `RETURN ${noOf('sale_returns', r.id)} (bill ${invNo(r.sale_id)})`,
      business: r.business,
      branch,
      datetime: r.datetime,
      customer: party(r.customer_id) || 'Walk-in',
      method: r.refund_method === 'Account' ? 'Customer account' : r.refund_method,
      note: r.note,
      lines: db
        .prepare('SELECT * FROM sale_return_lines WHERE return_id = ?')
        .all(id)
        .map((l) => ({
          name: prod.get(l.product_id)?.name,
          qty: l.qty,
          unit: '',
          price: l.unit_price,
          disc: 0,
          amount: l.line_total,
        })),
      totals: [
        ['Returned', r.total],
        [
          r.refund_method === 'Account' ? 'Taken off balance' : 'Refunded',
          r.refund_method === 'Account' ? r.total : r.refund,
        ],
      ],
    };
  }
  if (table === 'payments') {
    const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
    if (!p) throw new Error(`Payment #${id} not found`);
    const isIn = p.direction === 'in';
    const kind = isIn ? 'RECEIPT VOUCHER' : 'PAYMENT VOUCHER';
    const balance = db
      .prepare(
        `SELECT coalesce(sum(${isIn ? 'debit - credit' : 'credit - debit'}), 0) AS b FROM ledger
      WHERE party_id = ? AND account = ? AND (datetime < ? OR (datetime = ? AND id <= (SELECT max(id) FROM ledger WHERE ref_table = 'payments' AND ref_id = ?)))`,
      )
      .get(p.party_id, isIn ? 'ar' : 'ap', p.datetime, p.datetime, p.id).b;
    return {
      title: p.reversed_of
        ? `REVERSAL of ${noOf('payments', p.reversed_of)}`
        : `${kind} ${noOf('payments', p.id)}`,
      business: p.business,
      branch,
      datetime: p.datetime,
      customer: (isIn ? 'Received from: ' : 'Paid to: ') + (party(p.party_id) || ''),
      method: p.payment_method,
      note: p.note,
      lines: [],
      totals: [
        [isIn ? 'Amount received' : 'Amount paid', p.amount],
        ...(p.discount ? [[isIn ? 'Discount allowed' : 'Discount received', p.discount]] : []),
        [isIn ? 'Balance still owed' : 'Balance we still owe', balance],
      ],
      signatures: isIn ? ['Received by'] : ['Paid by', 'Receiver'],
    };
  }
  if (table === 'vouchers') {
    const v = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(id);
    if (!v) throw new Error(`Voucher #${id} not found`);
    if (v.kind === 'journal') throw new Error('Journal vouchers are printed from Reports');
    const dest = {
      Safe: 'Safe',
      Bank: 'Bank',
      drawings: 'Owner (drawings)',
      other_business: BUSINESS_NAMES[v.to_business] || 'Other business',
    }[v.destination];
    const title = {
      cashout: 'CASH-OUT SLIP',
      transfer: 'TRANSFER VOUCHER',
      income: 'OTHER INCOME',
    }[v.kind];
    return {
      title: v.reversed_of
        ? `REVERSAL of ${noOf('vouchers', v.reversed_of)}`
        : `${title} ${noOf('vouchers', v.id)}`,
      business: v.business,
      branch,
      datetime: v.datetime,
      customer:
        v.kind === 'cashout'
          ? `From ${v.from_method} to ${dest}${v.taken_by ? '<br>Taken by: ' + esc(v.taken_by) : ''}`
          : v.kind === 'transfer'
            ? `From ${v.from_method} to ${v.to_method}`
            : `Into ${v.to_method}`,
      customerHtml: true,
      method: v.from_method || v.to_method,
      note: v.note,
      lines: [],
      totals: [['Amount', v.amount]],
      signatures: v.kind === 'cashout' ? ['Handed over by', 'Taken by'] : ['Signature'],
    };
  }
  if (table === 'orders') {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!o) throw new Error(`Order #${id} not found`);
    const lines = db
      .prepare('SELECT * FROM order_lines WHERE order_id = ?')
      .all(id)
      .map((l) => {
        const p = prod.get(l.product_id) || {};
        return {
          name: p.name,
          qty: l.qty,
          unit: p.unit || '',
          price: l.price,
          disc: 0,
          amount: l.qty * l.price,
        };
      });
    const total = lines.reduce((a, l) => a + l.amount, 0);
    return {
      title: `${o.kind === 'purchase' ? 'ORDER TO SUPPLIER' : 'SALES ORDER'} ${noOf('orders', o.id)}${o.status !== 'open' ? ' (' + o.status.toUpperCase() + ')' : ''}`,
      business: o.business,
      branch,
      datetime: o.datetime,
      customer: (o.kind === 'purchase' ? 'To: ' : 'Customer: ') + (party(o.party_id) || ''),
      method: null,
      note: o.note,
      lines,
      totals: total ? [['Estimated total', total]] : [],
      signatures: ['Authorised by'],
    };
  }
  throw new Error('Nothing to print for this entry');
}

// 03-12-2026 11:42 from "2026-12-03 11:42:10"
const dmy = (dt) => `${dt.slice(8, 10)}/${dt.slice(5, 7)}/${dt.slice(0, 4)} ${dt.slice(11, 16)}`;
// The receipt as a style sheet and a body (the screen preview shows the same parts).
const RECEIPT_CSS = `
  .rc { font: 12.5px/1.45 Consolas, "Courier New", monospace; width: 72mm; margin: 0 auto; color: #000; }
  .rc h1 { font-size: 15px; text-align: center; margin: 0 0 2px; letter-spacing: .04em; }
  .rc .c { text-align: center; } .rc .s { font-size: 11.5px; }
  .rc hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  .rc .ln { display: flex; justify-content: space-between; gap: 8px; } .rc .ln > :last-child { white-space: nowrap; text-align: right; }
  .rc .it { margin: 0 0 5px; } .rc .grand { font-weight: bold; font-size: 15px; margin: 3px 0; }
  .rc .lg { display: block; width: 24mm; height: auto; margin: 0 auto 3px; }
  .rc .dup { text-align: center; font-weight: bold; font-size: 13px; margin: 4px 0; }
`;
function receiptParts(db, table, id, { duplicate = false } = {}) {
  const d = receiptData(db, table, id);
  const ui = getUi(db);
  const header = String(ui.receiptHeader || '')
    .split(/\r?\n/)
    .filter(Boolean);
  const totals = d.totals.some((t) => t[2] === 'grand')
    ? d.totals
    : d.totals.map((t, i) => (i === 0 ? [t[0], t[1], 'grand'] : t));
  const body = `<div class="rc">
      <img class="lg" src="${letterhead.brand(d.business).logo}" alt="">
      <h1>${esc(String(BUSINESS_NAMES[d.business] || d.business).toUpperCase())}</h1>
      <div class="c">${esc(d.branch)}${header.length ? ' · ' + header.map(esc).join(' · ') : ''}</div><hr>
    ${duplicate ? '<div class="dup">*** DUPLICATE COPY ***</div>' : ''}
      <div>${esc(d.title)} · ${esc(dmy(d.datetime))}</div>
      <div>${d.cashier ? 'Cashier: ' + esc(d.cashier) + ' · ' : ''}${d.customerHtml ? d.customer : (table === 'sales' || table === 'sale_returns' ? 'Cust: ' : '') + esc(d.customer)}${d.doctor ? '<br>Doctor: ' + esc(d.doctor) : ''}</div><hr>
    ${
      d.lines.length
        ? d.lines
            .map(
              (l) => `<div class="it">
        <div>${esc(l.name)}</div>
        <div class="ln"><span>${q(l.qty)}${l.unit ? ' ' + esc(l.unit) : ''} x ${n(l.price)}${l.disc ? ' - ' + n(l.disc) : ''}</span><span>${n(l.amount)}</span>
        </div>
      </div>`,
            )
            .join('') + '<hr>'
        : ''
    }
    ${totals
      .map(
        ([
          k,
          v,
          kind,
        ]) => `<div class="ln ${kind === 'grand' ? 'grand' : ''}"><span>${esc(k)}</span><span>${n(v)}</span>
      </div>`,
      )
      .join('')}
    ${d.method ? `<div class="ln"><span>Paid by</span><span>${esc(d.method)}</span></div>` : ''}
    ${d.note ? `<div class="s" style="margin-top:4px">Note: ${esc(d.note)}</div>` : ''}
    ${(d.signatures || []).map((sg) => `<div class="s" style="margin-top:22px">${esc(sg)}: ______________</div>`).join('')}<hr>
      <div class="c">${esc(ui.receiptFooter ?? 'Thank you!')}</div>
    </div>`;
  return { title: d.title, business: d.business, css: RECEIPT_CSS, body };
}
function receiptHtml(db, table, id, opts = {}) {
  const p = receiptParts(db, table, id, opts);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.title)}</title><style>@page { margin: 3mm; } body { margin: 0; }${p.css}</style></head><body>${p.body}</body></html>`;
}
/** What the receipt will look like (for the on-screen preview): marked duplicate if printed before. */
function receiptPreview(db, table, id) {
  const printed = db
    .prepare('SELECT count(*) AS n FROM print_log WHERE ref_table = ? AND ref_id = ?')
    .get(table, id).n;
  return receiptParts(db, table, id, { duplicate: printed > 0 });
}

/** Prints to the default printer (silent) or shows the print dialog. Resolves true when sent.
 *  Every print is logged; from the second print on the slip says DUPLICATE COPY. */
function printReceipt(db, table, id, { silent, user_id } = {}) {
  const printed = db
    .prepare('SELECT count(*) AS n FROM print_log WHERE ref_table = ? AND ref_id = ?')
    .get(table, id).n;
  const html = receiptHtml(db, table, id, { duplicate: printed > 0 });
  return printHtml(html, { silent, width: 320 }).then((ok) => {
    if (ok)
      db.prepare('INSERT INTO print_log (ref_table, ref_id, user_id) VALUES (?, ?, ?)').run(
        table,
        id,
        user_id ?? null,
      );
    return ok;
  });
}

/** A customer's or supplier's ledger on A4 (src/main/rpformat.js; costs only for the admin). */
const statementHtml = (db, st, { from, to, costs, place } = {}) =>
  rpFormat.ledgerHtml(db, st.party.id, { from, to, costs, place }, st);

// ---- A4 copies -------------------------------------------------------------------------
/** Any saved bill / OPD / return / payment / voucher / order as an A4 page in the owner's ledger
 *  template with the QR (src/main/rpformat.js); The Pets Medic too since 2026-12-23. */
function invoiceA4Html(db, table, id, { duplicate = false } = {}) {
  const d = receiptData(db, table, id);
  return rpFormat.invoiceHtml(db, d, table, id, {
    duplicate,
    footer: getUi(db).receiptFooter ?? 'Thank you!',
  });
}
/** Prints the A4 copy (print dialog). Logged like a receipt, so a second copy says DUPLICATE. */
function printInvoiceA4(db, table, id, { user_id } = {}) {
  const printed = db
    .prepare('SELECT count(*) AS n FROM print_log WHERE ref_table = ? AND ref_id = ?')
    .get(table, id).n;
  const html = invoiceA4Html(db, table, id, { duplicate: printed > 0 });
  return printHtml(html, { silent: false }).then((ok) => {
    if (ok)
      db.prepare('INSERT INTO print_log (ref_table, ref_id, user_id) VALUES (?, ?, ?)').run(
        table,
        id,
        user_id ?? null,
      );
    return ok;
  });
}

// ---- Prescriptions, written onto each business's own pad ----------------------------------
// The Pets Medic pad (owner, pet, weight, history, Rx, follow-up) and the Khosa Traders pad
// (name, date, diagnosis, the rest). Places are measured on the pad pictures in pixels and
// given as % so the writing lands on the printed lines at any size. No prices on either.
const PADS = { pets_medic: { w: 1286, h: 1600 }, khosa_traders: { w: 588, h: 750 } };
const placer = (pad) => (x, y, w, h) =>
  `left:${((x / pad.w) * 100).toFixed(2)}%;top:${((y / pad.h) * 100).toFixed(2)}%;` +
  (w ? `width:${((w / pad.w) * 100).toFixed(2)}%;` : '') +
  (h ? `height:${((h / pad.h) * 100).toFixed(2)}%;` : '');
const ddmmyyyy = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
// "Persian, Female, 2 yr 3 mo, White": the pet as it was on the day of the visit.
function petAbout(pet, day) {
  let age = '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(pet.birth_date || '')) {
    const [y, m, d] = pet.birth_date.split('-').map(Number);
    const [ty, tm, td] = day.slice(0, 10).split('-').map(Number);
    const n = Math.max(0, (ty - y) * 12 + tm - m - (td < d ? 1 : 0));
    age = [n >= 12 ? `${Math.floor(n / 12)} yr` : '', n % 12 || !n ? `${n % 12} mo` : '']
      .filter(Boolean)
      .join(' ');
  }
  return [pet.breed, pet.sex, age, pet.colour].filter(Boolean).join(', ');
}
function prescriptionData(db, id) {
  const o = db.prepare('SELECT * FROM opd WHERE id = ?').get(id);
  if (!o) throw new Error(`OPD #${id} not found`);
  if (o.reversed_of) throw new Error('A reversal has no prescription');
  const pet = o.pet_id ? db.prepare('SELECT * FROM pets WHERE id = ?').get(o.pet_id) : null;
  const owner = o.customer_id
    ? db.prepare('SELECT name FROM parties WHERE id = ?').get(o.customer_id)?.name
    : null;
  const prod = db.prepare('SELECT name FROM products WHERE id = ?');
  const meds = db
    .prepare('SELECT product_id, qty FROM opd_lines WHERE opd_id = ?')
    .all(id)
    .map((l) => ({ name: prod.get(l.product_id)?.name || '', qty: l.qty }));
  let services = [];
  let vaccines = [];
  try {
    services = JSON.parse(o.services || '[]')
      .map((x) => x.name)
      .filter(Boolean);
  } catch {
    /* old rows */
  }
  try {
    vaccines = JSON.parse(o.vaccines || '[]').filter(Boolean);
  } catch {
    /* old rows */
  }
  return {
    business: o.business,
    date: ddmmyyyy(o.datetime),
    owner: owner || '',
    pet: pet ? pet.name + (pet.species ? ` (${pet.species})` : '') : o.patient || '',
    about: pet ? petAbout(pet, o.datetime) : '',
    weight: o.weight_kg ? q(o.weight_kg) + ' kg' : '',
    history: o.note || '',
    services,
    meds,
    vaccines,
    treatment: o.treatment || '',
    nextDue: o.next_due
      ? ddmmyyyy(o.next_due) + (o.next_due_for ? ' — ' + o.next_due_for : '')
      : '',
    doctor: o.doctor || '',
    no: docNo('opd', o),
  };
}
function prescriptionHtml(db, id) {
  const p = prescriptionData(db, id);
  const pad = PADS[p.business] || PADS.pets_medic;
  const at = placer(pad);
  const items = [
    ...(p.about ? [`<div class="about">${esc(p.about)}</div>`] : []),
    ...p.services.map((s) => `<div>• ${esc(s)}</div>`),
    ...p.meds.map((m) => `<div>• ${esc(m.name)} <span class="qty">× ${q(m.qty)}</span></div>`),
    ...(p.vaccines.length
      ? [`<div class="gap">Vaccines given: ${esc(p.vaccines.join(', '))}</div>`]
      : []),
  ];
  let fields;
  if (p.business === 'khosa_traders') {
    const name = [p.owner, p.pet].filter(Boolean).join(' — ');
    const main = [
      ...(p.history ? [`<div class="pre">${esc(p.history)}</div>`] : []),
      ...(items.length ? [`<div class="${p.history ? 'gap' : ''}">${items.join('')}</div>`] : []),
      ...(p.nextDue ? [`<div class="gap">Next visit: ${esc(p.nextDue)}</div>`] : []),
    ].join('');
    fields = `
  <div class="f" style="${at(60, 150, 355)}">${esc(name)}</div>
  <div class="f" style="${at(486, 150, 96)}">${esc(p.date)}</div>
  <div class="f box small pre" style="${at(16, 254, 134, 440)}">${esc(p.treatment)}</div>
  <div class="f box rx" style="${at(172, 190, 404, 480)}">${main}</div>
  ${p.doctor ? `<div class="f" style="${at(300, 684, 276)};text-align:right">${esc(p.doctor)}</div>` : ''}`;
  } else {
    const rx = [
      ...items,
      ...(p.treatment ? [`<div class="gap pre">${esc(p.treatment)}</div>`] : []),
    ].join('');
    fields = `
  <div class="f" style="${at(1092, 226, 176)}">${esc(p.date)}</div>
  <div class="f" style="${at(262, 284, 214)}">${esc(p.owner)}</div>
  <div class="f" style="${at(594, 284, 166)}">${esc(p.pet)}</div>
  <div class="f" style="${at(858, 284, 118)}">${esc(p.weight)}</div>
  <div class="f box small" style="${at(94, 418, 248, 320)}">${esc(p.history)}</div>
  <div class="f box rx" style="${at(392, 456, 860, 790)}">${rx}</div>
  <div class="f box tiny" style="${at(94, 1238, 256, 50)}">${esc(p.nextDue)}</div>
  ${p.doctor ? `<div class="f" style="${at(880, 1262, 380)};text-align:right">${esc(p.doctor)}</div>` : ''}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>Prescription ${p.no}</title><style>
  @page { size: A4; margin: 0; }
  html, body { margin: 0; background: #fff; }
  .pad { position: relative; width: 210mm; height: ${((210 * pad.h) / pad.w).toFixed(1)}mm; overflow: hidden; }
  .pad > img { position: absolute; inset: 0; width: 100%; height: 100%; }
  .f { position: absolute; font: 11pt "Segoe UI", Arial, sans-serif; color: #111; line-height: 1.35;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .box { white-space: normal; overflow: hidden; }
  .about { font-size: 10pt; color: #444; margin-bottom: 1.5mm; }
  .rx { font-size: 12pt; } .rx .qty { color: #444; } .gap { margin-top: 3mm; } .pre { white-space: pre-wrap; }
  .small { font-size: 9.5pt; } .tiny { font-size: 8.5pt; line-height: 1.2; }
</style></head><body><div class="pad">
  <img src="${letterhead.brand(p.business).pad}" alt="">${fields}
</div></body></html>`;
}

function printHtml(html, { silent, width = 800 } = {}) {
  const win = new BrowserWindow({
    show: false,
    width,
    height: 600,
    webPreferences: printPrefs(html),
  });
  const done = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  // The hidden print window must never outlive the job: if the printer never answers, drop it.
  const guard = setTimeout(done, 5 * 60 * 1000);
  return loadHtml(win, html).then(
    () =>
      new Promise((resolve, reject) => {
        win.webContents.print(
          { silent: !!silent, printBackground: true, margins: { marginType: 'none' } },
          (ok, reason) => {
            clearTimeout(guard);
            done();
            if (ok || reason === 'cancelled') resolve(ok);
            else reject(new Error('Printing failed: ' + reason));
          },
        );
      }),
    (e) => {
      clearTimeout(guard);
      done();
      throw e;
    },
  );
}

// Delivery note for stock sent to another branch: what was sent, no cost, two signatures.
function transferNoteHtml(note) {
  const rows = note.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.code)}</td><td>${esc(l.name)}</td><td style="text-align:right">${esc(l.qty)} ${esc(l.unit || '')}</td><td style="text-align:right">________</td>
          </tr>`,
    )
    .join('');
  return `<html><body style="font-family:Arial;font-size:13px;padding:24px">
    <h2 style="margin:0">STOCK TRANSFER ${esc(note.transfer_no)}</h2>
    <p>From <b>${esc(note.from_branch.name)}</b> to <b>${esc(note.to_branch.name)}</b> · ${esc(note.date)}${note.note ? ' · ' + esc(note.note) : ''}</p>
    <table style="width:100%;border-collapse:collapse" border="1" cellpadding="5">
      <thead>
        <tr><th>Code</th><th>Item</th><th>Sent</th><th>Received</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <p style="margin-top:40px">Sent by: ____________________ &nbsp;&nbsp;&nbsp; Received by: ____________________</p>
    <p style="font-size:11px;color:#666">The receiving branch brings this in with Transfers → Receive, using the transfer file sent with the goods.</p></body></html>`;
}

module.exports = {
  receiptHtml,
  receiptPreview,
  printReceipt,
  statementHtml,
  printHtml,
  transferNoteHtml,
  invoiceA4Html,
  printInvoiceA4,
  prescriptionData,
  prescriptionHtml,
};
