// Browser UI test that works on PCs where Smart App Control blocks the Electron binary:
// starts test/ui-serve.js (the real IPC handlers in plain Node on a throwaway database),
// opens the real screens in headless Microsoft Edge and drives them through the page's own
// functions. Fails on any step that throws and on any page error.
// Run with: npm run ui-test

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const stockOnly = process.argv.includes('--stock');
const posOnly = process.argv.includes('--pos');
const financialOnly = process.argv.includes('--financial');
const dayOnly = process.argv.includes('--daybook');
const reportsOnly = process.argv.includes('--reports');
const salesOnly = process.argv.includes('--sales');
const PORT = posOnly
    ? 5196
    : reportsOnly
      ? 5195
      : dayOnly
        ? 5194
        : salesOnly
          ? 5193
          : financialOnly
            ? 5192
            : stockOnly
              ? 5189
              : 5188,
  DEBUG = posOnly
    ? 9339
    : reportsOnly
      ? 9338
      : dayOnly
        ? 9337
        : salesOnly
          ? 9336
          : financialOnly
            ? 9335
            : stockOnly
              ? 9334
              : 9333;
const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return r;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

// A tiny Chrome DevTools Protocol client (Node 22+ has WebSocket built in).
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map(),
    listeners = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else listeners.forEach((fn) => fn(msg));
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  return new Promise((resolve) => {
    ws.onopen = () => resolve({ send, on: (fn) => listeners.push(fn), close: () => ws.close() });
  });
}

// Rings up a bill through the real sale screen: search, Enter, Save sale.
const SELL = (code, business) => `
  await window.db.unlock('1234');
  const has = appData.products.find(p => p.code === '${code}');
  if (!has) await window.db.saveProduct({ code: '${code}', name: 'Test ${code}', unit: 'PCS', sale_price: 1000, business: '${business}' });
  // Khosa Traders has no walk-in sale: the invoice is for an account
  if ('${business}' === 'khosa_traders' && !appData.parties.some(p => p.name === 'Counter Farm')) await window.db.saveParty({ type: 'customer', business: 'khosa_traders', name: 'Counter Farm', phone: '03000000001' });
  // Khosa Traders has no walk-in sale: the invoice is for an account
  if ('${business}' === 'khosa_traders' && !appData.parties.some(p => p.name === 'Counter Farm')) await window.db.saveParty({ type: 'customer', business: 'khosa_traders', name: 'Counter Farm', phone: '03000000001' });
  await window.db.setCounterBusiness('${business}'); await window.db.lock(); await refresh();
  cSub = 'sale'; bill = null; visit = null; render();
  if ('${business}' === 'khosa_traders') { const bc = document.getElementById('bc'); bc.value = appData.parties.find(p => p.name === 'Counter Farm').id; bc.dispatchEvent(new Event('change')); }
  if ('${business}' === 'khosa_traders') { const bc = document.getElementById('bc'); bc.value = appData.parties.find(p => p.name === 'Counter Farm').id; bc.dispatchEvent(new Event('change')); }
  const before = appData.sales.length, q = document.getElementById('q') || document.querySelector('main input');
  q.value = '${code}'; q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  if (!bill || bill.lines.length !== 1) throw new Error('product not added to the bill');
  bill.mop = 'Cash'; await saveBill(); await sleep(300);
  if (appData.sales.length !== before + 1) throw new Error('sale not saved');
  return appData.sales[appData.sales.length - 1].business === '${business}';`;

