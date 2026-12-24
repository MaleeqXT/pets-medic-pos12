"use strict";
/* Owner side: Products helpers that follow the data instead of fixed lists.
   - pickBox: a dropdown of the values already in use, ending with "+ Add new…"
   - the list's filters and sorting
   - the owner's own fields (Size, Flavour, Barcode…): src/db/productfields.js */

/* ---- dropdown with "Add new" ---- */
const sameText = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Every different value of one product detail, in this business, A to Z. */
function productValues(key) {
  const seen = new Map();
  for (const p of bizRows(appData.products)) {
    const v = String(p[key] || "").trim();
    if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
/** Suppliers to choose from: the accounts of one business, then names already on its products. */
function supplierNames(business) {
  const names = [
    ...appData.parties
      .filter((p) => p.business === business && p.type !== "customer" && p.active !== false)
      .map((p) => p.name),
    ...appData.products.filter((p) => p.business === business && p.supplier).map((p) => p.supplier),
  ];
  return names
    .filter((n, i) => names.findIndex((x) => sameText(x, n)) === i)
    .sort((a, b) => a.localeCompare(b));
}
// The value is always in the input #id; the dropdown fills it, "+ Add new…" shows it for typing.
function pickBox(id, label, value, choices, { blank = true, onchange = "", show = (c) => c } = {}) {
  const list = value && !choices.some((c) => sameText(c, value)) ? [value, ...choices] : choices;
  return `<div class="fld"><label for="${id}_s">${escapeHtml(label)}</label>
      <select id="${id}_s" onchange="pickBoxChanged('${id}');${onchange}">
        ${blank ? '<option value="">None</option>' : ""}
        ${list.map((c) => `<option value="${escapeHtml(c)}" ${value && sameText(c, value) ? "selected" : ""}>${escapeHtml(show(c))}</option>`).join("")}
        <option value="+new">+ Add new…</option>
      </select>
      <input id="${id}" class="u-mt4 picknew" maxlength="80" value="${escapeHtml(value || "")}" placeholder="New ${escapeHtml(label.toLowerCase())}" oninput="${onchange}" hidden></div>`;
}
function pickBoxChanged(id) {
  const select = document.getElementById(id + "_s"),
    input = document.getElementById(id);
  const adding = select.value === "+new";
  input.hidden = !adding;
  input.value = adding ? "" : select.value;
  if (adding) input.focus();
}
// What was typed as new may already be on the list in other capitals: use that one.
function pickedValue(id, choices) {
  const v = document.getElementById(id).value.trim();
  return choices.find((c) => sameText(c, v)) || v;
}

/* ---- the list: columns, filters, sorting ---- */
const prFilter = { q: "" }; // q, category, supplier, unit, stock, and "x:<key>" for own list fields
const prSort = { key: "name", dir: 1 };
// a shower has no cost: its share of profit is the Shower markup from Settings
const productMargin = (p) =>
  p.isShower
    ? appData.settings.showerMarkup
    : p.avgCost > 0
      ? ((p.retail - p.avgCost) / p.avgCost) * 100
      : null;
const ownValue = (f, p) => {
  const v = (p.extra || {})[f.key];
  if (v == null) return "";
  return f.type === "date" ? formatDate(v) : f.type === "number" ? formatQty(v) : String(v);
};
// [key, heading, value to sort by, cell text (safe HTML), is a number]
function productColumns(all) {
  const has = (key) => all.some((p) => p[key]);
  return [
    ["name", "Name", (p) => p.name, null],
    ["code", "Code", (p) => p.code, (p) => escapeHtml(p.code)],
    has("category") && ["category", "Category", (p) => p.category, (p) => escapeHtml(p.category)],
    has("supplier") && ["supplier", "Supplier", (p) => p.supplier, (p) => escapeHtml(p.supplier)],
    ["unit", "Unit", (p) => p.unit, (p) => escapeHtml(p.unit || "")],
    ...appData.productFields
      .filter((f) => f.show)
      .map((f) => [
        "x:" + f.key,
        f.name,
        (p) => (p.extra || {})[f.key] ?? "",
        (p) => escapeHtml(ownValue(f, p)),
        f.type === "number",
      ]),
    [
      "stock",
      "Stock",
      (p) => (p.isService ? null : p.qty),
      (p) => (p.isService ? "—" : formatQty(p.qty)),
      true,
    ],
    ["cost", "Cost", (p) => p.avgCost, (p) => formatNumber(p.avgCost), true],
    ["price", "Price", (p) => p.retail, (p) => formatNumber(p.retail), true],
    [
      "margin",
      "Margin",
      productMargin,
      (p) => {
        const m = productMargin(p);
        return m == null ? "—" : `<span class="${m < 0 ? "neg" : ""}">${m.toFixed(0)}%</span>`;
      },
      true,
    ],
  ].filter(Boolean);
}
const STOCK_FILTERS = {
  in: ["In stock", (p) => p.qty > 0],
  low: ["Low stock", (p) => p.qty > 0 && p.qty <= lowOf(p)],
  out: ["Out of stock", (p) => p.qty <= 0],
};
function productFilters(all) {
  const boxes = [
    ["category", "All categories", productValues("category")],
    ["supplier", "All suppliers", productValues("supplier")],
    ["unit", "All units", productValues("unit")],
    ...appData.productFields
      .filter((f) => f.type === "list")
      .map((f) => ["x:" + f.key, `${f.name}: all`, f.options]),
  ].filter(([key, , values]) => {
    // a value that is gone (or belongs to the other business) must not keep hiding products
    if (prFilter[key] && !values.includes(prFilter[key])) delete prFilter[key];
    return values.length;
  });
  const select = (key, first, options) =>
    `<select data-f="${escapeHtml(key)}" aria-label="${escapeHtml(first)}" onchange="productFilterChanged(this)"><option value="">${escapeHtml(first)}</option>${options.map(([v, l]) => `<option value="${escapeHtml(v)}" ${prFilter[key] === v ? "selected" : ""}>${escapeHtml(l)}</option>`).join("")}</select>`;
  return `<div class="prfilters" id="prfilters">
      <input id="ps" type="search" placeholder="Search name, code, category…" value="${escapeHtml(prFilter.q)}" oninput="prFilter.q=this.value;drawProducts()">
      ${boxes
        .map(([key, first, values]) =>
          select(
            key,
            first,
            values.map((v) => [v, v]),
          ),
        )
        .join("")}
      ${select(
        "stock",
        "Any stock",
        Object.entries(STOCK_FILTERS).map(([k, [l]]) => [k, l]),
      )}
      <select class="prsortbox" aria-label="Sort by" onchange="sortProducts(this.value)">${productColumns(
        all,
      )
        .map(
          ([key, label]) =>
            `<option value="${escapeHtml(key)}" ${prSort.key === key ? "selected" : ""}>Sort: ${escapeHtml(label)}</option>`,
        )
        .join("")}</select>
      <button type="button" class="btn sm sec" id="prclear" onclick="clearProductFilters()">${icon("x-lg")} Clear</button>
    </div>`;
}
function productFilterChanged(select) {
  prFilter[select.dataset.f] = select.value;
  drawProducts();
}
function clearProductFilters() {
  for (const key of Object.keys(prFilter)) delete prFilter[key];
  prFilter.q = "";
  render();
}
function sortProducts(key) {
  prSort.dir = prSort.key === key ? -prSort.dir : 1;
  prSort.key = key;
  drawProducts();
}
/** The products to show, filtered and sorted. */
function shownProducts(all, columns) {
  const q = prFilter.q.trim().toLowerCase();
  const keep = (p) =>
    !!p.active !== prRemoved &&
    (!q ||
      [p.name, p.code, p.company, p.supplier, p.category, ...Object.values(p.extra || {})]
        .join(" ")
        .toLowerCase()
        .includes(q)) &&
    ["category", "supplier", "unit"].every(
      (k) => !prFilter[k] || sameText(p[k] || "", prFilter[k]),
    ) &&
    (!prFilter.stock || (!p.isService && STOCK_FILTERS[prFilter.stock][1](p))) &&
    appData.productFields.every(
      (f) => !prFilter["x:" + f.key] || (p.extra || {})[f.key] === prFilter["x:" + f.key],
    );
  const value = (columns.find((c) => c[0] === prSort.key) || columns[0])[2];
  const empty = (v) => v == null || v === "";
  return all.filter(keep).sort((a, b) => {
    const x = value(a),
      y = value(b);
    if (empty(x) || empty(y)) return empty(x) - empty(y); // blanks last, both ways
    const order =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), undefined, { numeric: true });
    return order * prSort.dir;
  });
}

