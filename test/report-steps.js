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
    const wait=async s=>{for(let i=0;i<150;i++){if(el(s))return el(s); await sleep(40);}throw Error(s);};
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
    el('.or-head [onclick="render()"]').click();await wait('#orKpis .or-kpi');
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
    el('#orpg [data-p=period]').click();await wait('#orKpis .or-kpi');
    return true;`,
  ],
];
