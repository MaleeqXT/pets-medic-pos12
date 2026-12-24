// Stock received at the counter (owner's request 2026-12-06).
//
// The counter writes down new stock as it arrives — products, quantities, the supplier, the
// supplier's bill no. and a photo of the bill — but never a cost price (the counter never sees
// cost). The goods go into stock at once (owner, 2026-12-24: the cashier must not wait), at the
// last known cost, and the owner gets a notification. When the owner enters the bill (cost prices,
// anything paid) that entry is taken out and an ordinary purchase takes its place in the same
// transaction, so nothing counts twice and AP, cost and money move as for any purchase. A delivery
// that was wrong is taken out of stock with a reason. Each one is decided once.
// status: 'pending' = in stock, bill not entered · 'approved' = bill entered · 'rejected' = taken out

const { PostingError, nowLocal } = require('./ledger');
const { docNo } = require('../docnumbers');
const UNITS = require('../units');
// transactions is required where it is used: state.js loads this file early (circular require)
const tx = () => require('./transactions');

const BIZ = ['pets_medic', 'khosa_traders'];
const r3 = (n) => Math.round(Number(n) * 1000) / 1000;
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

/** The delivery that already has this supplier's bill number (a rejected one does not count). */
function sameBill(db, { business, branch_id, supplier_id, bill_no }) {
  const plain = (v) =>
    String(v || '')
      .replace(/[^a-z0-9]/gi, '')
      .toLowerCase();
  const bill = plain(bill_no);
  if (!bill) return null;
  return db
    .prepare(
      `SELECT * FROM stock_receipts WHERE business = ? AND branch_id = ? AND status <> 'rejected'
        AND bill_no IS NOT NULL ORDER BY id DESC`,
    )
    .all(business, branch_id)
    .find(
      (x) =>
        plain(x.bill_no) === bill &&
        (!x.supplier_id || !supplier_id || x.supplier_id === supplier_id),
    );
}

/** input: { business, supplier_id? or supplier_name?, bill_no?, bill_file?, note?,
 *           lines: [{ product_id, qty, expiry? } or { product_id, packs, pack_size, expiry? }] } */
