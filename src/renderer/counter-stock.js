"use strict";
/* ===================== COUNTER — Stock (owner's request 2026-12-06) =====================
   The counter sees what is in stock (quantity, unit, selling price, low / out marks) and writes
   down new stock as it arrives: search the item, write how much came (pieces, kg, or bags of so many
   kg), save. The stock goes up at once (owner, 2026-12-24); the owner is told, checks it and enters
   the purchase prices, or takes it out again with a reason. No cost or value anywhere here. */

let stkQ = "";
let stkPart = "have"; // have = in stock | in = stock in. Stock out is only in the dashboard (owner, 2026-12-24)
let stkShow = "all"; // all | low | out
let rcvDraft = null;
let rcvBill = null; // picked photo of the supplier's bill { token, name }

const RCV_STATUS = {
  pending: ["Added to stock", "ok"], // the owner still has to enter the purchase price
  approved: ["Added to stock", "ok"],
  rejected: ["Taken out by owner", "danger"],
};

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
  const parts = [
    ["have", icon("box-seam"), "In stock"],
    ["in", icon("box-arrow-in-down"), "Stock in"],
  ];
  const branches = counterHas("transfers") && canScreen("transfers");
  const toBranch = (text) =>
    branches
      ? `<button class="btn sec" onclick="openCounter('transfers')">${icon("truck")} ${text}</button>`
      : "";
  const orders = ordersOnSale()
    ? `<button class="btn sec" id="stkord" onclick="stockOrders()">${icon("pencil-square")} Orders to suppliers${openOrders("purchase") ? ` (${openOrders("purchase")} open)` : ""}</button>`
    : "";
  const buttons = {
    have: orders,
    in: orders + toBranch("Send to / receive from a branch"),
  };
  v.appendChild(
    makeElement(`<div class="scr">
      <div class="scrh">
        <h2>${icon("box-seam")} Stock — ${escapeHtml(bizName(biz))}</h2>
        <div class="flex">${buttons[stkPart]}</div>
      </div>
      <div class="seg groups" id="stkparts">${parts
        .map(
          ([k, ic, l]) =>
            `<button data-k="${k}" class="${k === stkPart ? "on" : ""}">${ic} ${l}</button>`,
        )
        .join("")}</div>
      <div id="stkbody"></div>
    </div>`),
  );
  document.querySelectorAll("#stkparts button").forEach(
    (b) =>
      (b.onclick = () => {
        stkPart = b.dataset.k;
        render();
      }),
  );
  const body = document.getElementById("stkbody");
  if (stkPart === "in") {
    body.innerHTML = `${rcvFormHtml(biz)}<div id="seb" class="u-mt12"></div>`;
    rcvFormReady();
    return drawStockEntries(document.getElementById("seb"), biz);
  }
  body.innerHTML = `<div class="sb u-mt8">
      <div class="fld u-flex1"><input id="stkq" placeholder="Search name, code${kt ? ", company" : ""}" value="${escapeHtml(stkQ)}" autocomplete="off"></div>
      <div class="seg" id="stkseg">${[
        ["all", "All"],
        ["low", "Low"],
        ["out", "Out of stock"],
      ]
        .map(([k, l]) => `<button data-k="${k}" class="${stkShow === k ? "on" : ""}">${l}</button>`)
        .join("")}</div>
    </div>
    <div id="stkl"></div>`;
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
  const kt = biz === "khosa_traders";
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
            <tr><th>Code</th><th>Product</th>${kt ? "<th>Company</th>" : ""}<th>Unit</th><th class="n">In stock</th><th class="n">Sale price</th><th>Expiry</th><th></th><th></th></tr>
          </thead>
          <tbody>${shown
            .map(
              (
                p,
              ) => `<tr><td class="muted">${escapeHtml(p.code)}</td><td>${escapeHtml(p.name)}</td>${kt ? `<td>${escapeHtml(p.company)}</td>` : ""}<td>${escapeHtml(p.unit)}</td>
              <td class="n"><b>${formatQty(p.qty)}</b></td>
              <td class="n">${p.retail ? money(p.retail) : ""}</td><td>${exp(p)}</td><td>${mark(p)}</td><td class="n"><button class="btn sm sec" onclick="stockInFor(${p.id})">${icon("plus-lg")} Stock in</button></td></tr>`,
            )
            .join("")}</tbody>
        </table>
      </div>
      <div class="muted u-fs11 u-mt4">${list.length} product(s)${list.length > shown.length ? `, first ${shown.length} shown — search to narrow` : ""}.</div>`
    : '<div class="empty">Nothing matches.</div>';
}

/** "150 kg (10 bags x 15 kg)", "24 pieces" */
function rcvQty(l, unit) {
  const all = UNITS.say(l.qty, unit || "PCS");
  if (!l.packs) return all;
  return `${all} (${l.packs} ${packWord(unit, l.packs)} x ${UNITS.say(l.packSize, unit)})`;
}
/** Feed comes in bags, everything else in boxes. */
const packWord = (unit, n = 2) =>
  UNITS.whole(unit) || ["LTR", "ML", "DOZEN"].includes(UNITS.normUnit(unit))
    ? n === 1
      ? "box"
      : "boxes"
    : n === 1
      ? "bag"
      : "bags";
function rcvItems(r) {
  return r.lines
    .map((l) => {
      const p = prod(l.productId);
      return `<b>${escapeHtml(p?.name || "?")}</b> ${escapeHtml(rcvQty(l, p?.unit))}${l.expiry ? ` <span class="muted">(exp ${escapeHtml(formatDate(l.expiry))})</span>` : ""}`;
    })
    .join("<br>");
}

/* ---- Stock in: search the item, write how much came, save ---- */
const newRcvDraft = (biz) => ({
  business: biz,
  lines: [],
  supplier: "",
  name: "",
  bill: "",
  note: "",
});
/** From the list of items: opens Stock in with that item chosen. */
function stockInFor(id) {
  stkPart = "in";
  render();
  addRcvLine(id);
}
function rcvFormHtml(biz) {
  if (rcvDraft?.business !== biz) {
    rcvDraft = newRcvDraft(biz);
    rcvBill = null;
  }
  const sups = appData.parties.filter(
    (p) => p.business === biz && p.active && (p.type === "supplier" || p.type === "both"),
  );
  return `<div class="card" id="rvform">
      <h3>${icon("box-arrow-in-down")} New stock arrived</h3>
      <input id="rvq" class="rvsearch" placeholder="Search the item that came" aria-label="Search the item that came" autocomplete="off">
      <div class="res" id="rvr" hidden></div>
      <div id="rvl"></div>
      <div id="rvmore" hidden>
        <h4 class="u-m0 u-mt12">Bill of entry <span class="muted">(optional)</span></h4>
        <div class="row u-mt8">
          <div class="fld"><label>Supplier</label><select id="rvs" data-search onchange="rcvSupplierPicked(this.value)"><option value="">Not on the list</option>${sups
            .map(
              (p) =>
                `<option value="${p.id}"${rcvDraft.supplier == p.id ? " selected" : ""}>${escapeHtml(p.name)}</option>`,
            )
            .join("")}</select></div>
          <div class="fld" id="rvsn"${rcvDraft.supplier ? " hidden" : ""}><label>Supplier's name</label><input id="rvsname" autocomplete="off" placeholder="who sold it" value="${escapeHtml(rcvDraft.name)}" oninput="rcvDraft.name=this.value"></div>
          <div class="fld"><label>Supplier's bill number</label><input id="rvb" autocomplete="off" value="${escapeHtml(rcvDraft.bill)}" oninput="rcvDraft.bill=this.value"></div>
          <div class="fld"><label>Note</label><input id="rvn" autocomplete="off" placeholder="e.g. 1 bag torn" value="${escapeHtml(rcvDraft.note)}" oninput="rcvDraft.note=this.value"></div>
        </div>
        <div class="sb u-mt12 rvfoot">
          <div class="flex"><button class="btn sec" onclick="rcvPickBill()">${icon("camera")} Photo of the bill</button><span class="muted u-fs12" id="rvbp">${escapeHtml(rcvBill?.name || "")}</span></div>
          <div class="flex"><button class="btn sec" onclick="rcvClear()">Clear</button><button class="btn" id="rvsave" onclick="saveStockReceipt()">${icon("check-lg")} Save stock in</button></div>
        </div>
      </div>
    </div>`;
}
/** The name is only typed for a supplier who is not on the list. */
function rcvSupplierPicked(id) {
  rcvDraft.supplier = id;
  document.getElementById("rvsn").hidden = !!id;
}
function rcvFormReady() {
  const q = document.getElementById("rvq");
  q.oninput = () => drawRcvSearch(q.value);
  q.onkeydown = (e) => {
    if (e.key !== "Enter") return;
    const first = rcvFind(q.value)[0];
    if (first) addRcvLine(first.id);
  };
  drawRcvLines();
  setTimeout(() => focusBox(q), 50);
}
function rcvClear() {
  rcvDraft = rcvBill = null;
  render();
}
async function rcvPickBill() {
  const label = document.getElementById("rvbp");
  if (!label) return;
  const r = await call("pickReceipt");
  if (!r || r === true || !label.isConnected) return;
  rcvBill = r;
  label.textContent = r.name;
}
const rcvFind = (text) => matchP(text).filter((p) => !p.isService);
function drawRcvSearch(text) {
  const box = document.getElementById("rvr");
  if (!box) return;
  const list = rcvFind(text);
  box.hidden = !text.trim();
  box.innerHTML =
    list
      .slice(0, 12)
      .map(
        (p) =>
          `<div class="resrow" onclick="addRcvLine(${p.id})"><span class="nm">${escapeHtml(p.name)}</span><span class="muted">${escapeHtml(p.code)} · in stock ${escapeHtml(UNITS.say(p.qty, p.unit))}</span></div>`,
      )
      .join("") || '<div class="empty">No such item. Ask the owner to add it.</div>';
}
function addRcvLine(id) {
  let i = rcvDraft.lines.findIndex((l) => l.productId === id);
  if (i < 0) {
    // the bag or box of last time is written already
    const last = (appData.stockReceipts || [])
      .flatMap((r) => r.lines)
      .filter((l) => l.productId === id)
      .pop();
    i =
      rcvDraft.lines.push({
        productId: id,
        qty: "",
        packs: "",
        packSize: last?.packSize || "",
        byPack: last ? !!last.packs : UNITS.byWeight(prod(id)?.unit),
        expiry: "",
      }) - 1;
  }
  document.getElementById("rvq").value = "";
  drawRcvSearch("");
  drawRcvLines();
  document.getElementById("rvqty" + i)?.focus();
}
const rcvTotal = (l) =>
  l.byPack ? Math.round((+l.packs || 0) * (+l.packSize || 0) * 1000) / 1000 : +l.qty || 0;
/** The line under a bag count: "= 150 kg". */
function rcvSet(i, key, value) {
  const l = rcvDraft.lines[i];
  l[key] = value;
  const sum = document.getElementById("rvsum" + i);
  if (sum) sum.textContent = "= " + UNITS.say(rcvTotal(l), prod(l.productId)?.unit);
}
function drawRcvLines() {
  const box = document.getElementById("rvl");
  if (!box) return;
  const lines = rcvDraft.lines;
  document.getElementById("rvmore").hidden = !lines.length;
  const number = (i, key, label, id) =>
    `<label class="rvnum"><input id="${id}" type="number" inputmode="decimal" min="0" step="any" value="${escapeHtml(lines[i][key])}" oninput="rcvSet(${i},'${key}',this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();document.getElementById('rvq').focus()}"><span>${label}</span></label>`;
  box.innerHTML = lines
    .map((l, i) => {
      const p = prod(l.productId);
      const unit = UNITS.normUnit(p?.unit);
      const words = UNITS.rule(unit).stock.replace("in ", "");
      const packs = packWord(unit);
      return `<div class="rvline">
          <div class="rvname"><b>${escapeHtml(p?.name || "")}</b><span class="muted">${escapeHtml(p?.code || "")} · in stock ${escapeHtml(UNITS.say(p?.qty || 0, unit))}</span></div>
          <div class="rvhow">
            ${
              l.byPack
                ? `${number(i, "packs", packs, "rvqty" + i)}<span class="muted">of</span>${number(i, "packSize", `${words} each`, "rvsize" + i)}<b id="rvsum${i}">= ${escapeHtml(UNITS.say(rcvTotal(l), unit))}</b>`
                : number(i, "qty", words, "rvqty" + i)
            }
            <button class="link" onclick="rcvDraft.lines[${i}].byPack=${!l.byPack};drawRcvLines();document.getElementById('rvqty${i}').focus()">${l.byPack ? `write in ${words}` : `write in ${packs}`}</button>
          </div>
          <label class="rvexp"><span class="muted">Expiry${p?.expiryReq ? ' <span class="neg">*</span>' : ""}</span><input type="date" value="${escapeHtml(l.expiry)}" oninput="rcvDraft.lines[${i}].expiry=this.value"></label>
          <button class="link del" aria-label="Remove" onclick="rcvDraft.lines.splice(${i},1);drawRcvLines()">${icon("x-lg")}</button>
        </div>`;
    })
    .join("");
}
/** The same goods in the same quantities, written down in the last 3 days. */
function rcvTwin(lines, biz, not = 0) {
  const key = (list) =>
    list
      .map((l) => `${l.productId}:${l.qty}`)
      .sort()
      .join();
  const from = addDays(today(), -3);
  return (appData.stockReceipts || []).find(
    (r) =>
      r.id !== not &&
      r.business === biz &&
      r.status !== "rejected" &&
      r.date >= from &&
      key(r.lines) === key(lines),
  );
}
async function saveStockReceipt() {
  if (saving) return;
  const d = rcvDraft;
  const lines = d.lines.map((l) => ({ ...l, qty: rcvTotal(l), p: prod(l.productId) }));
  if (!lines.length) return toast("Search the item that came first");
  const point = (i, id) => document.getElementById(id + i)?.focus();
  const empty = lines.findIndex((l) => !(l.qty > 0));
  if (empty >= 0) {
    point(empty, lines[empty].byPack && +lines[empty].packs > 0 ? "rvsize" : "rvqty");
    return toast(`⚠ Write how much ${lines[empty].p.name} came`);
  }
  const half = lines.findIndex((l) => UNITS.whole(l.p.unit) && !Number.isInteger(l.qty));
  if (half >= 0) {
    point(half, "rvqty");
    return toast(`⚠ ${lines[half].p.name}: write a whole number`);
  }
  const missing = lines.find((l) => l.p.expiryReq && !l.expiry);
  if (missing) return toast(`⚠ Enter the expiry date of ${missing.p.name}`);
  const doubts = [
    ...lines
      .filter((l) => l.expiry && l.expiry < today())
      .map((l) => `${l.p.name} is already expired (${formatDate(l.expiry)}).`),
    ...lines
      .filter((l) => l.qty > 2000)
      .map((l) => `${UNITS.say(l.qty, l.p.unit)} of ${l.p.name} is a lot.`),
  ];
  const twin = rcvTwin(lines, d.business);
  if (twin)
    doubts.push(
      `The same goods were already written down on ${formatDate(twin.date)} (${twin.no}). Is this another delivery?`,
    );
  if (doubts.length && !(await askConfirm(doubts.join(" "), { ok: "Yes, save it" }))) return;
  if (saving) return;
  saving = true;
  const id = await call("saveStockReceipt", {
    business: d.business,
    supplier_id: d.supplier || null,
    supplier_name: d.name.trim(),
    bill_no: d.bill.trim(),
    note: d.note.trim(),
    receipt_token: rcvBill ? rcvBill.token : null,
    lines: lines.map((l) => ({
      product_id: l.productId,
      qty: l.qty,
      expiry: l.expiry || null,
      ...(l.byPack ? { packs: +l.packs, pack_size: +l.packSize } : {}),
    })),
  });
  saving = false;
  if (!id) return;
  rcvDraft = rcvBill = null;
  toast(`✓ Added to stock (${newNo("stock_receipts", id)})`);
  cSub = "stock";
  stkPart = "in";
  await refresh();
  render();
}
