/* Products across branches, month summary (owner 2026-12-10): high runners, low runners, not sold,
   stopped, falling, and stock stuck at a branch that does not sell it while another does.
   From db:groupProducts (this PC + the newest file of every other branch, read-only).
   Shown on the Pets Medic group page (follows its period switch) and under Sales & insights →
   Insights (calendar month picker, the business on screen; Khosa Traders = its own PC only). */

let gpList = "high";
let gpMonth = ""; // insights page: yyyy-mm
let gpData = null;

const GP_LISTS = [
  ["high", "High runners", "The items that make 80% of sales value. Never let them run out."],
  [
    "low",
    "Low runners",
    "Sold, but together only the last 5% of sales value. Keep little stock; think twice before reordering.",
  ],
  [
    "notSold",
    "Not sold",
    "In stock, but not one sold in the period at any branch. Stop buying; discount, return to the supplier or move them.",
  ],
  ["stopped", "Stopped", "Sold in the period before, nothing in this period."],
  ["falling", "Falling", "Sales value down 40% or more on the period before."],
  [
    "stuck",
    "Stuck at a branch",
    "In stock at a branch that sold none of it, while another branch sold it. Move it there.",
  ],
  ["all", "All products", "Every product with what each branch sold and holds."],
];

function gpLastMonth() {
  return shiftMonth(today().slice(0, 7), -1);
}

/** host: an element; opts: { from, to, business, title, monthPicker } */
async function productsAcrossCard(host, opts) {
  const seq = renderSeq;
  const request = Symbol();
  host.request = request;
  waitText(
    host,
    `<div class="card"><h3>${icon("boxes")} ${escapeHtml(opts.title)}</h3><div class="empty waiting">Adding up every branch…</div></div>`,
  );
  const r = await call("groupProducts", {
    from: opts.from,
    to: opts.to,
    business: opts.business,
    ...scopeArg(),
  });
  if (!host.isConnected || host.request !== request || seq !== renderSeq) return;
  if (!r) {
    host.textContent = "Could not load the product summary. Refresh to retry.";
    return;
  }
  gpData = r;
  gpDraw(host, opts);
}

