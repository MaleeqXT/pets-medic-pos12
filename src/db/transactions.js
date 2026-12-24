// Business transactions. Each one goes through ledger.post(), so the business row(s),
// stock moves and balanced ledger rows are written together in one SQLite transaction.

const {
  post,
  ACC,
  PostingError,
  round2,
  assertBusiness,
  assertMoneyMethod,
  nowLocal,
  MONEY_METHODS,
} = require('./ledger');
const { assertOpen, assertReversible } = require('./periods');
const { getControls, isMisc } = require('./controls');
const { docNo } = require('../docnumbers');
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

// ---------- lookups & guards ----------

// A bill line remembers the list price at the time; a different price needs a reason when the
// owner has switched that control on. Products with no list price (0) can be priced freely.
function priceCheck(controls, p, unit_price, reason) {
  const list_price = Number(p.sale_price) || 0;
  const why = String(reason || '').trim() || null;
  const changed = list_price > 0 && Math.abs(unit_price - list_price) > 0.005;
  if (changed && controls.priceReason && !why)
    throw new PostingError(`The price of "${p.name}" was changed: say why (price reason)`);
  return { list_price, price_reason: changed ? why : null };
}

const BIZ_WORDS = { pets_medic: 'The Pets Medic', khosa_traders: 'Khosa Traders' };
function getProduct(db, id) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!p) throw new PostingError(`Product #${id} not found`);
  return p;
}

function getParty(db, id) {
  const p = db.prepare('SELECT * FROM parties WHERE id = ?').get(id);
  if (!p) throw new PostingError(`Party #${id} not found`);
  return p;
}

function requireParty(db, id, business, allowedTypes, label) {
  const p = getParty(db, id);
  if (!p.active) throw new PostingError(`${label} "${p.name}" is inactive`);
  if (!allowedTypes.includes(p.type))
    throw new PostingError(`"${p.name}" is not a ${label.toLowerCase()}`);
  if (p.business !== business) {
    throw new PostingError(
      `"${p.name}" belongs to ${BIZ_WORDS[p.business]}, not ${BIZ_WORDS[business]} — businesses must not be mixed`,
    );
  }
  return p;
}

function positive(n, label) {
  const v = Number(n);
  if (!(v > 0) || !Number.isFinite(v)) throw new PostingError(`${label} must be more than 0`);
  return v;
}

function nonNegative(n, label) {
  const v = Number(n ?? 0);
  if (!(v >= 0) || !Number.isFinite(v)) throw new PostingError(`${label} cannot be negative`);
  return v;
}

// Received amount for a bill: 'Credit' means nothing received; otherwise default is the full bill.
function receivedFor(method, paid, total) {
  if (method === 'Credit') {
    if (paid != null && Number(paid) !== 0)
      throw new PostingError(
        'A Credit bill cannot have an amount received — choose the payment method instead',
      );
    return 0;
  }
  assertMoneyMethod(method);
  const v = paid == null || paid === '' ? total : round2(nonNegative(paid, 'Received'));
  if (v > total) throw new PostingError('Received cannot be more than the bill total');
  return v;
}