const STEPS = [
  [
    'counter opens',
    `return document.querySelectorAll('.ctabs button').length >= 5 && !document.getElementById('status');`,
  ],
  [
    'cash-drawer rule on: a cash expense from an empty drawer is refused with a clear message',
    `
    await window.db.unlock('1234');
    const keep = { ...(appData.settings.controls || {}) };
    await window.db.saveUi({ controls: { ...keep, cashNeverNegative: true } });
    await window.db.lock(); await refresh();
    const r = await call('post', 'expense', { business: 'pets_medic', category: 'Tea', amount: 99999, payment_method: 'Cash', note: 'drawer test' });
    const shown = document.getElementById('toast').innerText;
    await window.db.unlock('1234');
    await window.db.saveUi({ controls: { ...keep, cashNeverNegative: false } });
    await window.db.lock(); await refresh();
    if (r !== null) throw new Error('was saved');
    if (!/cash is in the drawer/.test(shown)) throw new Error('message on screen: ' + shown);
    return !appData.expenses.some((e) => e.note === 'drawer test');`,
  ],
  ['Pets Medic sale through the sale screen', SELL('TS1', 'pets_medic')],
  ['Khosa Traders invoice through the sale screen', SELL('TS2', 'khosa_traders')],
  [
    'the counter cannot switch business',
    `
    if (document.querySelector('.bizsw')) throw new Error('switch still on the counter');
    const r = await window.db.setCounterBusiness('khosa_traders'); return !r.ok && /PIN/.test(r.error);`,
  ],
  [
    'KT customer needs a full profile',
    `
    await window.db.unlock('1234'); await window.db.setCounterBusiness('khosa_traders'); await window.db.lock(); await refresh(); cSub = 'accounts'; render();
    if (document.getElementById('bizName').innerText.trim() !== 'Khosa Traders') throw new Error('top bar does not show Khosa Traders');
    profileModal(null, { type: 'customer', business: 'khosa_traders' });
    document.getElementById('pf_name').value = 'Ali Poultry'; await saveProfile();
    if (appData.parties.some(p => p.name === 'Ali Poultry')) throw new Error('saved without farm / address / WhatsApp');
    document.getElementById('pf_farm').value = 'Ali Farms'; document.getElementById('pf_addr').value = 'Chak 12';
    document.getElementById('pf_wa').value = '03001234567'; profAddContact(); prof.contacts[0] = { name: 'Bilal', phone: '03211234567', role: 'Manager' };
    await saveProfile(); const p = appData.parties.find(p => p.name === 'Ali Poultry');
    return p && p.farmName === 'Ali Farms' && p.contacts.length === 1;`,
  ],
  [
    'KT: Accounts is Customers | Suppliers; a payment is recorded on the account page (F6)',
    `
    const lit = () => [...document.querySelectorAll('.ctabs button.on')].map((b) => b.textContent.trim()).join();
    const names = [...document.querySelectorAll('.ctabs button')].map((b) => b.textContent.trim());
    if (names.some((n) => /^Recovery/.test(n))) throw new Error('KT bar still has Recovery');
    [...document.querySelectorAll('.ctabs button')].find((b) => /^Accounts/.test(b.textContent.trim())).click(); await sleep(150);
    if (cSub !== 'accounts' || acKind !== 'customer' || !document.getElementById('acl')) throw new Error('tab: ' + cSub + '/' + acKind);
    if (document.querySelectorAll('#actabs button').length !== 2 || document.querySelector('#actabs [data-k="receive"]')) throw new Error('parts of Accounts');
    // a supplier
    await window.db.unlock('1234');
    const sid = (await window.db.saveParty({ type: 'supplier', business: 'khosa_traders', name: 'Hivet Test' })).data;
    await window.db.lock(); await refresh(); render(); await sleep(100);
    const ali = appData.parties.find((p) => p.name === 'Ali Poultry');
    // the customer's page: zero balance is fine, the form is for this customer only
    [...document.querySelectorAll('#acl tr.acrow')].find((r) => r.textContent.includes('Ali Poultry')).click();
    for (let i = 0; i < 40 && !document.getElementById('ra'); i++) await sleep(50);
    if (cSub !== 'recovery' || acOpen !== ali.id || !/^Accounts/.test(lit())) throw new Error('customer page: ' + cSub + ' / ' + lit());
    if (document.getElementById('rc').value !== String(ali.id) || document.getElementById('rc').tagName !== 'INPUT') throw new Error('page is not fixed to the customer');
    if (!document.querySelector('#actabs [data-k="customer"].on') || !document.getElementById('rstmt')) throw new Error('tabs / statement missing');
    if (/Who owes|Insights/.test(document.querySelector('main').innerText)) throw new Error('the old Recovery lists are still on the page');
    document.getElementById('ra').value = '700'; await saveRecovery(); await sleep(300);
    const after = appData.parties.find((p) => p.id === ali.id);
    if (after.balance !== -700 || cSub !== 'recovery' || acOpen !== ali.id) throw new Error('recovery on the page: ' + after.balance + ' ' + cSub);
    for (let i = 0; i < 40 && !document.getElementById('acbal'); i++) await sleep(50);
    if (!/Advance with us/.test(document.getElementById('acbal').innerText)) throw new Error('balance line: ' + document.getElementById('acbal').innerText);
    document.getElementById('acback').click(); await sleep(100);
    if (cSub !== 'accounts' || acOpen !== null) throw new Error('back to Customers');
    // the supplier's page
    document.querySelector('#actabs [data-k="supplier"]').click(); await sleep(100);
    if (cSub !== 'accounts' || acKind !== 'supplier') throw new Error('suppliers part');
    [...document.querySelectorAll('#acl tr.acrow')].find((r) => r.textContent.includes('Hivet Test')).click(); await sleep(200);
    if (cSub !== 'suppay' || acOpen !== sid || !/^Accounts/.test(lit()) || !/We owe/.test(document.getElementById('acbal').innerText)) throw new Error('supplier page');
    document.getElementById('sa').value = '2000'; await saveSupPay(); await sleep(300);
    if (appData.parties.find((p) => p.id === sid).balance !== -2000 || cSub !== 'suppay') throw new Error('supplier payment on the page');
    for (let i = 0; i < 40 && !/2,000/.test(document.getElementById('sstmt')?.innerText || ''); i++) await sleep(50);
    const st = document.getElementById('sstmt').innerText;
    if (!/2,000/.test(st) || !/Advance with them/.test(document.getElementById('acbal').innerText)) throw new Error('supplier statement: ' + st.slice(0, 200));
    if (document.getElementById('stoday').querySelectorAll('tr').length !== 1) throw new Error('today list');
    // F6 from anywhere: Customers, ready to search
    cSub = 'sale'; render();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6', bubbles: true })); await sleep(150);
    const ok = cSub === 'accounts' && acKind === 'customer' && !!document.getElementById('acq') && /^Accounts/.test(lit());
    cSub = 'sale'; render();
    return ok;`,
  ],
  [
    'KT: Evaluation and Ledger open from the account row; Receive is an outline button',
    `
    cSub = 'accounts'; acKind = 'customer'; acOpen = null; render(); await sleep(150);
    const row = [...document.querySelectorAll('#acl tr.acrow')].find((r) => r.textContent.includes('Ali Poultry'));
    const btn = (t) => [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === t);
    if (!btn('Evaluation') || !btn('Ledger') || !btn('Receive')) throw new Error('row buttons: ' + row.textContent);
    if (!btn('Receive').classList.contains('sec')) throw new Error('Receive is still a filled button');
    btn('Evaluation').click();
    for (let i = 0; i < 40 && !document.getElementById('evtiles'); i++) await sleep(50);
    if (cSub !== 'accounts') throw new Error('the button also opened the account page');
    const m = document.getElementById('modal');
    if (!document.getElementById('evtiles') || document.querySelectorAll('#evtiles .insight').length !== 10) throw new Error('evaluation tiles');
    if (!document.getElementById('evact').textContent || !document.getElementById('evpay').textContent) throw new Error('verdict chips');
    if (document.querySelectorAll('#evmonths tbody tr').length !== 12) throw new Error('12 months');
    if (!/Last payment/.test(m.innerText) || !/Advance|advance/.test(m.innerText)) throw new Error('evaluation text: ' + m.innerText.slice(0, 300));
    if (/cost|profit/i.test(m.innerText)) throw new Error('cost or profit on the counter');
    closeModal();
    btn('Ledger').click();
    for (let i = 0; i < 40 && !document.getElementById('plquick'); i++) await sleep(50);
    if (!document.getElementById('plf') || !document.getElementById('plt') || document.querySelectorAll('#plquick button').length !== 4) throw new Error('ledger dates');
    document.querySelector('#plquick button').click(); await sleep(300);
    const ok = document.getElementById('plf').value === today().slice(0, 8) + '01' && document.getElementById('plt').value === today();
    closeModal();
    // suppliers too
    acKind = 'supplier'; render(); await sleep(100);
    const srow = document.querySelector('#acl tr.acrow');
    const names = [...srow.querySelectorAll('button')].map((b) => b.textContent.trim()).join();
    cSub = 'sale'; acKind = 'customer'; render();
    return ok && names === 'Evaluation,Ledger,Pay';`,
  ],
  [
    'KT: one Orders screen saves an order or an invoice; supplier orders open from Stock',
    `
    const lit = () => [...document.querySelectorAll('.ctabs button.on')].map((b) => b.textContent.trim()).join();
    const tabs = () => [...document.querySelectorAll('.ctabs button')];
    cSub = 'sale'; bill = null; render(); await sleep(100);
    if (tabs().some((b) => /^Sale/.test(b.textContent.trim()))) throw new Error('KT bar still has Sale invoice');
    if (!/^Orders/.test(lit()) || document.getElementById('ordtabs')) throw new Error('orders screen: ' + lit());
    if (!document.getElementById('saveord') || !document.getElementById('openord')) throw new Error('no Save as order / waiting orders');
    if (document.getElementById('res').innerHTML) throw new Error('no suggested items at Khosa Traders');
    // no amount-received box and no change at Khosa Traders (the SELL step saved a Cash invoice as paid in full)
    if (document.getElementById('bp') || document.getElementById('bchg')) throw new Error('amount received / change still on the KT bill');
    const cashSale = appData.sales.filter((x) => x.business === 'khosa_traders' && x.mop === 'Cash').pop();
    if (!cashSale || cashSale.paid !== cashSale.total) throw new Error('KT cash invoice is not paid in full');
    // Credit first, chosen on a new bill, and only Credit / Bank / Cash
    const pay = [...document.querySelectorAll('#pay button')];
    if (pay.map((b) => b.lastChild.textContent).join() !== 'Credit,Bank,Cash') throw new Error('pay buttons: ' + pay.map((b) => b.textContent).join());
    if (bill.mop !== 'Credit' || !pay[0].classList.contains('on') || !pay[0].classList.contains('main')) throw new Error('Credit is not the default');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    if (bill.mop !== 'Cash') throw new Error('key 3 is not Cash');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    if (bill.mop !== 'Credit') throw new Error('key 1 is not Credit');
    const q = document.getElementById('q');
    q.value = 'TS2'; q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const sales = appData.sales.length;
    // no customer: it cannot be an order
    await saveBillAsOrder();
    if (appData.orders.length) throw new Error('order saved without a customer');
    const ali = appData.parties.find((p) => p.name === 'Ali Poultry');
    const bc = document.getElementById('bc'); bc.value = ali.id; bc.dispatchEvent(new Event('change'));
    await saveBillAsOrder(); await sleep(300);
    const o = appData.orders[appData.orders.length - 1];
    if (!o || o.status !== 'open' || o.partyId !== ali.id || appData.sales.length !== sales) throw new Error('order not noted, or a sale was posted');
    if (appData.parties.find((p) => p.id === ali.id).balance !== ali.balance) throw new Error('an order moved the balance');
    if (!/waiting \\(1\\)/.test(document.getElementById('openord').innerText)) throw new Error('waiting list: ' + document.getElementById('openord').innerText.slice(0, 80));
    // the order becomes the invoice on the same screen
    orderToBill(o.id); await sleep(150);
    if (cSub !== 'sale' || !bill || bill.orderId !== o.id || bill.lines.length !== 1) throw new Error('order not loaded into the invoice');
    await saveBill(); await sleep(300);
    if (appData.sales.length !== sales + 1 || appData.orders.find((x) => x.id === o.id).status === 'open') throw new Error('invoice from order');
    // orders to suppliers: from the Stock tab
    cSub = 'stock'; render(); await sleep(150);
    const b = document.getElementById('stkord');
    if (!b) throw new Error('no supplier-orders button on Stock');
    b.click(); await sleep(100);
    if (cSub !== 'orders' || ordKind !== 'purchase' || !/^Stock/.test(lit())) throw new Error('supplier orders: ' + cSub + '/' + ordKind + '/' + lit());
    // keys: F4 and F1 both open the Orders screen
    cSub = 'summary'; render();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true })); await sleep(100);
    const f4 = cSub === 'sale' && /^Orders/.test(lit());
    cSub = 'summary'; render();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', bubbles: true })); await sleep(100);
    const f1 = cSub === 'sale' && /^Orders/.test(lit());
    return f4 && f1;`,
  ],
  [
    'KT: tabs in the new order with a Reminders bell; alerts; ABC classes; customer is step 1',
    `
    cSub = 'sale'; bill = null; render(); await sleep(200);
    const names = [...document.querySelectorAll('.ctabs button')].map((b) => b.textContent.trim().replace(/F\\d+$/, '').replace(/\\d+$/, '').trim());
    if (names.join() !== 'Orders,Expense,Today,Accounts,Stock,Reminders') throw new Error('tabs: ' + names.join());
    if (!document.querySelector('.ctabs #bellN')) throw new Error('no bell on the Reminders tab');
    // customer first: above the search, no walk-in, + New stays, and an invoice needs one
    const cf = document.getElementById('custfirst'), q = document.getElementById('q');
    if (!cf || !(cf.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING)) throw new Error('customer is not above the product search');
    if (!cf.classList.contains('need') || !/New/.test(cf.textContent)) throw new Error('customer step');
    if ([...document.getElementById('bc').options].some((o) => /walk-in/i.test(o.text))) throw new Error('walk-in is still offered');
    await sleep(100);
    if (document.activeElement !== cf.querySelector('.combo input')) throw new Error('the cursor does not start on the customer');
    q.value = 'TS2'; q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const n = appData.sales.length; bill.mop = 'Cash'; await saveBill(); await sleep(200);
    if (appData.sales.length !== n) throw new Error('an invoice was saved without a customer');
    const ali = appData.parties.find((p) => p.name === 'Ali Poultry');
    const bc = document.getElementById('bc'); bc.value = ali.id; bc.dispatchEvent(new Event('change'));
    if (cf.classList.contains('need') || document.activeElement !== q || !/Ali Poultry/.test(document.getElementById('rcname').textContent)) throw new Error('after choosing the customer');
    bill = null;
    const txt = (id) => (document.getElementById(id) || { textContent: '<no #' + id + '>' }).textContent;
    // Reminders: Collections first (owner 2026-12-10); the full alert list is its last tab
    [...document.querySelectorAll('.ctabs button')].find((b) => /Reminders/.test(b.textContent)).click();
    for (let i = 0; i < 60 && !document.getElementById('colseg'); i++) await sleep(100);
    if (cSub !== 'reminders' || !document.getElementById('colseg')) throw new Error('collections did not load');
    const ctabs = [...document.querySelectorAll('#colseg button')].map((b) => b.textContent.replace(/\\s*\\d+$/, '').trim()).join();
    if (ctabs !== 'Today,This week,Promises,Clean-up,All alerts') throw new Error('collection tabs: ' + ctabs);
    if (!document.getElementById('bellN').hidden) throw new Error('the bell counts something with nothing promised: ' + txt('bellN'));
    // after a call: call back today → on Today and on the bell
    await followUpModal(ali.id);
    fuPick('dispute'); await saveFollowUp(); await sleep(150);
    if (!document.getElementById('fuout')) throw new Error('a dispute without a note was saved');
    fuPick('call_back'); document.getElementById('fu_next').value = today(); await saveFollowUp();
    for (let i = 0; i < 60 && !(alertsReady() && ktAlerts.collections.counts.today); i++) await sleep(100);
    if (!ktAlerts.collections.today.some((r) => r.party_id === ali.id && r.why === 'call_back')) throw new Error('call-back not on Today');
    if (txt('bellN') !== '1') throw new Error('bell: ' + txt('bellN'));
    if (!/call back today/.test(txt('collist'))) throw new Error('Today list');
    // a promise takes it off Today; the bill shows it when the customer is chosen
    await followUpModal(ali.id);
    if (!/Call back/.test(txt('modal'))) throw new Error('earlier notes');
    document.getElementById('fu_amt').value = '300'; document.getElementById('fu_date').value = addDays(today(), 5); await saveFollowUp();
    for (let i = 0; i < 60 && !(alertsReady() && ktAlerts.collections.counts.promisesOpen); i++) await sleep(100);
    if (ktAlerts.collections.counts.today !== 0 || !document.getElementById('bellN').hidden) throw new Error('promise did not clear the bell');
    document.querySelector('#colseg [data-k="promises"]').click();
    if (!/waiting/.test(txt('coltable'))) throw new Error('promise list: ' + txt('collist').slice(0, 300));
    cSub = 'sale'; bill = null; render(); await sleep(150);
    const bc2 = document.getElementById('bc'); bc2.value = ali.id; bc2.dispatchEvent(new Event('change'));
    if (!/promised 300 by/.test(txt('bcinfo'))) throw new Error('bill does not show the promise: ' + txt('bcinfo'));
    bill = null; colTab = 'all';
    [...document.querySelectorAll('.ctabs button')].find((b) => /Reminders/.test(b.textContent)).click();
    for (let i = 0; i < 60 && !document.getElementById('altiles'); i++) await sleep(100);
    if (!document.getElementById('altiles')) throw new Error('all alerts did not load');
    if (document.querySelectorAll('#altiles .insight').length !== 5 || !document.getElementById('alchips')) throw new Error('alert summary');
    // Ali Poultry owes 300 from the invoice above with no payment against it: flagged
    const chipEl = document.querySelector('#alchips [data-k]');
    if (!chipEl) throw new Error('no alert chips: ' + document.getElementById('alchips').textContent);
    const want = +chipEl.querySelector('b').textContent;
    chipEl.click();
    const rows = [...document.querySelectorAll('#altable tbody tr')];
    if (rows.length !== want || !rows.some((r) => /Ali Poultry/.test(r.textContent)) || rows[0].querySelectorAll('button').length < 2) throw new Error('alert rows: ' + rows.map((r) => r.textContent).join('|'));
    alKind = '';
    document.querySelector('#remseg [data-k="balance"]').click(); await sleep(100);
    if (!document.getElementById('reml') || document.getElementById('altiles')) throw new Error('balances part');
    remKT = 'collect'; colTab = 'today';
    // Accounts: ABC classes
    cSub = 'accounts'; acKind = 'customer'; acClass = ''; render(); await sleep(150);
    if ([...document.querySelectorAll('#abcstrip button')].map((b) => b.dataset.c).join() !== ',A,B,C') throw new Error('ABC strip');
    if (!document.querySelector('#acl thead th') || document.querySelector('#acl thead th').textContent !== 'Class') throw new Error('Class column');
    const all = document.querySelectorAll('#acl tr.acrow').length;
    document.querySelector('#abcstrip [data-c="A"]').click();
    const a = document.querySelectorAll('#acl tr.acrow').length;
    // a search looks in every class, and All brings the whole list back
    const out = appData.parties.find((p) => p.business === 'khosa_traders' && p.type === 'customer' && p.balance <= 0);
    acClass = 'A'; const qq = document.getElementById('acq'); qq.value = out.name; qq.dispatchEvent(new Event('input'));
    const found = [...document.querySelectorAll('#acl tr.acrow')].some((r) => r.textContent.includes(out.name));
    qq.value = ''; qq.dispatchEvent(new Event('input'));
    document.querySelector('#abcstrip [data-c=""]').click();
    const back = document.querySelectorAll('#acl tr.acrow').length === all && acClass === '';
    acSearch = ''; acClass = ''; cSub = 'sale'; render();
    if (!found) throw new Error('a name outside class A is not found while A is selected');
    return a <= all && back;`,
  ],
  [
    'PM customer, pet and OPD with a due date',
    `
    await window.db.unlock('1234'); await window.db.setCounterBusiness('pets_medic'); await window.db.lock(); await refresh();
    const id = (await window.db.saveParty({ type: 'customer', business: 'pets_medic', name: 'Sara Khan', phone: '03001112223' })).data;
    await window.db.savePet({ party_id: id, name: 'Bruno', species: 'Dog' }); await refresh();
    cSub = 'opd'; visit = null; render();
    const cu = document.getElementById('ocu'); cu.value = id; cu.dispatchEvent(new Event('change'));
    const pp = document.getElementById('opp'); pp.value = appData.pets[0].id; pp.dispatchEvent(new Event('change'));
    const nd = document.getElementById('ond'); nd.value = addDays(today(), 3); nd.dispatchEvent(new Event('change'));
    visit.mop = 'Credit'; await saveVisit();
    const o = appData.opd[appData.opd.length - 1]; return o.petId === appData.pets[0].id && o.nextDue === addDays(today(), 3);`,
  ],
  [
    'reminders list the pet and the balance',
    `
    cSub = 'reminders'; remTab = 'pet'; render(); const a = document.getElementById('reml').innerText;
    remTab = 'balance'; render(); const b = document.getElementById('reml').innerText;
    return a.includes('Bruno') && b.includes('Sara Khan');`,
  ],
  [
    'reminder message is filled in',
    `
    reminderModal('balance', appData.parties.find(p => p.name === 'Sara Khan').id);
    const t = document.getElementById('rm_text').value; closeModal(); return t.includes('Sara Khan') && t.includes('500');`,
  ],
  [
    'bank recovery needs the reference',
    `
    cSub = 'recovery'; render();
    for (let i = 0; i < 40 && !document.getElementById('ra'); i++) await sleep(50);
    const sara = appData.parties.find(p => p.name === 'Sara Khan');
    document.getElementById('rc').value = sara.id; rcBal(); document.getElementById('ra').value = 300;
    const m = document.getElementById('rm'); m.value = 'Bank'; m.dispatchEvent(new Event('change'));
    if (!document.getElementById('rbr')) throw new Error('no reference box');
    const had = appData.payments.length; await saveRecovery(); if (appData.payments.length !== had) throw new Error('saved without a reference');
    document.getElementById('rbr').value = 'TID 5551'; document.getElementById('rba').value = 'HBL';
    await saveRecovery(); await sleep(200);
    const p = appData.payments[appData.payments.length - 1];
    for (let i = 0; i < 40 && !document.querySelector('#rstmt .pconly')?.shadowRoot; i++) await sleep(50);
    if (!document.querySelector('#rstmt .pconly')?.shadowRoot?.querySelector('.doc-big')) throw new Error('no customer statement');
    return p.bankRef === 'TID 5551' && p.bankAccount === 'HBL' && party(sara.id).balance === 200 && !saving;`,
  ],
  [
    'day close at the counter',
    `
    cSub = 'summary'; render();
    if (!document.querySelector('.msplit')) throw new Error('no money split');
    await window.db.cashCount({ counts: { Cash: 1000 } }); await refresh(); render();
    await daySummaryModal(today());
    const doc = document.getElementById('dsDoc')?.shadowRoot;
    const ok = !!doc && /Count against the books/.test(doc.textContent);
    closeModal(); return ok;`,
  ],
  [
    'owner login',
    `toggleMode(); document.getElementById('pin').value = '1234'; await tryPin(); if (oTab !== 'OwnerReport') throw new Error('admin opens on Reports'); openOwnerPage('Staff'); const h = document.querySelector('#view .help'); if (!h || h.offsetParent) throw new Error('help texts start hidden'); document.getElementById('helpBtn').click(); if (!h.offsetParent) throw new Error('? shows them'); document.getElementById('helpBtn').click(); if (h.offsetParent) throw new Error('? hides them'); openOwnerPage('DayBook'); return mode === 'office';`,
  ],
  [
    'every report opens',
    `
    oTab = 'Reports'; let n = 0;
    for (const g of REPORT_GROUPS) for (const t of g[2]) { if (t[2] && t[2] !== bizF) continue; rTab = t[0]; render(); n++; await sleep(200);
      if (rTab !== t[0] || !document.getElementById('rb').innerHTML.trim()) throw new Error('report ' + t[0]); }
    return n === 16;`, // By company, Bank receipts and Supplier payment plan removed (2026-12-24); + Find sales; no Vouchers (2026-12-23); + List and ledgers (2026-12-23); + Account alerts beside money owed (2026-12-08); cash book, monthly trend and T.P.M moved into other pages (2026-12-06); + Customer history (2026-12-07)
  ],
  [
    'every stock tab opens',
    `
    oTab = 'Stock'; render(); await sleep(200);
    let n = 0;
    for (const g of [...document.querySelectorAll('#skg button')].map((b) => b.dataset.g)) {
      // onclick() itself: a synthetic click has no position, and the row's scroll arrow takes clicks at its edge
      document.querySelector('#skg button[data-g="' + g + '"]').onclick(); await sleep(200);
      const pills = [...document.querySelectorAll('#skt button')];
      if (pills.length > 4) throw new Error('too many tabs in ' + g);
      for (const b of pills) { b.click(); n++; await sleep(150); }
      if (!document.getElementById('skb').innerHTML.trim()) throw new Error('empty ' + g);
    }
    skTab = 'in';
    return document.querySelectorAll('#skg button').length === 5 && n === 13;`, // Products, Stock in (3), Stock out (4), Count (2), Reports (3) (2026-12-24)
  ],
  [
    'shower: its markup in Settings, the type on the product form (Pets Medic only)',
    `
    const g = (x) => document.getElementById(x), was = bizF;
    pickScope('pets_medic'); sTab = 'shop'; openOwnerPage('Settings'); await sleep(300);
    if (g('smk3').value !== '25' || g('smk3').closest('.fld').hidden) throw new Error('markup box');
    editProduct(0); await sleep(100);
    g('fkind').value = 'shower'; g('fkind').onchange(); g('fr').value = 1000; g('fr').oninput();
    if (!/25%.*1,000.*250/.test(g('fkindhint').textContent) || g('foq').offsetParent) throw new Error('hint ' + g('fkindhint').textContent);
    g('fb').value = 'khosa_traders'; g('fb').onchange();
    if (g('fkind').value !== 'service' || g('fkind').options.length !== 2) throw new Error('Khosa Traders has no shower');
    closeModal(); pickScope('khosa_traders'); await sleep(200);
    if (!g('smk3').closest('.fld').hidden) throw new Error('hidden for Khosa Traders');
    pickScope(was); return true;`,
  ],
  [
    'products page: add, edit, delete; a used product is removed and can be put back',
    `
    const click = async (text) => { const b = [...document.querySelectorAll('#modal button')]; const hit = b.find((x) => x.textContent.trim().startsWith(text)); if (!hit) throw new Error('no ' + text + ' in: ' + b.map((x) => x.textContent.trim()).join('|')); hit.click(); await sleep(500); };
    const row = (name) => [...document.querySelectorAll('#prtable tbody tr')].find((r) => r.textContent.includes(name));
    const stub = window.askConfirm; window.askConfirm = __ask.askConfirm; // the real question
    openOwnerPage('Products', ''); await sleep(200);
    for (const [name, stock] of [['Delete me', 0], ['Used item', 4]]) {
      document.getElementById('prnew').click(); document.getElementById('fn').value = name;
      document.getElementById('fr').value = 100; document.getElementById('foq').value = stock;
      await click('Save');
      if (!row(name)) throw new Error('not added: ' + name);
    }
    row('Used item').querySelector('.umedit').click(); document.getElementById('fr').value = 130; await click('Update');
    if (!/130/.test(row('Used item').querySelector('[data-l=Price]').textContent)) throw new Error('price not updated');
    const id = appData.products.find((p) => p.name === 'Delete me').id;
    row('Delete me').querySelector('.umdel').click(); await sleep(100); await click('Delete');
    if (row('Delete me') || appData.products.some((p) => p.id === id)) throw new Error('unused product not erased');
    row('Used item').querySelector('.umdel').click(); await sleep(100); await click('Delete');
    const kept = appData.products.find((p) => p.name === 'Used item');
    if (row('Used item') || !kept || kept.active || kept.qty !== 4) throw new Error('used product not kept in the books');
    window.askConfirm = stub;
    document.getElementById('prremoved').click(); await sleep(200);
    row('Used item').querySelector('.umedit').click(); await sleep(500);
    return appData.products.find((p) => p.name === 'Used item').active && !prRemoved && !!row('Used item');`,
  ],
  [
    'products: add a new category in the form, no company or cost box, own fields, filters and sorting',
    `
    const g = (id) => document.getElementById(id);
    const names = () => [...document.querySelectorAll('#prtable tbody td:first-child')].map((c) => c.textContent.trim().split(' no stock')[0]);
    openOwnerPage('Products', ''); prView = 'fields'; render(); await sleep(150);
    g('pfadd').click(); g('pf_name').value = 'Flavour'; g('pf_type').value = 'list'; fieldTypeChanged(); g('pf_options').value = 'Beef\\nFish';
    g('pfform').requestSubmit(); await sleep(600);
    if (!/Flavour/.test(g('pftable').textContent)) throw new Error('field not added');
    prView = 'list'; render(); await sleep(150);
    const pick = (id, text) => { g(id + '_s').value = '+new'; g(id + '_s').dispatchEvent(new Event('change')); if (g(id).hidden) throw new Error('no box for ' + id); g(id).value = text; };
    for (const [name, co, fl, price] of [['ZZ treat', 'Zeta Foods', 'Fish', 900], ['ZZ chew', 'zeta foods', 'Beef', 1000]]) {
      editProduct(); g('fn').value = name; if (g('fco') || g('foc')) throw new Error('company / cost still on the form'); pick('fca', co.startsWith('Z') ? 'ZZ snacks' : 'zz SNACKS'); g('own_0').value = fl; g('fr').value = price;
      await saveProduct(0); await sleep(300);
    }
    if (appData.products.filter((p) => p.category === 'ZZ snacks').length !== 2) throw new Error('category not matched to the one already there');
    for (const p of appData.products.filter((p) => p.category === 'ZZ snacks')) await call('saveProduct', productPayload(p, { company: 'Zeta Foods' }));
    await refresh(); render();
    const filter = (f, v) => { const s = document.querySelector('#prfilters select[data-f="' + f + '"]'); s.value = v; s.dispatchEvent(new Event('change')); };
    if (document.querySelector('#prfilters [data-f="company"], #prtable [data-k="company"]')) throw new Error('company still in the list');
    filter('category', 'ZZ snacks');
    if (names().join() !== 'ZZ chew,ZZ treat') throw new Error('category filter: ' + names());
    const head = (k) => document.querySelector('#prtable .thsort[data-k="' + k + '"]').click();
    head('price'); if (names().join() !== 'ZZ treat,ZZ chew') throw new Error('sort up: ' + names());
    head('price'); if (names().join() !== 'ZZ chew,ZZ treat') throw new Error('sort down: ' + names());
    filter('x:flavour', 'Fish'); if (names().join() !== 'ZZ treat') throw new Error('own field filter: ' + names());
    g('prclear').click(); await sleep(150); head('name'); if (prSort.dir < 0) head('name');
    const p = appData.products.find((x) => x.name === 'ZZ treat'); editProduct(p.id);
    if (g('fca_s').value !== 'ZZ snacks' || g('own_0').value !== 'Fish') throw new Error('edit form not filled');
    await saveProduct(p.id); await sleep(300); if (prod(p.id).company !== 'Zeta Foods') throw new Error('an edit lost the company');
    closeModal();
    // own fields are columns of the price sheet too
    await call('saveProductField', { name: 'Net weight', type: 'number' }); await call('saveProductField', { name: 'Best before', type: 'date' }); await refresh();
    prView = 'sheet'; psEdits = {}; render(); await sleep(200);
    const at = (f) => document.querySelector('#psGrid [data-id="' + p.id + '"][data-f="x:' + f + '"]');
    const paste = (cell, text) => { const d = new DataTransfer(); d.setData('text', text); const ev = new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }); cell.dispatchEvent(ev); };
    paste(at('flavour'), 'beef\\t2.5\\t31/01/2027');
    if (at('flavour').value !== 'Beef' || at('best_before').value !== '2027-01-31') throw new Error('paste: ' + at('flavour').value + ' ' + at('best_before').value);
    paste(at('flavour'), 'Mango\\t2.5');
    if (at('flavour').value !== 'Beef') throw new Error('a wrong choice wiped the cell');
    if (!at('flavour').closest('td').classList.contains('chg')) throw new Error('own cell not marked');
    await psSave(); await sleep(300);
    const x = prod(p.id).extra;
    if (x.flavour !== 'Beef' || x.net_weight !== 2.5 || x.best_before !== '2027-01-31') throw new Error('sheet saved ' + JSON.stringify(x));
    at('net_weight').value = ''; at('net_weight').dispatchEvent(new Event('input', { bubbles: true })); await psSave(); await sleep(300);
    const y = prod(p.id).extra;
    if ('net_weight' in y || y.flavour !== 'Beef') throw new Error('clearing one cell: ' + JSON.stringify(y));
    prView = 'list';
    for (const k of ['net_weight', 'best_before']) await call('deleteProductField', k);
    await call('deleteProductField', 'flavour'); await refresh(); render();
    return names().length > 2 && !appData.productFields.length;`,
  ],
  [
    'customers and suppliers: add, edit, delete, put back; one with a balance cannot be deleted',
    `
    const g = (id) => document.getElementById(id);
    const row = (n) => [...document.querySelectorAll('#pttable tbody tr')].find((r) => r.cells[0].textContent.includes(n));
    const btn = (n, label) => [...row(n).querySelectorAll('button')].find((b) => b.textContent.trim() === label).click();
    const own = window.askConfirm; window.askConfirm = async () => true;
    const was = bizF; bizF = 'pets_medic'; ptSub = 'customer'; ptSearch = ''; openOwnerPage('Parties', ''); await sleep(200);
    const add = async (name, phone, open) => { g('ptnew').click(); g('pf_name').value = name; g('pf_phone').value = phone; if (open) g('pf_open').value = open; await saveProfile(); await sleep(300); };
    await add('ZZ Fresh', '03001234567');
    if (!row('ZZ Fresh')) throw new Error('not added');
    btn('ZZ Fresh', 'Edit'); g('pf_addr').value = 'Block 9'; await saveProfile(); await sleep(300);
    if (!/Block 9/.test(row('ZZ Fresh').textContent)) throw new Error('edit not saved');
    btn('ZZ Fresh', 'Delete'); await sleep(500);
    if (row('ZZ Fresh') || appData.parties.some((p) => p.name === 'ZZ Fresh')) throw new Error('an unused account is erased');
    document.querySelector('#pt [data-t="supplier"]').click(); await sleep(100);
    await add('ZZ Vendor', '03007654321');
    const v = appData.parties.find((p) => p.name === 'ZZ Vendor');
    if (v.type !== 'supplier') throw new Error('type');
    const pay = async (amount) => window.db.post('payment', { party_id: v.id, direction: 'out', amount, payment_method: 'Cash', business: 'pets_medic' });
    const paid = await pay(500); if (!paid.ok) throw new Error(paid.error); await refresh(); render();
    btn('ZZ Vendor', 'Delete'); await sleep(500);
    if (!row('ZZ Vendor')) throw new Error('deleted with a balance');
    const last = appData.payments.filter((x) => x.partyId === v.id).pop();
    const back = await window.db.reverse('payments', last.id, 'test'); if (!back.ok) throw new Error(back.error); await refresh(); render();
    btn('ZZ Vendor', 'Delete'); await sleep(500);
    if (row('ZZ Vendor') || !appData.parties.some((p) => p.id === v.id && !p.active)) throw new Error('a used account is switched off');
    g('ptremoved').click(); btn('ZZ Vendor', 'Put back'); await sleep(500);
    ptRemoved = false; render();
    const ok = !!row('ZZ Vendor') && party(v.id).phone === '03007654321';
    window.askConfirm = own; ptSub = 'customer'; bizF = was; oTab = 'DayBook'; render(); await sleep(200);
    return ok;`,
  ],
  [
    'every office tab opens',
    `
    for (const t of OTABS) { oTab = t; render(); await sleep(300); }
    return true;`,
  ],
  [
    'owner report: old Retail Plus block is there, empty without history, drawn when the report carries it',
    `
    oTab = 'OwnerReport'; render();
    for (let i = 0; i < 80 && !document.getElementById('orKpis'); i++) await sleep(100);
    const box = () => document.getElementById('orOld');
    if (!box() || box().innerHTML.trim() !== '') throw new Error('no history here: the block must be empty');
    const t = { from: orData.cur.from, to: orData.cur.to, sales: 6100, salesBills: 4, recovered: 2500, grossProfit: 1500, expenses: 100, netProfit: 1400, supplierPaid: 900, whole: true };
    orData.old = { cutoff: orData.cur.to, cur: t, prev: null };
    orRender();
    const txt = box().innerText;
    if (!/From the old Retail Plus books/.test(txt) || !/4 bill/.test(txt) || document.querySelectorAll('#orOldK .or-kpi').length !== 6) throw new Error('old block: ' + txt.slice(0, 200));
    if (!(box().compareDocumentPosition(document.getElementById('orKpis')) & Node.DOCUMENT_POSITION_FOLLOWING)) throw new Error('a wholly old period shows Retail Plus first');
    if (!/nothing is posted/.test(document.getElementById('orOldNote').textContent)) throw new Error('note');
    orData.old = null; orRender();
    const ok = box().innerHTML.trim() === '';
    oTab = 'DayBook'; render(); await sleep(300);
    return ok;`,
  ],
  [
    'admin menu: six pages for the business shown, then Branches & group; moved pages live inside them',
    `
    if (mode !== 'office') throw new Error('not in admin');
    const was = bizF;
    bizF = 'khosa_traders'; oTab = 'DayBook'; dbView = 'day'; render(); await sleep(500);
    const zb = document.getElementById('zoneBiz'), za = document.getElementById('zoneAll');
    if (!zb || !za || document.querySelector('#side [data-k]')) throw new Error('menu zones');
    const names = (z) => [...z.querySelectorAll('.sgrp button')].map((b) => b.querySelector('span').textContent).join();
    if (names(zb) !== 'User management,Customers & suppliers,Staff & salaries,Owner report,Day book,Sales & insights,Stock management,Financial statements,Settings') throw new Error('business zone: ' + names(zb));
    if (names(za) !== 'User management,Customers & suppliers,Staff & salaries') throw new Error('group zone: ' + names(za));
    if (names(document.getElementById('zoneAllEnd')) !== 'Settings') throw new Error('last zone: Khosa Traders has no branches');
    if (document.getElementById('scopeSel').value !== 'khosa_traders') throw new Error('the choice at the top');
    const on = () => (document.querySelector('#side .sgrp button.on span') || {}).textContent;
    // Day book holds day-end, vouchers and exceptions
    const dv = [...document.querySelectorAll('#dbseg button')].map((b) => b.textContent).join();
    if (dv !== 'Every entry,Cash book,Day-end,Exceptions') throw new Error('day book views: ' + dv);
    for (const k of ['dayend', 'exc']) { dbView = k; render(); await sleep(400); if (!document.getElementById('dbr').textContent.trim()) throw new Error('empty ' + k); }
    openOwnerPage('Reports', 'daily'); await sleep(300);
    if (oTab !== 'DayBook' || dbView !== 'dayend' || on() !== 'Day book') throw new Error('old day-end link');
    dbView = 'day';
    // Sales & insights holds money owed, account alerts, bank receipts
    openOwnerPage('Reports', 'sales'); await sleep(400);
    const pills = [...document.querySelectorAll('#rt button')].map((b) => b.textContent).join();
    const subj = [...document.querySelectorAll('#rg button')].map((b) => b.textContent).join();
    if (subj !== 'Sales,Customers,Suppliers' || !/^Insights & forecast,Find sales,Sales list$/.test(pills)) throw new Error('sales subjects: ' + subj + ' / ' + pills);
    colTab = 'all'; openOwnerPage('Alerts', '');
    for (let i = 0; i < 60 && !document.getElementById('altiles'); i++) await sleep(100);
    if (oTab !== 'Reports' || rTab !== 'alerts' || on() !== 'Sales & insights' || !document.getElementById('altiles') || !document.getElementById('colseg')) throw new Error('collections inside Sales & insights');
    colTab = 'today';
    if (ktAlertsFor !== 'khosa_traders' || /Receive|Make invoice/.test(document.getElementById('allist').textContent)) throw new Error('alerts rows');
    openOwnerPage('Reports', 'owed'); await sleep(300);
    if (rTab !== 'custhist' || on() !== 'Sales & insights') throw new Error('old money-owed link');
    // Products is the first tab of Stock management (2026-12-15: no menu line of its own)
    openOwnerPage('Products', ''); await sleep(400);
    if (oTab !== 'Stock' || skTab !== 'products' || on() !== 'Stock management' || !document.getElementById('ptb')) throw new Error('products page');
    prView = 'sheet'; render(); await sleep(400); prView = 'list'; skTab = 'in';
    // User management is a dropdown holding customers & suppliers and staff & salaries
    const menu = () => document.querySelector('#side .navmenu'), sub = () => document.querySelector('#side .navsub');
    navMenuOpen = null; render(); await sleep(300); // as after signing in
    if (!sub().hidden) throw new Error('dropdown should start closed');
    menu().click(); if (sub().hidden || oTab !== 'Stock') throw new Error('dropdown did not open');
    sub().querySelector('button').click(); await sleep(400);
    if (oTab !== 'Parties' || on() !== 'Customers & suppliers' || sub().hidden || !document.getElementById('ptnew')) throw new Error('customers page');
    openOwnerPage('Staff', ''); await sleep(300);
    if (on() !== 'Staff & salaries' || !document.getElementById('stseg')) throw new Error('staff page');
    menu().click(); if (!sub().hidden || !menu().classList.contains('has')) throw new Error('dropdown did not close');
    if (SETTINGS_TABS.some((x) => ['parties', 'staff'].includes(x[0]))) throw new Error('still in settings');
    // "Needs you today" on Day book
    openOwnerPage('DayBook', ''); dbView = 'day'; render();
    for (let i = 0; i < 80 && !document.querySelector('#ntd .ntd'); i++) await sleep(100);
    if (!document.querySelector('#ntd .ntd')) throw new Error('needs-you-today strip');
    if (document.querySelectorAll('#ntd .ntdrow').length > 3 && !ntdAll) throw new Error('strip shows three until asked for all');
    // one search box for the whole admin
    const gs = document.getElementById('gsearch');
    if (!gs) throw new Error('search box');
    const cust = appData.parties.find((p) => p.type !== 'supplier');
    gs.value = cust.name.slice(0, 5); gsDraw();
    if (!document.querySelector('#gsres .gsrow') || !document.getElementById('gsres').textContent.includes(cust.name)) throw new Error('search finds a customer');
    const prod = appData.products[0];
    if (!adminSearch(prod.name.slice(0, 4)).some((x) => x.open && x.open.product === prod.id)) throw new Error('search finds a product');
    const sale = appData.sales.find((x) => !x.table || x.table === 'sales');
    const hit = adminSearch('#' + sale.id).find((x) => x.open && x.open.rec && x.open.rec[0] === 'sales');
    if (!hit) throw new Error('search finds a bill by number');
    gs.value = '#' + sale.id; gsDraw();
    document.querySelector('#gsres .gsrow').click(); await sleep(700);
    if (document.getElementById('gsres') || !document.getElementById('xp').classList.contains('on')) throw new Error('search opens the record');
    if (!document.getElementById('xp').textContent.includes(sale.no)) throw new Error('the record shows its number');
    xpClose();
    if (adminSearch(sale.no)[0]?.title !== sale.no && !adminSearch(sale.no)[0]?.title.startsWith(sale.no)) throw new Error('search finds the full number');
    if (adminSearch('zzzzqq').length) throw new Error('search: nothing for nonsense');
    // the owner's own rules for alerts and classes
    oTab = 'Settings'; sTab = 'shop'; render(); await sleep(400);
    if (!document.getElementById('rulescard') || document.getElementById('rule_abcA').value !== '80') throw new Error('rules card');
    document.getElementById('rule_abcA').value = '70'; await saveRules(); await sleep(300);
    if (appData.settings.accountRules.abcA !== 70 || !/70%/.test(ABC_TIP.A)) throw new Error('rules saved');
    await saveRules(true); await sleep(300);
    if (appData.settings.accountRules.abcA !== 80) throw new Error('rules reset');
    // one period bar on every report: quick periods, remembered from report to report
    oTab = 'Reports'; rTab = 'sales'; render(); await sleep(400);
    const bar = document.querySelector('#rb .pbar');
    if (!bar || bar.querySelectorAll('.pquick button').length !== 7 || !bar.querySelector('.pquick button.on')) throw new Error('period bar on Sales');
    bar.querySelector('.pquick button[data-q="last"]').click(); await sleep(300);
    const lm = pbDates('last');
    if (document.getElementById('sf').value !== lm.from || document.getElementById('st').value !== lm.to || !bar.querySelector('button[data-q="last"]').classList.contains('on')) throw new Error('quick period sets the dates');
    rTab = 'pl'; render(); await sleep(500);
    if (document.getElementById('pf').value !== lm.from || document.getElementById('pt').value !== lm.to) throw new Error('the period is remembered on the next report');
    document.querySelector('#rb .pquick button[data-q="month"]').click(); await sleep(300);
    if (PBAR.from !== monthStart() || !document.querySelector('#rb .exp')) throw new Error('back to this month, Excel/PDF on the report');
    for (const k of ['pl', 'cashflow', 'sales']) { rTab = k; render(); await sleep(400); if (document.querySelectorAll('#rb .pbar .pquick').length !== 1) throw new Error('same bar on ' + k); }
    for (const k of ['tb', 'stockval']) { rTab = k; render(); await sleep(400); if (!document.querySelector('#rb .pbar.day')) throw new Error('one-day bar on ' + k); }
    oTab = 'DayBook'; dbView = 'dayend'; render(); await sleep(500);
    const de = document.getElementById('de');
    if (!document.querySelector('#dbr .pbar.day') || de.value !== today()) throw new Error('one-day bar on Day-end');
    document.querySelector('#dbr .pbar.day button').click(); await sleep(400);
    if (document.getElementById('de').value !== addDays(today(), -1)) throw new Error('Day before');
    dbView = 'day'; PBAR = null; rTab = 'insights';
    // one business selector: the owner report and Stock in follow the menu
    openOwnerPage('OwnerReport', ''); for (let i = 0; i < 80 && !document.getElementById('orKpis'); i++) await sleep(100);
    if (orBiz !== 'khosa_traders' || [...document.querySelectorAll('#orPage .or-lab')].some((x) => x.textContent === 'Show')) throw new Error('owner report follows the menu');
    oTab = 'Stock'; skTab = 'in'; render(); await sleep(400);
    if (document.getElementById('pbiz') || document.getElementById('pbizn').textContent !== 'Khosa Traders') throw new Error('stock in follows the menu');
    // Khosa Traders has no branches (owner, 2026-12-19): no branch choice anywhere
    skTab = 'outlist'; render(); await sleep(300);
    if (document.querySelector('#skt [data-s="send"]') || document.querySelector('.smvk [data-k="branch"]')) throw new Error('send to branch at Khosa Traders');
    const gone = (id, where) => { const n = document.getElementById(id); if (n && n.offsetParent) throw new Error('branch choice in ' + where); };
    openOwnerPage('OwnerReport', ''); for (let i = 0; i < 80 && !document.getElementById('orKpis'); i++) await sleep(100);
    if (/branch/i.test(document.querySelector('.or-head').textContent)) throw new Error('branch words in the report header');
    oTab = 'DayBook'; dbView = 'day'; render(); await sleep(400); gone('dbBranch', 'the day book');
    // the owner's drop-down: all businesses, each one, and the branches of The Pets Medic only
    if ([...document.getElementById('scopeSel').options].map((o) => o.value).join() !== ',khosa_traders,pets_medic,ST,QR,BH') throw new Error('choices ' + [...document.getElementById('scopeSel').options].map((o) => o.value));
    dbView = 'dayend'; render(); await sleep(400); gone('deBr', 'day-end'); dbView = 'day';
    oTab = 'Reports'; rTab = 'expmonth'; render(); await sleep(400); gone('exb', 'expenses by month'); rTab = 'insights';
    oTab = 'Group'; render(); await sleep(200); if (oTab === 'Group') throw new Error('Branches & group opened for Khosa Traders');
    const pick = document.getElementById('scopeSel'); pick.value = 'pets_medic'; pick.onchange(); await sleep(200);
    if (names(document.getElementById('zoneAllEnd')) !== 'Branches & group,Settings') throw new Error('the clinics keep their branch page');
    // The branch list and registration follow the selected business.
    openOwnerPage('Group', ''); grpTab = 'branches'; render();
    for (let i = 0; i < 80 && !document.getElementById('grptiles'); i++) await sleep(100);
    if (!document.getElementById('grptiles')) throw new Error('group page did not load');
    if (document.getElementById('obiz').textContent !== bizName('pets_medic') || document.getElementById('zoneBiz').classList.contains('dim')) throw new Error('group header');
    const branchNames = () => [...document.querySelectorAll('.brfiles .brfile b')].map((n) => n.textContent);
    document.getElementById('addBranchBtn').click();
    const form = document.getElementById('addBranchForm');
    if (form.dataset.business !== 'pets_medic') throw new Error('form business');
    form.elements.name.value = 'North Depot';
    form.elements.code.value = 'AH-39899';
    if (!form.checkValidity()) throw new Error('hyphenated branch code rejected by the form');
    form.requestSubmit();
    for (let i = 0; i < 60 && !branchNames().includes('North Depot'); i++) await sleep(100);
    if (!branchNames().includes('North Depot')) throw new Error('new branch missing');
    if (appData.meta.branches.find((b) => b.name === 'North Depot')?.code !== 'AH-39899') throw new Error('branch code changed on save');
    document.querySelector('.brfile[aria-label="Edit North Depot"]').click();
    const edit = document.getElementById('editBranchForm');
    if (edit.elements.name.value !== 'North Depot' || edit.elements.code.value !== 'AH-39899') throw new Error('editor values');
    edit.elements.name.value = 'Updated Depot';
    edit.elements.code.value = 'AH-42';
    edit.requestSubmit();
    for (let i = 0; i < 60 && !branchNames().includes('Updated Depot'); i++) await sleep(100);
    if (!branchNames().includes('Updated Depot')) throw new Error('updated branch missing');
    document.querySelector('.brfile[aria-label="Edit Updated Depot"]').click();
    const deleting = document.getElementById('editBranchForm');
    deleting.querySelector('.branch-delete').click();
    const confirmation = deleting.querySelector('[data-delete-confirm]');
    if (confirmation.hidden) throw new Error('delete confirmation missing');
    confirmation.querySelector('[data-keep-branch]').click();
    if (!confirmation.hidden || !branchNames().includes('Updated Depot')) throw new Error('keep branch');
    deleting.querySelector('.branch-delete').click();
    confirmation.querySelector('.branch-delete-action').click();
    for (let i = 0; i < 60 && branchNames().includes('Updated Depot'); i++) await sleep(100);
    if (branchNames().includes('Updated Depot')) throw new Error('deleted branch still listed');
    for (let i = 0; i < 60 && !document.getElementById('grptiles'); i++) await sleep(100);
    if (oTab !== 'Group' || branchPageBusiness !== 'pets_medic' || branchNames().join('|') !== 'Satellite Town|Queens Road|Bhalwal') throw new Error('Pets Medic branch list: ' + branchNames());
    document.querySelector('.brfile[aria-label="Edit Satellite Town"]').click();
    if (!document.getElementById('branchCode').readOnly || document.querySelector('#editBranchForm .branch-delete')) throw new Error('current branch protection');
    closeModal();
    if (document.querySelectorAll('#grptiles .grptile').length !== 6 || !/of 3/.test(document.querySelector('#grptiles .grptile .v').textContent)) throw new Error('group tiles');
    if (!document.querySelector('.brfiles') || !/has not sent a report yet/.test(document.querySelector('.brinsights').textContent)) throw new Error('missing branch reports are named');
    if (!document.querySelector('.brcards .brcard') && !document.getElementById('grpempty')) throw new Error('branch cards or the empty note');
    // cashier shifts: a card per person, a click opens the shift
    document.querySelector('#grpseg button[data-k="shifts"]').click();
    const shiftCard = async () => { for (let i = 0; i < 60 && !document.querySelector('#shout .shcard, #shout .empty'); i++) await sleep(100); return document.querySelector('.shcard:not(.off)'); };
    if (await shiftCard()) {
      document.querySelector('.shcard:not(.off)').click();
      for (let i = 0; i < 60 && !document.getElementById('shfigs'); i++) await sleep(100);
      const total = [...document.querySelectorAll('#shfigs .kpi')].map((k) => k.textContent).join('|');
      if (!document.getElementById('shfigs') || !/Returns/.test(total) || !/Online received/.test(total) || !/Cash to hand over/.test(total)) throw new Error('shift panel ' + total);
      if (document.getElementById('shfull')) {
        document.getElementById('shfull').click();
        if (!document.querySelector('#modal.full #spt tbody tr')) throw new Error('full-screen products');
        document.querySelector('#spt button').click();
        if (!document.querySelector('.spbills td > div')) throw new Error('bills of a product');
        document.getElementById('spq').value = 'zzzz'; document.getElementById('spq').oninput();
        if (!document.querySelector('#splist .empty')) throw new Error('product search');
      }
      closeModal();
    } else if (!document.getElementById('shout').textContent.trim()) throw new Error('human resources is blank');
    // with Khosa Traders: side by side, read only
    document.querySelector('#grpseg button[data-k="all"]').click();
    for (let i = 0; i < 60 && !document.getElementById('cmbtable'); i++) await sleep(100);
    const head = [...document.querySelectorAll('#cmbtable thead th')].map((t) => t.textContent).join('|');
    if (head !== '|The Pets Medic|Khosa Traders|Together') throw new Error('columns: ' + head);
    const row = [...document.querySelectorAll('#cmbtable tbody tr')].find((r) => /Customers owe us/.test(r.textContent));
    const n = [...row.querySelectorAll('td.n')].map((c) => +c.textContent.replace(/[^0-9.-]/g, ''));
    if (Math.abs(n[0] + n[1] - n[2]) > 1 || n[2] <= 0) throw new Error('receivables do not add up: ' + n.join());
    const files = [], keep = saveFile;
    try {
      saveFile = (n, b) => files.push([n, b]);
      for (const b of document.querySelectorAll('.exp button[onclick*="All businesses"]')) b.click();
    } finally { saveFile = keep; }
    if (files.length !== 2) throw Error('side by side: Excel and PDF, got ' + files.map((f) => f[0]));
    if (!/PETS MEDIC & KHOSA TRADERS/.test(XLSX.read(files[0][1], { type: 'array' }).Sheets['All businesses'].A1.v)) throw Error('heading');
    if (!(await files[1][1].text()).includes('/Encrypt')) throw Error('the PDF must be locked');
    document.querySelector('#cmbcards button[data-k="pets_medic"]').click(); await sleep(500);
    const ok = bizF === 'pets_medic' && oTab === 'DayBook' && document.getElementById('scopeSel').value === 'pets_medic';
    grpTab = 'branches'; bizF = was; oTab = 'DayBook'; render(); await sleep(300);
    return ok;`,
  ],
  [
    'settings cards',
    `
    oTab = 'Settings'; let h = '';
    for (const [k] of SETTINGS_TABS) { sTab = k; render(); await sleep(800); h += [...document.querySelectorAll('.card h3')].map(x => x.textContent).join('|') + '|'; }
    sTab = 'shop';
    for (const want of ['This screen works as', 'Online sync', 'Backups', window.PM_WEB ? 'App version' : 'Update the app', 'Reminder messages', 'Retail Plus history', 'Closing days and months', 'Receipts', 'Doctors'])
      if (!h.includes(want)) throw new Error('missing card ' + want);
    if (h.includes('Payment modes') || h.split('|').includes('Data')) throw new Error('old card still there');
    return true;`,
  ],
  [
    'Settings: stock threshold and receipt preferences survive reopening the page',
    `
    bizF='pets_medic'; sTab='shop'; openOwnerPage('Settings');
    const el=id=>document.getElementById(id);
    const wait=async predicate=>{
      for(let i=0;i<100;i++){if(predicate())return;await sleep(40);}
      throw Error('Settings change was not saved');
    };
    const threshold=el('slo').value;
    const footer=el('rcf').value;
    const next=Number(threshold)+1;
    try {
      el('slo').value=next;
      document.querySelector('[onclick="saveBiz()"]').click();
      await wait(()=>Number(appData.settings.lowStock)===next);
      el('rcf').value='Receipt verification footer';
      document.querySelector('[onclick="saveReceipt()"]').click();
      await wait(()=>appData.settings.receipt.footer==='Receipt verification footer');
      openOwnerPage('DayBook');
      openOwnerPage('Settings');
      if(Number(el('slo').value)!==next || el('rcf').value!=='Receipt verification footer')
        throw Error('Saved settings missing after reopening');
      return true;
    } finally {
      await call('saveUi',{lowStock:Number(threshold),receiptFooter:footer});
      await refresh();render();
    }`,
  ],
  [
    'bank receipts: the books list it with its reference',
    `
    const r = await window.db.bankReceipts({ from: today(), to: today() });
    return r.ok && r.data.some((x) => x.ref === 'TID 5551');`,
  ],
  [
    'user form: branches a person may see are ticked there; header buttons take the business colour',
    `
    const was = [umData, oTab]; oTab = 'DayBook'; bizF = 'pets_medic'; render();
    umData = { me: 1, groups: [], roles: [{ id: 1, name: 'Admin', locked: true, grantable: true, permissions: [], users: 1 }, { id: 2, name: 'Accountant', grantable: true, permissions: [], users: 1 }],
      users: [{ id: 5, name: 'Acc', username: 'acc', roleId: 2, role: 'Accountant', active: true, permissions: [], branches: ['QR'], manageable: true }] };
    const box = (v) => document.querySelector('#umBranches input[value="' + v + '"]');
    umEditUser(5);
    if (!box('QR').checked || box('BH').checked || !box('ST').checked || !box('ST').disabled) throw new Error('ticks');
    if (umPickedBranches().join() !== 'QR') throw new Error('picked ' + umPickedBranches());
    box('BH').click(); if (umPickedBranches().join() !== 'QR,BH') throw new Error('second branch');
    box('*').click(); if (umPickedBranches().join() !== '*' || !box('BH').disabled) throw new Error('all branches');
    box('*').click(); if (umPickedBranches().length || !box('ST').checked) throw new Error('none');
    box('QR').click();
    umData.roles[1].branches = ['BH']; umShowRole();
    if (!box('BH').checked || !box('BH').disabled || umPickedBranches().join() !== 'QR') throw new Error('branch from the role');
    umData.roles[1].branches = ['*']; umShowRole();
    if (!box('*').disabled || umPickedBranches().join() !== 'QR') throw new Error('all from the role');
    umData.roles[1].branches = ['BH']; umEditRole(2);
    if (!box('BH').checked || box('QR').checked) throw new Error('role ticks');
    box('QR').click(); if (umPickedBranches().join() !== 'QR,BH') throw new Error('role picked ' + umPickedBranches());
    umEditUser(5);
    document.getElementById('um_role').value = '1'; umShowRole();
    if (document.getElementById('umBranchBox').offsetParent || !document.getElementById('umBranchAdmin').offsetParent) throw new Error('an Admin sees all');
    closeModal();
    if (umBranchNames(['QR']) !== 'Satellite Town, Queens Road' || umBranchNames(['*']) !== 'All branches') throw new Error('names');
    const b = makeElement('<button class="obtn">x</button>'); document.body.appendChild(b);
    const green = getComputedStyle(b).backgroundColor; bizF = 'khosa_traders'; render(); const blue = getComputedStyle(b).backgroundColor; b.remove();
    [umData, oTab] = was; bizF = 'pets_medic'; render();
    if (green !== 'rgb(15, 110, 86)' || blue !== 'rgb(15, 37, 87)') throw new Error('colours ' + green + ' ' + blue);
    return true;`,
  ],
  [
    'each business has its own roles; an account of one business stays in it',
    `
    const was = [umData, oTab, bizF]; oTab = 'DayBook'; bizF = 'pets_medic'; render();
    const g = (id) => document.getElementById(id);
    const perm = (v) => document.querySelector('#umRoleForm input[value="' + v + '"]');
    const p = (name) => ({ name, label: name });
    umData = { me: 1, users: [], groups: [{ key: 'counter', label: 'Counter', permissions: [p('counter.sale'), p('counter.opd')] }],
      roles: [{ id: 1, name: 'Admin', locked: true, grantable: true, business: null, permissions: [] },
        { id: 2, name: 'Cashier', grantable: true, business: 'pets_medic', permissions: ['counter.sale'], users: 0 },
        { id: 3, name: 'Khosa Traders Cashier', grantable: true, business: 'khosa_traders', permissions: ['counter.sale'], users: 0 }] };
    const cards = umRolesCard();
    const names = (b) => [...cards.querySelectorAll('[data-b="' + b + '"] tbody td.b')].map((x) => x.textContent).join();
    if (names('pets_medic') !== 'Cashier' || names('khosa_traders') !== 'Khosa Traders Cashier') throw new Error('lists');
    umEditUser(0);
    if (g('um_role').value !== '2' || !g('umBranchBox').offsetParent) throw new Error('clinic user');
    if (g('um_role').querySelector('option[value="3"]')) throw new Error('a Khosa Traders role among the clinic roles');
    g('um_access').value = 'khosa_traders'; umPickAccess();
    if (g('um_role').value !== '3') throw new Error('its roles');
    if (g('umBranchBox').offsetParent || !/Khosa Traders only/.test(g('umBranchAdmin').textContent)) throw new Error('KT user');
    umEditRole(0, null, 'pets_medic'); perm('counter.opd').click();
    if (!g('umBranches').offsetParent) throw new Error('clinic role');
    g('um_rbiz').value = 'khosa_traders'; umRoleBiz();
    if (g('umBranches').offsetParent || perm('counter.opd').offsetParent || perm('counter.opd').checked) throw new Error('KT role');
    closeModal();
    if (!document.getElementById('scopeSel')) throw new Error('the Admin chooses the business at the top');
    const meta = { ...appData.meta };
    appData.meta.onlyBusiness = 'khosa_traders'; appData.meta.businessNames = { khosa_traders: 'Khosa Traders' }; bizF = 'khosa_traders'; render(); // as the server sends it
    if (document.getElementById('scopeSel')) throw new Error('no choice');
    setMode('pets_medic'); OMOVED.Branches();
    if (bizF !== 'khosa_traders') throw new Error('left its business');
    appData.meta = meta; [umData, oTab, bizF] = was; render();
    return true;`,
  ],
  [
    'settings: which branch or company this PC is; changing it needs its own permission',
    `
    const was = [oTab, bizF, sTab]; sTab = 'pc';
    const list = async (b) => { bizF = b; openOwnerPage('Settings'); await sleep(500); return [...document.getElementById('thisbr').options].map((o) => o.text).join(); };
    const pm = await list('pets_medic'), kt = await list('khosa_traders');
    const four = ['Khosa Traders', ...['Satellite Town', 'Queens Road', 'Bhalwal'].map((n) => n + ' (The Pets Medic)')].join();
    if (pm !== four || kt !== four) throw new Error(pm + ' / ' + kt);
    const pair = ['lock', 'change'].map((x) => document.getElementById('thisbr-' + x)?.getBoundingClientRect());
    if (!pair[0] || !pair[1] || pair[0].width !== pair[1].width || pair[0].height !== pair[1].height) throw new Error('Lock and Change: one size');
    const perms = authInfo; authInfo = { ...perms, permissions: ['admin.settings'] };
    await list('khosa_traders');
    if (document.querySelector('.brbtns') || !document.getElementById('thisbr').disabled || !document.getElementById('brno')) throw new Error('without the permission');
    authInfo = perms;
    const start = document.querySelector('.brlock').innerText.trim(), saved = appData.meta.booksVersion;
    const press = async (pin, which = 'lock') => {
      document.getElementById('thisbr-' + which).click(); await sleep(100);
      document.getElementById('brPin').value = pin; document.getElementById('askYes').click(); await sleep(1200);
      for (let i = 0; i < 50 && !document.querySelector('.brlock'); i++) await sleep(100); // a busy PC
      return document.querySelector('.brlock').innerText.trim();
    };
    const change = async (code, pin) => { await list(bizF); document.getElementById('thisbr').value = code; return press(pin); };
    if ((await change('QR', '9999')) !== start) throw new Error('changed with a wrong code');
    for (const [code, name, biz] of [['QR', 'Queens Road (The Pets Medic)', 'pets_medic'], ['KT', 'Khosa Traders', 'khosa_traders'], ['ST', 'Satellite Town (The Pets Medic)', 'pets_medic']]) {
      if ((await change(code, '1234')) !== 'Locked to ' + name || bizF !== biz) throw new Error('not locked to ' + name);
      if (appData.meta.lock?.code !== code) throw new Error('not locked');
      if (code === 'QR') {
        const r = await window.db.post('expense', { business: 'khosa_traders', category: 'Rent', amount: 5, payment_method: 'Cash', note: 'x' });
        if (r.ok || !/locked to Queens Road/.test(r.error)) throw new Error('another company was let in');
      }
      if (!/^Locked/.test(await press('9999'))) throw new Error('unlocked with a wrong code');
      if ((await press('1234')) !== 'Not locked. Works as ' + name) throw new Error('not unlocked');
    }
    // Change moves it and keeps the lock as it was
    const move = async (code, pin = '1234') => { document.getElementById('thisbr').value = code; return press(pin, 'change'); };
    if ((await move('KT')) !== 'Not locked. Works as Khosa Traders') throw new Error('Change while unlocked');
    await press('1234');
    if ((await move('BH', '9999')) !== 'Locked to Khosa Traders') throw new Error('changed with a wrong code');
    if ((await move('BH')) !== 'Locked to Bhalwal (The Pets Medic)' || appData.meta.lock?.code !== 'BH') throw new Error('Change while locked');
    if ((await move('ST')) !== 'Locked to Satellite Town (The Pets Medic)') throw new Error('not back');
    await press('1234');
    if (appData.meta.booksVersion !== saved) throw new Error('the books changed');
    [oTab, bizF, sTab] = was; render(); return true;`,
  ],
  [
    'day-end: Period report opens the pop-up with every branch',
    `
    const was = [oTab, bizF]; bizF = 'pets_medic'; dbView = 'dayend'; openOwnerPage('DayBook'); await sleep(800);
    document.getElementById('deperiod').click();
    for (let i = 0; i < 60 && !document.getElementById('crDoc')?.shadowRoot?.textContent.includes('Sales summary'); i++) await sleep(50);
    const text = document.getElementById('crDoc').shadowRoot.textContent;
    if (!text.includes('Sales summary') || !document.getElementById('crBr')) throw new Error('pop-up ' + text.slice(0, 80));
    if (/Cost|Profit/.test(text)) throw new Error('cost shown');
    closeModal(); dbView = 'day'; [oTab, bizF] = was; render(); return true;`,
  ],
  [
    'add product: units to choose from',
    `
    editProduct(); const box = document.getElementById('fu_s');
    const units = [...box.options].map((o) => o.text);
    for (const u of ['Pieces (PCS)', 'Kilogram (KG)', 'Gram (GRAM)', 'Box (BOX)']) if (!units.includes(u)) throw new Error('no ' + u);
    box.value = 'BOX'; box.dispatchEvent(new Event('change'));
    if (!document.querySelector('#modal .perunit, .modal .perunit').textContent.includes('1 box')) throw new Error('price per box');
    closeModal(); return true;`,
  ],
  ['alerts load', `const r = await window.db.alerts(); return r.ok;`],
  [
    'all branches page',
    `
    const r = await window.db.combined({ from: today().slice(0, 8) + '01', to: today() });
    if (!r.ok || r.data.branches.length !== 1) throw new Error('combined');
    openOwnerPage('Branches'); await sleep(800);
    return !!document.querySelector('.brcards .brcard') && !!document.querySelector('.brinsights') && !!document.querySelector('.stackchart');`,
  ],
  [
    'branches: add, rename, keep/delete, custom dates and Excel controls',
    `
    bizF='pets_medic'; grpTab='branches'; brPeriod='month'; openOwnerPage('Group');
    const el=s=>document.querySelector(s);
    const wait=async fn=>{
      for(let i=0;i<125;i++) {
        const value=fn();
        if(value)return value;
        await sleep(40);
      }
      throw Error('Timed out '+fn);
    };
    const click=async s=>(await wait(()=>el(s))).click();
    await click('#addBranchBtn');
    el('#branchName').value='Audit Branch';
    el('#branchCode').value='AUD-BR';
    const submit=el('#addBranchForm button[type=submit]');
    submit.click();submit.click();
    await wait(()=>appData.meta.branches.some(b=>b.code==='AUD-BR'));
    if(appData.meta.branches.filter(b=>b.code==='AUD-BR').length!==1)throw Error('duplicate branch');
    await click('[aria-label="Edit Audit Branch"]');
    el('#branchName').value='Audit Branch Renamed';
    await click('#editBranchForm button[type=submit]');
    await click('[aria-label="Edit Audit Branch Renamed"]');
    await click('.branch-delete');
    await click('[data-keep-branch]');
    if(!el('[data-delete-confirm]').hidden)throw Error('Keep branch');
    await click('.branch-delete');await click('.branch-delete-action');
    await wait(()=>!appData.meta.branches.some(b=>b.code==='AUD-BR'));
    await click('.brperiod button[onclick*="custom"]');
    await wait(()=>el('#brf'));
    el('#brf').value=today();el('#brt').value=addDays(today(),-2);
    const before=renderSeq;await click('[onclick="showBranchRange()"]');
    if(renderSeq!==before)throw Error('reversed custom dates accepted');
    el('#brf').value=addDays(today(),-2);el('#brt').value=today();
    await click('[onclick="showBranchRange()"]');
    await wait(()=>el('#brf') && brData?.from===addDays(today(),-2));
    const originalSave=saveFile;
    try{
      let names;
      saveFile=(_name,data)=>{names=XLSX.read(data,{type:'array'}).SheetNames;};
      await click('[onclick="branchWorkbook()"]');
      if(!names?.length)throw Error('branch workbook missing');
    }finally{saveFile=originalSave;}
    await click('[onclick="branchExcelModal()"]');
    const originalCall=call;
    let requested;
    try{
      call=async(name,...args)=>{
        if(name==='exportBranchExcel'){requested=args[0];return true;}
        return originalCall(name,...args);
      };
      el('#bxf').value='';
      await click('[onclick="saveBranchExcel(this)"]');
      if(requested)throw Error('empty export was requested');
      el('#bxf').value=today();
      await click('[onclick="saveBranchExcel(this)"]');
      await wait(()=>el('[onclick="saveBranchExcel(this)"]:not(:disabled)'));
      if(requested?.from!==today() || requested.to!==today() || requested.business!=='pets_medic' || !el('#modalbg.show'))
        throw Error('branch export dates, business or cancelled save');
    }finally{call=originalCall;closeModal();}
    brPeriod='month';
    return true;`,
  ],
  [
    'owner report page and its downloads',
    `
    openOwnerPage('OwnerReport'); await sleep(1500);
    if (document.querySelectorAll('.or-kpi').length !== 6) throw new Error('kpis');
    if (!document.getElementById('orVerdict').textContent.trim()) throw new Error('verdict');
    for (const v of ['prev', 'cmp', 'cur']) {
      document.querySelector('.or-seg button[onclick*="'+v+'"]').click();
      if (orView !== v) throw Error('view '+v);
    }
    document.querySelector('.or-head button[onclick="orReload()"]').click();
    for(let i=0;i<100 && !document.querySelector('#orKpis .or-kpi');i++) await sleep(50);
    const saved=saveFile, downloads=[];
    try {
      saveFile=(name,buf)=>downloads.push({name,buf});
      document.querySelector('[onclick="orExcel()"]').click();
      document.querySelector('[onclick="orPdf()"]').click();
      const workbook=XLSX.read(downloads[0].buf,{type:'array'});
      if(!workbook.SheetNames.includes('Headlines') || !downloads.every(d=>d.name.includes(orBiz))) throw Error('workbook or business');
      if(await downloads[1].buf.slice(0,4).text()!=='%PDF' || reportNumber(105.25)!=='105.25') throw Error('PDF or paisas');
    } finally { saveFile=saved; }
    return !!document.getElementById('or-flags') && !!document.getElementById('or-cust');`,
  ],
  [
    'owner report: any period, compare a year back, click a figure down to its postings',
    `
    orSetPeriod(addDays(today(), -9), today()); await sleep(1500);
    if (orData.cur.days !== 10) throw new Error('period ' + orData.cur.days);
    orSetCmp('year'); await sleep(1500);
    if (orData.prev.from.slice(0, 4) !== String(+today().slice(0, 4) - 1)) throw new Error('compare ' + orData.prev.from);
    const k = document.querySelector('.or-kpi .v a.xp-a');
    if (!k) throw new Error('figures are not clickable');
    k.click(); await sleep(500);
    if (!document.getElementById('xp').classList.contains('on')) throw new Error('panel did not open');
    document.querySelector('#xpBody .xp-f a').click(); await sleep(800);
    const rec = document.querySelector('#xpBody tbody.xp-rows td:nth-child(2) a');
    if (!rec) throw new Error('no records behind the sales');
    rec.click(); await sleep(800);
    if (!/Balanced/.test(document.getElementById('xpBody').textContent)) throw new Error('no postings');
    document.querySelector('#xpBody .xp-more a').click(); await sleep(800);
    if (!document.querySelector('#xpBody .xp-day')) throw new Error('no day book');
    xpBack(); await sleep(500);
    xpClose(); orCur = null; orCmp = 'before';
    return explainStack.length === 0;`,
  ],
  [
    'day book page',
    `
    openOwnerPage('DayBook'); await sleep(1200);
    if (!document.querySelector('#dbBody .xp-day')) throw new Error('no day');
    dbExport('x'); dbExport('p');
    return !!document.querySelector('#dbBody a.xp-a');`,
  ],
  [
    'owner view switch: owner screens follow, the counter does not',
    `
    const pcBefore = counterBusiness();
    setMode('khosa_traders'); await sleep(300);
    if (shownBusiness() !== 'khosa_traders' || bizF !== 'khosa_traders') throw new Error('view not set');
    if (counterBusiness() !== pcBefore) throw new Error('counter business changed');
    if (!document.body.classList.contains('kt')) throw new Error('no KT colours');
    rTab = 'insights'; openOwnerPage('Reports', 'sales'); await sleep(300);
    const pills = [...document.querySelectorAll('#rt button')].map((b) => b.textContent);
    if (!pills.includes('Find sales') || pills.includes('By company') || pills.includes('OPD / service')) throw new Error('pills ' + pills);
    oTab = 'Settings'; sTab = 'shop'; render(); await sleep(300);
    if ([...document.querySelectorAll('.card h3')].some((h) => h.textContent === 'Doctors')) throw new Error('doctors in KT');
    // back at the counter, the PC's own business is on screen
    setMode('khosa_traders'); await refresh();
    if (bizF !== 'khosa_traders') throw new Error('view lost on refresh');
    await toggleMode(); await sleep(200);
    if (mode !== 'counter' || shownBusiness() !== pcBefore || document.body.classList.contains('kt') !== (pcBefore === 'khosa_traders')) throw new Error('counter not on its own business');
    await window.db.unlock('1234'); mode = 'office'; bizF = counterBusiness(); await refresh(); render();
    // the counter's business is changed only in Settings → This PC
    oTab = 'Settings'; sTab = 'pc'; render(); await sleep(600);
    if (!document.getElementById('thisbr')) throw new Error('no choice of place in Settings');
    setMode('pets_medic'); await sleep(200);
    return shownBusiness() === 'pets_medic' && counterBusiness() === pcBefore;`,
  ],
  [
    'web admin: the POS follows the business switch; a cashier stays on the PC business',
    `
    const keepAuth = authInfo, keepCall = call, pc = counterBusiness();
    const other = pc === 'khosa_traders' ? 'pets_medic' : 'khosa_traders';
    const web = (canManage) => ({ ...keepAuth, required: true, signedIn: true, canManage });
    try {
      call = async (fn, ...args) => fn === 'setWorkspace' ? { ...web(true), workspace: args[0] } : keepCall(fn, ...args);
      sessionStorage.removeItem('posBiz');
      authInfo = web(true); await window.db.unlock('1234'); mode = 'office'; bizF = pc; await refresh(); render();
      await openPos(); if (shownBusiness() !== pc) throw new Error('POS not on ' + pc);
      const mine = appData.products.find((p) => p.business === pc && p.active !== false); addToBill(mine.id);
      await openDashboard(); setMode(other); await openPos(); await sleep(200);
      if (shownBusiness() !== other || bizF !== other) throw new Error('POS did not follow');
      if (document.body.classList.contains('kt') !== (other === 'khosa_traders')) throw new Error('colours');
      if (document.getElementById('bizName').textContent !== bizName(other)) throw new Error('name');
      if (bill && bill.lines.length) throw new Error('bill of the other business carried over');
      if (matchP(mine.code).some((p) => p.business !== other)) throw new Error('products of the other business');
      if (counterBusiness() !== pc) throw new Error('PC setting changed');
      await refresh(); if (bizF !== other) throw new Error('lost on refresh');
      await openDashboard(); if (bizF !== other) throw new Error('dashboard changed business');
      setMode(pc); await openPos();
      if (shownBusiness() !== pc || bill?.lines[0]?.productId !== mine.id) throw new Error('draft not kept');
      await openDashboard(); setMode(other); await openPos();
      authInfo = web(false); await refresh(); // a cashier in the same tab
      return shownBusiness() === pc && bizF === pc;
    } finally {
      authInfo = keepAuth; call = keepCall; sessionStorage.removeItem('posBiz');
      bill = null; visit = null; mode = 'counter'; await window.db.lock(); await refresh(); cSub = 'sale'; render();
    }`,
  ],
  [
    'app dialog: Enter = OK, Esc = Cancel (no browser popup)',
    `
    if (mode === 'office') await toggleMode();
    const yes = __ask.askConfirm('Save anyway?', { ok: 'Save anyway' }); await sleep(80);
    if (!document.getElementById('modalbg').classList.contains('show')) throw new Error('dialog not shown');
    document.getElementById('askYes').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const no = __ask.askConfirm('Save anyway?'); await sleep(80);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const why = __ask.askReason('Price changed'); await sleep(80);
    document.getElementById('askTxt').value = 'owner approved';
    document.getElementById('askTxt').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const r = [await yes, await no, await why];
    return r[0] === true && r[1] === false && r[2] === 'owner approved' && !document.getElementById('modalbg').classList.contains('show');`,
  ],
  [
    'a changed price asks for a reason at the counter',
    `
    cSub = 'sale'; bill = null; render(); __reasons.length = 0;
    const q = document.getElementById('q'); q.value = 'TS1'; q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    bill.lines[0].price = 900; const before = appData.sales.length;
    await saveBill(); await sleep(300);
    return appData.sales.length === before + 1 && __reasons.length === 1 && /list 1,000 → 900/.test(__reasons[0]);`,
  ],
  [
    'sale: repeated save during price approval posts once',
    `
    cSub = 'sale'; bill = null; render();
    const q = document.getElementById('q'); q.value = 'TS1';
    q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    bill.lines[0].price = 901;
    const before = appData.sales.length, original = askReason;
    let release;
    try {
      askReason = () => new Promise(resolve => { release = resolve; });
      const first = saveBill(); await sleep(100);
      const second = saveBill(); await sleep(100);
      if (!release) throw Error('price approval did not open');
      release('approved'); await Promise.all([first, second]); await sleep(300);
      return appData.sales.length === before + 1;
    } finally { askReason = original; }
    `,
  ],
  [
    'sale: invalid line blocks the entire bill and the draft remains editable',
    `
    cSub = 'sale'; bill = null; render();
    const q = document.getElementById('q'); q.value = 'TS1';
    q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const before = appData.sales.length;
    bill.lines[0].qty = 0; await saveBill();
    if (appData.sales.length !== before || bill.lines.length !== 1) throw Error('zero quantity saved');
    bill.lines[0].qty = 1; bill.lines[0].disc = bill.lines[0].price + 1;
    await saveBill();
    if (appData.sales.length !== before || bill.lines.length !== 1) throw Error('invalid discount saved');
    bill.lines[0].disc = 0;
    const oldPost = window.db.post;
    try {
      window.db.post = async () => { throw Error('connection lost'); };
      try { await saveBill(); } catch {}
      if (saving || saleInProgress || !bill) throw Error('save failure left screen locked');
    } finally { window.db.post = oldPost; }
    bill = null; render(); return true;`,
  ],
  [
    'an expense without a note is refused at the counter',
    `
    cSub = 'expense'; render(); await sleep(100);
    const before = appData.expenses.length;
    document.getElementById('ea').value = '150'; document.getElementById('en').value = '';
    await saveExp(); await sleep(200);
    if (appData.expenses.length !== before) throw new Error('saved without a note');
    document.getElementById('ea').value = '150'; document.getElementById('en').value = 'staff tea';
    await saveExp(); await sleep(300);
    return appData.expenses.length === before + 1;`,
  ],
  [
    'owner: counter controls and data health',
    `
    await window.db.unlock('1234'); mode = 'office'; await refresh();
    oTab = 'Settings'; sTab = 'shop'; render(); await sleep(300);
    if (![...document.querySelectorAll('.card h3')].some((h) => h.textContent === 'Counter controls')) throw new Error('no controls card');
    document.getElementById('ctlDisc').value = '25'; await saveControls(); await sleep(200);
    if (appData.settings.controls.discountPct !== 25) throw new Error('limit not saved');
    document.getElementById('ctlDisc').value = '10'; await saveControls(); await sleep(200);
    // data health lives in Reports → Exceptions now (tidy-up 2026-12-06), not on Home
    oTab = 'Reports'; rTab = 'exc'; render(); await sleep(1500);
    const h = [...document.querySelectorAll('#xdh .card h3')].map((x) => x.textContent).join('|');
    if (!/Data health/.test(h)) throw new Error('no data health in Exceptions: ' + h);
    // the old report pills are gone; their content moved
    const pills = Object.values(REPORT_GROUPS).flatMap((g) => g[2].map((p) => p[0]));
    if (pills.some((p) => ['cash', 'trend', 'tpm'].includes(p))) throw new Error('old pills: ' + pills);
    oTab = 'DayBook'; dbView = 'cash'; render(); await sleep(400);
    if (!document.querySelector('#cbx #ko')) throw new Error('no cash book on the Day book page');
    dbView = 'day';
    oTab = 'Reports'; rTab = 'insights'; render(); await sleep(800);
    if (!document.querySelector('#trendbox #tro')) throw new Error('no month by month under Insights');
    if (typeof orSavePage !== 'undefined') throw new Error('save as web page still there');
    await toggleMode();
    return appData.settings.controls.discountPct === 10;`,
  ],
  [
    'type-to-search customer on the sale screen',
    `
    toggleMode(); cSub = 'sale'; bill = null; render(); await sleep(100);
    const box = document.querySelector('#bc')?.parentNode.querySelector('input');
    if (!box) throw new Error('no search box');
    box.focus(); box.value = 'sara'; box.dispatchEvent(new Event('input'));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return document.getElementById('bc').selectedOptions[0].text.includes('Sara');`,
  ],
  // ---- Phase 3 ----
  [
    'sale: big "Change due", price boxes always shown, F8 jumps to them, payment names escaped',
    `
    closeModal(); // the step before leaves the owner login open
    if (mode !== 'counter') await toggleMode();
    cSub = 'sale'; bill = null; render(); await sleep(100);
    const q = document.getElementById('q'); q.value = 'TS1'; q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    sel = 0; drawBill();
    if (!document.getElementById('pr0') || !document.getElementById('ds0')) throw new Error('price and discount boxes must show without F8');
    if (document.getElementById('modalbg').classList.contains('show')) throw new Error('a popup is open: ' + document.getElementById('modal').textContent.slice(0, 120));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true })); await sleep(50);
    if (document.activeElement.id !== 'pr0') throw new Error('F8 should put the cursor in the price box');
    const bp = document.getElementById('bp'); bp.value = '1500'; bp.dispatchEvent(new Event('input'));
    const chg = document.getElementById('bchg');
    if (chg.hidden || !/Change to return/.test(chg.textContent) || !/Rs 500/.test(chg.textContent)) throw new Error('change: ' + chg.textContent);
    bp.value = '400'; bp.dispatchEvent(new Event('input'));
    if (!/Still to pay/.test(chg.textContent) || !/Rs 600/.test(chg.textContent)) throw new Error('short: ' + chg.textContent);
    const keep = appData.settings.paymentModes;
    appData.settings.paymentModes = [...keep, "<b>Ali's</b> wallet"]; drawPay();
    const btn = [...document.querySelectorAll('#pay button')].pop();
    const okEsc = btn.textContent.includes("<b>Ali's</b> wallet") && !btn.querySelector('b');
    btn.click(); const picked = bill.mop === "<b>Ali's</b> wallet";
    appData.settings.paymentModes = keep; bill = null; render();
    return okEsc && picked;`,
  ],
  [
    'sale by weight: typing Rs 500 gives the grams, saves exactly 500, stock falls in kg',
    `
    await window.db.unlock('1234');
    await window.db.saveProduct({ code: 'LOOSE1', name: 'Loose feed', unit: 'KG', sale_price: 650, business: counterBusiness() });
    await window.db.lock(); await refresh();
    cSub = 'sale'; bill = null; render(); await sleep(100);
    const p = appData.products.find((x) => x.code === 'LOOSE1');
    addToBill(p.id); await sleep(120);
    if (document.activeElement.id !== 'am0') throw new Error('the amount box should have the cursor, not ' + document.activeElement.id);
    const am = document.getElementById('am0'); am.value = '500'; am.dispatchEvent(new Event('input'));
    if (document.getElementById('gr0').value !== '769.2') throw new Error('grams ' + document.getElementById('gr0').value);
    if (!/Rs 500$/.test(document.getElementById('btot').textContent)) throw new Error('total ' + document.getElementById('btot').textContent);
    const gr = document.getElementById('gr0'); gr.focus(); gr.value = '2000'; gr.dispatchEvent(new Event('input'));
    if (am.value !== '1300') throw new Error('2 kg should be 1300, got ' + am.value);
    am.focus();
    am.value = '500'; am.dispatchEvent(new Event('input'));
    if (!document.getElementById('pr0') || !document.getElementById('ds0')) throw new Error('price and discount boxes must always show');
    const chips = [...document.querySelectorAll('#brows .wq button')];
    if (chips.map((b) => b.textContent).join() !== '500 g,1 kg,1.5 kg,2 kg,3 kg,5 kg') throw new Error('weights ' + chips.map((b) => b.textContent).join());
    chips[2].click(); await sleep(60);
    if (document.getElementById('gr0').value !== '1500' || document.getElementById('am0').value !== '975') throw new Error('1.5 kg chip gave ' + document.getElementById('gr0').value + ' g, Rs ' + document.getElementById('am0').value);
    const am2 = document.getElementById('am0'); am2.focus(); am2.value = '500'; am2.dispatchEvent(new Event('input'));
    const before = appData.sales.length, stock0 = p.qty;
    const done = saveBill(); await sleep(300);
    const ok = [...document.querySelectorAll('#modal button')].find((b) => /Save anyway/.test(b.textContent)); if (ok) ok.click();
    await done; await sleep(300);
    const s = appData.sales[appData.sales.length - 1], p2 = appData.products.find((x) => x.code === 'LOOSE1');
    if (appData.sales.length !== before + 1 || s.total !== 500) throw new Error('saved total ' + (s && s.total));
    return Math.abs(stock0 - p2.qty - 0.769231) < 1e-6;`,
  ],
  [
    'ready weights only at The Pets Medic and only for unit KG; none on the Khosa Traders counter',
    `
    await window.db.unlock('1234');
    await window.db.saveProduct({ code: 'KTKG1', name: 'Maxi powder', unit: 'KG', sale_price: 10, business: 'khosa_traders' });
    await window.db.saveProduct({ code: 'KTPC1', name: 'Kt vial', unit: 'VIAL', sale_price: 900, business: 'khosa_traders' });
    if (!appData.parties.some(p => p.name === 'Counter Farm')) await window.db.saveParty({ type: 'customer', business: 'khosa_traders', name: 'Counter Farm', phone: '03000000001' });
    const was = counterBusiness();
    try {
      await window.db.setScreenPlace('KT', '1234'); await window.db.lock(); await refresh();
      cSub = 'sale'; bill = null; render(); await sleep(100);
      const bc = document.getElementById('bc'); bc.value = appData.parties.find(p => p.name === 'Counter Farm').id; bc.dispatchEvent(new Event('change'));
      addToBill(appData.products.find((x) => x.code === 'KTKG1').id); await sleep(120);
      addToBill(appData.products.find((x) => x.code === 'KTPC1').id); await sleep(120);
      if (document.querySelectorAll('#brows .wq').length) throw new Error('Khosa Traders bill shows weight buttons');
      if (!document.getElementById('gr0')) throw new Error('the KG line still takes its weight');
      // back at The Pets Medic, a KG product shows them, a piece does not
      await window.db.unlock('1234'); await window.db.setScreenPlace('ST', '1234'); await window.db.lock(); await refresh();
      cSub = 'sale'; bill = null; render(); await sleep(100);
      addToBill(appData.products.find((x) => x.code === 'LOOSE1').id); await sleep(120);
      const pcs = appData.products.find((x) => x.business === 'pets_medic' && !x.sellByWeight && !x.isService);
      if (pcs) { addToBill(pcs.id); await sleep(120); }
      return document.querySelectorAll('#brows .wq').length === 1;
    } finally {
      await window.db.unlock('1234'); await window.db.setScreenPlace(was === 'khosa_traders' ? 'KT' : 'ST', '1234'); await window.db.lock(); await refresh();
      bill = null; cSub = 'sale'; render();
    }`,
  ],
  [
    'pet history: OPD keeps weight and vaccines; history and vaccination card open',
    `
    if (mode !== 'counter') await toggleMode();
    const sara = appData.parties.find((p) => /Sara/.test(p.name) && p.business === 'pets_medic');
    if (!sara) throw new Error('no Sara');
    const petId = await window.db.savePet({ party_id: sara.id, name: 'Billo', species: 'Cat' }).then((r) => r.data ?? r);
    await window.db.post('opd', { business: 'pets_medic', customer_id: sara.id, pet_id: petId, patient: 'Billo', payment_method: 'Cash', services: [{ name: 'Vaccination', fee: 1500 }], weight_kg: 4.5, vaccines: ['Rabies', 'Tricat'], treatment: 'Booster', next_due: '2027-12-01', next_due_for: 'Rabies' });
    await refresh();
    const v = appData.opd.find((o) => o.petId == petId || o.pet_id == petId);
    if (!v || v.weight !== 4.5 || v.vaccines.join() !== 'Rabies,Tricat') throw new Error('visit ' + JSON.stringify(v));
    cSub = 'opd'; render(); await sleep(100);
    if (!document.getElementById('ow') || !document.getElementById('ova') || !document.getElementById('otr')) throw new Error('OPD fields missing');
    petHistoryModal(petId); await sleep(100);
    const m = document.getElementById('modal').textContent;
    if (!/Rabies/.test(m) || !/4\\.5 kg/.test(m) || !/01\\/12\\/2027/.test(m)) throw new Error('history: ' + m.slice(0, 300));
    vaccinationCard(petId); await sleep(200);
    const ok = !!document.getElementById('vcDoc') && !!document.getElementById('vcPrint');
    closeModal();
    return ok;`,
  ],
  [
    'credit limit: owner box in the profile, read-only at the counter',
    `
    const sara = appData.parties.find((p) => /Sara/.test(p.name) && p.business === 'pets_medic');
    if (mode !== 'counter') await toggleMode();
    profileModal(sara.id); await sleep(80);
    const atCounter = !!document.getElementById('pf_limit'); closeModal();
    await window.db.unlock('1234'); mode = 'office'; await refresh();
    profileModal(sara.id); await sleep(80);
    document.getElementById('pf_limit').value = '100';
    await saveProfile(); await sleep(300);
    const lim = party(sara.id).creditLimit;
    await toggleMode();
    let asked = ''; const real = window.askConfirm; window.askConfirm = async (m) => { asked = m; return false; };
    const ok = await creditLimitOk(sara.id, 5000);
    window.askConfirm = real;
    return !atCounter && lim === 100 && ok === false && /Credit limit: Rs 100/.test(asked);`,
  ],
  [
    'owner report: the contents bar scrolls with the page',
    `
    await window.db.unlock('1234'); mode = 'office'; await refresh();
    openOwnerPage('OwnerReport'); await sleep(2500);
    const toc = document.querySelector('.or-toc');
    if (!toc) throw new Error('no contents bar');
    const pos = getComputedStyle(toc).position;
    await toggleMode();
    return pos !== 'sticky';`,
  ],
  [
    'owner report: Show one business at a time',
    `
    await window.db.unlock('1234'); mode = 'office'; await refresh();
    openOwnerPage('OwnerReport'); await sleep(2500);
    orBiz = 'khosa_traders'; orRender(); await sleep(200);
    const kt = { pm: !!document.getElementById('or-pm'), kpi: document.getElementById('orKpis').textContent, h1: document.querySelector('.or-head h1').textContent };
    if (kt.pm || !/Total sale/.test(kt.kpi) || /Pets Medic/.test(kt.kpi) || document.getElementById("obiz").textContent !== "Khosa Traders" && orBiz !== "khosa_traders") throw new Error('KT view ' + JSON.stringify(kt));
    const ktSheets = orSheets().map((s) => s.name);
    if (ktSheets.some((n) => /^Clinics|Customers PM/.test(n))) throw new Error('KT export has clinic sheets ' + ktSheets);
    orBiz = 'pets_medic'; orRender(); await sleep(200);
    const pmK = document.getElementById('orKpis').textContent;
    const five = [...document.querySelectorAll('#orKpis .or-kpi')].map((k) => k.dataset.k).join('|');
    if (five !== 'Total sale|Credit given|Expenses|Returns|Online received|Total profit') throw new Error('dashboard tiles ' + five);
    if (document.getElementById('or-kt') || /Khosa Traders/.test(pmK)) throw new Error('PM view ' + pmK);
    if (orSheets().some((s) => /^KT /.test(s.name))) throw new Error('PM export has KT sheets');
    orBiz = 'both'; orRender(); await sleep(200);
    const both = !!document.getElementById('orKpis').textContent.match(/Khosa Traders · Total sale[^]*The Pets Medic · Total sale/);
    await toggleMode();
    return both;`,
  ],
  [
    'price sheet: edit two prices, save, see them in the change log',
    `
    await window.db.unlock('1234'); mode = 'office'; await refresh();
    await window.db.saveProduct({ code: 'PS2', name: 'Sheet test item', business: 'pets_medic', unit: 'PCS', sale_price: 300 }); await refresh();
    oTab = 'Products'; prView = 'sheet'; psEdits = {}; render(); await sleep(300);
    const cells = [...document.querySelectorAll('#psGrid input[data-f="sale_price"]')];
    if (cells.length < 2) throw new Error('sheet has ' + cells.length + ' price cells');
    const ids = cells.slice(0, 2).map((c) => +c.dataset.id);
    const old = ids.map((id) => prod(id).retail);
    cells[0].value = String(old[0] + 11); cells[0].dispatchEvent(new Event('input', { bubbles: true }));
    if (!cells[0].closest('td').classList.contains('chg')) throw new Error('cell not marked');
    cells[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    if (document.activeElement !== cells[1]) throw new Error('Enter did not move down');
    cells[1].value = String(old[1] + 22); cells[1].dispatchEvent(new Event('input', { bubbles: true }));
    if (document.getElementById('psBar').hidden || !/2 products changed/.test(document.getElementById('psN').textContent)) throw new Error('bar');
    await psSave(); await sleep(500);
    if (prod(ids[0]).retail !== old[0] + 11 || prod(ids[1]).retail !== old[1] + 22) throw new Error('not saved');
    prView = 'log'; render(); await sleep(800);
    const log = document.querySelector('.card').textContent;
    prView = 'list'; await toggleMode();
    return /price sheet/.test(log) && log.includes(String(old[0] + 11));`,
  ],
  [
    'customer history: pick a customer, see the page; counter is refused',
    `
    const locked = await window.db.customerPurchases({ party_id: 1 });
    if (locked.ok) throw new Error('the counter could read a purchase history');
    await window.db.unlock('1234'); mode = 'office'; bizF = counterBusiness(); await refresh();
    const made = await window.db.saveParty({ name: 'History Test Customer', type: 'customer', business: bizF });
    if (!made.ok) throw new Error(made.error);
    await refresh();
    const p = appData.parties.find((x) => x.name === 'History Test Customer');
    purchaseHistoryFor(p.id); await sleep(600);
    const pills = [...document.querySelectorAll('#rt button')].map((b) => b.textContent);
    const text = document.getElementById('cho').textContent;
    const chosen = document.getElementById('chc').value === String(p.id);
    await toggleMode();
    return pills.includes('Customer history') && chosen && /No bills for History Test Customer/.test(text);`,
  ],
  [
    'list and ledgers: totals agree with who owes, one ledger opens; no Vouchers on any menu',
    `const view = bizF; await window.db.unlock('1234'); PBAR = null; mode = 'office'; setMode('khosa_traders'); await refresh(); openLedgers('ar'); await sleep(900);
    const total = (k) => Math.round(ldRows().reduce((a, r) => a + r[k], 0));
    if (!ldRows().length) throw new Error('no customers listed');
    if (total('opening') + total('taken') - total('paid') !== total('closing')) throw new Error('list does not add up');
    const B = await window.db.balancesAsOf({ side: 'ar', business: bizF, asOf: today() });
    if (Math.abs(B.data.totals.net - total('closing')) > 1) throw new Error('list ' + JSON.stringify([ldData.to, ldRows().map((r) => [r.name, r.closing])]) + ', who owes ' + JSON.stringify(B.data.rows.map((r) => [r.name, r.balance])));
    if (document.querySelectorAll('.ldset button').length !== 6) throw new Error('print / PDF / Excel buttons');
    document.querySelector('#ldtable tbody button.btn').click(); await sleep(700);
    if (!document.getElementById('altable')) throw new Error('the ledger did not open');
    closeModal();
    if (Object.values(COUNTER_ACTS).flat().some((a) => a[0] === 'vouchers')) throw new Error('Vouchers on a counter');
    if (REPORT_GROUPS.some((g) => g[2].some((r) => r[0] === 'vouchers'))) throw new Error('Vouchers in the dashboard');
    mode = 'office'; bizF = view; render(); return true;`,
  ],
  [
    'counter keys: F-keys and Alt+number open the tabs; a pop-up keeps F5 from reloading; Ctrl+F5 is left alone',
    `
    const was = [mode, cSub, bizF]; mode = 'counter'; cSub = 'sale'; bill = null; render();
    const press = (key, more = {}) => { const e = new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, ...more }); document.body.dispatchEvent(e); return e.defaultPrevented; };
    press('F5'); if (cSub !== 'expense') throw new Error('F5: ' + cSub);
    press('1', { code: 'Digit1', altKey: true }); if (cSub !== 'sale') throw new Error('Alt+1: ' + cSub);
    if (press('F5', { ctrlKey: true }) || cSub !== 'sale') throw new Error('Ctrl+F5 was taken');
    openModal('<h3>Test</h3>');
    const kept = press('F5') && cSub === 'sale'; closeModal();
    [mode, cSub, bizF] = was; render(); await sleep(200);
    return kept;`,
  ],
  [
    'staff: add a cashier, advance, salary sheet pays with the cut; logins on asks who is working; off again',
    `
    await window.db.unlock('1234'); mode = 'office'; bizF = 'khosa_traders'; await refresh();
    const was = window.askConfirm; askConfirm = async () => true;
    try {
      oTab = 'Staff'; stView = 'people'; render(); await sleep(200);
      if (!/OFF/.test(document.getElementById('logincard').textContent)) throw new Error('logins should start off');
      const r = await window.db.saveStaff({ name: 'Imran Test', role: 'cashier', business: 'khosa_traders', salary: 30000, pin: '2468' });
      if (!r.ok) throw new Error(r.error);
      await refresh(); render(); await sleep(150);
      const me = appData.staff.find((s) => s.name === 'Imran Test');
      if (!/PIN set/.test(document.getElementById('sttable').textContent)) throw new Error('PIN chip');
      advanceModal(me.id); document.getElementById('adv_amt').value = '5000'; await saveAdvance(me.id); await sleep(150);
      if (appData.staff.find((s) => s.id === me.id).advance !== 5000) throw new Error('advance');
      // the list shows the salary after the advance; the details show when it was taken
      const after = [...document.querySelectorAll('#sttable tr')].find((t) => /Imran Test/.test(t.textContent)).querySelector('[data-l="Salary after advance"]').textContent;
      if (!/25,000/.test(after) || !/5,000 advance cut/.test(after)) throw new Error('salary after advance: ' + after);
      await advanceDetailsModal(me.id);
      const det = document.querySelector('#advtable tbody tr').textContent;
      if (!/\\d{2}\\/\\d{2}\\/\\d{4}/.test(det) || !/\\d{1,2}:\\d{2} [AP]M/.test(det) || !/5,000/.test(det)) throw new Error('advance details: ' + det);
      closeModal();
      // salary sheet: the advance is cut, the rest is paid
      stView = 'sheet'; stMonth = today().slice(0, 7); render();
      for (let i = 0; i < 40 && !document.getElementById('shtable'); i++) await sleep(100);
      const i = window.__sheet.rows.findIndex((x) => x.staff_id === me.id);
      const tr = document.querySelector('#shtable tr[data-i="' + i + '"]');
      if (tr.querySelector('[data-k="cut"]').value !== '5000' || tr.querySelector('[data-k="pay"]').value !== '25000') throw new Error('sheet suggestion');
      await paySalaryRow(i); await sleep(300);
      for (let k = 0; k < 40 && !/Paid for/.test(document.getElementById('stbox').textContent); k++) await sleep(100);
      if (appData.staff.find((s) => s.id === me.id).advance !== 0) throw new Error('advance not cleared');
      if (!/30,000/.test(document.getElementById('stbox').textContent)) throw new Error('payment list');
      // activity shows the salary and the advance, under the owner
      stView = 'activity'; render();
      for (let k = 0; k < 40 && !document.getElementById('acttable'); k++) await sleep(100);
      const at = document.getElementById('acttable').textContent;
      if (!/Salary paid/.test(at) || !/Staff advance/.test(at)) throw new Error('activity: ' + at.slice(0, 200));
      // logins on: the counter asks who is working; entries need a person
      stView = 'people'; render(); await setLogins(true);
      if (!appData.meta.logins) throw new Error('logins did not switch on');
      await toggleMode(); await sleep(150);
      if (!document.getElementById('loginscr')) throw new Error('no login screen at the counter');
      const blocked = await window.db.addFollowUp({ party_id: 1, outcome: 'note', note: 'x' });
      if (blocked.ok || !/PIN first/.test(blocked.error)) throw new Error('an entry was allowed without a person');
      document.querySelector('#loginscr [data-p="' + me.id + '"]').click(); await sleep(100);
      document.getElementById('cpin').value = '1111'; await doCounterLogin(); await sleep(100);
      if (!document.getElementById('loginscr')) throw new Error('a wrong PIN got in');
      document.getElementById('cpin').value = '2468'; await doCounterLogin(); await sleep(200);
      const chip = document.getElementById('personBtn');
      if (!chip || !/Imran Test/.test(chip.textContent) || document.getElementById('loginscr')) throw new Error('logged-in person not shown');
      cSub = 'expense'; render(); await sleep(100);
      if ([...document.getElementById('ec').options].some((o) => /salar/i.test(o.text))) throw new Error('salaries still offered as an expense');
      await switchPerson(); await sleep(100);
      if (!document.getElementById('loginscr')) throw new Error('switch person');
    } finally {
      askConfirm = was;
      await window.db.unlock('1234'); await window.db.setLogins(false); await window.db.lock();
      mode = 'counter'; cSub = 'sale'; bill = null; await refresh(); render();
    }
    return !appData.meta.logins && !document.getElementById('loginscr');`,
  ],
  [
    'counter staff advance: Expense → Staff advance, shown apart in Today and the day summary, count matches',
    `
    await window.db.unlock('1234');
    const r = await window.db.saveStaff({ name: 'Advance Test', role: 'staff', business: counterBusiness(), salary: 20000 });
    if (!r.ok) throw new Error(r.error);
    await window.db.lock(); mode = 'counter'; await refresh();
    const was = window.askConfirm; askConfirm = async () => true;
    try {
      cSub = 'expense'; expKind = 'advance'; render(); await sleep(100);
      const me = appData.advStaff.find((p) => p.name === 'Advance Test');
      const pick = document.getElementById('avp');
      if (![...pick.options].some((o) => o.value === String(me.id))) throw new Error('worker not offered');
      pick.value = String(me.id);
      document.getElementById('ava').value = '1500';
      document.getElementById('avn').value = 'owner agreed on phone';
      await saveCounterAdvance(); await sleep(150);
      if (!/Advance Test/.test(document.getElementById('advtable').textContent)) throw new Error('not listed on the screen');
      const expBefore = appData.expenses.filter((e) => e.date === today()).length;
      cSub = 'summary'; render(); await sleep(100);
      if (!/1,500/.test(document.getElementById('kpiadv').textContent)) throw new Error('Today tile');
      if (appData.expenses.filter((e) => e.date === today()).length !== expBefore) throw new Error('booked as an expense');
      // after a count, the day summary lists the advance under Money out, and the cash "out" includes it
      const cc = await window.db.cashCount({ counts: { Cash: 0 }, note: 'ui test' });
      if (!cc.ok) throw new Error(cc.error);
      await refresh();
      const sum = await window.db.daySummary(today());
      if (!sum.ok) throw new Error(sum.error);
      const cash = sum.data.methods.find((m) => m.method === 'Cash');
      if (!(cash.out >= 1500)) throw new Error('cash out does not include the advance: ' + cash.out);
      const doc = daySummaryDoc(today(), sum.data);
      return /Staff advances \\(Advance Test\\)/.test(doc) && /1,500/.test(doc);
    } finally {
      askConfirm = was; expKind = 'expense'; cSub = 'sale'; render();
    }`,
  ],
  [
    'who owes on a date: date box, every account in the Excel, balances + every statement workbook',
    `
    await window.db.unlock('1234'); mode = 'office'; bizF = counterBusiness(); await refresh();
    try {
      oTab = 'Reports'; rTab = 'custhist'; chCust = ''; agDate = ''; render();
      for (let i = 0; i < 40 && !document.getElementById('agtable'); i++) await sleep(100);
      if (!document.getElementById('agd') || document.getElementById('agd').value !== today()) throw new Error('date box');
      const n = document.querySelectorAll('#agbar button').length;
      if (n < 3) throw new Error('quick picks');
      // a day before anything was entered: nothing owed, still a table
      agDate = '2020-01-31'; reportPages.custhist(document.getElementById('rb'));
      for (let i = 0; i < 40 && !/31\\/01\\/2020/.test(document.getElementById('rb').textContent); i++) await sleep(100);
      agDate = today(); reportPages.custhist(document.getElementById('rb'));
      for (let i = 0; i < 40 && !document.getElementById('agall'); i++) await sleep(100);
      const B = await window.db.balancesAsOf({ side: 'ar', business: bizF, asOf: today() });
      const A = await window.db.allStatements({ side: 'ar', business: bizF });
      if (!B.ok || !A.ok) throw new Error(B.error || A.error);
      const counted = appData.parties.filter((p) => p.business === bizF && p.type !== 'supplier').length;
      if (B.data.rows.length !== counted) throw new Error('every customer listed: ' + B.data.rows.length + ' of ' + counted);
      const wb = XLSX.read(statementsWorkbook(B.data, A.data, agWords()), { type: 'array' });
      if (wb.SheetNames.join() !== 'Balances,Statements') throw new Error(wb.SheetNames.join());
      const bal = XLSX.utils.sheet_to_json(wb.Sheets.Balances, { header: 1 }).flat().join('|');
      if (!/Phone/.test(bal) || !/Balance/.test(bal)) throw new Error('balances sheet');
      // suppliers before the books started: a plain message, not zeros
      ageSide = 'ap'; agDate = '2020-01-31'; reportPages.ageing(document.getElementById('rb'));
      for (let i = 0; i < 40 && !document.getElementById('agnone') && !document.getElementById('agtable'); i++) await sleep(100);
      const cut = appData.meta.cutoff;
      if (cut && !document.getElementById('agnone')) throw new Error('supplier message before the cut-off');
      return true;
    } finally {
      ageSide = 'ar'; agDate = ''; await toggleMode();
    }`,
  ],
  [
    'month summary of products: insights card, every list, Excel workbook',
    `
    await window.db.unlock('1234'); mode = 'office'; bizF = 'pets_medic'; await refresh();
    try {
      oTab = 'Reports'; rTab = 'insights'; gpMonth = today().slice(0, 7); render();
      for (let i = 0; i < 50 && !document.getElementById('gpcard'); i++) await sleep(100);
      if (!document.getElementById('gpcard')) throw new Error('insights card');
      for (const b of document.querySelectorAll('#gpl button')) { b.click(); await sleep(50); }
      const wb = XLSX.read(gpWorkbook(gpData), { type: 'array' });
      if (!wb.SheetNames.includes('Not sold') || !wb.SheetNames.includes('All products')) throw new Error(wb.SheetNames.join());
      // the group page does not repeat it (owner, 2026-12-24)
      brPeriod = 'month'; openOwnerPage('Group');
      for (let i = 0; i < 60 && !document.getElementById('grptiles'); i++) await sleep(100);
      return !!document.getElementById('grptiles') && !document.getElementById('gpcard');
    } finally {
      gpList = 'high'; await toggleMode();
    }`,
  ],
];

