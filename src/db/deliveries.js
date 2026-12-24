// Deliveries of Khosa Traders invoices (owner, 2026-12-23). An invoice is sent to a delivery boy when
// it is saved; he marks it packed, then delivered. Each step is a row of its own with its time
// (delivery_events), so how long packing and delivering took is worked out, never typed.
//
// Paperwork only: nothing here touches money or stock. Both tables are locked: to give a delivery to
// somebody else, the first one is cancelled and a new one is made.
//
// The delivery boys are web accounts (Laravel) with the permission delivery.work; a delivery keeps
// the account's key and name.
const { PostingError, nowLocal, round2 } = require('./ledger');
const { docNumbers } = require('../docnumbers');

const BUSINESS = 'khosa_traders';
const STEPS = ['packed', 'delivered'];
const text = (x, max) =>
  String(x ?? '')
    .trim()
    .slice(0, max);

/** One row per delivery, with the time of each step. A reversed invoice cancels its delivery. */
const SELECT = `
  SELECT d.id, d.sale_id, d.branch_id, d.datetime AS sent, d.rider_key, d.rider, d.customer, d.phone,
    d.address, d.message, s.total, s.paid, s.payment_method,
    p.datetime AS packed, v.datetime AS delivered, x.datetime AS cancelled, x.note AS cancel_note,
    (SELECT r.datetime FROM sales r WHERE r.reversed_of = s.id) AS reversed
  FROM deliveries d
  JOIN sales s ON s.id = d.sale_id
  LEFT JOIN delivery_events p ON p.delivery_id = d.id AND p.status = 'packed'
  LEFT JOIN delivery_events v ON v.delivery_id = d.id AND v.status = 'delivered'
  LEFT JOIN delivery_events x ON x.delivery_id = d.id AND x.status = 'cancelled'`;

const seconds = (from, to) =>
  from && to
    ? Math.max(
        0,
        Math.round((new Date(to.replace(' ', 'T')) - new Date(from.replace(' ', 'T'))) / 1000),
      )
    : null;

function shape(db, rows) {
  const number = docNumbers(db);
  const lines = db.prepare(
    `SELECT p.name, p.code, p.unit, l.qty FROM sale_lines l JOIN products p ON p.id = l.product_id
     WHERE l.sale_id = ? ORDER BY l.id`,
  );
  return rows.map(({ reversed, cancel_note, ...r }) => {
    const cancelled = r.cancelled || (r.delivered ? null : reversed);
    return {
      ...r,
      cancelled,
      reversed: !!reversed,
      reason: r.cancelled ? cancel_note : cancelled ? 'The invoice was reversed' : null,
      no: number('sales', r.sale_id),
      status: cancelled ? 'cancelled' : r.delivered ? 'delivered' : r.packed ? 'packed' : 'sent',
      packSeconds: seconds(r.sent, r.packed),
      deliverSeconds: seconds(r.packed, r.delivered),
      totalSeconds: seconds(r.sent, r.delivered),
      due: Math.max(0, round2(r.total - (r.paid ?? 0))), // still on the customer's account
      items: lines.all(r.sale_id),
    };
  });
}
const one = (db, id) => {
  const row = db.prepare(`${SELECT} WHERE d.id = ?`).get(Number(id));
  if (!row) throw new PostingError('That delivery was not found');
  return shape(db, [row])[0];
};

/** A number of only zeros was typed in to fill the box. */
const phoneOf = (party) =>
  [party?.whatsapp, party?.phone].map((n) => text(n, 40)).find((n) => n && !/0{7}/.test(n));

/** Sends an invoice to a delivery boy. Address and phone come from the customer's account (owner,
    2026-12-23); what is not there is written in the message. rider = { key, name } as Laravel gives it, never as typed. */
