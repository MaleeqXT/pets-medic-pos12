// Master data (products, parties, settings, PIN). These are not money records, so they
// can be edited — but anything that would rewrite history (stock, cost, balances,
// a party's or product's business once it has transactions) is refused.

const crypto = require('node:crypto');
const transactions = require('./transactions');
const { PostingError, assertBusiness } = require('./ledger');
const { getSetting, setSetting, getUi } = require('./state');
const { hashPin } = require('./migrations');
const productFields = require('./productfields');
const units = require('../units');

const bool = (v) => (v === true || /^(y|yes|true|1)$/i.test(String(v ?? '').trim()) ? 1 : 0);
const numOrNull = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const hasHistory = (db, col, id) =>
  !!db.prepare(`SELECT 1 FROM ledger WHERE ${col} = ? LIMIT 1`).get(id);
const productHasMoves = (db, id) =>
  !!db.prepare('SELECT 1 FROM stock_moves WHERE product_id = ? LIMIT 1').get(id);

function normBusiness(v) {
  const s = String(v ?? '')
    .trim()
    .toLowerCase();
  if (!s) return 'pets_medic';
  if (/^(kt|khosa|khosa[ _]traders?)$/.test(s)) return 'khosa_traders';
  if (/^(pm|pets?[ _]?medic|the pets medic)$/.test(s)) return 'pets_medic';
  assertBusiness(s);
  return s;
}

