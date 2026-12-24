"use strict";
/* Find sales (owner, 2026-12-24): "How many Mr. Pet were sold?", "What was the sale of Hivet?".
   One search box for an item, a supplier, a company, a category or a customer; the answer is how much
   was sold between two dates, to whom, month by month and bill by bill. Works from appData only.

   A supplier's sales = the sales of the items that name the supplier (Products, product template)
   or were ever bought from them (a sale does not say which delivery it came from). An item with
   several suppliers shows under each of them, and the page says so. An item with neither is "Supplier not known". */

const findSales = { by: "item", pick: null, view: "" };
const NO_SUPPLIER = "Supplier not known";
const FIND_KINDS = {
  item: ["Item", "Items"],
  supplier: ["Supplier", "Suppliers"],
  company: ["Company", "Companies"],
  category: ["Category", "Categories"],
  customer: ["Customer", "Customers"],
};

/** product id → its suppliers: the one written on the product and everyone it was bought from */
function suppliersOfItems() {
  const by = new Map();
  for (const p of bizRows(appData.products)) if (p.supplier) by.set(p.id, new Set([p.supplier]));
  for (const x of bizRows(appData.purchases)) {
    const name = party(x.supplierId)?.name;
    if (!name || x.isReturn || x.isReversal || x.reversedBy) continue;
    for (const l of x.lines) {
      if (!by.has(l.productId)) by.set(l.productId, new Set());
      by.get(l.productId).add(name);
    }
  }
  return by;
}
/** The names an item (or a sale line) goes under, for each kind. */
const findNames = (kind, p, who, sup) =>
  kind === "customer"
    ? [who]
    : kind === "supplier"
      ? [...(sup.get(p.id) || [NO_SUPPLIER])]
      : [kind === "item" ? p.name : p[kind] || `No ${kind}`];

