"use strict";
/* Owner report → "What an owner should check" and "Stock" (owner, 2026-12-24). The questions, their
   answers and the rows behind them come from src/db/ownerchecks.js, one set per business: two
   businesses are shown one after the other, never as one figure. */

const CHK_STATUS = {
  act: ["Act now", "exclamation-triangle"],
  look: ["Have a look", "eye"],
  ok: ["Fine", "check-lg"],
  info: ["Not known", "question-lg"],
};
const STOCK_WORDS = {
  in: [
    ["purchase", "Bought"],
    ["branchIn", "From a branch"],
    ["return", "Customer returns"],
    ["countIn", "Count: more found"],
    ["opening", "Opening stock"],
  ],
  out: [
    ["sale", "Sold"],
    ["branchOut", "Sent to a branch"],
    ["lost", "Damaged / expired / lost"],
    ["supplier", "Back to supplier"],
    ["countOut", "Count: less found"],
  ],
};
const CHK_ROWS = 60; // rows drawn under one question; the rest is a click away
let chkShow = ""; // "" = all, or a status

const chkSets = (r) =>
  ["khosa_traders", "pets_medic"]
    .filter((b) => r.checks?.[b] && (orBiz === "both" || orBiz === b))
    .map((b) => [b, r.checks[b]]);