function gpDraw(host, opts) {
  const r = gpData;
  const multi = r.branches.length > 1;
  if (!multi && gpList === "stuck") gpList = "high";
  const codes = r.branches.map((b) => b.code);
  const t = r.totals;
  const chg =
    t.prevAmount > 0 ? Math.round(((t.amount - t.prevAmount) / t.prevAmount) * 100) : null;
  const count = (k) => (k === "all" ? r.rows.length : r.lists[k].length);
  const desc = GP_LISTS.find((x) => x[0] === gpList) || GP_LISTS[0];
  const rows = gpList === "all" ? r.rows : r.lists[gpList];
  const changeChip = (c) =>
    c == null
      ? '<span class="muted">new</span>'
      : `<span class="${c >= 0 ? "pos" : "neg"}">${c >= 0 ? "+" : ""}${Math.round(c)}%</span>`;
  const last = (d) => (d ? escapeHtml(formatDate(d)) : '<span class="muted">never</span>');
  const by = (x, k, f = (v) => formatQty(v)) =>
    multi ? codes.map((c) => `<td class="n">${x.by[c] ? f(x.by[c][k]) : "–"}</td>`).join("") : "";
  const byHead = (w) =>
    multi ? codes.map((c) => `<th class="n">${escapeHtml(c)} ${w}</th>`).join("") : "";
  let table;
  if (gpList === "stuck")
    table = `<thead><tr><th>Product</th><th>At</th><th class="n">Stock</th><th class="n">Value Rs</th><th>Last sold there</th><th>Sells at</th></tr></thead><tbody>${rows
      .map(
        (x) =>
          `<tr><td>${escapeHtml(x.name)}</td><td>${escapeHtml(x.atName)}</td><td class="n">${formatQty(x.stock)} <span class="muted">${escapeHtml(x.unit)}</span></td><td class="n">${formatNumber(x.stockValue)}</td><td>${last(x.lastSold)}</td><td>${escapeHtml(x.sellsAt.join(", "))}</td></tr>`,
      )
      .join("")}</tbody>`;
  else if (gpList === "notSold" || gpList === "stopped")
    table = `<thead><tr><th>Product</th><th>Unit</th>${byHead("stock")}<th class="n">Stock</th><th class="n">Value Rs</th><th class="n">Sold before Rs</th><th>Last sold</th></tr></thead><tbody>${rows
      .map(
        (x) =>
          `<tr><td>${escapeHtml(x.name)}</td><td class="muted">${escapeHtml(x.unit)}</td>${by(x, "stock")}<td class="n b">${formatQty(x.stock)}</td><td class="n">${formatNumber(x.stockValue)}</td><td class="n">${x.prevAmount ? formatNumber(x.prevAmount) : "–"}</td><td>${last(x.lastSold)}</td></tr>`,
      )
      .join("")}</tbody>`;
  else
    table = `<thead><tr><th>#</th><th>Product</th><th>Unit</th>${byHead("sold")}<th class="n">Sold</th><th class="n">Sales Rs</th><th class="n">Share</th><th class="n">Margin</th><th class="n">vs before</th><th class="n">Stock</th><th>Last sold</th></tr></thead><tbody>${rows
      .map(
        (x) =>
          `<tr><td class="muted">${x.rank || ""}</td><td>${escapeHtml(x.name)}${x.class === "high" && gpList === "all" ? ' <span class="chip ok">high</span>' : x.class === "low" && gpList === "all" ? ' <span class="chip">low</span>' : x.class === "none" && x.stock > 0 && gpList === "all" ? ' <span class="chip danger">not sold</span>' : ""}</td><td class="muted">${escapeHtml(x.unit)}</td>${by(x, "qty")}<td class="n b">${formatQty(x.qty)}</td><td class="n">${formatNumber(x.amount)}</td><td class="n">${x.share ? x.share.toFixed(1) + "%" : "–"}</td><td class="n">${x.margin == null ? "–" : Math.round(x.margin) + "%"}</td><td class="n">${x.amount > 0 || x.prevAmount > 0 ? changeChip(x.change) : "–"}</td><td class="n">${x.service ? '<span class="muted">service</span>' : formatQty(x.stock)}</td><td>${last(x.lastSold)}</td></tr>`,
      )
      .join("")}</tbody>`;
  const picker = opts.monthPicker
    ? `<div class="fld sm"><label>Month</label><input id="gpm" type="month" value="${gpMonth}" max="${today().slice(0, 7)}"></div>
       ${searchBtn("gpSearch()")}
       <button class="btn sec sm" onclick="gpMonth=gpLastMonth();gpInsightsCard()">Last month</button>
       <button class="btn sec sm" onclick="gpMonth=today().slice(0,7);gpInsightsCard()">This month</button>`
    : "";
  host.innerHTML = `<div class="card" id="gpcard">
      <div class="sb">
        <h3 class="u-m0">${icon("boxes")} ${escapeHtml(opts.title)}</h3>
        <div class="flex" style="gap:6px;align-items:flex-end">${picker}<button class="btn sm sec" id="gpxl" onclick="gpExcel()">${icon("download")} Excel</button><button class="btn sm sec" onclick="gpExcel('pdf')">${icon("filetype-pdf")} PDF</button></div>
      </div>
      <p class="muted" style="font-size:12px;margin:4px 0 8px">${escapeHtml(formatDate(r.from))} – ${escapeHtml(formatDate(r.to))} compared with ${escapeHtml(formatDate(r.prev.from))} – ${escapeHtml(formatDate(r.prev.to))} · ${multi ? "branches: " + escapeHtml(r.branches.map((b) => b.name).join(", ")) : escapeHtml(r.branches[0]?.name || "")} · bills, OPD medicines, returns taken off</p>
      <div class="kpi-row">
        <div class="kpi"><div class="l">Sales of goods</div><div class="v s">${money(t.amount)}</div><div class="muted u-fs11">${chg == null ? "" : (chg >= 0 ? "+" : "") + chg + "% on the period before"}</div></div>
        <div class="kpi"><div class="l">Products sold</div><div class="v s">${t.sold} of ${t.products}</div></div>
        <div class="kpi"><div class="l">High runners</div><div class="v s">${r.lists.high.length}</div><div class="muted u-fs11">make 80% of sales</div></div>
        <div class="kpi ${r.lists.notSold.length ? "w" : ""}"><div class="l">Not sold, in stock</div><div class="v s" id="gpns">${r.lists.notSold.length} · ${money(t.notSoldValue)}</div></div>
      </div>
      <div class="pills" id="gpl">${GP_LISTS.filter(([k]) => multi || k !== "stuck")
        .map(
          ([k, l]) =>
            `<button data-k="${k}" class="${k === gpList ? "on" : ""}">${l} <span class="muted">${count(k)}</span></button>`,
        )
        .join("")}</div>
      <div class="hint u-m-6-0">${escapeHtml(desc[2])}</div>
      ${rows.length ? `<div class="tablewrap" style="max-height:60vh"><table id="gptable">${table}</table></div>` : '<div class="empty">Nothing in this list for the period.</div>'}
    </div>`;
  host.querySelectorAll("#gpl button").forEach(
    (b) =>
      (b.onclick = () => {
        gpList = b.dataset.k;
        gpDraw(host, opts);
      }),
  );
}

