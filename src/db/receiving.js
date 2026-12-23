// Stock received at the counter (owner's request 2026-12-06).
//
// The counter writes down new stock as it arrives — products, quantities, the supplier, the
// supplier's bill no. and a photo of the bill — but never a cost price (the counter never sees
// cost). That note changes nothing in stock or the books: it waits for the owner. The owner
// approves it with the cost prices (and anything paid), which posts an ordinary purchase through
// recordPurchase, so stock, weighted-average cost, AP and money all move exactly as for a
// purchase entered in the office. A rejection needs a reason. Each note is decided once.

const { PostingError, nowLocal, round2 } = require('./ledger');
const { docNo } = require('../docnumbers');
// transactions is required where it is used: state.js loads this file early (circular require)
const tx = () => require('./transactions');

const BIZ = ['pets_medic', 'khosa_traders'];
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

/** input: { business, supplier_id?, bill_no?, bill_file?, note?, lines: [{ product_id, qty, expiry? }] } */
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
      const qty = Number(l.qty);
      if (!(qty > 0) || !Number.isFinite(qty))
        throw new PostingError(`Quantity for "${p.name}" must be more than 0`);
      if (l.expiry && !isDay(l.expiry)) throw new PostingError(`Expiry date for "${p.name}"`);
      if (p.expiry_req && !l.expiry)
        throw new PostingError(`"${p.name}" needs its expiry date (printed on the pack)`);
      return { product_id: p.id, qty: round2(qty), expiry: l.expiry || null };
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
    const text = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
    const id = Number(
      db
        .prepare(
          `INSERT INTO stock_receipts (datetime, branch_id, user_id, business, supplier_id, bill_no, bill_file, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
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
        ).lastInsertRowid,
    );
    const ins = db.prepare(
      'INSERT INTO stock_receipt_lines (receipt_id, product_id, qty, expiry) VALUES (?, ?, ?, ?)',
    );
    for (const l of lines) ins.run(id, l.product_id, l.qty, l.expiry);
    return id;
  })();
}

function pendingReceipt(db, id) {
  const r = db.prepare('SELECT * FROM stock_receipts WHERE id = ?').get(Number(id));
  if (!r) throw new PostingError(`Stock received #${id} not found`);
  if (r.status !== 'pending')
    throw new PostingError(`Stock received #${id} is already ${r.status}`);
  return r;
}

/**
 * Owner only. input: { supplier_id?, lines: [{ product_id, qty, unit_cost }], paid?, payment_method?,
 * note?, date? } — the lines start from what the counter wrote; the owner adds the costs and may
 * correct a quantity (the difference is noted). Posts a purchase and links it.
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
    const purchase = tx().recordPurchase(db, ctx, {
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
  if (!why) throw new PostingError('Say why it is rejected');
  const r = pendingReceipt(db, id);
  db.prepare(
    `UPDATE stock_receipts SET status = 'rejected', decided_at = ?, decided_by = ?, decided_note = ? WHERE id = ?`,
  ).run(nowLocal(), ctx.user_id ?? null, why, r.id);
  return true;
}

/** For the app's snapshot: no cost anywhere (the counter sees this list too). */
function stockReceiptsState(db) {
  const lines = new Map();
  for (const l of db.prepare('SELECT * FROM stock_receipt_lines ORDER BY id').all()) {
    if (!lines.has(l.receipt_id)) lines.set(l.receipt_id, []);
    lines.get(l.receipt_id).push({ productId: l.product_id, qty: l.qty, expiry: l.expiry || '' });
  }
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
      billNo: r.bill_no || '',
      hasBill: !!r.bill_file,
      note: r.note || '',
      status: r.status,
      purchaseId: r.purchase_id,
      decidedAt: r.decided_at || '',
      decidedNote: r.decided_note || '',
      lines: lines.get(r.id) || [],
    }));
}

module.exports = {
  recordStockReceipt,
  approveStockReceipt,
  rejectStockReceipt,
  stockReceiptsState,
};
