// What a signed-in web account may do. Accounts, roles and permissions live in Laravel
// (spatie/laravel-permission); the list of permissions is src/access/permissions.json, shared by
// both sides. Every window.db action is listed here with the permissions that allow it (any one is
// enough). An action that is not listed is refused, so a new one cannot be forgotten.
//
// The desktop app signs in with PINs and does not use this file.

const { groups, viewOnly: VIEW_PAGES } = require('../access/permissions.json');

const names = (key) => groups.find((g) => g.key === key).permissions.map((p) => p.name);
const ALL = groups.flatMap((g) => g.permissions.map((p) => p.name));
const BOOKS = names('admin'); // pages that show cost and profit

const ANY = true; // anyone signed in
const c = (...list) => list.map((x) => `counter.${x}`);
const a = (...list) => list.map((x) => `admin.${x}`);

const customers = [...c('sale', 'opd', 'recovery', 'accounts', 'reminders'), ...BOOKS];
const receipts = [...c('sale', 'opd', 'recovery', 'accounts', 'today'), ...BOOKS];
const trail = a('daybook', 'ownerreport', 'sales', 'statements', 'group');

const POST = {
  sale: c('sale'),
  opd: c('opd'),
  expense: c('expense'),
  saleReturn: [...c('sale', 'today'), ...a('daybook', 'sales')],
  voucher: a('daybook'),
  transferOut: [...c('transfers'), ...a('stock')],
  purchase: a('stock'),
  adjustment: a('stock'),
  count: a('stock'),
  purchaseReturn: a('stock'),
  opening: a('settings', 'stock'),
};
const REVERSE = {
  sales: [...c('sale'), ...a('daybook', 'sales')],
  sale_returns: [...c('sale'), ...a('daybook', 'sales')],
  opd: [...c('opd'), ...a('daybook', 'sales')],
  expenses: [...c('expense'), ...a('daybook', 'statements')],
  staff_advances: [...c('expense'), ...a('staff')],
  salary_payments: a('staff'),
  payments: [...c('recovery', 'accounts'), ...a('daybook', 'sales')],
  vouchers: a('daybook'),
  purchases: a('stock'),
  purchase_returns: a('stock'),
  adjustments: a('stock'),
  stock_transfers: [...c('transfers'), ...a('stock')],
  opening_entries: a('settings'),
};

