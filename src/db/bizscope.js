// Web accounts that work for one business only (owner, 2026-12-19: the data of Khosa Traders and
// The Pets Medic must not mix, and each has its own roles). Two parts:
//
//   limitBooks(db, business)   turns a read-only connection into one that holds a single business:
//                              temporary views with the tables' own names stand in front of the
//                              tables, so every report reads only those rows, whatever it asks for.
//   check(business, read, …)   looks at what an action is about to change: the business it names and
//                              every customer, product, bill … it points at must belong to the account's
//                              business. An action that is not listed in ACTIONS is refused.
//
// PIN logins and accounts of both businesses (Admin) never come through here.

const Database = require('better-sqlite3');

const BUSINESSES = ['pets_medic', 'khosa_traders'];

// ---------- reading ----------
// Tables without a business column: rows whose parent is hidden are hidden too.
const PARENT = {
  sale_lines: ['sale_id', 'sales'],
  opd_lines: ['opd_id', 'opd'],
  purchase_lines: ['purchase_id', 'purchases'],
  sale_return_lines: ['return_id', 'sale_returns'],
  purchase_return_lines: ['return_id', 'purchase_returns'],
  order_lines: ['order_id', 'orders'],
  stock_transfer_lines: ['transfer_id', 'stock_transfers'],
  stock_receipt_lines: ['receipt_id', 'stock_receipts'],
  pets: ['party_id', 'parties'],
  message_log: ['party_id', 'parties'],
  follow_ups: ['party_id', 'parties'],
  product_changes: ['product_id', 'products'],
  staff_changes: ['staff_id', 'staff'],
  delivery_events: ['delivery_id', 'deliveries'],
};
const counterIs = (biz) =>
  `coalesce((SELECT value FROM main.settings WHERE key = 'counter_business'), 'pets_medic') = ${biz}`;
// Tables with a rule of their own; the rest have neither a business nor anything that tells one.
const OWN_RULE = {
  // money sent over from the other business is in both books
  vouchers: (biz) => `business = ${biz} OR to_business = ${biz}`,
  // the branch of this PC is always needed, whoever signs in
  branches: (biz) =>
    `business = ${biz} OR id = (SELECT CAST(value AS INTEGER) FROM main.settings WHERE key = 'current_branch_id')`,
  // one cash drawer: counted by the business the counter of this PC works for
  cash_counts: counterIs,
  // its details name customers and products of both businesses
  activity_log: () => `action IN ('Web login', 'Sign in', 'Sign out')`,
};
// The figures kept with a closed day or month are stored per business.
const SUMMARIES = ['day_closes', 'month_closes'];

function limitBooks(db, business) {
  if (!BUSINESSES.includes(business)) throw new Error('Unknown business');
  const biz = `'${business}'`;
  const other = BUSINESSES.find((b) => b !== business);
  const tables = db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table'").pluck();
  for (const name of tables.all()) {
    const columns = db.prepare('SELECT name FROM pragma_table_info(?)').pluck().all(name);
    const parent = PARENT[name];
    let where = null;
    if (OWN_RULE[name]) where = OWN_RULE[name](biz);
    else if (columns.includes('business')) where = `business = ${biz}`;
    else if (parent)
      where = `${parent[0]} IN (SELECT id FROM main.${parent[1]} WHERE business = ${biz})`;
    const list = columns.map((c) =>
      SUMMARIES.includes(name) && c === 'summary'
        ? `json_remove(summary, '$.${other}') AS summary`
        : `"${c}"`,
    );
    if (where || SUMMARIES.includes(name))
      db.exec(
        `CREATE TEMP VIEW "${name}" AS SELECT ${list.join(', ')} FROM main."${name}"${where ? ` WHERE ${where}` : ''}`,
      );
  }
  return db;
}

/** The books in `file`, read-only; with a business, only that business's rows. */
function openBooks(file, business = null) {
  const db = new Database(file, { readonly: true, timeout: 5000 });
  if (!business) return db;
  try {
    return limitBooks(db, business);
  } catch (e) {
    db.close();
    throw e;
  }
}

// ---------- changing ----------
const OTHER = 'This belongs to the other business. Your role works for one business only.';
const WHOLE =
  'This covers both businesses on this PC. Only an account that sees both businesses can do it.';

// Where an id in what the screen sends points to.
const REFS = {
  customer_id: 'parties',
  supplier_id: 'parties',
  party_id: 'parties',
  pet_id: 'pets',
  product_id: 'products',
  sale_id: 'sales',
  sale_line_id: 'sale_lines',
  purchase_id: 'purchases',
  purchase_line_id: 'purchase_lines',
  staff_id: 'staff',
  order_id: 'orders',
  receipt_id: 'stock_receipts',
  branch_id: 'branches',
  to_branch_id: 'branches',
  other_branch_id: 'branches',
};
const REVERSIBLE = [
  'sales',
  'sale_returns',
  'opd',
  'expenses',
  'staff_advances',
  'salary_payments',
  'payments',
  'vouchers',
  'purchases',
  'purchase_returns',
  'adjustments',
  'stock_transfers',
  'opening_entries',
];
const PRINTABLE = [
  'sales',
  'opd',
  'sale_returns',
  'purchase_returns',
  'payments',
  'orders',
  'vouchers',
];