/** A value of a row: a date, a number, or an entry that opens. */
function chkCell(v) {
  if (v && typeof v === "object") return explainLink(xpEntryView(v), escapeHtml(v.no));
  if (typeof v === "number") return `<span class="${v < 0 ? "or-neg" : ""}">${formatQty(v)}</span>`;
  const day = /^(\d{4}-\d{2}-\d{2})( .*)?$/.exec(v);
  return escapeHtml(day ? formatDate(day[1]) + (day[2] || "") : v);
}
function chkTable(head, rows, limit) {
  const right = head.map((_, i) => rows.some((r) => typeof r[i] === "number"));
  return `<div class="or-scroll"><table class="or-t plain"><thead><tr>${head
    .map((h, i) => `<th class="${right[i] ? "n" : ""}">${escapeHtml(h)}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .slice(0, limit)
    .map(
      (r) =>
        `<tr>${r.map((v, i) => `<td class="${right[i] ? "n" : ""}">${chkCell(v)}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`;
}

/* ---- the questions ---- */
function orChecks(r) {
  const box = document.getElementById("orChecks");
  if (!box) return;
  const sets = chkSets(r);
  if (!sets.length)
    return (box.innerHTML = '<div class="or-card or-mut">No entries in these books yet.</div>');
  const count = (k) =>
    sets.reduce((n, [, c]) => n + c.checks.filter((x) => !k || x.status === k).length, 0);
  box.innerHTML = `<div class="or-chips">${[
    ["", "All"],
    ...["act", "look", "ok", "info"].map((k) => [k, CHK_STATUS[k][0]]),
  ]
    .map(
      ([k, l]) =>
        `<button class="or-chip ${chkShow === k ? "on" : ""}" data-k="${k}">${l} (${count(k)})</button>`,
    )
    .join("")}</div>${sets
    .map(([b, c]) => {
      const groups = [...new Set(c.checks.map((x) => x.group))]
        .map((g) => [
          g,
          c.checks.filter((x) => x.group === g && (!chkShow || x.status === chkShow)),
        ])
        .filter(([, list]) => list.length);
      return `${sets.length > 1 ? `<h3 class="chk-biz">${escapeHtml(bizName(b))}</h3>` : ""}
        <div class="chk-grid">${
          groups
            .map(
              ([g, list]) =>
                `<div class="or-card"><h3>${g}</h3>${list
                  .map((x) => {
                    const head = `<span class="chk-dot s-${x.status}" title="${CHK_STATUS[x.status][0]}">${icon(CHK_STATUS[x.status][1])}</span><span class="chk-t"><b>${escapeHtml(x.q)}</b><span>${escapeHtml(x.a)}</span></span>`;
                    return x.rows.length
                      ? `<details class="chk" data-b="${b}" data-k="${x.key}"><summary>${head}<span class="chk-n">${icon("chevron-down")}</span></summary><div class="chk-body"></div></details>`
                      : `<div class="chk"><div class="chk-s">${head}</div></div>`;
                  })
                  .join("")}</div>`,
            )
            .join("") || '<div class="or-mut">Nothing here.</div>'
        }</div>`;
    })
    .join("")}`;
  box.querySelectorAll(".or-chip").forEach(
    (e) =>
      (e.onclick = () => {
        chkShow = e.dataset.k;
        orChecks(r);
      }),
  );
  // the rows are drawn when a question is opened
  box.querySelectorAll("details.chk").forEach(
    (e) =>
      (e.ontoggle = () => {
        const body = e.querySelector(".chk-body");
        if (!e.open || body.childNodes.length) return;
        const x = r.checks[e.dataset.b].checks.find((c) => c.key === e.dataset.k);
        const draw = (n) => {
          body.innerHTML =
            chkTable(x.head, x.rows, n) +
            (x.rows.length > n
              ? `<button class="link u-mt6">Show all ${x.rows.length}</button>`
              : "");
          const more = body.querySelector("button.link.u-mt6");
          if (more) more.onclick = () => draw(Infinity);
        };
        draw(CHK_ROWS);
      }),
  );
}

/* ---- stock: what the count found, what came in and went out ---- */
const chkUnits = (rows, side, key) => {
  const sums = new Map();
  for (const p of rows) {
    const q = key ? p.by[key] : p[side];
    if (q) sums.set(p.unit, (sums.get(p.unit) || 0) + q);
  }
  return (
    [...sums]
      .sort((a, b) => b[1] - a[1])
      .map(([u, q]) => UNITS.say(Math.round(q * 1000) / 1000, u))
      .join(" + ") || "0"
  );
};
function orStockPart(r) {
  const box = document.getElementById("orStock");
  if (!box) return;
  const sets = chkSets(r);
  box.innerHTML =
    sets
      .map(([b, c]) => {
        const { rows, value, worth } = c.stock;
        const found = c.checks.find((x) => x.key === "countdiff");
        const side = (
          dir,
          title,
        ) => `<div class="or-card"><h3>${title}</h3><table class="or-t plain">
            <thead><tr><th>Reason</th><th class="n">Quantity</th><th class="n">Worth at cost (Rs)</th></tr></thead>
            <tbody>${
              STOCK_WORDS[dir]
                .filter(([k]) => rows.some((p) => p.by[k]))
                .map(
                  ([k, l]) =>
                    `<tr><td>${l}</td><td class="n">${escapeHtml(chkUnits(rows, dir, k))}</td><td class="n">${reportNumber(Math.round(value[k] || 0))}</td></tr>`,
                )
                .join("") || `<tr><td colspan="3" class="or-mut">Nothing in this period.</td></tr>`
            }</tbody></table></div>`;
        return `${sets.length > 1 ? `<h3 class="chk-biz">${escapeHtml(bizName(b))}</h3>` : ""}
          <div class="or-card"><h3>What the stock count found</h3><p class="or-lead">${escapeHtml(found.a)}</p>${found.rows.length ? chkTable(found.head, found.rows, Infinity) : ""}</div>
          <div class="or-g2">${side("in", "Came in")}${side("out", "Went out")}</div>
          <div class="or-card"><div class="or-sb"><h3>Every product that moved (${rows.length}) · stock is worth Rs ${reportNumber(Math.round(worth))}${rows.some((p) => p.left < 0) ? " (products below zero count as minus)" : ""}</h3><input placeholder="Find a product" aria-label="Find a product" data-b="${b}"></div>
            <div class="or-scroll"><table class="or-t" id="orStk-${b}"></table></div></div>`;
      })
      .join("") || '<div class="or-card or-mut">No stock entries in these books yet.</div>';
  if (r.stock)
    box.insertAdjacentHTML(
      "afterbegin",
      `<div class="or-card" id="orStockBook">${stockHtml(r.stock)}</div>`,
    );
  const draw = (b, q = "") => {
    const { rows, several } = r.checks[b].stock;
    const list = rows.filter((p) => `${p.code} ${p.name}`.toLowerCase().includes(q.toLowerCase()));
    const kinds = [...STOCK_WORDS.in, ...STOCK_WORDS.out].filter(([k]) =>
      rows.some((p) => p.by[k]),
    );
    const qty = (h, v) => ({
      h,
      n: 1,
      v,
      f: (p) => `<span class="${v(p) < 0 ? "or-neg" : ""}">${v(p) ? formatQty(v(p)) : ""}</span>`,
    });
    orTable(
      `orStk-${b}`,
      [
        { h: "Product", v: (p) => p.name },
        ...(several ? [{ h: "Branch", v: (p) => p.branch }] : []),
        { h: "Unit", v: (p) => p.unit },
        qty("At the start", (p) => p.start),
        ...kinds.map(([k, l]) => qty(l, (p) => p.by[k] || 0)),
        {
          ...qty("Left", (p) => p.left),
          f: (p) => `<b class="${p.left < 0 ? "or-neg" : ""}">${formatQty(p.left)}</b>`,
        },
        { h: "Worth (Rs)", n: 1, v: (p) => p.worth },
      ],
      list,
    );
  };
  for (const [b] of sets) draw(b);
  box
    .querySelectorAll("input[data-b]")
    .forEach((e) => (e.oninput = () => draw(e.dataset.b, e.value.trim())));
}

/* ---- the same in the Excel and PDF of the report ---- */
function orCheckSheets(r, add) {
  const sets = ["khosa_traders", "pets_medic"]
    .filter((b) => r.checks?.[b])
    .map((b) => [b, r.checks[b]]);
  const plain = (v) => {
    if (v && typeof v === "object") return v.no;
    const day = typeof v === "string" && /^(\d{4}-\d{2}-\d{2})( .*)?$/.exec(v);
    return day ? formatDate(day[1]) + (day[2] || "") : v;
  };
  add("Owner checks", [
    ["Business", "About", "Question", "Answer", "Result"],
    ...sets.flatMap(([b, c]) =>
      c.checks.map((x) => [bizName(b), x.group, x.q, x.a, CHK_STATUS[x.status][0]]),
    ),
  ]);
  const of = (key) => sets.map(([b, c]) => [b, c.checks.find((x) => x.key === key)]);
  const sheet = (name, key) => {
    const list = of(key).filter(([, x]) => x?.rows.length);
    if (!list.length) return;
    // one business may have a Branch column the other has not
    const head = [...new Set(list.flatMap(([, x]) => x.head))];
    add(name, [
      ["Business", ...head],
      ...list.flatMap(([b, x]) =>
        x.rows.map((row) => [bizName(b), ...head.map((h) => plain(row[x.head.indexOf(h)] ?? ""))]),
      ),
    ]);
  };
  sheet("Count differences", "countdiff");
  sheet("Deliveries to look at", "delivered");
  sheet("Items with mixed sizes", "mixedunits");
  const kinds = [...STOCK_WORDS.in, ...STOCK_WORDS.out].filter(([k]) =>
    sets.some(([, c]) => c.stock.rows.some((p) => p.by[k])),
  );
  const several = sets.some(([, c]) => c.stock.several);
  add("Stock in and out", [
    [
      "Business",
      ...(several ? ["Branch"] : []),
      "Product",
      "Unit",
      "At the start",
      ...kinds.map((k) => k[1]),
      "Left",
    ],
    ...sets.flatMap(([b, c]) =>
      c.stock.rows.map((p) => [
        bizName(b),
        ...(several ? [p.branch] : []),
        p.name,
        p.unit,
        p.start,
        ...kinds.map(([k]) => p.by[k] || 0),
        p.left,
      ]),
    ),
  ]);
  sheet("Cash not counted", "cashcount");
  sheet("Cash differences", "cashdiff");
  sheet("Below zero stock", "below");
  sheet("Maybe entered twice", "doubles");
  sheet("Entries taken back", "reversed");
  sheet("Supplier paid, no goods", "paidahead");
}
