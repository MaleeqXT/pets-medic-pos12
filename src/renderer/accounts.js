"use strict";
/* ===================== COUNTER: accounts, orders, vouchers =====================
   All three follow the business selected in the top bar (CB()).
   Nothing here shows cost or profit. */

const printLink = (table, x) =>
  x.isReversal
    ? ""
    : `<button class="rcpt" title="Show and print the receipt" onclick="previewReceipt('${table}',${x.id})">${RCPT}</button>`;

/* ---- ACCOUNTS: every customer and supplier, balance, statement, new account ---- */
let acKind = "customer",
  acSearch = "";
// Where Recovery is part of Accounts (Khosa Traders): Customers | Suppliers on top of the two
// lists and of an account's own page. There is no separate "Receive payment" screen: a payment is
// recorded on the customer's (or supplier's) page, beside the statement.
// the owner's class limits (Settings → Shop → Account rules); 80 / 95 unless changed
const abcLim = () => appData.settings.accountRules || { abcA: 80, abcB: 95 };
const ABC_TIP = {
  get A() {
    return `Class A: among the few accounts that hold ${abcLim().abcA}% of the money`;
  },
  get B() {
    return `Class B: the next ${abcLim().abcB - abcLim().abcA}% of the money`;
  },
  get C() {
    return `Class C: small balances, the last ${100 - abcLim().abcB}%`;
  },
};
let acOpen = null; // the account whose page is open (cSub "recovery" = customer, "suppay" = supplier)
function accountsTabs(active) {
  if (!recoveryInAccounts()) return "";
  const tab = (k, label) =>
    `<button data-k="${k}" class="${active === k ? "on" : ""}" onclick="accountsGo('${k}')">${label}</button>`;
  return `<div class="seg actabs u-mb8" id="actabs">${tab("customer", "Customers")}${can("counter.accounts") ? tab("supplier", "Suppliers") : ""}</div>`;
}
function accountsGo(k) {
  acKind = k;
  acClass = "";
  acOpen = null;
  cSub = "accounts";
  render();
}
function accountsScreen(v) {
  const tabs = accountsTabs(acKind);
  if (tabs) v.appendChild(makeElement(tabs));
  v.appendChild(
    makeElement(`<div class="scr">
        <div class="scrh">
          <h2>${icon("journal-text")} ${tabs ? (acKind === "customer" ? "Customers" : "Suppliers") : "Accounts"} — ${escapeHtml(bizName(shownBusiness()))}</h2>
        </div>
        <div class="row">
          <div class="fld" style="flex:0 0 auto${tabs ? ";display:none" : ""}"><label>&nbsp;</label>
            <div class="seg" id="acseg">
        <button data-k="customer" class="${acKind === "customer" ? "on" : ""}">Customers</button>
        <button data-k="supplier" class="${acKind === "supplier" ? "on" : ""}">Suppliers</button>
            </div>
          </div>
          <div class="fld"><label>Search name or phone</label><input id="acq" value="${escapeHtml(acSearch)}" placeholder="type to filter" autocomplete="off"></div>
          <div class="fld xs u-self-end"><button class="btn" onclick="newAccount()">+ New account</button>
          </div>
        </div>
        <div id="acl" class="u-mt8"></div>
      </div>`),
  );
  document.querySelectorAll("#acseg button").forEach(
    (b) =>
      (b.onclick = () => {
        acKind = b.dataset.k;
        render();
      }),
  );
  const q = document.getElementById("acq");
  q.oninput = () => {
    acSearch = q.value;
    drawAccounts();
  };
  drawAccounts();
  // what these accounts owe in another branch's books
  loadAway(() => document.getElementById("acl") && drawAccounts());
  setTimeout(() => q.focus(), 50);
  // how long each balance has been unpaid (the old "Who owes" list), filled in when it arrives
  if (tabs && acKind === "customer") {
    const seq = renderSeq;
    call("ageing", { side: "ar", business: shownBusiness() }).then((ages) => {
      if (seq !== renderSeq || !document.getElementById("acl")) return;
      recAges = new Map((ages || []).map((a) => [a.party_id, a]));
      drawAccounts();
    });
  }
}
// ABC (Pareto) class by balance: A = the few accounts holding the first 80% of the money,
// B = the next 15%, C = the many small ones (the same rule as src/db/accountalerts.js `abc`).
let acClass = "";
function abcOf(list) {
  const owing = list.filter((p) => p.balance > 0).sort((a, b) => b.balance - a.balance);
  const total = owing.reduce((a, p) => a + p.balance, 0);
  const cls = new Map();
  const sums = { A: { n: 0, amount: 0 }, B: { n: 0, amount: 0 }, C: { n: 0, amount: 0 } };
  let run = 0;
  for (const p of owing) {
    const c =
      run < (total * abcLim().abcA) / 100 ? "A" : run < (total * abcLim().abcB) / 100 ? "B" : "C";
    cls.set(p.id, c);
    sums[c].n++;
    sums[c].amount += p.balance;
    run += p.balance;
  }
  return { cls, sums, total };
}
function drawAccounts() {
  const s = acSearch.trim().toLowerCase();
  const all = appData.parties.filter(
    (p) => p.business === shownBusiness() && (p.type === acKind || p.type === "both") && p.active,
  );
  const abc = abcOf(all);
  const list = all
    .filter((p) => !s || p.name.toLowerCase().includes(s) || (p.phone || "").includes(s))
    .filter((p) => !recoveryInAccounts() || s || !acClass || abc.cls.get(p.id) === acClass)
    .sort((a, b) => owedAll(b) - owedAll(a) || a.name.localeCompare(b.name));
  const total = list.reduce((a, p) => a + owedAll(p), 0);
  // one large advance must not hide what the others owe
  const ahead = list.reduce((a, p) => a + Math.max(0, -owedAll(p)), 0);
  const who = acKind === "customer" ? "owes us" : "we owe";
  const box = document.getElementById("acl");
  if (!list.length) {
    box.innerHTML = `<div class="empty">No ${acKind}s${s ? ' match "' + escapeHtml(acSearch) + '"' : acClass ? " in class " + acClass : " yet"}. ${acClass ? `<button class="link" onclick="acClass='';drawAccounts()">show all</button>` : "Use + New account."}</div>`;
    return;
  }
  const merged = recoveryInAccounts();
  const cust = acKind === "customer";
  const ageOf = (p) => {
    const a = cust && p.balance > 0 ? recAges.get(p.id) : null;
    if (!a || !a.oldest) return "";
    return a.daysOldest > OVERDUE_DAYS
      ? `<span class="chip danger">${a.daysOldest} days</span>`
      : `<span class="muted">${a.daysOldest} day(s)</span>`;
  };
  const gaps = (p) =>
    p.business === "khosa_traders" && p.type !== "supplier" && profileGaps(p).length
      ? ' <span class="chip warn" title="Missing: ' +
        escapeHtml(profileGaps(p).join(", ")) +
        '">profile incomplete</span>'
      : "";
  const bal = (p) =>
    `<td class="n b ${owedAll(p) < 0 ? "neg" : ""}">${formatNumber(owedAll(p))}${owedAll(p) < 0 ? ' <span class="chip warn">advance</span>' : ""}${
      awayOf(p).some((r) => Math.abs(r.balance) >= 0.5)
        ? `<div class="muted u-fs11">${escapeHtml(
            awayOf(p)
              .map((r) => r.srcName)
              .join(", "),
          )}</div>`
        : ""
    }</td>`;
  // merged (Khosa Traders): the row opens the account's page, where the payment, statement,
  // order, profile and reminder are. Elsewhere: the links stay on the row.
  const row = (p) =>
    merged
      ? `<tr class="acrow" style="cursor:pointer" onclick="accountPay(${p.id})" title="Open this account: ${cust ? "receive a payment" : "pay"}, statement, order"><td><span class="abc ${abc.cls.get(p.id) || ""}" title="${ABC_TIP[abc.cls.get(p.id)] || "nothing owed"}">${abc.cls.get(p.id) || "–"}</span></td><td class="b">${escapeHtml(p.name)}</td><td class="muted">${escapeHtml(p.whatsapp || p.phone || "")}${gaps(p)}</td>${bal(p)}${cust ? `<td>${ageOf(p)}</td>` : ""}
      <td class="u-nowrap"><button class="btn sm sec" onclick="event.stopPropagation();evaluationModal(${p.id})" title="How this account buys and pays">${icon("clipboard-data")} Evaluation</button><button class="btn sm sec" onclick="event.stopPropagation();partyLedgerModal(${p.id})" title="Ledger for any dates: show, print, PDF, Excel">${icon("journal-text")} Ledger</button><button class="btn sm sec" onclick="event.stopPropagation();accountPay(${p.id})">${cust ? icon("cash-stack") + " Receive" : icon("cash-coin") + " Pay"}</button></td></tr>`
      : `<tr><td>${escapeHtml(p.name)}</td><td class="muted">${escapeHtml(p.whatsapp || p.phone || "")}${gaps(p)}</td>${bal(p)}
      <td class="u-nowrap"><button class="link" onclick="partyLedgerModal(${p.id})">statement</button>
        <button class="${cust ? "link" : "btn sm"}" onclick="accountPay(${p.id})">${cust ? "receive" : icon("cash-coin") + " Pay"}</button>
        <button class="link" onclick="newOrder('${cust ? "sale" : "purchase"}',${p.id})">order</button>
        <button class="link" onclick="profileModal(${p.id})">profile</button>${p.type !== "supplier" && p.balance > 0 ? ` <button class="link" title="Ready reminder message" onclick="reminderModal('balance',${p.id})">${icon("chat-dots")}</button>` : ""}</td>
          </tr>`;
  const classShare = (c) => (abc.total ? Math.round((abc.sums[c].amount / abc.total) * 100) : 0);
  const strip = merged
    ? `<div class="abcstrip" id="abcstrip"><button class="${acClass && !s ? "" : "on"}" data-c="" onclick="acClass='';drawAccounts()" title="Every account, whatever its class"><b>All ${all.length}</b><span>${money(abc.total)}</span></button>${["A", "B", "C"].map((c) => `<button class="${acClass === c && !s ? "on" : ""}" data-c="${c}" onclick="acClass=acClass==='${c}'?'':'${c}';drawAccounts()" title="${ABC_TIP[c]}"><span class="abc ${c}">${c}</span><b>${abc.sums[c].n} account(s)</b><span>${money(abc.sums[c].amount)} · ${classShare(c)}%</span></button>`).join("")}<span class="muted">${cust ? `A = the few accounts holding ${abcLim().abcA}% of what is owed: follow these first. B = the next ${abcLim().abcB - abcLim().abcA}%. C = many small balances.` : `A = the suppliers we owe the most (${abcLim().abcA}%). B = the next ${abcLim().abcB - abcLim().abcA}%. C = small balances.`}</span></div>`
    : "";
  const listName = `${cust ? "Customer" : "Supplier"} balances`;
  stReport(
    listName,
    ["Name", "Phone", "Address", `Balance (${who})`],
    list.map((p) => [p.name, p.whatsapp || p.phone || "", p.address || "", owedAll(p)]),
    `${bizName(shownBusiness())} · ${formatDate(today())} · ${list.length} accounts · total ${stNumber(total)}`,
  );
  box.innerHTML = `${strip}<div class="sb u-mb8"><span></span>${expBar(listName)}</div><div class="sb"><span class="muted u-fs12">${list.length} account(s)${merged && s ? " found in all classes" : acClass && merged ? " in class " + acClass : ""}${merged ? " · highest balance first · click a name to open the account" : ""}</span><span class="b">Total ${who}: ${money(total + ahead)}${ahead >= 0.5 ? ` · paid ahead ${money(ahead)}` : ""}</span>
    </div>
    <div class="tablewrap u-mt6">
      <table>
        <thead>
          <tr>${merged ? "<th>Class</th>" : ""}<th>Name</th><th>Phone</th><th class="n">Balance (${who})</th>${merged && cust ? "<th>Unpaid since</th>" : ""}<th></th>
          </tr>
        </thead>
        <tbody>${list.map(row).join("")}</tbody>
      </table>
    </div>`;
}
// Open an account to record a payment. Khosa Traders: the account's own page (payment form beside
// the statement). Elsewhere: the Recovery / Supplier payment screen with this account picked.
function accountPay(id) {
  const p = party(id);
  if (!p) return;
  const sup = p.type === "supplier" || (p.type === "both" && acKind === "supplier");
  acKind = sup ? "supplier" : "customer";
  acOpen = id; // the screen picks this account when it is drawn
  cSub = sup ? "suppay" : "recovery";
  render();
}
function newAccount() {
  profileModal(null, { type: acKind, business: shownBusiness() });
}

