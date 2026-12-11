"use strict";
/* Owner side: Stock (stock-in, returns to supplier, adjustments, reorder, slow stock). */

/* ---- STOCK ---- */
let purchaseDraft = null,
  skTab = "in";
ownerPages.Stock = (v) => {
  const waitingN = (appData.stockReceipts || []).filter(
    (r) => r.status === "pending" && inBiz(r),
  ).length;
  const nb = waitingN ? ` <span class="nb">${waitingN}</span>` : "";
  // four subjects; the second row shows the screens of the subject that is open
  const groups = [
    ["products", "Products & prices", [["products", "Products & prices"]]],
    [
      "move",
      `Stock in & out${nb}`,
      [
        ["in", "Stock in"],
        ["counter", `From the counter${nb}`],
        ["count", "Adjust / count"],
        ["transfers", "Branch transfers"],
      ],
    ],
    [
      "reports",
      "Stock reports",
      [
        ["report", "Stock report"],
        ["moves", "In / out log"],
        ["slow", "Slow / dead stock"],
      ],
    ],
    ["reorder", "Reorder", [["reorder", "Reorder"]]],
  ];
  const grp = groups.find((g) => g[2].some((t) => t[0] === skTab)) || groups[1];
  if (!grp[2].some((t) => t[0] === skTab)) skTab = grp[2][0][0];
  v.appendChild(
    makeElement(
      `<div>
          <div class="seg groups" id="skg">${groups.map((g) => `<button class="${g === grp ? "on" : ""}" data-g="${g[0]}" onclick="skTab='${g[2][0][0]}';render()">${g[1]}</button>`).join("")}</div>
          <div class="pills" id="skt"${grp[2].length < 2 ? " hidden" : ""}>${grp[2].map((t) => `<button class="${t[0] === skTab ? "on" : ""}" data-s="${t[0]}">${t[1]}</button>`).join("")}</div>
          <div id="skb"></div>
        </div>`,
    ),
  );
  const box = document.getElementById("skb");
  document.querySelectorAll("#skt button").forEach(
    (b) =>
      (b.onclick = () => {
        document.querySelectorAll("#skt button").forEach((x) => x.classList.remove("on"));
        b.classList.add("on");
        skTab = b.dataset.s;
        stockPages[skTab](box);
      }),
  );
  stockPages[skTab](box);
};
const stockPages = {};
// The product list, price sheet and change log (once their own menu line).
stockPages.products = (box) => {
  box.innerHTML = "";
  ownerPages.Products(box);
};

