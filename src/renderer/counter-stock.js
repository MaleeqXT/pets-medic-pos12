"use strict";
/* ===================== COUNTER — Stock (owner's request 2026-12-06) =====================
   The counter sees what is in stock (quantity, unit, selling price, low / out marks) and writes
   down new stock as it arrives. No cost or value anywhere, and nothing here can change the stock
   list: a delivery entered here waits for the owner, who approves it with the cost prices (then
   the stock goes up) or rejects it with a reason. */

let stkQ = "";
let stkShow = "all"; // all | low | out | waiting
let rcvDraft = null;
let rcvBill = null; // picked photo of the supplier's bill { token, name }

const RCV_STATUS = {
  pending: ["Waiting for owner", "warn"],
  approved: ["Added to stock", "ok"],
  rejected: ["Rejected", "danger"],
};

// Quantities entered at the counter that the owner has not approved yet, per product.
function rcvWaiting(biz) {
  const m = new Map();
  for (const r of appData.stockReceipts || [])
    if (r.status === "pending" && r.business === biz)
      for (const l of r.lines) m.set(l.productId, (m.get(l.productId) || 0) + l.qty);
  return m;
}
// Expiry printed on the most recent delivery of each product (for products that need one).
function rcvLastExpiry(biz) {
  const m = new Map();
  for (const r of appData.stockReceipts || [])
    if (r.status !== "rejected" && r.business === biz)
      for (const l of r.lines) if (l.expiry) m.set(l.productId, l.expiry);
  return m;
}

function stockScreen(v) {
  const biz = shownBusiness();
  const kt = biz === "khosa_traders";
  const nPending = (appData.stockReceipts || []).filter(
    (r) => r.status === "pending" && r.business === biz,
  ).length;
  v.appendChild(
    makeElement(`<div class="scr">
      <div class="scrh">
        <h2>${icon("box-seam")} Stock — ${escapeHtml(bizName(biz))}</h2>
        <div class="flex">${ordersOnSale() ? `<button class="btn sec" id="stkord" onclick="stockOrders()">${icon("pencil-square")} Orders to suppliers${openOrders("purchase") ? ` (${openOrders("purchase")} open)` : ""}</button>` : ""}<button class="btn" onclick="newStockReceipt()">${icon("truck")} New stock arrived</button></div>
      </div>
      <div class="sb">
        <div class="fld u-flex1"><input id="stkq" placeholder="Search name, code${kt ? ", company" : ""}" value="${escapeHtml(stkQ)}" autocomplete="off"></div>
        <div class="seg" id="stkseg">${[
          ["all", "All"],
          ["low", "Low"],
          ["out", "Out of stock"],
          ["waiting", `Deliveries${nPending ? ` (${nPending} waiting)` : ""}`],
        ]
          .map(
            ([k, l]) => `<button data-k="${k}" class="${stkShow === k ? "on" : ""}">${l}</button>`,
          )
          .join("")}</div>
      </div>
      <div class="hint u-mt6">View only. When stock arrives press <b>New stock arrived</b>: the owner checks it and adds the cost, then it shows here.</div>
      <div id="stkl"></div>
    </div>`),
  );
  const q = document.getElementById("stkq");
  q.oninput = () => {
    stkQ = q.value;
    drawStockList();
  };
  document.querySelectorAll("#stkseg button").forEach(
    (b) =>
      (b.onclick = () => {
        stkShow = b.dataset.k;
        render();
      }),
  );
  drawStockList();
  if (!stkQ) setTimeout(() => q.focus(), 30);
}