const RULES = {
  // signing in, and things that carry no figures of their own
  authStatus: ANY,
  signIn: ANY,
  signOut: ANY,
  setWorkspace: ANY,
  // everybody but a delivery boy: it holds the customers, products and sales
  state: ALL.filter((p) => !p.startsWith('delivery.')),
  clockCheck: ANY,
  warm: ANY, // answers nothing; does nothing without admin.ownerreport
  appVersion: ANY,
  syncStatus: ANY,
  unlock: ANY,
  lock: ANY,
  counterLogin: ANY,
  counterLogout: ANY,
  userAccess: ANY, // Laravel checks each user-management action itself
  printDoc: ANY, // these three only draw a page the screen already shows
  savePdf: ANY,
  savePicture: ANY,

  post: (kind, payload) =>
    kind === 'payment'
      ? [
          ...(payload?.direction === 'out' ? c('accounts') : c('recovery', 'accounts')),
          ...a('settings'),
        ]
      : Object.hasOwn(POST, kind)
        ? POST[kind]
        : [],
  reverse: (table) => (Object.hasOwn(REVERSE, table) ? REVERSE[table] : []),

  // customers, suppliers and pets
  saveParty: [...c('sale', 'opd', 'recovery', 'accounts', 'reminders'), ...a('settings', 'sales')],
  deleteParty: a('settings'),
  whatsapp: a('whatsapp'),
  savePet: [...c('opd', 'accounts', 'reminders'), ...a('settings')],
  partyLedger: customers,
  ledgerPdf: customers,
  ledgerPicture: customers,
  printStatement: customers,
  partyEvaluation: customers,
  accountAlerts: customers,
  ageing: customers,
  branchAccounts: customers, // only the branches this person may see
  creditCustomers: [...c('today'), ...customers],
  stockBook: [...c('today', 'stock'), ...BOOKS],
  followUps: customers,
  addFollowUp: customers,
  logMessage: customers,
  openWhatsApp: customers,

  // bills, orders, day close
  printReceipt: receipts,
  receiptPreview: receipts,
  printInvoiceA4: receipts,
  printPrescription: receipts,
  saveOrder: [...c('sale', 'accounts', 'stock'), ...a('stock')],
  orderStatus: [...c('sale', 'accounts', 'stock'), ...a('stock')],
  cashCount: c('today'),
  daySummary: [...c('today'), ...a('daybook')],
  closeDay: [...c('today'), ...a('daybook')],
  reopenDay: [...c('today'), ...a('daybook')],
  periods: [...c('today'), ...a('daybook', 'settings')],

  // deliveries (Khosa Traders, src/db/deliveries.js)
  deliveryRiders: [...c('sale'), ...a('settings')],
  sendDelivery: [...c('sale'), ...a('settings')],
  deliveryNews: [...c('sale'), ...a('settings', 'ownerreport')],
  deliveries: a('settings', 'ownerreport'),
  cancelDelivery: a('settings'),
  myDeliveries: ['delivery.work'],
  // notifications on the person's own phone
  pushKey: ['delivery.work', ...c('sale'), ...a('settings', 'ownerreport')],
  pushSave: ['delivery.work', ...c('sale'), ...a('settings', 'ownerreport')],
  pushRemove: ANY,
  deliveryStep: ['delivery.work'],

  // stock
  saveStockReceipt: c('stock'),
  pickReceipt: [...c('stock', 'recovery', 'accounts'), ...a('stock')],
  openReceipt: [...c('recovery', 'accounts', 'today'), ...BOOKS],
  openStockBill: [...c('stock'), ...a('stock')],
  approveStockReceipt: a('stock'),
  rejectStockReceipt: a('stock'),
  saveTransferNote: [...c('transfers'), ...a('stock')],
  printTransferNote: [...c('transfers'), ...a('stock')],
  readTransferFile: [...c('transfers'), ...a('stock')],
  receiveTransfer: [...c('transfers'), ...a('stock')],
  saveProduct: a('stock'),
  deleteProduct: a('stock'),
  saveProductField: a('stock'),
  deleteProductField: a('stock'),
  saveProductSheet: a('stock'),
  productChanges: a('stock'),
  importProducts: a('stock'),
  productLedger: BOOKS,

  // admin reports
  dayBook: trail,
  dayEnd: trail,
  soldBetween: a('ownerreport'),
  periodBooks: trail,
  returnsList: trail,
  cashierShifts: a('group'),
  cashierShift: a('group'),
  trace: trail,
  findDocument: trail,
  traceLines: trail,
  traceParties: trail,
  statementOf: trail,
  entry: BOOKS,
  ownerLatestDay: trail,
  alerts: BOOKS,
  dataHealth: a('daybook'),
  exceptions: a('daybook', 'sales'),
  scopeState: a('sales', 'stock'),
  accounts: trail,
  ownerReport: a('ownerreport'),
  compare: a('sales', 'statements'),
  monthly: a('sales', 'statements'),
  bankReceipts: a('sales'),
  balancesAsOf: a('sales'),
  allStatements: a('sales'),
  accountLedgers: a('sales'),
  accountLedgersDoc: a('sales'),
  customerPurchases: a('sales'),
  historyQuery: trail,
  cashFlow: a('statements'),
  trialBalance: a('statements'),
  stockValueAt: a('statements', 'stock'),
  expensesByMonth: a('statements'),

  // branches
  combined: a('group'),
  groupProducts: a('group', 'sales'),
  pickBranchFiles: a('group'),
  importBranchFile: a('group'),
  createBranch: a('group'),
  updateBranch: a('group'),
  deleteBranch: a('group'),
  branchFiles: a('group', 'settings'),
  syncNow: a('group', 'settings'),
  exportBranchFile: [...c('dayfiles'), ...a('group')], // holds the complete books
  exportBranchExcel: [...c('dayfiles'), ...a('group')],

  // settings
  info: a('settings'),
  saveUi: a('settings'),
  setPin: a('settings'),
  setCutoff: a('settings'),
  setCounterBusiness: a('pcbranch'),
  setThisBranch: a('pcbranch'),
  setScreenPlace: a('pcbranch'),
  setClinic: a('pcbranch'),
  importParties: a('settings'),
  historyImport: a('settings'),
  retailPlusRead: a('settings'),
  closeMonth: a('settings'),
  reopenMonth: a('settings'),
  pickUpdate: a('settings'),
  applyUpdate: a('settings'),
  backup: a('settings'),
  backupStatus: a('settings'),
  backupList: a('settings'),
  pickBackupFile: a('settings'),
  restoreBackup: a('settings'),
  setBackupFolder: a('settings'),
  syncSettings: a('settings'),
  saveSyncSettings: a('settings'),

  // staff and salaries
  staffList: a('staff', 'settings'),
  recordAdvance: [...c('expense'), ...a('staff', 'settings')],
  saveStaff: a('staff'),
  setStaffPin: a('staff'),
  setLogins: a('staff'),
  salarySheet: a('staff'),
  paySalary: a('staff'),
  staffLedger: a('staff'),
  activity: a('staff'),
};
// A look-only account (the owner's own login, 2026-12-24: every figure of both businesses, nothing
// to change) may run these and nothing else. Anything new is refused until it is listed here.
const LOOK = new Set(
  `authStatus signIn signOut setWorkspace state scopeState clockCheck warm appVersion syncStatus
  lock printDoc savePdf savePicture partyLedger ledgerPdf ledgerPicture printStatement
  partyEvaluation accountAlerts ageing branchAccounts creditCustomers stockBook followUps receiptPreview
  daySummary periods deliveryNews deliveries openReceipt openStockBill productChanges productLedger
  dayBook dayEnd soldBetween periodBooks returnsList cashierShifts cashierShift trace findDocument
  traceLines traceParties statementOf entry ownerLatestDay alerts dataHealth exceptions accounts
  ownerReport compare monthly bankReceipts balancesAsOf allStatements accountLedgers
  accountLedgersDoc customerPurchases historyQuery cashFlow trialBalance stockValueAt
  expensesByMonth combined groupProducts branchFiles exportBranchExcel staffList salarySheet
  staffLedger activity`.split(/\s+/),
);
/** args: of the user page, only the person's own password. */
const looksOnly = (channel, args = []) => {
  const name = actionOf(channel);
  return LOOK.has(name) || (name === 'userAccess' && args[0] === 'changePassword');
};