/* ---- Stock received at the counter: waits here until the owner adds the costs and approves ---- */
// Last cost paid for a product (for the approval form); falls back to the average cost.
function lastCostOf(pid) {
  for (let i = appData.purchases.length - 1; i >= 0; i--) {
    const pu = appData.purchases[i];
    if (pu.isReturn || pu.isReversal || pu.reversedBy) continue;
    const l = pu.lines.find((x) => x.productId === pid);
    if (l && l.cost > 0) return l.cost;
  }
  return prod(pid)?.avgCost || 0;
}
stockPages.counter = (box) => {
  const all = (appData.stockReceipts || []).filter(inBiz);
  const pending = all.filter((r) => r.status === "pending");
  const done = all
    .filter((r) => r.status !== "pending")
    .slice(-20)
    .reverse();
  const row = (r, act) => {
    const [label, cls] = RCV_STATUS[r.status];
    return `<tr><td>#${r.id}<br><span class="muted">${escapeHtml(formatDate(r.date))} ${escapeHtml(r.time)}</span></td>
      <td>${escapeHtml(bizName(r.business))}</td><td>${escapeHtml(party(r.supplierId)?.name || "—")}</td>
      <td>${escapeHtml(r.billNo)}${r.hasBill ? ` <button class="link" onclick="call('openStockBill',${r.id})" title="Photo of the bill">${icon("paperclip")}</button>` : ""}</td>
      <td class="u-fs12">${rcvItems(r)}${r.note ? `<br><span class="muted">${escapeHtml(r.note)}</span>` : ""}</td>
      <td>${act ? `<button class="btn sm" onclick="approveRcvModal(${r.id})">Add costs &amp; approve</button> <button class="link" onclick="rejectRcv(${r.id})">reject</button>` : `<span class="chip ${cls}">${label}</span>${r.purchaseId ? ` <span class="muted">→ purchase #${r.purchaseId}</span>` : ""}${r.decidedNote ? `<br><span class="muted u-fs11">${escapeHtml(r.decidedNote)}</span>` : ""}`}</td></tr>`;
  };
  const table = (
    list,
    act,
  ) => `<table><thead><tr><th>No.</th><th>Business</th><th>Supplier</th><th>Bill no.</th><th>Items (counted at the counter)</th><th></th></tr></thead>
      <tbody>${list.map((r) => row(r, act)).join("")}</tbody></table>`;
  box.innerHTML = `<div class="card">
      <h3>Stock received at the counter — waiting for you (${pending.length})</h3>
      <div class="hint">The counter counts what arrived; nothing has changed in stock or the books yet. Add the cost prices from the supplier's bill and approve: it is saved as a purchase and the stock goes up. Reject it (with a reason) if it was wrong or sent back.</div>
      ${pending.length ? table(pending, true) : '<div class="empty">Nothing waiting.</div>'}
    </div>
    ${done.length ? `<div class="card"><h3>Recently decided</h3>${table(done, false)}</div>` : ""}`;
};
let rcvA = null;
function approveRcvModal(id) {
  const r = appData.stockReceipts.find((x) => x.id === id);
  if (!r) return;
  rcvA = {
    id,
    business: r.business,
    supplierId: r.supplierId || "",
    lines: r.lines.map((l) => ({
      productId: l.productId,
      counted: l.qty,
      qty: l.qty,
      cost: lastCostOf(l.productId),
    })),
  };
  const sup = appData.parties.filter(
    (p) => (p.type === "supplier" || p.type === "both") && p.active && p.business === r.business,
  );
  openModal(`<h3>Approve stock received #${r.id} — ${escapeHtml(bizName(r.business))}</h3>
    <div class="muted u-fs12">Entered at the counter ${escapeHtml(formatDate(r.date))} ${escapeHtml(r.time)}${r.billNo ? " · bill " + escapeHtml(r.billNo) : ""}${r.hasBill ? ` · <button class="link" onclick="call('openStockBill',${r.id})">${icon("paperclip")} photo of the bill</button>` : ""}${r.note ? " · " + escapeHtml(r.note) : ""}</div>
    <div class="row u-mt6">
      <div class="fld"><label>Supplier</label><select id="rasup" onchange="rcvA.supplierId=this.value"><option value="">— none (paid in full) —</option>${sup.map((s) => `<option value="${s.id}" ${s.id == rcvA.supplierId ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("")}</select></div>
      <div class="fld sm"><label>Purchase date</label><input id="radate" type="date" value="${today()}"></div>
    </div>
    <div id="ral" class="u-mt8"></div>
    <div class="sb u-mt4"><span class="muted u-fs11">Cost prefilled from the last purchase; check it against the bill.</span><span class="b" id="ratot"></span></div>
    <div class="row u-mt6">
      <div class="fld sm"><label>Paid now</label><input id="rapaid" type="number" value="0"></div>
      <div class="fld sm"><label>Paid by</label>${modeSelect("ramop")}</div>
      <div class="fld"><label>Note</label><input id="ranote" placeholder="optional"></div>
    </div>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="approveRcv()">${icon("check-lg")} Approve — add to stock</button></div>
    </div>`);
  drawRcvA();
}
function drawRcvA() {
  const b = document.getElementById("ral");
  if (!b) return;
  b.innerHTML = `<table><thead><tr><th>Product</th><th class="n">Counter counted</th><th class="n">Qty to add</th><th class="n">Unit cost</th><th class="n">Line</th></tr></thead>
    <tbody>${rcvA.lines
      .map(
        (
          l,
          i,
        ) => `<tr><td>${escapeHtml(prod(l.productId)?.name || "")}</td><td class="n muted">${formatQty(l.counted)}</td>
        <td class="n"><input type="number" min="0" step="any" value="${l.qty}" style="width:76px;text-align:right" onchange="rcvA.lines[${i}].qty=+this.value||0;drawRcvA()"></td>
        <td class="n"><input type="number" min="0" step="any" value="${l.cost}" style="width:90px;text-align:right" onchange="rcvA.lines[${i}].cost=+this.value||0;drawRcvA()"></td>
        <td class="n">${formatNumber(l.qty * l.cost)}</td></tr>`,
      )
      .join("")}</tbody></table>`;
  const t = document.getElementById("ratot");
  if (t) t.textContent = money(rcvA.lines.reduce((a, l) => a + l.qty * l.cost, 0));
}
async function approveRcv() {
  if (oSaving) return;
  const lines = rcvA.lines.filter((l) => l.qty > 0);
  if (!lines.length) return toast("Nothing to add — reject it instead");
  if (
    lines.some((l) => !(l.cost > 0)) &&
    !(await askConfirm("Some items have cost 0. Approve anyway?"))
  )
    return;
  oSaving = true;
  const id = await call("approveStockReceipt", rcvA.id, {
    supplier_id: rcvA.supplierId ? +rcvA.supplierId : null,
    date: document.getElementById("radate").value,
    paid: +document.getElementById("rapaid").value || 0,
    payment_method: document.getElementById("ramop").value,
    note: document.getElementById("ranote").value.trim(),
    lines: lines.map((l) => ({ product_id: l.productId, qty: l.qty, unit_cost: l.cost })),
  });
  oSaving = false;
  if (!id) return;
  closeModal();
  rcvA = null;
  toast(`✓ Approved — purchase #${id}, stock added`);
  await refresh();
  render();
}
async function rejectRcv(id) {
  const why = await askReason("Why is this delivery rejected? (e.g. sent back, entered twice)");
  if (!why) return;
  if (await call("rejectStockReceipt", id, why)) {
    toast("Rejected");
    await refresh();
    render();
  }
}

stockPages.transfers = (box) => {
  box.innerHTML = "";
  transfersScreen(box);
};
const stockOpts = (biz) =>
  appData.products
    .filter((p) => !p.isService && p.active && (!biz || p.business === biz))
    .map(
      (p) =>
        `<option value="${p.id}">${escapeHtml(p.code)} — ${escapeHtml(p.name)} (${formatQty(p.qty)})</option>`,
    )
    .join("");
stockPages.in = (box) => {
  // the purchase is for the business the admin menu shows (one selector for every page)
  const pBiz = bizF || "pets_medic";
  if (!purchaseDraft || purchaseDraft.business !== pBiz)
    purchaseDraft = {
      business: pBiz,
      supplierId: "",
      lines: [],
      date: purchaseDraft?.date || today(),
      note: "",
    };
  const sup = appData.parties.filter(
    (p) =>
      (p.type === "supplier" || p.type === "both") &&
      p.active &&
      p.business === purchaseDraft.business,
  );
  box.innerHTML = `<div class="card">
      <h3>Stock in (purchase) <span class="chip" id="pbizn">${escapeHtml(bizName(purchaseDraft.business))}</span></h3>
      <div class="hint">Adds stock and recomputes the weighted-average cost; suggested sale price uses ${appData.settings.retailMarkup || 0}% markup.</div>
      <div class="row">
        <div class="fld"><label>Supplier</label><select id="psup"><option value="">— none (paid in full) —</option>${sup.map((s) => `<option value="${s.id}" ${s.id == purchaseDraft.supplierId ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("")}</select>
        </div>
        <div class="fld sm"><label>Date</label><input id="pdate" type="date" value="${purchaseDraft.date}"></div>
      </div>
      <div id="pl" class="u-mt8"></div>
      <div class="sb u-mt4"><button class="btn sm sec" onclick="addPL()">+ Item</button><span class="b" id="ptot">${currencySymbol()} 0</span>
      </div>
      <div class="row u-mt6">
        <div class="fld sm"><label>Paid now</label><input id="ppaid" type="number" value="0"></div>
        <div class="fld sm"><label>Paid by</label>${modeSelect("pmop")}
        </div>
        <div class="fld"><label>Invoice #</label><input id="pnote"></div>
        <div class="fld xs u-self-end"><button class="btn" onclick="savePurchase()">${icon("floppy")} Save</button>
        </div>
      </div>
    </div>`;
  document.getElementById("psup").onchange = (e) => (purchaseDraft.supplierId = e.target.value);
  document.getElementById("pdate").onchange = (e) => (purchaseDraft.date = e.target.value);
  drawPL();
  const recent = bizRows(appData.purchases).slice(-15).reverse();
  if (recent.length)
    box.appendChild(
      makeElement(
        `<div class="card">
            <h3>Recent purchases & returns</h3>
            <table>
              <tbody>${recent
                .map(
                  (
                    p,
                  ) => `<tr${revStyle(p)}><td>${formatDate(p.date)}</td><td>${p.isReturn ? `<span class="chip warn">${icon("arrow-return-left")}</span> ` : ""}${escapeHtml(entryTag(p, "Purchase"))} ${escapeHtml(party(p.supplierId)?.name || "—")} <span class="muted">${escapeHtml(p.note)}</span></td><td class="n">${formatNumber(p.total)}</td><td class="n muted">${p.isReturn ? (p.mop ? "refund " + formatNumber(-p.paid) + " " + escapeHtml(p.mop) : "off account") : "paid " + formatNumber(p.paid)}</td><td class="u-nowrap">${revCell("purchases", p, "purchase")}${!p.isReturn && !p.isReversal && !p.reversedBy ? ` <button class="link" onclick="purReturnModal(${p.id})">${icon("arrow-return-left")} return</button>` : ""}</td>
          </tr>`,
                )
                .join("")}</tbody>
            </table>
          </div>`,
      ),
    );
};
let purchaseReturnDraft = null;
function purReturnModal(id) {
  const p = appData.purchases.find((x) => !x.isReturn && x.id === id);
  if (!p) return;
  purchaseReturnDraft = {
    pur: p,
    lines: returnableLines(p, appData.purchases, "purchaseLineId", "qty").map((l) => ({
      ...l,
      back: 0,
    })),
  };
  if (!purchaseReturnDraft.lines.some((l) => l.left > 0)) {
    toast(`Everything on purchase #${id} has already gone back`);
    return;
  }
  const sup = party(p.supplierId);
  const modes =
    (sup ? `<option value="Account">Take off what we owe ${escapeHtml(sup.name)}</option>` : "") +
    moneyModes()
      .map((m) => `<option value="${escapeHtml(m)}">Supplier refunds by ${escapeHtml(m)}</option>`)
      .join("");
  openModal(`<h3>${icon("arrow-return-left")} Return to supplier — purchase #${p.id}</h3>
    <p class="muted u-fs12">${escapeHtml(formatDate(p.date))} · ${escapeHtml(sup?.name || "no supplier")} · ${escapeHtml(p.note)}</p>
    <div class="tablewrap" style="max-height:40vh">
      <table>
        <thead>
          <tr><th>Item</th><th class="n">Bought</th><th class="n">Can return</th><th class="n">In stock</th><th class="n">Cost</th><th class="n">Returning</th>
          </tr>
        </thead>
        <tbody>${purchaseReturnDraft.lines
          .map(
            (
              l,
              i,
            ) => `<tr${l.left > 0 ? "" : ' class="muted"'}><td>${escapeHtml(prod(l.productId)?.name || "")}</td><td class="n">${formatQty(l.qty)}</td><td class="n">${formatQty(l.left)}</td><td class="n">${formatNumber(prod(l.productId)?.qty)}</td><td class="n">${formatNumber(l.cost)}</td><td class="n">${l.left > 0 ? `<input class="rq" type="number" min="0" step="any" value="0" style="width:80px;text-align:right" oninput="purchaseReturnDraft.lines[${i}].back=+this.value||0;prtTot()">` : "—"}</td>
      </tr>`,
          )
          .join("")}</tbody>
      </table>
    </div>
    <div class="tot" style="margin-top:8px;border-radius:7px"><span>Value at cost</span><span id="prtot">${currencySymbol()} 0</span>
    </div>
    <div class="row u-mt8">
      <div class="fld"><label>Settled by</label><select id="prm">${modes}</select>
      </div>
      <div class="fld"><label>Reason (required)</label><input id="prw" placeholder="e.g. expired, short-dated, damaged"></div>
    </div>
    <div class="sb u-mt12"><span class="muted u-fs11">Stock goes out at the invoice cost.</span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="savePurReturn()">Save return</button>
      </div>
    </div>`);
}
function prtTot() {
  const e = document.getElementById("prtot");
  if (e) e.textContent = money(purchaseReturnDraft.lines.reduce((a, l) => a + l.back * l.cost, 0));
}
async function savePurReturn() {
  if (oSaving || !purchaseReturnDraft) return;
  const over = purchaseReturnDraft.lines.find((l) => l.back > l.left + 1e-9);
  if (over) {
    toast(`${prod(over.productId)?.name}: only ${formatQty(over.left)} can go back`);
    return;
  }
  const lines = purchaseReturnDraft.lines
    .filter((l) => l.back > 0)
    .map((l) => ({ purchase_line_id: l.lineId, qty: l.back }));
  if (!lines.length) {
    toast("Enter the quantity going back");
    return;
  }
  const note = document.getElementById("prw").value.trim();
  if (!note) {
    toast("Reason required");
    return;
  }
  oSaving = true;
  const id = await call("post", "purchaseReturn", {
    purchase_id: purchaseReturnDraft.pur.id,
    refund_method: document.getElementById("prm").value,
    note,
    lines,
  });
  oSaving = false;
  if (!id) return;
  closeModal();
  purchaseReturnDraft = null;
  toast("✓ Return to supplier saved");
  await refresh();
  render();
}
function addPL() {
  purchaseDraft.lines.push({ productId: "", qty: 1, cost: 0 });
  drawPL();
}
function drawPL() {
  const b = document.getElementById("pl");
  if (!b) return;
  if (!purchaseDraft.lines.length) {
    b.innerHTML = `<div class="empty">No items.</div>`;
    ptot();
    return;
  }
  const opts = stockOpts(purchaseDraft.business);
  b.innerHTML = `<table>
      <thead>
        <tr><th>Product</th><th class="n">Qty</th><th class="n">Unit cost</th><th class="n">Line</th><th>Suggest</th><th></th>
        </tr>
      </thead>
      <tbody>${purchaseDraft.lines
        .map((l, i) => {
          const sug = l.cost > 0 ? l.cost * (1 + (appData.settings.retailMarkup || 0) / 100) : 0;
          return `<tr><td><select data-search onchange="purchaseDraft.lines[${i}].productId=+this.value||'';drawPL()"><option value="">—</option>${opts.replace(`value="${l.productId}"`, `value="${l.productId}" selected`)}</select></td><td class="n"><input type="number" value="${l.qty}" style="width:70px;text-align:right" oninput="purchaseDraft.lines[${i}].qty=+this.value||0;ptot()"></td><td class="n"><input type="number" value="${l.cost}" style="width:84px;text-align:right" onchange="purchaseDraft.lines[${i}].cost=+this.value||0;drawPL()"></td><td class="n">${formatNumber(l.qty * l.cost)}</td><td class="muted">${sug ? formatNumber(sug) : "—"}</td><td><button class="link del" onclick="purchaseDraft.lines.splice(${i},1);drawPL()">${icon("x-lg")}</button></td>
        </tr>`;
        })
        .join("")}</tbody>
    </table>`;
  ptot();
}
function ptot() {
  const t = purchaseDraft.lines.reduce((a, l) => a + l.qty * l.cost, 0);
  const e = document.getElementById("ptot");
  if (e) e.textContent = money(t);
}
let oSaving = false;
async function savePurchase() {
  if (oSaving) return;
  const lines = purchaseDraft.lines.filter((l) => l.productId && l.qty > 0);
  if (!lines.length) {
    toast("Add item");
    return;
  }
  const paid = +document.getElementById("ppaid").value || 0;
  oSaving = true;
  const id = await call("post", "purchase", {
    business: purchaseDraft.business,
    supplier_id: purchaseDraft.supplierId ? +purchaseDraft.supplierId : null,
    paid,
    payment_method: document.getElementById("pmop").value,
    date: purchaseDraft.date,
    note: document.getElementById("pnote").value,
    lines: lines.map((l) => ({ product_id: l.productId, qty: l.qty, unit_cost: l.cost })),
  });
  oSaving = false;
  if (!id) return;
  await refresh();
  // Raise the sale price to cost + markup where it has fallen below cost (as the prototype did).
  const mk = appData.settings.retailMarkup || 0;
  if (mk > 0)
    for (const l of lines) {
      const p = prod(l.productId);
      if (p && (!p.retail || p.retail < p.avgCost))
        await call(
          "saveProduct",
          productPayload(p, { sale_price: Math.round(p.avgCost * (1 + mk / 100)) }),
        );
    }
  purchaseDraft = null;
  toast("✓ Stock added");
  await refresh();
  render();
}
stockPages.report = (box) => {
  const rows = bizRows(appData.products)
    .filter((p) => !p.isService)
    .map((p) => {
      let pin = 0,
        sout = 0,
        adj = 0;
      appData.openings.forEach((o) => {
        if (o.kind === "stock" && o.productId === p.id) pin += o.qty;
      });
      appData.purchases.forEach((pu) =>
        pu.lines.forEach((l) => {
          if (l.productId === p.id) pin += l.qty;
        }),
      );
      appData.sales.forEach((s) =>
        s.lines.forEach((l) => {
          if (l.productId === p.id) sout += l.qtyBase;
        }),
      );
      appData.opd.forEach((o) =>
        (o.products || []).forEach((l) => {
          if (l.productId === p.id) sout += l.qtyBase;
        }),
      );
      appData.adjustments.forEach((a) => {
        if (a.productId === p.id) adj += a.delta;
      });
      const expc = pin - sout + adj,
        diff = Math.round((p.qty - expc) * 1000) / 1000;
      return { p, pin, sout, adj, expc, diff };
    });
  const mism = rows.filter((r) => Math.abs(r.diff) > 0.001);
  setReport(
    "Stock report",
    ["Code", "Product", "In", "Out", "Adj", "Expected", "On hand", "Value"],
    rows.map((r) => [
      r.p.code,
      r.p.name,
      formatQty(r.pin),
      formatQty(r.sout),
      formatQty(r.adj),
      formatQty(r.expc),
      formatQty(r.p.qty),
      formatNumber(r.p.qty * r.p.avgCost),
    ]),
    "Stock value " + formatNumber(inStock()),
  );
  box.innerHTML =
    expBar("Stock report") +
    `<div class="card">
        <div class="sb">
          <h3>Stock reconciliation</h3><span class="b">Value: ${money(inStock())}</span>
        </div>
        <div class="hint">Expected = opening + in − sold ± adjustments. ${mism.length ? "<b>" + mism.length + " mismatch(es) in red.</b>" : `<b>All reconciled ${icon("check-lg")}</b>`}</div>
        <div class="tablewrap">
          <table>
            <thead>
              <tr><th>Product</th><th class="n">In</th><th class="n">Out</th><th class="n">Adj</th><th class="n">Exp.</th><th class="n">Hand</th><th class="n">Value</th><th>Status</th>
              </tr>
            </thead>
            <tbody>${rows
              .sort((a, b) => b.p.qty * b.p.avgCost - a.p.qty * a.p.avgCost)
              .map(
                (r) =>
                  `<tr><td>${escapeHtml(r.p.name)}</td><td class="n">${formatQty(r.pin)}</td><td class="n">${formatQty(r.sout)}</td><td class="n">${formatQty(r.adj)}</td><td class="n">${formatQty(r.expc)}</td><td class="n">${formatQty(r.p.qty)}</td><td class="n">${formatNumber(r.p.qty * r.p.avgCost)}</td><td>${Math.abs(r.diff) > 0.001 ? `<span class="chip danger">off ${formatNumber(r.diff)}</span>` : r.p.qty < 0 ? '<span class="chip danger">negative</span>' : r.p.qty === 0 ? '<span class="chip danger">out</span>' : r.p.qty <= lowOf(r.p) ? '<span class="chip warn">low</span>' : '<span class="chip ok">ok</span>'}</td>
          </tr>`,
              )
              .join("")}</tbody>
          </table>
        </div>
      </div>`;
};
stockPages.count = (box) => {
  box.innerHTML = `<div class="card">
      <h3>Adjust / physical count</h3>
      <div class="hint">Damage, expiry, theft, or correcting a count — posts to P&L at average cost so the books balance. A reason is required.</div>
      <div class="row">
        <div class="fld"><label>Product</label><select id="aprod" data-search><option value="">—</option>${stockOpts(bizF)}</select>
        </div>
        <div class="fld sm"><label>Mode</label><select id="amode"><option value="delta">Add/remove ±</option><option value="set">Set exact count</option></select>
        </div>
        <div class="fld sm"><label>Qty</label><input id="aqty" type="number" value="0"></div>
      </div>
      <div class="row u-mt6">
        <div class="fld"><label>Reason</label><select id="ars"><option>Physical count</option><option>Damage</option><option>Expiry write-off</option><option>Theft / loss</option><option>Correction</option></select>
        </div>
        <div class="fld"><label>Note</label><input id="an"></div>
        <div class="fld xs u-self-end"><button class="btn" onclick="saveAdj()">Apply</button>
        </div>
      </div>
    </div>`;
  const recent = bizRows(appData.adjustments).slice(-15).reverse();
  if (recent.length)
    box.appendChild(
      makeElement(
        `<div class="card">
            <h3>Recent adjustments</h3>
            <table>
              <tbody>${recent
                .map(
                  (
                    a,
                  ) => `<tr${revStyle(a)}><td>${formatDate(a.date)}</td><td>${escapeHtml(prod(a.productId)?.name || "")}</td><td class="n">${a.delta > 0 ? "+" : ""}${formatQty(a.delta)}</td><td class="muted">${escapeHtml(a.note)}</td><td>${revCell("adjustments", a, "adjustment")}</td>
          </tr>`,
                )
                .join("")}</tbody>
            </table>
          </div>`,
      ),
    );
};
async function saveAdj() {
  const id = document.getElementById("aprod").value;
  if (!id) {
    toast("Pick product");
    return;
  }
  const p = prod(id);
  const q = +document.getElementById("aqty").value || 0;
  const delta = document.getElementById("amode").value === "set" ? q - p.qty : q;
  if (delta === 0) {
    toast("No change");
    return;
  }
  const note = (
    document.getElementById("ars").value +
    ": " +
    document.getElementById("an").value
  ).replace(/:\s*$/, "");
  if (await call("post", "adjustment", { product_id: +id, qty_delta: delta, note })) {
    toast("✓ Adjusted");
    await refresh();
    render();
  }
}
stockPages.moves = (box) => {
  const mv = [],
    nm = (id) => prod(id)?.name || id;
  appData.openings.forEach((o) => {
    if (o.kind === "stock")
      mv.push([
        o.date,
        nm(o.productId),
        o.isReversal ? "Opening (reversed)" : "Opening",
        o.qty,
        prod(o.productId)?.business,
      ]);
  });
  appData.purchases.forEach((p) =>
    p.lines.forEach((l) =>
      mv.push([
        p.date,
        nm(l.productId),
        p.isReturn
          ? entryTag(p, "Purchase")
          : p.isReversal
            ? "Purchase reversal"
            : "Stock in #" + p.id,
        l.qty,
        p.business,
      ]),
    ),
  );
  appData.sales.forEach((s) =>
    s.lines.forEach((l) => {
      if (!prod(l.productId)?.isService)
        mv.push([s.date, nm(l.productId), entryTag(s), -l.qtyBase, s.business]);
    }),
  );
  appData.opd.forEach((o) =>
    (o.products || []).forEach((l) =>
      mv.push([
        o.date,
        nm(l.productId),
        o.isReversal ? "OPD reversal" : "OPD #" + o.id,
        -l.qtyBase,
        o.business,
      ]),
    ),
  );
  appData.adjustments.forEach((a) =>
    mv.push([a.date, nm(a.productId), "Adj: " + a.note, a.delta, a.business]),
  );
  const list = mv.filter((m) => !bizF || m[4] === bizF).sort((a, b) => b[0].localeCompare(a[0]));
  setReport(
    "Stock movement",
    ["Date", "Product", "Type", "In/Out"],
    list.map((m) => [formatDate(m[0]), m[1], m[2], formatQty(m[3])]),
    "",
  );
  box.innerHTML =
    expBar("Stock movement") +
    `<div class="card">
        <div class="tablewrap">
          <table>
            <thead>
              <tr><th>Date</th><th>Product</th><th>Type</th><th class="n">In/Out</th>
              </tr>
            </thead>
            <tbody>${
              list
                .slice(0, 400)
                .map(
                  (m) =>
                    `<tr><td>${formatDate(m[0])}</td><td>${escapeHtml(m[1])}</td><td>${escapeHtml(m[2])}</td><td class="n ${m[3] < 0 ? "neg" : "pos"}">${m[3] > 0 ? "+" : ""}${formatQty(m[3])}</td>
              </tr>`,
                )
                .join("") || '<tr><td colspan=4 class="empty">none</td></tr>'
            }</tbody>
          </table>
        </div>
      </div>`;
};