/** Every item sold in the dates: returns and reversed bills are minus lines, bill discounts shared. */
function findSaleLines(from, to) {
  const out = [];
  const add = (x, table, lines) => {
    if (x.date < from || x.date > to) return;
    for (const l of lines) {
      const p = prod(l.productId);
      if (p)
        out.push({ x, table, p, qty: l.qtyBase, amount: l.amount, who: custName(x.customerId) });
    }
  };
  for (const s of bizRows(appData.sales)) add(s, s.table || "sales", netSaleLines(s));
  for (const o of bizRows(appData.opd)) add(o, "opd", o.products || []);
  return out;
}
/** Adds lines up under names: [{ name, business, units, amount, bills }], the biggest amount first. */
function findGroups(lines, namesOf) {
  const by = new Map();
  for (const l of lines)
    for (const name of namesOf(l)) {
      const key = l.x.business + "|" + name;
      const g = by.get(key) || {
        name,
        business: l.x.business,
        units: {},
        amount: 0,
        bills: new Set(),
      };
      const unit = UNITS.normUnit(l.p.unit);
      g.units[unit] = (g.units[unit] || 0) + l.qty;
      g.amount += l.amount;
      if (l.qty > 0) g.bills.add(l.table + l.x.id);
      by.set(key, g);
    }
  return [...by.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}
const findQty = (units) =>
  Object.entries(units)
    .map(([u, q]) => [u, Math.round(q * 1000) / 1000])
    .filter(([, q]) => q)
    .map(([u, q]) => UNITS.say(q, u))
    .join(" + ") || "0";

/* ---- the search box ---- */
// "how many mr pet were sold" → "mr pet"
const FIND_FILLER =
  /\b(how|many|much|what|which|was|were|is|are|the|of|sold|sale|sales|sell|bags?|total|show|me|did|we|from)\b/g;
function findOptions(text) {
  const plain = (v) => String(v || "").toLowerCase();
  const asked = plain(text).replace(/[?'"]/g, " ").trim();
  const words = (asked.replace(FIND_FILLER, " ").trim() || asked).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const has = (name) =>
    words.every((w) => plain(name).includes(w)) ||
    plain(name).replace(/\s+/g, "").includes(words.join(""));
  const found = new Map();
  const add = (kind, business, name, code) => {
    if (name && (has(name) || (code && has(code))))
      found.set(`${kind}|${business}|${name}`, { kind, business, name });
  };
  for (const p of bizRows(appData.products)) {
    add("item", p.business, p.name, p.code);
    add("company", p.business, p.company);
    add("category", p.business, p.category);
    add("supplier", p.business, p.supplier);
  }
  for (const p of bizRows(appData.parties)) {
    if (p.type !== "customer") add("supplier", p.business, p.name);
    if (p.type !== "supplier") add("customer", p.business, p.name);
  }
  const order = Object.keys(FIND_KINDS);
  const first = plain(words[0]);
  const list = [...found.values()].sort(
    (a, b) =>
      plain(b.name).startsWith(first) - plain(a.name).startsWith(first) ||
      order.indexOf(a.kind) - order.indexOf(b.kind) ||
      a.name.localeCompare(b.name),
  );
  // never one kind only: "hivet" may be a supplier among many customers
  const shown = {};
  return list.filter((x) => (shown[x.kind] = (shown[x.kind] || 0) + 1) <= 5);
}

reportPages.find = (box) => {
  box.innerHTML = `<div class="card">
      <h3>${icon("search")} How much was sold?</h3>
      <div class="findbox">
        <input id="fsq" type="search" class="rvsearch" autocomplete="off" aria-label="Search an item, supplier, company or customer" placeholder="Item, supplier, company, category or customer">
        <div class="res" id="fsr" hidden></div>
      </div>
      ${range("fsf", "fst", "findRun")}
      <div id="fso"></div>
    </div>`;
  const q = document.getElementById("fsq");
  const options = () => findOptions(q.value);
  q.oninput = () => {
    const list = options();
    const r = document.getElementById("fsr");
    r.hidden = !q.value.trim();
    r.innerHTML = list.length ? "" : '<div class="empty">Nothing with this name.</div>';
    for (const x of list) {
      const b = makeElement(
        `<div class="resrow"><span class="nm">${escapeHtml(x.name)}</span><span class="muted">${FIND_KINDS[x.kind][0]}${bizF ? "" : " · " + escapeHtml(bizName(x.business))}</span></div>`,
      );
      b.onclick = () => findPick(x);
      r.appendChild(b);
    }
  };
  q.onkeydown = (e) => {
    const first = e.key === "Enter" && options()[0];
    if (first) findPick(first);
  };
  // chosen in the other business: starts again
  if (findSales.pick && bizF && findSales.pick.business !== bizF) findSales.pick = null;
  findRun();
};
function findPick(pick) {
  Object.assign(findSales, { pick, view: "" });
  const q = document.getElementById("fsq");
  if (!q) return;
  q.value = "";
  document.getElementById("fsr").hidden = true;
  findRun();
}
/** From the search at the top of the dashboard. */
function openFindSales(pick) {
  if (bizF && bizF !== pick.business) setMode(pick.business);
  Object.assign(findSales, { pick, view: "" });
  rTab = "find";
  oTab = "Reports";
  render();
}

window.findRun = () => {
  const from = document.getElementById("fsf").value,
    to = document.getElementById("fst").value,
    out = document.getElementById("fso"),
    { pick } = findSales;
  const sup = suppliersOfItems();
  const names = (kind) => (l) => findNames(kind, l.p, l.who, sup);
  const all = findSaleLines(from, to);
  const lines = pick
    ? all.filter((l) => l.x.business === pick.business && names(pick.kind)(l).includes(pick.name))
    : all;
  const many = !bizF && !pick; // both businesses on screen: never one total for the two
  const biz = (x) => (many ? `<td class="muted">${escapeHtml(bizName(x.business))}</td>` : "");
  const table = (head, rows, foot = "") =>
    `<div class="tablewrap u-mt8"><table id="fstable"><thead><tr>${head}</tr></thead><tbody>${rows}${foot}</tbody></table></div>`;
  const views = pick
    ? [
        ...(pick.kind === "item" ? [] : [["item", "Items"]]),
        ...(pick.kind === "customer" ? [] : [["customer", "Customers"]]),
        ["month", "Months"],
        ["bill", "Every bill"],
      ]
    : Object.entries(FIND_KINDS)
        // a list where every item has no company says nothing
        .filter(([k]) => k !== "company" || bizRows(appData.products).some((p) => p.company))
        .map(([k, [, l]]) => [k, l]);
  let view = pick ? findSales.view : findSales.by;
  if (!views.some(([k]) => k === view)) view = views[0][0];
  const title = pick ? `Sales of ${pick.name}` : `Sales by ${view}`;
  const period = `${formatDate(from)} to ${formatDate(to)}`;

  let body;
  if (view === "bill") {
    const rows = lines
      .slice()
      .sort((a, b) => (b.x.date + (b.x.time || "")).localeCompare(a.x.date + (a.x.time || "")));
    stReport(
      "Find sales",
      ["Date", "Entry", "Customer", "Item", "Quantity", "Unit", "Amount"],
      rows.map((l) => [
        l.x.date,
        l.x.no,
        l.who,
        l.p.name,
        l.qty,
        UNITS.normUnit(l.p.unit),
        stNumber(l.amount),
      ]),
      `${title} · ${period}`,
    );
    body =
      table(
        '<th>Date</th><th>Entry</th><th>Customer</th><th>Item</th><th class="n">Quantity</th><th class="n">Amount</th>',
        rows
          .slice(0, 300)
          .map(
            (l) =>
              `<tr${l.qty < 0 ? ' class="neg"' : ""}><td class="u-nowrap">${formatDate(l.x.date)} <span class="muted">${escapeHtml(l.x.time || "")}</span></td><td class="u-nowrap">${xpRec(l.table, l.x.id, escapeHtml(l.x.no))}</td><td>${escapeHtml(l.who)}</td><td>${escapeHtml(l.p.name)}</td><td class="n">${escapeHtml(UNITS.say(l.qty, l.p.unit))}</td><td class="n">${stNumber(l.amount)}</td></tr>`,
          )
          .join(""),
      ) +
      (rows.length > 300
        ? `<p class="muted u-fs11">The latest 300 of ${rows.length}. Excel and PDF have all of them.</p>`
        : "");
  } else {
    const groups = findGroups(
      lines,
      view === "month" ? (l) => [l.x.date.slice(0, 7)] : names(view),
    );
    if (view === "month") groups.sort((a, b) => b.name.localeCompare(a.name));
    const total = (b) =>
      lines.filter((l) => l.x.business === b).reduce((t, l) => t + l.amount, 0) || 0;
    const share = (g) =>
      total(g.business) ? ((100 * g.amount) / total(g.business)).toFixed(1) + "%" : "";
    const head = view === "month" ? "Month" : FIND_KINDS[view][0];
    stReport(
      "Find sales",
      [head, ...(many ? ["Business"] : []), "Quantity sold", "Bills", "Amount", "Share"],
      groups.map((g) => [
        g.name,
        ...(many ? [bizName(g.business)] : []),
        findQty(g.units),
        g.bills.size,
        stNumber(g.amount),
        share(g),
      ]),
      `${title} · ${period}`,
    );
    body = table(
      `<th>${head}</th>${many ? "<th>Business</th>" : ""}<th class="n">Quantity sold</th><th class="n">Bills</th><th class="n">Amount</th><th class="n">Share</th>`,
      groups
        .map((g, i) => {
          const open =
            view !== "month" && g.name !== NO_SUPPLIER && !g.name.startsWith("No ")
              ? `<button class="link" data-i="${i}">${escapeHtml(g.name)}</button>`
              : escapeHtml(g.name);
          return `<tr><td>${open}</td>${biz(g)}<td class="n b">${escapeHtml(findQty(g.units))}</td><td class="n">${g.bills.size}</td><td class="n">${stNumber(g.amount)}</td><td class="n muted">${share(g)}</td></tr>`;
        })
        .join(""),
    );
    out.onclick = (e) => {
      const g = groups[e.target.closest?.("#fstable [data-i]")?.dataset.i];
      if (g) findPick({ kind: view, business: g.business, name: g.name });
    };
  }
  const tabs = `<div class="pills u-mt8" id="fsv">${views.map(([k, l]) => `<button data-v="${k}" class="${k === view ? "on" : ""}">${l}</button>`).join("")}</div>`;
  const shared =
    (pick ? pick.kind : view) === "supplier" &&
    [...new Set(lines.map((l) => l.p))].filter((p) => (sup.get(p.id)?.size || 0) > 1);
  const note = shared?.length
    ? `<p class="muted u-fs11">More than one supplier, so counted under each: ${escapeHtml(shared.map((p) => p.name).join(", "))}.</p>`
    : "";
  out.innerHTML = `${pick ? findAnswer(pick, lines, sup, from, to) : ""}${tabs}${expBar("Find sales")}
    ${lines.length ? body : '<div class="empty">Nothing sold in these dates.</div>'}${note}`;
  out.querySelectorAll("#fsv button").forEach((b) => {
    b.onclick = () => {
      findSales[pick ? "view" : "by"] = b.dataset.v;
      findRun();
    };
  });
  const back = document.getElementById("fsback");
  if (back) back.onclick = () => findPick(null);
};

/** The answer on top: how much, for how much money, to how many; what came in and what is left. */
function findAnswer(pick, lines, sup, from, to) {
  const [sum] = findGroups(lines, () => [pick.name]);
  const buyers = new Set(lines.filter((l) => l.qty > 0 && l.x.customerId).map((l) => l.who)).size;
  const tile = (label, value, more = "") =>
    `<div class="kpi"><div class="l">${label}</div><div class="v">${escapeHtml(value)}</div>${more ? `<div class="muted u-fs11">${escapeHtml(more)}</div>` : ""}</div>`;
  const tiles = [
    tile("Sold", findQty(sum?.units || {}), findBags(pick, sum)),
    tile("Sales", stMoney(sum?.amount || 0)),
    tile("Bills", String(sum?.bills.size || 0)),
  ];
  if (pick.kind !== "customer") {
    tiles.push(tile("Customers", String(buyers), "with an account"));
    const items = bizRows(appData.products).filter(
      (p) =>
        p.business === pick.business &&
        !p.isService &&
        findNames(pick.kind, p, "", sup).includes(pick.name),
    );
    const mine = new Set(items.map((p) => p.id));
    const came = {};
    const left = {};
    for (const x of bizRows(appData.purchases))
      if (
        x.date >= from &&
        x.date <= to &&
        (pick.kind !== "supplier" || party(x.supplierId)?.name === pick.name)
      )
        for (const l of x.lines)
          if (mine.has(l.productId)) {
            const u = UNITS.normUnit(prod(l.productId).unit);
            came[u] = (came[u] || 0) + l.qty;
          }
    for (const p of items) {
      const u = UNITS.normUnit(p.unit);
      left[u] = (left[u] || 0) + Math.max(0, p.qty);
    }
    const below = items.filter((p) => p.qty < 0).length;
    tiles.push(
      tile("Bought in these dates", findQty(came)),
      tile(
        "In stock now",
        findQty(left),
        !below
          ? ""
          : items.length === 1
            ? "below zero: count it"
            : `${below} of ${items.length} items below zero`,
      ),
    );
  }
  return `<div class="sb u-mt8"><h3 class="u-m0">${escapeHtml(pick.name)} <span class="muted">${FIND_KINDS[pick.kind][0]}${bizF ? "" : ", " + escapeHtml(bizName(pick.business))}</span></h3><button class="btn sm sec" id="fsback">${icon("arrow-left")} All sales</button></div>
    <div class="u-mt8" id="fsans">${tiles.join("")}</div>`;
}
/** Sold by the kg: also in bags, when the cashier has written the bag's size at Stock in. */
function findBags(pick, sum) {
  if (pick.kind !== "item" || !sum?.units.KG) return "";
  const p = bizRows(appData.products).find(
    (x) => x.business === pick.business && x.name === pick.name,
  );
  const size = (appData.stockReceipts || [])
    .flatMap((r) => r.lines)
    .filter((l) => l.productId === p?.id && l.packSize)
    .pop()?.packSize;
  return size ? `about ${formatNumber(sum.units.KG / size)} bags of ${UNITS.say(size, "KG")}` : "";
}