(async () => {
  if (!EDGE) {
    console.error('Microsoft Edge (or Chrome) not found');
    process.exit(1);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-edge-'));
  const transfer = path.join(profile, 'inbound.pmtransfer');
  const server = spawn(process.execPath, [path.join(__dirname, 'ui-serve.js'), String(PORT)], {
    stdio: 'ignore',
    env: { ...process.env, UI_TRANSFER_FIXTURE: transfer },
  });
  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      '--edge-skip-compat-layer-relaunch',
      `--remote-debugging-port=${DEBUG}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  let failed = 0,
    browser = null;
  const errors = [];
  try {
    await waitFor(`http://127.0.0.1:${PORT}/`);
    const targets = await (await waitFor(`http://127.0.0.1:${DEBUG}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page');
    const c = (browser = await cdp(page.webSocketDebuggerUrl));
    // the files a step downloads must never land in the person's own Downloads folder
    await c.send('Browser.setDownloadBehavior', { behavior: 'deny' });
    c.on((m) => {
      if (m.method === 'Runtime.exceptionThrown')
        errors.push(
          m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text,
        );
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
        errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    });
    await c.send('Runtime.enable');
    await c.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
    await sleep(2500);
    for (let attempt = 0; ; attempt++) {
      const ready = await c.send('Runtime.evaluate', {
        expression:
          'typeof appData !== "undefined" && !!appData && !!document.querySelector(".ctabs")',
        returnByValue: true,
      });
      if (ready.result.value) break;
      if (attempt >= 100) throw new Error('POS did not finish opening');
      await sleep(100);
    }
    // confirm() / alert() would block a headless page: answer them.
    await c.send('Runtime.evaluate', {
      expression:
        'window.confirm = () => true; window.alert = () => {}; window.sleep = ms => new Promise(r => setTimeout(r, ms));' +
        // the app's own dialogs: keep the real ones for the dialog step, answer the rest
        " window.__ask = { askConfirm, askReason }; window.askConfirm = async () => true; window.__reasons = []; window.askReason = async (m) => { __reasons.push(m); return 'test reason'; };",
    });
    const stockSteps = require('./stock-steps');
    const financialSteps = require('./financial-steps');
    const salesSteps = require('./sales-steps');
    const daySteps = require('./daybook-steps');
    const reportSteps = require('./report-steps');
    const posSteps = require('./pos-steps');
    const steps = posOnly
      ? posSteps
      : reportsOnly
        ? reportSteps
        : dayOnly
          ? daySteps
          : salesOnly
            ? salesSteps
            : financialOnly
              ? financialSteps
              : stockOnly
                ? stockSteps
                : [
                    ...STEPS,
                    ...stockSteps,
                    ...financialSteps,
                    ...salesSteps,
                    ...daySteps,
                    ...reportSteps,
                    ...posSteps,
                  ];
    for (const [name, code, incoming] of steps) {
      if (incoming) fs.writeFileSync(transfer, JSON.stringify(incoming));
      const r = await c.send('Runtime.evaluate', {
        expression: `(async () => { ${code} })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      const ok = !r.exceptionDetails && r.result.value === true;
      if (!ok) failed++;
      console.log(
        `${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' — ' + (r.exceptionDetails?.exception?.description || JSON.stringify(r.result.value))}`,
      );
    }
  } catch (e) {
    failed++;
    console.error('FAIL setup —', e.message);
  } finally {
    // killing the launcher alone can leave Edge running, and the next run would meet this page
    if (browser) await Promise.race([browser.send('Browser.close').catch(() => {}), sleep(2000)]);
    browser?.close();
    edge.kill();
    server.kill();
    await sleep(500);
    // Edge may still hold its temporary profile for a moment; a folder left in Temp is harmless
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (e) {
      console.log(`(could not remove ${profile}: ${e.code})`);
    }
  }
  for (const e of errors) console.log('page error:', e);
  console.log(
    failed || errors.length
      ? `\n${failed} step(s) failed, ${errors.length} page error(s)`
      : '\nAll steps passed, no page errors',
  );
  process.exit(failed || errors.length ? 1 : 0);
})();