/* ---- ORDERS: customer orders (become a bill) and orders to suppliers (printed and sent) ---- */
let ordKind = "sale",
  ordDraft = null;
const openOrders = (kind) =>
  appData.orders.filter(
    (o) => o.business === shownBusiness() && o.kind === kind && o.status === "open",
  ).length;
function stockOrders() {
  ordKind = "purchase";
  cSub = "orders";
  render();
}
// Khosa Traders Orders screen: the customer orders still waiting, under the product search.
function drawOpenOrders() {
  const box = document.getElementById("openord");
  if (!box) return;
  if (!ordersOnSale()) {
    box.innerHTML = "";
    return;
  }
  const list = appData.orders
    .filter((o) => o.business === shownBusiness() && o.kind === "sale" && o.status === "open")
    .slice()
    .reverse();
  box.innerHTML = `<div class="scr openord">
      <h3>${icon("pencil-square")} Customer orders waiting (${list.length})</h3>
      ${
        list.length
          ? `<div class="tablewrap" style="max-height:30vh">
        <table>
          <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th class="n">Value</th><th></th></tr></thead>
          <tbody>${list
            .map((o) => {
              const tot = o.lines.reduce((a, l) => a + l.qty * l.price, 0);
              const items = o.lines
                .map((l) => `${escapeHtml(prod(l.productId)?.name || "?")} × ${formatQty(l.qty)}`)
                .join(", ");
              return `<tr><td class="u-nowrap">${escapeHtml(o.no)}<br><span class="muted">${escapeHtml(formatDate(o.date))}</span></td><td>${escapeHtml(party(o.partyId)?.name || "")}</td><td class="u-fs12">${items}${o.note ? '<br><span class="muted">' + escapeHtml(o.note) + "</span>" : ""}</td><td class="n">${tot ? formatNumber(tot) : ""}</td>
              <td class="u-nowrap"><button class="btn sm" onclick="orderToBill(${o.id})">Make invoice</button> <button class="link" onclick="cancelOrder(${o.id})">cancel</button> <button class="rcpt" title="Show and print the order" onclick="previewReceipt('orders',${o.id})">${RCPT}</button></td></tr>`;
            })
            .join("")}</tbody>
        </table>
      </div>`
          : '<div class="muted u-fs12">None. To note an order, add the customer and items, then press <b>Save as order</b>.</div>'
      }
    </div>`;
}
// The bill on screen saved as a customer order instead of an invoice: nothing is posted.
async function saveBillAsOrder() {
  if (saving || saleInProgress || !bill) return;
  const lines = bill.lines.filter((l) => lineBase(l) > 0);
  if (!lines.length) {
    toast("Add items first");
    return;
  }
  const cust = document.getElementById("bc").value;
  if (!cust) {
    toast("An order needs the customer: pick or add the customer first", 3500);
    document.getElementById("bc")?.focus();
    return;
  }
  if (bill.orderId) {
    toast(
      `This is already order ${recNo("orders", bill.orderId)}. Save the invoice or clear the draft.`,
      3500,
    );
    return;
  }
  saving = true;
  const id = await call("saveOrder", {
    kind: "sale",
    party_id: +cust,
    note: document.getElementById("bn").value.trim(),
    lines: lines.map((l) => ({ product_id: l.productId, qty: lineBase(l), price: l.price })),
  });
  saving = false;
  if (!id) return;
  bill = null;
  toast(`✓ Order ${newNo("orders", id, { kind: "sale" })} noted — no stock or money moved`, 3500);
  await refresh();
  render();
  if (appData.settings.receipt.autoPrint) printReceipt("orders", id);
}
function ordersScreen(v) {
  const merged = ordersOnSale(); // here only the orders to suppliers, opened from Stock
  if (merged) ordKind = "purchase";
  const label = ordKind === "sale" ? "Customer orders" : "Orders to suppliers";
  v.appendChild(
    makeElement(`<div class="scr">
        <div class="scrh">
          <h2>${icon("pencil-square")} ${merged ? label : "Orders"} — ${escapeHtml(bizName(shownBusiness()))}</h2>${merged ? `<button class="btn sm sec" onclick="cSub='stock';render()">${icon("arrow-left")} Stock</button>` : ""}
        </div>
        <div class="sb">
          <div class="seg" id="ordseg"${merged ? ' style="visibility:hidden"' : ""}>
      <button data-k="sale" class="${ordKind === "sale" ? "on" : ""}">Customer orders</button>
      <button data-k="purchase" class="${ordKind === "purchase" ? "on" : ""}">Orders to suppliers</button>
          </div>
      <button class="btn" onclick="newOrder('${ordKind}')">+ New ${ordKind === "sale" ? "customer" : "supplier"} order</button>
        </div>
        <div class="hint u-mt8">${
          ordKind === "sale"
            ? "Write down what a customer wants. When the goods go out, press <b>Make bill</b>: the items load into a sale and the order closes."
            : "Make the order, print it and send it to the supplier. When the goods arrive the owner enters the purchase; then mark the order <b>received</b>."
        }</div>
        <div id="ordl"></div>
      </div>`),
  );
  document.querySelectorAll("#ordseg button").forEach(
    (b) =>
      (b.onclick = () => {
        ordKind = b.dataset.k;
        render();
      }),
  );
  const list = appData.orders
    .filter((o) => o.business === shownBusiness() && o.kind === ordKind)
    .slice()
    .reverse();
  const open = list.filter((o) => o.status === "open"),
    closed = list.filter((o) => o.status !== "open").slice(0, 30);
  const row = (o) => {
    const tot = o.lines.reduce((a, l) => a + l.qty * l.price, 0);
    const items = o.lines
      .map((l) => `${escapeHtml(prod(l.productId)?.name || "?")} × ${formatQty(l.qty)}`)
      .join(", ");
    const acts =
      o.status !== "open"
        ? `<span class="chip ${o.status === "done" ? "ok" : ""}">${escapeHtml(o.status)}${o.doneRef ? " → " + escapeHtml(doneRefText(o.doneRef)) : ""}</span>${o.statusNote ? ' <span class="muted">' + escapeHtml(o.statusNote) + "</span>" : ""}`
        : `${o.kind === "sale" ? `<button class="link" onclick="orderToBill(${o.id})">make bill</button>` : `<button class="link" onclick="orderReceived(${o.id})">received</button>`}
         <button class="link" onclick="cancelOrder(${o.id})">cancel</button>`;
    return `<tr><td class="u-nowrap">${escapeHtml(o.no)}<br><span class="muted">${escapeHtml(formatDate(o.date))}</span></td><td>${escapeHtml(party(o.partyId)?.name || "")}</td><td class="u-fs12">${items}${o.note ? '<br><span class="muted">' + escapeHtml(o.note) + "</span>" : ""}</td>
      <td class="n">${tot ? formatNumber(tot) : ""}</td><td class="u-nowrap">${acts} <button class="rcpt" title="Show and print the receipt" onclick="previewReceipt('orders',${o.id})">${RCPT}</button></td>
      </tr>`;
  };
  const table = (rows) =>
    `<div class="tablewrap" style="margin-top:6px;max-height:36vh">
        <table>
          <thead>
            <tr><th>Order</th><th>${ordKind === "sale" ? "Customer" : "Supplier"}</th><th>Items</th><th class="n">Value</th><th></th>
            </tr>
          </thead>
          <tbody>${rows.map(row).join("")}</tbody>
        </table>
      </div>`;
  document.getElementById("ordl").innerHTML =
    `<h3 style="margin:10px 0 0">${label}: open (${open.length})</h3>${open.length ? table(open) : '<div class="empty">No open orders.</div>'}
    ${closed.length ? `<h3 style="margin:12px 0 0" class="muted">Recently closed</h3>${table(closed)}` : ""}`;
}
function newOrder(kind, partyId) {
  ordKind = kind;
  ordDraft = { kind, partyId: partyId || "", lines: [], note: "" };
  const parties = appData.parties.filter(
    (p) =>
      p.business === shownBusiness() &&
      p.active &&
      (p.type === (kind === "sale" ? "customer" : "supplier") || p.type === "both"),
  );
  if (!parties.length) {
    toast(
      `Open a ${kind === "sale" ? "customer" : "supplier"} account first (Accounts → + New account)`,
      3500,
    );
    return;
  }
  openModal(`<h3>New ${kind === "sale" ? "customer" : "supplier"} order — ${escapeHtml(bizName(shownBusiness()))}</h3>
    <div class="row">
      <div class="fld"><label>${kind === "sale" ? "Customer" : "Supplier"}</label><select id="odp" data-search>${parties.map((p) => `<option value="${p.id}" ${p.id == partyId ? "selected" : ""}>${escapeHtml(p.name)}</option>`).join("")}</select>
      </div>
    </div>
    <div class="row u-mt6">
      <div class="fld"><label>Add item</label><input id="odq" placeholder="search product, Enter adds" autocomplete="off"></div>${
        kind === "purchase"
          ? `<div class="fld" style="flex:0 0 auto;align-self:flex-end"><button class="btn sm sec" onclick="fillFromLowStock()" title="Items this supplier sells that are running low, enough for 30 days">${icon("lightning-charge")} Fill from low stock</button>
      </div>`
          : ""
      }
    </div>
    <div class="res" id="odr" style="max-height:20vh"></div>
    <div id="odl" class="u-mt6"></div>
    <div class="row u-mt6">
      <div class="fld"><label>Note (delivery date, terms…)</label><input id="odn"></div>
    </div>
    <div class="sb u-mt12"><span class="muted u-fs11">An order moves no money and no stock.</span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveOrder()">Save &amp; print</button>
      </div>
    </div>`);
  const q = document.getElementById("odq");
  q.oninput = () => drawOrderSearch(q.value);
  q.onkeydown = (e) => {
    if (e.key === "Enter") {
      const m = matchP(q.value);
      if (m[0]) addOrderLine(m[0].id);
    }
  };
  drawOrderLines();
  setTimeout(() => q.focus(), 50);
}
function drawOrderSearch(qq) {
  const box = document.getElementById("odr");
  if (!box) return;
  const list = qq ? matchP(qq).filter((p) => !p.isService) : [];
  box.innerHTML = list
    .slice(0, 12)
    .map(
      (p) =>
        `<div class="resrow" onclick="addOrderLine(${p.id})"><span class="nm">${escapeHtml(p.name)}</span><span class="muted">${escapeHtml(p.code)} · stock ${formatQty(p.qty)}</span>
          </div>`,
    )
    .join("");
}
function addOrderLine(id) {
  const p = prod(id);
  const ex = ordDraft.lines.find((l) => l.productId === id);
  if (ex) ex.qty += 1;
  else
    ordDraft.lines.push({ productId: id, qty: 1, price: ordDraft.kind === "sale" ? p.retail : 0 });
  const q = document.getElementById("odq");
  q.value = "";
  q.focus();
  drawOrderSearch("");
  drawOrderLines();
}
function drawOrderLines() {
  const box = document.getElementById("odl");
  if (!box) return;
  if (!ordDraft.lines.length) {
    box.innerHTML = '<div class="empty">No items yet.</div>';
    return;
  }
  box.innerHTML = `<table>
      <thead>
        <tr><th>Item</th><th class="n">Qty</th><th class="n">${ordDraft.kind === "sale" ? "Price" : "Rate (optional)"}</th><th></th>
        </tr>
      </thead>
      <tbody>
    ${ordDraft.lines
      .map(
        (l, i) => `<tr><td>${escapeHtml(prod(l.productId)?.name || "")}</td>
      <td class="n"><input type="number" value="${l.qty}" style="width:70px;text-align:right" oninput="ordDraft.lines[${i}].qty=+this.value||0"></td>
      <td class="n"><input type="number" value="${l.price}" style="width:90px;text-align:right" oninput="ordDraft.lines[${i}].price=+this.value||0"></td>
      <td><button class="link del" onclick="ordDraft.lines.splice(${i},1);drawOrderLines()">${icon("x-lg")}</button></td>
          </tr>`,
      )
      .join("")}</tbody>
    </table>`;
}
// Adds every item last bought from the chosen supplier that will not last 30 days.
function fillFromLowStock() {
  const sid = +document.getElementById("odp").value;
  const due = stockPlan(shownBusiness()).filter((x) => x.supplierId === sid && x.suggest > 0);
  if (!due.length) {
    toast("Nothing from this supplier is running low");
    return;
  }
  for (const x of due)
    if (!ordDraft.lines.some((l) => l.productId === x.p.id))
      ordDraft.lines.push({ productId: x.p.id, qty: x.suggest, price: 0 });
  drawOrderLines();
  toast(`Added ${due.length} item(s); check the quantities`);
}
async function saveOrder() {
  if (saving) return;
  const lines = ordDraft.lines.filter((l) => l.qty > 0);
  if (!lines.length) {
    toast("Add at least one item");
    return;
  }
  saving = true;
  const id = await call("saveOrder", {
    kind: ordDraft.kind,
    party_id: +document.getElementById("odp").value,
    note: document.getElementById("odn").value.trim(),
    lines: lines.map((l) => ({ product_id: l.productId, qty: l.qty, price: l.price })),
  });
  saving = false;
  if (!id) return;
  closeModal();
  toast(`✓ Order ${newNo("orders", id, { kind: ordDraft.kind })} saved`, 3000);
  ordDraft = null;
  cSub = ordersOnSale() && ordKind === "sale" ? "sale" : "orders";
  await refresh();
  render();
  printReceipt("orders", id);
}
// A customer order becomes the bill on the Sale screen; saving the bill closes the order.
async function orderToBill(id) {
  const o = appData.orders.find((x) => x.id === id);
  if (
    bill &&
    bill.lines.length &&
    !(await askConfirm("The bill on screen will be replaced by this order. Continue?"))
  )
    return;
  bill = {
    customerId: String(o.partyId),
    mop: "Credit",
    orderId: o.id,
    lines: o.lines.map((l) => {
      const p = prod(l.productId);
      return {
        productId: l.productId,
        qty: p && p.sellByWeight ? l.qty * 1000 : l.qty,
        price: l.price || (p ? p.retail : 0),
        disc: 0,
      };
    }),
  };
  cSub = "sale";
  render();
  toast(`Order ${o.no} loaded — check the items and payment, then Save`, 3500);
}
async function orderReceived(id) {
  if (
    !(await askConfirm(
      `Mark order ${recNo("orders", id)} as received? (The owner enters the purchase invoice for the stock and payable.)`,
    ))
  )
    return;
  if (await call("orderStatus", id, "done", { done_ref: "received " + today() })) {
    toast("✓ Marked received");
    await refresh();
    render();
  }
}
function cancelOrder(id) {
  openModal(`<h3>Cancel order ${escapeHtml(recNo("orders", id))}</h3>
    <div class="row">
      <div class="fld"><label>Reason (required)</label><input id="ocr"></div>
    </div>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Back</button><button class="btn" style="background:var(--danger)" onclick="doCancelOrder(${id})">Cancel order</button>
      </div>
    </div>`);
  setTimeout(() => document.getElementById("ocr")?.focus(), 50);
}
async function doCancelOrder(id) {
  const note = document.getElementById("ocr").value.trim();
  if (!note) {
    toast("Reason required");
    return;
  }
  if (await call("orderStatus", id, "cancelled", { note })) {
    closeModal();
    toast("Order cancelled");
    await refresh();
    render();
  }
}