const FREE = () => undefined; // nothing in it belongs to a business
const READ = () => undefined; // answered from the limited books (ipc.js: books())
// The whole PC: only where its books hold nothing of the other business (a clinic's own PC).
const whole = (c) => c.whole();
const drawer = (c) => c.drawer();
const khosa = (c) => c.refs({ business: 'khosa_traders' }); // deliveries are Khosa Traders' only
const row =
  (table) =>
  (c, [id]) =>
    c.row(table, id);
const tagged =
  (table) =>
  (c, [x]) =>
    c.tagged(x, table);
const payload = (c, args) => args.forEach((x) => c.refs(x));
const listOf =
  (tables) =>
  (c, [table, id]) => {
    if (!tables.includes(table)) throw new Error(OTHER);
    c.row(table, id);
  };

const ACTIONS = {
  authStatus: FREE,
  signIn: FREE,
  signOut: FREE,
  setWorkspace: FREE,
  clockCheck: FREE,
  appVersion: FREE,
  syncStatus: FREE,
  unlock: FREE,
  lock: FREE,
  counterLogin: FREE,
  counterLogout: FREE,
  whatsapp: (c, [, x]) => c.refs({ business: x?.business }), // and Laravel checks it again
  userAccess: FREE, // Laravel shows and changes only the roles of the same business
  printDoc: FREE,
  savePdf: FREE,
  savePicture: FREE,
  openWhatsApp: FREE,
  pickReceipt: FREE,
  pickBranchFiles: FREE,
  info: FREE,
  backupStatus: FREE,
  backup: FREE, // a copy on this PC; nothing is shown
  saveUi: FREE, // shop settings, shared
  setPin: FREE,
  saveProductField: FREE, // the fields, not the products
  deleteProductField: FREE,
  syncNow: FREE,
  readTransferFile: FREE, // the handler looks at the business in the file
  receiveTransfer: FREE,
  importBranchFile: FREE, // the branch is checked by maySee

  state: READ,
  ageing: READ,
  branchAccounts: READ,
  creditCustomers: READ,
  accountAlerts: READ,
  periods: READ,
  productChanges: READ,
  dayBook: READ,
  dayEnd: READ,
  soldBetween: READ,
  periodBooks: READ,
  returnsList: READ,
  cashierShifts: READ,
  cashierShift: READ,
  trace: READ,
  findDocument: READ,
  traceLines: READ,
  traceParties: READ,
  statementOf: READ,
  entry: READ,
  ownerLatestDay: READ,
  alerts: READ,
  dataHealth: READ,
  exceptions: READ,
  accounts: READ,
  ownerReport: READ,
  warm: READ,
  compare: READ,
  monthly: READ,
  bankReceipts: READ,
  balancesAsOf: READ,
  allStatements: READ,
  accountLedgers: READ,
  accountLedgersDoc: READ,
  historyQuery: READ, // the old Retail Plus books are Khosa Traders' (ipc.js: oldBooks())
  cashFlow: READ,
  trialBalance: READ,
  stockValueAt: READ,
  expensesByMonth: READ,
  combined: READ,
  groupProducts: READ,
  branchFiles: READ,
  exportBranchExcel: READ,
  staffList: READ,
  salarySheet: READ,
  activity: READ,
  // src = another branch's copy, which holds only this business already (ipc.js: visibleDir())
  customerPurchases: (c, args) => (args[0]?.src ? undefined : payload(c, args)),
  partyLedger: row('parties'),
  ledgerPdf: row('parties'),
  ledgerPicture: row('parties'),
  printStatement: row('parties'),
  partyEvaluation: row('parties'),
  followUps: row('parties'),
  productLedger: row('products'),
  staffLedger: row('staff'),

  deliveryRiders: khosa,
  deliveryNews: khosa,
  deliveries: khosa,
  myDeliveries: khosa,
  deliveryStep: row('deliveries'),
  cancelDelivery: row('deliveries'),
  sendDelivery: row('sales'),

  post: (c, [kind, p]) => {
    // both of these touch the other business's books as well
    if (kind === 'voucher' && p?.destination === 'other_business') throw new Error(WHOLE);
    c.tagged(p);
  },
  reverse: (c, [table, id]) => {
    if (!REVERSIBLE.includes(table)) throw new Error(OTHER);
    c.row(table, id);
    if (table === 'vouchers') c.ownVoucher(id);
  },
  saveParty: tagged('parties'),
  deleteParty: row('parties'),
  savePet: (c, [p]) => {
    if (p?.id) c.row('pets', p.id);
    c.row('parties', p?.party_id);
  },
  addFollowUp: payload,
  logMessage: payload,
  printReceipt: listOf(PRINTABLE),
  receiptPreview: listOf(PRINTABLE),
  printInvoiceA4: listOf(PRINTABLE),
  printPrescription: row('opd'),
  openReceipt: row('payments'),
  openStockBill: row('stock_receipts'),
  saveOrder: tagged('orders'),
  orderStatus: row('orders'),
  cashCount: drawer,
  daySummary: drawer,
  closeDay: drawer,
  reopenDay: drawer,
  saveStockReceipt: tagged('stock_receipts'),
  approveStockReceipt: (c, [id, input]) => {
    c.row('stock_receipts', id);
    c.refs(input);
  },
  rejectStockReceipt: row('stock_receipts'),
  saveTransferNote: row('stock_transfers'),
  printTransferNote: row('stock_transfers'),
  saveProduct: tagged('products'),
  deleteProduct: row('products'),
  saveProductSheet: (c, [list]) => {
    for (const p of Array.isArray(list) ? list : []) {
      c.row('products', p?.id);
      c.refs(p);
    }
  },
  importProducts: (c, args) => c.file(args),
  importParties: (c, args) => c.file(args),
  recordAdvance: payload,
  paySalary: payload,
  saveStaff: tagged('staff'),
  setStaffPin: row('staff'),
  createBranch: tagged(),
  updateBranch: (c, [id, b]) => {
    c.row('branches', id);
    c.refs(b);
  },
  deleteBranch: row('branches'),

  exportBranchFile: whole, // the complete books
  setLogins: whole,
  setCutoff: whole,
  setThisBranch: whole,
  setClinic: whole,
  historyImport: whole,
  retailPlusRead: whole,
  closeMonth: whole,
  reopenMonth: whole,
  pickUpdate: whole,
  applyUpdate: whole,
  backupList: whole,
  pickBackupFile: whole,
  restoreBackup: whole,
  setBackupFolder: whole,
  syncSettings: whole,
  saveSyncSettings: whole,
  setCounterBusiness: whole,
};

