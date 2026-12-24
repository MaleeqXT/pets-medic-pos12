'use strict';
module.exports = [
  [
    'POS Sale: search, quantity buttons, discount, customer, payments, clear and save',
    `
    for (let i = 0; i < 120 && typeof startApp !== 'function'; i++) await sleep(40);
    await window.db.unlock('1234');
    await window.db.setCounterBusiness('pets_medic');
    const saved = await window.db.saveProduct({code:'POS-UI',name:'POS click audit',unit:'PCS',sale_price:105.25,business:'pets_medic'});
    if (!saved.ok) throw Error(saved.error);
    mode='counter'; cSub='sale'; bill=null;
    await refresh(); render();
    window.posCheck = {
      el(selector) {
        const node = document.querySelector(selector);
        if (!node) throw Error('Missing ' + selector);
        return node;
      },
      async wait(check) {
        for (let i = 0; i < 100; i++) {
          const result = check();
          if (result) return result;
          await sleep(40);
        }
        throw Error('Timed out ' + check);
      },
      input(selector,value) {
        const node = this.el(selector);
        node.value = value;
        node.dispatchEvent(new Event('input',{bubbles:true}));
      }
    };
    const a=posCheck;
    const search = () => {a.input('#q','POS-UI'); a.el('#res .rtr').click();};
    search();
    a.el('[aria-label="One more"]').click();
    if (bill.lines[0].qty!==2) throw Error('Plus');
    a.el('[aria-label="One less"]').click();
    a.input('#ds0','0.25');
    if (billTotal()!==105) throw Error('Discount total');
    a.el('[aria-label="Remove"]').click();
    if (bill.lines.length) throw Error('Remove');
    search();
    const confirm=askConfirm;
    try {
      askConfirm=async()=>false;
      a.el('[onclick="clearBill()"]').click();
      await sleep(80);
      if (!bill.lines.length) throw Error('Cancelled clear lost bill');
      askConfirm=async()=>true;
      a.el('[onclick="clearBill()"]').click();
      await a.wait(()=>bill && !bill.lines.length);
    } finally { askConfirm=confirm; }
    search();
    a.el('[onclick="addCustQuick()"]').click();
    a.input('#pf_name','POS Click Customer');
    a.el('[onclick="saveProfile()"]').click();
    await a.wait(()=>appData.parties.some(p=>p.name==='POS Click Customer') && bill.customerId);
    a.input('#bp','110.50'); a.input('#bn','Counter note with "quotes"');
    render();
    if (a.el('#bp').value!=='110.50' || a.el('#bn').value!=='Counter note with "quotes"') throw Error('Draft details lost on redraw');
    for (const method of billModes()) {
      [...document.querySelectorAll('#pay button')].find(b=>b.textContent.trim().endsWith(method)).click();
      if (bill.mop!==method || a.el('#bp').disabled!==(method==='Credit')) throw Error('Payment button '+method);
    }
    a.el('#pay button:first-child').click();
    if (!a.el('#bchg').textContent.includes('5.25')) throw Error('Change lost paisas');
    a.el('.savebig').click();
    await a.wait(()=>appData.sales.some(s=>s.note==='Counter note with "quotes"'));
    return true;`,
  ],
  [
    'POS Sale: receipt preview and Return Items lookup, validation, posting and stock',
    `
    const a=posCheck;
    const sale=appData.sales.find(s=>s.note==='Counter note with "quotes"');
    const receipt = [...document.querySelectorAll('button.rcpt')].find(button =>
      button.getAttribute('onclick') === "previewReceipt('sales'," + sale.id + ")");
    receipt.click();
    await a.wait(()=>document.querySelector('#modalbg.show'));
    closeModal();
    a.el('[onclick="askReturn()"]').click();
    // no receipt: the sale is found by the item, the customer or the day
    const rows=()=>[...document.querySelectorAll('#rlist tbody tr')];
    const open=()=>{const i=returnList.findIndex(x=>x.s.id===sale.id); if(i<0) throw Error('sale not found'); return rows()[i].querySelector('button');};
    a.el('#rgo').click(); await sleep(50); if(!document.getElementById('rgo')) throw Error('nothing chosen must not save');
    if(!rows().length) throw Error('recent sales not listed');
    a.input('#rfind','no such thing'); if(rows().length) throw Error('found nothing?');
    a.input('#rfind','POS-UI'); open();
    a.input('#rday',addDays(today(),-400)); if(rows().length) throw Error('day');
    a.input('#rday',''); a.input('#rfind',prod(sale.lines[0].productId).name.toUpperCase()); open().click();
    if(a.el('#rqty').value!=='' || a.el('#rqty').placeholder!=='1' || a.el('#ramt').value!=='105.25') throw Error('the item chosen starts at 1 and the price paid');
    a.input('#rqty','2'); if(a.el('#ramt').value!=='210.5') throw Error('amount follows the quantity');
    a.input('#rwhy','POS test return');
    const stock = prod(sale.lines[0].productId).qty;
    a.el('#rgo').click();
    await sleep(100);
    if (appData.sales.some(s=>s.isReturn && s.returnOf===sale.id)) throw Error('Excess return accepted');
    a.input('#rqty',''); a.input('#ramt','500'); // blank = 1 a.el('#rgo').click(); await sleep(100);
    if (appData.sales.some(s=>s.isReturn && s.returnOf===sale.id)) throw Error('more than was paid accepted');
    a.input('#ramt','105.25'); a.el('#rgo').click();
    const returned=await a.wait(()=>appData.sales.find(s=>s.isReturn && s.returnOf===sale.id));
    return returned.total===-105.25 && prod(sale.lines[0].productId).qty===stock+1;`,
  ],
  [
    'Up / down arrows move the page and an open pop-up; a table on a phone gets its column names',
    `
    const a=posCheck, up=document.getElementById('goup'), down=document.getElementById('godown');
    const tall=document.createElement('div'); tall.style.height='4000px'; document.getElementById('view').append(tall);
    window.scrollTo(0,0);
    await a.wait(()=>!down.hidden && up.hidden);
    down.click(); await a.wait(()=>window.scrollY>50 && !up.hidden);
    window.scrollTo(0,99999); await a.wait(()=>down.hidden);
    openModal('<h3>Long</h3><div style="height:4000px"></div>');
    await a.wait(()=>!down.hidden && up.hidden);
    closeModal(); tall.remove(); window.scrollTo(0,0);
    const t=document.createElement('table');
    t.innerHTML='<thead><tr><th>Item</th><th>Price</th></tr></thead><tbody><tr><td>Cat food</td><td>850</td></tr></tbody>';
    if(!labelCells(t) || [...t.tBodies[0].rows[0].cells].map(c=>c.dataset.l).join()!=='Item,Price') throw Error('column names');
    return true;`,
  ],
  [
    'Returns: Today shows the money given back and an older sale; the dashboard tile opens the Returns page',
    `
    const a=posCheck;
    const ret=appData.sales.find(s=>s.isReturn && s.note==='POS test return'), sale=appData.sales.find(s=>!s.isReturn && s.id===ret.returnOf);
    const old=sale.date;
    try {
      sale.date=addDays(today(),-3); // the same return, of a sale made three days ago
      cSub='summary'; render();
      if(!a.el('#kpiret').textContent.includes(money(returnsOf(appData.sales.filter(s=>s.date===today() && s.business===shownBusiness())).total))) throw Error('tile '+a.el('#kpiret').textContent);
      if(!/earlier day/.test(a.el('#retnote').textContent)) throw Error('note '+a.el('#retnote').textContent);
      if(!document.getElementById('view').innerText.includes('sold '+formatDate(sale.date))) throw Error('row lacks the day sold');
      await window.db.post('sale',{business:sale.business,payment_method:'Cash',paid:105.25,lines:[{product_id:sale.lines[0].productId,qty:1,unit_price:105.25}]});
      await refresh();
      const open=appData.sales.filter(s=>!s.isReturn && !s.isReversal).sort((x,y)=>y.id-x.id)[0];
      const was=open.date; open.date=addDays(today(),-2);
      try { returnModal(open.id); if(!/today/.test(a.el('#rolder').textContent)) throw Error('hint'); } finally { open.date=was; closeModal(); }
    } finally { sale.date=old; }
    try {
    await window.db.unlock('1234'); mode='office'; bizF=sale.business; orPage='period'; orCur=null; await refresh(); openOwnerPage('OwnerReport');
    const tile=await a.wait(()=>document.querySelector('#orKpis [data-k="Returns"]'));
    if(!/Today: Rs \\d/.test(tile.textContent)) throw Error('dashboard tile '+tile.textContent);
    tile.querySelector('a').click();
    await a.wait(()=>document.querySelector('#rto .tablewrap'));
    const t=document.getElementById('rto').innerText;
    for(const w of ['POS test return','same day',prod(sale.lines[0].productId).name]) if(!t.includes(w)) throw Error(w+' missing: '+t);
    if(_reportData.Returns.rows.length!==document.querySelectorAll('#rto tbody tr').length) throw Error('excel rows');
    } finally { orPage='period'; mode='counter'; await refresh(); cSub='sale'; render(); }
    return true;`,
  ],
  [
    'POS Sale: each configured payment method records the right paid amount',
    `
    const a=posCheck;
    const customer=appData.parties.find(p=>p.name==='POS Click Customer');
    for (const method of billModes()) {
      a.input('#q','POS-UI');a.el('#res .rtr').click();
      const select=a.el('#bc');
      select.value=customer.id;
      select.dispatchEvent(new Event('change',{bubbles:true}));
      const button=[...document.querySelectorAll('#pay button')].find(b=>b.textContent.trim().endsWith(method));
      button.click();
      const note='POS method '+method;
      a.input('#bn',note);
      const balance=party(customer.id).balance;
      a.el('.savebig').click();
      const entry=await a.wait(()=>appData.sales.find(row=>row.note===note));
      if (entry.total!==105.25 || entry.mop!==method || entry.paid!==(method==='Credit'?0:105.25))
        throw Error('Wrong sale posting for '+method);
      const expected=balance+(method==='Credit'?105.25:0);
      if (Math.abs(party(customer.id).balance-expected)>0.001) throw Error('Wrong customer balance for '+method);
    }
    return true;`,
  ],
  [
    'POS navigation: each visible tab and More item opens its matching screen',
    `
    const a=posCheck;
    const actions=counterActs().slice();
    for (const [key,,,visible] of actions) {
      if (!visible) a.el('.ctabs button[onclick*="moreMenu"]').click();
      const selector=visible?'.ctabs button':'#moremenu button';
      const button=[...document.querySelectorAll(selector)].find(node=>
        node.getAttribute('onclick').includes("openCounter('"+key+"')"));
      if (!button) throw Error('Missing navigation '+key);
      button.click();
      await a.wait(()=>counterMenuOf(cSub)===key);
      if (document.querySelector('#moremenu')) throw Error('Menu stayed open');
    }
    a.el('.ctabs button:first-child').click();
    return !!a.el('#q');`,
  ],
  [
    'POS OPD: service and medicine controls, draft, credit and single posting',
    `
    const a=posCheck;
    a.el('.ctabs [onclick*="opd"]').click();
    a.input('#op','POS OPD patient');
    a.input('#oc',24.75); a.input('#on','OPD click test'); a.input('#opd_paid',10.25);
    const service=a.el('#os');
    if(service.options.length>1) {
      service.value=service.options[1].value;service.dispatchEvent(new Event('change'));
      a.el('#osl button.del').click();
      if(visit.services.length)throw Error('service remove');
    }
    a.el('[onclick="addVL()"]').click();
    a.el('#om button.del').click();
    a.el('[onclick="addVL()"]').click();
    const product=appData.products.find(p=>p.code==='POS-UI');
    const medicine=a.el('#om select');
    medicine.value=product.id;medicine.dispatchEvent(new Event('change'));
    if(visit.products[0].price!==105.25)throw Error('medicine price');
    render();
    if(a.el('#on').value!=='OPD click test' || a.el('#opd_paid').value!=='10.25')throw Error('OPD draft');
    for(const method of appData.settings.paymentModes) {
      [...document.querySelectorAll('#opay button')].find(b=>b.textContent===method).click();
      if(visit.mop!==method || a.el('#opd_paid').disabled!==(method==='Credit'))throw Error(method);
    }
    a.el('#opay button:first-child').click();
    a.input('#opd_paid','');
    const stock=prod(product.id).qty;
    const save=a.el('[onclick="saveVisit()"]');save.click();save.click();
    const row=await a.wait(()=>appData.opd.find(o=>o.patientName==='POS OPD patient'));
    return opdTotal(row)===130 && prod(product.id).qty===stock-1 &&
      appData.opd.filter(o=>o.patientName==='POS OPD patient').length===1;`,
  ],
  [
    'POS OPD: customer and pet details are saved with the visit, found again and corrected',
    `
    const a=posCheck, change=(s,v)=>{const e=a.el(s);e.value=v;e.dispatchEvent(new Event('change'));};
    const owner=()=>appData.parties.filter(p=>p.name==='POS Pet Owner');
    const visits=()=>appData.opd.filter(o=>o.customerId===owner()[0]?.id).length;
    a.el('.ctabs [onclick*="opd"]').click(); a.input('#oc',500);
    if(a.el('#opdwho').open) throw Error('customer and pet start folded');
    a.input('#opsp','Cat'); await saveVisit();
    if(!a.el('#opdwho').open) throw Error('something missing opens the fold');
    if(owner().length)throw Error('saved with no names');
    a.input('#op','Mimi'); await saveVisit();
    if(appData.pets.some(p=>p.name==='Mimi'))throw Error('a pet with no owner');
    a.input('#oname','POS Pet Owner');a.input('#ophone','0300-5551234');a.input('#oaddr','Block A');
    a.input('#opy',2.5);a.input('#opsx','Female');a.input('#ow',4.2);
    render(); if(a.el('#oname').value!=='POS Pet Owner'||a.el('#opy').value!=='2.5')throw Error('draft');
    a.el('[onclick="saveVisit()"]').click(); await a.wait(()=>visits()===1&&!visitInProgress);
    let c=owner()[0], pet=petsOf(c.id)[0];
    if(c.address!=='Block A'||c.business!=='pets_medic'||pet.species!=='Cat'||pet.sex!=='Female'||petAge(pet.birthDate).age!=='2.5')throw Error('details '+JSON.stringify([c,pet]));
    if(appData.opd.at(-1).petId!==pet.id)throw Error('visit not under the pet');
    a.input('#oc',500);a.input('#oname','Typed again');a.input('#ophone','+92 300 5551234');a.input('#op','mimi');
    a.el('[onclick="saveVisit()"]').click();
    await a.wait(()=>visits()===2&&!visitInProgress); c=owner()[0];
    if(petsOf(c.id).length!==1||c.phone!=='0300-5551234'||appData.parties.some(p=>p.name==='Typed again'))throw Error('saved twice');
    await window.db.savePet({id:pet.id,party_id:c.id,name:pet.name,species:pet.species,sex:pet.sex,birth_date:pet.birthDate,breed:'Persian'}); await refresh(); // the form has no breed box and must not wipe it
    change('#ocu',c.id);change('#opp',pet.id);
    if(!a.el('#oname').parentNode.hidden||a.el('#op').value!=='Mimi')throw Error('saved details not shown');
    a.input('#oc',500);a.input('#oaddr','Block B');a.input('#opsp','Dog');
    a.el('[onclick="saveVisit()"]').click(); await a.wait(()=>visits()===3&&!visitInProgress);
    const now=petsOf(c.id)[0];
    return owner()[0].address==='Block B' && owner()[0].phone==='0300-5551234' && now.species==='Dog' && now.breed==='Persian' && now.birthDate===pet.birthDate;`,
  ],
  [
    'POS Expense: invalid amount and saved expense with selected category and method',
    `
    const a=posCheck;
    a.el('.ctabs [onclick*="expense"]').click();
    a.el('#expkind button:first-child').click();
    a.input('#en','POS expense click test');
    const before=appData.expenses.length;
    a.input('#ea',-1);
    a.el('[onclick="saveExp()"]').click();
    if(appData.expenses.length!==before)throw Error('negative expense');
    a.input('#ea',12.75);
    const category=a.el('#ec').value;
    a.el('[onclick="saveExp()"]').click();
    const row=await a.wait(()=>appData.expenses.find(e=>e.note==='POS expense click test'));
    const staff=await window.db.saveStaff({name:'POS Click Staff',role:'staff',business:'pets_medic',salary:20000});
    if(!staff.ok)throw Error(staff.error);
    await refresh();render();
    a.el('#expkind button:nth-child(2)').click();
    a.el('#avp').value=appData.advStaff.find(p=>p.name==='POS Click Staff').id;
    a.input('#ava',20.25); a.input('#avn','POS advance click test');
    a.el('[onclick="saveCounterAdvance()"]').click();
    await a.wait(()=>appData.advances.some(entry=>entry.note==='POS advance click test'));
    a.el('#expkind button:first-child').click();
    return row.amount===12.75 && row.cat===category && a.el('#etoday').textContent.includes('POS expense click test');`,
  ],
  [
    'POS Recovery: customer balance, bank reference and duplicate submission',
    `
    const a=posCheck, customer=appData.parties.find(p=>p.name==='POS Click Customer');
    a.el('.ctabs [onclick*="recovery"]').click();
    const select=await a.wait(()=>document.querySelector('#rc'));select.value=customer.id;select.dispatchEvent(new Event('change'));
    const method=a.el('#rm');method.value='Bank';method.dispatchEvent(new Event('change'));
    const original=call;
    try {
      let release;
      call=(name,...args)=>name==='pickReceipt'
        ? new Promise(resolve=>{release=resolve;})
        : original(name,...args);
      a.el('[onclick="rcPickReceipt()"]').click();
      method.value='Cash';method.dispatchEvent(new Event('change'));
      method.value='Bank';method.dispatchEvent(new Event('change'));
      release({name:'stale bank photo.png',token:'test'});
      await sleep(30);
      if(rcReceipt || a.el('#rbp').textContent!=='optional')throw Error('stale attachment');
    } finally {call=original;}
    a.input('#ra',15.25);a.input('#rn','POS recovery click test');
    const before=appData.payments.length;
    a.el('[onclick="saveRecovery()"]').click();
    await a.wait(()=>!recoveryInProgress);
    if(appData.payments.length!==before || !a.el('#rbr'))throw Error('missing bank reference');
    a.input('#rbr','POS-AUDIT-BANK-1');
    const balance=party(customer.id).balance;
    const save=a.el('[onclick="saveRecovery()"]');save.click();save.click();
    await a.wait(()=>appData.payments.some(p=>p.bankRef==='POS-AUDIT-BANK-1'));
    return appData.payments.length===before+1 && Math.abs(party(customer.id).balance-(balance-15.25))<0.001;`,
  ],
  [
    'POS Recovery: credit sale appears in the customer list and cash plus bank settles it',
    `
    const a=posCheck;
    const created=await window.db.saveParty({name:'Recovery Credit Audit',type:'customer',business:'pets_medic'});
    if(!created.ok)throw Error(created.error);
    await refresh();
    a.el('.ctabs button:first-child').click();
    const id=appData.parties.find(p=>p.name==='Recovery Credit Audit').id;
    a.input('#q','POS-UI');a.el('#res .rtr').click();
    const customer=a.el('#bc');customer.value=id;customer.dispatchEvent(new Event('change',{bubbles:true}));
    [...document.querySelectorAll('#pay button')].find(b=>b.textContent.endsWith('Credit')).click();
    a.el('.savebig').click();
    await a.wait(()=>party(id).balance===105.25);
    const open=async()=>{
      a.el('.ctabs [onclick*="recovery"]').click();
      const select=await a.wait(()=>document.querySelector('#rc'));
      const option=[...select.options].find(o=>o.value===String(id));
      if(!option)throw Error('Credit customer missing');
      select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));
      return option.textContent;
    };
    if(!(await open()).includes('105.25'))throw Error('Credit balance absent');
    a.input('#ra','40.25');a.input('#rn','Recovery E2E cash');
    a.el('#rcSave').click();
    await a.wait(()=>party(id).balance===65);
    const cash=appData.payments.find(p=>p.note==='Recovery E2E cash');
    if(cash?.mop!=='Cash'||cash.amount!==40.25)throw Error('Wrong cash entry');
    if(!(await open()).includes('65'))throw Error('Cash reduction missing from picker');
    const method=a.el('#rm');method.value='Bank';method.dispatchEvent(new Event('change',{bubbles:true}));
    a.input('#ra','65');a.input('#rbr','RECOVERY-E2E-65');a.input('#rn','Recovery E2E bank');
    a.el('#rcSave').click();
    await a.wait(()=>party(id).balance===0);
    const bank=appData.payments.find(p=>p.bankRef==='RECOVERY-E2E-65');
    if(bank?.mop!=='Bank'||bank.amount!==65)throw Error('Wrong bank entry');
    if(!(await open()).includes('no balance'))throw Error('Settled customer still shown as owing');
    await a.wait(()=>document.querySelector('#rstmt .pconly')?.shadowRoot?.textContent.includes('Recovery Credit Audit'));
    // Today: the day as a PDF in one click
    { a.el('.ctabs [onclick*="summary"]').click(); let pdf=null; const keep=saveDocPdf; saveDocPdf=(body,name)=>{pdf={body,name};};
      try{a.el('#daypdf').click(); await a.wait(()=>pdf&&!a.el('#daypdf').disabled);}finally{saveDocPdf=keep;}
      if(!/^Day report /.test(pdf.name)||!/Day report/.test(pdf.body)||!/Recovery Credit Audit/.test(pdf.body)||/Day by day/.test(pdf.body))throw Error('day report '+pdf.name);
      await open(); await a.wait(()=>document.querySelector('#recins')?.innerText.includes('Recovery Credit Audit')); }
    // left side: only the form and insights about this customer
    if(document.querySelectorAll('.recleft > .scr').length!==2||/Who owes|Recoveries today/.test(a.el('.recleft').innerText))throw Error('extra boxes');
    const seen=a.el('#recins').innerText.replace(/\\s+/g,' ');
    for(const w of ['Recovery Credit Audit','Nothing owed','Last payment Rs 65','Paid so far Rs 105.25 100% of Rs 105.25','New credit, last 30 days Rs 105.25'])if(!seen.includes(w))throw Error('insights lack '+w+': '+seen);
    const other=a.el('#rc');other.value='';other.dispatchEvent(new Event('change',{bubbles:true}));
    return /Choose a customer/.test(a.el('#recins').innerText);`,
  ],
  [
    'POS Recovery: a reversal saved by someone else is seen before the advance question',
    `
    const a=posCheck;
    const created=await window.db.saveParty({name:'Recovery Stale Audit',type:'customer',business:'pets_medic'});
    if(!created.ok)throw Error(created.error);
    await refresh();
    const id=appData.parties.find(p=>p.name==='Recovery Stale Audit').id;
    const sale=await window.db.post('sale',{business:'pets_medic',payment_method:'Credit',customer_id:id,
      lines:[{product_id:appData.products.find(p=>p.code==='POS-UI').id,qty:1}]});
    if(!sale.ok)throw Error(sale.error);
    const paid=await window.db.post('payment',{party_id:id,direction:'in',amount:105.25,payment_method:'Cash',note:'stale paid'});
    if(!paid.ok)throw Error(paid.error);
    await refresh();
    a.el('.ctabs [onclick*="recovery"]').click();
    const select=await a.wait(()=>document.querySelector('#rc'));
    select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));
    // another person reverses the payment; this screen has not been told
    const back=await window.db.reverse('payments',paid.data,'stale check');
    if(!back.ok)throw Error(back.error);
    a.input('#ra','105.25');a.input('#rn','stale recovery');
    const oldConfirm=askConfirm;let asked=false;
    try {
      askConfirm=async()=>{asked=true;return false;};
      a.el('#rcSave').click();
      await a.wait(()=>appData.payments.some(p=>p.note==='stale recovery'));
    } finally {askConfirm=oldConfirm;}
    if(asked)throw Error('asked about an advance on an old balance');
    return party(id).balance===0;`,
  ],
  [
    'POS Recovery: select a zero-balance customer and explicitly approve an advance',
    `
    const a=posCheck;
    const created=await window.db.saveParty({name:'Recovery Advance Audit',type:'customer',business:'pets_medic'});
    if(!created.ok)throw Error(created.error);
    await refresh();render();
    const select=await a.wait(()=>document.querySelector('#rc'));
    select.value='';select.dispatchEvent(new Event('change',{bubbles:true}));
    if(!a.el('#rcSave').disabled)throw Error('Save enabled with no customer');
    const target=appData.parties.find(p=>p.name==='Recovery Advance Audit');
    select.value=target.id;select.dispatchEvent(new Event('change',{bubbles:true}));
    if(!a.el('#rbi').innerText.includes('recorded as an advance'))throw Error('advance explanation');
    a.input('#ra','25.50');a.input('#rn','POS test advance');
    const before=appData.payments.length, oldConfirm=askConfirm;
    try {
      askConfirm=async()=>false;
      a.el('#rcSave').click();
      await a.wait(()=>!recoveryInProgress);
      if(appData.payments.length!==before)throw Error('cancelled advance posted');
      askConfirm=async()=>true;
      a.el('#rcSave').click();
      await a.wait(()=>party(target.id).balance===-25.50);
      return appData.payments.length===before+1;
    } finally {askConfirm=oldConfirm;}`,
  ],
  [
    'POS on a phone: the bar to the bill, no zoom, the keyboard stays away',
    `
    const keep={bill,seen:billInView,touch:window.matchMedia,sub:cSub};
    try{
      cSub='sale';bill=null;render();
      const p=appData.products.find(p=>p.business===shownBusiness()&&!p.sellByWeight);
      addToBill(p.id);addToBill(p.id);
      billInView=false;drawBillBar();
      const bar=document.getElementById('billbar');
      if(bar.hidden||!/1 item/.test(bar.textContent)||!bar.textContent.includes(document.getElementById('btot').textContent))throw Error('bar: '+bar.textContent);
      if((getComputedStyle(bar).display==='none')!==(innerWidth>=900))throw Error('the bar is for phones only');
      billInView=true;drawBillBar();if(!bar.hidden)throw Error('bar over the bill');
      const q=document.getElementById('q');
      q.blur();focusBox(q);if(document.activeElement!==q)throw Error('PC: ready to type');
      window.matchMedia=()=>({matches:true});
      q.blur();addToBill(p.id);if(document.activeElement===q)throw Error('phone: the keyboard opened');
      return true;
    }finally{window.matchMedia=keep.touch;bill=keep.bill;cSub=keep.sub;render();}`,
  ],
  [
    'on a phone: every price is in reach, the app icon is offered, the period report fits',
    `
    const t=document.createElement('table');t.innerHTML='<thead><tr><th>Name</th><th>Price</th></tr></thead><tbody><tr><td><input value="A"></td><td><input value="10"></td></tr></tbody>';
    const wrap=document.createElement('div');wrap.className='pswrap';wrap.append(t);document.body.append(wrap);
    try{if(!labelCells(t)||t.rows[1].cells[1].dataset.l!=='Price')throw Error('price sheet as cards');}finally{wrap.remove();}
    const keep=[window.PM_WEB,window.installPrompt];
    try{
      window.PM_WEB=true;if(!installBox().includes('installApp()'))throw Error('no button for the icon');
      window.installPrompt=null;await installApp();
      if(document.querySelectorAll('#modal .steps li').length!==3)throw Error('steps to add the icon');
      closeModal();
      let asked=0;window.installPrompt={prompt(){asked++},userChoice:Promise.resolve({outcome:'dismissed'})};
      await installApp();if(asked!==1||window.installPrompt)throw Error('the browser asks once');
    }finally{[window.PM_WEB,window.installPrompt]=keep;closeModal();}
    if(!SCREEN_CSS.includes('max-width:599px'))throw Error('documents on a phone');
    return true;`,
  ],
  [
    'POS Stock: filters, delivery search, quantity edit, remove and owner queue',
    `
    const a=posCheck;
    a.el('.ctabs [onclick*="stock"]').click();
    for(let i=0;i<document.querySelectorAll('#stkseg button').length;i++)
      document.querySelectorAll('#stkseg button')[i].click();
    // stock out is the owner's page (2026-12-24)
    if(document.querySelector('#stkparts [data-k=out]'))throw Error('no stock out for the cashier');
    // from the list of items straight to the form, and taken off again
    a.el('#stkparts [data-k=have]').click();
    a.el('#stkl [onclick^="stockInFor("]').click();
    if(!a.el('#rvl .rvline'))throw Error('cashier stock in');
    a.el('#rvl button.del').click();
    const supplier=a.el('#rvs');
    if(supplier.options.length>1)supplier.selectedIndex=1;
    a.input('#rvq','POS-UI');a.el('#rvr .resrow').click();
    a.input('#rvq','POS-UI');a.el('#rvr .resrow').click();
    a.input('#rvqty0','0'); a.el('#rvsave').click();
    if (saving || !rcvDraft.lines.length) throw Error('empty delivery submitted');
    a.input('#rvqty0','1.5'); a.el('#rvsave').click();
    if (saving || !rcvDraft.lines.length) throw Error('half a piece submitted');
    // counted in boxes: 2 boxes of 6 = 12; then back to pieces
    a.el('#rvl .rvhow .link').click();a.input('#rvqty0','2');a.input('#rvsize0','6');
    if(!/12 pieces/.test(a.el('#rvsum0').textContent))throw Error('boxes');
    a.el('#rvl .rvhow .link').click();
    a.input('#rvqty0','2');a.input('#rvb','POS-AUDIT-DELIVERY');
    if(supplier.options.length<2)a.input('#rvsname','Audit Seller');
    const rvWas=prod(rcvDraft.lines[0].productId).qty;
    a.el('#rvsave').click();
    const row=await a.wait(()=>appData.stockReceipts.find(r=>r.billNo==='POS-AUDIT-DELIVERY'));
    await a.wait(()=>document.querySelector('#rvlist'));
    // one searchable list: by bill number, by item with its total, and nothing for a wrong word
    a.input('#seq','audit-delivery');
    if(document.querySelectorAll('#rvlist tbody tr').length!==1)throw Error('entry search');
    a.input('#seq','no such thing');
    if(document.querySelector('#rvlist'))throw Error('wrong search');
    a.input('#seq',row.no);
    if(!/came 1 time: 2 pieces/.test(a.el('.setotal').textContent))throw Error('entry total');
    a.el('#rvlist [onclick^="stockEntryBill"]').click();
    const paper=a.el('#seDoc').shadowRoot.textContent;
    if(!/Bill of entry/.test(paper)||!paper.includes(row.no)||!/2 pieces/.test(paper)||/cost/i.test(paper))throw Error('bill of entry');
    closeModal();a.input('#seq','');
    // the day report and its Excel sheet name the delivery
    const stock=await loadStock(today(),today());
    if(!/POS-AUDIT-DELIVERY/.test(stockHtml(stock))||!/Added to stock/.test(stockHtml(stock)))throw Error('day report');
    if(!stockSheet(stock,'').blocks[0].rows.length)throw Error('excel');
    // in stock at once: the cashier does not wait for the owner
    if(prod(row.lines[0].productId).qty!==rvWas+2)throw Error('not in stock');
    return row.status==='pending' && row.lines[0].qty===2;`,
  ],
  [
    'POS More: accounts search, profile, statement, reminders and transfer validation',
    `
    const a=posCheck;
    const open=key=>{
      a.el('.ctabs button[onclick*="moreMenu"]').click();
      const button=[...document.querySelectorAll('#moremenu button')].find(b=>b.getAttribute('onclick').includes("openCounter('"+key+"')"));
      if(!button)throw Error(key);
      button.click();
    };
    open('accounts');
    await a.wait(()=>document.querySelector('#acq'));a.input('#acq','POS Click Customer');
    const actions=[...a.el('#acl').querySelectorAll('button')];
    actions.find(b=>b.textContent.trim()==='profile').click();
    if(a.el('#pf_name').value!=='POS Click Customer')throw Error('wrong profile');
    closeModal();
    actions.find(b=>b.textContent.trim()==='statement').click();
    await a.wait(()=>document.querySelector('#modalbg.show'));closeModal();
    a.el('#acseg [data-k=supplier]').click();
    a.el('#acseg [data-k=customer]').click();
    open('reminders');
    a.el('#remseg [data-k=pet]').click();
    a.el('#remseg [data-k=balance]').click();
    const customer=appData.parties.find(p=>p.name==='POS Click Customer');
    a.el('#reml [onclick*=",'+customer.id+')"]').click();
    if(!a.el('#rm_text').value.includes(customer.name))throw Error('wrong reminder');
    closeModal();
    open('transfers');
    a.input('#trq','POS-UI');
    a.el('#trq').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    a.input('#trl input[type=number]',99999);
    if(!a.el('#trsend').disabled)throw Error('allowed overstock transfer');
    a.el('#trl button.del').click();
    return a.el('#trsend').disabled;`,
  ],
  [
    'POS More Transfers: partial receive, duplicate rejection, send and delivery note',
    `
    const a=posCheck;
    const product=appData.products.find(p=>p.code==='POS-UI');
    const start=product.qty;
    const open=a.el('[onclick="receiveTransfer()"]');
    open.click();
    await a.wait(()=>document.querySelector('#modalbg.show .trrc'));
    a.input('.trrc','30');
    a.el('[onclick="confirmReceive()"]').click();
    if(prod(product.id).qty!==start)throw Error('accepted excess');
    a.input('.trrc','20');a.input('#trxn','Counter partial delivery');
    a.el('[onclick="confirmReceive()"]').click();
    await a.wait(()=>prod(product.id).qty===start+20);
    a.el('[onclick="receiveTransfer()"]').click();
    await sleep(300);
    if(document.querySelector('#modalbg.show .trrc'))throw Error('duplicate transfer accepted');
    a.el('#trto button').click();
    a.input('#trq','POS-UI');a.el('#trr .resrow').click();
    a.input('#trl input[type=number]','2');a.input('#trn','POS-audit-outgoing');
    a.el('#trsend').click();
    await a.wait(()=>prod(product.id).qty===start+18);
    const print=await a.wait(()=>document.querySelector('#modalbg.show [onclick*="printTransferNote"]'));
    a.el('#modal [onclick*="saveTransferNote"]').click();
    print.click();closeModal();
    return appData.transfers.some(t=>t.direction==='out' && t.note==='POS-audit-outgoing');`,
    {
      format: 'petsmedic-transfer-v1',
      transfer_no: 'POS-AUDIT-IN-1',
      date: new Date().toISOString().slice(0, 10),
      business: 'pets_medic',
      from_branch: { id: 2, name: 'Queens Road' },
      to_branch: { id: 1, name: 'Satellite Town' },
      lines: [{ code: 'POS-UI', name: 'POS click audit', qty: 25, cost: 0, unit: 'PCS' }],
    },
  ],
  [
    'POS Today: 20 entries on the screen, all of them and the most sold items in full screen',
    `
    const a=posCheck;
    const keep=appData.sales, p=appData.products.find(x=>x.code==='POS-UI');
    const bill=(id,qty,more={})=>({id,date:today(),time:'10:'+String(id%60).padStart(2,'0'),customerId:null,business:'pets_medic',
      lines:[{productId:p.id,qtyBase:qty,price:10,disc:0,amount:10*qty}],subtotal:10*qty,discount:0,total:10*qty,paid:10*qty,mop:'Cash',note:'',...more});
    appData.sales=[...Array(30)].map((_,i)=>bill(90001+i,2)).concat(bill(90040,-5,{isReturn:true,table:'sale_returns'}));
    const want=55+appData.opd.filter(s=>s.date===today()&&s.business==='pets_medic')
      .flatMap(s=>[...(s.lines||[]),...(s.products||[])]).filter(l=>l.productId===p.id).reduce((t,l)=>t+l.qtyBase,0);
    openCounter('summary'); render();
    const btn=a.el('#dayfull'), card=btn.closest('.scr');
    const shown=card.querySelectorAll('tbody tr').length;
    btn.click();
    const all=document.querySelectorAll('#flt tbody tr').length, top=a.el('#topsold').innerText;
    const total=+a.el('#modal').innerText.match(/(\\d+) entries/)[1];
    a.input('#flq','return'); const found=[...document.querySelectorAll('#flt tbody tr')].filter(r=>!r.hidden).length;
    closeModal(); appData.sales=keep; render();
    if(shown!==20) throw Error('shown '+shown);
    if(all!==total||all<31) throw Error('full screen '+all+' of '+total);
    if(!top.replace(/\\s+/g,' ').includes(p.name+' '+formatQty(want)+' ')) throw Error('most sold '+want+' '+top.replace(/\\s+/g,' '));
    return found===1;`,
  ],
  [
    'POS Today: only today, its PDF, period report, counted drawer and day closing',
    `
    const a=posCheck;
    a.el('.ctabs [onclick*="summary"]').click();
    const confirm = askConfirm;
    try {
      if(isDayClosed(today())) {
        a.el('[onclick^="reopenDayModal"]').click();
        a.input('#rdn','Continue counter controls test');
        a.el('#modal [onclick^="reopenDay("]').click();
        await a.wait(()=>!isDayClosed(today()));
      }
      if(document.querySelector('#view input[type=date]'))throw Error('Today shows only today');
      const realPdf=saveDocPdf; let day;
      try { saveDocPdf=(doc,name)=>{day=[docPrintPage(doc,name),name];}; a.el('#daypdf').click(); await a.wait(()=>day); } finally {saveDocPdf=realPdf;}
      if(!day[1].startsWith('Day report')||!day[0].startsWith('<!--report-page:')||!day[0].includes('Sales summary')) throw Error('day PDF');
      a.el('#dayperiod').click();
      for(const button of document.querySelectorAll('[data-cr]'))button.click();
      a.el('#crAll').click();
      const oldSave=saveFile, oldCall=call, oldPdf=saveDocPdf;
      let workbook, print, pdf;
      try {
        saveFile=(_name,data)=>{workbook=XLSX.read(data,{type:'array'});};
        call=async(name,...args)=>{if(name==='printDoc')print=args[0];else return oldCall(name,...args);};
        saveDocPdf=(doc)=>{pdf=doc;};
        a.el('#crXls').click();a.el('#crPdf').click();a.el('#crPrint').click();
        await a.wait(()=>workbook && print && pdf); // they wait for the credit customers
        if(!workbook.SheetNames.includes('Credit customers'))throw Error('period report outputs');
      } finally {saveFile=oldSave;call=oldCall;saveDocPdf=oldPdf;}
      closeModal();
      const count = a.el('.ccin[data-m="Cash"]');
      count.value=0; a.input('#ccn','POS audit count');
      const before=appData.cashCounts.length;
      askConfirm=async()=>true;
      const save=a.el('[onclick="saveCashCount()"]');save.click();save.click();
      await a.wait(()=>appData.cashCounts.length>before);
      if(appData.cashCounts.length!==before+1)throw Error('duplicate counts');
      a.el('button[onclick^="closeDay("]').click();
      await a.wait(()=>isDayClosed(today()));
      await a.wait(()=>document.querySelector('#modalbg.show #dsDoc'));
      closeModal();
      return true;
    } finally {askConfirm=confirm;}`,
  ],
];
