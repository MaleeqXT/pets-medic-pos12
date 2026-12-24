// Read model for the renderer: builds the prototype-shaped state object `S` from SQLite.
// When the office is locked (counter mode) every cost / margin field is left out, so the
// counter screen never even receives that data.

const reports = require('./reports');
const { docNo, docNumbers } = require('../docnumbers');
const staffDb = require('./staff');

const { closedNow } = require('./periods');
const { stockReceiptsState } = require('./receiving');

const { listFields } = require('./productfields');

function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}
function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}
function getUi(db) {
  return JSON.parse(getSetting(db, 'ui', '{}'));
}

const date = (dt) => dt.slice(0, 10);
const time = (dt) => dt.slice(11, 16);
const BUSINESS_NAMES = { pets_medic: 'The Pets Medic', khosa_traders: 'Khosa Traders' };

// id → id of the row that reversed it
function reversedByMap(db, table) {
  const m = new Map();
  m.table = table;
  m.noOf = docNumbers(db);
  for (const r of db
    .prepare(`SELECT id, reversed_of FROM ${table} WHERE reversed_of IS NOT NULL`)
    .all())
    m.set(r.reversed_of, r.id);
  return m;
}
function linesBy(db, table, fk) {
  const m = new Map();
  for (const l of db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()) {
    if (!m.has(l[fk])) m.set(l[fk], []);
    m.get(l[fk]).push(l);
  }
  return m;
}
// no = the document's number (src/docnumbers.js); refNo = the number of the entry it reverses
const revFields = (row, revBy) => ({
  no: docNo(revBy.table, row),
  refNo: row.reversed_of != null ? revBy.noOf(revBy.table, row.reversed_of) : undefined,
  isReversal: row.reversed_of != null,
  refId: row.reversed_of,
  reversedBy: revBy.get(row.id) || null,
});

