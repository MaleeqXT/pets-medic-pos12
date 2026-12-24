"use strict";
/* Credit customers at the foot of the reports (owner, 2026-12-22): everyone who owes, the oldest
   unpaid bill first, coloured by the days passed, with the payments received since that bill.
   Used by Day-end, the Business report, the counter's day summary and the Period report: on
   screen, in the PDF and in the Excel. Figures: src/db/creditcustomers.js. */

// [days up to, label, colour]
const CREDIT_BANDS = [
  [30, "0–30 days", "#157347"],
  [60, "31–60 days", "#a16207"],
  [90, "61–90 days", "#c2410c"],
  [Infinity, "Over 90 days", "#b42318"],
];
const creditBand = (days) => CREDIT_BANDS.find(([upTo]) => days <= upTo);
const creditTotal = (rows) => rows.reduce((t, x) => t + x.balance, 0);
const CREDIT_PAYMENTS = 5; // the latest ones by name; earlier ones as one line with their sum

// Self-contained, because documents are drawn outside the app's own styles.
const CREDIT_CSS = `
  .cl-bands { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 8px; }
  .cl-bands span, .cl-bands button { border: 1px solid currentColor; border-radius: 6px; padding: 3px 9px; font-size: 11.5px; font-weight: 600; }
  .cl-bands button { background: #fff; font-family: inherit; cursor: pointer; }
  .cl-t td { vertical-align: top; }
  .cl-t .cl-days { font-weight: 700; white-space: nowrap; }
  .cl-t .cl-sub { display: block; color: #6b6f76; font-size: 11px; font-weight: 400; }
  .cl-t .cl-pay { font-size: 11.5px; font-variant-numeric: tabular-nums; }
  .cl-t .cl-pay div { white-space: nowrap; }
  /* a document on a phone: one card per customer (pages have their own cards, responsive.css) */
  @media screen and (max-width: 600px) {
    .doc .cl-t, .doc .cl-t tbody { display: block; }
    .doc .cl-t thead { display: none; }
    .doc .cl-t tr { display: flex; flex-wrap: wrap; border-bottom: 1px solid #d9dcd9; padding: 6px 0; }
    .doc .cl-t td { border: 0; flex: 1 1 50%; padding: 2px 8px; }
    .doc .cl-t td:nth-child(1) { flex-basis: 66%; order: 1; }
    .doc .cl-t td:nth-child(5) { flex-basis: 34%; order: 2; }
    .doc .cl-t td:nth-child(2) { order: 3; }
    .doc .cl-t td:nth-child(3) { order: 4; }
    .doc .cl-t td:nth-child(4) { flex-basis: 100%; order: 5; }
    .doc .cl-t td:empty { display: none; }
  }`;