function insertRow(db, table, row) {
  const cols = Object.keys(row);
  const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`;
  return Number(db.prepare(sql).run(row).lastInsertRowid);
}

const txnCols = (ctx, business, note) => ({
  datetime: ctx.datetime,
  branch_id: ctx.branch_id,
  user_id: ctx.user_id ?? null,
  business,
  note: note == null || note === '' ? null : String(note).trim(),
});

// ---------- stock ----------

function stockQty(db, product_id, branch_id) {
  return db
    .prepare(
      'SELECT coalesce(sum(qty_delta), 0) AS q FROM stock_moves WHERE product_id = ? AND branch_id = ?',
    )
    .get(product_id, branch_id).q;
}

// Writes a stock move and keeps the weighted-average cost up to date.
// Stock leaving on a sale never changes the average; everything else (purchases,
// returns, openings, adjustments and their reversals) re-averages by value.
function moveStock(
  db,
  ctx,
  { business, product_id, qty_delta, reason, ref_table, ref_id, cost, reversed_of = null },
) {
  const p = getProduct(db, product_id);
  const Q = stockQty(db, product_id, ctx.branch_id);
  insertRow(db, 'stock_moves', {
    datetime: ctx.datetime,
    branch_id: ctx.branch_id,
    business,
    product_id,
    qty_delta,
    reason,
    ref_table,
    ref_id,
    cost,
    reversed_of,
  });
  if (reason === 'sale' && qty_delta < 0) return;
  const newQ = Q + qty_delta;
  let C = p.cost;
  if (Q > 0 && newQ > 0) C = (Q * p.cost + qty_delta * cost) / newQ;
  else if (qty_delta > 0) C = cost;
  db.prepare('UPDATE products SET cost = ? WHERE id = ?').run(
    Math.round(C * 10000) / 10000,
    product_id,
  );
}

// ---------- sale ----------

/**
 * input: { business, customer_id?, payment_method, paid?, discount?, note?,
 *          lines: [{ product_id, qty, unit_price?, discount? }] }
 * qty is in base units (kg for sell-by-weight products).
 */
function recordSale(db, ctx, input) {
  const controls = getControls(db);
  return post(db, ctx, (c) => {
    const { business, payment_method: method } = input;
    assertBusiness(business);
    if (!input.lines || !input.lines.length) throw new PostingError('Add at least one item');

    const lines = input.lines.map((l) => {
      const p = getProduct(db, l.product_id);
      if (!p.active) throw new PostingError(`"${p.name}" is inactive`);
      if (p.business !== business)
        throw new PostingError(
          `"${p.name}" belongs to ${BIZ_WORDS[p.business]}, not ${BIZ_WORDS[business]}`,
        );
      const qty = positive(l.qty, `Quantity for "${p.name}"`);
      const unit_price = nonNegative(l.unit_price ?? p.sale_price, `Price for "${p.name}"`);
      const discount = round2(nonNegative(l.discount, `Discount for "${p.name}"`));
      const line_total = round2(qty * unit_price - discount);
      if (line_total < 0)
        throw new PostingError(`Discount on "${p.name}" is more than the line amount`);
      return {
        p,
        qty,
        unit_price,
        discount,
        line_total,
        cost_at_sale: p.is_service ? 0 : p.cost,
        ...priceCheck(controls, p, unit_price, l.price_reason),
      };
    });

    const subtotal = round2(lines.reduce((a, l) => a + l.line_total, 0));
    const discount = round2(nonNegative(input.discount, 'Bill discount'));
    const total = round2(subtotal - discount);
    if (total < 0) throw new PostingError('Bill discount is more than the bill');
    // A discount above the owner's limit (line discounts + bill discount, as a share of the
    // bill before discounts) needs a reason.
    const gross = round2(lines.reduce((a, l) => a + l.qty * l.unit_price, 0));
    const allDiscount = round2(discount + lines.reduce((a, l) => a + l.discount, 0));
    const discount_reason = String(input.discount_reason || '').trim() || null;
    if (
      allDiscount > 0 &&
      allDiscount > (gross * controls.discountPct) / 100 + 0.005 &&
      !discount_reason
    )
      throw new PostingError(
        `The discount is more than ${controls.discountPct}% of the bill: say why (discount reason)`,
      );
    const paid = receivedFor(method, input.paid, total);
    const is_credit = paid < total;

    let customer = null;
    if (input.customer_id != null)
      customer = requireParty(db, input.customer_id, business, ['customer', 'both'], 'Customer');
    if (is_credit && !customer)
      throw new PostingError('Credit sale needs a named customer (not Walk-in)');

    const sale_id = insertRow(db, 'sales', {
      ...txnCols(c, business, input.note),
      customer_id: customer ? customer.id : null,
      payment_method: method,
      is_credit: is_credit ? 1 : 0,
      subtotal,
      discount,
      total,
      paid,
      discount_reason,
    });

    let cogs = 0;
    for (const l of lines) {
      insertRow(db, 'sale_lines', {
        sale_id,
        product_id: l.p.id,
        qty: l.qty,
        unit_price: l.unit_price,
        discount: l.discount,
        cost_at_sale: l.cost_at_sale,
        line_total: l.line_total,
        list_price: l.list_price,
        price_reason: l.price_reason,
      });
      if (!l.p.is_service) {
        moveStock(db, c, {
          business,
          product_id: l.p.id,
          qty_delta: -l.qty,
          reason: 'sale',
          ref_table: 'sales',
          ref_id: sale_id,
          cost: l.cost_at_sale,
        });
        cogs += l.qty * l.cost_at_sale;
      }
    }
    cogs = round2(cogs);

    return {
      ref_table: 'sales',
      ref_id: sale_id,
      business,
      note: input.note,
      entries: [
        paid > 0 && { account: ACC.money(method), debit: paid },
        total > paid && { account: ACC.ar, party_id: customer.id, debit: total - paid },
        { account: ACC.revRetail, credit: total },
        { account: ACC.cogs, debit: cogs },
        { account: ACC.inventory, credit: cogs },
      ].filter(Boolean),
    };
  });
}

// ---------- OPD ----------

// The pet's medical record on a visit: weight (kg), vaccines given, treatment notes.
function petRecord(input) {
  let weight_kg = null;
  if (input.weight_kg != null && String(input.weight_kg).trim() !== '') {
    weight_kg = Number(input.weight_kg);
    if (!Number.isFinite(weight_kg) || weight_kg <= 0 || weight_kg > 500)
      throw new PostingError('Weight must be in kg (for example 4.5)');
    weight_kg = Math.round(weight_kg * 100) / 100;
  }
  const list = Array.isArray(input.vaccines)
    ? input.vaccines
    : String(input.vaccines || '').split(',');
  const vaccines = [...new Set(list.map((v) => String(v || '').trim()).filter(Boolean))];
  const treatment = String(input.treatment || '').trim() || null;
  return { weight_kg, vaccines: vaccines.length ? JSON.stringify(vaccines) : null, treatment };
}

/**
 * input: { business?='pets_medic', doctor?, patient?, payment_method, paid?, customer_id?, note?,
 *          services?: [{ name, fee }], lines?: [{ product_id, qty, unit_price? }] }
 * Shorthand: { service_name, amount } = one service.
 * Services post to OPD revenue; medicines reduce stock and post OPD-medicine revenue + COGS.
 */
function recordOpd(db, ctx, input) {
  const controls = getControls(db);
  return post(db, ctx, (c) => {
    const business = input.business || 'pets_medic';
    assertBusiness(business);
    const services = (
      input.services ||
      (input.service_name ? [{ name: input.service_name, fee: input.amount }] : [])
    )
      .map((s) => ({
        name: String(s.name || '').trim(),
        fee: round2(nonNegative(s.fee, `Fee for "${s.name}"`)),
      }))
      .filter((s) => s.name && s.fee > 0);
    const lines = (input.lines || []).map((l) => {
      const p = getProduct(db, l.product_id);
      if (p.is_service) throw new PostingError(`"${p.name}" is a service — add it as a service`);
      if (p.business !== business)
        throw new PostingError(
          `"${p.name}" belongs to ${BIZ_WORDS[p.business]}, not ${BIZ_WORDS[business]}`,
        );
      const qty = positive(l.qty, `Quantity for "${p.name}"`);
      const unit_price = nonNegative(l.unit_price ?? p.sale_price, `Price for "${p.name}"`);
      return {
        p,
        qty,
        unit_price,
        line_total: round2(qty * unit_price),
        cost_at_sale: p.cost,
        ...priceCheck(controls, p, unit_price, l.price_reason),
      };
    });
    if (!services.length && !lines.length) throw new PostingError('Add a fee, service or medicine');

    const svcTotal = round2(services.reduce((a, s) => a + s.fee, 0));
    const medTotal = round2(lines.reduce((a, l) => a + l.line_total, 0));
    const amount = round2(svcTotal + medTotal);
    const method = input.payment_method;
    const paid = receivedFor(method, input.paid, amount);

    let customer = null;
    if (input.customer_id != null)
      customer = requireParty(db, input.customer_id, business, ['customer', 'both'], 'Customer');
    if (paid < amount && !customer)
      throw new PostingError('Credit OPD needs a named customer (not Walk-in)');

    const id = insertRow(db, 'opd', {
      ...txnCols(c, business, input.note),
      doctor: input.doctor || null,
      patient: input.patient ? String(input.patient).trim() : null,
      service_name: services.map((s) => s.name).join(' + ') || 'Medicines',
      services: JSON.stringify(services),
      amount,
      paid,
      payment_method: method,
      customer_id: customer ? customer.id : null,
      pet_id: input.pet_id ? Number(input.pet_id) : null,
      next_due: /^\d{4}-\d{2}-\d{2}$/.test(input.next_due || '') ? input.next_due : null,
      next_due_for: input.next_due ? String(input.next_due_for || '').trim() || null : null,
      ...petRecord(input),
    });
    let cogs = 0;
    for (const l of lines) {
      insertRow(db, 'opd_lines', {
        opd_id: id,
        product_id: l.p.id,
        qty: l.qty,
        unit_price: l.unit_price,
        cost_at_sale: l.cost_at_sale,
        line_total: l.line_total,
        list_price: l.list_price,
        price_reason: l.price_reason,
      });
      moveStock(db, c, {
        business,
        product_id: l.p.id,
        qty_delta: -l.qty,
        reason: 'sale',
        ref_table: 'opd',
        ref_id: id,
        cost: l.cost_at_sale,
      });
      cogs += l.qty * l.cost_at_sale;
    }
    cogs = round2(cogs);
    return {
      ref_table: 'opd',
      ref_id: id,
      business,
      note: input.note,
      entries: [
        paid > 0 && { account: ACC.money(method), debit: paid },
        amount > paid && { account: ACC.ar, party_id: customer.id, debit: amount - paid },
        { account: ACC.revOpd, credit: svcTotal },
        { account: ACC.revOpdProducts, credit: medTotal },
        { account: ACC.cogs, debit: cogs },
        { account: ACC.inventory, credit: cogs },
      ].filter(Boolean),
    };
  });
}

// ---------- expense ----------

/** input: { business, category, amount, payment_method, supplier_id?, note? } */
function recordExpense(db, ctx, input) {
  return post(db, ctx, (c) => {
    const { business, payment_method: method } = input;
    assertBusiness(business);
    assertMoneyMethod(method);
    const category = String(input.category || '').trim();
    if (!category) throw new PostingError('Expense category is required');
    if (!String(input.note || '').trim()) {
      if (isMisc(category))
        throw new PostingError('A "Miscellaneous" expense needs a note saying what it was for');
      if (getControls(db).expenseNote)
        throw new PostingError('Write a note saying what the expense was for');
    }
    const amount = round2(positive(input.amount, 'Amount'));
    if (input.supplier_id != null)
      requireParty(db, input.supplier_id, business, ['supplier', 'both'], 'Supplier');

    const id = insertRow(db, 'expenses', {
      ...txnCols(c, business, input.note),
      category,
      supplier_id: input.supplier_id ?? null,
      amount,
      payment_method: method,
    });
    return {
      ref_table: 'expenses',
      ref_id: id,
      business,
      note: input.note,
      entries: [
        { account: ACC.expense(category), debit: amount },
        { account: ACC.money(method), credit: amount },
      ],
    };
  });
}

// ---------- recovery (in) / supplier payment (out) ----------

/**
 * Receipt voucher (in) from a customer or payment voucher (out) to a supplier.
 * input: { party_id, direction: 'in'|'out', amount, payment_method, discount?, note? }
 * discount settles part of the balance without money changing hands:
 *   in:  discount allowed to the customer  -> expense "Discount allowed"
 *   out: discount received from a supplier -> other income
 * A discount needs a note saying why.
 */
function recordPayment(db, ctx, input) {
  return post(db, ctx, (c) => {
    const { direction, payment_method: method } = input;
    if (!['in', 'out'].includes(direction))
      throw new PostingError('direction must be "in" or "out"');
    const party = getParty(db, input.party_id);
    const business = party.business;
    requireParty(
      db,
      party.id,
      business,
      direction === 'in' ? ['customer', 'both'] : ['supplier', 'both'],
      direction === 'in' ? 'Customer' : 'Supplier',
    );
    const amount = round2(nonNegative(input.amount, 'Amount'));
    const discount = round2(nonNegative(input.discount, 'Discount'));
    if (amount + discount <= 0) throw new PostingError('Amount must be more than 0');
    if (amount > 0) assertMoneyMethod(method);
    if (discount > 0 && !String(input.note || '').trim())
      throw new PostingError('Say why the discount was given (note)');
    // A discount only clears what is still owed after the money; more would invent an advance.
    if (discount > 0) {
      const balance = round2(
        db
          .prepare(
            `SELECT coalesce(sum(${direction === 'in' ? 'debit - credit' : 'credit - debit'}), 0)
              FROM ledger WHERE account = ? AND party_id = ?`,
          )
          .pluck()
          .get(direction === 'in' ? ACC.ar : ACC.ap, party.id),
      );
      const left = Math.max(0, round2(balance - amount));
      if (discount > left + 0.004)
        throw new PostingError(
          `The discount is more than what is still owed: only Rs ${left.toLocaleString('en-PK')} is left to settle`,
        );
    }

    // Bank: the reference / TID from the bank receipt is required and may be used only once.
    const bankRef =
      String(input.bank_ref || '')
        .trim()
        .replace(/\s+/g, ' ') || null;
    if (amount > 0 && method === 'Bank' && direction === 'in' && !bankRef)
      throw new PostingError('Enter the bank reference / TID from the receipt');
    if (bankRef) {
      const dup = db
        .prepare(
          `SELECT p.datetime, pa.name FROM payments p JOIN parties pa ON pa.id = p.party_id
        WHERE upper(p.bank_ref) = upper(?) AND p.direction = ? AND p.reversed_of IS NULL
          AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reversed_of = p.id)`,
        )
        .get(bankRef, direction);
      if (dup)
        throw new PostingError(
          `Bank reference ${bankRef} is already recorded (${dup.name}, ${dup.datetime.slice(0, 10)})`,
        );
    }

    const id = insertRow(db, 'payments', {
      ...txnCols(c, business, input.note),
      party_id: party.id,
      direction,
      amount,
      discount,
      payment_method: amount > 0 ? method : 'None',
      bank_ref: bankRef,
      bank_account: String(input.bank_account || '').trim() || null,
      receipt_file: input.receipt_file || null,
    });
    const settled = round2(amount + discount);
    const entries =
      direction === 'in'
        ? [
            amount > 0 && { account: ACC.money(method), debit: amount },
            discount > 0 && { account: ACC.discountAllowed, debit: discount },
            { account: ACC.ar, party_id: party.id, credit: settled },
          ]
        : [
            { account: ACC.ap, party_id: party.id, debit: settled },
            amount > 0 && { account: ACC.money(method), credit: amount },
            discount > 0 && { account: ACC.revOther, credit: discount },
          ];
    return {
      ref_table: 'payments',
      ref_id: id,
      business,
      note: input.note,
      entries: entries.filter(Boolean),
    };
  });
}

// ---------- vouchers: cash-out, transfer, other income, journal ----------

const OTHER_BUSINESS = { pets_medic: 'khosa_traders', khosa_traders: 'pets_medic' };
const CASHOUT_DESTINATIONS = ['Safe', 'Bank', 'drawings', 'other_business'];

// Accounts a journal voucher may touch. Stock, cost of sales and sales revenue are left
// out on purpose: those only move through sales, purchases, returns and stock adjustments.
function journalAccountAllowed(account) {
  if (account.startsWith('money:')) return MONEY_ACCOUNTS.has(account);
  if (account.startsWith('expense:')) return account.length > 8;
  return ['ar', 'ap', 'capital', 'drawings', 'interco', 'revenue:other'].includes(account);
}
const MONEY_ACCOUNTS = new Set(MONEY_METHODS.map((m) => ACC.money(m)));

/**
 * input:
 *   { kind: 'cashout', business, from_method='Cash', amount, destination, to_method?, taken_by, note }
 *       destination 'Safe' | 'Bank'     -> money stays in the business, moves account
 *       destination 'drawings'          -> the owner took it (reduces capital)
 *       destination 'other_business'    -> handed to the other business; it lands in that
 *                                          business's to_method (default Cash) and each side
 *                                          records what it owes / is owed (interco)
 *   { kind: 'transfer', business, from_method, to_method, amount, note? }
 *   { kind: 'income',   business, to_method, amount, note }          other income received
 *   { kind: 'journal',  business, note, lines: [{ account, party_id?, debit?, credit? }] }  office only
 */
function recordVoucher(db, ctx, input) {
  return post(db, ctx, (c) => {
    const business = input.business;
    assertBusiness(business);
    const kind = input.kind;
    const note = input.note == null ? '' : String(input.note).trim();
    const row = { ...txnCols(c, business, note), kind };
    let entries;

    if (kind === 'cashout') {
      const from = input.from_method || 'Cash';
      assertMoneyMethod(from);
      const amount = round2(positive(input.amount, 'Amount'));
      const dest = input.destination;
      if (!CASHOUT_DESTINATIONS.includes(dest))
        throw new PostingError('Choose where the money is going');
      const takenBy = String(input.taken_by || '').trim();
      if (!takenBy) throw new PostingError('Who took the money? (name)');
      if (!note) throw new PostingError('A cash-out needs a reason');
      Object.assign(row, { amount, from_method: from, destination: dest, taken_by: takenBy });
      if (dest === 'Safe' || dest === 'Bank') {
        if (dest === from) throw new PostingError(`Money is already in the ${dest}`);
        row.to_method = dest;
        entries = [
          { account: ACC.money(dest), debit: amount },
          { account: ACC.money(from), credit: amount },
        ];
      } else if (dest === 'drawings') {
        entries = [
          { account: ACC.drawings, debit: amount },
          { account: ACC.money(from), credit: amount },
        ];
      } else {
        const other = OTHER_BUSINESS[business];
        const to = input.to_method || 'Cash';
        assertMoneyMethod(to);
        Object.assign(row, { to_business: other, to_method: to });
        entries = [
          { account: ACC.interco, debit: amount },
          { account: ACC.money(from), credit: amount },
          { account: ACC.money(to), debit: amount, business: other },
          { account: ACC.interco, credit: amount, business: other },
        ];
      }
    } else if (kind === 'transfer') {
      assertMoneyMethod(input.from_method);
      assertMoneyMethod(input.to_method);
      if (input.from_method === input.to_method) throw new PostingError('From and To are the same');
      const amount = round2(positive(input.amount, 'Amount'));
      Object.assign(row, { amount, from_method: input.from_method, to_method: input.to_method });
      entries = [
        { account: ACC.money(input.to_method), debit: amount },
        { account: ACC.money(input.from_method), credit: amount },
      ];
    } else if (kind === 'income') {
      assertMoneyMethod(input.to_method);
      const amount = round2(positive(input.amount, 'Amount'));
      if (!note) throw new PostingError('Say what the income is for');
      Object.assign(row, { amount, to_method: input.to_method });
      entries = [
        { account: ACC.money(input.to_method), debit: amount },
        { account: ACC.revOther, credit: amount },
      ];
    } else if (kind === 'journal') {
      if (!note) throw new PostingError('A journal voucher needs a narration');
      const lines = (input.lines || []).map((l, i) => {
        const account = String(l.account || '').trim();
        if (!journalAccountAllowed(account))
          throw new PostingError(`Line ${i + 1}: account "${account}" cannot be used in a journal`);
        const debit = round2(nonNegative(l.debit, `Line ${i + 1} debit`));
        const credit = round2(nonNegative(l.credit, `Line ${i + 1} credit`));
        if (debit > 0 === credit > 0)
          throw new PostingError(`Line ${i + 1}: enter a debit or a credit`);
        let party_id = null;
        if (account === 'ar' || account === 'ap') {
          const p = requireParty(
            db,
            l.party_id,
            business,
            account === 'ar' ? ['customer', 'both'] : ['supplier', 'both'],
            account === 'ar' ? 'Customer' : 'Supplier',
          );
          party_id = p.id;
        }
        return { account, party_id, debit, credit };
      });
      if (lines.length < 2) throw new PostingError('A journal needs at least two lines');
      const amount = round2(lines.reduce((a, l) => a + l.debit, 0));
      Object.assign(row, { amount, lines: JSON.stringify(lines) });
      entries = lines;
    } else {
      throw new PostingError(`Unknown voucher kind "${kind}"`);
    }

    const id = insertRow(db, 'vouchers', row);
    return { ref_table: 'vouchers', ref_id: id, business, note, entries };
  });
}

// ---------- orders (paperwork: no money, no stock) ----------

/** input: { kind: 'sale'|'purchase', party_id, note?, lines: [{ product_id, qty, price? }] } */
function recordOrder(db, ctx, input) {
  return db.transaction(() => {
    if (!['sale', 'purchase'].includes(input.kind))
      throw new PostingError('Order kind must be sale or purchase');
    const party = getParty(db, input.party_id);
    requireParty(
      db,
      party.id,
      party.business,
      input.kind === 'sale' ? ['customer', 'both'] : ['supplier', 'both'],
      input.kind === 'sale' ? 'Customer' : 'Supplier',
    );
    const lines = (input.lines || []).map((l) => {
      const p = getProduct(db, l.product_id);
      if (p.business !== party.business)
        throw new PostingError(`"${p.name}" belongs to the other business`);
      return {
        product_id: p.id,
        qty: positive(l.qty, `Quantity for "${p.name}"`),
        price: round2(nonNegative(l.price, `Price for "${p.name}"`)),
      };
    });
    if (!lines.length) throw new PostingError('Add at least one item');
    const id = insertRow(db, 'orders', {
      datetime: ctx.datetime || nowLocal(),
      branch_id: ctx.branch_id,
      user_id: ctx.user_id ?? null,
      business: party.business,
      kind: input.kind,
      party_id: party.id,
      note: input.note ? String(input.note).trim() : null,
    });
    for (const l of lines) insertRow(db, 'order_lines', { order_id: id, ...l });
    return id;
  })();
}

/** Close an open order: status 'done' (with what it became, e.g. "sales #12") or 'cancelled' (reason required). */
function setOrderStatus(db, id, status, { note, done_ref } = {}) {
  if (!['done', 'cancelled'].includes(status))
    throw new PostingError('Status must be done or cancelled');
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!o) throw new PostingError(`Order #${id} not found`);
  if (o.status !== 'open')
    throw new PostingError(`Order ${docNo('orders', o)} is already ${o.status}`);
  if (status === 'cancelled' && !String(note || '').trim())
    throw new PostingError('Say why the order is cancelled');
  db.prepare('UPDATE orders SET status = ?, status_note = ?, done_ref = ? WHERE id = ?').run(
    status,
    note ? String(note).trim() : null,
    done_ref || null,
    id,
  );
  return true;
}