// Every change to an existing product's details is kept in product_changes (v10).
const LOGGED_FIELDS = [
  'code',
  'name',
  'urdu_name',
  'company',
  'category',
  'supplier',
  'unit',
  'sell_by_weight',
  'sale_price',
  'trade_price',
  'low_alert',
  'expiry_req',
  'is_shower',
  'active',
];
const localNow = () => {
  const d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ');
};
function logProductChanges(db, ctx, id, old, row, source) {
  const has = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'product_changes'")
    .get();
  if (!has) return;
  const ins = db.prepare(
    `INSERT INTO product_changes (product_id, field, old_value, new_value, user_id, source, changed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const txt = (v) => (v == null || v === '' ? null : String(v));
  const at = (ctx && ctx.datetime) || localNow();
  const src = ['form', 'sheet', 'import'].includes(source) ? source : 'form';
  for (const f of LOGGED_FIELDS) {
    const a = txt(old[f]),
      b = txt(row[f]);
    const same = a === b || (a != null && b != null && !isNaN(a) && !isNaN(b) && +a === +b);
    if (!same) ins.run(id, f, a, b, ctx ? ctx.user_id : null, src, at);
  }
  const was = JSON.parse(old.extra || '{}'),
    is = JSON.parse(row.extra || '{}');
  for (const f of productFields.listFields(db)) {
    const a = txt(was[f.key]),
      b = txt(is[f.key]);
    if (a !== b) ins.run(id, f.name, a, b, ctx ? ctx.user_id : null, src, at);
  }
}

/**
 * The in-app price sheet: saves every edited product in one transaction (all or nothing).
 * A bad row stops the save and names the product, so nothing is half-saved.
 */
function saveProductSheet(db, ctx, list) {
  if (!Array.isArray(list) || !list.length) throw new PostingError('Nothing to save');
  return db.transaction(() => {
    for (const p of list) {
      if (!p || !p.id) throw new PostingError('The sheet only edits products that already exist');
      for (const k of ['sale_price', 'trade_price']) {
        const n = Number(p[k]);
        if (p[k] !== '' && p[k] != null && (!Number.isFinite(n) || n < 0))
          throw new PostingError(`${p.code || p.name}: ${k.replace('_', ' ')} must be a number`);
      }
      try {
        saveProduct(db, ctx, { ...p, _source: 'sheet', opening_qty: 0 });
      } catch (e) {
        throw new PostingError(`${p.code || ''} ${p.name || ''}: ${e.message}`.trim());
      }
    }
    return { saved: list.length };
  })();
}

/** Recent product changes, newest first (owner only). */
function productChanges(db, { product_id, limit = 300 } = {}) {
  return db
    .prepare(
      `SELECT c.id, c.product_id, p.code, p.name, c.field, c.old_value, c.new_value, c.source,
              c.changed_at, u.name AS user
       FROM product_changes c JOIN products p ON p.id = c.product_id
       LEFT JOIN users u ON u.id = c.user_id
       WHERE (? IS NULL OR c.product_id = ?)
       ORDER BY c.changed_at DESC, c.id DESC LIMIT ?`,
    )
    .all(product_id ?? null, product_id ?? null, Math.min(Number(limit) || 300, 5000));
}

/** The next free product code: one more than the highest all-digit code (1001 when there is none). */
function nextProductCode(db) {
  const top = db
    .prepare(
      "SELECT MAX(CAST(code AS INTEGER)) AS n FROM products WHERE code <> '' AND code NOT GLOB '*[^0-9]*'",
    )
    .get().n;
  let n = Math.max(Number(top) || 0, 1000) + 1;
  const taken = db.prepare('SELECT 1 FROM products WHERE code = ?');
  while (taken.get(String(n))) n++;
  return String(n);
}

/**
 * The New / Edit product form (owner, 2026-12-12: "user just come, enter the details and enter the
 * product, don't give any error"). Only the name is needed. A blank code gets the next free code;
 * a code another product already uses gets the next free code on a new product, and keeps the old
 * code on an edit. Returns { id, code } so the screen can say which code was used.
 */
function saveProductFromForm(db, ctx, p) {
  const code = String(p.code ?? '').trim();
  const dup = code ? db.prepare('SELECT id FROM products WHERE code = ?').get(code) : null;
  const id = p.id ? Number(p.id) : null;
  let use = code;
  if (!code || (dup && dup.id !== id)) {
    const old = id ? db.prepare('SELECT code FROM products WHERE id = ?').get(id) : null;
    use = old ? old.code : nextProductCode(db);
  }
  const saved = saveProduct(db, ctx, { ...p, code: use });
  return { id: saved, code: use, codeChanged: use !== code };
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** A supplier's account by its name, in one business. */
const supplierAccount = (db, business, name) =>
  db
    .prepare("SELECT id, name FROM parties WHERE business = ? AND type <> 'customer' ORDER BY id")
    .all(business)
    .find((x) => sameName(x.name, name));
/** The product's supplier is kept by name, spelled as on the supplier's account when there is one. */
function supplierName(db, business, value) {
  const name = String(value ?? '').trim();
  return name ? supplierAccount(db, business, name)?.name || name : null;
}
/** A supplier got a new name: their products follow. */
function renameSupplier(db, ctx, old, row) {
  if (old.type === 'customer' || old.name === row.name) return;
  const list = db
    .prepare('SELECT * FROM products WHERE business = ? AND supplier = ?')
    .all(old.business, old.name);
  for (const p of list) {
    db.prepare('UPDATE products SET supplier = ? WHERE id = ?').run(row.name, p.id);
    logProductChanges(db, ctx, p.id, p, { ...p, supplier: row.name }, 'form');
  }
}

/** p: { id?, code, name, urdu_name, company, supplier, category, unit, sell_by_weight, sale_price, trade_price,
 *       low_alert, expiry_req, is_service, business, active, opening_qty?, opening_cost? } */
function saveProduct(db, ctx, p) {
  return db.transaction(() => {
    const code = String(p.code ?? '').trim();
    const name = String(p.name ?? '').trim();
    if (!code || !name) throw new PostingError('Code and name are required');
    const row = {
      code,
      name,
      urdu_name: p.urdu_name || null,
      company: p.company || null,
      category: p.category || null,
      // the unit decides (src/units.js): only unit KG is sold by weight
      unit: units.normUnit(p.unit),
      sell_by_weight: units.byWeight(p.unit) ? 1 : 0,
      sale_price: Number(p.sale_price) || 0,
      trade_price: Number(p.trade_price) || 0,
      low_alert: numOrNull(p.low_alert),
      expiry_req: bool(p.expiry_req),
      is_service: bool(p.is_service),
      business: normBusiness(p.business),
      active: p.active === undefined ? 1 : bool(p.active),
    };
    const dup = db.prepare('SELECT id FROM products WHERE code = ?').get(code);
    let id = p.id ? Number(p.id) : null;
    if (dup && dup.id !== id) throw new PostingError(`Product code "${code}" already exists`);
    const before = id
      ? db.prepare('SELECT extra, supplier, is_shower FROM products WHERE id = ?').get(id)
      : null;
    // a shower is a Pets Medic service; a save that does not send it keeps it
    if (row.business === 'pets_medic' && bool(p.is_shower)) row.is_service = 1;
    row.is_shower =
      row.business === 'pets_medic' && row.is_service
        ? bool(p.is_shower === undefined ? before?.is_shower : p.is_shower)
        : 0;
    // a save that does not send the supplier keeps it
    row.supplier = supplierName(
      db,
      row.business,
      p.supplier === undefined ? before?.supplier : p.supplier,
    );
    row.extra = productFields.mergeValues(productFields.listFields(db), before?.extra, p.extra);

    if (id) {
      const old = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!old) throw new PostingError('Product not found');
      if (
        productHasMoves(db, id) &&
        (old.business !== row.business || old.is_service !== row.is_service)
      ) {
        throw new PostingError(
          `"${old.name}" already has stock history — its business / service type cannot change`,
        );
      }
      db.prepare(
        `UPDATE products SET code=@code, name=@name, urdu_name=@urdu_name, company=@company, category=@category, supplier=@supplier,
        unit=@unit, sell_by_weight=@sell_by_weight, sale_price=@sale_price, trade_price=@trade_price, low_alert=@low_alert,
        expiry_req=@expiry_req, is_service=@is_service, is_shower=@is_shower, business=@business, active=@active, extra=@extra WHERE id=@id`,
      ).run({ ...row, id });
      logProductChanges(db, ctx, id, old, row, p._source);
    } else {
      id = Number(
        db
          .prepare(
            `INSERT INTO products (code, name, urdu_name, company, category, supplier, unit, sell_by_weight, sale_price,
        trade_price, low_alert, expiry_req, is_service, is_shower, business, active, extra) VALUES (@code, @name, @urdu_name, @company, @category, @supplier,
        @unit, @sell_by_weight, @sale_price, @trade_price, @low_alert, @expiry_req, @is_service, @is_shower, @business, @active, @extra)`,
          )
          .run(row).lastInsertRowid,
      );
    }
    const qty = Number(p.opening_qty) || 0;
    if (qty > 0 && !row.is_service && !productHasMoves(db, id)) {
      transactions.recordOpening(db, ctx, {
        kind: 'stock',
        product_id: id,
        qty,
        unit_cost: Number(p.opening_cost) || 0,
        note: 'Opening stock',
      });
    }
    return id;
  })();
}

/** Does any record in any table point at this row? */
function isReferenced(db, table, id) {
  return db
    .prepare(
      `SELECT m.name AS tbl, f."from" AS col FROM sqlite_master m, pragma_foreign_key_list(m.name) f
       WHERE m.type = 'table' AND f."table" = ?`,
    )
    .all(table)
    .some((l) => db.prepare(`SELECT 1 FROM "${l.tbl}" WHERE "${l.col}" = ? LIMIT 1`).get(id));
}

/**
 * Delete on the Products page. A product nothing was ever recorded for is erased. One that is on
 * a bill, in stock or in the change log stays in the books (they are never rewritten) and is only
 * switched off: it leaves the list and every search, and can be put back.
 */
function deleteProduct(db, ctx, id) {
  return db.transaction(() => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
    if (!p) throw new PostingError('Product not found');
    const used = isReferenced(db, 'products', p.id);

    if (!used) db.prepare('DELETE FROM products WHERE id = ?').run(p.id);
    else if (p.active) {
      db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(p.id);
      logProductChanges(db, ctx, p.id, p, { ...p, active: 0 }, 'form');
    }
    return { code: p.code, name: p.name, erased: !used };
  })();
}

/**
 * Delete a customer or supplier. Refused while money is owed either way: the account would leave
 * the lists with the debt on it. One with no record at all is erased; one with any bill, payment,
 * pet or note stays in the books and is only switched off, and can be put back.
 */
function deleteParty(db, id) {
  return db.transaction(() => {
    const p = db.prepare('SELECT * FROM parties WHERE id = ?').get(Number(id));
    if (!p) throw new PostingError('Account not found');
    const owed = db
      .prepare(
        'SELECT account, sum(debit) - sum(credit) AS b FROM ledger WHERE party_id = ? GROUP BY account',
      )
      .all(p.id)
      .find((r) => Math.abs(r.b) >= 0.5);
    if (owed)
      throw new PostingError(
        `${p.name} still has a balance of Rs ${Math.round(Math.abs(owed.b)).toLocaleString('en-US')}. Settle it first, then delete the account`,
      );
    const erased = !isReferenced(db, 'parties', p.id);
    if (erased) db.prepare('DELETE FROM parties WHERE id = ?').run(p.id);
    else db.prepare('UPDATE parties SET active = 0 WHERE id = ?').run(p.id);
    return { name: p.name, type: p.type, erased };
  })();
}

// ---------- Excel imports (products, parties) ----------
// Both run inside one transaction. With { dryRun: true } everything is checked and then
// rolled back, so the owner sees a preview before saving.
//
// A problem on one row never stops the file. The row (or just its opening figure) is left
// out and listed as a warning; everything else is imported. Only one thing stops a file:
// no business column and no business chosen for it, because the two businesses must never
// be mixed silently. The preview then asks which business the whole file belongs to.

class DryRunDone extends Error {
  constructor(result) {
    super('dry run');
    this.result = result;
  }
}
const normKeys = (raw) => {
  const m = {};
  for (const k of Object.keys(raw)) m[String(k).trim().toLowerCase().replace(/\s+/g, '_')] = raw[k];
  return m;
};
const blank = (v) => v === '' || v == null;
const isText = (v) => !blank(v) && !Number.isFinite(Number(String(v).replace(/,/g, '')));
const toNum = (v) => (blank(v) ? 0 : Number(String(v).replace(/,/g, '')));

// The template's second row explains each column ("Current quantity on hand", ...). It is
// recognised by text sitting in the number columns and skipped.
function helpRow(m, numberCols) {
  return numberCols.filter((c) => isText(m[c])).length >= Math.min(2, numberCols.length);
}

/** Decides where rows without a business go. Returns false when the file cannot be placed. */
function businessPlan(rows, res, defaultBusiness) {
  const hasColumn = rows.some((r) => Object.keys(normKeys(r)).includes('business'));
  if (defaultBusiness) {
    res.defaultBusiness = normBusiness(defaultBusiness);
    if (!hasColumn)
      res.warnings.push({
        line: 1,
        name: 'business',
        msg: `No business column: every row goes to ${res.defaultBusiness === 'khosa_traders' ? 'Khosa Traders' : 'The Pets Medic'}`,
      });
    return true;
  }
  if (rows.length && !hasColumn) {
    res.errors.push({
      line: 1,
      name: 'business column',
      msg: 'The file has no "business" column. Choose which business the whole file belongs to, or add a column with PM or KT on every row.',
    });
    res.needsBusiness = true;
    return false;
  }
  return true;
}
// A row's business: its own column, else the business chosen for the file.
function rowBusiness(m, res) {
  if (!blank(m.business)) return normBusiness(m.business);
  if (res.defaultBusiness) return res.defaultBusiness;
  throw new PostingError('business is blank: write PM or KT (or choose a business for the file)');
}

function runImport(db, dryRun, body) {
  try {
    return db.transaction(() => {
      const res = body();
      if (res.errors.length) throw new DryRunDone(res); // only file-level problems land here
      if (dryRun) throw new DryRunDone(res);
      return { ...res, saved: true };
    })();
  } catch (e) {
    if (e instanceof DryRunDone) return { ...e.result, saved: false };
    throw e;
  }
}

/** Product template rows. Returns { added, updated, skipped, left, opened, openingValue, errors[], warnings[], saved }.
 *  left = rows not imported because of a problem (each one is in warnings). */
function importProducts(
  db,
  ctx,
  rows,
  { dryRun = false, defaultBusiness = null, onlyBusiness = null } = {},
) {
  return runImport(db, dryRun, () => {
    const res = {
      added: 0,
      updated: 0,
      skipped: 0,
      left: 0,
      opened: 0,
      openingValue: 0,
      errors: [],
      warnings: [],
    };
    if (!businessPlan(rows, res, defaultBusiness)) return res;
    // an account of one business (web version): the rows of the other one are left out
    const notOurs = (b) => onlyBusiness && b !== onlyBusiness;

    // Quantities that mostly go up by exactly 1 row after row are numbering, not a stock count.
    const seq = rows
      .map(normKeys)
      .filter((m) => !bool(m.is_service) && !blank(m.opening_stock))
      .map((m) => toNum(m.opening_stock));
    const steps = seq.slice(1).filter((q, i) => q > 0 && q === seq[i] + 1).length;
    const sampleStock = seq.length >= 10 && steps >= 0.8 * (seq.length - 1);
    if (sampleStock) {
      res.warnings.push({
        line: 1,
        name: 'opening_stock column',
        msg: `opening_stock counts up by 1 on ${steps} rows (${seq[0]}, ${seq[1]}, ${seq[2]} …): looks like sample numbers, so NO opening stock was taken from this file. Products are still imported.`,
      });
    }

    const seen = new Set();
    const newSuppliers = new Set();
    const ownFields = productFields.listFields(db);
    rows.forEach((raw, i) => {
      const m = normKeys(raw),
        line = i + 2; // +2: header row, 1-based
      // the template says purchase_price since 2026-12-23; older files say cost
      if (Object.hasOwn(m, 'purchase_price')) m.cost = m.purchase_price;
      const code = String(m.code ?? '').trim(),
        name = String(m.name ?? '').trim();
      const warn = (msg) => res.warnings.push({ line, name: name || code, msg });
      const leave = (msg) => {
        warn('NOT IMPORTED: ' + msg);
        res.left++;
      };
      if (!code && !name) {
        res.skipped++;
        return;
      }
      if (helpRow(m, ['opening_stock', 'cost', 'sale_price'])) {
        res.skipped++;
        return;
      }
      if (!code || !name) return leave('code and name are both needed');
      if (seen.has(code)) return leave(`code ${code} appears again higher up in the file`);
      seen.add(code);
      let business;
      try {
        business = rowBusiness(m, res);
      } catch (e) {
        return leave(e.message.replace(/^Unknown business/, 'business'));
      }
      if (notOurs(business)) return leave('this row belongs to the other business');

      const existing = db.prepare('SELECT * FROM products WHERE code = ?').get(code);
      // the template no longer has these columns: a file without one keeps what the product has
      const keep = (column) => (Object.hasOwn(m, column) ? m[column] : existing?.[column]);
      const isService = bool(keep('is_service'));
      let qty = toNum(m.opening_stock),
        cost = toNum(m.cost);
      if (!Number.isFinite(cost) || cost < 0) {
        warn(`purchase price "${m.cost}" is not an amount: left at 0`);
        cost = 0;
      }
      if (!Number.isFinite(qty) || qty < 0) {
        warn(`opening_stock "${m.opening_stock}" is not a count: no opening stock taken`);
        qty = 0;
      }
      if (qty >= 90000) {
        warn(
          `opening_stock ${qty} looks like Retail Plus placeholder stock: no opening stock taken, count it and use Stock → Adjust`,
        );
        qty = 0;
      }
      if (sampleStock) qty = 0;

      // no business column: the file is for one business and never changes a product of the other
      const others = blank(m.business) && existing && existing.business !== res.defaultBusiness;
      if (others || (existing && notOurs(existing.business)))
        return leave('this code is used by the other business: choose another code');
      const hadMoves = existing && productHasMoves(db, existing.id);
      if (qty > 0 && !isService && hadMoves) {
        warn('already has stock in the app: opening_stock ignored (use Stock → Adjust)');
        qty = 0;
      }
      if (qty > 0 && !isService && !(cost > 0))
        warn(`opening stock ${qty} with NO COST: it will be valued at 0`);
      if (qty * cost >= 1000000 && !isService)
        warn(
          `opening stock worth ${Math.round(qty * cost).toLocaleString('en-US')} on one line: check the count`,
        );
      if (toNum(m.sale_price) >= 100000 || cost >= 100000)
        warn(
          `price ${m.sale_price} / cost ${cost} for ONE ${m.unit || 'unit'}: placeholder? (it becomes the default price at the counter)`,
        );
      const unit = units.normUnit(m.unit);
      const unitIsNew = !existing || existing.unit !== unit;
      if (unitIsNew && units.looksLikePackSize(unit))
        warn(
          `unit "${unit}" looks like a pack size: it is counted in pieces, price for one pack. Use PCS and keep the size in the name, or KG if it is sold loose by weight`,
        );
      if (bool(m.sell_by_weight) && !units.byWeight(unit))
        warn(
          `sell_by_weight is no longer used: unit "${unit}" is sold as a count. Use unit KG to sell by weight`,
        );
      if (existing && hadMoves && units.byWeight(existing.unit) !== units.byWeight(unit))
        warn(
          `unit changes from ${existing.unit} to ${unit} on a product that already has stock: check its stock (${units.rule(unit).stock}) and price (${units.rule(unit).price})`,
        );
      if (toNum(m.sale_price) > 0 && cost > 0 && toNum(m.sale_price) < cost)
        warn(`sale price ${m.sale_price} is below cost ${cost}`);
      if (existing && existing.business !== business && hadMoves)
        return leave(
          `already belongs to ${existing.business} with stock history: business cannot change`,
        );

      const supplier = String(m.supplier ?? '').trim();
      if (
        supplier &&
        !newSuppliers.has(supplier.toLowerCase()) &&
        !supplierAccount(db, business, supplier)
      ) {
        newSuppliers.add(supplier.toLowerCase());
        warn(`supplier "${supplier}" has no account yet: the name is saved. Check the spelling`);
      }

      // the owner's own fields, when the file has their columns
      const extra = {};
      for (const f of ownFields) {
        const column = productFields.fieldKey(f.name);
        if (!Object.hasOwn(m, column)) continue;
        try {
          extra[f.key] = productFields.cleanValue(f, m[column]);
        } catch (e) {
          warn(`${e.message}: "${m[column]}" left out`);
        }
      }

      try {
        const id = saveProduct(db, ctx, {
          _source: 'import',
          extra,
          id: existing?.id,
          code,
          name,
          urdu_name: keep('urdu_name'),
          // the template has no company column (owner, 2026-12-12): a file without it keeps the company
          company: Object.hasOwn(m, 'company') ? m.company : existing?.company,
          category: m.category,
          supplier: keep('supplier'),
          unit,
          sale_price: toNum(m.sale_price) || 0,
          trade_price: toNum(keep('trade_price')) || 0,
          low_alert: m.low_alert,
          expiry_req: m.expiry_req,
          is_service: keep('is_service'),
          business,
          active: blank(m.active) ? (existing ? existing.active : 1) : m.active,
          opening_qty: qty,
          opening_cost: cost,
        });
        if (existing) res.updated++;
        else res.added++;
        if (!hadMoves && productHasMoves(db, id)) {
          res.opened++;
          res.openingValue += qty * cost;
        }
      } catch (e) {
        leave(e.message);
      }
    });
    res.openingValue = Math.round(res.openingValue * 100) / 100;
    return res;
  });
}

/** The party template carries every field of the New customer form, in this order. Contacts are
 *  contactN_name / contactN_role / contactN_phone (as many numbered sets as needed). */
const PARTY_COLUMNS = [
  'name',
  'type',
  'business',
  'phone',
  'whatsapp',
  'farm_name',
  'address',
  'notes',
  'credit_limit',
  'opening_balance',
];
// Excel turns 03001234567 into 3001234567: put the leading 0 back.
function cleanPhone(v) {
  if (blank(v)) return '';
  const s = String(v).trim();
  return /^3\d{9}$/.test(s) ? '0' + s : s;
}
const phoneShort = (s) => !!s && s.replace(/\D/g, '').length < 10;
function rowContacts(m) {
  const sets = new Map();
  for (const k of Object.keys(m)) {
    const x = /^contact_?(\d+)_(name|role|phone)$/.exec(k);
    if (!x || blank(m[k])) continue;
    const c = sets.get(+x[1]) || { name: '', phone: '', role: '' };
    c[x[2]] = x[2] === 'phone' ? cleanPhone(m[k]) : String(m[k]).trim();
    sets.set(+x[1], c);
  }
  return [...sets.keys()].sort((a, b) => a - b).map((n) => sets.get(n));
}

/** Party template rows (PARTY_COLUMNS + contacts). An existing party (same name + business) gets the
 *  filled cells written over its details; blank cells leave them as they are. Its balance is never
 *  changed by an import. */
function importParties(
  db,
  ctx,
  rows,
  { dryRun = false, defaultBusiness = null, onlyBusiness = null } = {},
) {
  return runImport(db, dryRun, () => {
    const res = {
      added: 0,
      updated: 0,
      skipped: 0,
      left: 0,
      opened: 0,
      totals: {},
      errors: [],
      warnings: [],
    };
    if (!businessPlan(rows, res, defaultBusiness)) return res;
    // an account of one business (web version): the rows of the other one are left out
    const notOurs = (b) => onlyBusiness && b !== onlyBusiness;
    const seen = new Map();
    rows.forEach((raw, i) => {
      const m = normKeys(raw),
        line = i + 2;
      const name = String(m.name ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      const warn = (msg) => res.warnings.push({ line, name, msg });
      const leave = (msg) => {
        warn('NOT IMPORTED: ' + msg);
        res.left++;
      };
      const typeText = String(m.type ?? '')
        .trim()
        .toLowerCase();
      if (
        !name ||
        (isText(m.opening_balance) && !['', 'customer', 'supplier', 'both'].includes(typeText))
      ) {
        res.skipped++;
        return;
      }
      const type = typeText || 'customer';
      let business;
      try {
        business = rowBusiness(m, res);
      } catch (e) {
        return leave(e.message.replace(/^Unknown business/, 'business'));
      }
      if (notOurs(business)) return leave('this row belongs to the other business');
      if (!['customer', 'supplier'].includes(type))
        return leave(
          `type "${m.type}": use customer or supplier (one row each for someone who is both)`,
        );
      let opening = toNum(m.opening_balance);
      if (!Number.isFinite(opening)) {
        warn(
          `opening_balance "${m.opening_balance}" is not a number: imported with no opening balance`,
        );
        opening = 0;
      }
      const key = `${business}|${name.toUpperCase()}`;
      if (seen.has(key)) return leave(`same name already on line ${seen.get(key)}`);
      seen.set(key, line);
      if (/\.\.\.$/.test(name)) warn('name ends with "...": looks cut off');
      if (opening < 0)
        warn(
          `negative balance ${opening} = ${type === 'supplier' ? 'advance we paid' : 'customer advance'}`,
        );
      // The details: only filled cells count.
      const d = {};
      const phone = cleanPhone(m.phone),
        whatsapp = cleanPhone(m.whatsapp);
      if (phone) d.phone = phone;
      if (whatsapp) d.whatsapp = whatsapp;
      for (const [col, key] of [
        ['farm_name', 'farm_name'],
        ['farm', 'farm_name'],
        ['address', 'address'],
        ['notes', 'notes'],
      ])
        if (!blank(m[col]) && d[key] === undefined)
          d[key] = String(m[col]).replace(/\s+/g, ' ').trim();
      const contacts = rowContacts(m);
      if (contacts.length) d.contacts = contacts;
      if (!blank(m.credit_limit)) {
        try {
          d.credit_limit = creditLimit(m.credit_limit);
        } catch (e) {
          warn(`credit_limit "${m.credit_limit}" is not an amount: left as it was`);
        }
      }
      for (const [k, v] of [
        ['phone', d.phone],
        ['whatsapp', d.whatsapp],
        ...contacts.map((c) => ['contact ' + (c.name || ''), c.phone]),
      ])
        if (phoneShort(v)) warn(`${k.trim()} "${v}" looks too short`);
      const existing = db
        .prepare('SELECT * FROM parties WHERE business = ? AND upper(name) = ?')
        .get(business, name.toUpperCase());
      if (existing) {
        if (opening)
          warn('already exists: opening_balance ignored (balances come from the ledger)');
        if (Object.keys(d).length) {
          try {
            saveParty(db, ctx, {
              id: existing.id,
              name: existing.name,
              type: existing.type,
              business: existing.business,
              active: existing.active,
              ...d,
            });
          } catch (e) {
            return leave(e.message);
          }
        }
        res.updated++;
        return;
      }
      // Same rule as the form: WhatsApp is the phone when left blank.
      if (!d.whatsapp && d.phone) d.whatsapp = d.phone;
      if (business === 'khosa_traders' && type === 'customer') {
        const gaps = [
          ['farm_name', 'farm name'],
          ['address', 'address'],
          ['whatsapp', 'WhatsApp'],
        ]
          .filter(([k]) => !d[k])
          .map(([, l]) => l);
        if (gaps.length)
          warn(`Khosa Traders customer without ${gaps.join(', ')}: fill in later in the profile`);
      }
      try {
        saveParty(db, ctx, { name, type, business, opening, ...d });
        res.added++;
        if (opening) {
          res.opened++;
          const t = (res.totals[business] = res.totals[business] || { receivable: 0, payable: 0 });
          t[type === 'supplier' ? 'payable' : 'receivable'] += opening;
        }
      } catch (e) {
        leave(e.message);
      }
    });
    return res;
  });
}

/** p: { id?, name, type, phone, business, notes, active, opening? } — opening only for a new party. */
// Blank = no limit. A limit is a whole amount of 0 or more.
function creditLimit(v) {
  if (v == null || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0)
    throw new PostingError('Credit limit must be an amount (or blank for none)');
  return Math.round(n);
}

function saveParty(db, ctx, p) {
  return db.transaction(() => {
    // A screen that edits only some fields (e.g. the counter's phone box) keeps the rest.
    if (p.id) {
      const old = db.prepare('SELECT * FROM parties WHERE id = ?').get(p.id);
      if (old) {
        const keep = {
          phone: old.phone,
          notes: old.notes,
          address: old.address,
          farm_name: old.farm_name,
          whatsapp: old.whatsapp,
          contacts: old.contacts ? JSON.parse(old.contacts) : [],
          credit_limit: old.credit_limit,
        };
        for (const k of Object.keys(keep)) if (p[k] === undefined) p = { ...p, [k]: keep[k] };
      }
    }
    const name = String(p.name ?? '').trim();
    if (!name) throw new PostingError('Name is required');
    if (!['customer', 'supplier', 'both'].includes(p.type))
      throw new PostingError('Choose customer or supplier');
    const business = normBusiness(p.business);
    const contacts = (Array.isArray(p.contacts) ? p.contacts : [])
      .map((c) => ({
        name: String(c.name || '').trim(),
        phone: String(c.phone || '').trim(),
        role: String(c.role || '').trim(),
      }))
      .filter((c) => c.name || c.phone);
    const text = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
    const row = {
      name,
      type: p.type,
      phone: text(p.phone),
      business,
      notes: text(p.notes),
      active: p.active === undefined ? 1 : bool(p.active),
      address: text(p.address),
      farm_name: text(p.farm_name),
      whatsapp: text(p.whatsapp),
      contacts: contacts.length ? JSON.stringify(contacts) : null,
      credit_limit: creditLimit(p.credit_limit),
    };
    if (p.id) {
      const old = db.prepare('SELECT * FROM parties WHERE id = ?').get(p.id);
      if (!old) throw new PostingError('Party not found');
      if (
        hasHistory(db, 'party_id', old.id) &&
        (old.type !== row.type || old.business !== row.business)
      ) {
        throw new PostingError(`"${old.name}" has transactions — type / business cannot change`);
      }
      db.prepare(
        `UPDATE parties SET name=@name, type=@type, phone=@phone, business=@business, notes=@notes, active=@active,
        address=@address, farm_name=@farm_name, whatsapp=@whatsapp, contacts=@contacts, credit_limit=@credit_limit WHERE id=@id`,
      ).run({ ...row, id: p.id });
      renameSupplier(db, ctx, old, row);
      return Number(p.id);
    }
    const id = Number(
      db
        .prepare(
          `INSERT INTO parties (name, type, phone, business, notes, active, address, farm_name, whatsapp, contacts, credit_limit)
      VALUES (@name, @type, @phone, @business, @notes, @active, @address, @farm_name, @whatsapp, @contacts, @credit_limit)`,
        )
        .run(row).lastInsertRowid,
    );
    const opening = Number(p.opening) || 0;
    if (opening) {
      transactions.recordOpening(db, ctx, {
        kind: 'party',
        party_id: id,
        amount: opening,
        side: p.type === 'supplier' ? 'ap' : 'ar',
        note: 'Opening balance',
      });
      db.prepare('UPDATE parties SET opening_balance = ? WHERE id = ?').run(opening, id);
    }
    return id;
  })();
}

function saveUi(db, patch) {
  const allowed = [
    'doctors',
    'services',
    'expenseCats',
    'fixedCats',
    'lowStock',
    'retailMarkup',
    'opdMarkup',
    'showerMarkup',
    'receiptHeader',
    'receiptFooter',
    'autoPrint',
    'silentPrint',
    'messages',
    'controls',
    'accountRules',
  ];
  const ui = getUi(db);
  for (const k of allowed) if (patch[k] !== undefined) ui[k] = patch[k];
  setSetting(db, 'ui', JSON.stringify(ui));
}

function verifyPin(db, pin) {
  for (const u of db
    .prepare("SELECT * FROM users WHERE role = 'office' AND active = 1 AND pin_hash IS NOT NULL")
    .all()) {
    const [, salt, hash] = u.pin_hash.split('$');
    const test = crypto.scryptSync(String(pin ?? ''), salt, 32);
    if (crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'))) return u;
  }
  return null;
}

function setPin(db, userId, pin) {
  if (!/^\d{4,8}$/.test(String(pin))) throw new PostingError('PIN must be 4–8 digits');
  db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashPin(pin), userId);
}

// Cut-off date for opening balances (YYYY-MM-DD). Opening entries are dated at its end of day.
function getCutoff(db) {
  return getSetting(db, 'cutoff_date', null);
}
function setCutoff(db, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new PostingError('Choose a cut-off date');
  setSetting(db, 'cutoff_date', date);
}

// ---------- pets (optional records for the clinic) ----------
function savePet(db, p) {
  const name = String(p.name ?? '').trim();
  if (!name) throw new PostingError("Pet's name is required");
  const text = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
  const row = {
    party_id: p.party_id ? Number(p.party_id) : null,
    name,
    species: text(p.species),
    breed: text(p.breed),
    sex: text(p.sex),
    birth_date: /^\d{4}-\d{2}-\d{2}$/.test(p.birth_date || '') ? p.birth_date : null,
    colour: text(p.colour),
    notes: text(p.notes),
    active: p.active === undefined ? 1 : bool(p.active),
  };
  if (p.id) {
    db.prepare(
      `UPDATE pets SET party_id=@party_id, name=@name, species=@species, breed=@breed, sex=@sex, birth_date=@birth_date,
      colour=@colour, notes=@notes, active=@active WHERE id=@id`,
    ).run({ ...row, id: Number(p.id) });
    return Number(p.id);
  }
  return Number(
    db
      .prepare(
        `INSERT INTO pets (party_id, name, species, breed, sex, birth_date, colour, notes, active)
    VALUES (@party_id, @name, @species, @breed, @sex, @birth_date, @colour, @notes, @active)`,
      )
      .run(row).lastInsertRowid,
  );
}

// ---------- reminder messages ----------
const MESSAGE_CHANNELS = ['whatsapp', 'copied', 'printed'];
function logMessage(db, ctx, m) {
  if (!String(m.text || '').trim()) throw new PostingError('The message is empty');
  if (!MESSAGE_CHANNELS.includes(m.channel)) throw new PostingError('Unknown channel');
  return Number(
    db
      .prepare(
        `INSERT INTO message_log (user_id, party_id, pet_id, kind, phone, text, channel)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ctx.user_id ?? null,
        m.party_id || null,
        m.pet_id || null,
        String(m.kind || 'other'),
        m.phone || null,
        String(m.text),
        m.channel,
      ).lastInsertRowid,
  );
}

module.exports = {
  savePet,
  logMessage,
  saveProduct,
  saveProductFromForm,
  deleteProduct,
  deleteParty,
  nextProductCode,
  saveProductSheet,
  productChanges,
  importProducts,
  importParties,
  PARTY_COLUMNS,
  saveParty,
  saveUi,
  verifyPin,
  setPin,
  getSetting,
  setSetting,
  getCutoff,
  setCutoff,
};
