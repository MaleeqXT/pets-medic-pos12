'use strict';
// Run node test/ui-browser.js --financial against the temporary IPC test database.
module.exports = [
  [
    'Financial statements: live postings and periods',
    `
    await window.db.unlock('1234');
    mode='office'; bizF='pets_medic'; oTab='Reports'; rTab='pl'; PBAR=null;
    window.fin = {
      el(s) {const e=document.querySelector(s); if(!e) throw Error('Missing '+s); return e;},
      async wait(s) {
        for(let i=0;i<150&&callsWaiting;i++)await sleep(40);
        for(let i=0;i<100;i++){if(document.querySelector(s))return this.el(s); await sleep(40);}
        throw Error('Timed out '+s+' '+document.querySelector('#rb')?.innerText.slice(-120));
      },
      async click(s, after='#rb .exp') {this.el(s).click(); if(after) await this.wait(after);},
      tab(k) {return this.click('#rt [data-r='+k+']');},
      input(s,v,type='input'){const e=this.el(s); e.value=v; e.dispatchEvent(new Event(type));},
      async exports(s='#rb .exp') {
        const files=[], original=saveFile;
        try {
          saveFile=(name,data)=>files.push({name,data});
          for(const b of this.el(s).querySelectorAll('button')) b.click();
          if(files.length!==2 || !files[0].name.endsWith('.xlsx') || !files[1].name.endsWith('.pdf')) throw Error('Missing export '+s);
          const wb=XLSX.read(files[0].data,{type:'array'});
          const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames.find(n=>n!=='Sales summary')],{header:1});
          if(rows.length<3 || await files[1].data.slice(0,4).text()!=='%PDF') throw Error('Invalid files');
          return rows;
        } finally {saveFile=original;}
      },
    };
    for (const [business,amount] of [['pets_medic',123.45],['khosa_traders',77.25]]) {
      const r=await window.db.post('expense',{business,amount,category:'Audit fee',note:'Statement test',payment_method:'Cash'});
      if(!r.ok) throw Error(r.error);
    }
    for(const code of ['FSZERO','FSHAND']){
      const r=await window.db.saveProduct({business:bizF,code,name:code,unit:'PCS',sale_price:50});
      if(!r.ok) throw Error(r.error);
    }
    await refresh();
    const id=appData.products.find(p=>p.code==='FSHAND').id;
    const purchase=await window.db.post('purchase',{business:bizF,paid:20.50,payment_method:'Cash',lines:[{product_id:id,qty:2,unit_cost:10.25}]});
    if(!purchase.ok) throw Error(purchase.error);
    await refresh(); render(); await fin.wait('#plo .exp');
    for(const k of ['yest','7','month','last','90','year','today']){
      await fin.click('#rb [data-q="'+k+'"]');
      if(!pbIs(k,PBAR.from,PBAR.to)) throw Error('period '+k);
    }
    fin.input('#pf',today()); fin.input('#pt',addDays(today(),-1));
    await fin.click('#rb .pbar .btn');
    if(PBAR.to!==today() || PBAR.from!==addDays(today(),-1)) throw Error('range');
    fin.input('#pf',''); await fin.click('#rb .pbar .btn','#plo .neg');
    await fin.click('#rb [data-q=today]');
    const sheet=await fin.exports('#plo > .exp');
    if(!sheet.some(row=>String(row[0]).trim()==='Audit fee' && row[1]===-123.45)) throw Error('Excel precision');
    await fin.exports('#tpmo .exp');
    const a=[...document.querySelectorAll('#plo [data-xp]')].find(x=>x.textContent==='Audit fee');
    a.click(); await fin.wait('#xpBody .xp-rows tr');
    if(!XP_LIST.rows.length || !fin.el('#xpBody').textContent.includes('123.45')) throw Error('missing postings');
    const original=saveFile, panelFiles=[];
    try {
      saveFile=(name)=>panelFiles.push(name);
      fin.el('#xpXl').click(); fin.el('#xpPdf').click();
      if(panelFiles.length!==2) throw Error('posting exports');
    } finally {saveFile=original;}
    await fin.click('#xpBody tr td:nth-last-child(2) [data-xp]','#xpBody .xp-t');
    await fin.click('#xpBack','#xpBody .xp-rows tr');
    await fin.click('#xp [onclick="xpClose()"]');
    return true;`,
  ],
  [
    'Financial statements: as-of balances, cash flow, trial balance and exports',
    `
    for(const k of ['bs','tb','stockval']){
      await fin.tab(k);
      await fin.click('#rb [aria-label="Day before"]');
      if(fin.el('#rb .dstep input').value!==addDays(today(),-1)) throw Error(k+' previous');
      await fin.click('#rb [aria-label="Day after"]');
      fin.input('#rb .dstep input',addDays(today(),-2),'change'); await fin.wait('#rb .exp');
      await fin.click('#rb .dtoday'); await fin.click('#rb .searchbtn'); await fin.exports();
      if(k==='bs' && !document.querySelector('#bso .chip.ok')) throw Error('balance sheet');
      if(k==='tb'){
        const row=_reportData['Trial balance'].rows.at(-1);
        if(row[1]!==row[2]) throw Error('trial balance');
        await fin.click('#tbo [data-xp]','#xpBody .xp-rows tr');
        await fin.click('#xp [onclick="xpClose()"]');
      }
    }
    await fin.tab('cashflow');
    for(const k of ['7','month','last','90','year','yest','today']) await fin.click('#rb [data-q="'+k+'"]');
    await fin.click('#rb .pbar .btn');
    await fin.click('#cfo summary'); await fin.exports();
    return fin.el('#cfo details').open && fin.el('#cfo').innerText.includes('123.45');`,
  ],
  [
    'Financial statements: stock search, zero quantities, card and filtered totals',
    `
    await fin.tab('stockval'); fin.input('#svq','FSZERO');
    if(document.querySelector('#svo [data-product]')) throw Error('zero quantity filter');
    await fin.click('#svonly','#svo [data-product]');
    fin.input('#svq','FSHAND');
    const rows=await fin.exports();
    if(!rows.some(row=>row[0]==='FSHAND' && row.includes(20.5))) throw Error('stock value');
    await fin.click('#svo [data-product]','#modalbg.show #slt');
    if(fin.el('#slt').value!==today()) throw Error('stock card date');
    await fin.click('#modal .modal-x');
    return true;`,
  ],
  [
    'Financial statements: month limits, branch, business switch, wide Excel and PDF',
    `
    await fin.tab('expmonth');
    fin.input('#exn',37); await fin.click('#rb .btn:not(.exp .btn)','#exo .neg');
    fin.input('#exn',36); await fin.click('#rb .row .btn');
    pickScope('ST'); if(document.getElementById('scopeSel').value!=='ST')throw Error('branch'); await fin.wait('#exo .exp');
    if(_reportData['Expenses by month'].head.length!==39 || !fin.el('#exo').innerText.includes('123.45')) throw Error('months');
    await fin.exports();
    await fin.click('#exo [data-xp]','#xpBody .xp-rows tr'); await fin.click('#xp [onclick="xpClose()"]');
    pickScope('pets_medic'); await fin.wait('#exo .exp');
    await fin.click('#exo [data-xp]','#xpBody .xp-rows tr'); await fin.click('#xp [onclick="xpClose()"]');
    await fin.tab('pl');
    pickScope('khosa_traders'); await fin.wait('#plo .exp');
    if(document.getElementById('tpmo') || !fin.el('#plo').innerText.includes('77.25')) throw Error('business');
    pickScope('pets_medic'); await fin.wait('#plo .exp');
    return fin.el('#plo').innerText.includes('123.45');`,
  ],
  [
    'Financial statements: late replies cannot overwrite a newer range or another tab',
    `
    const original=call;
    let resume;
    try {
      const delayed=new Promise(resolve=>{resume=resolve;});
      call=async (name,...args)=>{
        const result=await original(name,...args);
        if(name==='accounts' && args[0].from===addDays(today(),-1)) await delayed;
        return result;
      };
      fin.el('#rb [data-q=yest]').click();
      await fin.click('#rb [data-q=today]');
      resume(); await sleep(120);
      if(!fin.el('#plo').innerText.includes('123.45')) throw Error('stale period');
      rTab='exc'; render(); rTab='bs'; render();
      await fin.wait('#bso .exp');
      return !!document.querySelector('#bso .chip.ok');
    } finally {resume(); call=original;}`,
  ],
];