/**
 * Refuses an action that touches the other business, and fills in the account's own business where
 * the screen left it out. read = the limited books; db = the whole books, asked only whether they
 * hold anything of the other business.
 */
function check(business, { name, args, read, db }) {
  const c = {
    row(table, id) {
      const n = Number(id);
      if (
        !Number.isSafeInteger(n) ||
        !read().prepare(`SELECT 1 FROM "${table}" WHERE id = ?`).get(n)
      )
        throw new Error(OTHER);
    },
    refs(x) {
      if (Array.isArray(x)) return x.forEach((y) => c.refs(y));
      if (!x || typeof x !== 'object') return;
      for (const [k, v] of Object.entries(x)) {
        if (/^(to_)?business$/.test(k) && v != null && v !== '' && v !== business)
          throw new Error(OTHER);
        if (REFS[k] && v != null && v !== '' && v !== 0) c.row(REFS[k], v);
        else c.refs(v);
      }
    },
    // a record with a business of its own: new ones get the account's, existing ones must have it
    tagged(x, table) {
      if (!x || typeof x !== 'object') throw new Error(OTHER);
      if (x.id && table) c.row(table, x.id);
      c.refs(x);
      x.business = business;
    },
    ownVoucher(id) {
      if (
        read().prepare('SELECT business FROM vouchers WHERE id = ?').pluck().get(Number(id)) !==
        business
      )
        throw new Error(WHOLE);
    },
    file(list) {
      const opts = list[1] && typeof list[1] === 'object' ? list[1] : {};
      list[1] = { ...opts, defaultBusiness: business, onlyBusiness: business };
    },
    drawer() {
      const pc = db
        .prepare("SELECT value FROM settings WHERE key = 'counter_business'")
        .pluck()
        .get();
      if ((pc || 'pets_medic') !== business)
        throw new Error(
          'The cash on this PC is counted and the day closed by the business its counter works for.',
        );
    },
    whole() {
      for (const t of ['ledger', 'products', 'parties', 'staff'])
        if (
          db
            .prepare(
              `SELECT 1 FROM ${t} WHERE business IS NOT NULL AND business <> '' AND business <> ? LIMIT 1`,
            )
            .get(business)
        )
          throw new Error(WHOLE);
    },
  };
  if (!Object.hasOwn(ACTIONS, name)) throw new Error(WHOLE);
  ACTIONS[name](c, args);
}

module.exports = { BUSINESSES, ACTIONS, limitBooks, openBooks, check };