/* ---- own fields on the product form ---- */
function ownFieldBoxes(p) {
  return appData.productFields
    .map((f, i) => {
      const v = (p.extra || {})[f.key] ?? "";
      const id = `own_${i}`;
      const label = `<label for="${id}">${escapeHtml(f.name)}</label>`;
      if (f.type === "list") {
        const list = v && !f.options.includes(v) ? [v, ...f.options] : f.options;
        return `<div class="fld">${label}<select id="${id}"><option value=""></option>${list.map((o) => `<option ${o === v ? "selected" : ""}>${escapeHtml(o)}</option>`).join("")}</select></div>`;
      }
      return `<div class="fld">${label}<input id="${id}" type="${f.type}" ${f.type === "number" ? 'step="any"' : ""} maxlength="200" value="${escapeHtml(v)}"></div>`;
    })
    .join("");
}
const ownFieldValues = () =>
  Object.fromEntries(
    appData.productFields.map((f, i) => [f.key, document.getElementById(`own_${i}`)?.value ?? ""]),
  );

/* ---- own fields: the page that makes them ---- */
const FIELD_TYPES = { text: "Text", number: "Number", date: "Date", list: "List of choices" };
function productFieldsView(v) {
  const row = (f, i) => `<tr>
      <td class="b">${escapeHtml(f.name)}</td>
      <td data-l="Kind">${FIELD_TYPES[f.type]}</td>
      <td data-l="Choices" class="muted">${escapeHtml(f.options.join(", "))}</td>
      <td data-l="In the list">${f.show ? "Yes" : "No"}</td>
      <td data-l="Filled in">${bizRows(appData.products).filter((p) => (p.extra || {})[f.key] != null).length}</td>
      <td><div class="umacts">
        <button type="button" class="btn sm sec umedit" onclick="editProductField(${i})">${icon("pencil")} Edit</button>
        <button type="button" class="btn sm sec umdel" onclick="deleteProductField(${i})">${icon("trash3")} Delete</button>
      </div></td>
    </tr>`;
  v.appendChild(
    makeElement(`<div class="card">
        <div class="sb"><h3 class="u-m0">Own fields (${appData.productFields.length})</h3><button class="btn sm" id="pfadd" onclick="editProductField()">${icon("plus-lg")} Add field</button></div>
        <p class="muted u-m-6-0 help">Anything else you want to keep about a product, such as Size, Flavour or Barcode. A field appears on the product form, in the list and in the Excel template, for both businesses.</p>
        ${
          appData.productFields.length
            ? `<div class="tablewrap"><table class="umtable" id="pftable">
                <thead><tr><th>Field</th><th>Kind</th><th>Choices</th><th>In the list</th><th>Filled in</th><th></th></tr></thead>
                <tbody>${appData.productFields.map(row).join("")}</tbody>
              </table></div>`
            : '<div class="empty">No own fields yet. Use Add field.</div>'
        }
      </div>`),
  );
}
function editProductField(i) {
  const f = i == null ? null : appData.productFields[i];
  openModal(`<h3>${f ? "Edit field" : "Add field"}</h3>
    <form id="pfform" onsubmit="saveProductField(event, ${f ? i : -1})">
      <div class="row">
        <div class="fld"><label for="pf_name">Field name</label><input id="pf_name" maxlength="40" value="${escapeHtml(f?.name || "")}" placeholder="e.g. Size" required></div>
        <div class="fld"><label for="pf_type">Kind</label><select id="pf_type" onchange="fieldTypeChanged()">${Object.entries(
          FIELD_TYPES,
        )
          .map(([k, l]) => `<option value="${k}" ${f?.type === k ? "selected" : ""}>${l}</option>`)
          .join("")}</select></div>
      </div>
      <div class="fld u-mt6" id="pf_optbox"><label for="pf_options">Choices, one on each line</label><textarea id="pf_options" rows="5" placeholder="Small&#10;Medium&#10;Large">${escapeHtml((f?.options || []).join("\n"))}</textarea></div>
      <label class="flex u-fs12 u-mt8"><input type="checkbox" id="pf_show" class="u-w-auto" ${!f || f.show ? "checked" : ""}> Show as a column in the product list</label>
      <div class="sb u-mt12"><span></span><div class="flex"><button type="button" class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" type="submit">${f ? "Update" : "Add field"}</button></div></div>
    </form>`);
  fieldTypeChanged();
  setTimeout(() => document.getElementById("pf_name")?.focus(), 50);
}
function fieldTypeChanged() {
  document.getElementById("pf_optbox").hidden = document.getElementById("pf_type").value !== "list";
}
async function saveProductField(event, i) {
  event.preventDefault();
  const g = (id) => document.getElementById(id);
  const saved = await call("saveProductField", {
    key: appData.productFields[i]?.key,
    name: g("pf_name").value,
    type: g("pf_type").value,
    options: g("pf_options").value.split("\n"),
    show: g("pf_show").checked,
  });
  if (!saved) return;
  closeModal();
  toast(`✓ Saved: ${saved.name}`);
  await refresh();
  render();
}
async function deleteProductField(i) {
  const f = appData.productFields[i];
  const sure = await askConfirm(
    `Delete the field ${f.name}?\n\nIt leaves the form, the list and the Excel template. What was filled in is kept, and shows again if you add a field with the same name.`,
    { title: "Delete field", ok: "Delete" },
  );
  if (!sure || !(await call("deleteProductField", f.key))) return;
  toast(`✓ Deleted: ${f.name}`);
  await refresh();
  render();
}
