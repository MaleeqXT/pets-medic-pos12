'use strict';
// node test/ui-browser.js --sales uses a temporary database and an isolated browser profile.
module.exports = [
  [
    'Sales: OPD services, discounts, returns and live forecast controls',
    `
    await window.db.unlock('1234'); mode='office'; bizF='pets_medic'; oTab='Reports'; rTab='insights';
    PBAR=null; await refresh();
    window.auditSales={
      el(s) {const e=document.querySelector(s); if(!e) throw Error('missing '+s); return e;},
      async wait(s) {for(let i=0;i<100;i++){if(document.querySelector(s)) return this.el(s); await sleep(40);} throw Error('timeout '+s+' '+document.querySelector('#rb').innerText.slice(-170));},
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
          return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1});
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
      const rows=await a.files('#rb > .exp');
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
    return visits.some(r=>r[1]==='Sales test pet' && r[5]===75.25);`,
  ],
  [
    'Customers: history dates, all views, bill details, Excel and collections',
    `
    const a=auditSales;
    await a.click('#rg [data-g=c]','#chc'); a.set('#chc',a.c,'change');await a.wait('#chv');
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
    'Money owed: balances, date, statements, supplier plan, bank TID, downloads',
    `
    const a=auditSales;
    ageSide='ar';agDate=today();
    await a.click('#rg [data-g=o]','#agtable');
    for(let i=0;i<document.querySelectorAll('#agbar button').length;i++){
      document.querySelectorAll('#agbar button')[i].click(); await a.wait('#agtable,#agnone');
    }
    await a.click('#agbar button','#agtable');
    if(!a.el('#agtable').innerText.includes('274.75'))throw Error('AR');
    await a.files('#ago .exp'); await a.click('#agtable [onclick^=partyLedgerModal]','#modalbg.show #plt');
    if(a.el('#plt').value!==today())throw Error('ledger date');
    await a.click('#modal .modal-x');await a.click('#agall','#stgo');
    const old=saveFile;
    try {let sheets;saveFile=(_,buf)=>sheets=XLSX.read(buf,{type:'array'}).SheetNames;
      await a.click('#stgo'); for(let i=0;!sheets&&i<60;i++)await sleep(60);
      if(sheets?.join()!=='Balances,Statements')throw Error('statement workbook');
    }finally{saveFile=old;}
    await a.click('#ags [data-k=ap]','#agtable');await a.tab('payplan','#ppb');
    a.set('#ppb',33.25);await a.click('#ppo [onclick="ppRun()"]','#pptable');
    await a.files('#ppo .exp');
    if(!a.el('#pptable').textContent.includes('33.25'))throw Error('payment plan');
    await a.click('#pptable .link','#modalbg.show #plt');await a.click('#modal .modal-x');
    await a.tab('bank','#bko .exp'); await a.click('#rb [data-q=today]','#bko .exp');
    a.set('#bankQuery','sales-aud-001');const rows=await a.files('#bko .exp');
    if(!rows.some(r=>r[4]===10.25 && r[5]==='SALES-AUD-001'))throw Error('receipt');
    await a.click('.bizseg [data-k=khosa_traders]','#bko .exp');
    if(a.el('#bko').textContent.includes('SALES-AUD-001'))throw Error('company filter');
    await a.click('#rg [data-g=s]','#insPeriods');await a.tab('company','#co .exp');await a.files('#co .exp');
    return !!document.querySelector('#rt [data-r=company]') && !document.querySelector('#rt [data-r=opd]');`,
  ],
];