// ---------- purchase (stock in) ----------

/** input: { business, supplier_id?, paid?=0, payment_method?, note?, lines: [{ product_id, qty, unit_cost }] } */
function recordPurchase(db, ctx, input) {
  return post(db, ctx, (c) => {
    const { business } = input;
    assertBusiness(business);
    if (!input.lines || !input.lines.length) throw new PostingError('Add at least one item');

    const lines = input.lines.map((l) => {
      const p = getProduct(db, l.product_id);
      if (p.is_service) throw new PostingError(`"${p.name}" is a service and has no stock`);
      if (p.business !== business)
        throw new PostingError(
          `"${p.name}" belongs to ${BIZ_WORDS[p.business]}, not ${BIZ_WORDS[business]}`,
        );
      return {
        p,
        qty: positive(l.qty, `Quantity for "${p.name}"`),
        unit_cost: nonNegative(l.unit_cost, `Cost for "${p.name}"`),
      };
    });
    const total = round2(lines.reduce((a, l) => a + l.qty * l.unit_cost, 0));
    const paid = round2(nonNegative(input.paid, 'Paid'));
    if (paid > total) throw new PostingError('Paid cannot be more than the purchase total');
    if (paid > 0) assertMoneyMethod(input.payment_method);

    let supplier = null;
    if (input.supplier_id != null)
      supplier = requireParty(db, input.supplier_id, business, ['supplier', 'both'], 'Supplier');
    if (paid < total && !supplier) throw new PostingError('An unpaid purchase needs a supplier');

    const id = insertRow(db, 'purchases', {
      ...txnCols(c, business, input.note),
      supplier_id: supplier ? supplier.id : null,
      total,
      paid,
      payment_method: paid > 0 ? input.payment_method : null,
    });
    for (const l of lines) {
      insertRow(db, 'purchase_lines', {
        purchase_id: id,
        product_id: l.p.id,
        qty: l.qty,
        unit_cost: l.unit_cost,
      });
      moveStock(db, c, {
        business,
        product_id: l.p.id,
        qty_delta: l.qty,
        reason: 'purchase',
        ref_table: 'purchases',
        ref_id: id,
        cost: l.unit_cost,
      });
    }
    return {
      ref_table: 'purchases',
      ref_id: id,
      business,
      note: input.note,
      entries: [
        { account: ACC.inventory, debit: total },
        paid > 0 && { account: ACC.money(input.payment_method), credit: paid },
        total > paid && { account: ACC.ap, party_id: supplier.id, credit: total - paid },
      ].filter(Boolean),
    };
  });
}