function drawStockList() {
  const box = document.getElementById("stkl");
  if (!box) return;
  const biz = shownBusiness();
  if (stkShow === "waiting") {
    box.innerHTML = rcvListHtml(biz);
    return;
  }
  const kt = biz === "khosa_traders";
  const waiting = rcvWaiting(biz);
  const lastExp = rcvLastExpiry(biz);
  const soon = addDays(today(), 60);
  const qq = stkQ.trim().toLowerCase();
  let list = appData.products.filter((p) => p.business === biz && p.active && !p.isService);
  if (qq)
    list = list.filter((p) =>
      [p.name, p.code, p.company, p.nameUr].some((x) => (x || "").toLowerCase().includes(qq)),
    );
  if (stkShow === "low") list = list.filter((p) => p.qty > 0 && p.qty <= lowOf(p));
  if (stkShow === "out") list = list.filter((p) => p.qty <= 0);
  const shown = list.slice(0, 400);
  const mark = (p) =>
    p.qty <= 0
      ? '<span class="chip danger">Out</span>'
      : p.qty <= lowOf(p)
        ? '<span class="chip warn">Low</span>'
        : "";
  const exp = (p) => {
    const e = lastExp.get(p.id);
    if (!e) return p.expiryReq ? '<span class="muted">—</span>' : "";
    const cls = e < today() ? "neg" : e <= soon ? "warn" : "";
    return `<span class="${cls}" title="Expiry on the last delivery">${escapeHtml(formatDate(e))}</span>`;
  };
  box.innerHTML = list.length
    ? `<div class="tablewrap" style="margin-top:6px;max-height:62vh">
        <table id="stkt">
          <thead>
            <tr><th>Code</th><th>Product</th>${kt ? "<th>Company</th>" : ""}<th>Unit</th><th class="n">In stock</th><th class="n">Waiting</th><th class="n">Sale price</th><th>Expiry</th><th></th></tr>
          </thead>
          <tbody>${shown
            .map(
              (
                p,
              ) => `<tr><td class="muted">${escapeHtml(p.code)}</td><td>${escapeHtml(p.name)}</td>${kt ? `<td>${escapeHtml(p.company)}</td>` : ""}<td>${escapeHtml(p.unit)}</td>
              <td class="n"><b>${formatQty(p.qty)}</b></td><td class="n muted">${waiting.get(p.id) ? "+" + formatQty(waiting.get(p.id)) : ""}</td>
              <td class="n">${p.retail ? money(p.retail) : ""}</td><td>${exp(p)}</td><td>${mark(p)}</td></tr>`,
            )
            .join("")}</tbody>
        </table>
      </div>
      <div class="muted u-fs11 u-mt4">${list.length} product(s)${list.length > shown.length ? `, first ${shown.length} shown — search to narrow` : ""}. "Waiting" = entered here, not yet approved by the owner.</div>`
    : '<div class="empty">Nothing matches.</div>';
}

function rcvItems(r) {
  return r.lines
    .map(
      (l) =>
        `${escapeHtml(prod(l.productId)?.name || "?")} × ${formatQty(l.qty)}${l.expiry ? ` <span class="muted">(exp ${escapeHtml(formatDate(l.expiry))})</span>` : ""}`,
    )
    .join(", ");
}
function rcvListHtml(biz) {
  const list = (appData.stockReceipts || [])
    .filter((r) => r.business === biz)
    .slice()
    .reverse()
    .slice(0, 60);
  if (!list.length) return '<div class="empty">No deliveries entered yet.</div>';
  return `<div class="tablewrap" style="margin-top:6px;max-height:62vh">
      <table>
        <thead><tr><th>No.</th><th>Supplier</th><th>Bill no.</th><th>Items</th><th>Status</th></tr></thead>
        <tbody>${list
          .map((r) => {
            const [label, cls] = RCV_STATUS[r.status];
            return `<tr><td class="u-nowrap">${escapeHtml(r.no)}<br><span class="muted">${escapeHtml(formatDate(r.date))} ${escapeHtml(r.time)}</span></td>
              <td>${escapeHtml(party(r.supplierId)?.name || "")}</td>
              <td>${escapeHtml(r.billNo)}${r.hasBill ? ` <button class="link" onclick="call('openStockBill',${r.id})" title="Photo of the bill">${icon("paperclip")}</button>` : ""}</td>
              <td class="u-fs12">${rcvItems(r)}${r.note ? `<br><span class="muted">${escapeHtml(r.note)}</span>` : ""}</td>
              <td><span class="chip ${cls}">${label}</span>${r.decidedNote ? `<br><span class="muted u-fs11">${escapeHtml(r.decidedNote)}</span>` : ""}</td></tr>`;
          })
          .join("")}</tbody>
      </table>
    </div>`;
}