/* ---- VOUCHERS: cash-out (money taken from the till), transfer, other income ---- */
const VOUCHER_LABEL = {
  cashout: "Cash-out",
  transfer: "Transfer",
  income: "Other income",
  journal: "Journal",
};
const DEST_LABEL = {
  Safe: "Safe",
  Bank: "Bank",
  drawings: "Owner (drawings)",
  other_business: "Other business",
};
function voucherText(x) {
  if (x.kind === "cashout")
    return `${x.from} → ${x.destination === "other_business" ? bizName(x.toBusiness) : DEST_LABEL[x.destination]} · ${x.takenBy}${x.note ? " · " + x.note : ""}`;
  if (x.kind === "transfer") return `${x.from} → ${x.to}${x.note ? " · " + x.note : ""}`;
  return (x.to ? `into ${x.to} · ` : "") + x.note;
}
let vKind = "cashout";
function vouchersScreen(v) {
  const other = Object.keys(appData.meta.businessNames).find((b) => b !== shownBusiness());
  const tabs = [
    ["cashout", "Cash-out"],
    ["transfer", "Transfer"],
    ["income", "Other income"],
  ];
  const modes = appData.settings.paymentModes
    .filter((m) => m !== "Credit")
    .concat(["Bank", "Safe"])
    .filter((m, i, a) => a.indexOf(m) === i);
  const opt = (list, sel) =>
    list.map((m) => `<option ${m === sel ? "selected" : ""}>${escapeHtml(m)}</option>`).join("");
  const forms = {
    cashout: `<div class="hint">Money taken <b>out of the till</b>. It is not an expense: it moves to the safe or bank, to the owner${other ? `, or to ${escapeHtml(bizName(other))}` : ""}. The slip prints for signatures.</div>
      <div class="row">
        <div class="fld sm"><label>From</label><select id="vfrom">${opt(moneyModes(), "Cash")}</select>
        </div>
        <div class="fld"><label>Going to</label><select id="vdest" onchange="document.getElementById('vtob').style.display=this.value==='other_business'?'':'none'">
        <option value="Safe">Safe (kept at the shop)</option><option value="Bank">Bank deposit</option><option value="drawings">Owner took it (home / personal)</option>${other ? `<option value="other_business">${escapeHtml(bizName(other))}</option>` : ""}</select>
        </div>
        <div class="fld sm" id="vtob" style="display:none"><label>Into their</label><select id="vto2">${opt(moneyModes(), "Cash")}</select>
        </div>
        <div class="fld sm"><label>Amount</label><input id="vamt" type="number"></div>
      </div>
      <div class="row u-mt6">
        <div class="fld"><label>Taken by (name)</label><input id="vby"></div>
        <div class="fld"><label>Reason (required)</label><input id="vnote" placeholder="e.g. too much cash in drawer, Vaksindo payment"></div>
        <div class="fld xs u-self-end"><button class="btn" onclick="saveVoucher('cashout')">${icon("floppy")} Save &amp; print</button>
        </div>
      </div>`,
    transfer: `<div class="hint">Money moved between two of <b>${escapeHtml(bizName(shownBusiness()))}</b>'s own accounts, e.g. a JazzCash balance taken out as cash.</div>
      <div class="row">
        <div class="fld sm"><label>From</label><select id="vfrom">${opt(modes, "JazzCash")}</select>
        </div>
        <div class="fld sm"><label>To</label><select id="vto">${opt(modes, "Cash")}</select>
        </div>
        <div class="fld sm"><label>Amount</label><input id="vamt" type="number"></div>
        <div class="fld"><label>Note</label><input id="vnote"></div>
        <div class="fld xs u-self-end"><button class="btn" onclick="saveVoucher('transfer')">${icon("floppy")} Save</button>
        </div>
      </div>`,
    income: `<div class="hint">Money received that is <b>not a sale</b>: scrap sold, a commission, a refund from a company…</div>
      <div class="row">
        <div class="fld sm"><label>Received in</label><select id="vto">${opt(moneyModes(), "Cash")}</select>
        </div>
        <div class="fld sm"><label>Amount</label><input id="vamt" type="number"></div>
        <div class="fld"><label>What for (required)</label><input id="vnote"></div>
        <div class="fld xs u-self-end"><button class="btn" onclick="saveVoucher('income')">${icon("floppy")} Save</button>
        </div>
      </div>`,
  };
  v.appendChild(
    makeElement(`<div class="scr">
        <div class="scrh">
          <h2>${icon("receipt")} Vouchers — ${escapeHtml(bizName(shownBusiness()))}</h2>
        </div>
        <div class="pills" id="vtabs">${tabs.map((t) => `<button data-k="${t[0]}" class="${vKind === t[0] ? "on" : ""}">${t[1]}</button>`).join("")}</div>
    ${forms[vKind]}
      </div>`),
  );
  document.querySelectorAll("#vtabs button").forEach(
    (b) =>
      (b.onclick = () => {
        vKind = b.dataset.k;
        render();
      }),
  );
  const t = today(),
    list = appData.vouchers
      .filter(
        (x) => x.date === t && (x.business === shownBusiness() || x.toBusiness === shownBusiness()),
      )
      .slice()
      .reverse();
  if (list.length)
    v.appendChild(
      makeElement(`<div class="scr u-mt10">
          <h3 class="u-m-0-0-6">Today's vouchers</h3>
          <table>
            <tbody>
    ${list
      .map(
        (
          x,
        ) => `<tr${revStyle(x)}><td>${escapeHtml(x.time)}</td><td><span class="chip">${VOUCHER_LABEL[x.kind]}</span> ${escapeHtml(x.isReversal ? x.refNo : x.no)}${x.business !== shownBusiness() ? ' <span class="chip warn">from ' + escapeHtml(bizName(x.business)) + "</span>" : ""}</td>
      <td>${escapeHtml(voucherText(x))}${x.isReversal ? " — reversed: " + escapeHtml(x.note) : ""}</td><td class="n">${formatNumber(x.amount)}</td>
      <td class="u-nowrap">${x.business === shownBusiness() ? revCell("vouchers", x, VOUCHER_LABEL[x.kind]) : ""} ${printLink("vouchers", x)}</td>
          </tr>`,
      )
      .join("")}</tbody>
          </table>
        </div>`),
    );
  setTimeout(() => document.getElementById("vamt")?.focus(), 50);
}
async function saveVoucher(kind) {
  if (saving) return;
  const g = (id) => document.getElementById(id);
  const amount = +g("vamt").value || 0;
  if (amount <= 0) {
    toast("Enter amount");
    g("vamt").focus();
    return;
  }
  const note = g("vnote").value.trim();
  const p = { kind, business: shownBusiness(), amount, note };
  if (kind === "cashout") {
    Object.assign(p, {
      from_method: g("vfrom").value,
      destination: g("vdest").value,
      to_method: g("vto2").value,
      taken_by: g("vby").value.trim(),
    });
    if (!p.taken_by) {
      toast("Who took the money?");
      g("vby").focus();
      return;
    }
    if (!note) {
      toast("Reason required");
      g("vnote").focus();
      return;
    }
    const where =
      p.destination === "other_business"
        ? bizName(Object.keys(appData.meta.businessNames).find((b) => b !== shownBusiness()))
        : DEST_LABEL[p.destination];
    if (
      !(await askConfirm(
        `Take ${money(amount)} out of ${p.from_method} → ${where}, by ${p.taken_by}?`,
      ))
    )
      return;
  } else if (kind === "transfer") {
    Object.assign(p, { from_method: g("vfrom").value, to_method: g("vto").value });
  } else {
    p.to_method = g("vto").value;
    if (!note) {
      toast("Say what the income is for");
      g("vnote").focus();
      return;
    }
  }
  saving = true;
  const id = await call("post", "voucher", p);
  saving = false;
  if (!id) return;
  toast(`✓ ${VOUCHER_LABEL[kind]} ${newNo("vouchers", id, { kind })} saved`, 2500);
  await refresh();
  render();
  if (kind === "cashout" || appData.settings.receipt.autoPrint) printReceipt("vouchers", id);
}