// ---------- stock received at the counter (owner, 2026-12-24: it does not wait for the owner) ----------

/** What the product cost the last time it was bought; else its average cost. */
function lastCost(db, product_id) {
  const last = db
    .prepare(
      `SELECT l.unit_cost FROM purchase_lines l JOIN purchases x ON x.id = l.purchase_id
        WHERE l.product_id = ? AND l.unit_cost > 0 AND x.reversed_of IS NULL
          AND NOT EXISTS (SELECT 1 FROM purchases r WHERE r.reversed_of = x.id)
        ORDER BY x.datetime DESC, l.id DESC LIMIT 1`,
    )
    .pluck()
    .get(product_id);
  return last ?? getProduct(db, product_id).cost;
}

/**
 * The goods go into stock when the cashier writes them down, at the last known cost, against
 * "goods received, bill not entered". r: { id, business, note?, lines: [{ product_id, qty }] }
 */
function recordReceived(db, ctx, r) {
  return post(db, ctx, (c) => {
    let total = 0;
    for (const l of r.lines) {
      const cost = lastCost(db, l.product_id);
      total += round2(l.qty * cost);
      moveStock(db, c, {
        business: r.business,
        product_id: l.product_id,
        qty_delta: l.qty,
        reason: 'purchase',
        ref_table: 'stock_receipts',
        ref_id: r.id,
        cost,
      });
    }
    return {
      ref_table: 'stock_receipts',
      ref_id: r.id,
      business: r.business,
      note: r.note,
      entries: [
        { account: ACC.inventory, debit: total },
        { account: ACC.received, credit: total },
      ],
    };
  });
}

/**
 * Takes that entry out again: the owner entered the bill (the real purchase follows at once), or the
 * delivery was wrong. real: the bill's lines [{ product_id, qty, unit_cost }]. What was sold in the
 * meantime left at the old cost, so its difference goes to the cost of goods sold, not to the stock.
 * false = the delivery never went into stock (written down before 2026-12-24).
 */
function clearReceived(db, ctx, r, real = []) {
  const moves = db
    .prepare(
      "SELECT * FROM stock_moves WHERE ref_table = 'stock_receipts' AND ref_id = ? AND reversed_of IS NULL ORDER BY id",
    )
    .all(r.id);
  if (!moves.length) return false;
  post(db, ctx, (c) => {
    let received = 0;
    let stock = 0;
    for (const m of moves) {
      const q = m.qty_delta;
      const bill = real.filter((l) => Number(l.product_id) === m.product_id);
      const billQty = bill.reduce((a, l) => a + Number(l.qty), 0);
      const billCost = bill.reduce((a, l) => a + Number(l.qty) * Number(l.unit_cost), 0);
      const here = Math.min(q, Math.max(0, stockQty(db, m.product_id, c.branch_id)));
      const sold = Math.min(q - here, billQty);
      const value = q * m.cost + (sold > 0 ? sold * (billCost / billQty - m.cost) : 0);
      received += round2(q * m.cost);
      stock += value;
      moveStock(db, c, {
        business: m.business,
        product_id: m.product_id,
        qty_delta: -q,
        reason: 'purchase',
        ref_table: 'stock_receipts',
        ref_id: r.id,
        cost: value / q,
        reversed_of: m.id,
      });
    }
    return {
      ref_table: 'stock_receipts',
      ref_id: r.id,
      business: r.business,
      note: r.why,
      entries: [
        { account: ACC.received, debit: received },
        { account: ACC.inventory, credit: round2(stock) },
        { account: ACC.cogs, debit: round2(stock) - round2(received) },
      ],
    };
  });
  return true;
}

