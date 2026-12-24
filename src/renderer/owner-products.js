"use strict";
/* Owner side: Products and Customers & suppliers, with Excel templates and import. */

/* ---- PRODUCTS + Excel ---- */
function productPayload(p, over = {}) {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    urdu_name: p.nameUr,
    company: p.company,
    category: p.category,
    supplier: p.supplier,
    unit: p.unit,
    sale_price: p.retail,
    trade_price: p.tp,
    low_alert: p.lowAlert,
    expiry_req: p.expiryReq,
    is_service: p.isService,
    is_shower: p.isShower,
    business: p.business,
    active: p.active,
    ...over,
  };
}
/* Products has three views: the list (edit one product in a form), the price sheet (edit many,
   like the Excel template, without downloading it) and the change log (who changed what). */
let prView = "list";
let prRemoved = false; // the list shows the removed (switched off) products instead
function productViews(v) {
  v.appendChild(
    makeElement(
      `<div class="pills u-mb10">${[
        ["list", "Product list"],
        ["sheet", "Price sheet"],
        ["fields", "Own fields"],
        ["log", "Change log"],
      ]
        .map(
          ([k, l]) =>
            `<button class="${prView === k ? "on" : ""}" onclick="prView='${k}';render()">${l}</button>`,
        )
        .join("")}</div>`,
    ),
  );
}
ownerPages.Products = (v) => {
  productViews(v);
  if (prView === "sheet") return priceSheet(v);
  if (prView === "log") return productLog(v);
  if (prView === "fields") return productFieldsView(v);
  const all = bizRows(appData.products);
  const removed = all.filter((p) => !p.active).length;
  if (!removed) prRemoved = false;
  v.appendChild(
    makeElement(`<div class="card">
        <div class="sb">
          <h3>${prRemoved ? "Removed products" : "Products"} (${prRemoved ? removed : all.length - removed})</h3>
          <div class="flex wrap">${removed ? `<button class="btn sm sec" id="prremoved" onclick="prRemoved=!prRemoved;render()">${prRemoved ? "Back to the list" : `Removed (${removed})`}</button>` : ""}<button class="btn sm sec" onclick="dlTemplate()">${icon("download")} Template</button><button class="btn sm sec" onclick="document.getElementById('xin').click()">${icon("upload")} Upload Excel</button><button class="btn sm" id="prnew" onclick="editProduct()">${icon("plus-lg")} Add product</button><input type="file" id="xin" accept=".xlsx,.xls,.csv" style="display:none" onchange="uploadXls(event)"></div>
        </div>
        <div class="hint help">Download the template (your products pre-filled), edit in Excel keeping the column names, upload back — matching codes update, new codes add. New codes go to ${escapeHtml(bizName(bizF))}. <b>opening_stock</b> + <b>purchase_price</b> are used only for a product that has no stock yet. <b>The unit decides:</b> prices are for ONE unit, stock is a number of units. Unit <b>KG</b> = price per kg, stock in kg, sold by weight. <b>PCS</b> = per piece. <b>VIAL</b> = per vial. The rules are on the template's first sheet.</div>
        ${productFilters(all)}
        <div id="ptb"></div>
      </div>`),
  );
  drawProducts();
};
// The table alone: typing in the search or choosing a filter does not redraw the page.
function drawProducts() {
  const all = bizRows(appData.products);
  const columns = productColumns(all);
  const list = shownProducts(all, columns);
  const row = (p) => {
    const chips =
      (p.sellByWeight ? ' <span class="chip">wt</span>' : "") +
      (p.isShower
        ? ' <span class="chip">shower</span>'
        : p.isService
          ? ' <span class="chip">svc</span>'
          : "") +
      (!p.isService && !p.counted ? ' <span class="chip warn">no stock yet</span>' : "");
    const acts = p.active
      ? `${p.isService ? "" : `<button type="button" class="btn sm sec" title="Stock card: every movement of this product" onclick="productLedgerModal(${p.id})">${icon("card-list")} Card</button>`}
          <button type="button" class="btn sm sec umedit" onclick="editProduct(${p.id})">${icon("pencil")} Edit</button>
          <button type="button" class="btn sm sec umdel" onclick="deleteProduct(${p.id})">${icon("trash3")} Delete</button>`
      : `<button type="button" class="btn sm sec umedit" onclick="restoreProduct(${p.id})">${icon("arrow-counterclockwise")} Put back</button>`;
    return `<tr data-id="${p.id}">
          <td class="b">${escapeHtml(p.name)}${chips}</td>
          ${columns
            .slice(1)
            .map(
              ([, label, , cell, number]) =>
                `<td data-l="${escapeHtml(label)}"${number ? ' class="n"' : ""}>${cell(p)}</td>`,
            )
            .join("")}
          <td><div class="umacts">${acts}</div></td>
        </tr>`;
  };
  const head = ([key, label, , , number]) => {
    const on = prSort.key === key;
    return `<th${number ? ' class="n"' : ""} aria-sort="${on ? (prSort.dir > 0 ? "ascending" : "descending") : "none"}"><button type="button" class="thsort${on ? " on" : ""}" data-k="${escapeHtml(key)}" onclick="sortProducts(this.dataset.k)">${escapeHtml(label)} ${icon(on ? (prSort.dir > 0 ? "caret-up-fill" : "caret-down-fill") : "chevron-expand")}</button></th>`;
  };
  const filtered = Object.values(prFilter).some(Boolean);
  document.getElementById("prclear").hidden = !filtered;
  document.getElementById("ptb").innerHTML = list.length
    ? `${filtered ? `<p class="muted u-m-0-0-6" id="prcount">${list.length} of ${all.filter((p) => !!p.active !== prRemoved).length} products</p>` : ""}
        <div class="tablewrap">
          <table class="umtable" id="prtable">
            <thead>
              <tr>${columns.map(head).join("")}<th></th></tr>
            </thead>
            <tbody>${list.map(row).join("")}</tbody>
          </table>
        </div>`
    : `<div class="empty">${filtered ? "No product matches the search and filters" : "No products yet. Use Add product, or upload the Excel template."}</div>`;
}
async function deleteProduct(id) {
  const p = prod(id);
  const left = !p.isService && p.qty > 0 ? `\n\nStock on hand: ${formatQty(p.qty)} ${p.unit}.` : "";
  const sure = await askConfirm(
    `Delete ${p.name} (${p.code})?${left}\n\nIt leaves the list and can no longer be sold. If it was ever used (a bill, stock, a price change), its records stay in the books and you can put it back from "Removed".`,
    { title: "Delete product", ok: "Delete" },
  );
  if (!sure) return;
  const done = await call("deleteProduct", id);
  if (!done) return;
  toast(`✓ ${done.erased ? "Deleted" : "Removed from the list"}: ${done.name}`, 3000);
  await refresh();
  render();
}
async function restoreProduct(id) {
  if (!(await call("saveProduct", productPayload(prod(id), { active: true })))) return;
  toast("✓ Back on the list");
  await refresh();
  render();
}
function editProduct(id) {
  const p = id
    ? prod(id)
    : {
        id: "",
        code: "",
        name: "",
        company: "",
        category: "",
        unit: "PCS",
        sellByWeight: false,
        qty: 0,
        avgCost: 0,
        stockValue: 0,
        retail: 0,
        tp: 0,
        lowAlert: null,
        isService: false,
        business: bizF || "pets_medic",
        active: true,
        counted: false,
      };
  const sug =
    p.avgCost > 0 ? Math.round(p.avgCost * (1 + (appData.settings.retailMarkup || 0) / 100)) : 0;
  openModal(`<h3>${id ? "Edit" : "New"} product</h3>
    <div class="row">
      <div class="fld sm"><label>Barcode / code</label><input id="fid" value="${escapeHtml(p.code)}" placeholder="scan, or leave for auto"></div>
      <div class="fld"><label>Name</label><input id="fn" value="${escapeHtml(p.name)}"></div>
    </div>
    <div class="row u-mt6">
      ${pickBox("fu", "Unit", p.unit || "PCS", unitChoices(), { blank: false, onchange: "unitHint()", show: UNITS.label })}
      <div class="fld"><label>Business</label><select id="fb" onchange="kindBox()" ${p.counted ? "disabled" : ""}>${Object.entries(
        appData.meta.businessNames,
      )
        .map(
          ([k, n]) =>
            `<option value="${k}" ${k === p.business ? "selected" : ""}>${escapeHtml(n)}</option>`,
        )
        .join("")}</select>
      </div>
    </div>
    <div class="row u-mt6">
      ${pickBox("fca", "Category", p.category, productValues("category"))}
      ${pickBox("fsu", "Supplier", p.supplier, supplierNames(p.business))}
      <div class="fld"><label for="fr">Price <span class="perunit"></span></label><input id="fr" type="number" value="${p.retail}" oninput="kindHint()"></div>
    </div>
  ${
    p.counted || id
      ? `<div class="muted u-fs11 u-mt6">Stock ${formatQty(p.qty)} · average cost ${formatNumber(p.avgCost)} — change stock through Stock in / Adjust, never here.</div>`
      : `<div class="row u-mt6">
      <div class="fld sm"><label>Opening stock <span class="inunit"></span></label><input id="foq" type="number" value="0"></div>
    </div>`
  }
  ${sug ? `<div class="muted" style="font-size:11px;color:var(--ok);margin-top:4px">Suggested price @${appData.settings.retailMarkup}%: ${money(sug)}</div>` : ""}
    ${appData.productFields.length ? `<div class="ownfields u-mt6">${ownFieldBoxes(p)}</div>` : ""}
    <div class="row u-mt6"><div class="fld"><label for="fkind">Type</label><select id="fkind" data-kind="${p.isShower ? "shower" : p.isService ? "service" : "product"}" onchange="this.dataset.kind=this.value;kindHint()" ${p.counted ? "disabled" : ""}></select></div><label class="flex u-fs12"><input type="checkbox" id="fa" ${p.active ? "checked" : ""} class="u-w-auto"> active</label>
    </div>
    <div class="hint u-mt8" id="fkindhint" hidden></div>
    <div class="hint u-mt8" id="funit"></div>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveProduct(${id || 0})">${id ? "Update" : "Save"}</button>
      </div>
    </div>`);
  unitHint();
  kindBox();
}
// A product is kept in stock; a shower or another service is not. Showers are Pets Medic's only.
function kindBox() {
  const box = document.getElementById("fkind"),
    kinds = [
      ["product", "Product (kept in stock)"],
      ...(document.getElementById("fb").value === "pets_medic" ? [["shower", "Shower"]] : []),
      ["service", "Other service"],
    ];
  box.innerHTML = kinds.map(([k, n]) => `<option value="${k}">${n}</option>`).join("");
  box.value = kinds.some(([k]) => k === box.dataset.kind) ? box.dataset.kind : "service";
  kindHint();
}
function kindHint() {
  const kind = document.getElementById("fkind").value,
    hint = document.getElementById("fkindhint"),
    stock = document.getElementById("foq"),
    pct = appData.settings.showerMarkup,
    price = Math.max(0, +document.getElementById("fr").value || 0);
  if (stock) stock.closest(".row").style.display = kind === "product" ? "" : "none";
  hint.hidden = kind !== "shower";
  hint.textContent = `Shower markup ${pct}%: a shower of ${money(price)} makes ${money((price * pct) / 100)} profit.`;
}
// Units offered in the form: pieces, kg, gram, box… (src/units.js), then any other already in use.
function unitChoices() {
  const used = appData.products
    .map((p) => UNITS.normUnit(p.unit))
    .filter((u) => !UNITS.looksLikePackSize(u));
  return [...new Set([...UNITS.MAIN, ...used])];
}
// The unit decides what the price and the stock mean: say so beside every box.
function unitHint() {
  const box = document.getElementById("fu");
  if (!box) return;
  const r = UNITS.rule(box.value);
  document
    .querySelectorAll("#modal .perunit, .modal .perunit")
    .forEach((e) => (e.textContent = "(" + r.price + ")"));
  document
    .querySelectorAll("#modal .inunit, .modal .inunit")
    .forEach((e) => (e.textContent = "(" + r.stock + ")"));
  const size = UNITS.looksLikePackSize(box.value);
  const h = document.getElementById("funit");
  h.textContent = size
    ? `"${box.value.trim()}" looks like a pack size. The unit is how you count it: use PCS (size in the name) or KG if it is sold loose by weight.`
    : `Unit ${r.unit}: ${r.text}`;
  h.style.color = size ? "var(--danger)" : "";
}
async function saveProduct(id) {
  const g = (x) => document.getElementById(x);
  const base = id ? prod(id) : {};
  // Only the name is needed: point at the box instead of showing an error.
  const name = g("fn").value.trim();
  if (!name) {
    g("fn").focus();
    g("fn").placeholder = "Type the product name";
    return;
  }
  // Company, cost, trade price and low alert are not on the form (owner, 2026-12-12): an edit
  // keeps what the product already has, a new product starts without them. Opening stock
  // typed here is valued at 0 and pulls the average cost down: use Stock in or the Excel
  // template for stock whose cost matters.
  const payload = productPayload(base, {
    id: id || undefined,
    code: g("fid").value.trim(),
    name,
    unit: pickedValue("fu", unitChoices()) || "PCS",
    category: pickedValue("fca", productValues("category")),
    supplier: pickedValue("fsu", supplierNames(g("fb").value)),
    extra: ownFieldValues(),
    business: g("fb").value,
    sale_price: Math.max(0, +g("fr").value || 0),
    is_service: g("fkind").value !== "product",
    is_shower: g("fkind").value === "shower",
    active: g("fa").checked,
    opening_qty: g("foq") ? Math.max(0, +g("foq").value || 0) : 0,
    _form: true,
  });
  const r = await call("saveProduct", payload);
  if (r) {
    closeModal();
    toast(r.codeChanged ? `✓ Saved as code ${r.code}` : "✓ Saved");
    await refresh();
    render();
  }
}
function dlTemplate() {
  // no supplier written yet, but always bought from the same one: filled in, ready to check
  const bought = suppliersOfItems();
  const supplierOf = (p) =>
    p.supplier || (bought.get(p.id)?.size === 1 ? [...bought.get(p.id)][0] : "");
  const cols = [
    "code",
    "name",
    "category",
    "supplier",
    "unit",
    "opening_stock",
    "purchase_price",
    "sale_price",
    "low_alert",
    "expiry_req",
    ...appData.productFields.map((f) => f.name),
  ];
  const aoa = [
    cols,
    ...bizRows(appData.products.filter((p) => p.active)).map((p) => [
      p.code,
      p.name,
      p.category || "",
      supplierOf(p),
      p.unit || "PCS",
      p.qty,
      p.avgCost,
      p.retail,
      p.lowAlert != null ? p.lowAlert : "",
      p.expiryReq ? "Y" : "N",
      ...appData.productFields.map((f) => (p.extra || {})[f.key] ?? ""),
    ]),
  ];
  // Sheet 1 = the unit rules for people; sheet "Products" = the rows the app reads back.
  const buf = XLSX_STYLED.build({
    accent: docAccent(),
    sheets: [
      XLSX_STYLED.fromAoa("How to fill", UNITS.TEMPLATE_RULES, {}),
      XLSX_STYLED.fromAoa("Products", aoa, { plain: true }),
    ],
  });
  saveFile(`${bizName(bizF).replace(/ /g, "_")}_Products_${today()}` + ".xlsx", buf);
}
// Excel upload → dry-run preview (counts, errors, warnings) → import on confirmation.
// kind: "importProducts" | "importParties"
function uploadXls(ev, kind = "importProducts") {
  const f = ev.target.files[0];
  if (!f) return;
  ev.target.value = "";
  const r = new FileReader();
  r.onload = async (e) => {
    let rows;
    try {
      const wb = XLSX.read(e.target.result, { type: "array" });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[dataSheet(wb)], { defval: "" });
    } catch (x) {
      toast(
        "Could not read file — keep the template columns; use .xlsx or .csv. " + x.message,
        5000,
      );
      return;
    }
    // the product template has no business column: its rows are for the business on screen
    const named = rows.some((r) => Object.keys(r).some((k) => /^\s*business\s*$/i.test(k)));
    const biz = kind === "importProducts" && !named ? bizF : null;
    const pre = await call(kind, rows, { dryRun: true, defaultBusiness: biz || undefined });
    if (pre) showImportPreview(kind, f.name, rows, pre, biz);
  };
  r.readAsArrayBuffer(f);
}
// The sheet with the rows: the first one whose top row has the column names (a "How to fill"
// sheet may come before it).
function dataSheet(wb) {
  const hasCols = (n) => {
    const top = (XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "" })[0] || []).map(
      (c) => String(c).trim().toLowerCase(),
    );
    return top.includes("name") && (top.includes("code") || top.includes("type"));
  };
  return wb.SheetNames.find(hasCols) || wb.SheetNames[0];
}
let _pendingImport = null;
// The only thing that blocks a file is not knowing which business it is for. Row problems are
// warnings: those rows are left out (or imported without opening stock) and the rest goes in.
function showImportPreview(kind, fileName, rows, p, defaultBusiness = null) {
  _pendingImport = { kind, rows, fileName, defaultBusiness };
  const what = kind === "importProducts" ? "products" : "parties";
  const list = (items, cls) =>
    items.length
      ? `<div class="tablewrap" style="max-height:30vh;margin-top:6px">
          <table>
            <thead>
              <tr><th>Row</th><th>Name</th><th>${cls === "danger" ? "Problem" : "Warning"}</th>
              </tr>
            </thead>
            <tbody>${items
              .map(
                (
                  x,
                ) => `<tr><td>${x.line ?? ""}</td><td>${escapeHtml(x.name || "")}</td><td class="${cls === "danger" || /^NOT IMPORTED/.test(x.msg) ? "neg" : ""}">${escapeHtml(x.msg)}</td>
        </tr>`,
              )
              .join("")}</tbody>
          </table>
        </div>`
      : "";
  const totals =
    kind === "importProducts"
      ? `${p.opened} with opening stock, valued ${money(p.openingValue)}`
      : Object.entries(p.totals || {})
          .map(
            ([b, t]) =>
              `${escapeHtml(bizName(b))}: receivable ${money(t.receivable)}, payable ${money(t.payable)}`,
          )
          .join("<br>") || "no opening balances";
  const picker =
    p.needsBusiness || defaultBusiness
      ? `<div class="hint"><b>The file has no Business column.</b> Which business are these ${what} for?
          <div class="flex u-mt6">${Object.entries(appData.meta.businessNames)
            .map(
              ([k, n]) =>
                `<button class="btn sm ${k === defaultBusiness ? "" : "sec"}" onclick="importForBusiness('${k}')">${escapeHtml(n)}</button>`,
            )
            .join("")}</div>
        </div>`
      : "";
  const blocked = p.errors.length > 0;
  openModal(`<h3>Import preview: ${escapeHtml(fileName)}</h3>
    <div class="kpi-row">
      <div class="kpi">
        <div class="l">New</div>
        <div class="v s">${p.added}</div>
      </div>
      <div class="kpi">
        <div class="l">Updated</div>
        <div class="v s">${p.updated}</div>
      </div>
      <div class="kpi">
        <div class="l">Blank rows</div>
        <div class="v s">${p.skipped}</div>
      </div>
      <div class="kpi d">
        <div class="l">Left out</div>
        <div class="v s">${p.left || 0}</div>
      </div>
      <div class="kpi w">
        <div class="l">Warnings</div>
        <div class="v s">${p.warnings.length}</div>
      </div>
    </div>
    <p class="u-fs12">${totals}${appData.meta.cutoff ? `, dated at cut-off <b>${appData.meta.cutoff}</b>` : ""}</p>
    ${picker}
    ${blocked && !p.needsBusiness ? list(p.errors, "danger") : ""}
    ${p.warnings.length ? `<div class="muted u-fs12">Warnings do not stop the import. Rows marked NOT IMPORTED are left out; fix them in the file and upload it again later.</div>` : ""}
    ${list(p.warnings, "warn")}
    <div class="sb u-mt12"><span class="muted u-fs11">${blocked ? "" : "A backup of the database is made before importing."}</span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button>${blocked ? "" : `<button class="btn" onclick="doImport()">Import ${what}${p.warnings.length ? " anyway" : ""}</button>`}
      </div>
    </div>`);
}
async function importForBusiness(b) {
  if (!_pendingImport) return;
  const { kind, rows, fileName } = _pendingImport;
  const pre = await call(kind, rows, { dryRun: true, defaultBusiness: b });
  if (pre) showImportPreview(kind, fileName, rows, pre, b);
}
async function doImport() {
  if (!_pendingImport) return;
  const { kind, rows, defaultBusiness } = _pendingImport;
  _pendingImport = null;
  const res = await call(kind, rows, { defaultBusiness });
  if (!res) return;
  closeModal();
  if (!res.saved) {
    toast("⚠ Not imported: choose the business for this file", 4000);
    return;
  }
  toast(
    `✓ ${res.added} added, ${res.updated} updated${res.opened ? `, ${res.opened} with opening balance` : ""}${res.left ? `, ${res.left} left out` : ""}`,
    5000,
  );
  await refresh();
  render();
}

