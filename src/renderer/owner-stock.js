"use strict";
/* Owner side: Stock (stock-in, returns to supplier, adjustments, reorder, slow stock). */

/* ---- STOCK ---- */
let purchaseDraft = null,
  skTab = "products";
ownerPages.Stock = (v) => {
  const waitingN = (appData.stockReceipts || []).filter(
    (r) => r.status === "pending" && inBiz(r),
  ).length;
  const nb = waitingN ? ` <span class="nb">${waitingN}</span>` : "";
  // One row, one job per tab (owner, 2026-12-15: "easy to use"); only Reports has a second row.
  // "From the counter" and "Reorder" are no longer tabs (owner, 2026-12-15). Old links to them:
  // a delivery waiting from the counter opens under Stock in; reorder opens the low-stock list.
  if (skTab === "transfers") skTab = "send";
  if (skTab === "send" && !hasBranches()) skTab = "products";
  if (skTab === "reorder") {
    skTab = "report";
    srStatus = "low";
  }
  if (skTab === "counter" && !waitingN) skTab = "in";
  const groups = [
    ["products", `${icon("box-seam")} Products`, [["products", "Products"]]],
    ["in", `${icon("box-arrow-in-down")} Stock in${nb}`, [["in", "Stock in"]]],
    ["out", `${icon("box-arrow-up")} Stock out`, [["out", "Stock out"]]],
    ...(hasBranches()
      ? [["send", `${icon("truck")} Send to branch`, [["send", "Send to branch"]]]]
      : []),
    ["count", `${icon("clipboard-check")} Count`, [["count", "Count"]]],
    [
      "reports",
      `${icon("bar-chart")} Reports`,
      [
        ["report", "Stock report"],
        ["moves", "In / out log"],
        ["slow", "Slow / dead stock"],
      ],
    ],
  ];
  const tabKey = skTab === "counter" ? "in" : skTab;
  const grp = groups.find((g) => g[2].some((t) => t[0] === tabKey)) || groups[0];
  if (skTab !== "counter" && !grp[2].some((t) => t[0] === skTab)) skTab = grp[2][0][0];
  v.appendChild(
    makeElement(
      `<div>
          <div class="seg groups sktabs" id="skg">${groups.map((g) => `<button class="${g === grp ? "on" : ""}" data-g="${g[0]}" onclick="skTab='${g[2][0][0]}';render()">${g[1]}</button>`).join("")}</div>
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
    return `<tr><td class="u-nowrap">${escapeHtml(r.no)}<br><span class="muted">${escapeHtml(formatDate(r.date))} ${escapeHtml(r.time)}</span></td>
      <td>${escapeHtml(bizName(r.business))}</td><td>${escapeHtml(party(r.supplierId)?.name || "—")}</td>
      <td>${escapeHtml(r.billNo)}${r.hasBill ? ` <button class="link" onclick="call('openStockBill',${r.id})" title="Photo of the bill">${icon("paperclip")}</button>` : ""}</td>
      <td class="u-fs12">${rcvItems(r)}${r.note ? `<br><span class="muted">${escapeHtml(r.note)}</span>` : ""}</td>
      <td>${act ? `<button class="btn sm" onclick="approveRcvModal(${r.id})">Add costs &amp; approve</button> <button class="link" onclick="rejectRcv(${r.id})">reject</button>` : `<span class="chip ${cls}">${label}</span>${r.purchaseId ? ` <span class="muted">→ ${escapeHtml(recNo("purchases", r.purchaseId))}</span>` : ""}${r.decidedNote ? `<br><span class="muted u-fs11">${escapeHtml(r.decidedNote)}</span>` : ""}`}</td></tr>`;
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
  openModal(`<h3>Approve stock received ${escapeHtml(r.no)} — ${escapeHtml(bizName(r.business))}</h3>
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
  toast(`✓ Approved — ${newNo("purchases", id)}, stock added`);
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

// Products: the same list as the Products page (add, edit, delete, price sheet, Excel).
stockPages.products = (box) => {
  box.innerHTML = "";
  ownerPages.Products(box);
};
stockPages.send = (box) => {
  box.innerHTML = "";
  transfersScreen(box);
};
stockPages.transfers = stockPages.send;

/* ---- Stock out: everything that leaves the shelf without a sale, one question at a time ---- */
let outKind = "loss";
const OUT_REASONS = [
  "Damaged",
  "Expired",
  "Lost / theft",
  "Used in the clinic",
  "Free sample / gift",
  "Other",
];
stockPages.out = (box) => {
  const kinds = [
    ["loss", icon("trash3"), "Damaged, expired or lost", "Takes it off the stock with a reason"],
    [
      "supplier",
      icon("arrow-return-left"),
      "Return to a supplier",
      "Sends goods back on a purchase order",
    ],
    ...(hasBranches()
      ? [
          [
            "branch",
            icon("truck"),
            "Send to another branch",
            "Moves stock to Queens Road, Bhalwal…",
          ],
        ]
      : []),
  ];
  box.innerHTML = `<div class="outpick">${kinds
    .map(
      ([k, ic, t, d]) =>
        `<button class="${outKind === k ? "on" : ""}" onclick="${k === "branch" ? "skTab='send';render()" : `outKind='${k}';stockPages.out(document.getElementById('skb'))`}">${ic}<b>${t}</b><small>${d}</small></button>`,
    )
    .join("")}</div><div id="outb"></div>`;
  const b = document.getElementById("outb");
  if (outKind === "supplier") return outToSupplier(b);
  outLoss(b);
};
function outLoss(b) {
  b.innerHTML = `<div class="card">
      <h3>Take stock off — ${escapeHtml(bizName(bizF || "pets_medic"))}</h3>
      <div class="row">
        <div class="fld"><label>Product</label><select id="oprod" data-search><option value="">— choose —</option>${stockOpts(bizF)}</select></div>
        <div class="fld xs"><label>Quantity</label><input id="oqty" type="number" min="0" step="any" placeholder="0"></div>
      </div>
      <div class="hint u-mt6" id="ohave">Choose a product to see how many are on the shelf.</div>
      <div class="row u-mt6">
        <div class="fld sm"><label>Why</label><select id="orsn">${OUT_REASONS.map((r) => `<option>${r}</option>`).join("")}</select></div>
        <div class="fld"><label>Note (optional)</label><input id="onote" placeholder="e.g. bag torn in the store"></div>
        <div class="fld xs u-self-end"><button class="btn" id="osave" onclick="saveStockOut()">${icon("box-arrow-up")} Take off stock</button></div>
      </div>
    </div>`;
  const sel = document.getElementById("oprod");
  const show = () => {
    const p = prod(sel.value);
    const q = +document.getElementById("oqty").value || 0;
    const el = document.getElementById("ohave");
    if (!p) return (el.textContent = "Choose a product to see how many are on the shelf.");
    el.innerHTML =
      q > p.qty
        ? `<span class="neg b">Only ${formatQty(p.qty)} ${escapeHtml(p.unit || "")} on the shelf — you cannot take off ${formatQty(q)}.</span>`
        : `On the shelf: <b>${formatQty(p.qty)} ${escapeHtml(p.unit || "")}</b>${q ? ` · after this: <b>${formatQty(p.qty - q)}</b>` : ""}`;
  };
  sel.addEventListener("change", show);
  document.getElementById("oqty").oninput = show;
  const recent = bizRows(appData.adjustments)
    .filter((a) => a.delta < 0 && !/^Physical count/.test(a.note))
    .slice(-15)
    .reverse();
  b.appendChild(
    makeElement(`<div class="card">
        <h3>Recent stock out</h3>
        ${
          recent.length
            ? `<table><tbody>${recent
                .map(
                  (a) =>
                    `<tr${revStyle(a)}><td>${formatDate(a.date)}</td><td>${escapeHtml(prod(a.productId)?.name || "")}</td><td class="n neg">${formatQty(a.delta)}</td><td class="muted">${escapeHtml(a.note)}</td><td>${revCell("adjustments", a, "stock out")}</td></tr>`,
                )
                .join("")}</tbody></table>`
            : '<div class="empty">Nothing taken off yet.</div>'
        }
      </div>`),
  );
}
let outSaving = false;
async function saveStockOut() {
  if (outSaving) return;
  const p = prod(document.getElementById("oprod").value);
  const q = +document.getElementById("oqty").value || 0;
  if (!p) return toast("⚠ Choose the product");
  if (!(q > 0)) return toast("⚠ Type how many");
  if (q > p.qty) return toast(`⚠ Only ${formatQty(p.qty)} on the shelf`);
  const why = document.getElementById("orsn").value;
  const extra = document.getElementById("onote").value.trim();
  if (why === "Other" && !extra) return toast("⚠ Say what happened in the note");
  outSaving = true;
  const id = await call("post", "adjustment", {
    product_id: p.id,
    qty_delta: -q,
    note: extra ? `${why}: ${extra}` : why,
  });
  outSaving = false;
  if (!id) return;
  toast(`✓ ${formatQty(q)} ${p.name} taken off`);
  await refresh();
  render();
}
// Return to a supplier: pick the purchase the goods came on, then the quantities.
function outToSupplier(b) {
  const returned = new Map();
  for (const p of bizRows(appData.purchases))
    if (p.isReturn)
      for (const l of p.lines)
        returned.set(l.purchaseLineId, (returned.get(l.purchaseLineId) || 0) - l.qty);
  const list = bizRows(appData.purchases)
    .filter(
      (p) =>
        !p.isReturn &&
        !p.isReversal &&
        !p.reversedBy &&
        p.lines.some((l) => l.qty - (returned.get(l.lineId) || 0) > 1e-9),
    )
    .slice()
    .reverse();
  b.innerHTML = `<div class="card">
      <h3>Return to a supplier</h3>
      <input id="returnSearch" placeholder="Find PO, supplier or item" aria-label="Find purchase">
      <div class="hint help">Choose the purchase the goods came on. The money comes off what we owe the supplier, or comes back in cash.</div>
      ${
        list.length
          ? `<div class="tablewrap"><table>
              <thead><tr><th>Date</th><th>PO</th><th>Supplier</th><th>Items</th><th class="n">Total</th><th></th></tr></thead>
              <tbody>${list
                .map(
                  (p) =>
                    `<tr><td>${formatDate(p.date)}</td><td>${escapeHtml(entryTag(p))} ${escapeHtml(p.note)}</td><td>${escapeHtml(party(p.supplierId)?.name || "—")}</td><td class="muted u-fs12">${escapeHtml(p.lines.map((l) => prod(l.productId)?.name || "?").join(", "))}</td><td class="n">${formatNumber(p.total)}</td><td><button class="btn sm sec" onclick="purReturnModal(${p.id})">${icon("arrow-return-left")} Return items</button></td></tr>`,
                )
                .join("")}</tbody></table></div>`
          : '<div class="empty">No purchases to return yet. Stock comes in through Stock in.</div>'
      }
    </div>`;
  document.getElementById("returnSearch").oninput = (e) => {
    const query = e.target.value.trim().toLowerCase();
    for (const row of b.querySelectorAll("tbody tr"))
      row.hidden = !row.textContent.toLowerCase().includes(query);
  };
}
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
      <h3>Stock in &middot; Purchase order (PO) <span class="chip" id="pbizn">${escapeHtml(bizName(purchaseDraft.business))}</span></h3>
      <div class="hint help">Adds stock and recomputes the weighted-average cost; suggested sale price uses ${appData.settings.retailMarkup || 0}% markup.</div>
      <div class="row">
        <div class="fld"><label>Supplier</label><select id="psup"><option value="">— none (paid in full) —</option>${sup.map((s) => `<option value="${s.id}" ${s.id == purchaseDraft.supplierId ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("")}</select>
        </div>
        <div class="fld sm"><label>Date</label><input id="pdate" type="date" value="${purchaseDraft.date}"></div>
      </div>
      <div id="pl" class="u-mt8"></div>
      <div class="sb u-mt4"><button class="btn sm sec" onclick="addPL()">+ Item</button><span class="b" id="ptot">${currencySymbol()} 0</span>
      </div>
      <div class="row u-mt6">
        <div class="fld sm"><label>Paid now</label><input id="ppaid" type="number" step="any" value="${purchaseDraft.paid ?? 0}" min="0"></div>
        <div class="fld xs u-self-end"><button class="btn sm sec" type="button" onclick="payInFull()">Paid in full</button></div>
        <div class="fld sm"><label>Paid by</label>${modeSelect("pmop")}
        </div>
        <div class="fld"><label>Invoice #</label><input id="pnote" value="${escapeHtml(purchaseDraft.note)}" oninput="purchaseDraft.note=this.value"></div>
        <div class="fld xs u-self-end"><button class="btn" id="psave" onclick="savePurchase()">${icon("floppy")} Save</button>
        </div>
      </div>
      <div class="hint u-mt6" id="powed"></div>
    </div>`;
  // Deliveries the counter wrote down still need the owner's costs before they are stock.
  const waiting = (appData.stockReceipts || []).filter(
    (r) => r.status === "pending" && inBiz(r),
  ).length;
  if (waiting)
    box.prepend(
      makeElement(
        `<div class="card waitbar"><div class="sb"><span>${icon("shop")} <b>${waiting} deliver${waiting === 1 ? "y" : "ies"}</b> written down at the counter ${waiting === 1 ? "is" : "are"} waiting for your costs and approval.</span><button class="btn sm" onclick="skTab='counter';render()">Review</button></div></div>`,
      ),
    );
  document.getElementById("psup").onchange = (e) => {
    purchaseDraft.supplierId = e.target.value;
    ptot();
  };
  const mop = document.getElementById("pmop");
  if (purchaseDraft.method) mop.value = purchaseDraft.method;
  mop.onchange = () => (purchaseDraft.method = mop.value);
  document.getElementById("ppaid").oninput = () => ptot();
  document.getElementById("pdate").onchange = (e) => (purchaseDraft.date = e.target.value);
  drawPL();
  const allRecent = bizRows(appData.purchases).slice().reverse();
  const recent = allRecent.slice(0, purShowAll ? allRecent.length : 15);
  const detail = (p) => {
    const t = escapeHtml(entryTag(p));
    return typeof xpRec === "function" ? xpRec(p.table || "purchases", p.id, t) : t;
  };
  if (recent.length)
    box.appendChild(
      makeElement(
        `<div class="card">
            <h3>Recent purchase orders & returns</h3>
            <table>
              <tbody>${recent
                .map(
                  (
                    p,
                  ) => `<tr${revStyle(p)}><td>${formatDate(p.date)}</td><td>${p.isReturn ? `<span class="chip warn">${icon("arrow-return-left")}</span> ` : ""}${detail(p)} ${escapeHtml(party(p.supplierId)?.name || "—")} <span class="muted">${escapeHtml(p.note)}</span></td><td class="n">${formatNumber(p.total)}</td><td class="n muted">${p.isReturn ? (p.mop ? "refund " + formatNumber(-p.paid) + " " + escapeHtml(p.mop) : "off account") : "paid " + formatNumber(p.paid)}</td><td class="u-nowrap">${revCell("purchases", p, "purchase")}${!p.isReturn && !p.isReversal && !p.reversedBy ? ` <button class="link" onclick="purReturnModal(${p.id})">${icon("arrow-return-left")} return</button>` : ""}</td>
          </tr>`,
                )
                .join("")}</tbody>
            </table>
            ${allRecent.length > 15 ? `<button class="link u-mt6" onclick="purShowAll=!purShowAll;render()">${purShowAll ? "Show the latest 15" : `Show all ${allRecent.length}`}</button>` : ""}
          </div>`,
      ),
    );
  else
    box.appendChild(
      makeElement(
        `<div class="card"><h3>Recent purchase orders & returns</h3><div class="empty">No purchases yet for ${escapeHtml(bizName(purchaseDraft.business))}.</div></div>`,
      ),
    );
};
let purShowAll = false;
const purTotal = () =>
  Math.round(purchaseDraft.lines.reduce((a, l) => a + l.qty * l.cost, 0) * 100) / 100;
function payInFull() {
  const e = document.getElementById("ppaid");
  if (e) e.value = purTotal();
  ptot();
}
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
    toast(`Everything on ${recNo("purchases", id)} has already gone back`);
    return;
  }
  const sup = party(p.supplierId);
  const modes =
    (sup ? `<option value="Account">Take off what we owe ${escapeHtml(sup.name)}</option>` : "") +
    moneyModes()
      .map((m) => `<option value="${escapeHtml(m)}">Supplier refunds by ${escapeHtml(m)}</option>`)
      .join("");
  openModal(`<h3>${icon("arrow-return-left")} Return to supplier — ${escapeHtml(p.no)}</h3>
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
  if (purchaseReturnDraft.lines.some((l) => l.back < 0))
    return toast("Return quantities cannot be negative");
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
  toast(`✓ Return to supplier saved · ${newNo("purchase_returns", id)}`, 2500);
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
        <tr><th>Product</th><th class="n">On hand</th><th class="n">Qty</th><th class="n">Unit cost</th><th class="n">Line</th><th>Suggest</th><th></th>
        </tr>
      </thead>
      <tbody>${purchaseDraft.lines
        .map((l, i) => {
          const sug = l.cost > 0 ? l.cost * (1 + (appData.settings.retailMarkup || 0) / 100) : 0;
          return `<tr><td><select data-search onchange="purchaseDraft.lines[${i}].productId=+this.value||'';drawPL()"><option value="">—</option>${opts.replace(`value="${l.productId}"`, `value="${l.productId}" selected`)}</select></td><td class="n muted">${l.productId ? formatQty(prod(l.productId)?.qty || 0) : "—"}</td><td class="n"><input type="number" min="0" value="${l.qty}" style="width:70px;text-align:right" oninput="purchaseDraft.lines[${i}].qty=+this.value||0;purchaseLineTotal(this,${i})"></td><td class="n"><input type="number" min="0" value="${l.cost ?? ""}" style="width:84px;text-align:right" oninput="purchaseDraft.lines[${i}].cost=this.value===''?null:+this.value;purchaseLineTotal(this,${i})"></td><td class="n">${formatNumber(l.qty * l.cost)}</td><td class="muted">${sug ? formatNumber(sug) : "—"}</td><td><button class="link del" onclick="purchaseDraft.lines.splice(${i},1);drawPL()">${icon("x-lg")}</button></td>
        </tr>`;
        })
        .join("")}</tbody>
    </table>`;
  ptot();
}
// Totals under the lines. With no supplier the purchase must be paid in full, so Paid follows
// the total; with a supplier it says what will stay owed to them.
function purchaseLineTotal(input, i) {
  const line = purchaseDraft.lines[i];
  const cells = input.closest("tr").cells;
  cells[4].textContent = formatNumber(line.qty * line.cost);
  cells[5].textContent =
    line.cost > 0
      ? formatNumber(line.cost * (1 + (appData.settings.retailMarkup || 0) / 100))
      : "—";
  ptot();
}
function ptot() {
  const t = purTotal();
  const e = document.getElementById("ptot");
  if (e) e.textContent = money(t);
  const paidEl = document.getElementById("ppaid"),
    owedEl = document.getElementById("powed");
  if (!paidEl || !owedEl) return;
  const noSup = !purchaseDraft.supplierId;
  paidEl.readOnly = noSup;
  if (noSup) paidEl.value = t;
  const paid = +paidEl.value || 0;
  purchaseDraft.paid = paid;
  owedEl.innerHTML = noSup
    ? "No supplier: the purchase is paid in full from the method above."
    : paid > t
      ? `<span class="neg">Paid is more than the purchase total (${money(t)}).</span>`
      : `Owed to ${escapeHtml(party(purchaseDraft.supplierId)?.name || "the supplier")} for this purchase: <b>${money(t - paid)}</b>`;
}
let oSaving = false;
async function savePurchase() {
  if (oSaving) return;
  const lines = purchaseDraft.lines;
  if (lines.some((l) => !l.productId || !(l.qty > 0)))
    return toast("Choose a product and positive quantity for every row, or remove the row");
  if (!lines.length) {
    toast("Add item");
    return;
  }
  if (lines.some((l) => !Number.isFinite(l.cost) || l.cost < 0))
    return toast("⚠ A unit cost is missing");
  const paid = document.getElementById("ppaid").valueAsNumber;
  if (!Number.isFinite(paid)) return toast("Enter the amount paid, or 0 for credit");
  if (!purchaseDraft.date) return toast("Choose a purchase date");
  if (paid < 0) return toast("⚠ Paid cannot be negative");
  if (paid > purTotal()) return toast("⚠ Paid is more than the purchase total");
  if (!purchaseDraft.supplierId && paid < purTotal())
    return toast("⚠ Pick the supplier, or pay in full");
  oSaving = true;
  const btn = document.getElementById("psave");
  if (btn) btn.disabled = true;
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
  if (btn) btn.disabled = false;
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
  toast(`✓ Stock added · ${newNo("purchases", id)}`, 2500);
  await refresh();
  render();
}
let srQ = "",
  srCat = "",
  srStatus = "";
const SR_STATUS = [
  ["", "Every status"],
  ["low", "Low stock"],
  ["out", "Out of stock"],
  ["neg", "Below zero"],
  ["off", "Does not reconcile"],
  ["ok", "In stock"],
];
stockPages.report = (box) => {
  const movements = new Map();
  function move(id, incoming, outgoing) {
    if (!movements.has(id)) movements.set(id, { pin: 0, sout: 0 });
    const totals = movements.get(id);
    totals.pin += incoming;
    totals.sout += outgoing;
  }
  for (const o of appData.openings) if (o.kind === "stock") move(o.productId, o.qty, 0);
  for (const purchase of appData.purchases)
    for (const l of purchase.lines) move(l.productId, l.qty, 0);
  for (const sale of appData.sales) for (const l of sale.lines) move(l.productId, 0, l.qtyBase);
  for (const visit of appData.opd)
    for (const l of visit.products || []) move(l.productId, 0, l.qtyBase);
  // no column of its own (owner, 2026-12-23): found more = In, damaged or missing = Out
  for (const a of appData.adjustments)
    move(a.productId, Math.max(a.delta, 0), Math.max(-a.delta, 0));
  // Reversal lines already carry negative quantities.
  for (const t of appData.transfers || [])
    for (const l of t.lines)
      if (t.direction === "out") move(l.productId, 0, l.qty);
      else move(l.productId, l.qty, 0);
  const allRows = bizRows(appData.products)
    .filter((p) => !p.isService)
    .map((p) => {
      const { pin, sout } = movements.get(p.id) || { pin: 0, sout: 0 };
      const expc = pin - sout,
        diff = Math.round((p.qty - expc) * 1000) / 1000;
      const status =
        Math.abs(diff) > 0.001
          ? "off"
          : p.qty < 0
            ? "neg"
            : p.qty === 0
              ? "out"
              : p.qty <= lowOf(p)
                ? "low"
                : "ok";
      return { p, pin, sout, expc, diff, status };
    });
  const cats = [...new Set(allRows.map((r) => r.p.category).filter(Boolean))].sort();
  if (!cats.includes(srCat)) srCat = "";
  const q = srQ.trim().toLowerCase();
  const rows = allRows.filter(
    (r) =>
      (!srCat || r.p.category === srCat) &&
      (!srStatus || r.status === srStatus || (srStatus === "low" && r.status === "out")) &&
      (!q || `${r.p.code} ${r.p.name}`.toLowerCase().includes(q)),
  );
  const shownValue = rows.reduce((a, r) => a + r.p.qty * (r.p.avgCost || 0), 0);
  const mism = allRows.filter((r) => r.status === "off");
  setReport(
    "Stock report",
    ["Code", "Product", "Came in", "Went out", "Should be left", "In stock now", "Worth (Rs)"],
    rows.map((r) => [
      r.p.code,
      r.p.name,
      formatQty(r.pin),
      formatQty(r.sout),
      formatQty(r.expc),
      formatQty(r.p.qty),
      formatNumber(r.p.qty * r.p.avgCost),
    ]),
    `${rows.length} product(s) · value ${formatNumber(shownValue)}`,
  );
  box.innerHTML =
    expBar("Stock report") +
    `<div class="card">
        <div class="sb">
          <h3>Stock reconciliation</h3>
          <button class="btn sm sec" id="reorderPlan" onclick="stockPages.reorder(document.getElementById('skb'))">Plan reorder</button><span class="b">Value: ${money(inStock())}</span>
        </div>
        <div class="row">
          <div class="fld"><label>Search</label><input id="srq" placeholder="Code or name" value="${escapeHtml(srQ)}"></div>
          <div class="fld sm"><label>Category</label><select id="srcat"><option value="">All</option>${cats.map((c) => `<option ${c === srCat ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}</select></div>
          <div class="fld sm"><label>Status</label><select id="srst">${SR_STATUS.map(([k, l]) => `<option value="${k}" ${k === srStatus ? "selected" : ""}>${l} (${k ? allRows.filter((r) => r.status === k || (k === "low" && r.status === "out")).length : allRows.length})</option>`).join("")}</select></div>
        </div>
        <p class="muted u-mt6">Showing ${rows.length} of ${allRows.length} product(s), worth ${money(shownValue)} at cost.</p>
        <div class="u-m-0-0-6 u-fs12"><span class="help">Should be left = came in − went out. Came in = opening, purchases, received, found in a count. Went out = sold, sent, damaged or missing. Returns reduce the original quantities. </span>${mism.length ? "<b>" + mism.length + " mismatch(es) in red.</b>" : `<b>All reconciled ${icon("check-lg")}</b>`}</div>
        <div class="tablewrap">
          <table>
            <thead>
              <tr><th>Product</th><th class="n">Came in</th><th class="n">Went out</th><th class="n">Should be left</th><th class="n">In stock now</th><th class="n">Worth (Rs)</th><th>Status</th>
              </tr>
            </thead>
            <tbody>${
              rows.length
                ? ""
                : '<tr><td colspan="7" class="empty">No products match these filters.</td></tr>'
            }${rows
              .sort((a, b) => b.p.qty * b.p.avgCost - a.p.qty * a.p.avgCost)
              .map(
                (r) =>
                  `<tr><td>${escapeHtml(r.p.name)}</td><td class="n">${formatQty(r.pin)}</td><td class="n">${formatQty(r.sout)}</td><td class="n">${formatQty(r.expc)}</td><td class="n">${formatQty(r.p.qty)}</td><td class="n">${formatNumber(r.p.qty * r.p.avgCost)}</td><td>${Math.abs(r.diff) > 0.001 ? `<span class="chip danger">off ${formatNumber(r.diff)}</span>` : r.p.qty < 0 ? '<span class="chip danger">negative</span>' : r.p.qty === 0 ? '<span class="chip danger">out</span>' : r.p.qty <= lowOf(r.p) ? '<span class="chip warn">low</span>' : '<span class="chip ok">ok</span>'}</td>
          </tr>`,
              )
              .join("")}</tbody>
          </table>
        </div>
      </div>`;
  srWire(box);
};
let cntMode = "sheet",
  cntDraft = {},
  cntNote = "",
  cntScope = "",
  cntQ = "",
  cntCat = "";
function srWire(box) {
  const q = document.getElementById("srq");
  if (!q) return;
  q.oninput = (e) => {
    srQ = e.target.value;
    const pos = e.target.selectionStart;
    stockPages.report(box);
    const n = document.getElementById("srq");
    n.focus();
    n.setSelectionRange(pos, pos);
  };
  document.getElementById("srcat").onchange = (e) => {
    srCat = e.target.value;
    stockPages.report(box);
  };
  document.getElementById("srst").onchange = (e) => {
    srStatus = e.target.value;
    stockPages.report(box);
  };
}
stockPages.count = (box) => {
  const seg = `<div class="seg" id="cntseg">${[
    ["sheet", "Count sheet"],
    ["one", "One product"],
  ]
    .map(
      ([k, l]) =>
        `<button class="${cntMode === k ? "on" : ""}" onclick="cntMode='${k}';stockPages.count(document.getElementById('skb'))">${l}</button>`,
    )
    .join("")}</div>`;
  if (cntMode === "sheet") return countSheet(box, seg);
  box.innerHTML = `${seg}<div class="card">
      <h3>Adjust / physical count</h3>
      <div class="hint">Damage, expiry, theft, or correcting a count — posts to P&L at average cost so the books balance. A reason is required.</div>
      <div class="row">
        <div class="fld"><label>Product</label><select id="aprod" data-search><option value="">—</option>${stockOpts(bizF)}</select>
        </div>
        <div class="fld sm"><label>Mode</label><select id="amode"><option value="delta">Add/remove ±</option><option value="set">Set exact count</option></select>
        </div>
        <div class="fld sm"><label>Qty</label><input id="aqty" type="number" step="any" placeholder="Enter quantity"></div>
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
// The count sheet: every product with its stock in the books; type what is on the shelf.
const cntProducts = () => bizRows(appData.products).filter((p) => !p.isService && p.active);
function countSheet(box, seg) {
  const scope = appData.meta.branchId + "/" + bizF;
  if (scope !== cntScope) {
    cntScope = scope;
    cntDraft = {};
    cntNote = cntQ = cntCat = "";
  }
  const all = cntProducts();
  const cats = [...new Set(all.map((p) => p.category).filter(Boolean))].sort();
  const q = cntQ.trim().toLowerCase();
  const rows = all
    .filter((p) => !cntCat || p.category === cntCat)
    .filter((p) => !q || `${p.code} ${p.name}`.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  box.innerHTML = `${seg}<div class="card">
      <h3>Physical count — ${escapeHtml(bizName(bizF || "pets_medic"))}</h3>
      <div class="hint help">Count the shelf and type what you find. Only the products you type and that differ from the books are changed: each difference is saved as a stock adjustment at average cost, with the reason below. Leave a box empty to skip that product.</div>
      <div class="row">
        <div class="fld"><label>Search</label><input id="cntq" placeholder="Code or name" value="${escapeHtml(cntQ)}"></div>
        <div class="fld sm"><label>Category</label><select id="cntcat"><option value="">All</option>${cats.map((c) => `<option ${c === cntCat ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}</select></div>
      </div>
      <div class="tablewrap u-mt8">
        <table id="cnttab">
          <thead>
            <tr><th>Code</th><th>Product</th><th>Unit</th><th class="n">In the books</th><th class="n">Counted</th><th class="n">Difference</th></tr>
          </thead>
          <tbody>${
            rows
              .map(
                (p) =>
                  `<tr data-id="${p.id}"><td class="muted">${escapeHtml(p.code)}</td><td>${escapeHtml(p.name)}</td><td class="muted">${escapeHtml(p.unit || "")}</td><td class="n">${formatQty(p.qty)}</td><td class="n"><input type="number" min="0" step="any" style="width:90px;text-align:right" value="${cntDraft[p.id]?.value ?? ""}" oninput="cntDraft[${p.id}]={value:this.value,expected:${p.qty},invalid:this.validity.badInput};cntDiff(${p.id})"></td><td class="n" id="cntd${p.id}"></td></tr>`,
              )
              .join("") || '<tr><td colspan="6" class="empty">No products match.</td></tr>'
          }</tbody>
        </table>
      </div>
      <div class="row u-mt8">
        <div class="fld"><label>Reason for the count</label><input id="cntnote" value="${escapeHtml(cntNote)}" oninput="cntNote=this.value" placeholder="e.g. Month-end count"></div>
        <div class="fld xs u-self-end"><button class="btn" id="cntsave" onclick="saveCount()">${icon("floppy")} Save count</button></div>
      </div>
      <div class="hint" id="cntsum"></div>
    </div>`;
  document.getElementById("cntq").oninput = (e) => {
    cntQ = e.target.value;
    const pos = e.target.selectionStart;
    countSheet(box, seg);
    const n = document.getElementById("cntq");
    n.focus();
    n.setSelectionRange(pos, pos);
  };
  document.getElementById("cntcat").onchange = (e) => {
    cntCat = e.target.value;
    countSheet(box, seg);
  };
  for (const p of rows) if (cntDraft[p.id]) cntDiff(p.id, false);
  cntSummary();
}
// The counted lines that differ from the books (typed boxes only).
function cntChanges() {
  return cntProducts()
    .filter((p) => cntDraft[p.id] && (cntDraft[p.id].invalid || cntDraft[p.id].value !== ""))
    .map((p) => {
      const { value, expected, invalid } = cntDraft[p.id];
      return {
        p,
        expected,
        counted: +value,
        diff: +value - p.qty,
        invalid: invalid || +value < 0 || Math.abs(expected - p.qty) > 1e-9,
      };
    });
}
function cntDiff(id, summarize = true) {
  const cell = document.getElementById("cntd" + id);
  const p = prod(id);
  if (cell && p) {
    const v = cntDraft[id]?.value;
    if (cntDraft[id]?.invalid) cell.textContent = "Enter a number";
    else if (v === undefined || v === "") cell.innerHTML = "";
    else {
      const d = Math.round((+v - p.qty) * 1e9) / 1e9;
      cell.innerHTML =
        +v < 0
          ? '<span class="neg">cannot be below 0</span>'
          : d === 0
            ? '<span class="muted">matches</span>'
            : `<span class="${d < 0 ? "neg" : "pos"} b">${d > 0 ? "+" : ""}${d.toLocaleString("en-PK", { maximumFractionDigits: 9 })}</span>`;
    }
  }
  if (summarize) cntSummary();
}
function cntSummary() {
  const sum = document.getElementById("cntsum");
  if (sum) {
    const ch = cntChanges();
    const diff = ch.filter((x) => Math.abs(x.diff) > 1e-9);
    const hidden = ch.filter((x) => !document.getElementById("cntd" + x.p.id)).length;
    sum.textContent = ch.length
      ? `${ch.length} counted, ${diff.length} differ from the books. ${hidden ? hidden + " hidden by filters, included on save." : ""}`
      : "Nothing typed yet.";
  }
}
let cntSaving = false;
async function saveCount() {
  if (cntSaving) return;
  const ch = cntChanges();
  if (ch.some((x) => x.invalid))
    return toast("⚠ Check negative, incomplete or outdated counts. Re-enter changed quantities.");
  const diff = ch.filter((x) => Math.abs(x.diff) > 1e-9);
  if (!diff.length)
    return toast(
      ch.length ? "Everything counted matches the books" : "Type a counted quantity first",
    );
  const note = document.getElementById("cntnote").value.trim();
  if (!note) {
    toast("⚠ Give the reason for the count");
    document.getElementById("cntnote").focus();
    return;
  }
  const ok = await askConfirm(
    `Save the count? ${diff.length} product(s) will be adjusted to what was counted.`,
  );
  if (!ok) return;
  cntSaving = true;
  const btn = document.getElementById("cntsave");
  if (btn) btn.disabled = true;
  const id = await call("post", "count", {
    business: bizF || "pets_medic",
    note,
    lines: diff.map((x) => ({ product_id: x.p.id, counted: x.counted, expected: x.expected })),
  });
  cntSaving = false;
  if (btn) btn.disabled = false;
  if (!id) return;
  cntDraft = {};
  cntNote = "";
  toast(`✓ Count saved: ${diff.length} product(s) adjusted`);
  await refresh();
  render();
}
let adjSaving = false;
async function saveAdj() {
  if (adjSaving) return;
  const id = document.getElementById("aprod").value;
  if (!id) {
    toast("Pick product");
    return;
  }
  const p = prod(id);
  const q = document.getElementById("aqty").valueAsNumber;
  const exact = document.getElementById("amode").value === "set";
  if (!Number.isFinite(q) || (exact && q < 0)) return toast("Enter a valid quantity");
  const delta = exact ? q - p.qty : q;
  if (delta === 0) {
    toast("No change");
    return;
  }
  const note = (
    document.getElementById("ars").value +
    ": " +
    document.getElementById("an").value
  ).replace(/:\s*$/, "");
  adjSaving = true;
  try {
    if (
      !(await call("post", "adjustment", {
        product_id: +id,
        qty_delta: delta,
        expected: p.qty,
        note,
      }))
    )
      return;
    toast("✓ Adjusted");
    await refresh();
    render();
  } finally {
    adjSaving = false;
  }
}
let mvQ = "",
  mvKind = "",
  mvFrom = "",
  mvTo = "",
  mvShown = 300;
const MV_KINDS = [
  ["", "Every type"],
  ["purchase", "Stock in (purchases)"],
  ["sale", "Sold (sales and OPD)"],
  ["return", "Returns"],
  ["adjust", "Adjustments and counts"],
  ["transfer", "Branch transfers"],
  ["opening", "Opening stock"],
];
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
        "opening",
      ]);
  });
  appData.purchases.forEach((p) =>
    p.lines.forEach((l) =>
      mv.push([
        p.date,
        nm(l.productId),
        p.isReturn ? entryTag(p) : p.isReversal ? "Purchase reversal" : "Stock in " + p.no,
        l.qty,
        p.business,
        p.isReturn ? "return" : "purchase",
      ]),
    ),
  );
  appData.sales.forEach((s) =>
    s.lines.forEach((l) => {
      if (!prod(l.productId)?.isService)
        mv.push([
          s.date,
          nm(l.productId),
          entryTag(s),
          -l.qtyBase,
          s.business,
          s.isReturn ? "return" : "sale",
        ]);
    }),
  );
  appData.opd.forEach((o) =>
    (o.products || []).forEach((l) =>
      mv.push([
        o.date,
        nm(l.productId),
        o.isReversal ? "OPD reversal" : "OPD visit " + o.no,
        -l.qtyBase,
        o.business,
        "sale",
      ]),
    ),
  );
  appData.adjustments.forEach((a) =>
    mv.push([a.date, nm(a.productId), "Adj: " + a.note, a.delta, a.business, "adjust"]),
  );
  // stock sent to or received from another branch
  const brName = (id) =>
    (appData.meta.branches || []).find((b) => b.id === id)?.name || "branch " + id;
  (appData.transfers || []).forEach((t) =>
    t.lines.forEach((l) =>
      mv.push([
        t.date,
        nm(l.productId),
        `${t.direction === "out" ? "Sent to" : "Received from"} ${brName(t.otherBranchId)} ${t.transferNo || "#" + t.id}${t.isReversal ? " (reversal)" : ""}`,
        (t.direction === "out" ? -1 : 1) * l.qty,
        t.business,
        "transfer",
      ]),
    ),
  );
  const q = mvQ.trim().toLowerCase();
  const list = mv
    .filter((m) => !bizF || m[4] === bizF)
    .filter((m) => !mvKind || m[5] === mvKind)
    .filter((m) => (!mvFrom || m[0] >= mvFrom) && (!mvTo || m[0] <= mvTo))
    .filter(
      (m) => !q || String(m[1]).toLowerCase().includes(q) || String(m[2]).toLowerCase().includes(q),
    )
    .sort((a, b) => b[0].localeCompare(a[0]));
  const inQ = list.reduce((a, m) => a + (m[3] > 0 ? m[3] : 0), 0),
    outQ = list.reduce((a, m) => a + (m[3] < 0 ? -m[3] : 0), 0);
  setReport(
    "Stock movement",
    ["Date", "Product", "Type", "In/Out"],
    list.map((m) => [formatDate(m[0]), m[1], m[2], formatQty(m[3])]),
    `${list.length} movement(s) · in ${formatQty(inQ)} · out ${formatQty(outQ)}`,
  );
  box.innerHTML =
    expBar("Stock movement") +
    `<div class="card">
        <div class="row">
          <div class="fld"><label>Product or reference</label><input id="mvq" value="${escapeHtml(mvQ)}" placeholder="Search"></div>
          <div class="fld sm"><label>Type</label><select id="mvk">${MV_KINDS.map(([k, l]) => `<option value="${k}" ${k === mvKind ? "selected" : ""}>${l}</option>`).join("")}</select></div>
          <div class="fld sm"><label>From</label><input id="mvf" type="date" value="${mvFrom}"></div>
          <div class="fld sm"><label>To</label><input id="mvt" type="date" value="${mvTo}"></div>
          <div class="fld xs u-self-end">${searchBtn("", "mvgo")}</div>
        </div>
        <p class="muted u-mt6">${list.length} movement(s): ${formatQty(inQ)} in, ${formatQty(outQ)} out.</p>
        <div class="tablewrap">
          <table>
            <thead>
              <tr><th>Date</th><th>Product</th><th>Type</th><th class="n">In/Out</th>
              </tr>
            </thead>
            <tbody>${
              list
                .slice(0, mvShown)
                .map(
                  (m) =>
                    `<tr><td>${formatDate(m[0])}</td><td>${escapeHtml(m[1])}</td><td>${escapeHtml(m[2])}</td><td class="n ${m[3] < 0 ? "neg" : "pos"}">${m[3] > 0 ? "+" : ""}${formatQty(m[3])}</td>
              </tr>`,
                )
                .join("") || '<tr><td colspan=4 class="empty">No stock movements match.</td></tr>'
            }</tbody>
          </table>
        </div>
        ${list.length > mvShown ? `<button class="link u-mt6" onclick="mvShown+=300;stockPages.moves(document.getElementById('skb'))">Show 300 more (${list.length - mvShown} left)</button>` : ""}
      </div>`;
  const wire = (id, fn, ev = "onchange") => (document.getElementById(id)[ev] = fn);
  wire("mvk", (e) => ((mvKind = e.target.value), (mvShown = 300), stockPages.moves(box)));
  document.getElementById("mvgo").onclick = () => {
    [mvFrom, mvTo] = ["mvf", "mvt"].map((id) => document.getElementById(id).value);
    if (mvFrom && mvTo && mvFrom > mvTo) [mvFrom, mvTo] = [mvTo, mvFrom];
    mvShown = 300;
    stockPages.moves(box);
  };
  wire(
    "mvq",
    (e) => {
      mvQ = e.target.value;
      mvShown = 300;
      const pos = e.target.selectionStart;
      stockPages.moves(box);
      const n = document.getElementById("mvq");
      n.focus();
      n.setSelectionRange(pos, pos);
    },
    "oninput",
  );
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
      <button class="link" onclick="stockPages.report(document.getElementById('skb'))">← Stock report</button>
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
      <span class="flex">${sid ? `<button class="btn sm sec" onclick="reorderToOrder(${gi})">${icon("pencil-square")} Make supplier order</button>` : ""}<button class="btn sm" onclick="reorderToStockIn(${gi})">${icon("box-arrow-in-down")} Stock in these</button></span>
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
// The goods have come: open Stock in with this supplier and these items (cost = last paid).
async function reorderToStockIn(gi) {
  const [sid, items] = stockPages._reorderGroups[gi];
  const lines = items
    .map((x, i) => ({
      productId: x.p.id,
      qty: +document.getElementById(`ro_${gi}_${i}`).value || 0,
      cost: lastCostOf(x.p.id),
    }))
    .filter((l) => l.qty > 0);
  if (!lines.length) return toast("Every quantity is 0");
  if (
    purchaseDraft?.lines.length &&
    !(await askConfirm("Replace the current Stock in draft with these items?"))
  )
    return;
  purchaseDraft = {
    business: roOpt.business,
    supplierId: sid || "",
    lines,
    date: today(),
    note: "",
  };
  skTab = "in";
  render();
}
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
  toast(`✓ Order to supplier ${newNo("orders", id, { kind: "purchase" })} made`);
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
      <div class="hint help">Stock that has not sold in the period. Consider a return to the supplier, a discount, or moving it to another branch. Never-sold items may simply be new.</div>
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