const creditPaymentText = (p) =>
  [
    formatDate(p.date),
    p.amount ? `${p.method} ${formatNumber(p.amount)}` : "",
    p.discount ? `discount ${formatNumber(p.discount)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

/** The payments since the oldest unpaid bill, as lines, newest first. */
function creditPaymentLines(x) {
  if (!x.payments.length)
    return [
      x.lastPaid ? `No payment since. Last paid ${formatDate(x.lastPaid)}` : "No payment yet",
    ];
  const newest = [...x.payments].reverse();
  const older = newest.slice(CREDIT_PAYMENTS);
  return [
    ...newest.slice(0, CREDIT_PAYMENTS).map(creditPaymentText),
    ...(older.length
      ? [`+ ${older.length} earlier · ${formatNumber(older.reduce((t, p) => t + p.amount, 0))}`]
      : []),
  ];
}

// Retail Plus filled a missing number with one digit (920000000000): that is no phone number.
const creditPhone = (x) => (/^(92)?(\d)\2{8,}$/.test(x.phone || "") ? "" : x.phone || "");

/** Reads the list. everyBranch: this PC and every branch the person sees (admin reports). */
async function loadCredit(asOf, everyBranch = false, business = null) {
  const ask = (b) => call("creditCustomers", { business: b, asOf, everyBranch });
  // a page that follows the drop-down: its businesses, and only the branch chosen
  const page = everyBranch && !business && followsScope();
  const parts = await Promise.all(
    page && !bizF ? BOTH.map(ask) : [ask(business || shownBusiness())],
  );
  if (!parts.every((r) => r && Array.isArray(r.rows))) return null;
  const rows = parts.flatMap((r, i) =>
    parts.length > 1 ? r.rows.map((x) => ({ ...x, business: BOTH[i] })) : r.rows,
  );
  return { ...parts[0], rows: page ? rows.filter((x) => inScope(x.src)) : rows };
}

/** The list as HTML, for a page or a document. credit.note says which days or name were picked.
 *  panel (creditpanel.js): all = everyone, for the groups, which are buttons there; ledger = a
 *  name opens that customer's ledger. */
function creditHtml(credit, panel) {
  if (!credit) return "";
  const { rows, asOf, note } = credit;
  const everyone = panel?.all || rows;
  const many = new Set(everyone.map((x) => (x.business || "") + x.src)).size > 1;
  const bands = [...CREDIT_BANDS]
    .map(([upTo, label, colour], i) => {
      const mine = everyone.filter((x) => creditBand(x.days)[1] === label);
      const text = `${label}: ${mine.length} · ${money(creditTotal(mine))}`;
      if (!mine.length) return "";
      if (!panel) return `<span style="color:${colour}">${text}</span>`;
      const from = i ? CREDIT_BANDS[i - 1][0] + 1 : 0;
      return `<button type="button" class="cl-band" style="color:${colour}" title="Show only these" onclick="cpBand('${from}','${upTo === Infinity ? "" : upTo}')">${text}</button>`;
    })
    .reverse()
    .join("");
  const who = (x) =>
    panel?.ledger
      ? `<button type="button" class="link agname" title="Open the ledger" onclick="accountLedger('${escapeHtml(x.src)}',${+x.id},'','${asOf}')">${escapeHtml(x.name)}</button>`
      : `<b>${escapeHtml(x.name)}</b>`;
  const line = (x) => {
    const colour = creditBand(x.days)[2];
    return `<tr>
      <td style="border-left:4px solid ${colour};padding-left:8px">${who(x)}<span class="cl-sub">${[many ? x.branch : "", creditPhone(x)].filter(Boolean).map(escapeHtml).join(" · ")}</span></td>
      <td>${escapeHtml(formatDate(x.since))}</td>
      <td class="n cl-days" style="color:${colour}">${x.days} ${x.days === 1 ? "day" : "days"}</td>
      <td class="cl-pay">${creditPaymentLines(x)
        .map((t) => `<div>${escapeHtml(t)}</div>`)
        .join("")}</td>
      <td class="n cl-days" style="color:${colour}">${formatNumber(x.balance)}</td>
    </tr>`;
  };
  return `<style>${CREDIT_CSS}</style>
    <h4>Credit customers, oldest first (${escapeHtml(formatDate(asOf))})${note ? `: ${escapeHtml(note)}` : ""}</h4>
    ${bands ? `<div class="cl-bands">${bands}</div>` : ""}
    ${
      rows.length
        ? `<table class="cl-t">
      <thead><tr><th>Customer</th><th>Unpaid since</th><th class="n">Days passed</th><th>Payments received since</th><th class="n">Balance</th></tr></thead>
      <tbody>${rows.map(line).join("")}
        <tr class="tot b"><td>Total: ${rows.length} customers</td><td></td><td></td><td></td><td class="n">${formatNumber(creditTotal(rows))}</td></tr>
      </tbody>
    </table>`
        : `<p class="muted">${note ? "No customer for this choice." : "No customer owes anything."}</p>`
    }`;
}

const CREDIT_TOP = 20;
/** The biggest balances, for a report: what each owes, since when, last bill and last payment.
 *  Everyone, with every payment, is in the Accounts / Customers lists (owner, 2026-12-23). */
function creditTop(credit) {
  const rows = [...credit.rows].sort((a, b) => b.balance - a.balance || b.days - a.days);
  const top = rows.slice(0, CREDIT_TOP),
    rest = rows.slice(CREDIT_TOP);
  return {
    top,
    many: new Set(rows.map((x) => (x.business || "") + x.src)).size > 1,
    title: `Credit customers${rest.length ? `, top ${CREDIT_TOP}` : ""} (${formatDate(credit.asOf)})`,
    // [label, amount] rows under the table
    foot: [
      ...(rest.length ? [[`${rest.length} more customers`, creditTotal(rest)]] : []),
      [`Total: ${rows.length} ${rows.length === 1 ? "customer" : "customers"}`, creditTotal(rows)],
    ],
  };
}
const creditDays = (x) => `${x.days} ${x.days === 1 ? "day" : "days"}`;
const creditLastBill = (x) =>
  x.lastBill ? `${formatDate(x.lastBill.date)} · ${formatNumber(x.lastBill.amount)}` : "–";
const creditLastPaid = (x) => (x.lastPayment ? creditPaymentText(x.lastPayment) : "Never paid");
function creditTopHtml(credit) {
  const { top, many, title, foot } = creditTop(credit);
  if (!top.length)
    return `<h4>${escapeHtml(title)}</h4><p class="muted">No customer owes anything.</p>`;
  const bands = [...CREDIT_BANDS]
    .reverse()
    .map(([, label, colour]) => {
      const mine = credit.rows.filter((x) => creditBand(x.days)[1] === label);
      return mine.length
        ? `<span style="color:${colour}">${label}: ${mine.length} · ${money(creditTotal(mine))}</span>`
        : "";
    })
    .join("");
  return `<style>${CREDIT_CSS}</style>
    <h4>${escapeHtml(title)}</h4>
    <div class="cl-bands">${bands}</div>
    <table class="cl-t">
      <thead><tr><th>Customer</th><th>Unpaid since</th><th>Last bill</th><th>Last payment</th><th class="n">Owes</th></tr></thead>
      <tbody>${top
        .map((x) => {
          const colour = creditBand(x.days)[2];
          return `<tr>
            <td style="border-left:4px solid ${colour};padding-left:8px"><b>${escapeHtml(x.name)}</b><span class="cl-sub">${[many ? x.branch : "", creditPhone(x)].filter(Boolean).map(escapeHtml).join(" · ")}</span></td>
            <td>${escapeHtml(formatDate(x.since))}<span class="cl-sub" style="color:${colour};font-weight:700">${creditDays(x)}</span></td>
            <td>${escapeHtml(creditLastBill(x))}</td>
            <td>${escapeHtml(creditLastPaid(x))}</td>
            <td class="n cl-days" style="color:${colour}">${formatNumber(x.balance)}</td>
          </tr>`;
        })
        .join("")}
        ${foot.map(([l, v], i) => `<tr class="${i === foot.length - 1 ? "tot b" : "muted"}"><td>${escapeHtml(l)}</td><td></td><td></td><td></td><td class="n">${formatNumber(v)}</td></tr>`).join("")}
      </tbody>
    </table>`;
}

/** The list as an Excel sheet for XLSX_STYLED.build: the customers, then every payment. */
function creditSheet(credit) {
  const { rows, asOf } = credit;
  return {
    name: "Credit customers",
    title: "Credit customers, oldest first",
    subtitle: `${shownName()} · as on ${formatDate(asOf)}${credit.note ? ` · ${credit.note}` : ""}`,
    landscape: true,
    blocks: [
      {
        cols: [
          { h: "Customer", w: 30 },
          { h: "Phone", w: 15 },
          { h: "Branch", w: 17 },
          { h: "Unpaid since", w: 13, t: "date" },
          { h: "Days passed", w: 12, t: "int" },
          { h: "Pending", w: 14 },
          { h: "Payments since", w: 14, t: "int" },
          { h: "Received since", w: 15, t: "money" },
          { h: "Last bill", w: 12, t: "date" },
          { h: "Last bill (Rs)", w: 13, t: "money" },
          { h: "Last paid", w: 12, t: "date" },
          { h: "Last paid (Rs)", w: 13, t: "money" },
          { h: "Balance (Rs)", w: 15, t: "money" },
        ],
        rows: rows.map((x) => ({
          v: [
            x.name,
            creditPhone(x),
            x.branch || "",
            x.since,
            x.days,
            creditBand(x.days)[1],
            x.payments.length,
            x.received,
            x.lastBill?.date || "",
            x.lastBill?.amount ?? "",
            x.lastPaid,
            x.lastPayment?.amount ?? "",
            x.balance,
          ],
          red: x.days > 90,
        })),
        total: ["Total", "", "", "", "", "", "", "", "", "", "", "", creditTotal(rows)],
      },
      {
        heading: "Payments received since the oldest unpaid bill",
        cols: [
          { h: "Customer", w: 30 },
          { h: "Date", w: 15, t: "date" },
          { h: "Method", w: 17 },
          { h: "Amount (Rs)", w: 13, t: "money" },
          { h: "Discount (Rs)", w: 12, t: "money" },
        ],
        rows: rows.flatMap((x) =>
          x.payments.map((p) => [x.name, p.date, p.method, p.amount, p.discount]),
        ),
        note: rows.some((x) => x.payments.length) ? "" : "No payments.",
      },
    ],
  };
}

/** Adds the biggest balances to a jsPDF report that ends at height y. */
function creditPdf(doc, credit, y) {
  if (!credit || !credit.rows.length) return;
  const { top, many, title, foot } = creditTop(credit);
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  pdfTable(doc, {
    y: pdfSection(doc, y, title),
    head: ["Customer", "Unpaid since", "Last bill", "Last payment", "Owes"],
    body: [
      ...top.map((x) => [
        [x.name, many ? x.branch : "", creditPhone(x)].filter(Boolean).join("\n"),
        `${formatDate(x.since)}\n${creditDays(x)}`,
        creditLastBill(x),
        creditLastPaid(x),
        formatNumber(x.balance),
      ]),
      ...foot.map(([l, v]) => [l, "", "", "", formatNumber(v)]),
    ],
    right: [4],
    total: true,
    didParseCell: (d) => {
      const x = top[d.row.index];
      if (!x || (d.column.index !== 1 && d.column.index !== 4)) return;
      d.cell.styles.textColor = rgb(creditBand(x.days)[2]);
      d.cell.styles.fontStyle = "bold";
    },
  });
}