function checkStockSnapshot(expected, actual, product) {
  if (expected !== undefined && (!Number.isFinite(expected) || Math.abs(actual - expected) > 1e-9))
    throw new PostingError(`Stock changed for "${product.name}". Refresh and count again.`);
}

// ---------- physical count (a whole count sheet at once) ----------

/**
 * input: { business, note (required), lines: [{ product_id, counted }] }
 * Each counted line becomes one stock adjustment for the difference from the books at this
 * moment; lines that already agree are skipped. All of them or none are saved.
 * Returns { ref_table: 'adjustments', ref_id: <last id>, ids, changed }.
 */
function recordCount(db, ctx, input) {
  assertBusiness(input.business);
  const note = String(input.note || '').trim();
  if (!note) throw new PostingError('A stock count needs a reason (e.g. "Month-end count")');
  if (!input.lines || !input.lines.length)
    throw new PostingError('Type at least one counted quantity');
  const seen = new Set();
  return db.transaction(() => {
    const ids = [];
    for (const l of input.lines) {
      const p = getProduct(db, l.product_id);
      if (p.business !== input.business)
        throw new PostingError(`"${p.name}" belongs to the other business`);
      if (seen.has(p.id)) throw new PostingError(`"${p.name}" is counted twice`);
      seen.add(p.id);
      if (typeof l.counted !== 'number' || !Number.isFinite(l.counted))
        throw new PostingError('Enter a counted quantity, or omit the line');
      const counted = nonNegative(l.counted, `Counted quantity for "${p.name}"`);
      const onHand = stockQty(db, p.id, ctx.branch_id);
      checkStockSnapshot(l.expected, onHand, p);
      const delta = counted - onHand;
      if (Math.abs(delta) < 1e-9) continue;
      ids.push(
        recordAdjustment(db, ctx, {
          product_id: p.id,
          qty_delta: delta,
          note: `Physical count: ${note} (counted ${round3(counted)})`,
        }).ref_id,
      );
    }
    return {
      ref_table: 'adjustments',
      ref_id: ids[ids.length - 1] || null,
      ids,
      changed: ids.length,
    };
  })();
}

// ---------- stock adjustment ----------

/** input: { product_id, qty_delta (+found / −missing), note (required) } */
function recordAdjustment(db, ctx, input) {
  return post(db, ctx, (c) => {
    const p = getProduct(db, input.product_id);
    if (p.is_service) throw new PostingError(`"${p.name}" is a service and has no stock`);
    const qty_delta = Number(input.qty_delta);
    if (!qty_delta || !Number.isFinite(qty_delta))
      throw new PostingError('Adjustment quantity cannot be 0');
    if (!input.note || !String(input.note).trim())
      throw new PostingError('A stock adjustment needs a reason');
    // Taking stock off cannot leave less than nothing on the shelf (adding is always allowed).
    const onHand = stockQty(db, p.id, c.branch_id);
    checkStockSnapshot(input.expected, onHand, p);
    if (qty_delta < 0) {
      if (onHand + qty_delta < -1e-9)
        throw new PostingError(
          `"${p.name}": only ${round3(onHand)} in stock — cannot take off ${round3(-qty_delta)}`,
        );
    }
    const cost = p.cost;
    const value = round2(qty_delta * cost);

    const id = insertRow(db, 'adjustments', {
      ...txnCols(c, p.business, input.note),
      product_id: p.id,
      qty_delta,
      cost,
    });
    moveStock(db, c, {
      business: p.business,
      product_id: p.id,
      qty_delta,
      reason: 'adjust',
      ref_table: 'adjustments',
      ref_id: id,
      cost,
    });
    return {
      ref_table: 'adjustments',
      ref_id: id,
      business: p.business,
      note: input.note,
      entries: [
        { account: ACC.inventory, debit: value }, // negative value flips to a credit
        { account: ACC.stockAdjust, credit: value },
      ],
    };
  });
}

// ---------- opening balances (cut-off date) ----------

/**
 * input (one of):
 *   { kind: 'cash',  business, payment_method, amount }
 *   { kind: 'stock', product_id, qty, unit_cost }
 *   { kind: 'party', party_id, amount, side? }   amount > 0 = normal balance (they owe us / we owe them);
 *                                                amount < 0 = advance. side ('ar'|'ap') needed for type 'both'.
 * Every opening posts against capital, so opening capital = cash + inventory + AR − AP.
 */
function recordOpening(db, ctx, input) {
  return post(db, ctx, (c) => {
    if (input.kind === 'cash') {
      assertBusiness(input.business);
      assertMoneyMethod(input.payment_method);
      const amount = round2(positive(input.amount, 'Opening cash'));
      const id = insertRow(db, 'opening_entries', {
        ...txnCols(c, input.business, input.note),
        kind: 'cash',
        payment_method: input.payment_method,
        amount,
      });
      return {
        ref_table: 'opening_entries',
        ref_id: id,
        business: input.business,
        note: input.note,
        entries: [
          { account: ACC.money(input.payment_method), debit: amount },
          { account: ACC.capital, credit: amount },
        ],
      };
    }

    if (input.kind === 'stock') {
      const p = getProduct(db, input.product_id);
      if (p.is_service) throw new PostingError(`"${p.name}" is a service and has no stock`);
      const qty = positive(input.qty, 'Opening quantity');
      const unit_cost = nonNegative(input.unit_cost ?? p.cost, 'Opening cost');
      const amount = round2(qty * unit_cost);
      const id = insertRow(db, 'opening_entries', {
        ...txnCols(c, p.business, input.note),
        kind: 'stock',
        product_id: p.id,
        qty,
        amount,
      });
      moveStock(db, c, {
        business: p.business,
        product_id: p.id,
        qty_delta: qty,
        reason: 'opening',
        ref_table: 'opening_entries',
        ref_id: id,
        cost: unit_cost,
      });
      return {
        ref_table: 'opening_entries',
        ref_id: id,
        business: p.business,
        note: input.note,
        entries: [
          { account: ACC.inventory, debit: amount },
          { account: ACC.capital, credit: amount },
        ],
      };
    }

    if (input.kind === 'party') {
      const party = getParty(db, input.party_id);
      const side =
        input.side || (party.type === 'customer' ? 'ar' : party.type === 'supplier' ? 'ap' : null);
      if (!['ar', 'ap'].includes(side))
        throw new PostingError(
          `Say whether "${party.name}"'s opening balance is a receivable (ar) or payable (ap)`,
        );
      const amount = round2(Number(input.amount));
      if (!amount || !Number.isFinite(amount))
        throw new PostingError('Opening balance cannot be 0');
      const id = insertRow(db, 'opening_entries', {
        ...txnCols(c, party.business, input.note),
        kind: 'party',
        party_id: party.id,
        party_side: side,
        amount,
      });
      const entries =
        side === 'ar'
          ? [
              { account: ACC.ar, party_id: party.id, debit: amount },
              { account: ACC.capital, credit: amount },
            ]
          : [
              { account: ACC.capital, debit: amount },
              { account: ACC.ap, party_id: party.id, credit: amount },
            ];
      return {
        ref_table: 'opening_entries',
        ref_id: id,
        business: party.business,
        note: input.note,
        entries,
      };
    }

    throw new PostingError(`Unknown opening kind "${input.kind}"`);
  });
}

// ---------- returns (part of a bill comes back) ----------

const RETURN_REFUND_ACCOUNT = 'Account';
const reasonOf = (note) => {
  const r = String(note || '').trim();
  if (!r) throw new PostingError('A return needs a reason');
  return r;
};