function loadState(db, { office, role = null, person = null }) {
  const branchId = Number(getSetting(db, 'current_branch_id', '1'));
  const branch = db.prepare('SELECT * FROM branches WHERE id = ?').get(branchId);
  const ui = getUi(db);
  const hide = (v) => (office ? v : undefined);

  const stock = new Map(
    db
      .prepare(
        'SELECT product_id, sum(qty_delta) AS q, sum(qty_delta * cost) AS v, count(*) AS n FROM stock_moves WHERE branch_id = ? GROUP BY product_id',
      )
      .all(branchId)
      .map((r) => [r.product_id, r]),
  );
  const products = db
    .prepare('SELECT * FROM products ORDER BY name')
    .all()
    .map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      nameUr: p.urdu_name || '',
      company: p.company || '',
      category: p.category || '',
      supplier: hide(p.supplier || ''),
      unit: p.unit,
      sellByWeight: !!p.sell_by_weight,
      qty: stock.get(p.id)?.q || 0,
      counted: !!stock.get(p.id),
      avgCost: hide(p.cost),
      // what the stock is worth in the books (each movement at the cost it was posted with), the same
      // figure as Stock value and the balance sheet; never quantity x today's average cost
      stockValue: hide(p.is_service ? 0 : Math.round((stock.get(p.id)?.v || 0) * 100) / 100),
      tp: hide(p.trade_price),
      retail: p.sale_price,
      lowAlert: p.low_alert,
      expiryReq: !!p.expiry_req,
      isService: !!p.is_service,
      isShower: !!p.is_shower,
      business: p.business,
      active: !!p.active,
      extra: office ? JSON.parse(p.extra) : undefined, // the owner's own fields
    }));

  const partyRows = new Map(
    db
      .prepare('SELECT * FROM parties')
      .all()
      .map((p) => [p.id, p]),
  );
  const lastReminder = new Map(
    db
      .prepare(
        'SELECT party_id, max(substr(created_at,1,10)) d FROM message_log WHERE party_id IS NOT NULL GROUP BY party_id',
      )
      .all()
      .map((r) => [r.party_id, r.d]),
  );
  const parties = reports.partyBalances(db).map((p) => ({
    id: p.id,
    name: p.name,
    type: p.type,
    business: p.business,
    phone: partyRows.get(p.id).phone || '',
    active: !!partyRows.get(p.id).active,
    address: partyRows.get(p.id).address || '',
    farmName: partyRows.get(p.id).farm_name || '',
    whatsapp: partyRows.get(p.id).whatsapp || '',
    contacts: partyRows.get(p.id).contacts ? JSON.parse(partyRows.get(p.id).contacts) : [],
    notes: partyRows.get(p.id).notes || '',
    creditLimit: partyRows.get(p.id).credit_limit ?? null,
    lastReminder: lastReminder.get(p.id) || null,
    // Customer: what they owe us. Supplier: what we owe them. Negative = advance.
    balance: p.type === 'supplier' ? p.ap : p.ar,
    ar: p.ar,
    ap: p.ap,
  }));

  const saleLines = linesBy(db, 'sale_lines', 'sale_id');
  const salesRev = reversedByMap(db, 'sales');
  const sales = db
    .prepare('SELECT * FROM sales ORDER BY id')
    .all()
    .map((s) => ({
      id: s.id,
      date: date(s.datetime),
      time: time(s.datetime),
      customerId: s.customer_id,
      business: s.business,
      lines: (saleLines.get(s.id) || []).map((l) => ({
        lineId: l.id,
        productId: l.product_id,
        qtyBase: l.qty,
        price: l.unit_price,
        disc: l.discount,
        amount: l.line_total,
        costAtSale: hide(l.cost_at_sale),
      })),
      subtotal: s.subtotal,
      discount: s.discount,
      total: s.total,
      paid: s.paid,
      mop: s.payment_method,
      note: s.note || '',
      ...revFields(s, salesRev),
    }));
  // Sale returns join the sales list as negative entries (table: 'sale_returns'), so every
  // report that sums sales nets them out. A reversal of a return turns positive again.
  const srLines = linesBy(db, 'sale_return_lines', 'return_id');
  const srRev = reversedByMap(db, 'sale_returns');
  for (const r of db.prepare('SELECT * FROM sale_returns ORDER BY id').all()) {
    sales.push({
      id: r.id,
      table: 'sale_returns',
      isReturn: true,
      returnOf: r.sale_id,
      returnNo: srRev.noOf('sales', r.sale_id),
      date: date(r.datetime),
      time: time(r.datetime),
      customerId: r.customer_id,
      business: r.business,
      lines: (srLines.get(r.id) || []).map((l) => ({
        productId: l.product_id,
        qtyBase: -l.qty,
        price: l.unit_price,
        disc: 0,
        amount: -l.line_total,
        costAtSale: hide(l.cost_at_sale),
        saleLineId: l.sale_line_id,
      })),
      subtotal: -r.total,
      discount: 0,
      total: -r.total,
      paid: -r.refund,
      mop: r.refund_method === 'Account' ? 'Credit' : r.refund_method,
      note: r.note || '',
      ...revFields(r, srRev),
    });
  }
  sales.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

  const opdLines = linesBy(db, 'opd_lines', 'opd_id');
  const opdRev = reversedByMap(db, 'opd');
  const opd = db
    .prepare('SELECT * FROM opd ORDER BY id')
    .all()
    .map((o) => {
      const sign = o.reversed_of != null ? -1 : 1;
      return {
        id: o.id,
        date: date(o.datetime),
        time: time(o.datetime),
        business: o.business,
        patientName: o.patient || '',
        doctor: o.doctor || '',
        customerId: o.customer_id,
        petId: o.pet_id || null,
        nextDue: o.next_due || null,
        nextDueFor: o.next_due_for || '',
        weight: o.weight_kg ?? null,
        vaccines: o.vaccines ? JSON.parse(o.vaccines) : [],
        treatment: o.treatment || '',
        services: JSON.parse(o.services || '[]').map((x) => ({ name: x.name, fee: sign * x.fee })),
        products: (opdLines.get(o.id) || []).map((l) => ({
          productId: l.product_id,
          qtyBase: l.qty,
          price: l.unit_price,
          amount: l.line_total,
          costAtSale: hide(l.cost_at_sale),
        })),
        total: o.amount,
        paid: o.paid,
        mop: o.payment_method,
        note: o.note || '',
        ...revFields(o, opdRev),
      };
    });

  const purLines = linesBy(db, 'purchase_lines', 'purchase_id');
  const purRev = reversedByMap(db, 'purchases');
  const purchases = db
    .prepare('SELECT * FROM purchases ORDER BY id')
    .all()
    .map((p) => ({
      id: p.id,
      date: date(p.datetime),
      time: time(p.datetime),
      supplierId: p.supplier_id,
      business: p.business,
      lines: (purLines.get(p.id) || []).map((l) => ({
        lineId: l.id,
        productId: l.product_id,
        qty: l.qty,
        cost: hide(l.unit_cost),
      })),
      total: hide(p.total),
      paid: hide(p.paid),
      mop: p.payment_method,
      note: p.note || '',
      ...revFields(p, purRev),
    }));
  const prLines = linesBy(db, 'purchase_return_lines', 'return_id');
  const prRev = reversedByMap(db, 'purchase_returns');
  for (const r of db.prepare('SELECT * FROM purchase_returns ORDER BY id').all()) {
    purchases.push({
      id: r.id,
      table: 'purchase_returns',
      isReturn: true,
      returnOf: r.purchase_id,
      returnNo: prRev.noOf('purchases', r.purchase_id),
      date: date(r.datetime),
      time: time(r.datetime),
      supplierId: r.supplier_id,
      business: r.business,
      lines: (prLines.get(r.id) || []).map((l) => ({
        productId: l.product_id,
        qty: -l.qty,
        cost: hide(l.unit_cost),
        purchaseLineId: l.purchase_line_id,
      })),
      total: hide(-r.total),
      paid: hide(-r.refund),
      mop: r.refund_method === 'Account' ? null : r.refund_method,
      note: r.note || '',
      ...revFields(r, prRev),
    });
  }
  purchases.sort((a, b) => a.date.localeCompare(b.date));

  const adjRev = reversedByMap(db, 'adjustments');
  const adjustments = db
    .prepare('SELECT * FROM adjustments ORDER BY id')
    .all()
    .map((a) => ({
      id: a.id,
      date: date(a.datetime),
      time: time(a.datetime),
      productId: a.product_id,
      delta: a.qty_delta,
      costAt: hide(a.cost),
      note: a.note || '',
      business: a.business,
      ...revFields(a, adjRev),
    }));

  const expRev = reversedByMap(db, 'expenses');
  const expenses = db
    .prepare('SELECT * FROM expenses ORDER BY id')
    .all()
    .map((e) => ({
      id: e.id,
      date: date(e.datetime),
      time: time(e.datetime),
      cat: e.category,
      amount: e.amount,
      mop: e.payment_method,
      note: e.note || '',
      business: e.business,
      supplierId: e.supplier_id,
      ...revFields(e, expRev),
    }));

  // Salary advances (src/db/staff.js): money a worker owes, not an expense. The counter records
  // them on the Expense screen; Today, the day summary and the period report list them apart.
  const advRev = reversedByMap(db, 'staff_advances');
  const advances = db
    .prepare(
      'SELECT a.*, s.name AS staff_name FROM staff_advances a JOIN staff s ON s.id = a.staff_id ORDER BY a.id',
    )
    .all()
    .map((a) => ({
      id: a.id,
      date: date(a.datetime),
      time: time(a.datetime),
      staffId: a.staff_id,
      name: a.staff_name,
      amount: a.amount,
      mop: a.payment_method,
      note: a.note || '',
      business: a.business,
      ...revFields(a, advRev),
    }));

  const payRev = reversedByMap(db, 'payments');
  const payments = db
    .prepare('SELECT * FROM payments ORDER BY id')
    .all()
    .map((p) => ({
      id: p.id,
      date: date(p.datetime),
      time: time(p.datetime),
      partyId: p.party_id,
      direction: p.direction,
      amount: p.amount,
      discount: p.discount || 0,
      mop: p.payment_method,
      note: p.note || '',
      business: p.business,
      ...revFields(p, payRev),
      bankRef: p.bank_ref || '',
      bankAccount: p.bank_account || '',
      hasReceipt: !!p.receipt_file,
    }));

  const vouRev = reversedByMap(db, 'vouchers');
  const vouchers = db
    .prepare(
      'SELECT v.*, u.name AS user_name FROM vouchers v LEFT JOIN users u ON u.id = v.user_id ORDER BY v.id',
    )
    .all()
    .filter((v) => office || v.kind !== 'journal')
    .map((v) => ({
      id: v.id,
      date: date(v.datetime),
      time: time(v.datetime),
      kind: v.kind,
      business: v.business,
      amount: v.amount,
      from: v.from_method,
      to: v.to_method,
      destination: v.destination,
      toBusiness: v.to_business,
      takenBy: v.taken_by || '',
      lines: v.lines ? JSON.parse(v.lines) : null,
      note: v.note || '',
      user: v.user_name || '',
      ...revFields(v, vouRev),
    }));

  const petReminder = new Map(
    db
      .prepare(
        'SELECT pet_id, max(substr(created_at,1,10)) d FROM message_log WHERE pet_id IS NOT NULL GROUP BY pet_id',
      )
      .all()
      .map((r) => [r.pet_id, r.d]),
  );
  const pets = db
    .prepare('SELECT * FROM pets ORDER BY name')
    .all()
    .map((p) => ({
      id: p.id,
      partyId: p.party_id,
      name: p.name,
      species: p.species || '',
      breed: p.breed || '',
      sex: p.sex || '',
      birthDate: p.birth_date || '',
      colour: p.colour || '',
      notes: p.notes || '',
      active: !!p.active,
      lastReminder: petReminder.get(p.id) || null,
    }));
  const trLines = linesBy(db, 'stock_transfer_lines', 'transfer_id');
  const trRev = reversedByMap(db, 'stock_transfers');
  const transfers = db
    .prepare(
      'SELECT t.*, u.name AS user_name FROM stock_transfers t LEFT JOIN users u ON u.id = t.user_id ORDER BY t.id',
    )
    .all()
    .map((t) => ({
      id: t.id,
      date: date(t.datetime),
      time: time(t.datetime),
      direction: t.direction,
      business: t.business,
      otherBranchId: t.other_branch_id,
      transferNo: t.transfer_no,
      total: hide(t.total),
      note: t.note || '',
      user: t.user_name || '',
      lines: (trLines.get(t.id) || []).map((l) => ({
        productId: l.product_id,
        qty: l.qty,
        cost: hide(l.cost),
      })),
      ...revFields(t, trRev),
    }));

  const orderLines = linesBy(db, 'order_lines', 'order_id');
  const orders = db
    .prepare('SELECT * FROM orders ORDER BY id')
    .all()
    .map((o) => ({
      id: o.id,
      no: docNo('orders', o),
      date: date(o.datetime),
      time: time(o.datetime),
      kind: o.kind,
      business: o.business,
      partyId: o.party_id,
      status: o.status,
      statusNote: o.status_note || '',
      doneRef: o.done_ref || '',
      note: o.note || '',
      lines: (orderLines.get(o.id) || []).map((l) => ({
        productId: l.product_id,
        qty: l.qty,
        price: l.price,
      })),
    }));

  const openRev = reversedByMap(db, 'opening_entries');
  const openings = office
    ? db
        .prepare('SELECT * FROM opening_entries ORDER BY id')
        .all()
        .map((o) => ({
          id: o.id,
          date: date(o.datetime),
          kind: o.kind,
          business: o.business,
          mop: o.payment_method,
          partyId: o.party_id,
          side: o.party_side,
          productId: o.product_id,
          qty: o.qty,
          amount: o.amount,
          note: o.note || '',
          ...revFields(o, openRev),
        }))
    : [];

  // Day-close counts. The counter only learns that a count was saved (it counts blind);
  // the office sees expected vs counted.
  const cashCounts = db
    .prepare(
      `SELECT c.*, u.name AS user_name FROM cash_counts c LEFT JOIN users u ON u.id = c.user_id
      WHERE c.branch_id = ? ORDER BY c.id`,
    )
    .all(branchId)
    .map((c) => ({
      id: c.id,
      date: date(c.datetime),
      time: time(c.datetime),
      mop: c.payment_method,
      counted: hide(c.counted),
      expected: hide(c.expected),
      note: c.note || '',
      user: c.user_name || '',
    }));

  const settings = {
    doctors: ui.doctors || [],
    services: ui.services || [],
    expenseCats: ui.expenseCats || [],
    paymentModes: JSON.parse(getSetting(db, 'payment_methods', '["Cash","Credit"]')),
    lowStock: ui.lowStock ?? 5,
    // the owner's numbers for account alerts, evaluations and ABC classes (defaults filled in)
    accountRules: require('./accountalerts').cleanRules(ui.accountRules),
    // Owner's counter controls (reasons for price changes / big discounts, expense notes …).
    controls: require('./controls').getControls(db),
    messages: ui.messages || {}, // owner's own wording for reminder messages (blank = built-in)
    receipt: {
      header: ui.receiptHeader || '',
      footer: ui.receiptFooter ?? 'Thank you!',
      autoPrint: !!ui.autoPrint,
      silent: !!ui.silentPrint,
    },
    ...(office
      ? {
          fixedCats: ui.fixedCats || [],
          retailMarkup: ui.retailMarkup ?? 0,
          opdMarkup: ui.opdMarkup ?? 0,
          showerMarkup: require('./shower').showerMarkup(db),
        }
      : {}),
  };

  return {
    meta: {
      // Changes whenever money, stock or the accounts change (the ledger and stock moves only
      // grow), so a screen can tell that someone else saved something meanwhile.
      booksVersion: db
        .prepare(
          `SELECT (SELECT coalesce(max(id), 0) FROM ledger) || '.' ||
                  (SELECT coalesce(max(id), 0) FROM stock_moves) || '.' ||
                  (SELECT count(*) FROM parties)`,
        )
        .pluck()
        .get(),
      business: 'The Pets Medic',
      businessNames: BUSINESS_NAMES,
      branch: branch ? branch.name : '?',
      branchId,
      // the online head office: shows the branches it receives, makes no entries itself
      headOffice: getSetting(db, 'head_office', '0') === '1',
      currency: getSetting(db, 'currency', 'Rs'),
      cutoff: getSetting(db, 'cutoff_date', null),
      office,
      counterBusiness: getSetting(db, 'counter_business', 'pets_medic'),
      history: getSetting(db, 'rp_history', null) ? JSON.parse(getSetting(db, 'rp_history')) : null,
      closed: closedNow(db, branchId),
      branches: db.prepare('SELECT id, name, code, business FROM branches ORDER BY id').all(),
      // named logins (src/db/staff.js): off = the counter works as "Counter", owner PIN for admin
      logins: staffDb.loginsOn(db),
      role: office ? role || 'owner' : role,
      person,
      people: staffDb.counterPeople(db).map((p) => ({ id: p.id, name: p.name, role: p.role })),
    },
    // the staff list for the admin pages; salaries only for the owner
    productFields: office ? listFields(db) : [],
    staff: office ? staffDb.listStaff(db, { salaries: (role || 'owner') === 'owner' }) : [],
    // who can be given an advance at the counter (names only; no salaries)
    advStaff: db
      .prepare(
        "SELECT id, name, job, business FROM staff WHERE active = 1 AND business IS NOT NULL AND business <> '' AND (left_on IS NULL OR left_on = '' OR left_on >= date('now','localtime')) ORDER BY name",
      )
      .all(),
    advances,
    settings,
    products,
    parties,
    sales,
    opd,
    purchases,
    adjustments,
    expenses,
    payments,
    openings,
    cashCounts,
    vouchers,
    orders,
    transfers,
    pets,
    // stock received at the counter, waiting for / decided by the owner (no cost in it)
    stockReceipts: stockReceiptsState(db),
  };
}

