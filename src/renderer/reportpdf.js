/* Every report as a PDF, in the owner's ledger template (2026-12-23): logo, business name, address
   and phones, a heavy rule, the title in the middle, a dark-headed table with grey rows and a dark
   closing row, the printed time at the foot. The files are locked: they open and print anywhere, but
   a PDF program does not let them be changed. Made on this PC with jsPDF; nothing goes online.
     pdfDownload(...)  one table (every __p button)
     reportPdf(book)   the same sheets as an Excel file from reportExcel(book)
     orPdf()           the Business report (owner-report.js) */

const PDF_DARK = [74, 74, 74],
  PDF_GREY = [230, 230, 230];
const PDF_TOTAL = /^(total|grand total|all branches|closing|net profit)\b/i;
const PDF_BOLD = /^(total|gross profit|net profit)\b/i;

// The PDF's built-in fonts have no minus sign, dashes, dots or arrows: swap them for plain ones.
const pdfText = (v) =>
  typeof v === "string"
    ? v
        .replace(/[−–—]/g, "-")
        .replace(/·/g, "|")
        .replace(/…/g, "...")
        .replace(/▲/g, "+")
        .replace(/▼/g, "-")
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
    : v;

/** A new locked document, or null when the PDF library did not load. */
function pdfNew(landscape) {
  const J = window.jspdf && window.jspdf.jsPDF;
  if (!J) {
    toast("PDF engine not loaded");
    return null;
  }
  return new J({
    orientation: landscape ? "landscape" : "portrait",
    compress: true,
    encryption: {
      userPassword: "",
      ownerPassword: Array.from(crypto.getRandomValues(new Uint32Array(4)), String).join(""),
      userPermissions: ["print", "copy"],
    },
  });
}

/** The heading at the top of the page; returns the height where the table may start. */
function pdfHeading(doc, letter, title, lines = []) {
  const W = doc.internal.pageSize.getWidth();
  doc.addImage("data:image/png;base64," + letter.logo, "PNG", 14, 8, 25, 25, "logo-" + letter.name);
  doc.setTextColor(0);
  doc.setFont("helvetica", "bold").setFontSize(17);
  doc.text(pdfText(letter.name), W / 2, 15, { align: "center" });
  doc.setFont("helvetica", "normal").setFontSize(10);
  letter.lines.forEach((l, i) => doc.text(pdfText(l), W / 2, 21 + i * 4.8, { align: "center" }));
  doc
    .setDrawColor(0)
    .setLineWidth(0.6)
    .line(14, 35, W - 14, 35);
  let y = 42;
  const centred = (text, size, bold, step, colour) => {
    doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size);
    doc.setTextColor(colour);
    for (const l of doc.splitTextToSize(pdfText(String(text)), W - 28)) {
      doc.text(l, W / 2, y, { align: "center" });
      y += step;
    }
  };
  centred(title, 13.5, true, 6, 0);
  for (const l of lines.filter(Boolean)) centred(l, 9, false, 4.3, 70);
  return y;
}

/** A table in the template's look. o: { y, head, body, right: [columns], total: last row is the
 *  closing row, size, … any autoTable option }. Returns the height where it ends. */
function pdfTable(doc, { y, head, body, right = [], total, size = 8, didParseCell, ...rest }) {
  doc.autoTable({
    head: head ? [head.map(pdfText)] : [],
    body: body.map((r) => r.map((v) => (v === "-0" ? "0" : pdfText(v ?? "")))),
    startY: y,
    margin: { left: 14, right: 14, bottom: 15 },
    rowPageBreak: "avoid",
    styles: {
      fontSize: size,
      cellPadding: 1.7,
      textColor: 0,
      lineColor: 255,
      lineWidth: 0.3,
      overflow: "linebreak",
    },
    headStyles: { fillColor: PDF_DARK, textColor: 255, fontStyle: "bold" },
    alternateRowStyles: {},
    ...rest,
    didParseCell: (d) => {
      if (right.includes(d.column.index)) d.cell.styles.halign = "right";
      if (d.section !== "body") return;
      d.cell.styles.fillColor = d.row.index % 2 ? PDF_GREY : 255;
      if (/^-(Rs )?[\d,]/.test(String(d.cell.raw))) d.cell.styles.textColor = [179, 38, 30];
      if (PDF_BOLD.test(String(body[d.row.index][0]))) d.cell.styles.fontStyle = "bold";
      if (didParseCell) didParseCell(d);
      if (total && d.row.index === body.length - 1)
        Object.assign(d.cell.styles, { fillColor: PDF_DARK, textColor: 255, fontStyle: "bold" });
    },
  });
  return doc.lastAutoTable.finalY;
}

/** The name of a table inside a report; starts a new page when little room is left. */
function pdfSection(doc, y, text, note) {
  const W = doc.internal.pageSize.getWidth();
  if (y > doc.internal.pageSize.getHeight() - 45) {
    doc.addPage();
    y = 16;
  }
  doc.setTextColor(0).setFont("helvetica", "bold").setFontSize(11.5);
  doc.text(pdfText(text), 14, y);
  doc.setFont("helvetica", "normal");
  if (!note) return y + 3;
  doc.setTextColor(90).setFontSize(8.5);
  const lines = doc.splitTextToSize(pdfText(note), W - 28);
  doc.text(lines, 14, y + 4.5);
  return y + 3 + lines.length * 4;
}