// Net quantity already returned per original line (reversed returns cancel out, since a
// reversal copies the lines with negative qty).
function returnedQty(db, linesTable, fk, id) {
  const m = new Map();
  for (const r of db
    .prepare(
      `SELECT ${fk} AS k, sum(qty) AS q FROM ${linesTable} WHERE ${fk} IN (${id.map(() => '?').join(',') || 'NULL'}) GROUP BY ${fk}`,
    )
    .all(...id))
    m.set(r.k, r.q);
  return m;
}

/**
 * Customer brings items back from sale #sale_id.
 * input: { sale_id, refund_method: <money method> | 'Account', note (reason), lines: [{ sale_line_id, qty, amount? }] }
 * amount = what is given back for that line when it is less than was paid (never more); the note says so.
 * Money: the goods' value (at the net price charged) is paid back by the method, or taken off
 * the customer's balance ('Account', named customers only). Stock comes back at its cost on the bill.
 */
function recordSaleReturn(db, ctx, input) {
  return post(db, ctx, (c) => {
    const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(input.sale_id);
    if (!sale) throw new PostingError(`Bill #${input.sale_id} not found`);
    if (sale.reversed_of != null) throw new PostingError('That entry is itself a reversal');
    if (db.prepare('SELECT 1 FROM sales WHERE reversed_of = ?').get(sale.id))
      throw new PostingError(`${docNo('sales', sale)} was reversed — nothing to return`);
    const reason = reasonOf(input.note);
    const method = input.refund_method;
    if (method === RETURN_REFUND_ACCOUNT) {
      if (!sale.customer_id)
        throw new PostingError(
          'A walk-in bill cannot be settled on account — refund the money instead',
        );
    } else assertMoneyMethod(method);

    const saleLines = new Map(
      db
        .prepare('SELECT * FROM sale_lines WHERE sale_id = ?')
        .all(sale.id)
        .map((l) => [l.id, l]),
    );
    const done = returnedQty(db, 'sale_return_lines', 'sale_line_id', [...saleLines.keys()]);
    const seen = new Set();
    // A whole-bill discount is shared over the lines in proportion to their value.
    const billFactor = sale.subtotal > 0 ? sale.total / sale.subtotal : 1;
    const lines = (input.lines || [])
      .filter((l) => Number(l.qty) > 0)
      .map((l) => {
        const sl = saleLines.get(Number(l.sale_line_id));
        if (!sl) throw new PostingError(`Line ${l.sale_line_id} is not on ${docNo('sales', sale)}`);
        if (seen.has(sl.id)) throw new PostingError('Combine quantities for the same return line');
        seen.add(sl.id);
        const p = getProduct(db, sl.product_id);
        const qty = positive(l.qty, `Return quantity for "${p.name}"`);
        const left = sl.qty - (done.get(sl.id) || 0);
        if (qty > left + 1e-9)
          throw new PostingError(
            `"${p.name}": only ${left} left to return on ${docNo('sales', sale)}`,
          );
        const paid_each = sl.qty ? (sl.line_total / sl.qty) * billFactor : 0;
        const worth = round2(qty * paid_each);
        if (l.amount == null)
          return { sl, p, qty, unit_price: paid_each, line_total: worth, worth };
        const given = round2(positive(l.amount, `Amount to give back for "${p.name}"`));
        if (given > worth + 0.004)
          throw new PostingError(
            `"${p.name}": the customer paid Rs ${worth}, so no more than that can be given back`,
          );
        return { sl, p, qty, unit_price: given / qty, line_total: given, worth };
      });
    if (!lines.length) throw new PostingError('Enter the quantity coming back');

    const total = round2(lines.reduce((a, l) => a + l.line_total, 0));
    const worth = round2(lines.reduce((a, l) => a + l.worth, 0));
    const note =
      total < worth - 0.004 ? `${reason} (given back Rs ${total} of Rs ${worth})` : reason;
    const refund = method === RETURN_REFUND_ACCOUNT ? 0 : total;
    const id = insertRow(db, 'sale_returns', {
      ...txnCols(c, sale.business, note),
      sale_id: sale.id,
      customer_id: sale.customer_id,
      refund_method: method,
      total,
      refund,
    });
    let cost = 0;
    for (const l of lines) {
      insertRow(db, 'sale_return_lines', {
        return_id: id,
        sale_line_id: l.sl.id,
        product_id: l.p.id,
        qty: l.qty,
        unit_price: l.unit_price,
        cost_at_sale: l.sl.cost_at_sale,
        line_total: l.line_total,
      });
      if (!l.p.is_service) {
        moveStock(db, c, {
          business: sale.business,
          product_id: l.p.id,
          qty_delta: l.qty,
          reason: 'sale',
          ref_table: 'sale_returns',
          ref_id: id,
          cost: l.sl.cost_at_sale,
        });
        cost += l.qty * l.sl.cost_at_sale;
      }
    }
    cost = round2(cost);
    return {
      ref_table: 'sale_returns',
      ref_id: id,
      business: sale.business,
      note,
      entries: [
        { account: ACC.revRetail, debit: total },
        refund > 0 && { account: ACC.money(method), credit: refund },
        total > refund && { account: ACC.ar, party_id: sale.customer_id, credit: total - refund },
        { account: ACC.inventory, debit: cost },
        { account: ACC.cogs, credit: cost },
      ].filter(Boolean),
    };
  });
}

/**
 * Items go back to the supplier from purchase #purchase_id, at the cost on that invoice.
 * input: { purchase_id, refund_method: 'Account' | <money method>, note (reason), lines: [{ purchase_line_id, qty }] }
 */
function recordPurchaseReturn(db, ctx, input) {
  return post(db, ctx, (c) => {
    const pur = db.prepare('SELECT * FROM purchases WHERE id = ?').get(input.purchase_id);
    if (!pur) throw new PostingError(`Purchase #${input.purchase_id} not found`);
    if (pur.reversed_of != null) throw new PostingError('That entry is itself a reversal');
    if (db.prepare('SELECT 1 FROM purchases WHERE reversed_of = ?').get(pur.id))
      throw new PostingError(`${docNo('purchases', pur)} was reversed — nothing to return`);
    const note = reasonOf(input.note);
    const method = input.refund_method;
    if (method === RETURN_REFUND_ACCOUNT) {
      if (!pur.supplier_id)
        throw new PostingError('This purchase has no supplier — choose how the money comes back');
    } else assertMoneyMethod(method);

    const purLines = new Map(
      db
        .prepare('SELECT * FROM purchase_lines WHERE purchase_id = ?')
        .all(pur.id)
        .map((l) => [l.id, l]),
    );
    const done = returnedQty(db, 'purchase_return_lines', 'purchase_line_id', [...purLines.keys()]);
    const lines = (input.lines || [])
      .filter((l) => Number(l.qty) > 0)
      .map((l) => {
        const pl = purLines.get(Number(l.purchase_line_id));
        if (!pl)
          throw new PostingError(`Line ${l.purchase_line_id} is not on ${docNo('purchases', pur)}`);
        const p = getProduct(db, pl.product_id);
        const qty = positive(l.qty, `Return quantity for "${p.name}"`);
        const left = round2(pl.qty - (done.get(pl.id) || 0));
        if (qty > left + 1e-9)
          throw new PostingError(
            `"${p.name}": only ${left} left to return on ${docNo('purchases', pur)}`,
          );
        const onHand = stockQty(db, p.id, c.branch_id);
        if (qty > onHand + 1e-9)
          throw new PostingError(`"${p.name}": only ${onHand} in stock — cannot send back ${qty}`);
        return { pl, p, qty, line_total: round2(qty * pl.unit_cost) };
      });
    if (!lines.length) throw new PostingError('Enter the quantity going back');

    const total = round2(lines.reduce((a, l) => a + l.line_total, 0));
    const refund = method === RETURN_REFUND_ACCOUNT ? 0 : total;
    const id = insertRow(db, 'purchase_returns', {
      ...txnCols(c, pur.business, note),
      purchase_id: pur.id,
      supplier_id: pur.supplier_id,
      refund_method: method,
      total,
      refund,
    });
    for (const l of lines) {
      insertRow(db, 'purchase_return_lines', {
        return_id: id,
        purchase_line_id: l.pl.id,
        product_id: l.p.id,
        qty: l.qty,
        unit_cost: l.pl.unit_cost,
      });
      moveStock(db, c, {
        business: pur.business,
        product_id: l.p.id,
        qty_delta: -l.qty,
        reason: 'purchase',
        ref_table: 'purchase_returns',
        ref_id: id,
        cost: l.pl.unit_cost,
      });
    }
    return {
      ref_table: 'purchase_returns',
      ref_id: id,
      business: pur.business,
      note,
      entries: [
        refund > 0 && { account: ACC.money(method), debit: refund },
        total > refund && { account: ACC.ap, party_id: pur.supplier_id, debit: total - refund },
        { account: ACC.inventory, credit: total },
      ].filter(Boolean),
    };
  });
}