/* ---- Stock: what to order, grouped by the supplier we last bought each item from ---- */
let roOpt = { business: "pets_medic", days: 30, cover: 30 };
stockPages.reorder = (box) => {
  if (bizF) roOpt.business = bizF;
  const plan = stockPlan(roOpt.business, roOpt)
    .filter((x) => x.suggest > 0)
    .sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
  const groups = new Map();
  for (const x of plan) {
    const k = x.supplierId || "";
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  const left = (x) =>
    x.daysLeft == null
      ? '<span class="muted">no sales</span>'
      : x.daysLeft < 7
        ? `<span class="neg b">${Math.floor(x.daysLeft)} days</span>`
        : `${Math.floor(x.daysLeft)} days`;
  setReport(
    "Reorder",
    [
      "Supplier",
      "Product",
      "On hand",
      `Out in ${roOpt.days} days`,
      "Days left",
      "Order",
      "Value at cost",
    ],
    plan.map((x) => [
      party(x.supplierId)?.name || "(no supplier yet)",
      x.p.name,
      formatQty(x.p.qty),
      formatQty(x.sold),
      x.daysLeft == null ? "" : Math.floor(x.daysLeft),
      formatQty(x.suggest),
      formatNumber(x.suggest * (x.p.avgCost || 0)),
    ]),
    bizName(roOpt.business),
  );
  box.innerHTML = `<div class="card">
      <div class="hint">Suggested order = enough to last the cover period at the recent rate of sale, and never less than twice the low-stock alert. Change any quantity before making the order. An order moves no money or stock; receive the goods through Stock in.</div>
      <div class="row">
        <div class="fld xs"><label>Rate over (days)</label><input id="rod" type="number" value="${roOpt.days}"></div>
        <div class="fld xs"><label>Cover (days)</label><input id="roc" type="number" value="${roOpt.cover}"></div>
        <div class="fld xs u-self-end"><button class="btn sm" onclick="roOpt={business:roOpt.business,days:Math.max(7,+document.getElementById('rod').value||30),cover:Math.max(1,+document.getElementById('roc').value||30)};stockPages.reorder(document.getElementById('skb'))">Work out</button>
        </div>
      </div>
    ${expBar("Reorder")}
    ${
      plan.length
        ? [...groups]
            .map(
              ([sid, items], gi) => `<div class="card u-mt8">
                  <div class="sb">
                    <h3>${sid ? escapeHtml(party(sid)?.name || "") : '<span class="muted">No supplier yet (never bought through Stock in)</span>'} <span class="muted" style="font-weight:normal">${items.length} item(s), about ${money(items.reduce((a, x) => a + x.suggest * (x.p.avgCost || 0), 0))} at cost</span></h3>
      ${sid ? `<button class="btn sm" onclick="reorderToOrder(${gi})">${icon("pencil-square")} Make supplier order</button>` : ""}
                  </div>
                  <table>
                    <thead>
                      <tr><th>Product</th><th>Company</th><th class="n">On hand</th><th class="n">Out in ${roOpt.days}d</th><th class="n">Lasts</th><th class="n">Order</th>
                      </tr>
                    </thead>
                    <tbody>
      ${items
        .map(
          (
            x,
            i,
          ) => `<tr><td>${escapeHtml(x.p.name)}</td><td class="muted">${escapeHtml(x.p.company)}</td><td class="n">${formatQty(x.p.qty)}</td><td class="n">${formatQty(x.sold)}</td><td class="n">${left(x)}</td>
        <td class="n"><input type="number" value="${x.suggest}" style="width:70px;text-align:right" id="ro_${gi}_${i}"></td>
            </tr>`,
        )
        .join("")}</tbody>
                  </table>
                </div>`,
            )
            .join("")
        : '<div class="empty">Nothing needs ordering on these settings.</div>'
    }
    </div>`;
  stockPages._reorderGroups = [...groups];
};
async function reorderToOrder(gi) {
  const [sid, items] = stockPages._reorderGroups[gi];
  const lines = items
    .map((x, i) => ({
      product_id: x.p.id,
      qty: +document.getElementById(`ro_${gi}_${i}`).value || 0,
      price: x.p.tp || x.p.avgCost || 0,
    }))
    .filter((l) => l.qty > 0);
  if (!lines.length) {
    toast("Every quantity is 0");
    return;
  }
  const id = await call("saveOrder", {
    kind: "purchase",
    party_id: +sid,
    note: `Reorder for ${roOpt.cover} days`,
    lines,
  });
  if (!id) return;
  toast(`✓ Supplier order #${id} made`);
  printReceipt("orders", id);
  await refresh();
  render();
}

/* ---- Stock: money sitting on the shelf. Items with stock that have not sold for a while. ---- */
let slowDays = 60;
stockPages.slow = (box) => {
  const biz = bizF ? [bizF] : Object.keys(appData.meta.businessNames);
  const since = addDays(today(), -slowDays);
  const list = biz
    .flatMap((b) => stockPlan(b, { days: slowDays }))
    .filter((x) => x.p.qty > 0 && (!x.lastSale || x.lastSale < since))
    .map((x) => ({ ...x, value: x.p.qty * (x.p.avgCost || 0) }))
    .sort((a, b) => b.value - a.value);
  const total = list.reduce((a, x) => a + x.value, 0);
  setReport(
    "Slow stock",
    ["Product", "Business", "Company", "On hand", "Last sold", "Value at cost"],
    list.map((x) => [
      x.p.name,
      bizName(x.p.business),
      x.p.company,
      formatQty(x.p.qty),
      x.lastSale || "never",
      formatNumber(x.value),
    ]),
    `No sale in ${slowDays} days`,
  );
  box.innerHTML = `<div class="card">
      <div class="hint">Stock that has not sold in the period. Consider a return to the supplier, a discount, or moving it to another branch. Never-sold items may simply be new.</div>
      <div class="row">
        <div class="fld xs"><label>No sale in (days)</label><input id="sld" type="number" value="${slowDays}"></div>
        <div class="fld xs u-self-end"><button class="btn sm" onclick="slowDays=Math.max(7,+document.getElementById('sld').value||60);stockPages.slow(document.getElementById('skb'))">Show</button>
        </div>
      </div>
    ${expBar("Slow stock")}
      <p><b>${list.length}</b> item(s), <b>${money(total)}</b> at cost.</p>
      <div class="tablewrap">
        <table>
          <thead>
            <tr><th>Product</th><th>Business</th><th>Company</th><th class="n">On hand</th><th>Last sold</th><th class="n">Value at cost</th>
            </tr>
          </thead>
          <tbody>
    ${
      list
        .map(
          (
            x,
          ) => `<tr><td>${escapeHtml(x.p.name)}</td><td class="muted">${escapeHtml(bizName(x.p.business))}</td><td class="muted">${escapeHtml(x.p.company)}</td><td class="n">${formatQty(x.p.qty)}</td><td>${escapeHtml(x.lastSale || "never")}</td><td class="n">${formatNumber(x.value)}</td>
      </tr>`,
        )
        .join("") || '<tr><td colspan=6 class="empty">Everything has sold recently.</td></tr>'
    }</tbody>
        </table>
      </div>
    </div>`;
};
