'use strict';
module.exports = [
  [
    'Reports: period presets, branch, navigation, comparison, exports and day-end refresh',
    `
    for(let i=0;i<150 && typeof startApp!=='function';i++)await sleep(40);
    await window.db.unlock('1234');
    mode='office'; bizF='pets_medic'; orPage='period'; await refresh();
    openOwnerPage('OwnerReport');
    const el=s=>document.querySelector(s);
    const wait=async s=>{for(let i=0;i<150&&callsWaiting;i++)await sleep(40);for(let i=0;i<150;i++){if(el(s))return el(s); await sleep(40);}throw Error(s);};
    const select=async(s,v)=>{const input=el(s);input.value=v;input.dispatchEvent(new Event('change'));await wait('#orKpis .or-kpi');};
    await wait('#orKpis .or-kpi');
    for(const [i,p] of orPresets().entries()){
      await select('select[aria-label="Period"]',String(i));
      if(orData.cur.from!==p[1] || orData.cur.to!==p[2])throw Error(p[0]);
    }
    await select('select[aria-label="Period"]','0');
    for(const k of ['year','custom','before'])await select('select[aria-label="Compare with"]',k);
    for(const option of [...el('#orBr').options].filter(o=>!o.disabled))await select('#orBr',option.value);
    await select('#orBr','');
    const before=orData.pets_medic.cur.summary.revenue;
    const posted=await window.db.post('opd',{business:'pets_medic',patient:'Report test pet',payment_method:'Cash',services:[{name:'Report test consultation',fee:105.25}]});
    if(!posted.ok)throw Error(posted.error);
    el('.or-head [onclick="orReload()"]').click();await wait('#orKpis .or-kpi');for(let i=0;i<60&&Math.abs(orData.pets_medic.cur.summary.revenue-before-105.25)>0.001;i++)await sleep(100);
    // dates (owner, 2026-12-23): typing one changes nothing, Search brings the figures, and the page
    // is not drawn again: no "Loading", the menu and the tabs are the same ones as before
    const kept=el('#orpg'),page=el('#orPage'),shown=orData.cur.from,seen=[];
    const watch=new MutationObserver(()=>{if(/Loading|Reading every/.test(el('#view').textContent))seen.push(1)});
    watch.observe(el('#view'),{childList:true,subtree:true,characterData:true});
    const type=(id,day)=>{el(id).value=day;el(id).dispatchEvent(new Event('input',{bubbles:true}));el(id).dispatchEvent(new Event('change',{bubbles:true}));};
    type('#orFrom',addDays(today(),-1));type('#orTo',today());await sleep(300);
    if(orData.cur.from!==shown||!el('#orGo').classList.contains('due'))throw Error('a typed date must wait for Search');
    el('#orGo').click();
    for(let i=0;i<60&&orData.cur.from!==addDays(today(),-1);i++)await sleep(100);
    if(orData.cur.from!==addDays(today(),-1)||el('#orFrom').value!==addDays(today(),-1))throw Error('Search did not bring the dates');
    watch.disconnect();
    if(seen.length||el('#orpg')!==kept||el('#orPage')!==page)throw Error('the page was drawn again');
    orSetPeriod(shown,today());for(let i=0;i<60&&orData.cur.from!==shown;i++)await sleep(100);
    if(Math.abs(orData.pets_medic.cur.summary.revenue-before-105.25)>0.001)throw Error('live revenue');
    for(const table of document.querySelectorAll('#orPage table.or-t')) {
      for(let i=0;i<table.querySelectorAll('thead th').length;i++){
        const cell=()=>table.querySelectorAll('thead th')[i];
        cell().click();const label=cell().textContent;cell().click();
        if(cell().textContent===label)throw Error('sorting '+label);
      }
    }
    for(const link of document.querySelectorAll('.or-toc a'))link.click();
    for(const btn of [...document.querySelectorAll('#orFlags button')])btn.click();
    el('#orQCust').value='no match xyz';el('#orQCust').dispatchEvent(new Event('input'));
    if(!el('#orCustCount').textContent.includes('0 customer'))throw Error('search');
    const prior=orData.old;
    try {
      orData.old={cur:{from:'2020-01-01',to:'2020-01-31',sales:105.25}};
      const sheet=orSheets().find(s=>s.name==='Retail Plus history');
      if(sheet.aoa[1][2]!==105.25)throw Error('history export');
    }finally{orData.old=prior;}
    el('#orpg [data-p=dayend]').click();await wait('#deo .exp');
    el('#orde [title="Day before"]').click();await wait('#deo .exp');
    const date=el('#de').value;el('[onclick="orRefreshDay(this)"]').click();
    await wait('[onclick="orRefreshDay(this)"]:not(:disabled)');
    if(el('#de').value!==date || !el('#deo .exp'))throw Error('day-end refresh');
    // credit customers at the foot: oldest first, coloured, and in the PDF and Excel too
    const who=await window.db.saveParty({name:'Report Credit Audit',type:'customer',business:'pets_medic'});
    if(!who.ok)throw Error(who.error);
    const due=await window.db.post('opd',{business:'pets_medic',customer_id:who.data.id??who.data,patient:'Credit pet',payment_method:'Cash',paid:0,is_credit:true,services:[{name:'Credit consultation',fee:300}]});
    if(!due.ok)throw Error(due.error);
    if(el('#decredit .tot'))throw Error('yesterday nobody owed');
    el('#de').value=today();await deRun();
    const owe=await loadCredit(today(),true);
    if(!owe||!owe.rows.length)throw Error('credit customers');
    const passed=[...document.querySelectorAll('#decredit .cl-t tbody tr:not(.tot) .cl-days')].filter((_,i)=>i%2===0).map(td=>parseInt(td.textContent));
    if(!passed.length||passed.some((d,i)=>i&&d>passed[i-1]))throw Error('oldest first: '+passed);
    // the bar above the list: by days, by date, save and ledgers
    const listed=()=>document.querySelectorAll('#decredit .cl-t tbody tr:not(.tot)').length,everyone=listed();
    const search=async(day,from,to)=>{el('#cpd').value=day;el('#cpf').value=from;el('#cpt').value=to;await cpSearch();};
    await search(today(),'2','2');if(listed()!==owe.rows.filter(x=>x.days===2).length)throw Error('2 days old');
    await search(today(),'0','0');if(listed()!==owe.rows.filter(x=>x.days===0).length||!listed())throw Error('today only');
    const names=[],keep=saveFile;
    try{saveFile=(n,b)=>names.push(XLSX.read(b,{type:'array'}).SheetNames.join());await cpSave('excel',el('#cp-list-excel'));}finally{saveFile=keep;}
    if(names.join('|')!=='Credit customers'||el('#cp-books-excel'))throw Error('saved '+names);
    // everyone in one file, whatever is picked above; the totals are the list's
    await search(today(),'2','2');let whole;const keepAll=saveFile;
    try{saveFile=(n,b)=>{whole=XLSX.read(b,{type:'array'});};await saveAllCredit('excel',el('#cpall .crall:last-child'),today(),'');}finally{saveFile=keepAll;}
    if(!whole||whole.SheetNames.join()!=='Credit customers,Ledgers')throw Error('save all');
    const totals=XLSX.utils.sheet_to_json(whole.Sheets.Ledgers,{header:1}).filter(r=>r[0]==='Total');
    if(totals.length!==owe.rows.length||Math.abs(totals.reduce((t,r)=>t+r[5],0)-creditTotal(owe.rows))>0.01)throw Error('save all totals');
    await search(addDays(today(),-1),'','');if(listed())throw Error('nobody owed yesterday');
    await search(today(),'','');if(listed()!==everyone)throw Error('everyone again');
    el('#decredit .agname').click();await wait('#altable');closeModal();
    // products sold: quantity in the unit, bill discount shared, a return taken out
    const sp=async(name,unit,price,by)=>{const r=await window.db.saveProduct({code:'SOLD'+name,name:'SOLD '+name,unit,sale_price:price,sell_by_weight:by,business:'pets_medic'});if(!r.ok)throw Error(r.error);return r.data.id??r.data;};
    const feed=await sp('FEED','KG',400,true),toy=await sp('TOY','PCS',100,false);
    const bill1=await window.db.post('sale',{business:'pets_medic',payment_method:'Cash',paid:1080,discount:120,discount_reason:'test',lines:[{product_id:feed,qty:2.125,unit_price:400},{product_id:toy,qty:3.5,unit_price:100}]});
    if(!bill1.ok)throw Error(bill1.error);
    await deRun();
    const got=()=>[...document.querySelectorAll('#desold .sold-t tbody tr')].map(t=>[...t.cells].map(c=>c.textContent).join('/')).filter(t=>/^SOLD/.test(t)).join(' ');
    if(!/^SOLD FEED[/][^/]+[/]2[.]125 kg[/]765[/][0-9.]+% SOLD TOY[/][^/]+[/]3[.]5 pieces[/]315[/][0-9.]+%$/.test(got()))throw Error('products sold: '+got());
    {let wb,pdf='';const keep=saveFile;try{saveFile=(n,b)=>{if(/xlsx$/.test(n))wb=XLSX.read(b,{type:'array'});else pdf=n;};window.__x('Day-end');window.__p('Day-end');}finally{saveFile=keep;}
    if(!pdf||wb.SheetNames[0]!=='Sales summary'||!XLSX.utils.sheet_to_json(wb.Sheets['Sales summary'],{header:1}).some(r=>r[0]==='SOLD FEED'&&r[2]===2.125&&r[3]==='kg'&&r[4]===765))throw Error('products sold in the files');}
    if(!_reportData['Day-end'].credit)throw Error('credit customers in the download');
    el('#orpg [data-p=period]').click();await wait('#orCredit');
    if(!el('#orCredit .cl-t'))throw Error('credit customers in the business report');
    // the Sales summary has its own dates; the report around it keeps its period
    const toyRow=()=>[...document.querySelectorAll('#oslist .sold-t tbody tr')].find(t=>t.cells[0].textContent==='SOLD TOY')?.cells[2].textContent||'';
    const inPeriod=today()>=orData.cur.from&&today()<=orData.cur.to,period=orData.cur.from;
    if(inPeriod&&toyRow()!=='3.5 pieces')throw Error('sales summary of the period: '+toyRow());
    const osGo=async(f,t)=>{el('#osf').value=f;el('#ost').value=t;await osSearch();};
    await osGo(today(),today());
    if(toyRow()!=='3.5 pieces'||el('#osTitle').textContent!==formatDate(today())||!el('#osbar [data-q=today]').classList.contains('on'))throw Error('sales summary of today: '+toyRow());
    {let wb,pdf;const k=saveFile;try{saveFile=(n,b)=>{if(/pdf$/.test(n))pdf=b;else wb=XLSX.read(b,{type:'array'});};osSave('excel');osSave('pdf');}finally{saveFile=k;}
    if(!(pdf?.size>5000))throw Error('sales summary PDF');
    if(!wb||wb.SheetNames.join()!=='Sales summary')throw Error('sales summary Excel');}
    await osGo('2020-01-01','2020-01-31');
    if(toyRow()||!/Nothing sold/.test(el('#oslist').textContent)||orData.cur.from!==period)throw Error('sales summary of an empty month');
    await osGo(today(),'2020-01-01');
    if(!/2020/.test(el('#osTitle').textContent))throw Error('dates the wrong way round');
    const saved=[],save=saveFile;
    try{saveFile=(n)=>saved.push(n);orPdf();orExcel();}finally{saveFile=save;}
    if(saved.length!==2)throw Error('downloads: '+saved);
    return true;`,
  ],
];