// ---------- day-close cash count (a record, not a posting) ----------

/** Expected balance per money method at this branch, both businesses together (one drawer). */
function expectedMoney(db, branch_id, upTo) {
  const m = {};
  for (const r of db
    .prepare(
      `SELECT substr(account, 7) AS method, round(sum(debit) - sum(credit), 2) AS bal FROM ledger
      WHERE account LIKE 'money:%' AND branch_id = ? AND datetime <= ? GROUP BY account`,
    )
    .all(branch_id, upTo))
    m[r.method] = r.bal;
  return m;
}

/** input: { counts: { Cash: 12000, JazzCash: 3000, … }, note? } — staff count blind; expected is stored for the office. */
function recordCashCount(db, ctx, input) {
  return db.transaction(() => {
    const counts = Object.entries(input.counts || {}).filter(([, v]) => v !== '' && v != null);
    if (!counts.length) throw new PostingError('Enter at least one counted amount');
    const datetime = ctx.datetime || nowLocal();
    assertOpen(db, ctx.branch_id, datetime);
    const expected = expectedMoney(db, ctx.branch_id, datetime);
    const ids = [];
    for (const [method, v] of counts) {
      assertMoneyMethod(method);
      const counted = round2(nonNegative(v, `Counted ${method}`));
      ids.push(
        insertRow(db, 'cash_counts', {
          datetime,
          branch_id: ctx.branch_id,
          user_id: ctx.user_id ?? null,
          payment_method: method,
          counted,
          expected: expected[method] || 0,
          note: input.note ? String(input.note).trim() : null,
        }),
      );
    }
    return ids.length;
  })();
}

// ---------- stock transfers between branches ----------
//
// Each branch PC keeps its own books, so a transfer is two entries on two PCs:
//   sender:   Dr branch:<receiver>   Cr inventory     (the other branch now owes us the stock)
//   receiver: Dr inventory           Cr branch:<sender>
// Both use the sender's cost, taken from the transfer note, so when Satellite Town combines
// the branches the two branch accounts cancel out. A short delivery leaves a difference
// that shows up in the combined view instead of disappearing.

const branchAccount = (branchId) => `branch:${branchId}`;
function branchRow(db, id) {
  const b = db.prepare('SELECT id, name, code FROM branches WHERE id = ?').get(id);
  if (!b) throw new PostingError(`Branch #${id} not found`);
  return b;
}

/** input: { business, to_branch_id, note?, lines: [{ product_id, qty }] } */
function recordTransferOut(db, ctx, input) {
  return post(db, ctx, (c) => {
    const { business } = input;
    assertBusiness(business);
    const to = branchRow(db, Number(input.to_branch_id));
    if (to.id === c.branch_id) throw new PostingError('Choose another branch to send to');
    if (!input.lines || !input.lines.length) throw new PostingError('Add at least one item');
    const lines = input.lines.map((l) => {
      const p = getProduct(db, l.product_id);
      if (p.is_service) throw new PostingError(`"${p.name}" is a service, not stock`);
      if (p.business !== business)
        throw new PostingError(`"${p.name}" belongs to the other business`);
      return { p, qty: positive(l.qty, `Quantity for "${p.name}"`), cost: p.cost };
    });
    // Never send more than this branch has (the same product on two lines counts once).
    const want = new Map();
    for (const l of lines) want.set(l.p.id, (want.get(l.p.id) || 0) + l.qty);
    for (const l of lines) {
      const onHand = stockQty(db, l.p.id, c.branch_id);
      if (want.get(l.p.id) > onHand + 1e-9)
        throw new PostingError(
          `"${l.p.name}": only ${round3(onHand)} in stock here — cannot send ${round3(want.get(l.p.id))}`,
        );
    }
    const total = round2(lines.reduce((a, l) => a + l.qty * l.cost, 0));
    const from = branchRow(db, c.branch_id);
    // The number is fixed before the row exists: <branch code>-<next id>, e.g. ST-12.
    const nextId = (db.prepare('SELECT max(id) AS m FROM stock_transfers').get().m || 0) + 1;
    const id = insertRow(db, 'stock_transfers', {
      ...txnCols(c, business, input.note),
      direction: 'out',
      other_branch_id: to.id,
      transfer_no: `${from.code}-${nextId}`,
      total,
    });
    for (const l of lines) {
      insertRow(db, 'stock_transfer_lines', {
        transfer_id: id,
        product_id: l.p.id,
        qty: l.qty,
        cost: l.cost,
      });
      moveStock(db, c, {
        business,
        product_id: l.p.id,
        qty_delta: -l.qty,
        reason: 'adjust',
        ref_table: 'stock_transfers',
        ref_id: id,
        cost: l.cost,
      });
    }
    return {
      ref_table: 'stock_transfers',
      ref_id: id,
      business,
      note: `Stock sent to ${to.name}`,
      entries: [
        { account: branchAccount(to.id), debit: total },
        { account: ACC.inventory, credit: total },
      ],
    };
  });
}

/** The note that travels with the goods (as a file); products are matched by code. */
function transferNote(db, id) {
  const t = db.prepare('SELECT * FROM stock_transfers WHERE id = ?').get(id);
  if (!t || t.direction !== 'out')
    throw new PostingError(`Transfer #${id} is not a transfer sent from here`);
  const lines = db
    .prepare(
      `SELECT p.code, p.name, p.company, p.unit, p.sale_price, l.qty, l.cost
    FROM stock_transfer_lines l JOIN products p ON p.id = l.product_id WHERE l.transfer_id = ?`,
    )
    .all(id);
  return {
    format: 'petsmedic-transfer-v1',
    transfer_no: t.transfer_no,
    date: t.datetime.slice(0, 10),
    business: t.business,
    from_branch: branchRow(db, t.branch_id),
    to_branch: branchRow(db, t.other_branch_id),
    note: t.note || '',
    total: t.total,
    lines,
  };
}

/**
 * Receives a transfer note. received: { <code>: qty } when less arrived than was sent
 * (each short item is listed in the note of the entry). Unknown product codes are refused,
 * unless create_missing (owner) adds them from the note first.
 */