function send(db, ctx, saleId, rider, input = {}, { replace = false } = {}) {
  return db
    .transaction(() => {
      const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(Number(saleId));
      if (!sale || sale.reversed_of != null) throw new PostingError('That invoice was not found');
      if (sale.business !== BUSINESS)
        throw new PostingError('Deliveries are for Khosa Traders invoices only');
      if (db.prepare('SELECT 1 FROM sales WHERE reversed_of = ?').get(sale.id))
        throw new PostingError('That invoice was reversed, so it cannot be sent');
      if (!rider?.key || !rider.name) throw new PostingError('Choose the delivery boy');

      const old = db
        .prepare(`${SELECT} WHERE d.sale_id = ? ORDER BY d.id DESC LIMIT 1`)
        .get(sale.id);
      if (old?.delivered) throw new PostingError('That invoice is already delivered');
      if (old && !old.cancelled) {
        if (!replace) throw new PostingError(`That invoice is already with ${old.rider}`);
        event(db, ctx, old.id, 'cancelled', `Given to ${rider.name}`);
      }
      const party = db.prepare('SELECT * FROM parties WHERE id = ?').get(sale.customer_id);
      return Number(
        db
          .prepare(
            `INSERT INTO deliveries (datetime, branch_id, user_id, business, sale_id, rider_key, rider,
               customer, phone, address, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            nowLocal(),
            sale.branch_id,
            ctx.user_id ?? null,
            BUSINESS,
            sale.id,
            String(rider.key),
            text(rider.name, 80),
            party?.name || 'Walk-in',
            phoneOf(party) || old?.phone || null,
            text(party?.address, 300) || old?.address || '',
            text(input.message, 500) || null,
          ).lastInsertRowid,
      );
    })
    .immediate();
}

function event(db, ctx, id, status, note = null) {
  db.prepare(
    'INSERT INTO delivery_events (delivery_id, datetime, status, user_id, note) VALUES (?, ?, ?, ?, ?)',
  ).run(id, nowLocal(), status, ctx.user_id ?? null, note);
}

/** How the reason starts when the delivery boy himself cancelled. */
const byRider = (rider) => `${rider}: `;

/** The delivery boy presses Packed, Delivered (in that order) or Cancel (with the reason; the invoice
    stays, the admin can send it again). Only on his own. */
function step(db, ctx, id, status, riderKey, reason) {
  if (!STEPS.includes(status) && status !== 'cancelled') throw new PostingError('Unknown step');
  return db
    .transaction(() => {
      const d = db.prepare('SELECT rider_key, rider FROM deliveries WHERE id = ?').get(Number(id));
      if (!d || !riderKey || d.rider_key !== riderKey)
        throw new PostingError('That delivery is not yours');
      const now = one(db, id);
      if (status === 'cancelled') {
        const why = text(reason, 200);
        if (!why) throw new PostingError('Write why it is cancelled');
        if (now.status === 'delivered') throw new PostingError('It is already delivered');
        if (now.status === 'cancelled') return now;
        event(db, ctx, now.id, 'cancelled', byRider(d.rider) + why);
        return one(db, id);
      }
      if (now.status === 'cancelled') throw new PostingError('This delivery was cancelled');
      if (now[status]) return now; // pressed twice: the first time counts
      if (status === 'delivered' && !now.packed) throw new PostingError('Press Packed first');
      event(db, ctx, now.id, status);
      return one(db, id);
    })
    .immediate();
}

function cancel(db, ctx, id, reason) {
  const note = text(reason, 200);
  if (!note) throw new PostingError('Write why it is cancelled');
  return db
    .transaction(() => {
      const now = one(db, id);
      if (now.status === 'delivered') throw new PostingError('It is already delivered');
      if (now.status === 'cancelled') throw new PostingError('It is already cancelled');
      event(db, ctx, now.id, 'cancelled', note);
      return one(db, id);
    })
    .immediate();
}

/** Every delivery sent in the period, and any older one that is still open. Newest first. */
const list = (db, { from, to, today = nowLocal().slice(0, 10) }) =>
  shape(
    db,
    db
      .prepare(
        `${SELECT} WHERE date(d.datetime) BETWEEN ? AND ?
         OR (? >= ? AND v.id IS NULL AND x.id IS NULL AND d.datetime < ?
             AND NOT EXISTS (SELECT 1 FROM sales r WHERE r.reversed_of = s.id))
         ORDER BY d.id DESC`,
      )
      .all(from, to, to, today, from),
  );

/** One delivery boy's own list: everything open, and what was finished or cancelled today. */
function mine(db, riderKey) {
  const today = nowLocal().slice(0, 10);
  return shape(
    db,
    db
      .prepare(`${SELECT} WHERE d.rider_key = ? ORDER BY d.id DESC LIMIT 300`)
      .all(String(riderKey)),
  )
    .filter((d) => {
      const end = d.cancelled || d.delivered;
      return !end || end.startsWith(today);
    })
    .map(({ rider_key, ...d }) => d);
}

/** What the delivery boys did after event `since` (a cancellation only when it was theirs). Without it: only where the list stands now.
    sender = a users row: only the deliveries that person sent. */
function news(db, since, sender = null) {
  const last = db.prepare('SELECT coalesce(max(id), 0) FROM delivery_events').pluck().get();
  const from = Number(since);
  if (since == null || !Number.isSafeInteger(from) || from > last) return { last, rows: [] };
  if (from === last) return { last, rows: [] };
  const number = docNumbers(db);
  const rows = db
    .prepare(
      `SELECT e.id, e.status, e.datetime, e.note, d.rider, d.customer, d.sale_id
       FROM delivery_events e JOIN deliveries d ON d.id = e.delivery_id
       WHERE e.id > ? AND (e.status IN ('packed', 'delivered')
         OR substr(e.note, 1, length(d.rider) + 2) = d.rider || ': ')
         AND (? IS NULL OR d.user_id = ?)
       ORDER BY e.id DESC LIMIT 20`,
    )
    .all(from, sender, sender)
    .map(({ sale_id, ...e }) => ({ ...e, no: number('sales', sale_id) }));
  return { last, rows };
}

/** The newest step of a delivery, for a notification: who sent it, who carries it, what happened. */
function lastEvent(db, id) {
  const e = db
    .prepare(
      `SELECT e.id, e.status, e.note, e.datetime, d.user_id AS sender, d.rider, d.customer, d.sale_id
       FROM delivery_events e JOIN deliveries d ON d.id = e.delivery_id
       WHERE d.id = ? ORDER BY e.id DESC LIMIT 1`,
    )
    .get(Number(id));
  return e ? { ...e, no: docNumbers(db)('sales', e.sale_id) } : null;
}
/** The delivery of an invoice that is still on its way, or null. */
function openFor(db, saleId) {
  const row = db
    .prepare(`${SELECT} WHERE d.sale_id = ? ORDER BY d.id DESC LIMIT 1`)
    .get(Number(saleId));
  const d = row && shape(db, [row])[0];
  return d && ['sent', 'packed'].includes(d.status) ? d : null;
}

/** Open deliveries per delivery boy: { key: number }. */
function busy(db) {
  const n = {};
  for (const d of db
    .prepare(
      `SELECT d.rider_key FROM deliveries d WHERE NOT EXISTS (SELECT 1 FROM delivery_events e
         WHERE e.delivery_id = d.id AND e.status IN ('delivered', 'cancelled'))
       AND NOT EXISTS (SELECT 1 FROM sales r WHERE r.reversed_of = d.sale_id)`,
    )
    .all())
    n[d.rider_key] = (n[d.rider_key] || 0) + 1;
  return n;
}

module.exports = { BUSINESS, send, step, cancel, list, mine, news, busy, one, lastEvent, openFor };