function recordStockReceipt(db, ctx, input = {}) {
  return db.transaction(() => {
    const business = input.business;
    if (!BIZ.includes(business)) throw new PostingError('Choose the business');
    const lines = (input.lines || []).map((l) => {
      const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(l.product_id));
      if (!p) throw new PostingError('Pick a product from the list');
      if (p.is_service) throw new PostingError(`"${p.name}" is a service and has no stock`);
      if (p.business !== business)
        throw new PostingError(`"${p.name}" belongs to the other business`);
      if (!p.active) throw new PostingError(`"${p.name}" is switched off — ask the owner`);
      // counted in bags or boxes: 10 bags of 15 kg = 150 kg
      const packs = Number(l.packs) || null;
      const size = packs ? Number(l.pack_size) : null;
      if (packs && !(size > 0))
        throw new PostingError(`Write how much is in each bag or box of "${p.name}"`);
      if (packs && (packs < 0 || !Number.isInteger(packs)))
        throw new PostingError(`The number of bags or boxes of "${p.name}" must be a whole number`);
      const qty = packs ? packs * size : Number(l.qty);
      if (!(qty > 0) || !Number.isFinite(qty))
        throw new PostingError(`Quantity for "${p.name}" must be more than 0`);
      if (UNITS.whole(p.unit) && !Number.isInteger(r3(qty)))
        throw new PostingError(
          `"${p.name}" is counted in ${UNITS.rule(p.unit).stock.replace('in ', '')}: write a whole number`,
        );
      if (l.expiry && !isDay(l.expiry)) throw new PostingError(`Expiry date for "${p.name}"`);
      if (p.expiry_req && !l.expiry)
        throw new PostingError(`"${p.name}" needs its expiry date (printed on the pack)`);
      return { product_id: p.id, qty: r3(qty), expiry: l.expiry || null, packs, size };
    });
    if (!lines.length) throw new PostingError('Add at least one product');
    const seen = new Set();
    for (const l of lines) {
      if (seen.has(l.product_id))
        throw new PostingError('The same product is listed twice — put it on one line');
      seen.add(l.product_id);
    }
    let supplier_id = null;
    if (input.supplier_id != null && input.supplier_id !== '') {
      const s = db.prepare('SELECT * FROM parties WHERE id = ?').get(Number(input.supplier_id));
      if (!s || !['supplier', 'both'].includes(s.type))
        throw new PostingError('Pick the supplier from the list');
      if (s.business !== business)
        throw new PostingError(`"${s.name}" is the other business's supplier`);
      supplier_id = s.id;
    }
    const before = sameBill(db, {
      business,
      branch_id: ctx.branch_id,
      supplier_id,
      bill_no: input.bill_no,
    });
    if (before)
      throw new PostingError(
        `Bill ${before.bill_no} is already written down (${docNo('stock_receipts', before)}, ${before.datetime.slice(8, 10)}/${before.datetime.slice(5, 7)}/${before.datetime.slice(0, 4)}). If more came on the same bill, write it as ${before.bill_no}-2`,
      );
    const text = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
    const id = Number(
      db
        .prepare(
          `INSERT INTO stock_receipts (datetime, branch_id, user_id, business, supplier_id, bill_no, bill_file, note, supplier_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          ctx.datetime || nowLocal(),
          ctx.branch_id,
          ctx.user_id ?? null,
          business,
          supplier_id,
          text(input.bill_no),
          text(input.bill_file),
          text(input.note),
          supplier_id ? null : text(input.supplier_name),
        ).lastInsertRowid,
    );
    const ins = db.prepare(
      'INSERT INTO stock_receipt_lines (receipt_id, product_id, qty, expiry, packs, pack_size) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const l of lines) ins.run(id, l.product_id, l.qty, l.expiry, l.packs, l.size);
    tx().recordReceived(db, ctx, { id, business, note: text(input.note), lines });
    return id;
  })();
}

/** Deliveries written down before 2026-12-24 were still waiting: they go into stock now. */
function stockWaiting(db, branch_id) {
  const list = db
    .prepare(
      `SELECT * FROM stock_receipts r WHERE status = 'pending' AND branch_id = ?
        AND NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.ref_table = 'stock_receipts' AND m.ref_id = r.id)`,
    )
    .all(branch_id);
  const lines = db.prepare('SELECT product_id, qty FROM stock_receipt_lines WHERE receipt_id = ?');
  for (const r of list)
    tx().recordReceived(db, { branch_id, user_id: r.user_id }, { ...r, lines: lines.all(r.id) });
  return list.length;
}

function pendingReceipt(db, id) {
  const r = db.prepare('SELECT * FROM stock_receipts WHERE id = ?').get(Number(id));
  if (!r) throw new PostingError(`Stock received #${id} not found`);
  if (r.status !== 'pending')
    throw new PostingError(
      `${docNo('stock_receipts', r)} is already ${r.status === 'approved' ? 'entered as a purchase' : 'taken out of stock'}`,
    );
  return r;
}

/**
 * Owner only. input: { supplier_id?, lines: [{ product_id, qty, unit_cost }], paid?, payment_method?,
 * note?, date? } — the lines start from what the counter wrote; the owner adds the costs and may
 * correct a quantity (the difference is noted). The purchase takes the place of the delivery.
 */
function approveStockReceipt(db, ctx, id, input = {}) {
  return db.transaction(() => {
    const r = pendingReceipt(db, id);
    const counted = new Map(
      db
        .prepare('SELECT product_id, qty FROM stock_receipt_lines WHERE receipt_id = ?')
        .all(r.id)
        .map((l) => [l.product_id, l.qty]),
    );
    const supplier_id =
      input.supplier_id != null && input.supplier_id !== ''
        ? Number(input.supplier_id)
        : r.supplier_id;
    const note =
      [
        `Stock received at the counter ${docNo('stock_receipts', r)}`,
        r.bill_no && `bill ${r.bill_no}`,
        input.note,
      ]
        .filter(Boolean)
        .join(' · ') || null;
    // the bill cannot be dated before the goods came
    let datetime = ctx.datetime || nowLocal();
    if (datetime.slice(0, 10) < r.datetime.slice(0, 10))
      throw new PostingError('The purchase date cannot be before the day the goods came');
    if (datetime < r.datetime) datetime = r.datetime;
    const at = { ...ctx, datetime };
    tx().clearReceived(db, at, { ...r, why: 'Bill entered' }, input.lines);
    const purchase = tx().recordPurchase(db, at, {
      business: r.business,
      supplier_id,
      lines: input.lines || [],
      paid: input.paid || 0,
      payment_method: input.payment_method,
      note,
    });
    // what the owner changed from the counter's note
    const diffs = [];
    for (const l of input.lines || []) {
      const was = counted.get(Number(l.product_id));
      const name = db
        .prepare('SELECT name FROM products WHERE id = ?')
        .get(Number(l.product_id)).name;
      if (was == null) diffs.push(`${name} added (${l.qty})`);
      else if (Math.abs(was - Number(l.qty)) > 1e-9) diffs.push(`${name} ${was} → ${l.qty}`);
    }
    const sent = new Set((input.lines || []).map((l) => Number(l.product_id)));
    for (const [pid, q] of counted)
      if (!sent.has(pid))
        diffs.push(
          `${db.prepare('SELECT name FROM products WHERE id = ?').get(pid).name} left out (${q})`,
        );
    db.prepare(
      `UPDATE stock_receipts SET status = 'approved', purchase_id = ?, decided_at = ?, decided_by = ?,
       decided_note = ? WHERE id = ?`,
    ).run(
      purchase.ref_id,
      nowLocal(),
      ctx.user_id ?? null,
      diffs.length ? `Changed: ${diffs.join('; ')}` : null,
      r.id,
    );
    return purchase.ref_id;
  })();
}

/** Owner only: the delivery was wrong / sent back / entered twice. A reason is required. */
function rejectStockReceipt(db, ctx, id, reason) {
  const why = String(reason || '').trim();
  if (!why) throw new PostingError('Say why it is taken out');
  return db.transaction(() => {
    const r = pendingReceipt(db, id);
    tx().clearReceived(db, ctx, { ...r, why });
    db.prepare(
      `UPDATE stock_receipts SET status = 'rejected', decided_at = ?, decided_by = ?, decided_note = ? WHERE id = ?`,
    ).run(nowLocal(), ctx.user_id ?? null, why, r.id);
    return true;
  })();
}

/** For the app's snapshot: no cost anywhere (the counter sees this list too). */
function stockReceiptsState(db) {
  const lines = new Map();
  for (const l of db.prepare('SELECT * FROM stock_receipt_lines ORDER BY id').all()) {
    if (!lines.has(l.receipt_id)) lines.set(l.receipt_id, []);
    lines.get(l.receipt_id).push({
      productId: l.product_id,
      qty: l.qty,
      expiry: l.expiry || '',
      packs: l.packs || null,
      packSize: l.pack_size || null,
    });
  }
  const names = new Map(db.prepare('SELECT id, name FROM users').raw().all());
  const inStock = new Set(
    db
      .prepare("SELECT DISTINCT ref_id FROM stock_moves WHERE ref_table = 'stock_receipts'")
      .pluck()
      .all(),
  );
  return db
    .prepare('SELECT * FROM stock_receipts ORDER BY id')
    .all()
    .map((r) => ({
      id: r.id,
      no: docNo('stock_receipts', r),
      date: r.datetime.slice(0, 10),
      time: r.datetime.slice(11, 16),
      business: r.business,
      branchId: r.branch_id,
      supplierId: r.supplier_id,
      supplierName: r.supplier_name || '',
      billNo: r.bill_no || '',
      hasBill: !!r.bill_file,
      note: r.note || '',
      status: r.status,
      posted: inStock.has(r.id), // went into stock when it was written down
      purchaseId: r.purchase_id,
      by: names.get(r.user_id) || '',
      decidedBy: names.get(r.decided_by) || '',
      decidedAt: r.decided_at || '',
      decidedNote: r.decided_note || '',
      lines: lines.get(r.id) || [],
    }));
}

module.exports = {
  recordStockReceipt,
  stockWaiting,
  approveStockReceipt,
  rejectStockReceipt,
  stockReceiptsState,
};