/* ---- New stock arrived ---- */
function newStockReceipt() {
  const biz = shownBusiness();
  rcvDraft = { lines: [] };
  rcvBill = null;
  const sups = appData.parties.filter(
    (p) => p.business === biz && p.active && (p.type === "supplier" || p.type === "both"),
  );
  openModal(`<h3>${icon("truck")} New stock arrived — ${escapeHtml(bizName(biz))}</h3>
    <div class="row">
      <div class="fld"><label>Supplier</label><select id="rvs" data-search><option value="">— not on the list —</option>${sups
        .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
        .join("")}</select></div>
      <div class="fld" style="flex:0 0 170px"><label>Supplier's bill no.</label><input id="rvb" autocomplete="off"></div>
      <div class="fld" style="flex:0 0 auto;align-self:flex-end"><button class="btn sm sec" onclick="rcvPickBill()">${icon("paperclip")} Photo of bill</button> <span class="muted u-fs12" id="rvbp">optional</span></div>
    </div>
    <div class="row u-mt6">
      <div class="fld"><label>Add product</label><input id="rvq" placeholder="search product, Enter adds" autocomplete="off"></div>
    </div>
    <div class="res" id="rvr" style="max-height:20vh"></div>
    <div id="rvl" class="u-mt6"></div>
    <div class="row u-mt6">
      <div class="fld"><label>Note (optional)</label><input id="rvn" placeholder="e.g. 2 cartons damaged, rest fine"></div>
    </div>
    <div class="sb u-mt12"><span class="muted u-fs11">Count what actually came in. The stock goes up when the owner approves it.</span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" id="rvsave" onclick="saveStockReceipt()">Send to owner</button></div>
    </div>`);
  const q = document.getElementById("rvq");
  q.oninput = () => drawRcvSearch(q.value);
  q.onkeydown = (e) => {
    if (e.key === "Enter") {
      const m = matchP(q.value).filter((p) => !p.isService);
      if (m[0]) addRcvLine(m[0].id);
    }
  };
  drawRcvLines();
  setTimeout(() => q.focus(), 50);
}
async function rcvPickBill() {
  const label = document.getElementById("rvbp");
  if (!label) return;
  const r = await call("pickReceipt");
  if (!r || r === true || !label.isConnected) return;
  rcvBill = r;
  label.textContent = r.name;
}
function drawRcvSearch(qq) {
  const box = document.getElementById("rvr");
  if (!box) return;
  const list = qq ? matchP(qq).filter((p) => !p.isService) : [];
  box.innerHTML = list
    .slice(0, 12)
    .map(
      (p) =>
        `<div class="resrow" onclick="addRcvLine(${p.id})"><span class="nm">${escapeHtml(p.name)}</span><span class="muted">${escapeHtml(p.code)} · ${escapeHtml(p.unit)} · in stock ${formatQty(p.qty)}</span></div>`,
    )
    .join("");
}
function addRcvLine(id) {
  const ex = rcvDraft.lines.find((l) => l.productId === id);
  if (ex) ex.qty += 1;
  else rcvDraft.lines.push({ productId: id, qty: 1, expiry: "" });
  const q = document.getElementById("rvq");
  q.value = "";
  drawRcvSearch("");
  drawRcvLines();
  // jump to the new line's quantity
  const i = rcvDraft.lines.findIndex((l) => l.productId === id);
  setTimeout(() => document.getElementById("rvqty" + i)?.select(), 20);
}
function drawRcvLines() {
  const box = document.getElementById("rvl");
  if (!box) return;
  if (!rcvDraft.lines.length) {
    box.innerHTML = '<div class="empty">No products yet.</div>';
    return;
  }
  box.innerHTML = `<table>
      <thead><tr><th>Product</th><th>Unit</th><th class="n">Qty received</th><th>Expiry date</th><th></th></tr></thead>
      <tbody>${rcvDraft.lines
        .map((l, i) => {
          const p = prod(l.productId);
          return `<tr><td>${escapeHtml(p?.name || "")}</td><td class="muted">${escapeHtml(p?.unit || "")}</td>
            <td class="n"><input id="rvqty${i}" type="number" min="0" step="any" value="${l.qty}" style="width:80px;text-align:right" oninput="rcvDraft.lines[${i}].qty=+this.value||0" onkeydown="if(event.key==='Enter'){event.preventDefault();document.getElementById('rvq').focus()}"></td>
            <td><input type="date" value="${escapeHtml(l.expiry)}" oninput="rcvDraft.lines[${i}].expiry=this.value" title="${p?.expiryReq ? "Required for this product" : "Optional"}">${p?.expiryReq ? ' <span class="neg">*</span>' : ""}</td>
            <td><button class="link del" onclick="rcvDraft.lines.splice(${i},1);drawRcvLines()">${icon("x-lg")}</button></td></tr>`;
        })
        .join("")}</tbody>
    </table>`;
}
async function saveStockReceipt() {
  if (saving) return;
  const lines = rcvDraft.lines;
  if (!lines.length) return toast("Add at least one product with its quantity");
  const invalid = lines.find((l) => !Number.isFinite(l.qty) || l.qty <= 0);
  if (invalid)
    return toast(`Enter a positive quantity for ${prod(invalid.productId)?.name || "the product"}`);
  const missing = lines.find((l) => prod(l.productId)?.expiryReq && !l.expiry);
  if (missing) return toast(`Enter the expiry date of ${prod(missing.productId).name}`);
  saving = true;
  const id = await call("saveStockReceipt", {
    business: shownBusiness(),
    supplier_id: document.getElementById("rvs").value || null,
    bill_no: document.getElementById("rvb").value.trim(),
    note: document.getElementById("rvn").value.trim(),
    receipt_token: rcvBill ? rcvBill.token : null,
    lines: lines.map((l) => ({ product_id: l.productId, qty: l.qty, expiry: l.expiry || null })),
  });
  saving = false;
  if (!id) return;
  closeModal();
  rcvDraft = null;
  rcvBill = null;
  toast(`✓ Delivery ${newNo("stock_receipts", id)} sent to the owner for approval`);
  cSub = "stock";
  stkShow = "waiting";
  await refresh();
  render();
}
