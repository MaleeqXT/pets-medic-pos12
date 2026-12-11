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
    unit: p.unit,
    sale_price: p.retail,
    trade_price: p.tp,
    low_alert: p.lowAlert,
    expiry_req: p.expiryReq,
    is_service: p.isService,
    business: p.business,
    active: p.active,
    ...over,
  };
}
/* Products has three views: the list (edit one product in a form), the price sheet (edit many,
   like the Excel template, without downloading it) and the change log (who changed what). */
let prView = "list";
function productViews(v) {
  v.appendChild(
    makeElement(
      `<div class="pills u-mb10">${[
        ["list", "Product list"],
        ["sheet", "Price sheet (edit like Excel)"],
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
  v.appendChild(
    makeElement(`<div class="card">
        <div class="sb">
          <h3>Products (${bizRows(appData.products).length})</h3>
          <div class="flex"><button class="btn sm sec" onclick="dlTemplate()">${icon("download")} Template</button><button class="btn sm sec" onclick="document.getElementById('xin').click()">${icon("upload")} Upload Excel</button><button class="btn sm" onclick="editProduct()">+ New</button><input type="file" id="xin" accept=".xlsx,.xls,.csv" style="display:none" onchange="uploadXls(event)"></div>
        </div>
        <div class="hint">Download the template (your products pre-filled), edit in Excel keeping the column names, upload back — matching codes update, new codes add. <b>business</b> = PM or KT. <b>opening_stock</b> + <b>cost</b> are used only for a product that has no stock yet. <b>The unit decides:</b> prices and cost are for ONE unit, stock is a number of units. Unit <b>KG</b> = price per kg, stock in kg, sold by weight. <b>PCS</b> = per piece. <b>VIAL</b> = per vial. The rules are on the template's first sheet.</div>
  <input id="ps" placeholder="Search…" class="u-mb8">
        <div id="ptb"></div>
      </div>`),
  );
  const draw = (q = "") => {
    q = q.toLowerCase();
    const list = bizRows(appData.products).filter(
      (p) => !q || (p.name + p.code + p.company).toLowerCase().includes(q),
    );
    document.getElementById("ptb").innerHTML = `<div class="tablewrap">
          <table>
            <thead>
              <tr><th>Code</th><th>Name</th><th>Company</th><th>Business</th><th>Unit</th><th class="n">Stock</th><th class="n">Cost</th><th class="n">Price</th><th class="n">Margin</th><th></th>
              </tr>
            </thead>
            <tbody>${list
              .map((p) => {
                const m = p.avgCost > 0 ? ((p.retail - p.avgCost) / p.avgCost) * 100 : 0;
                return `<tr${p.active ? "" : ' class="muted"'}><td>${escapeHtml(p.code)}</td><td>${escapeHtml(p.name)} ${p.sellByWeight ? '<span class="chip">wt</span>' : ""}${p.isService ? '<span class="chip">svc</span>' : ""}${!p.isService && !p.counted ? '<span class="chip warn">no stock yet</span>' : ""}${p.active ? "" : '<span class="chip">inactive</span>'}</td><td class="muted">${escapeHtml(p.company)}</td><td class="muted">${p.business === "khosa_traders" ? "KT" : "PM"}</td><td>${escapeHtml(p.unit || "")}</td><td class="n">${p.isService ? "—" : formatQty(p.qty)}</td><td class="n">${formatNumber(p.avgCost)}</td><td class="n">${formatNumber(p.retail)}</td><td class="n ${p.avgCost > 0 && p.retail < p.avgCost ? "neg" : ""}">${p.avgCost > 0 ? m.toFixed(0) + "%" : "—"}</td><td class="u-nowrap">${p.isService ? "" : `<button class="link" onclick="productLedgerModal(${p.id})">card</button> `}<button class="link" onclick="editProduct(${p.id})">edit</button></td>
            </tr>`;
              })
              .join("")}</tbody>
          </table>
        </div>`;
  };
  draw();
  document.getElementById("ps").oninput = (e) => draw(e.target.value);
};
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
      <div class="fld sm"><label>Code</label><input id="fid" value="${escapeHtml(p.code)}"></div>
      <div class="fld"><label>Name</label><input id="fn" value="${escapeHtml(p.name)}"></div>
    </div>
    <div class="row u-mt6">
      <div class="fld"><label>Company</label><input id="fc" value="${escapeHtml(p.company)}"></div>
      <div class="fld sm"><label>Unit</label><input id="fu" list="fulist" value="${escapeHtml(p.unit || "PCS")}" oninput="unitHint()"><datalist id="fulist">${unitChoices()
        .map((u) => `<option value="${escapeHtml(u)}">`)
        .join("")}</datalist></div>
      <div class="fld"><label>Business</label><select id="fb" ${p.counted ? "disabled" : ""}>${Object.entries(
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
      <div class="fld sm"><label>Price <span class="perunit"></span></label><input id="fr" type="number" value="${p.retail}"></div>
      <div class="fld sm"><label>Trade price <span class="perunit"></span></label><input id="ftp" type="number" value="${p.tp || 0}"></div>
      <div class="fld sm"><label>Low alert <span class="inunit"></span></label><input id="fl" type="number" value="${p.lowAlert != null ? p.lowAlert : ""}" placeholder="${appData.settings.lowStock}"></div>
    </div>
  ${
    p.counted || id
      ? `<div class="muted u-fs11 u-mt6">Stock ${formatQty(p.qty)} · average cost ${formatNumber(p.avgCost)} — change stock through Stock in / Adjust, never here.</div>`
      : `<div class="row u-mt6">
      <div class="fld sm"><label>Opening stock <span class="inunit"></span></label><input id="foq" type="number" value="0"></div>
      <div class="fld sm"><label>Cost <span class="perunit"></span></label><input id="foc" type="number" value="0"></div>
    </div>`
  }
  ${sug ? `<div class="muted" style="font-size:11px;color:var(--ok);margin-top:4px">Suggested price @${appData.settings.retailMarkup}%: ${money(sug)}</div>` : ""}
    <div class="row u-mt6"><label class="flex u-fs12"><input type="checkbox" id="fs" ${p.isService ? "checked" : ""} ${p.counted ? "disabled" : ""} class="u-w-auto"> service</label>&nbsp;&nbsp;<label class="flex u-fs12"><input type="checkbox" id="fa" ${p.active ? "checked" : ""} class="u-w-auto"> active</label>
    </div>
    <div class="hint u-mt8" id="funit"></div>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveProduct(${id || 0})">Save</button>
      </div>
    </div>`);
  unitHint();
}
// Units offered in the form: the three main ones, then any other already in use.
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
  const lv = g("fl").value.trim();
  const payload = productPayload(base, {
    id: id || undefined,
    code: g("fid").value.trim(),
    name: g("fn").value.trim(),
    company: g("fc").value.trim(),
    unit: g("fu").value.trim() || "PCS",
    business: g("fb").value,
    sale_price: +g("fr").value || 0,
    trade_price: +g("ftp").value || 0,
    low_alert: lv === "" ? null : +lv,
    is_service: g("fs").checked,
    active: g("fa").checked,
    opening_qty: g("foq") ? +g("foq").value || 0 : 0,
    opening_cost: g("foc") ? +g("foc").value || 0 : 0,
  });
  if (await call("saveProduct", payload)) {
    closeModal();
    toast("✓ Saved");
    await refresh();
    render();
  }
}
function dlTemplate() {
  const cols = [
    "code",
    "name",
    "urdu_name",
    "company",
    "category",
    "unit",
    "opening_stock",
    "cost",
    "sale_price",
    "trade_price",
    "low_alert",
    "expiry_req",
    "is_service",
    "business",
  ];
  const aoa = [
    cols,
    ...bizRows(appData.products).map((p) => [
      p.code,
      p.name,
      p.nameUr || "",
      p.company || "",
      p.category || "",
      p.unit || "PCS",
      p.qty,
      p.avgCost,
      p.retail,
      p.tp || 0,
      p.lowAlert != null ? p.lowAlert : "",
      p.expiryReq ? "Y" : "N",
      p.isService ? "Y" : "N",
      p.business === "khosa_traders" ? "KT" : "PM",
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
  saveFile("PetsMedic_Products_" + today() + ".xlsx", buf);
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
    const pre = await call(kind, rows, { dryRun: true });
    if (pre) showImportPreview(kind, f.name, rows, pre);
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
let ptSub = "customer";
ownerPages.Parties = (v) => {
  v.appendChild(
    makeElement(`<div class="card">
        <div class="sb">
          <h3>Customers & Suppliers</h3>
          <div class="flex"><button class="btn sm sec" onclick="dlPartyTemplate()">${icon("download")} Template</button><button class="btn sm sec" onclick="document.getElementById('pin2').click()">${icon("upload")} Upload Excel</button><button class="btn sm" onclick="editParty()">+ New</button><input type="file" id="pin2" accept=".xlsx,.xls,.csv" style="display:none" onchange="uploadXls(event,'importParties')"></div>
        </div>
        <div class="hint">The template has the same fields as the New customer form: <b>name, type</b> (customer / supplier), <b>business</b> (PM / KT), phone, whatsapp (blank = phone), farm_name, address, notes, credit_limit, <b>opening_balance</b> (customer: owes us; supplier: we owe; negative = advance), and contact1_name / role / phone for other contacts. Khosa Traders customers need farm name, address and WhatsApp. Filled cells update an existing account; blank cells leave it as it is. Opening balances apply to new parties only and are dated at the cut-off.</div>
        <div class="pills" id="pt"><button class="${ptSub === "customer" ? "on" : ""}" data-t="customer">Customers</button><button class="${ptSub === "supplier" ? "on" : ""}" data-t="supplier">Suppliers</button>
        </div>
        <div id="ptb2"></div>
      </div>`),
  );
  const draw = () => {
    const list = bizRows(appData.parties).filter((p) => p.type === ptSub || p.type === "both");
    document.getElementById("ptb2").innerHTML = list.length
      ? `<div class="tablewrap">
          <table>
            <thead>
              <tr><th>Name</th><th>Business</th><th>Phone</th><th class="n">Balance</th><th></th>
              </tr>
            </thead>
            <tbody>${list
              .map(
                (
                  p,
                ) => `<tr${p.active ? "" : ' class="muted"'}><td>${escapeHtml(p.name)}${p.active ? "" : ' <span class="chip">inactive</span>'}</td><td class="muted">${escapeHtml(bizName(p.business))}</td><td class="muted">${escapeHtml(p.phone || "")}</td><td class="n">${p.balance > 0 ? `<span class="chip ${ptSub === "customer" ? "warn" : "danger"}">${formatNumber(p.balance)}</span>` : p.balance < 0 ? formatNumber(p.balance) + ' <span class="chip warn">advance</span>' : '<span class="chip ok">0</span>'}</td><td class="u-nowrap"><button class="link" onclick="partyLedgerModal(${p.id})">statement</button> <button class="link" onclick="payParty(${p.id})">payment</button> <button class="link" onclick="editParty(${p.id})">edit</button> <button class="link" onclick="profileModal(${p.id})">profile</button>${p.type !== "supplier" && p.balance > 0 ? ` <button class="link" title="Ready reminder message" onclick="reminderModal('balance',${p.id})">${icon("chat-dots")}</button>` : ""}</td>
        </tr>`,
              )
              .join("")}</tbody>
          </table>
        </div>`
      : '<div class="empty">None</div>';
  };
  document.querySelectorAll("#pt button").forEach(
    (b) =>
      (b.onclick = () => {
        ptSub = b.dataset.t;
        document.querySelectorAll("#pt button").forEach((x) => x.classList.remove("on"));
        b.classList.add("on");
        draw();
      }),
  );
  draw();
};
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
function editParty(id) {
  const p = id
    ? party(id)
    : { id: "", type: ptSub, name: "", phone: "", business: bizF || "pets_medic", active: true };
  openModal(`<h3>${id ? "Edit" : "New"} party</h3>
    <div class="row">
      <div class="fld"><label>Name</label><input id="ptn" value="${escapeHtml(p.name)}"></div>
      <div class="fld sm"><label>Type</label><select id="ptt" ${id ? "disabled" : ""}><option value="customer" ${p.type === "customer" ? "selected" : ""}>Customer</option><option value="supplier" ${p.type === "supplier" ? "selected" : ""}>Supplier</option></select>
      </div>
    </div>
    <div class="row u-mt6">
      <div class="fld"><label>Phone</label><input id="ptp" value="${escapeHtml(p.phone || "")}"></div>
      <div class="fld"><label>Business</label><select id="ptbz" ${id ? "disabled" : ""}>${Object.entries(
        appData.meta.businessNames,
      )
        .map(
          ([k, n]) =>
            `<option value="${k}" ${k === p.business ? "selected" : ""}>${escapeHtml(n)}</option>`,
        )
        .join("")}</select>
      </div>${id ? "" : `<div class="fld sm"><label>Opening balance</label><input id="ptob" type="number" value="0" title="Customer: what they owe us. Supplier: what we owe them. Negative = advance."></div>`}
    </div>
  ${
    id
      ? `<div class="muted u-fs11 u-mt6">Balance ${formatNumber(p.balance)} comes from the ledger — correct it with a payment or a reversal, not here.</div>
    <div class="row u-mt6"><label class="flex u-fs12"><input type="checkbox" id="pta" ${p.active ? "checked" : ""} class="u-w-auto"> active</label>
    </div>`
      : ""
  }
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveParty(${id || 0})">Save</button>
      </div>
    </div>`);
}
async function saveParty(id) {
  const g = (x) => document.getElementById(x);
  const name = g("ptn").value.trim();
  if (!name) {
    toast("Name required");
    return;
  }
  const type = g("ptt").value,
    business = g("ptbz").value;
  if (!id) {
    const dup = appData.parties.find(
      (p) => p.name.trim().toLowerCase() === name.toLowerCase() && p.business === business,
    );
    if (dup && !(await askConfirm(`"${dup.name}" already exists. Add a duplicate?`))) return;
  }
  const payload = {
    id: id || undefined,
    name,
    type,
    phone: g("ptp").value.trim(),
    business,
    active: id ? g("pta").checked : true,
    opening: id ? 0 : +g("ptob").value || 0,
  };
  if (await call("saveParty", payload)) {
    closeModal();
    toast("✓ Saved");
    await refresh();
    render();
  }
}
function payParty(id) {
  const p = party(id);
  const dir = p.type === "supplier" ? "out" : "in";
  openModal(
    `<h3>Payment — ${escapeHtml(p.name)}</h3>
      <p class="muted">Balance: ${formatNumber(p.balance)}</p>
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