/** The foot of every page (printed time and page x of y, copyright, business), then the file. */
function pdfFinish(doc, letter) {
  const n = doc.internal.getNumberOfPages();
  const stamp = `${formatDate(today())} ${new Date().toTimeString().slice(0, 5)}`;
  const copyright = `Copyright © ${today().slice(0, 4)} `;
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    const W = doc.internal.pageSize.getWidth(),
      H = doc.internal.pageSize.getHeight();
    doc
      .setDrawColor(0)
      .setLineWidth(0.2)
      .line(14, H - 10, W - 14, H - 10);
    doc.setTextColor(0).setFont("helvetica", "bold").setFontSize(8);
    const bold = doc.getTextWidth(copyright);
    doc.setFont("helvetica", "normal");
    const rest = "All rights reserved.",
      x = (W - bold - doc.getTextWidth(rest)) / 2;
    doc.text(rest, x + bold, H - 6);
    doc.setFont("helvetica", "bold").text(copyright, x, H - 6);
    doc.setFont("helvetica", "normal");
    doc.text(`${stamp} - Page ${i} of ${n}`, 14, H - 6);
    doc.text(pdfText(letter.name), W - 14, H - 6, { align: "right" });
  }
  return doc.output("blob");
}

const pdfNumberColumns = (head, body) =>
  head
    .map((_, i) => i)
    .filter(
      (i) =>
        body.some((r) => r[i] !== "" && r[i] != null) &&
        body.every(
          (r) =>
            r[i] === "" ||
            r[i] == null ||
            typeof r[i] === "number" ||
            /^(-?(Rs )?-?[\d,]+(\.\d+)?%?|—|–|-)$/.test(String(r[i])),
        ),
    );

function pdfDownload(title, head, body, extra, credit, sold, letter = reportHead(), stock) {
  // Wide tables print across the page.
  const doc = pdfNew(head.length > 6);
  if (!doc) return;
  const name = String(title).replace(/_/g, " ");
  const y = soldPdf(doc, sold, pdfHeading(doc, letter, name, [dayMonthYear(extra) || placeName()]));
  const end = pdfTable(doc, {
    y: y + 1,
    head,
    body: body.map((r) => r.map((v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v))),
    right: pdfNumberColumns(head, body),
    total: body.length > 1 && PDF_TOTAL.test(String(body[body.length - 1][0] ?? "")),
    ...(head.length > 12 ? { horizontalPageBreak: true, horizontalPageBreakRepeat: 0 } : {}),
  });
  const below = stockPdf(doc, stock, end + 10);
  if (credit) creditPdf(doc, credit, below);
  saveFile(
    pdfText(title).replace(/[^\w-]+/g, "_") + "_" + today() + ".pdf",
    pdfFinish(doc, letter),
  );
}

/** The sheets of an Excel report (see XLSX_STYLED.build) as one PDF, each sheet on its own page. */
function reportPdf({ sheets, letter = reportHead() }) {
  const doc = pdfNew(sheets[0].landscape);
  if (!doc) return null;
  const show = (v, t) =>
    typeof v === "number"
      ? t === "money"
        ? stNumber(v)
        : t === "plain"
          ? String(v)
          : stNumber(v, 3)
      : /^\d{4}-\d\d-\d\d$/.test(v)
        ? formatDate(v)
        : v;
  sheets.forEach((sh, i) => {
    if (i) doc.addPage("a4", sh.landscape ? "landscape" : "portrait");
    let y = pdfHeading(doc, letter, sh.title || sh.name, [dayMonthYear(sh.subtitle)]) + 1;
    for (const b of sh.blocks) {
      if (b.heading) y = pdfSection(doc, y + 3, b.heading);
      const rows = (b.rows || []).map((r) => (Array.isArray(r) ? r : r.v));
      const red = new Set((b.rows || []).flatMap((r, k) => (r.red ? [k] : [])));
      const body = b.total ? [...rows, b.total] : rows;
      if (body.length)
        y =
          pdfTable(doc, {
            y,
            head: b.noHead ? null : b.cols.map((c) => c.h),
            body: body.map((r) => b.cols.map((c, k) => show(r[k], c.t))),
            right: b.cols.flatMap((c, k) =>
              ["money", "int", "num", "pct"].includes(c.t) ? k : [],
            ),
            total: !!b.total,
            size: b.cols.length > 9 ? 7 : 8,
            didParseCell: (d) => {
              if (red.has(d.row.index)) d.cell.styles.textColor = [179, 38, 30];
            },
            ...(b.cols.length > 14
              ? { horizontalPageBreak: true, horizontalPageBreakRepeat: 0 }
              : {}),
          }) + 6;
      if (b.note) {
        doc.setTextColor(90).setFont("helvetica", "normal").setFontSize(9);
        doc.text(pdfText(b.note), 14, y + 4);
        y += 8;
      }
    }
  });
  return pdfFinish(doc, letter);
}