// Sales & insights → Insights: a calendar month for the business on screen.
function gpSearch() {
  const box = document.getElementById("gpm");
  if (box.value && box.checkValidity()) gpMonth = box.value;
  else box.value = gpMonth;
  gpInsightsCard();
}
let gpBiz = "pets_medic"; // all businesses: one product list at a time
function gpInsightsCard() {
  const host = document.getElementById("gpbox");
  if (!host) return;
  const business = bizF || gpBiz;
  document
    .querySelectorAll("#gpbiz button")
    .forEach((b) => b.classList.toggle("on", b.dataset.k === business));
  if (!gpMonth) gpMonth = gpLastMonth();
  const to = gpMonth === today().slice(0, 7) ? today() : monthEnd(gpMonth);
  productsAcrossCard(host, {
    from: gpMonth + "-01",
    to,
    business,
    title: `Month summary: products${business === "pets_medic" && !scopeCode() ? " across branches" : ""}`,
    monthPicker: true,
  });
}

/** The workbook: a summary sheet, then one sheet per list and every product. */
function gpWorkbook(r, make = reportExcel) {
  const multi = r.branches.length > 1;
  const codes = r.branches.map((b) => b.code);
  const biz = bizName(r.business);
  const period = `${formatDate(r.from)} – ${formatDate(r.to)}`;
  const made = `made ${formatDate(today())}`;
  const branchCols = (w) => (multi ? codes.map((c) => ({ h: `${c} ${w}`, w: 10, t: "num" })) : []);
  const byVals = (x, k) => (multi ? codes.map((c) => (x.by[c] ? x.by[c][k] : "")) : []);
  const salesCols = [
    { h: "#", w: 5, t: "int" },
    { h: "Product", w: 32 },
    { h: "Unit", w: 7 },
    ...branchCols("sold"),
    { h: "Sold", w: 10, t: "num" },
    { h: "Sales Rs", w: 13, t: "money" },
    { h: "Share %", w: 9, t: "num" },
    { h: "Margin %", w: 9, t: "num" },
    { h: "vs before %", w: 11, t: "num" },
    { h: "Stock", w: 10, t: "num" },
    { h: "Last sold", w: 11, t: "date" },
  ];
  const salesRow = (x) => [
    x.rank || "",
    x.name,
    x.unit,
    ...byVals(x, "qty"),
    x.qty,
    x.amount,
    x.share ?? "",
    x.margin == null ? "" : Math.round(x.margin),
    x.change == null ? "" : Math.round(x.change),
    x.service ? "" : x.stock,
    x.lastSold || "",
  ];
  const stockCols = [
    { h: "Product", w: 32 },
    { h: "Unit", w: 7 },
    ...branchCols("stock"),
    { h: "Stock", w: 10, t: "num" },
    { h: "Value Rs", w: 13, t: "money" },
    { h: "Sold before Rs", w: 13, t: "money" },
    { h: "Last sold", w: 11, t: "date" },
  ];
  const stockRow = (x) => [
    x.name,
    x.unit,
    ...byVals(x, "stock"),
    x.stock,
    x.stockValue,
    x.prevAmount || "",
    x.lastSold || "",
  ];
  const sheet = (name, title, cols, rows, note) => ({
    name,
    title: `${biz} — ${title}`,
    subtitle: `${period} · ${note} · ${made}`,
    landscape: true,
    footer: `${biz} · ${title} · ${period}`,
    blocks: [{ cols, rows: rows.length ? rows : [["Nothing in this list for the period."]] }],
  });
  const t = r.totals;
  const sheets = [
    {
      name: "Summary",
      title: `${biz} — products ${multi ? "across branches" : ""}, ${period}`,
      subtitle: `Compared with ${formatDate(r.prev.from)} – ${formatDate(r.prev.to)} · ${r.branches.map((b) => b.name).join(", ")} · ${made}`,
      footer: `${biz} · products ${period}`,
      blocks: [
        {
          cols: [
            { h: "Figure", w: 40 },
            { h: "Value", w: 18 },
          ],
          rows: [
            ["Sales of goods (Rs)", t.amount],
            ["Same, period before (Rs)", t.prevAmount],
            ["Products sold", `${t.sold} of ${t.products}`],
            ["High runners (80% of sales)", r.lists.high.length],
            ["Low runners (last 5% of sales)", r.lists.low.length],
            ["Not sold, in stock", r.lists.notSold.length],
            ["Value of stock not sold (Rs)", t.notSoldValue],
            ["Stopped selling", r.lists.stopped.length],
            ["Falling 40% or more", r.lists.falling.length],
            ...(multi ? [["Stuck at a branch (another sells it)", r.lists.stuck.length]] : []),
            ["Stock value at the end (Rs)", t.stockValue],
          ],
        },
      ],
    },
    sheet(
      "High runners",
      "high runners",
      salesCols,
      r.lists.high.map(salesRow),
      "the items that make 80% of sales value",
    ),
    sheet(
      "Low runners",
      "low runners",
      salesCols,
      r.lists.low.map(salesRow),
      "the last 5% of sales value",
    ),
    sheet(
      "Not sold",
      "not sold, in stock",
      stockCols,
      r.lists.notSold.map(stockRow),
      "nothing sold at any branch",
    ),
    sheet(
      "Stopped",
      "stopped selling",
      stockCols,
      r.lists.stopped.map(stockRow),
      "sold in the period before, nothing now",
    ),
    sheet("Falling", "falling sales", salesCols, r.lists.falling.map(salesRow), "down 40% or more"),
    ...(multi
      ? [
          sheet(
            "Stuck at a branch",
            "stock stuck at a branch",
            [
              { h: "Product", w: 32 },
              { h: "At", w: 16 },
              { h: "Stock", w: 10, t: "num" },
              { h: "Value Rs", w: 13, t: "money" },
              { h: "Last sold there", w: 13, t: "date" },
              { h: "Sells at", w: 16 },
            ],
            r.lists.stuck.map((x) => [
              x.name,
              x.atName,
              x.stock,
              x.stockValue,
              x.lastSold || "",
              x.sellsAt.join(", "),
            ]),
            "in stock where none sold, while another branch sold it",
          ),
        ]
      : []),
    sheet(
      "All products",
      "all products",
      [...salesCols, ...branchCols("stock")],
      r.rows.map((x) => [...salesRow(x), ...byVals(x, "stock")]),
      "every product",
    ),
  ];
  return make({ sheets, letter: REPORT_HEAD[r.business] });
}

function gpExcel(as = "xlsx") {
  if (!gpData) return;
  const r = gpData;
  saveFile(
    `${safeName(bizName(r.business)).replace(/\s+/g, "_")}_products_${r.from}_to_${r.to}.${as}`,
    gpWorkbook(r, as === "pdf" ? reportPdf : reportExcel),
  );
  toast(as === "pdf" ? "✓ PDF saved" : "✓ Excel saved");
}
