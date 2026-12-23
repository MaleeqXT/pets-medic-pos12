'use strict';
// Run separately with node test/ui-browser.js --daybook. All postings use the disposable UI database.
module.exports = [
  [
    'Day book: dates, entry filters, branch, drawer, details and downloads',
    `
    await window.db.unlock('1234'); mode='office'; bizF='pets_medic'; oTab='DayBook'; dbView='day';
    PBAR=null; dbDay=today(); await refresh();
    window.dayTest={
      el(s){const e=document.querySelector(s);if(!e)throw Error('missing '+s);return e;},
      async wait(s){for(let i=0;i<150&&callsWaiting;i++)await sleep(40);for(let i=0;i<120;i++){if(document.querySelector(s))return this.el(s);await sleep(40);}throw Error('timeout '+s+' '+document.body.innerText.slice(-210));},
      set(s,v,ev='input'){const e=this.el(s);e.value=v;e.dispatchEvent(new Event(ev));},
      async tab(i,s){this.el('#dbseg button:nth-child('+i+')').click();await this.wait(s);},
      async files(s){
        const old=saveFile, data=[];
        try{
          saveFile=(name,buf)=>data.push({name,buf});
          this.el(s).querySelectorAll('button').forEach(b=>b.click());
          if(data.length!==2 || await data[1].buf.slice(0,4).text()!=='%PDF')throw Error('downloads '+s);
          const wb=XLSX.read(data[0].buf,{type:'array'});
          return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames.find(n=>n!=='Sales summary')],{header:1});
        }finally{saveFile=old;}
      },
      async post(kind,p){const r=await window.db.post(kind,{business:bizF,...p});if(!r.ok)throw Error(r.error);}
    };
    const a=dayTest;
    await a.post('voucher',{kind:'income',to_method:'Cash',amount:41.25,note:'Drawer audit'});
    await a.post('voucher',{kind:'transfer',from_method:'Cash',to_method:'Bank',amount:8.75,note:'Transfer audit'});
    await a.post('opd',{patient:'Daybook pet',doctor:'Daybook Dr',services:[{name:'Visit',fee:24.75}],payment_method:'Cash'});
    const all=await call('dayBook',{day:today()});
    const balances=all.find(x=>x.self).money;
    const method=['Cash','Bank','Safe','JazzCash','EasyPaisa'].find(m=>(balances.find(x=>x.method===m)?.end || 0)>=0);
    const end=balances.find(x=>x.method===method)?.end || 0;
    const cc=await window.db.cashCount({counts:{[method]:Math.round((end+0.25)*100)/100},note:'Audit count'});
    if(!cc.ok)throw Error(cc.error);
    await refresh();render();await a.wait('#dbBody .xp-day');
    a.el('.daynav [title="Day before"]').click();await a.wait('#dbBody .xp-day');
    if(dbDay!==addDays(today(),-1))throw Error('previous');
    a.el('.daynav [title="Day after"]').click();await a.wait('#dbBody .xp-day');
    a.el('.daynav .dtoday').click();await a.wait('#dbBody .xp-day');
    if(dbDay!==today() || !a.el('#dbBody').innerText.includes('over 0.25'))throw Error('drawer '+a.el('#dbBody').innerText.slice(0,420));
    a.set('#dbBranch',__dbData.find(x=>x.self).src,'change');
    if(!/Sales by category/.test(a.el('#dbsold').innerText)||!document.querySelector('#dbBody').lastElementChild.matches('#dbsold'))throw Error('products sold at the end');
    a.set('#dbType','vouchers','change');a.set('#dbFind','Drawer audit');
    if(document.querySelectorAll('#dbBody .xp-rows tr').length!==1)throw Error('search');
    a.el('#dbRefresh').click();await a.wait('#dbRefresh:not(:disabled)');
    if(a.el('#dbFind').value!=='Drawer audit'||a.el('#dbType').value!=='vouchers'||!a.el('#dbBranch').value)throw Error('lost filters');
    const data=await a.files('.daynav .dexp');
    if(!data.some(r=>r.includes(41.25))||JSON.stringify(data).includes('Transfer audit'))throw Error('filtered workbook');
    a.el('#dbBody .xp-rows a').click();await a.wait('#xp.on #xpBody table');
    if(!XP_LIST?.rows.some(r=>r.includes(41.25)))throw Error('voucher postings');
    xpClose();
    a.el('#dbFilters button').click();
    return !a.el('#dbFind').value && !a.el('#dbType').value;`,
  ],
  [
    'Cash book: quick ranges, method change, ledger amounts, refresh, detail and exports',
    `
    const a=dayTest;await a.tab(2,'#ko .exp');
    for(const q of ['yest','7','month','last','90','year','today']){
      a.el('#cbx [data-q="'+q+'"]').click();await a.wait('#ko .exp');
      if(a.el('#kf2').value!==pbDates(q).from)throw Error(q);
    }
    a.set('#km','Bank','change');
    const rows=await a.files('#ko .exp');
    if(!rows.some(r=>r.includes(8.75))||JSON.stringify(rows).includes('Drawer audit'))throw Error('bank filter');
    a.el('#dbRefresh').click();await a.wait('#dbRefresh:not(:disabled)');await a.wait('#ko .exp');
    if(a.el('#km').value!=='Bank')throw Error('method lost');
    a.el('#ko td:nth-child(2) a').click();await a.wait('#xp.on #xpBody table');xpClose();
    a.set('#km','Cash','change');
    return a.el('#ko').innerText.includes('Drawer audit');`,
  ],
  [
    'Day-end: ledger reconciliation, OPD, counts, date changes and exports',
    `
    const a=dayTest;await a.tab(3,'#deo .exp');
    a.el('#dbr [title="Day before"]').click();await a.wait('#deo .exp');
    a.el('#dbr .dtoday').click();await a.wait('#deo .exp');
    const pl=await loadAccounts(today(),today());
    const rows=await a.files('#deo .exp');
    if(!rows.some(r=>r.includes('Total sales') && r.includes(pl.revenue)) || !rows.some(r=>r.includes(0.25)))throw Error('day-end totals '+JSON.stringify(rows).slice(0,420));
    const pet=[...document.querySelectorAll('#deo .xp-a')].find(e=>e.textContent==='Daybook pet');
    pet.click();await a.wait('#xp.on #xpBody table');xpClose();
    return true;`,
  ],
  [
    'Vouchers: receipt, journal validation, lines, post once, filter, downloads and reversal',
    `
    const a=dayTest;
    // no menu opens this page any more (owner, 2026-12-23): its rules are tested in the place of Exceptions
    const exceptions=reportPages.exc;reportPages.exc=reportPages.vouchers;await a.tab(4,'#vo .exp');
    a.set('#vSearch','Drawer audit');a.el('#vo .rcpt').click();await a.wait('#modalbg.show #rpaper');closeModal();
    a.set('#vSearch','');a.el('[onclick="journalModal()"]').click();
    a.el('#modal button.link').click();a.el('#modal button.del').click();
    a.set('#modal tbody tr:nth-child(1) select','money:Cash','change');
    a.set('#modal tbody tr:nth-child(2) select','capital','change');
    a.set('#modal tbody tr:nth-child(1) input','12.35');
    a.set('#jvn','Journal audit');a.el('#jPost').click();
    if(a.el('#jdiff').textContent.indexOf('12.35')<0 || journalPosting)throw Error('unbalanced');
    a.set('#modal tbody tr:nth-child(2) td:nth-child(4) input','12.35');
    const btn=a.el('#jPost');btn.click();btn.click();
    await a.wait('#vo button.link');for(let i=0;i<80 && journalPosting;i++)await sleep(50);
    a.set('#vKindFilter','journal','change');a.set('#vSearch','Journal audit');
    if(document.querySelectorAll('#vo tbody tr').length!==1)throw Error('posting '+a.el('#vo').innerText);
    if(!(await a.files('#vo .exp')).some(r=>r.includes(12.35)))throw Error('journal amount');
    a.el('#vo button.link').click();a.set('#rvr','Journal test reversal');
    a.el('#modal .sb button:last-child').click();await a.wait('#vo .chip.danger');
    reportPages.exc=exceptions;
    return appData.vouchers.filter(x=>x.note==='Journal audit').length===1;`,
  ],
  [
    'Exceptions: date validation, checks, count variance, navigation and downloads',
    `
    const a=dayTest;await a.tab(4,'#xo .exp');
    const asked=a.el('#xo').request;a.set('#xf','');a.el('#dbr .pbar .btn').click();
    if(a.el('#xo').request!==asked)throw Error('searched without a date');
    a.el('#dbr [data-q=today]').click();await a.wait('#xo .exp');
    for(const b of document.querySelectorAll('#xo button.chip'))b.click();
    if(!a.el('#exc_cash_variance').innerText.includes('0.25'))throw Error('small discrepancy');
    const rows=await a.files('#xo .exp');
    return JSON.stringify(rows).includes('Audit count');`,
  ],
  [
    'Day book: delayed replies, business switch and future date limit',
    `
    const a=dayTest, original=call;
    let release;
    const gate=new Promise(resolve=>release=resolve);
    try {
      await a.tab(1,'#dbBody .xp-day');
      call=async(name,...args)=>{
        const result=await original(name,...args);
        if(name==='dayBook' && args[0].day===addDays(today(),-1))await gate;
        return result;
      };
      a.el('.daynav [title="Day before"]').click();
      if(!a.el('.daynav .dexp button').disabled)throw Error('stale download');
      a.el('.daynav .dtoday').click();await a.wait('#dbBody .xp-day');
      release();await sleep(120);
      if(!a.el('#dbBody').innerText.includes('Drawer audit'))throw Error('late response');
      a.el('.daynav [title="Day after"]').click();await a.wait('#dbBody .xp-day');
      if(dbDay!==today())throw Error('future date');
      a.el('.bizseg [data-k=khosa_traders]').click();await a.wait('#dbBody .xp-day');
      if(a.el('#dbBody').innerText.includes('Drawer audit'))throw Error('wrong business');
      await a.tab(2,'#ko .exp');
      return !a.el('#ko').innerText.includes('Drawer audit');
    } finally { release();call=original; }`,
  ],
];
