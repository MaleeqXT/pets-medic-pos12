// Exposes a small, fixed data API to the renderer as window.db.
// One entry per IPC channel in ipc.js; ipcRenderer itself is never exposed.
// Every call resolves to { ok: true, data } or { ok: false, error }.

const { contextBridge, ipcRenderer } = require('electron');

const call =
  (channel) =>
  (...args) =>
    ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('db', {
  authStatus: call('db:authStatus'),
  signIn: call('db:signIn'),
  signOut: call('db:signOut'),
  setWorkspace: call('db:setWorkspace'),
  whatsapp: call('db:whatsapp'), // web: (action, {business}, body) WhatsApp autobot (Laravel)
  userAccess: call('db:userAccess'), // web: (action, id, body) users, roles and permissions (Laravel)
  info: call('db:info'),
  state: call('db:state'),
  unlock: call('db:unlock'),
  lock: call('db:lock'),
  post: call('db:post'), // (kind, payload) kind: sale|opd|expense|payment|saleReturn|purchase|purchaseReturn|adjustment|opening
  reverse: call('db:reverse'), // (table, id, comment)
  saveParty: call('db:saveParty'),
  deleteParty: call('db:deleteParty'),
  saveProduct: call('db:saveProduct'),
  deleteProduct: call('db:deleteProduct'),
  saveProductField: call('db:saveProductField'),
  deleteProductField: call('db:deleteProductField'),
  importProducts: call('db:importProducts'), // (rows, { dryRun })
  importParties: call('db:importParties'), // (rows, { dryRun })
  setCutoff: call('db:setCutoff'),
  saveUi: call('db:saveUi'),
  setPin: call('db:setPin'),
  accounts: call('db:accounts'), // ({ from, to, business })
  cashCount: call('db:cashCount'), // ({ counts: { Cash: n, ... }, note })
  printReceipt: call('db:printReceipt'), // (table, id)
  receiptPreview: call('db:receiptPreview'), // (table, id) → { title, css, body }
  daySummary: call('db:daySummary'), // (day) → per-method opening / in / out / expected / counted
  printInvoiceA4: call('db:printInvoiceA4'), // (table, id) → A4 copy on the letterhead
  printPrescription: call('db:printPrescription'), // (opdId) → written on the business's pad
  ledgerPdf: call('db:ledgerPdf'), // (partyId, { from, to, name }) → saved PDF path
  ledgerPicture: call('db:ledgerPicture'), // same page as the PDF, saved as PNG
  savePdf: call('db:savePdf'), // (html, { name }) → saved PDF path, or null
  savePicture: call('db:savePicture'), // (html, { name, width }) → saved file path, or null
  scopeState: call('db:scopeState'), // ({ business, scope: { branch } }) → the snapshot of the books picked
  exceptions: call('db:exceptions'), // ({ from, to, business })
  partyLedger: call('db:partyLedger'), // (partyId, { from, to })
  accountAlerts: call('db:accountAlerts'), // (business) alerts + collections (who to call, promises, clean-up)
  addFollowUp: call('db:addFollowUp'), // ({ party_id, outcome, promise_amount?, promise_date?, next_date?, note? })
  followUps: call('db:followUps'), // (partyId) notes after calls, newest first
  counterLogin: call('db:counterLogin'), // (staffId, pin) → { name, role } | null
  counterLogout: call('db:counterLogout'),
  staffList: call('db:staffList'), // () office
  saveStaff: call('db:saveStaff'), // ({ id?, name, phone, job, business, role, salary, joined, left_on, notes, pin? }) owner
  setStaffPin: call('db:setStaffPin'), // (staffId, pin) owner
  setLogins: call('db:setLogins'), // (on) owner
  recordAdvance: call('db:recordAdvance'), // ({ staff_id, amount, payment_method, note }) office
  salarySheet: call('db:salarySheet'), // ({ business, month }) owner
  paySalary: call('db:paySalary'), // ({ staff_id, month, bonus, deduction, deduction_reason, advance_cut, paid, payment_method, note }) owner
  staffLedger: call('db:staffLedger'), // (staffId) owner
  activity: call('db:activity'), // ({ from, to, user_id }) owner
  partyEvaluation: call('db:partyEvaluation'), // (partyId) how the account buys and pays
  productLedger: call('db:productLedger'), // (productId, { from, to })
  printStatement: call('db:printStatement'), // (partyId, { from, to })
  setCounterBusiness: call('db:setCounterBusiness'), // ('pets_medic' | 'khosa_traders')
  saveOrder: call('db:saveOrder'), // ({ kind, party_id, note, lines })
  saveStockReceipt: call('db:saveStockReceipt'), // ({ business, supplier_id?, bill_no?, receipt_token?, note?, lines:[{product_id, qty, expiry?}] }) — no cost
  approveStockReceipt: call('db:approveStockReceipt'), // (id, { supplier_id?, lines:[{product_id, qty, unit_cost}], paid?, payment_method?, note?, date? }) owner
  rejectStockReceipt: call('db:rejectStockReceipt'), // (id, reason) owner
  openStockBill: call('db:openStockBill'), // (stock receipt id) — photo of the supplier's bill
  orderStatus: call('db:orderStatus'), // (id, 'done'|'cancelled', { note, done_ref })
  compare: call('db:compare'), // ([{ from, to }, …], business)
  monthly: call('db:monthly'), // ({ to, months, business })
  historyImport: call('db:historyImport'), // () → picks the Retail Plus export folder
  historyQuery: call('db:historyQuery'), // (what, opts)
  customerPurchases: call('db:customerPurchases'), // ({ party_id, from, to, rp_id? }) owner
  backup: call('db:backup'),
  closeDay: call('db:closeDay'), // (day) needs a cash count that day
  reopenDay: call('db:reopenDay'), // (day, reason)
  closeMonth: call('db:closeMonth'), // (month, note) owner
  reopenMonth: call('db:reopenMonth'), // (month, reason) owner
  periods: call('db:periods'),
  retailPlusRead: call('db:retailPlusRead'), // ({ user?, password? }) → { info } | { needsLogin } | { loginRefused }
  onRetailPlusProgress: (cb) => {
    ipcRenderer.removeAllListeners('rp:progress');
    ipcRenderer.on('rp:progress', (_e, line) => cb(line));
  },
  pickReceipt: call('db:pickReceipt'), // () → { token, name } — photo of a bank receipt
  openReceipt: call('db:openReceipt'), // (payment id)
  bankReceipts: call('db:bankReceipts'), // ({ from, to, business }) → list for the accountant (office)
  pickUpdate: call('db:pickUpdate'), // () → { version, current, newer, older, size, made } (office)
  applyUpdate: call('db:applyUpdate'), // backs up, swaps app.asar after the app closes, restarts
  appVersion: call('db:appVersion'),
  createBranch: call('db:createBranch'), // ({ business, name, code }) admin
  updateBranch: call('db:updateBranch'), // (id, { business, name, code }) admin
  deleteBranch: call('db:deleteBranch'), // (id) admin
  setClinic: call('db:setClinic'), // (clinic code | '*', { pin, reason })
  setScreenPlace: call('db:setScreenPlace'), // (branch code, Admin PIN, lock it?): this screen only, no data changes
  setThisBranch: call('db:setThisBranch'), // (branch id) — only before the first entry
  exportBranchFile: call('db:exportBranchFile'), // ({ day }?) → { file, name, excel, info } (save dialog)
  exportBranchExcel: call('db:exportBranchExcel'), // ({ from, to }) → file name (save dialog)
  pickBranchFiles: call('db:pickBranchFiles'), // () → [paths] (office)
  importBranchFile: call('db:importBranchFile'), // (path, { allowOlder })
  branchFiles: call('db:branchFiles'),
  warm: call('db:warm'), // (owner report options) works the dashboard's first page out ahead; answers nothing
  ownerReport: call('db:ownerReport'), // ({ cur: {from,to}, prev: {from,to}|'before'|'year' }) → owner report
  trace: call('db:trace'), // ({ accounts, sign, business, from, to, party?, refTables?, source? }) → records behind a figure
  traceLines: call('db:traceLines'), // ({ business, from, to, product?, company?, customer? }) → sale lines
  traceParties: call('db:traceParties'), // ({ business, side: 'ar'|'ap', to }) → who makes up a balance
  statementOf: call('db:statementOf'), // ({ source, party_id, from?, to? }) → one party's account
  findDocument: call('db:findDocument'), // ({ text }) → documents of any branch with that number
  entry: call('db:entry'), // ({ source, table, id }) → one record in full, with its postings
  ownerLatestDay: call('db:latestDay'), // () → the latest day with an entry (any branch)
  returnsList: call('db:returnsList'), // ({ from, to, business, branch }) → sale returns, every branch
  cashierShifts: call('db:cashierShifts'), // ({ day, business, branch }) → { people, closings }
  cashierShift: call('db:cashierShift'), // ({ src, user_id, day, business }) → one person's shift
  soldBetween: call('db:soldBetween'), // ({ from, to, business, branch }) → what was sold, by branch
  periodBooks: call('db:periodBooks'), // ({ business, from, to, branch }) → every branch's entries for the Period report
  dayEnd: call('db:dayEnd'), // ({ day, business, branch }) → day-end per branch (branch = code, or all)
  dayBook: call('db:dayBook'), // ({ day, business }) → everything on that day, branch by branch
  combined: call('db:combined'), // ({ from, to, business }) → per-branch + total + checks
  syncStatus: call('db:syncStatus'), // online sync: is this PC sending / receiving
  syncSettings: call('db:syncSettings'), // owner: server address, send / receive (never the keys)
  saveSyncSettings: call('db:saveSyncSettings'), // owner: ({ server, send, receive, sendKey, adminKey })
  syncNow: call('db:syncNow'), // send and fetch now
  groupProducts: call('db:groupProducts'), // ({ from, to, business }) → products across branches
  saveTransferNote: call('db:saveTransferNote'), // (transfer id) → file name
  printTransferNote: call('db:printTransferNote'),
  readTransferFile: call('db:readTransferFile'), // () → preview of the file (no cost)
  receiveTransfer: call('db:receiveTransfer'), // ({ received: {code: qty}, create_missing?, extra_note? })
  deliveryRiders: call('db:deliveryRiders'), // (customer id) → { riders, last }: delivery boys, and where this customer's goods went last
  sendDelivery: call('db:sendDelivery'), // (sale id, { rider, address, phone, message }) gives an invoice to a (new) delivery boy
  deliveries: call('db:deliveries'), // ({ from, to }) admin: every delivery with its times
  deliveryNews: call('db:deliveryNews'), // (since) → { last, rows }: packed / delivered / cancelled by the delivery boy after that
  cancelDelivery: call('db:cancelDelivery'), // (id, reason) admin
  pushKey: call('db:pushKey'), // () → the shop's public key for phone notifications, or null
  pushSave: call('db:pushSave'), // (the browser's subscription) this phone gets the person's notifications
  pushRemove: call('db:pushRemove'), // (endpoint) no more on this phone
  myDeliveries: call('db:myDeliveries'), // () → the signed-in delivery boy's own
  deliveryStep: call('db:deliveryStep'), // (id, 'packed' | 'delivered' | 'cancelled', reason when cancelled)
  savePet: call('db:savePet'),
  saveProductSheet: call('db:saveProductSheet'),
  productChanges: call('db:productChanges'),
  logMessage: call('db:logMessage'), // ({ party_id, pet_id?, kind, phone, text, channel })
  openWhatsApp: call('db:openWhatsApp'), // (phone, text)
  stockBook: call('db:stockBook'), // ({ business, from, to, everyBranch }) → deliveries written down, stock moved without a sale
  creditCustomers: call('db:creditCustomers'), // ({ business, asOf, everyBranch }) → who owes, oldest first, payments since
  ageing: call('db:ageing'), // ({ side: 'ar'|'ap', business, asOf })
  branchAccounts: call('db:branchAccounts'), // (business) → customers and suppliers in the other branches' books, with their balance there
  balancesAsOf: call('db:balancesAsOf'), // ({ side, business, asOf }) admin
  accountLedgers: call('db:accountLedgers'), // ({ side, business, from, to, rows, only }) admin
  accountLedgersDoc: call('db:accountLedgersDoc'), // (the same + { print, name }) → PDF or printer
  allStatements: call('db:allStatements'), // ({ side, business, from, to }) admin
  alerts: call('db:alerts'),
  cashFlow: call('db:cashFlow'), // ({ business, from, to }) owner
  trialBalance: call('db:trialBalance'), // ({ business, to }) owner
  stockValueAt: call('db:stockValueAt'), // ({ business, to }) owner
  expensesByMonth: call('db:expensesByMonth'), // ({ business, to, months, branch_id }) owner
  dataHealth: call('db:dataHealth'), // () → owner Home "Data health" lists
  clockCheck: call('db:clockCheck'), // () → { behind, last, now }
  printDoc: call('db:printDoc'), // (html) → prints a document (vaccination card)
  backupStatus: call('db:backupStatus'),
  backupList: call('db:backupList'), // () → { list: [backup described], log } (office)
  pickBackupFile: call('db:pickBackupFile'), // () → a backup file picked by hand, described
  restoreBackup: call('db:restoreBackup'), // (file, { reason }) → restarts the app with it
  setBackupFolder: call('db:setBackupFolder'), // (clear?) owner
});