function recordTransferIn(
  db,
  ctx,
  note,
  { received = {}, create_missing = false, extra_note = '' } = {},
) {
  if (!note || note.format !== 'petsmedic-transfer-v1')
    throw new PostingError('This is not a transfer note file');
  return post(db, ctx, (c) => {
    const here = branchRow(db, c.branch_id);
    if (note.to_branch.id !== here.id)
      throw new PostingError(`This transfer was sent to ${note.to_branch.name}, not ${here.name}`);
    if (
      db
        .prepare(
          "SELECT 1 FROM stock_transfers WHERE transfer_no = ? AND direction = 'in' AND reversed_of IS NULL",
        )
        .get(note.transfer_no)
    ) {
      throw new PostingError(`Transfer ${note.transfer_no} has already been received`);
    }
    const byCode = db.prepare('SELECT * FROM products WHERE code = ? AND business = ?');
    const missing = note.lines.filter((l) => !byCode.get(l.code, note.business));
    if (missing.length && !create_missing) {
      throw new PostingError(
        `Not in this branch's product list: ${missing.map((l) => `${l.code} ${l.name}`).join(', ')}. The owner can add them while receiving.`,
      );
    }
    for (const l of missing) {
      db.prepare(
        'INSERT INTO products (code, name, company, unit, sale_price, business) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(l.code, l.name, l.company || null, l.unit || 'PCS', l.sale_price || 0, note.business);
    }
    const short = [];
    const lines = note.lines
      .map((l) => {
        const p = byCode.get(l.code, note.business);
        const got =
          received[l.code] == null
            ? l.qty
            : nonNegative(received[l.code], `Received quantity of "${l.name}"`);
        if (got > l.qty + 1e-9)
          throw new PostingError(`More "${l.name}" received (${got}) than was sent (${l.qty})`);
        if (got < l.qty) short.push(`${l.name} short ${round2(l.qty - got)}`);
        return { p, qty: got, cost: l.cost };
      })
      .filter((l) => l.qty > 0);
    if (!lines.length) throw new PostingError('Nothing was received');
    const total = round2(lines.reduce((a, l) => a + l.qty * l.cost, 0));
    const text = [
      `Received ${note.transfer_no} from ${note.from_branch.name}`,
      short.length ? `SHORT: ${short.join('; ')}` : '',
      extra_note,
    ]
      .filter(Boolean)
      .join('. ');
    const id = insertRow(db, 'stock_transfers', {
      ...txnCols(c, note.business, text),
      direction: 'in',
      other_branch_id: note.from_branch.id,
      transfer_no: note.transfer_no,
      total,
    });
    for (const l of lines) {
      insertRow(db, 'stock_transfer_lines', {
        transfer_id: id,
        product_id: l.p.id,
        qty: l.qty,
        cost: l.cost,
      });
      moveStock(db, c, {
        business: note.business,
        product_id: l.p.id,
        qty_delta: l.qty,
        reason: 'adjust',
        ref_table: 'stock_transfers',
        ref_id: id,
        cost: l.cost,
      });
    }
    return {
      ref_table: 'stock_transfers',
      ref_id: id,
      business: note.business,
      note: text,
      short,
      entries: [
        { account: ACC.inventory, debit: total },
        { account: branchAccount(note.from_branch.id), credit: total },
      ],
    };
  });
}

// ---------- reversal (the only way to correct a record) ----------

const REVERSIBLE = {
  // staff (src/db/staff.js): an advance already cut from a salary cannot be reversed on its own
  staff_advances: {
    negate: ['amount'],
    check: (db, orig) => {
      const left = db
        .prepare('SELECT coalesce(sum(debit) - sum(credit), 0) AS b FROM ledger WHERE account = ?')
        .get('staff:' + orig.staff_id).b;
      if (left < orig.amount - 0.005)
        throw new PostingError(
          'Part of this advance was already cut from a salary: reverse that salary payment first',
        );
    },
  },
  salary_payments: { negate: ['gross', 'advance_cut', 'paid', 'bonus', 'deduction'] },
  sales: {
    negate: ['subtotal', 'discount', 'total', 'paid'],
    lines: { table: 'sale_lines', fk: 'sale_id', negate: ['qty', 'discount', 'line_total'] },
  },
  opd: {
    negate: ['amount', 'paid'],
    lines: { table: 'opd_lines', fk: 'opd_id', negate: ['qty', 'line_total'] },
  },
  expenses: { negate: ['amount'] },
  payments: { negate: ['amount', 'discount'] },
  vouchers: { negate: ['amount'] },
  purchases: {
    negate: ['total', 'paid'],
    lines: { table: 'purchase_lines', fk: 'purchase_id', negate: ['qty'] },
  },
  adjustments: { negate: ['qty_delta'] },
  opening_entries: { negate: ['qty', 'amount'] },
  sale_returns: {
    negate: ['total', 'refund'],
    lines: { table: 'sale_return_lines', fk: 'return_id', negate: ['qty', 'line_total'] },
  },
  purchase_returns: {
    negate: ['total', 'refund'],
    lines: { table: 'purchase_return_lines', fk: 'return_id', negate: ['qty'] },
  },
  stock_transfers: {
    negate: ['total'],
    lines: { table: 'stock_transfer_lines', fk: 'transfer_id', negate: ['qty'] },
  },
};
// A bill with returns still standing can't be reversed whole (that would undo the returned items twice).
const RETURNS_OF = {
  sales: ['sale_returns', 'sale_id'],
  purchases: ['purchase_returns', 'purchase_id'],
};

/**
 * Posts a red minus entry that cancels `table`#`id`: a new business row with negated
 * amounts, returned stock, and mirrored ledger rows. The original is never touched.
 */
function reverse(db, ctx, table, id, comment) {
  const spec = REVERSIBLE[table];
  if (!spec) throw new PostingError(`"${table}" records cannot be reversed`);
  const reason = String(comment || '').trim();
  if (!reason) throw new PostingError('A reversal needs a comment saying why');

  // a correction belongs to the branch of the entry, whatever this screen works as
  const branch_id =
    db.prepare(`SELECT branch_id FROM ${table} WHERE id = ?`).pluck().get(id) ?? ctx.branch_id;
  return post(db, { ...ctx, branch_id }, (c) => {
    const orig = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!orig) throw new PostingError(`${table} #${id} not found`);
    if (orig.reversed_of != null) throw new PostingError('A reversal cannot itself be reversed');
    assertReversible(db, c.branch_id, orig.datetime);
    if (spec.check) spec.check(db, orig);
    if (db.prepare(`SELECT 1 FROM ${table} WHERE reversed_of = ?`).get(id))
      throw new PostingError(`${docNo(table, orig)} is already reversed`);
    if (RETURNS_OF[table]) {
      const [rt, fk] = RETURNS_OF[table];
      const open = db
        .prepare(
          `SELECT count(*) n FROM ${rt} r WHERE r.${fk} = ? AND r.reversed_of IS NULL
        AND NOT EXISTS (SELECT 1 FROM ${rt} x WHERE x.reversed_of = r.id)`,
        )
        .get(id).n;
      if (open)
        throw new PostingError(
          `${docNo(table, orig)} has ${open} return(s) — reverse those first, or return the remaining items instead`,
        );
    }

    const row = { ...orig };
    delete row.id;
    delete row.created_at;
    Object.assign(row, {
      datetime: c.datetime,
      user_id: c.user_id ?? null,
      note: reason,
      reversed_of: id,
    });
    for (const col of spec.negate) if (row[col] != null) row[col] = -row[col];
    const newId = insertRow(db, table, row);

    if (spec.lines) {
      const { table: lt, fk, negate } = spec.lines;
      for (const line of db.prepare(`SELECT * FROM ${lt} WHERE ${fk} = ?`).all(id)) {
        const nl = { ...line, [fk]: newId };
        delete nl.id;
        for (const col of negate) nl[col] = -nl[col];
        insertRow(db, lt, nl);
      }
    }

    for (const m of db
      .prepare('SELECT * FROM stock_moves WHERE ref_table = ? AND ref_id = ? ORDER BY id')
      .all(table, id)) {
      moveStock(
        db,
        { ...c, branch_id: m.branch_id },
        {
          business: m.business,
          product_id: m.product_id,
          qty_delta: -m.qty_delta,
          reason: m.reason,
          ref_table: table,
          ref_id: newId,
          cost: m.cost,
          reversed_of: m.id,
        },
      );
    }

    const entries = db
      .prepare('SELECT * FROM ledger WHERE ref_table = ? AND ref_id = ? ORDER BY id')
      .all(table, id)
      .map((l) => ({
        account: l.account,
        party_id: l.party_id,
        business: l.business,
        debit: l.credit,
        credit: l.debit,
        reversed_of: l.id,
      }));

    return { ref_table: table, ref_id: newId, business: orig.business, note: reason, entries };
  });
}

module.exports = {
  petRecord,
  recordSale,
  recordOpd,
  recordExpense,
  recordPayment,
  recordPurchase,
  recordReceived,
  clearReceived,
  recordAdjustment,
  recordCount,
  recordOpening,
  reverse,
  stockQty,
  recordSaleReturn,
  recordPurchaseReturn,
  recordCashCount,
  expectedMoney,
  RETURN_REFUND_ACCOUNT,
  recordVoucher,
  recordOrder,
  setOrderStatus,
  CASHOUT_DESTINATIONS,
  recordTransferOut,
  recordTransferIn,
  transferNote,
};
