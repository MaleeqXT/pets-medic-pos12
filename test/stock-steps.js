'use strict';
module.exports = [
  [
    'stock: purchase, add/remove row, paid in full, stock out and supplier return',
    `
    await window.db.unlock('1234');
    mode = 'office'; bizF = 'pets_medic';
    const saved = await window.db.saveProduct({ code: 'AUDIT1', name: 'Stock audit item', unit: 'PCS', sale_price: 100, low_alert: 10, business: bizF });
    if (!saved.ok) throw Error(saved.error);
    await refresh(); oTab = 'Stock'; skTab = 'products'; render();
    window.stockTest = {
      id: appData.products.find(p => p.code === 'AUDIT1').id,
      el(s) { const e = document.querySelector(s); if (!e) throw Error('missing '+s); return e; },
      set(s,v) { const e = this.el(s); e.value = v; e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input')); },
      click(s) { this.el(s).click(); },
      tab(k) { this.el('#skg [data-g='+k+']').onclick(); },
      page(g,k) { this.tab(g); this.el('#skt [data-s='+k+']').onclick(); },
      async qty(n) {
        for (let i=0; i<60; i++) {
          await sleep(50);
          if (prod(this.id).qty === n) { await sleep(150); return; }
        }
        throw Error('expected '+n+' got '+prod(this.id).qty+' '+document.body.innerText.slice(-220));
      }
    };
    const t = stockTest;
    t.page('in','in');
    t.click('[onclick="addPL()"]');
    t.set('#pl select',t.id);
    t.set('#pl input',10);
    t.set('#pnote','INV-AUDIT');
    t.set('#pl td:nth-child(4) input',20);
    t.click('[onclick="addPL()"]');
    t.click('#pl tr:last-child .del');
    t.click('[onclick="payInFull()"]');
    if (+t.el('#ppaid').value !== 200) throw Error('paid');
    t.click('#psave'); await t.qty(10);
    t.page('out','out');
    t.set('#oprod',t.id); t.set('#oqty',11); t.click('#osave'); await t.qty(10);
    t.set('#oqty',2); t.click('#osave'); await t.qty(8);
    t.page('out','supplier');
    t.set('#returnSearch','INV-AUDIT'); t.click('#skb tr:not([hidden]) [onclick^=purReturnModal]');
    t.set('#modal .rq',1); t.set('#prw','Test return');
    t.click('[onclick="savePurReturn()"]'); await t.qty(7);
    return true;`,
  ],
  [
    'stock: filtered count, reason, exact count, blank rejection and double click',
    `
    const t = stockTest;
    t.tab('count');
    const row = '#cnttab tr[data-id="'+t.id+'"] input';
    t.set(row,5); t.set('#cntnote','Shelf audit'); t.set('#cntq','no-such-product');
    if (!t.el('#cntsum').textContent.includes('hidden') || t.el('#cntnote').value !== 'Shelf audit') throw Error('draft lost');
    t.set('#cntq','AUDIT1'); t.click('#cntsave'); await t.qty(5);
    if (t.el(row).value || t.el('#cntnote').value) throw Error('draft not cleared');
    t.click('#cntseg button:last-child'); t.set('#aprod',t.id); t.set('#amode','set');
    const apply = '[onclick="saveAdj()"]';
    t.click(apply); await t.qty(5);
    t.set('#aqty',4); t.click(apply); await t.qty(4);
    t.set('#aprod',t.id); t.set('#aqty',2); t.click(apply); t.click(apply);
    await t.qty(6);
    return true;`,
  ],
  [
    'stock: transfer search, excess quantity, remove and report controls',
    `
    const t = stockTest;
    t.page('out','send');
    t.set('#trq','AUDIT1'); t.click('#trr .resrow'); t.set('#trl input',10);
    if (!t.el('#trsend').disabled) throw Error('oversend');
    t.click('#trl .del'); t.click('[onclick="receiveTransfer()"]'); await sleep(200);
    t.click('#trto button'); t.set('#trq','AUDIT1'); t.click('#trr .resrow');
    t.click('#trsend'); await t.qty(5);
    t.click('#modal [onclick*="saveTransferNote"]'); t.click('#modal [onclick*="printTransferNote"]');
    t.click('#modal [onclick="closeModal()"]');
    t.tab('reports'); t.set('#srq','AUDIT1'); await sleep(400);
    if (!t.el('#skb tbody').textContent.includes('Stock audit item') || document.querySelector('#skb tbody .danger')) throw Error('reconciliation');
    t.page('out','send'); t.click('#skb [onclick^=reverseModal]'); t.set('#rvr','Test cancellation');
    t.click('#modal [onclick^=doReverse]'); await t.qty(6);
    t.tab('reports'); t.click('#skt [data-s=moves]'); t.set('#mvk','transfer');
    const deltas = [...document.querySelectorAll('#skb tbody tr')].filter(r => r.textContent.includes('Stock audit item')).map(r => +r.lastElementChild.textContent);
    if (deltas.length !== 2 || deltas.reduce((a,b)=>a+b,0)) throw Error('transfer reversal '+deltas);
    t.set('#mvk','adjust');
    if (!t.el('#skb').textContent.includes('Shelf audit')) throw Error('missing count in log');
    t.tab('out');
    const tile = k => t.el('.smvk [data-k='+k+'] b').textContent;
    if (tile('lost') !== '2 pieces' || tile('supplier') !== '1 piece') throw Error('stock out '+t.el('.smvk').textContent);
    const line = () => [...document.querySelectorAll('.smv tbody tr')].find(r => r.textContent.includes('Stock audit item'));
    if (!line()) throw Error('no line in stock out');
    t.click('.smvby [data-by=entry]'); t.click('.smvk [data-k=lost]');
    if (!line().textContent.includes('ADJ-')) throw Error('no number in stock out');
    t.click('.smvk [data-k=""]'); t.click('.smvby [data-by=product]');
    t.page('count','diff');
    if (![...document.querySelectorAll('#skb tbody tr')].some(r => r.textContent.includes('Stock audit item') && r.textContent.includes('Shelf audit'))) throw Error('count differences');
    t.tab('reports');
    t.click('#skt [data-s=slow]'); t.set('#sld',21); t.click('#skb [onclick^=slowDays]');
    return +t.el('#sld').value === 21;`,
  ],
  [
    'stock: Excel and PDF exports, reorder and receive into stock in draft',
    `
    const t = stockTest;
    t.tab('reports');
    const old = saveFile, files = [];
    try {
      saveFile = (name,data) => files.push([name, new Blob([data]).size]);
      for (const k of ['report','moves','slow']) {
        t.click('#skt [data-s='+k+']');
        t.click('#skb .exp button'); t.click('#skb .exp button:last-child');
      }
      if (files.length !== 6 || files.some(([n,s])=>s<100)) throw Error('exports '+JSON.stringify(files));
    } finally { saveFile = old; }
    t.tab('reports'); t.click('#reorderPlan'); t.set('#roc',45); t.click('#skb [onclick^=roOpt]');
    const row = [...document.querySelectorAll('#skb tbody tr')].find(r=>r.textContent.includes('Stock audit item'));
    row.querySelector('input').value=3;
    row.closest('.card').querySelector('[onclick^=reorderToStockIn]').click();
    await sleep(150);
    if (skTab !== 'in' || !purchaseDraft.lines.some(l=>l.productId===t.id && l.qty===3)) throw Error('reorder draft');
    purchaseDraft = null;
    return true;`,
  ],
  [
    'stock: counter deliveries are in stock at once; take one out, enter the price of the other',
    `
    const t = stockTest;
    for (let i=0;i<2;i++) {
      const r = await window.db.saveStockReceipt({ business:bizF, bill_no:'Audit '+i, lines:[{product_id:t.id,qty:2}] });
      if (!r.ok) throw Error(r.error);
    }
    await refresh(); await t.qty(10);
    if(!document.querySelector('.nb.new') && (render(),!document.querySelector('.nb.new'))) throw Error('no notification');
    t.tab('in'); t.click('.waitbar button');
    t.click('[onclick^=rejectRcv]'); await sleep(400); await t.qty(8);
    t.click('[onclick^=approveRcvModal]');
    t.set('#rapaid',40); t.click('[onclick="approveRcv()"]'); await t.qty(8);
    // every report says what was written down, by whom, and what became of it
    const seen = async (open, box) => {
      open();
      for(let n=0;n<80 && !document.querySelector(box)?.textContent.includes('Audit 1');n++) await sleep(80);
      const text=t.el(box).textContent;
      if(!/Audit 1/.test(text)||!/Added/.test(text)||!/Taken out/.test(text)) throw Error(box+' '+text.slice(0,200));
    };
    await seen(()=>{openOwnerPage('DayBook');dbView='day';dbDay=today();render();},'#dbstock');
    await seen(()=>{openOwnerPage('Reports');rTab='dayend';render();},'#destock');
    await seen(()=>openOwnerPage('OwnerReport'),'#orStockBook');
    const checks=orData.checks[bizF].checks;
    if(checks.find(c=>c.key==='delivered')?.status!=='look') throw Error('owner check');
    openOwnerPage('Stock'); await sleep(150);
    const states = appData.stockReceipts.filter(r=>r.billNo.startsWith('Audit ')).map(r=>r.status);
    return states.includes('approved') && states.includes('rejected');`,
  ],
  [
    'stock: product card, template, Excel upload preview and import',
    `
    const t = stockTest;
    prView='list'; prRemoved=false; t.tab('products');
    t.click('[onclick="productLedgerModal('+t.id+')"]'); await sleep(400);
    if (!t.el('#modal').textContent.includes('On hand: 8')) throw Error('card balance');
    t.click('#modal [onclick="closeModal()"]');
    const old = saveFile;
    let wb;
    try {
      saveFile = (_,buf) => wb = XLSX.read(buf,{type:'array'});
      t.click('[onclick="dlTemplate()"]');
    } finally { saveFile=old; }
    const rows = XLSX.utils.sheet_to_json(wb.Sheets.Products);
    if (!rows.some(r=>r.code==='AUDIT1')) throw Error('missing template item');
    wb.Sheets.Products=XLSX.utils.json_to_sheet([{code:'UPL1',name:'Imported test',unit:'PCS',sale_price:90,business:'PM'}]);
    const dt=new DataTransfer();
    dt.items.add(new File([XLSX.write(wb,{type:'array',bookType:'xlsx'})],'audit.xlsx'));
    const input=t.el('#xin'); input.files=dt.files; input.dispatchEvent(new Event('change'));
    for(let n=0;n<50 && !document.querySelector('[onclick="doImport()"]');n++) await sleep(80);
    t.click('[onclick="doImport()"]');
    for(let n=0;n<50 && !appData.products.some(p=>p.code==='UPL1');n++) await sleep(80);
    return appData.products.some(p=>p.code==='UPL1' && p.name==='Imported test');`,
  ],
  [
    'stock: credit purchase and supplier order leave the right balance',
    `
    const t=stockTest;
    const result=await window.db.saveParty({type:'supplier',business:bizF,name:'Audit vendor',phone:'03001112222'});
    if(!result.ok) throw Error(result.error);
    await refresh(); t.page('in','in');
    const vendor=appData.parties.find(p=>p.name==='Audit vendor');
    t.set('#psup',vendor.id); t.click('[onclick="addPL()"]'); t.set('#pl select',t.id);
    t.set('#pl td:nth-child(4) input',20); t.set('#ppaid',5); t.set('#pnote','Part paid');
    t.tab('count'); t.page('in','in');
    if(+t.el('#ppaid').value!==5 || t.el('#pnote').value!=='Part paid') throw Error('lost invoice');
    t.click('#psave'); await t.qty(9);
    if(!appData.purchases.some(p=>p.supplierId===vendor.id && p.paid===5 && p.total===20)) throw Error('credit purchase');
    t.tab('reports'); t.click('#reorderPlan');
    const row=[...document.querySelectorAll('#skb tbody tr')].find(r=>r.textContent.includes('Stock audit item'));
    row.closest('.card').querySelector('[onclick^=reorderToOrder]').click();
    await sleep(500); await t.qty(9);
    return appData.orders.some(o=>o.kind==='purchase' && o.partyId===vendor.id);`,
  ],
  [
    'stock: receive a partial delivery and reject duplicates',
    `
    const t=stockTest;
    t.page('out','send');
    const open='[onclick="receiveTransfer()"]', save='[onclick="confirmReceive()"]';
    t.click(open);
    for(let i=0;i<50 && !document.querySelector('#modalbg.show .trrc');i++) await sleep(100);
    t.set('.trrc',''); t.click(save); await t.qty(9);
    t.set('.trrc',4); t.click(save); await t.qty(9);
    t.set('.trrc',2); t.click(save); await t.qty(11);
    if(!appData.transfers.some(r=>r.transferNo==='QR-TEST-01' && r.note.includes('SHORT'))) throw Error('missing shortage');
    t.click(open); await sleep(300); await t.qty(11);
    if(document.querySelector('#modalbg.show .trrc') ||
       appData.transfers.filter(r => r.transferNo==='QR-TEST-01').length !== 1)
      throw Error('duplicate accepted');
    t.tab('reports'); t.set('#srq','AUDIT1'); await sleep(250);
    return t.el('#skb tbody').textContent.includes('Stock audit item') && !document.querySelector('#skb tbody .danger');`,
    {
      format: 'petsmedic-transfer-v1',
      transfer_no: 'QR-TEST-01',
      date: new Date().toISOString().slice(0, 10),
      business: 'pets_medic',
      from_branch: { id: 2, name: 'Queens Road' },
      to_branch: { id: 1, name: 'Satellite Town' },
      lines: [{ code: 'AUDIT1', name: 'Stock audit item', qty: 3, cost: 20, unit: 'PCS' }],
    },
  ],
];