// The prototype's accounts() figures, taken from the ledger.
function accounts(db, { from, to, business } = {}) {
  const pl = reports.profitAndLoss(db, { business, from, to });
  const bs = reports.balanceSheet(db, { business, to });
  return {
    supplierPaid: db
      .prepare(
        `SELECT round(coalesce(sum(amount), 0), 2) AS total FROM payments
       WHERE direction = 'out' AND (@business IS NULL OR business = @business)
       AND datetime >= @start AND datetime <= @end`,
      )
      .get({
        business: business || null,
        start: from || '',
        end: to ? to + ' 23:59:59.999' : '9999-12-31 23:59:59.999',
      }).total,
    retailRev: pl.revenueRetail,
    svcRev: pl.revenueOpd,
    opdPR: pl.revenueOpdProducts,
    revenue: pl.revenue,
    otherIncome: pl.otherIncome,
    cogs: pl.cogs,
    adjVal: pl.stockAdjust,
    grossProfit: pl.grossProfit,
    expenses: pl.totalExpenses,
    expenseByCat: pl.expenses,
    netProfit: pl.netProfit,
    cash: bs.cash,
    money: bs.money,
    inv: bs.inventory,
    ar: bs.receivables,
    ap: bs.payables,
    supAdv: bs.supplierAdvances,
    received: bs.goodsReceived,
    staffAdv: bs.staffAdvances,
    owedStaff: bs.owedToStaff,
    custAdv: bs.customerAdvances,
    capital: bs.capital,
    drawings: bs.drawings,
    dueFrom: bs.dueFromOtherBusiness,
    dueTo: bs.dueToOtherBusiness,
    branchDue: bs.dueFromBranches,
    branchOwed: bs.dueToBranches,
    retained: bs.netProfit,
    assets: bs.assets,
    liabilities: bs.liabilities,
    difference: bs.difference,
  };
}

module.exports = { loadState, accounts, getSetting, setSetting, getUi };