// The channel has another name than the window.db action.
const CHANNEL_NAMES = { latestDay: 'ownerLatestDay' };

const isCounter = (p) => p.startsWith('counter.');
// A delivery boy's own page: neither the counter nor the dashboard.
const isDelivery = (p) => p.startsWith('delivery.');

const actionOf = (channel) => {
  const action = channel.replace(/^db:/, '');
  return CHANNEL_NAMES[action] || action;
};

/** Keeps only permissions this app knows. */
const clean = (list) => (Array.isArray(list) ? ALL.filter((p) => list.includes(p)) : []);

/** The screens' side of it: which workspaces may this account open, and as whom. */
function profile(permissions) {
  const has = (p) => permissions.includes(p);
  return {
    canCounter: permissions.some(isCounter),
    canOffice: permissions.some((p) => !isCounter(p) && !isDelivery(p)),
    // the delivery page and nothing else
    rider: permissions.length > 0 && permissions.every(isDelivery),
    seesBooks: BOOKS.some(has),
    // "owner" in the back end = may see salaries and change the staff
    staffRole: has('admin.staff') ? 'owner' : BOOKS.some(has) ? 'manager' : 'cashier',
  };
}

/** May this account run the action here? At the counter only counter permissions count and in
 *  admin only admin ones, so nobody uses one side's rights to get round the other side's limits. */
function allowed(channel, args, { permissions, office }) {
  const name = actionOf(channel);
  let rule = Object.hasOwn(RULES, name) ? RULES[name] : [];
  if (typeof rule === 'function') rule = rule(...args);
  if (rule === ANY) return true;
  return rule.some((p) => (isDelivery(p) || isCounter(p) !== office) && permissions.includes(p));
}

module.exports = {
  ALL,
  RULES,
  LOOK,
  VIEW_PAGES,
  CHANNEL_NAMES,
  actionOf,
  clean,
  profile,
  allowed,
  looksOnly,
};
