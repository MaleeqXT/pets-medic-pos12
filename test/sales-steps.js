'use strict';
// node test/ui-browser.js --sales uses a temporary database and an isolated browser profile.
module.exports = [
  [
    'Numbers: the counter finds an invoice, an order and a payment by number',
    `
    await window.db.unlock('1234'); mode='office'; bizF='pets_medic';
    const must=async(p)=>{const r=await p;if(!r.ok)throw Error(r.error);return r.data;};
    await must(window.db.saveParty({name:'Number Test',business:bizF,type:'customer',phone:'03001112229'}));
    await must(window.db.saveProduct({name:'Number Food',code:'NF-1',business:bizF,unit:'PCS',sale_price:250}));
    await refresh();
    const c=appData.parties.find(p=>p.name==='Number Test').id, p=appData.products.find(x=>x.code==='NF-1').id;
    const sid=await must(window.db.post('sale',{business:bizF,customer_id:c,payment_method:'Credit',paid:0,is_credit:true,lines:[{product_id:p,qty:2,unit_price:250}]}));
    const pid=await must(window.db.post('payment',{business:bizF,party_id:c,direction:'in',amount:100,payment_method:'Cash'}));
    mode='counter'; bizF='pets_medic'; await refresh(); cSub='sale'; render(); await sleep(150);
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true})); await sleep(120);
    const q=document.getElementById('fdq'); if(!q) throw Error('Ctrl+K opens the search');
    const look=(t)=>{q.value=t;drawDocHits();return document.getElementById('fdr').innerText;};
    const inv=newNo('sales',sid), rec=newNo('payments',pid,{direction:'in'});
    if(!/^INV-B\\d+-\\d{6}$/.test(inv)||!look(inv).includes(inv)||!look(inv).includes('Number Test')) throw Error('invoice '+look(inv));
    if(!look(rec).includes('Payment received')) throw Error('payment '+look(rec));
    if(docHits.length!==1) throw Error('one hit for a full number');
    if(!look('INV-B9-000001').includes('Nothing found')) throw Error('nothing for a wrong number');
    look(inv); openDocHit(0); await sleep(500);
    if(!document.getElementById('modal').querySelector('.rcpt, iframe, [id^=rcp], div')||!document.getElementById('modalbg').classList.contains('show')) throw Error('opens the receipt');
    closeModal(); await partyLedgerModal(c);
    const t=document.getElementById('pltable').innerText;
    if(!t.includes(inv)||!t.includes(rec)) throw Error('ledger '+t);
    closeModal(); return true;`,
  ],
  [
    'Statement: a credit sale shows its items, barcode, date, time and the total credit',
    `
    await window.db.unlock('1234'); mode='office'; bizF='pets_medic';
    const must=async(p)=>{const r=await p;if(!r.ok)throw Error(r.error);return r.data;};
    await must(window.db.saveParty({name:'Udhar Test',business:bizF,type:'customer',phone:'03001112223'}));
    await must(window.db.saveProduct({name:'Cat Food 1kg',code:'8961234567890',business:bizF,unit:'PCS',sale_price:250}));
    await refresh();
    const c=appData.parties.find(p=>p.name==='Udhar Test').id, p=appData.products.find(x=>x.code==='8961234567890').id;
    const sell=(qty,paid,method)=>must(window.db.post('sale',{business:bizF,customer_id:c,payment_method:method,paid,is_credit:true,lines:[{product_id:p,qty,unit_price:250}]}));
    await sell(2,0,'Credit');
    await sell(4,400,'Cash');
    const wrong=await sell(1,0,'Credit');
    await must(window.db.reverse('sales',wrong,'typed twice'));
    await must(window.db.post('payment',{business:bizF,party_id:c,direction:'in',amount:300,payment_method:'Cash'}));
    await refresh(); window.udhar=c;
    for (const m of ['office','counter']) {
      mode=m; render(); await partyLedgerModal(c);
      const t=document.getElementById('pltable').innerText, f=document.getElementById('plfigs').innerText.replace(/\\s+/g,' ');
      for (const w of ['Cat Food 1kg','Barcode 8961234567890','2 × 250 = 500','Bill 1,000, paid 400, on credit 600',formatDate(today())])
        if(!t.includes(w)) throw Error(m+' statement lacks '+w+': '+t);
      if(!/\\d\\d:\\d\\d/.test(t)) throw Error('time missing');
      if(!/1,100.*300.*800/.test(f)) throw Error('totals '+f); // the reversed bill is not counted
    }
    mode='counter'; bizF='pets_medic'; closeModal(); cSub='sale'; render(); await sleep(100);
    // nothing typed: blank, no suggestions (owner, 2026-12-24); a search finds the item, a click adds it
    if(document.getElementById('res').innerHTML) throw Error('blank until something is typed');
    drawRes('cat food'); const hit=[...document.querySelectorAll('#res .rtr')].find(x=>x.innerText.includes('Cat Food 1kg'));
    hit.click(); if(bill.lines.length!==1||bill.lines[0].productId!==p) throw Error('click adds the item');
    bill=null;
    const r=_reportData['Statement Udhar Test'], row=r.rows.find(x=>x[5]===4);
    if(row[4]!=='8961234567890'||row[7]!==1000||row[8]!==600) throw Error('excel '+JSON.stringify(row));
    mode='office'; closeModal();
    const doc=statementDoc(await must(window.db.partyLedger(c,{})));
    if(!doc.includes('Barcode 8961234567890')) throw Error('print lacks the barcode');
    return true;`,
  ],
  [
    'Sales: OPD services, discounts, returns and live forecast controls',
    `
    await window.db.unlock('1234'); mode='office'; bizF='pets_medic'; oTab='Reports'; rTab='insights';
    PBAR=null; await refresh();
    window.auditSales={
      el(s) {const e=document.querySelector(s); if(!e) throw Error('missing '+s); return e;},
      async wait(s) {for(let i=0;i<150&&callsWaiting;i++)await sleep(40);for(let i=0;i<100;i++){if(document.querySelector(s)) return this.el(s); await sleep(40);} throw Error('timeout '+s+' '+document.querySelector('#rb').innerText.slice(-170));},
      async click(s,after) {this.el(s).click(); if(after)await this.wait(after);},
      set(s,v,event='input') {const e=this.el(s); e.value=v;e.dispatchEvent(new Event(event));},
      tab(k,after) {return this.click('#rt [data-r='+k+']',after);},
      async post(kind,p) {const r=await window.db.post(kind,{business:bizF,...p}); if(!r.ok)throw Error(kind+' '+r.error);return r.data;},
      async files(s,count=2) {
        const old=saveFile, data=[];
        try {
          saveFile=(name,buf)=>data.push({name,buf});
          [...this.el(s).querySelectorAll('button')].slice(0,count).forEach(b=>b.click());
          if(data.length!==count || !data[0].name.endsWith('.xlsx')) throw Error('export '+s);
          if(count===2 && await data[1].buf.slice(0,4).text()!=='%PDF') throw Error('PDF '+s);
          const wb=XLSX.read(data[0].buf,{type:'array'});
          return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames.find(n=>n!=='Sales summary')],{header:1});
        }finally{saveFile=old;}
      },
    };
    const a=auditSales;
    await a.post('opd',{patient:'Sales test pet',doctor:'Audit Dr',services:[{name:'Consult',fee:75.25}],payment_method:'Cash'});
    await refresh();
    if(!insightsFor(bizF,30).firstSale) throw Error('service-only visit missing');
    await window.db.saveParty({name:'Sales Test Customer',business:bizF,type:'customer',phone:'03000123988'});
    await window.db.saveParty({name:'Sales Test Supplier',business:bizF,type:'supplier'});
    await window.db.saveProduct({name:'Audit Item',code:'S-AUD',business:bizF,unit:'PCS',sale_price:100});
    await refresh();
    a.c=appData.parties.find(p=>p.name==='Sales Test Customer').id;
    a.s=appData.parties.find(p=>p.name==='Sales Test Supplier').id;
    a.p=appData.products.find(p=>p.code==='S-AUD').id;
    await a.post('purchase',{supplier_id:a.s,paid:0,lines:[{product_id:a.p,qty:15,unit_cost:40}]});
    const sale=await a.post('sale',{customer_id:a.c,payment_method:'Credit',discount:20,discount_reason:'test',lines:[{product_id:a.p,qty:4,unit_price:100}]});
    await refresh();
    const line=appData.sales.find(s=>s.id===sale && !s.isReturn).lines[0];
    await a.post('saleReturn',{sale_id:sale,refund_method:'Account',note:'Audit return',lines:[{sale_line_id:line.lineId,qty:1}]});
    await a.post('payment',{party_id:a.c,direction:'in',amount:10.25,payment_method:'Bank',bank_ref:'SALES-AUD-001',bank_account:'Test bank'});
    await refresh();render(); await a.wait('#insMetrics');
    for(const i of [2,3,1]){
      await a.click('#insPeriods button:nth-child('+i+')','#insMetrics');
      const rows=await a.files('.rtop .exp');
      if(!rows.some(r=>r[1]==='Audit Item' && r[4]===285 && r[5]===3)) throw Error('sale or return mismatch');
    }
    await a.click('#insMetrics [data-xp]','#xpBody .xp-rows tr');await a.click('#xp [onclick="xpClose()"]');
    await a.click('[data-insight-product="'+a.p+'"]','#modalbg.show #slt');await a.click('#modal .modal-x');
    return true;`,
  ],
  [
    'Sales: trend periods, history switch, product month and list exports',
    `
    const a=auditSales;
    await a.wait('#tro .exp'); a.set('#trn',3); await a.click('#trendbox .btn','#tro .exp');
    if(_reportData['Monthly trend'].rows.length!==3)throw Error('month count');
    await a.click('#trh','#tro .exp'); await a.files('#tro .exp');
    a.set('#trt',addDays(today(),-1),'change'); await a.wait('#tro .exp');
    await a.wait('#gpcard');
    for(const text of ['Last month','This month']){
      [...document.querySelectorAll('#gpcard button')].find(b=>b.textContent.trim()===text).click();
      await a.wait('#gpcard');
    }
    for(const k of [...document.querySelectorAll('#gpl button')].map(b=>b.dataset.k)) await a.click('#gpl [data-k='+k+']');
    const old=saveFile;let sheets;
    try {saveFile=(_,buf)=>sheets=XLSX.read(buf,{type:'array'}).SheetNames;await a.click('#gpxl');}finally{saveFile=old;}
    if(!sheets?.includes('All products'))throw Error('product workbook');
    return true;`,
  ],
  [
    'Sales: date presets, search, payment, return, OPD and exports',
    `
    const a=auditSales;
    await a.tab('sales','#so');
    for(const k of ['7','last','month','year','90','yest','today']) await a.click('#rb [data-q="'+k+'"]');
    a.set('#saleQuery','S-AUD');a.set('#saleKind','return','change');
    if(_reportData.Sales.rows.length!==1 || _reportData.Sales.rows[0][3]!==-95) throw Error('returns');
    a.set('#saleKind','sale','change'); a.set('#saleMethod','Credit','change');
    const rows=await a.files('#so .exp');
    if(!rows.some(r=>r[2]==='Sales Test Customer' && r[3]===380))throw Error('credit filter');
    await a.click('#salesRefresh'); await sleep(250);
    if(a.el('#saleQuery').value!=='S-AUD') throw Error('lost search');
    await a.click('#so tr td:nth-child(2) a','#xp.on'); await a.click('#xp [onclick="xpClose()"]');
    await a.click('#saleClear');await a.click('#so .sb button','#insPeriods');
    await a.tab('opd','#opo');await a.click('#rb .pbar .btn');
    const visits=await a.files('#opo .exp');
    return visits.some(r=>r[2]==='Sales test pet' && r[6]===75.25);`,
  ],
  [
    'Customers: history dates, all views, bill details, Excel and collections',
    `
    const a=auditSales;
    chCust='';await a.click('#rg [data-g=c]','#agtable');
    if(!document.querySelector('.chdates[hidden]')||!document.querySelector('#agall')||!document.querySelector('.ldbar'))throw Error('balances on Customers');
    await a.files('#ago .exp');await a.click('#agbar [data-day]:nth-of-type(3)','#agtable,#agnone');agPick(today());await a.wait('#agtable');
    await a.click('#agnew','#pf_name');await a.click('#modal .modal-x');
    [...document.querySelectorAll('#agtable .agname')].find(b=>b.textContent==='Sales Test Customer').click();await a.wait('#chcard');
    await a.click('#chcard [onclick*=chOpen]','#agtable'); a.set('#chc',a.c,'change');await a.wait('#chv');
    a.set('#chf',today());a.set('#cht',addDays(today(),-1));await a.click('#chgo','#chv');
    if(chData.totals.amount!==285)throw Error('history total '+chData.totals.amount);
    await a.click('#chv [onclick^=chProduct]','#modalbg.show');await a.click('#modal .modal-x');
    for(let i=1;i<=4;i++)await a.click('#cho .seg button:nth-child('+i+')');
    await a.files('#cho .exp',1);
    await a.click('#chv [data-xp]','#xp.on');await a.click('#xp [onclick="xpClose()"]');
    const note=await window.db.addFollowUp({party_id:a.c,outcome:'call_back',next_date:today(),note:'Check back'});
    if(!note.ok)throw Error(note.error);
    await refresh();await a.tab('alerts','#colseg');
    for(const k of ['week','promises','cleanup','all','today'])await a.click('#colseg [data-k='+k+']');
    await a.click('#collist [onclick="followUpModal('+a.c+')"]','#fuout');
    for(const k of ['note','dispute','ask_owner','confirmed','call_back','promise'])await a.click('#fuout [data-k='+k+']');
    a.set('#fu_amt',100);a.set('#fu_note','Test promise');await a.click('[onclick="saveFollowUp()"]');
    await sleep(500);await a.click('#colseg [data-k=promises]');
    return a.el('#collist').textContent.includes('Sales Test Customer');`,
  ],
  [
    'Customers and suppliers: balances, date, statements, supplier plan, bank TID, downloads',
    `
    const a=auditSales;
    agDate=today();chCust='';
    await a.click('#rg [data-g=c]','#agtable');
    for(let i=0;i<document.querySelectorAll('#agbar button').length;i++){
      document.querySelectorAll('#agbar button')[i].click(); await a.wait('#agtable,#agnone');
    }
    await a.click('#agbar [data-day="'+today()+'"]','#agtable');
    await a.click('#agnew','#pf_name');await a.click('#modal .modal-x');
    if(![...document.querySelectorAll('#agtable .agname')].find(b=>b.textContent==='Sales Test Customer'))throw Error('customer row');
    if(!document.querySelector('#agtable [onclick^=reminderModal]'))throw Error('message button');
    a.el('#rb .combo input').dispatchEvent(new Event('focus'));const down=(x)=>x.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
    const ticks=[...document.querySelectorAll('#rb .combo-list .cibox')];if(!ticks.length||a.el('#rb .combo-list .ci').querySelector('input'))throw Error('tick boxes');
    down(ticks[0]);down(ticks[1]);await a.wait('#agpicked');await sleep(300);
    if(document.querySelectorAll('#agtable .agname').length!==2||a.el('#rb .combo-list').style.display!=='block'||document.getElementById('agall'))throw Error('two ticked');
    a.el('#rb .combo input').blur();a.el('#rb .combo input').dispatchEvent(new Event('blur'));await sleep(250);if(a.el('#rb .combo input').value!=='2 customers selected')throw Error('box text');
    await a.click('#agpicked .btn.sec','#agall');if(agPicked.size||a.el('#rb .combo input').value!=='— all customers —')throw Error('show all');
    if(!/\\d+ days?/.test(a.el('#agtable tbody tr').innerText))throw Error('total days');
    partyAccount(a.c);await a.wait('#altable');
    const led=(await window.db.partyLedger(a.c,{})).data, net=ldOne.r.opening+ldOne.r.taken-ldOne.r.paid;
    if(Math.abs(net-led.balance)>0.01||!/\\d\\d:\\d\\d/.test(a.el('#altable').innerText)||!document.querySelector('#altable .ldg')||!document.querySelector('#alitems tbody tr'))throw Error('account '+net+' '+led.balance);
    if(ldOne.r.entries.length<appData.sales.filter(x=>x.customerId===a.c).length)throw Error('paid bills missing');
    await a.click('#modal .modal-x');
    if(!a.el('#agtable').innerText.includes('274.75'))throw Error('AR');
    await a.files('#ago .exp'); await a.click('#agtable [onclick^=partyLedgerModal]','#modalbg.show #plt');
    if(a.el('#plt').value!==today())throw Error('ledger date');
    await a.click('#modal .modal-x');await a.click('#agall','#stgo');
    const old=saveFile;
    try {let sheets;saveFile=(_,buf)=>sheets=XLSX.read(buf,{type:'array'}).SheetNames;
      await a.click('#stgo'); for(let i=0;!sheets&&i<60;i++)await sleep(60);
      if(sheets?.join()!=='Balances,Statements')throw Error('statement workbook');
    }finally{saveFile=old;}
    await a.click('#rg [data-g=o]','#agnew');await a.wait('#agtable');if(ageSide!=='ap'||!a.el('#agnew').textContent.includes('supplier')||a.el('#rg .on').textContent!=='Suppliers')throw Error('Suppliers tab');
    if(document.querySelector('#rt:not([hidden]),#rt [data-r=ledgers]'))throw Error('Suppliers has one page');
    pickScope('khosa_traders');await a.wait('#agtable, #ago');await a.click('#rg [data-g=s]','#insPeriods');
    // one place per question (owner, 2026-12-24): Find sales has the companies
    return !document.querySelector('#rt [data-r=company]') && !document.querySelector('#rt [data-r=opd]') && !!document.querySelector('#rt [data-r=find]');`,
  ],
];