/* ---- PARTIES ---- */
let ptSub = "customer"; // or "supplier"
let ptSearch = "";
let ptRemoved = false; // the list shows the deleted (switched off) accounts instead
const partiesOf = (type) =>
  bizRows(appData.parties).filter((p) => p.type === type || p.type === "both");
ownerPages.Parties = (v) => {
  const all = partiesOf(ptSub),
    removed = all.filter((p) => !p.active).length;
  if (!removed) ptRemoved = false;
  const what = ptSub === "customer" ? "customers" : "suppliers";
  const tab = (type, label) =>
    `<button class="${ptSub === type ? "on" : ""}" data-t="${type}" onclick="ptSub='${type}';ptSearch='';ptRemoved=false;render()">${label} (${partiesOf(type).filter((p) => p.active).length})</button>`;
  v.appendChild(
    makeElement(`<div>
        <div class="seg groups u-mb10" id="pt">${tab("customer", "Customers")}${tab("supplier", "Suppliers")}</div>
        <div class="card">
          <div class="sb">
            <h3>${ptRemoved ? "Removed " + what : what === "customers" ? "Customers" : "Suppliers"} (${ptRemoved ? removed : all.length - removed})</h3>
            <div class="flex wrap">${ptSub === "customer" && !ptRemoved && window.PM_WEB && can("admin.whatsapp") ? `<button class="btn sm" id="ptbot" onclick="whatsappAutobot()">${icon("whatsapp")} WhatsApp autobot</button>` : ""}${removed ? `<button class="btn sm sec" id="ptremoved" onclick="ptRemoved=!ptRemoved;render()">${ptRemoved ? "Back to the list" : `Removed (${removed})`}</button>` : ""}<button class="btn sm sec" id="ptledgers" onclick="openLedgers(ptSub === 'customer' ? 'ar' : 'ap')">${icon("journal-text")} List and ledgers: print, PDF, Excel</button><button class="btn sm sec" onclick="dlPartyTemplate()">${icon("download")} Template</button><button class="btn sm sec" onclick="document.getElementById('pin2').click()">${icon("upload")} Upload Excel</button><button class="btn sm" id="ptnew" onclick="newParty()">${icon("plus-lg")} Add ${ptSub}</button><input type="file" id="pin2" accept=".xlsx,.xls,.csv" style="display:none" onchange="uploadXls(event,'importParties')"></div>
          </div>
          <details class="hint help"><summary>How the Excel template works</summary>The template has the same fields as the form: <b>name, type</b> (customer / supplier), <b>business</b> (PM / KT), phone, whatsapp (blank = phone), farm_name, address, notes, credit_limit, <b>opening_balance</b> (customer: owes us; supplier: we owe; negative = advance), and contact1_name / role / phone for other contacts. Khosa Traders customers need farm name, address and WhatsApp. Filled cells update an existing account; blank cells leave it as it is. Opening balances apply to new accounts only and are dated at the cut-off.</details>
          <input id="ptsearch" type="search" class="u-mt8 u-mb8" placeholder="Search name, phone, address…" value="${escapeHtml(ptSearch)}" oninput="ptSearch=this.value;drawParties();drawOthers()">
          ${what === "customers" && !ptRemoved ? `<div class="ldbar">${creditAllButtons()}</div>` : ""}
          <div id="ptb2"></div>
          <div id="ptothers"></div>
        </div>
      </div>`),
  );
  drawParties();
  otherAccounts(ptSub === "customer" ? "ar" : "ap");
  // what an account owes in another branch's books shows on its row here too
  if (awayFor !== shownBusiness()) loadAway(() => document.getElementById("ptb2") && drawParties());
};
/** This PC's balance and what the same account has in the other branches' books. */
const wholeBalance = (p) =>
  Math.round((p.balance + awayOf(p).reduce((a, r) => a + r.balance, 0)) * 100) / 100;
