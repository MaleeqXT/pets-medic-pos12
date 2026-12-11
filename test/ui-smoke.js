// UI smoke test: launches the real app window against a throwaway database, drives the
// counter and office flows through the page's own functions, and fails on any page error.
// Run with: npm run smoke   (screenshots go to the folder in SMOKE_SHOTS, if set)

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-smoke-'));
app.setPath('userData', tmp);
const shots = process.env.SMOKE_SHOTS;

const { openDatabase } = require('../src/db/connection');
const { registerIpc } = require('../src/main/ipc');

const errors = [];
const steps = [];

app.whenReady().then(async () => {
  const dbPath = path.join(tmp, 'petsmedic.sqlite');
  const db = openDatabase(dbPath, { backupDir: path.join(tmp, 'backups') });
  registerIpc(db, { dbPath, backupDir: path.join(tmp, 'backups'), requireLogin: false });

  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../src/main/preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') errors.push('console: ' + e.message);
  });
  win.webContents.on('preload-error', (_e, p, err) => errors.push('preload: ' + err.message));
  await win.loadFile(path.join(__dirname, '../src/renderer/index.html'));

  const js = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name) => {
    if (!shots) return;
    await sleep(150);
    fs.mkdirSync(shots, { recursive: true });
    fs.writeFileSync(
      path.join(shots, name + '.png'),
      (await win.webContents.capturePage()).toPNG(),
    );
  };
  const step = async (name, code) => {
    try {
      const out = await js(code);
      const toastText = await js('return document.getElementById("toast").textContent');
      steps.push(
        `ok   ${name}${out !== undefined ? ' → ' + JSON.stringify(out) : ''}  [toast: ${toastText}]`,
      );
      return out;
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
      steps.push(`FAIL ${name}: ${err.message}`);
      return null;
    }
  };
  const expect = (cond, msg) => {
    if (!cond) errors.push('expect: ' + msg);
  };

  await sleep(500);
  await js(`window.confirm = () => true; window.alert = (m) => { throw new Error('alert: ' + m); };
            window.addEventListener('error', e => console.error('page error: ' + e.message));
            window.addEventListener('unhandledrejection', e => console.error('unhandled: ' + (e.reason && e.reason.message || e.reason)));`);
  await step(
    'loads in counter mode',
    'return [mode, appData.meta.branch, appData.products.length]',
  );
  await shot('01-counter-sale-empty');

  // ---- owner setup ----
  await step(
    'owner login',
    `await toggleMode(); document.getElementById("pin").value = "1234"; await tryPin(); return mode;`,
  );
  await step(
    'opening blocked without cut-off',
    `oTab="Settings"; render(); document.getElementById("oam").value = "50000"; await saveOpeningCash(); return appData.openings.length;`,
  ).then((n) => expect(n === 0, 'opening must be refused until a cut-off date is set'));
  await step(
    'set cut-off',
    `document.getElementById("cutd").value = "2026-11-30"; await saveCutoff(); return appData.meta.cutoff;`,
  ).then((c) => expect(c === '2026-11-30', 'cut-off should be saved'));
  await step(
    'opening cash',
    `document.getElementById("oam").value = "50000"; await saveOpeningCash(); return appData.openings.map(o => o.date + ":" + o.amount);`,
  ).then((o) =>
    expect(o && o[0] === '2026-11-30:50000', 'opening cash should be dated at the cut-off'),
  );
  await shot('00-settings-openings');
  // Import: a bad file is refused whole; a good one previews, then saves (with a backup).
  await step(
    'placeholder stock is a warning, not a block',
    `const r = await window.db.importProducts([
      { code: "X1", name: "Phantom", opening_stock: 99999, cost: 10 }, { code: "X2", name: "Fine", opening_stock: 1, cost: 10 }], { dryRun: true, defaultBusiness: "pets_medic" });
    return [r.ok, r.data.errors.length, r.data.added, r.data.opened, r.data.warnings.length, appData.products.length];`,
  ).then((r) =>
    expect(
      r && r[1] === 0 && r[2] === 2 && r[3] === 1 && r[4] >= 1 && r[5] === 0,
      'placeholder stock: both rows import, only one with opening stock, nothing saved on dry run',
    ),
  );
  const goodProducts = `[{ code: "I1", name: "Imported shampoo", company: "Bioline", business: "pets_medic", opening_stock: 4, cost: 250, sale_price: 400 },
      { code: "I2", name: "IB vaccine", company: "Bioveta", business: "khosa_traders", opening_stock: 20, cost: 150, sale_price: 220 }]`;
  await step(
    'product import dry run',
    `const rows = ${goodProducts}; const r = await window.db.importProducts(rows, { dryRun: true });
    showImportPreview("importProducts", "test.xlsx", rows, r.data); await refresh(); return [r.data.added, r.data.openingValue, appData.products.length];`,
  ).then((r) =>
    expect(
      r && r[0] === 2 && r[1] === 4000 && r[2] === 0,
      'dry run should preview 2 products worth 4000 and save nothing',
    ),
  );
  await shot('00-import-preview');
  await step(
    'product import',
    `await doImport(); return appData.products.map(p => p.code + ":" + p.qty);`,
  ).then((r) => expect(r && r.length === 2, 'import should add 2 products'));
  await step(
    'party import',
    `const r = await window.db.importParties([
      { name: "Imported farm", type: "customer", business: "khosa_traders", opening_balance: "15,000" },
      { name: "Vaksindo", type: "supplier", business: "khosa_traders", opening_balance: 8000 }]);
    await refresh(); return [r.ok, appData.parties.map(p => p.name + ":" + p.balance)];`,
  ).then((r) => expect(r && r[0], 'party import should succeed'));
  await step(
    'opening summary',
    `oTab="Settings"; render(); return [...document.querySelectorAll("#view table")[0].querySelectorAll("tbody tr")].map(tr => tr.innerText.replace(/\\s+/g, " "));`,
  );
  await step(
    'new product (opening stock)',
    `editProduct(); const g = id => document.getElementById(id);
    g("fid").value="F1"; g("fn").value="Cat food 1kg"; g("fc").value="Royal"; g("fr").value="1500"; g("foq").value="10"; g("foc").value="1000";
    await saveProduct(0); return appData.products.map(p => p.code + ":" + p.qty + "@" + p.avgCost);`,
  );
  await step(
    'new product (KT vaccine)',
    `editProduct(); const g = id => document.getElementById(id);
    g("fid").value="V1"; g("fn").value="ND vaccine"; g("fc").value="Vaksindo"; g("fb").value="khosa_traders"; g("fr").value="300"; g("foq").value="100"; g("foc").value="200";
    await saveProduct(0); return appData.products.length;`,
  );
  await step(
    'new customer',
    `ptSub="customer"; editParty(); document.getElementById("ptn").value="Farhan Qureshi"; await saveParty(0); return appData.parties.length;`,
  );
  await step(
    'new supplier with opening balance',
    `ptSub="supplier"; editParty(); document.getElementById("ptt").value="supplier"; document.getElementById("ptn").value="HIVET"; document.getElementById("ptob").value="12000"; await saveParty(0); return appData.parties.map(p=>p.name+":"+p.balance);`,
  );
  await step(
    'purchase',
    `oTab="Stock"; skTab="in"; render(); addPL(); dP.lines[0] = { productId: appData.products.find(p=>p.code==="F1").id, qty: 10, cost: 1200 };
    dP.supplierId = String(appData.parties.find(p=>p.name==="HIVET").id); document.getElementById("ppaid").value = "5000"; await savePurchase();
    return appData.products.find(p=>p.code==="F1").qty + "@" + appData.products.find(p=>p.code==="F1").avgCost;`,
  );

  for (const t of ['Dashboard', 'Stock', 'Products', 'Parties', 'Settings']) {
    await step(
      `office tab ${t}`,
      `oTab="${t}"; render(); await new Promise(r=>setTimeout(r,150)); return document.getElementById("view").innerText.length > 50;`,
    );
  }
  for (const s of ['in', 'report', 'count', 'moves'])
    await step(`stock ${s}`, `oTab="Stock"; skTab="${s}"; render(); return true;`);

  // ---- counter day ----
  await step(
    'back to counter',
    `await toggleMode(); return [mode, appData.products.every(p => p.avgCost === undefined), appData.sales.every(s => s.lines.every(l => l.costAtSale === undefined))];`,
  ).then((r) => expect(r && r[1] && r[2], 'counter snapshot must not contain cost data'));
  await step(
    'cash sale',
    `cSub="sale"; bill=null; render(); addToBill(appData.products.find(p=>p.code==="F1").id); stepQ(0,1); bill.mop="Cash"; await saveBill(); return appData.sales.map(s=>s.total+"/"+s.mop);`,
  );
  await shot('02-counter-sale-saved');
  const before = await js('return appData.sales.length');
  await step(
    'credit sale without customer is blocked',
    `bill=null; render(); addToBill(appData.products.find(p=>p.code==="F1").id); bill.mop="Credit"; await saveBill(); closeModal(); return appData.sales.length;`,
  ).then((n) => expect(n === before, 'credit sale with no customer must not save'));
  await step(
    'credit sale to named customer',
    `bill.customerId = String(appData.parties.find(p=>p.name==="Farhan Qureshi").id); render(); document.getElementById("bc").value = bill.customerId; await saveBill(); return appData.parties.find(p=>p.name==="Farhan Qureshi").balance;`,
  ).then((b) => expect(b === 1500, 'Farhan should owe 1500'));
  await step(
    'KT item on a PM bill is refused',
    `bill=null; render(); addToBill(appData.products.find(p=>p.code==="F1").id); addToBill(appData.products.find(p=>p.code==="V1").id); const n = bill.lines.length; bill=null; return n;`,
  ).then((n) => expect(n === 1, 'mixed-business bill must be refused'));
  await step(
    'OPD visit',
    `cSub="opd"; visit=null; render(); visit.consultFee=500; visit.services.push({name:"Vaccination",fee:800}); await saveVisit(); return appData.opd.map(o=>o.total);`,
  );
  await shot('03-counter-opd');
  await step(
    'expense',
    `cSub="expense"; render(); document.getElementById("ea").value="300"; document.getElementById("en").value="tea"; await saveExp(); return appData.expenses.length;`,
  );
  await step(
    'recovery',
    `cSub="recovery"; render(); document.getElementById("rc").value = String(appData.parties.find(p=>p.name==="Farhan Qureshi").id); document.getElementById("ra").value="1000"; await saveRecovery(); return appData.parties.find(p=>p.name==="Farhan Qureshi").balance;`,
  ).then((b) => expect(b === 500, 'Farhan should owe 500 after recovery'));
  await step(
    'supplier payment',
    `cSub="suppay"; render(); document.getElementById("sa").value="2000"; await saveSupPay(); return appData.parties.find(p=>p.name==="HIVET").balance;`,
  );
  await step(
    'reverse first sale (no comment → refused)',
    `cSub="sale"; render(); reverseModal("sales", appData.sales[0].id, "sale"); await doReverse("sales", appData.sales[0].id); return appData.sales.length;`,
  );
  await step(
    'reverse first sale with comment',
    `document.getElementById("rvr").value = "wrong qty"; await doReverse("sales", appData.sales[0].id); return appData.sales.map(s => s.total + (s.isReversal ? "R" : "") + (s.reversedBy ? "x" : ""));`,
  );
  await shot('04-counter-sale-reversal');
  await step(
    'summary',
    `cSub="summary"; render(); return document.querySelectorAll("#view tbody tr").length;`,
  );
  await shot('05-counter-today');

  // ---- returns, receipt, day-close count (counter) ----
  const retBill = await step(
    'sale for return',
    `cSub="sale"; bill=null; render(); addToBill(appData.products.find(p=>p.code==="F1").id); stepQ(0,1); stepQ(0,1); bill.mop="Cash"; await saveBill();
    return appData.sales.filter(s => !s.isReturn).at(-1).id;`,
  );
  await step(
    'return: over-quantity refused',
    `returnModal(${retBill}); rtn.lines[0].back = 9; document.getElementById("rwhy").value = "x"; await saveReturn(); return appData.sales.filter(s => s.isReturn).length;`,
  ).then((n) => expect(n === 0, 'over-return must not save'));
  await step(
    'return: no reason refused',
    `rtn.lines[0].back = 1; document.getElementById("rwhy").value = ""; await saveReturn(); return appData.sales.filter(s => s.isReturn).length;`,
  ).then((n) => expect(n === 0, 'return without reason must not save'));
  await shot('07-counter-return');
  await step(
    'return 1 of 3 for cash',
    `const q0 = appData.products.find(p=>p.code==="F1").qty; rtn.lines[0].back = 1; document.getElementById("rmeth").value = "Cash"; document.getElementById("rwhy").value = "bag torn"; await saveReturn();
    const r = appData.sales.find(s => s.isReturn); return [r && r.total, appData.products.find(p=>p.code==="F1").qty - q0, document.getElementById("view").innerText.includes("Return from #${retBill}")];`,
  ).then((r) =>
    expect(
      r && r[0] === -1500 && r[1] === 1 && r[2],
      'return should refund 1500, bring back 1 and show in the list',
    ),
  );
  await step(
    'returnable left is 2',
    `returnModal(${retBill}); const n = rtn.lines[0].left; closeModal(); return n;`,
  ).then((n) => expect(n === 2, 'two left to return'));
  await step(
    'bill with a return cannot be reversed',
    `reverseModal("sales", ${retBill}, "sale"); document.getElementById("rvr").value = "x"; await doReverse("sales", ${retBill}); closeModal(); return appData.sales.find(s => !s.isReturn && s.id === ${retBill}).reversedBy;`,
  ).then((r) => expect(!r, 'sale with open return must not reverse'));
  steps.push(
    'ok   receipt html → ' +
      JSON.stringify(
        (() => {
          const h = require('../src/main/receipt').receiptHtml(db, 'sale_returns', 1);
          expect(
            h.includes('RETURN #1') && h.includes('bag torn') && !/cost/i.test(h),
            'receipt shows the return and no cost',
          );
          return h.length;
        })(),
      ),
  );
  await step(
    'day-close count (blind)',
    `cSub="summary"; render(); const i = document.querySelector('.ccin[data-m="Cash"]'); i.value = "1000"; await saveCashCount();
    return [appData.cashCounts.length, appData.cashCounts[0].counted === undefined, appData.cashCounts[0].expected === undefined, document.getElementById("view").innerText.includes("Counted at")];`,
  ).then((r) =>
    expect(r && r[0] === 1 && r[1] && r[2] && r[3], 'count saved and hidden from the counter'),
  );
  await shot('08-counter-cash-count');

  // ---- counter: vouchers, accounts, orders, business switch ----
  await js('printReceipt = async () => {}; window.printReceipt = printReceipt;');
  await step(
    'cash-out to safe needs a reason',
    `cSub="vouchers"; vKind="cashout"; render(); document.getElementById("vamt").value="500"; document.getElementById("vby").value="Adil"; document.getElementById("vnote").value=""; await saveVoucher("cashout"); return appData.vouchers.length;`,
  ).then((n) => expect(n === 0, 'cash-out without a reason must not save'));
  await step(
    'cash-out to safe',
    `document.getElementById("vdest").value="Safe"; document.getElementById("vnote").value="end of day"; await saveVoucher("cashout"); return appData.vouchers.map(v => v.kind + ":" + v.destination + ":" + v.amount);`,
  ).then((r) =>
    expect(r && r.length === 1 && r[0] === 'cashout:Safe:500', 'cash-out to safe saved'),
  );
  await shot('10-counter-vouchers');
  await step(
    'accounts screen',
    `cSub="accounts"; render(); return document.getElementById("view").innerText.includes("Farhan Qureshi");`,
  ).then((r) => expect(r, 'accounts list shows customers'));
  await step(
    'orders screen',
    `cSub="orders"; render(); return document.getElementById("view").innerText.length > 30;`,
  );
  await step(
    'switch counter to Khosa Traders',
    `await switchBusiness("khosa_traders"); return [shownBusiness(), document.querySelector(".top").classList.contains("kt"), document.getElementById("view").innerText.includes("OPD")];`,
  ).then((r) => expect(r && r[0] === 'khosa_traders' && r[1], 'counter switches to Khosa Traders'));
  await shot('11-counter-kt');
  await step(
    'switch back to Pets Medic',
    `await switchBusiness("pets_medic"); return shownBusiness();`,
  );

  // ---- owner reports ----
  await step(
    'owner login again',
    `await toggleMode(); document.getElementById("pin").value = "1234"; await tryPin(); return mode;`,
  );
  for (const r of [
    'dayend',
    'pl',
    'bs',
    'compare',
    'sales',
    'company',
    'opd',
    'vouchers',
    'bal',
    'history',
    'exc',
  ]) {
    await step(
      `report ${r}`,
      `oTab="Reports"; rTab="${r}"; render(); await new Promise(r=>setTimeout(r,400)); return document.getElementById("rb").innerText.length > 30;`,
    );
    if (['bs', 'dayend', 'compare', 'exc'].includes(r)) await shot('06-report-' + r);
  }
  await step(
    'exceptions flag the cash variance and correction log',
    `return [...document.querySelectorAll("#xo .chip.danger")].map(c => c.textContent);`,
  ).then((r) =>
    expect(
      r && r.some((t) => /Cash count/.test(t)) && r.some((t) => /correction log/.test(t)),
      'exceptions should list cash variance and corrections',
    ),
  );
  await step(
    'day-end shows the count',
    `rTab="dayend"; render(); await new Promise(r=>setTimeout(r,300)); return document.getElementById("rb").innerText.includes("Day-close count") && /expected/i.test(document.getElementById("rb").innerText);`,
  ).then((r) => expect(r, 'day-end should show expected vs counted'));
  await step(
    'party statement',
    `await partyLedgerModal(appData.parties.find(p=>p.name==="Farhan Qureshi").id); const t = document.getElementById("modal").innerText; return /Sale #\\d+/.test(t) && /Payment #\\d+/.test(t) && t.includes("Rs 500");`,
  ).then((r) => expect(r, 'statement should show the sale, the payment and balance 500'));
  await shot('09-party-statement');
  await js('closeModal()');
  await step(
    'stock card',
    `await productLedgerModal(appData.products.find(p=>p.code==="F1").id); const n = document.querySelectorAll("#modal tbody tr").length; closeModal(); return n;`,
  ).then((n) => expect(n > 4, 'stock card should list moves'));
  await step(
    'purchase return on account',
    `oTab="Stock"; skTab="in"; render(); const pu = appData.purchases.find(p => !p.isReturn && !p.isReversal); const ap0 = appData.parties.find(p=>p.name==="HIVET").balance;
    purReturnModal(pu.id); prt.lines[0].back = 2; document.getElementById("prm").value = "Account"; document.getElementById("prw").value = "expired"; await savePurReturn();
    return [appData.purchases.filter(p => p.isReturn).length, ap0 - appData.parties.find(p=>p.name==="HIVET").balance];`,
  ).then((r) =>
    expect(r && r[0] === 1 && r[1] === 2400, 'purchase return should cut payable by 2400'),
  );
  for (const t of ['reorder', 'slow'])
    await step(
      `stock ${t}`,
      `oTab="Stock"; skTab="${t}"; render(); return document.getElementById("skb").innerText.length > 30;`,
    );
  await shot('12-stock-reorder');
  await step(
    'cash book shows the cash-out',
    `oTab="DayBook"; dbView="cash"; render(); await new Promise(r=>setTimeout(r,300)); const ok = document.getElementById("cbx").innerText.includes("Cash-out"); dbView="day"; return ok;`,
  );
  await step(
    'journal voucher',
    `journalModal(); jv.lines = [{account:"expense:Bad debts",party:"",debit:"100",credit:""},{account:"ar",party:String(appData.parties.find(p=>p.name==="Farhan Qureshi").id),debit:"",credit:"100"}]; jv.note="write off"; await saveJournal(); return appData.vouchers.filter(v=>v.kind==="journal").length;`,
  ).then((n) => expect(n === 1, 'journal saved'));
  await step(
    'receipt settings',
    `oTab="Settings"; render(); document.getElementById("rch").value = "Satellite Town, Sargodha"; await saveReceipt(); return appData.settings.receipt.header;`,
  );
  for (const b of ['', 'pets_medic', 'khosa_traders']) {
    await step(
      `books balance (${b || 'both'})`,
      `const r = await window.db.accounts({ business: ${JSON.stringify(b || undefined)} }); return r.data.difference;`,
    ).then((d) =>
      expect(d !== null && Math.abs(d) < 1, `balance sheet off by ${d} for ${b || 'both'}`),
    );
  }
  await step(
    'P&L figures',
    `const r = (await window.db.accounts({})).data; return { revenue: r.revenue, cogs: r.cogs, expenses: r.expenses, net: r.netProfit, cash: r.cash };`,
  );
  await step('excel export builds', `window.__x("Balances"); return true;`);
  await step(
    'wrong PIN is refused',
    `await toggleMode(); await toggleMode(); document.getElementById("pin").value = "0000"; await tryPin(); closeModal(); return mode;`,
  ).then((m) => expect(m === 'counter', 'wrong PIN must not open office'));
  await step(
    'office API locked in counter mode',
    `const r = await window.db.accounts({}); return r.ok;`,
  ).then((ok) => expect(ok === false, 'accounts must need the owner PIN'));

  console.log(steps.join('\n'));
  console.log(errors.length ? '\nERRORS:\n' + errors.join('\n') : '\nSMOKE OK — no page errors');
  db.close();
  app.exit(errors.length ? 1 : 0);
});