/* ---- TRANSFERS: stock sent to, or received from, another branch ----
   Sending takes the stock out here and gives a transfer file (send it with the goods by
   USB or WhatsApp) plus a printed delivery note. The other branch opens the file to
   receive. Each branch keeps its own books; All branches shows both sides combined. */
let trDraft = null;
function transfersScreen(v) {
  const here = appData.meta.branchId;
  // the branches of the business on screen (Admin follows its business switch; the counter its own)
  const others = appData.meta.branches.filter(
    (b) => b.id !== here && b.business === shownBusiness(),
  );
  if (!trDraft || trDraft.business !== shownBusiness() || trDraft.branch !== here)
    trDraft = {
      business: shownBusiness(),
      branch: here,
      to: others[0]?.id || "",
      lines: [],
      note: "",
    };
  if (!others.some((b) => b.id == trDraft.to)) trDraft.to = others[0]?.id || "";
  const step = (n, t) => `<div class="trstep"><span>${n}</span>${t}</div>`;
  v.appendChild(
    makeElement(`<div class="scr">
        <div class="scrh">
          <h2>${icon("truck")} Send stock from ${escapeHtml(placeName())}</h2>
      <button class="btn sec" onclick="receiveTransfer()">${icon("folder2-open")} Receive stock from a branch</button>
        </div>
        ${step(1, "Which branch gets the stock?")}
        ${
          others.length
            ? `<div class="seg trto" id="trto">${others.map((b) => `<button type="button" class="${b.id == trDraft.to ? "on" : ""}" data-id="${b.id}">${icon("shop")} ${escapeHtml(b.name)}</button>`).join("")}</div>`
            : '<div class="empty">No other branch of this business.</div>'
        }
        ${step(2, "What are you sending? Search a product and press Enter")}
        <div class="row">
          <div class="fld"><input id="trq" placeholder="Product code or name" autocomplete="off" aria-label="Add item"></div>
        </div>
        <div class="res" id="trr" style="max-height:20vh"></div>
        <div id="trl" class="u-mt6"></div>
        ${step(3, "Send it")}
        <div class="row">
          <div class="fld"><label>Note (optional)</label><input id="trn" value="${escapeHtml(trDraft.note)}" placeholder="e.g. requested by Dr. Ahmed" oninput="trDraft.note=this.value"></div>
          <div class="fld xs u-self-end"><button class="btn" id="trsend" onclick="sendTransfer()">${icon("truck")} Send</button>
          </div>
        </div>
        <div class="hint u-mt6">After sending: save the transfer file (or WhatsApp it) to the other branch.<span class="help"> Print the delivery note to go with the goods. The other branch opens the file with <b>Receive stock from a branch</b>.</span></div>
      </div>`),
  );
  document.querySelectorAll("#trto button").forEach(
    (b) =>
      (b.onclick = () => {
        trDraft.to = +b.dataset.id;
        document.querySelectorAll("#trto button").forEach((x) => x.classList.toggle("on", x === b));
      }),
  );
  const q = document.getElementById("trq");
  q.oninput = () => drawTransferSearch(q.value);
  q.onkeydown = (e) => {
    if (e.key === "Enter") {
      const m = matchP(q.value).filter((p) => !p.isService);
      if (m[0]) addTransferLine(m[0].id);
    }
  };
  drawTransferLines();

  const list = appData.transfers
    .filter((t) => t.business === shownBusiness())
    .slice(-30)
    .reverse();
  const branchName = (id) => appData.meta.branches.find((b) => b.id === id)?.name || "?";
  v.appendChild(
    makeElement(
      `<div class="scr u-mt10"><h3 class="u-m-0-0-8">Recent transfers</h3>${
        list.length
          ? `<div class="tablewrap">
              <table>
                <thead>
                  <tr><th>Date</th><th>Transfer</th><th>Direction</th><th>Items</th><th>Note</th><th></th>
                  </tr>
                </thead>
                <tbody>
    ${list
      .map(
        (
          t,
        ) => `<tr${revStyle(t)}><td>${escapeHtml(formatDate(t.date))}</td><td>${escapeHtml(t.transferNo)}</td><td>${t.direction === "out" ? "→ sent to " : "← from "}${escapeHtml(branchName(t.otherBranchId))}</td>
      <td class="u-fs12">${escapeHtml(t.lines.map((l) => (prod(l.productId)?.name || "?") + " × " + formatQty(Math.abs(l.qty))).join(", "))}</td><td class="muted u-fs12">${escapeHtml(t.note)}</td>
      <td class="u-nowrap">${t.direction === "out" && !t.isReversal && !t.reversedBy ? `<button class="link" onclick="call('saveTransferNote',${t.id}).then(f=>f&&f!==true&&toast('Saved '+f,3000))">${icon("floppy")} file</button> <button class="link" onclick="call('printTransferNote',${t.id})">${icon("printer")}</button> ` : ""}${revCell("stock_transfers", t, "transfer")}</td>
          </tr>`,
      )
      .join("")}</tbody>
              </table>
            </div>`
          : '<div class="empty">No transfers yet.</div>'
      }</div>`,
    ),
  );
}
function drawTransferSearch(qq) {
  const box = document.getElementById("trr");
  if (!box) return;
  const list = qq ? matchP(qq).filter((p) => !p.isService) : [];
  box.innerHTML = list
    .slice(0, 12)
    .map(
      (p) =>
        `<div class="resrow" onclick="addTransferLine(${p.id})"><span class="nm">${escapeHtml(p.name)}</span><span class="muted">${escapeHtml(p.code)} · stock ${formatQty(p.qty)}</span>
          </div>`,
    )
    .join("");
}
function addTransferLine(id) {
  const ex = trDraft.lines.find((l) => l.productId === id);
  if (ex) ex.qty += 1;
  else trDraft.lines.push({ productId: id, qty: 1 });
  const q = document.getElementById("trq");
  q.value = "";
  q.focus();
  drawTransferSearch("");
  drawTransferLines();
}
function drawTransferLines() {
  const box = document.getElementById("trl");
  if (!box) return;
  if (!trDraft.lines.length) {
    trCheck();
    box.innerHTML = '<div class="empty">No items yet.</div>';
    return;
  }
  box.innerHTML = `<table>
      <thead>
        <tr><th>Item</th><th class="n">In stock here</th><th class="n">Sending</th><th class="n">Left here</th><th></th>
        </tr>
      </thead>
      <tbody>
    ${trDraft.lines
      .map((l, i) => {
        const p = prod(l.productId);
        return `<tr><td>${escapeHtml(p?.name || "")}</td><td class="n muted">${formatQty(p?.qty || 0)}</td>
      <td class="n"><input type="number" min="0" step="any" value="${l.qty}" style="width:70px;text-align:right" oninput="trDraft.lines[${i}].qty=+this.value||0;trCheck()"></td>
      <td class="n" id="trleft${i}"></td>
      <td><button class="link del" onclick="trDraft.lines.splice(${i},1);drawTransferLines()">${icon("x-lg")}</button></td>
          </tr>`;
      })
      .join("")}</tbody>
    </table>`;
  trCheck();
}
// What stays here after sending; a line asking for more than the branch has turns red.
function trOver() {
  const want = new Map();
  for (const l of trDraft.lines) want.set(l.productId, (want.get(l.productId) || 0) + l.qty);
  return trDraft.lines.filter((l) => want.get(l.productId) > (prod(l.productId)?.qty || 0) + 1e-9);
}
function trCheck() {
  const over = trOver();
  trDraft.lines.forEach((l, i) => {
    const el = document.getElementById("trleft" + i);
    if (!el) return;
    const p = prod(l.productId);
    const left = (p?.qty || 0) - l.qty;
    el.innerHTML = over.includes(l)
      ? `<span class="neg b">only ${formatQty(p?.qty || 0)} here</span>`
      : formatQty(left);
  });
  const btn = document.getElementById("trsend");
  if (btn)
    btn.disabled =
      !trDraft.to ||
      !trDraft.lines.length ||
      over.length > 0 ||
      trDraft.lines.some((l) => !(l.qty > 0));
}
async function sendTransfer() {
  if (saving) return;
  const lines = trDraft.lines
    .filter((l) => l.qty > 0)
    .map((l) => ({ product_id: l.productId, qty: l.qty }));
  if (!trDraft.to) {
    toast("Choose the branch");
    return;
  }
  if (!lines.length) {
    toast("Add at least one item");
    return;
  }
  if (trOver().length) {
    toast("⚠ You are sending more than this branch has");
    return;
  }
  saving = true;
  const id = await call("post", "transferOut", {
    business: shownBusiness(),
    to_branch_id: +trDraft.to,
    note: trDraft.note,
    lines,
  });
  saving = false;
  if (!id) return;
  trDraft = null;
  await refresh();
  render();
  const t = appData.transfers.find((x) => x.id === id);
  openModal(`<h3>${icon("check-lg")} Transfer ${escapeHtml(t?.transferNo || "")} saved</h3>
    <p>The stock has left this branch. Now:</p>
    <ol style="font-size:13px">
      <li><b>Save the transfer file</b> and send it with the goods (USB, or WhatsApp it to the branch).</li>
      <li><b>Print the delivery note</b> to go with the goods; the receiver signs it.</li>
    </ol>
    <div class="flex"><button class="btn" onclick="call('saveTransferNote',${id}).then(f=>f&&f!==true&&toast('Saved '+f,3000))">${icon("floppy")} Save transfer file</button><button class="btn sec" onclick="call('printTransferNote',${id})">${icon("printer")} Print delivery note</button>
    </div>
    <div class="sb u-mt12"><span></span><button class="btn sec" onclick="closeModal()">Done</button>
    </div>`);
}
async function receiveTransfer() {
  const n = await call("readTransferFile");
  if (!n || n === true) return; // nothing chosen
  if (!n.forThisBranch) {
    toast(`This transfer is for ${n.to.name}, not this branch`, 4000);
    return;
  }
  if (n.alreadyReceived) {
    toast(`Transfer ${n.transferNo} has already been received`, 4000);
    return;
  }
  const unknown = n.lines.filter((l) => !l.known);
  openModal(`<h3>Receive transfer ${escapeHtml(n.transferNo)}</h3>
    <p class="muted u-fs12">From ${escapeHtml(n.from.name)} · sent ${escapeHtml(formatDate(n.date))} · ${escapeHtml(bizName(n.business))}${n.note ? " · " + escapeHtml(n.note) : ""}</p>
    <div class="hint">Count what actually arrived. If less came than was sent, type the real number; the shortage is recorded and shows up for the owner.</div>
    <table>
      <thead>
        <tr><th>Item</th><th class="n">Sent</th><th class="n">Received</th>
        </tr>
      </thead>
      <tbody>
    ${n.lines
      .map(
        (
          l,
        ) => `<tr><td>${escapeHtml(l.name)} <span class="muted">${escapeHtml(l.code)}</span>${l.known ? "" : ' <span class="chip warn">not in this branch\'s list</span>'}</td><td class="n">${formatQty(l.qty)}</td>
      <td class="n"><input class="trrc" min="0" max="${l.qty}" step="any" data-code="${escapeHtml(l.code)}" type="number" value="${l.qty}" style="width:70px;text-align:right"></td>
          </tr>`,
      )
      .join("")}</tbody>
    </table>
    ${unknown.length ? (mode === "office" ? `<label class="flex u-mt8 u-fs12"><input type="checkbox" id="trmk" checked class="u-w-auto"> Add the ${unknown.length} missing product(s) to this branch's list</label>` : `<div class="hint" style="border-left-color:var(--danger)">${unknown.length} item(s) are not in this branch's product list. The owner must receive this transfer (Owner → open Transfers) so they can be added.</div>`) : ""}
    <div class="row u-mt6">
      <div class="fld"><label>Note (optional)</label><input id="trxn"></div>
    </div>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button>${unknown.length && mode !== "office" ? "" : '<button class="btn" onclick="confirmReceive()">Receive</button>'}
      </div>
    </div>`);
}
async function confirmReceive() {
  const received = {};
  for (const i of document.querySelectorAll(".trrc")) {
    if (!Number.isFinite(i.valueAsNumber) || !i.checkValidity()) {
      i.focus();
      return toast("Enter the quantity received, from 0 to the quantity sent");
    }
    received[i.dataset.code] = i.valueAsNumber;
  }
  const r = await call("receiveTransfer", {
    received,
    create_missing: !!document.getElementById("trmk")?.checked,
    extra_note: document.getElementById("trxn").value.trim(),
  });
  if (!r) return;
  closeModal();
  toast(
    r.short.length ? `Received, with shortages: ${r.short.join(", ")}` : "✓ Transfer received",
    5000,
  );
  await refresh();
  render();
}