function drawParties() {
  const words = ptSearch.trim().toLowerCase();
  const list = partiesOf(ptSub)
    .filter((p) => !!p.active !== ptRemoved)
    .filter(
      (p) =>
        !words ||
        [p.name, p.phone, p.whatsapp, p.farmName, p.address]
          .join(" ")
          .toLowerCase()
          .includes(words),
    );
  const balance = (p) => {
    const n = wholeBalance(p);
    const places = awayOf(p)
      .map((r) => r.srcName)
      .join(", ");
    return (
      (n > 0
        ? `<span class="chip ${ptSub === "customer" ? "warn" : "danger"}">${formatNumber(n)}</span>`
        : n < 0
          ? `${formatNumber(n)} <span class="chip warn">advance</span>`
          : '<span class="chip ok">0</span>') +
      (places ? `<div class="muted u-fs11">${escapeHtml(places)}</div>` : "")
    );
  };
  const acts = (p) =>
    ptRemoved
      ? `<button type="button" class="btn sm sec" onclick="partyLedgerModal(${p.id})">${icon("card-list")} Statement</button>
         <button type="button" class="btn sm sec umedit" onclick="restoreParty(${p.id})">${icon("arrow-counterclockwise")} Put back</button>`
      : `${ptSub === "customer" && p.balance > 0 ? `<button type="button" class="btn sm sec" title="Ready reminder message" aria-label="Reminder" onclick="reminderModal('balance',${p.id})">${icon("chat-dots")}</button>` : ""}
         <button type="button" class="btn sm sec" onclick="partyAccount(${p.id})">${icon("card-list")} Statement</button>
         <button type="button" class="btn sm sec" onclick="payParty(${p.id})">${icon("cash")} Payment</button>
         <button type="button" class="btn sm sec umedit" onclick="profileModal(${p.id})">${icon("pencil")} Edit</button>
         <button type="button" class="btn sm sec umdel" onclick="deleteParty(${p.id})">${icon("trash3")} Delete</button>`;
  document.getElementById("ptb2").innerHTML = list.length
    ? `<div class="tablewrap">
        <table class="umtable" id="pttable">
          <thead>
            <tr><th>Name</th><th>Phone</th><th>Address</th><th class="n">Balance</th><th></th></tr>
          </thead>
          <tbody>${list
            .map(
              (p) => `<tr data-id="${p.id}">
            <td class="b"><button type="button" class="link agname" title="Everything on this account" onclick="partyAccount(${p.id})">${escapeHtml(p.name)}</button>${p.farmName ? ` <span class="muted">${escapeHtml(p.farmName)}</span>` : ""}</td>
            <td data-l="Phone">${escapeHtml(p.phone || "")}</td>
            <td data-l="Address">${escapeHtml(p.address || "")}</td>
            <td data-l="Balance" class="n"><span>${balance(p)}</span></td>
            <td><div class="umacts">${acts(p)}</div></td>
          </tr>`,
            )
            .join("")}</tbody>
        </table>
      </div>`
    : `<div class="empty">${words ? "Nobody matches the search" : `No ${ptSub}s yet. Use Add ${ptSub}, or upload the Excel template.`}</div>`;
}
// Accounts kept in another branch's books: seen here, changed on that branch's own PC.
let ptOthers = [];
let ptOthersOpen = false; // folded until the arrow is pressed (owner, 2026-12-23)
async function otherAccounts(side) {
  ptOthers = [];
  if (ptRemoved || !can("admin.sales")) return;
  const seq = renderSeq;
  const R = await call("balancesAsOf", { side, business: bizF || undefined, asOf: today() });
  if (seq !== renderSeq || !R || !R.rows) return;
  ptOthers = R.rows.filter((r) => !r.self);
  drawOthers();
}
function drawOthers() {
  const box = document.getElementById("ptothers");
  if (!box) return;
  const words = ptSearch.trim().toLowerCase();
  const list = ptOthers
    .filter((r) => [r.name, r.phone, r.whatsapp, r.address].join(" ").toLowerCase().includes(words))
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  if (!list.length) return box.replaceChildren();
  const places = [...new Set(list.map((r) => r.srcName))].join(", ");
  box.innerHTML = `<details class="ptfold"${ptOthersOpen ? " open" : ""} ontoggle="ptOthersOpen=this.open"><summary>${icon("shop")} From ${escapeHtml(places)} (${list.length}) ${icon("chevron-down")}</summary>
    <div class="tablewrap"><table class="umtable" id="ptotable">
      <thead><tr><th>Name</th><th>Phone</th><th>Branch</th><th class="n">Balance</th><th></th></tr></thead>
      <tbody>${list
        .map(
          (r) => `<tr>
            <td class="b"><button type="button" class="link agname" onclick="accountLedger('${escapeHtml(r.src)}',${r.party_id})">${escapeHtml(r.name)}</button></td>
            <td data-l="Phone">${escapeHtml(r.phone || "")}</td>
            <td data-l="Branch">${escapeHtml(r.srcName)}</td>
            <td data-l="Balance" class="n b ${r.balance < 0 ? "neg" : ""}">${stNumber(r.balance)}</td>
            <td><div class="umacts"><button type="button" class="btn sm sec" onclick="accountLedger('${escapeHtml(r.src)}',${r.party_id})">${icon("journal-text")} Ledger</button>${ptSub === "supplier" ? "" : `<button type="button" class="btn sm sec" onclick="customerDetail('${escapeHtml(r.src)}',${r.party_id})">${icon("person-lines-fill")} Detail</button>`}</div></td>
          </tr>`,
        )
        .join("")}</tbody></table></div></details>`;
}
const newParty = () => profileModal(null, { type: ptSub, business: bizF });
async function deleteParty(id) {
  const p = party(id);
  const sure = await askConfirm(
    `Delete ${p.name}?\n\nThe account leaves every list. If it was ever used (a bill, a payment, a pet), its records stay in the books and you can put it back from "Removed".`,
    { title: `Delete ${p.type === "supplier" ? "supplier" : "customer"}`, ok: "Delete" },
  );
  if (!sure) return;
  const done = await call("deleteParty", id);
  if (!done) return;
  toast(`✓ ${done.erased ? "Deleted" : "Removed from the list"}: ${done.name}`, 3000);
  await refresh();
  render();
}
async function restoreParty(id) {
  const p = party(id);
  // fields that are not sent keep what they have
  const back = { id, name: p.name, type: p.type, business: p.business, active: true };
  if (!(await call("saveParty", back))) return;
  toast("✓ Back on the list");
  await refresh();
  render();
}
// Same fields as the New customer form (src/db/master.js PARTY_COLUMNS), then the other contacts.
const PARTY_TEMPLATE = [
  "name",
  "type",
  "business",
  "phone",
  "whatsapp",
  "farm_name",
  "address",
  "notes",
  "credit_limit",
  "opening_balance",
];
function partyTemplateRows(list) {
  const sets = Math.max(3, ...list.map((p) => (p.contacts || []).length));
  const head = [...PARTY_TEMPLATE];
  for (let i = 1; i <= sets; i++)
    head.push(`contact${i}_name`, `contact${i}_role`, `contact${i}_phone`);
  return [
    head,
    ...list.map((p) => {
      const row = [
        p.name,
        p.type,
        p.business === "khosa_traders" ? "KT" : "PM",
        p.phone || "",
        p.whatsapp || "",
        p.farmName || "",
        p.address || "",
        p.notes || "",
        p.creditLimit ?? "",
        "",
      ];
      for (let i = 0; i < sets; i++) {
        const c = (p.contacts || [])[i] || {};
        row.push(c.name || "", c.role || "", c.phone || "");
      }
      return row;
    }),
  ];
}
function dlPartyTemplate() {
  xlsxDownload("Parties", partyTemplateRows(bizRows(appData.parties)), { plain: true });
}
function payParty(id) {
  const p = party(id);
  const dir = p.type === "supplier" ? "out" : "in";
  openModal(
    `<h3>Payment — ${escapeHtml(p.name)}</h3>
      <p class="muted">Balance: ${formatNumber(p.balance)}${awayText(p) ? ` · ${escapeHtml(awayText(p))}` : ""}</p>
      <div class="row">
        <div class="fld sm"><label>Amount</label><input id="ppa" type="number"></div>
        <div class="fld sm"><label>Method</label>${modeSelect("ppm", true)}
        </div>
        <div class="fld sm"><label>Bank ref / TID</label><input id="ppr" placeholder="if by bank"></div>
        <div class="fld"><label>Note</label><input id="ppn"></div>
      </div>
      <div class="sb u-mt12"><span class="muted">${dir === "in" ? "Received from customer" : "Paid to supplier"}</span>
        <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="savePayment(${id},'${dir}')">Save</button>
        </div>
      </div>`,
  );
  setTimeout(() => document.getElementById("ppa")?.focus(), 50);
}
async function savePayment(id, dir) {
  const amt = +document.getElementById("ppa").value || 0;
  if (amt <= 0) {
    toast("Enter amount");
    return;
  }
  if (
    await call("post", "payment", {
      party_id: id,
      direction: dir,
      amount: amt,
      payment_method: document.getElementById("ppm").value,
      bank_ref:
        document.getElementById("ppm").value === "Bank" ? document.getElementById("ppr").value : "",
      note: document.getElementById("ppn").value,
    })
  ) {
    closeModal();
    toast("✓ Saved");
    await refresh();
    render();
  }
}
