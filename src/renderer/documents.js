"use strict";
/* Printed-style documents: customer statement and day summary.
   The same HTML is shown on screen (inside a shadow root, so the app's own styles don't touch
   it) and saved as a PNG picture by the main process (src/main/picture.js) for WhatsApp. */

// Day/month/year, as used in Pakistan: 2026-12-03 → 03/12/2026.
function formatDate(day) {
  return day ? day.slice(0, 10).split("-").reverse().join("/") : "";
}

// The utility classes of styles/utilities.css (u-fs12, u-mt6…), for documents printed or saved
// outside the app window. test/utilities.test.js checks they match the stylesheet.
const DOC_UTILITIES = `
.u-ox {
  overflow-x: auto !important;
}
.u-fs11 {
  font-size: 11px !important;
}
.u-fs12 {
  font-size: 12px !important;
}
.u-m0 {
  margin: 0 !important;
}
.u-mt4 {
  margin-top: 4px !important;
}
.u-mt6 {
  margin-top: 6px !important;
}
.u-mt8 {
  margin-top: 8px !important;
}
.u-mt10 {
  margin-top: 10px !important;
}
.u-mt12 {
  margin-top: 12px !important;
}
.u-mb8 {
  margin-bottom: 8px !important;
}
.u-mb10 {
  margin-bottom: 10px !important;
}
.u-m-0-0-6 {
  margin: 0 0 6px !important;
}
.u-m-0-0-8 {
  margin: 0 0 8px !important;
}
.u-m-6-0 {
  margin: 6px 0 !important;
}
.u-m-6-0-0 {
  margin: 6px 0 0 !important;
}
.u-self-end {
  align-self: flex-end !important;
}
.u-nowrap {
  white-space: nowrap !important;
}
.u-w-auto {
  width: auto !important;
}
.u-danger {
  color: var(--danger) !important;
}
.u-flex1 {
  flex: 1 !important;
}
`;

function docCss(accent) {
  return (
    DOC_UTILITIES +
    `
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; }
  .doc { font: 13px "Segoe UI", Arial, sans-serif; color: #1c1f24; background: #fff;
    padding: 0; line-height: 1.4; position: relative; --pl: 26px;
    /* always a full A4 page, however little is written; the bottom band sits at the foot */
    display: flex; flex-direction: column; aspect-ratio: 210 / 297; }
  .doc > * { flex: none; }
  .doc-foot { margin-top: auto !important; padding-top: 14px; }
  /* the letterhead bands run edge to edge; the writing sits inside them */
  .doc:has(.lh-bar) { --pl: calc(7.47% + 14px); }
  .doc > :not(.lh-img):not(.lh-bar) { margin-left: var(--pl); margin-right: 26px; }
  .doc > table { width: calc(100% - var(--pl) - 26px); }
  .lh-img { display: block; width: 100%; position: relative; z-index: 1; }
  .on-screen { display: none; }
  .lh-top { margin-bottom: 10px; } .lh-bot { margin-top: 12px; }
  .lh-bar { position: absolute; left: 0; top: 30px; width: 7.47%; height: calc(100% - 60px); z-index: 0; }
  .doc-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px;
    border-bottom: 3px solid ${accent}; padding-bottom: 10px; }
  .doc-biz { font-size: 19px; font-weight: 700; letter-spacing: .01em; }
  .doc-sub { color: #6b6f76; font-size: 12px; }
  .doc-title { text-align: right; }
  .doc-title b { display: block; color: ${accent}; font-size: 15px; letter-spacing: .12em;
    text-transform: uppercase; }
  .doc-title span { color: #6b6f76; font-size: 12px; }
  .doc-meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 24px;
    margin: 12px 0; }
  .doc-meta div { display: flex; justify-content: space-between; gap: 10px;
    border-bottom: 1px dotted #d9dcd9; padding: 2px 0; }
  .doc-meta span { color: #6b6f76; }
  .doc-big { display: flex; justify-content: space-between; align-items: center;
    background: #f6f7f6; border: 1px solid #e3e6e4; border-radius: 8px; padding: 10px 14px;
    margin: 10px 0; }
  .doc-big span { color: #4b4f56; font-weight: 600; }
  .doc-big b { font-size: 22px; font-variant-numeric: tabular-nums; }
  .doc-big.due b, .neg { color: #b42318; }
  .ok { color: #157347; }
  h4 { margin: 16px 0 6px; font-size: 11.5px; letter-spacing: .1em; text-transform: uppercase;
    color: ${accent}; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th { background: #f3f5f4; color: #4b4f56; font-size: 11px; font-weight: 600; text-align: left;
    text-transform: uppercase; letter-spacing: .04em; padding: 6px 8px; border: 1px solid #e3e6e4; }
  td { padding: 5px 8px; border: 1px solid #e9ebe9; vertical-align: top; }
  .n { text-align: right; white-space: nowrap; }
  .it { display: flex; justify-content: space-between; gap: 10px; }
  .it + .it { border-top: 1px dotted #e3e6e4; }
  .it .q { color: #4b4f56; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .bc { color: #6b6f76; font-size: 11px; white-space: nowrap; }
  .tm { color: #6b6f76; font-size: 11.5px; }
  .it-note { color: #6b6f76; font-size: 12px; }
  tr.muted td { color: #6b6f76; }
  tr.rev td { color: #b42318; }
  tr.tot td { font-weight: 700; background: #fafbfa; border-top: 2px solid #c9cdca; }
  .alert { border-radius: 8px; padding: 9px 12px; margin: 10px 0; font-weight: 600; }
  .alert.bad { background: #fdecea; color: #8a1c12; border: 1px solid #f3c2bc; }
  .alert.good { background: #e8f5ee; color: #105c37; border: 1px solid #bfe2cd; }
  .alert.warn { background: #fff6e0; color: #7a5200; border: 1px solid #f1dc9f; }
  .slabs th, .slabs td { text-align: center; white-space: nowrap; padding: 6px 4px; text-transform: none; letter-spacing: 0; }
  .slabs .dr { color: #157347; } .slabs .cr { color: #b42318; }
  ul.notes { margin: 6px 0 0; padding-left: 18px; }
  ul.notes li { margin: 3px 0; }
  .doc-sign { display: flex; justify-content: space-between; gap: 30px; margin-top: 28px; }
  .doc-sign div { flex: 1; border-top: 1px solid #8b8f96; padding-top: 4px; color: #6b6f76;
    font-size: 12px; text-align: center; }
  .doc-foot { margin-top: 14px; color: #8b8f96; font-size: 11px; text-align: center; }
  `
  );
}

// The ink colour of each printed letterhead; on screen The Pets Medic is green (owner, 2026-12-23).
const docAccent = () => (isKT() ? "#0f2557" : "#26206b");
const docScreenAccent = () => (isKT() ? "#0f2557" : "#0f6e56");

// Header shared by every document: business and branch on the left, title on the right.
// The top band of the business's own letterhead (the owner's artwork, unchanged) comes first.
function docHeader(title, subtitle, place = placeName()) {
  const b = LETTERHEAD.brand(shownBusiness());
  return `${b.bar ? `<img class="lh-bar" src="${b.bar}" alt="">` : ""}<img class="lh-img lh-top" src="${b.head}" alt="">
    <div class="doc-head">
      <div>
        <div class="doc-biz"><span class="on-screen">${escapeHtml(bizName(shownBusiness()))}</span><span class="on-page">${escapeHtml(place)}</span></div>
        <div class="doc-sub"><span class="on-screen">${escapeHtml(place)}</span><span class="on-page">${escapeHtml(bizName(shownBusiness()))}</span></div>
      </div>
      <div class="doc-title"><b>${escapeHtml(title)}</b><span>${escapeHtml(subtitle || "")}</span></div>
    </div>`;
}

// ...and its bottom band last.
function docFooter() {
  const now = new Date();
  const stamp = `${formatDate(today())} ${now.toTimeString().slice(0, 5)}`;
  return `<div class="doc-foot">Made with Pets Medic POS · ${escapeHtml(stamp)}</div>
    <img class="lh-img lh-bot" src="${LETTERHEAD.brand(shownBusiness()).foot}" alt="">`;
}

// For printing, PDF and pictures: the same document in the owner's ledger template (2026-12-23, every
// document): logo, business name, address, phones and a QR, then the title, the fields and dark-headed
// tables. This makes the inside of the page; src/main/rpformat.js (reportPage) puts it on the template.
function docPrintPage(bodyHtml, title, biz = shownBusiness()) {
  const page = new DOMParser().parseFromString(bodyHtml, "text/html");
  const text = (n) => (n ? n.textContent.replace(/\s+/g, " ").trim() : "");
  const heading = text(page.querySelector(".doc-title b")) || title;
  const about = [
    text(page.querySelector(".doc-title span")),
    text(page.querySelector(".doc-biz .on-page")),
  ].filter((x) => x && x !== bizName(biz)); // the business is already in the heading
  page.querySelectorAll(".lh-img, .lh-bar, .doc-head, .doc-foot").forEach((n) => n.remove());
  // what a phone shows when it scans the QR: the heading and the main figures
  const pairs = [...page.querySelectorAll(".doc-meta > div, .cr-k, .doc-big")].map((n) =>
    [...n.children].slice(0, 2).map(text).join(": "),
  );
  const info = { biz, title, qr: [heading, ...about, ...pairs] };
  return `<!--report-page:${encodeURIComponent(JSON.stringify(info))}--><style>${docCss(docAccent())}${PAGE_CSS}</style>
    <div class="rp-title">${escapeHtml(heading)}</div>
    ${about.length ? `<div class="rp-about">${about.map(escapeHtml).join(" · ")}</div>` : ""}
    <div class="doc">${page.head.innerHTML}${page.body.innerHTML}</div>`;
}
// The look of the ledger page (src/main/rpformat.js) for the documents' own tables and boxes.
const PAGE_CSS = `
  .rp-about { text-align: center; font-size: 13px; font-weight: 700; margin: -1mm 0 3mm; }
  .doc { font: 11.5px Arial, Helvetica, sans-serif; color: #000; aspect-ratio: auto; display: block; }
  .doc > *, .doc > table { margin-left: 0 !important; margin-right: 0 !important; }
  .doc > table { width: 100%; }
  .doc h4 { color: #000; font-size: 14px; letter-spacing: 0; text-transform: none; margin: 5mm 0 2mm; break-after: avoid; }
  .doc table { border-collapse: separate; border-spacing: 2px 0; }
  .doc table th, .doc table.cr-t th { background: #4a4a4a; color: #fff; border: 0; font-size: 11px; font-weight: 700;
    text-transform: none; letter-spacing: 0; padding: 2mm; }
  .doc table td, .doc table.cr-t td { border: 0; font-size: 11px; padding: 1.6mm 2mm; }
  .doc table tbody tr:nth-child(even) td { background: #e6e6e6; }
  table.rp-page > * > tr > td { border: 0; padding: 0; }
  table.rp-page > tfoot > tr > td { height: 9mm; }
  .doc table tbody tr.tot td { background: #4a4a4a; color: #fff !important; border-top: 0; font-weight: 700; }
  .doc table tr.tot td * { color: #fff !important; }
  .doc table tr { break-inside: avoid; }
  .doc-meta { gap: 1.6mm 8mm; margin: 0 1mm 3mm; font-size: 12.5px; }
  .doc-meta div { border: 0; padding: 0; } .doc-meta span { color: #000; font-weight: 700; }
  .doc .cr-k { border-color: #bbb; border-left-color: #4a4a4a; background: #fff; border-radius: 0; }
  .doc .cr-k.main { background: #e6e6e6; } .doc .cr-k span { color: #333; }
  .doc-big { border-radius: 0; background: #e6e6e6; border-color: #bbb; }
  .cr-k-row, .doc-big, .doc-meta, .alert, .doc-sign { break-inside: avoid; }
`;

// The tables of a document as an Excel file: each table with its heading above it.
function docExcel(bodyHtml, name) {
  const page = new DOMParser().parseFromString(bodyHtml, "text/html");
  const text = (n) => n.textContent.replace(/\s+/g, " ").trim();
  const value = (s) => (/^-?[\d,]+(\.\d+)?$/.test(s) ? Number(s.replace(/,/g, "")) : s);
  const aoa = [];
  for (const n of page.querySelectorAll("h4, table, .doc-big")) {
    if (n.matches("h4")) aoa.push([], [text(n)]);
    else if (n.matches("table"))
      for (const tr of n.rows) aoa.push([...tr.cells].map((c) => value(text(c))));
    else
      aoa.push(
        [],
        [...n.children].map((c) => value(text(c).replace(/^Rs /, ""))),
      );
  }
  xlsxDownload(name, aoa);
}

// Puts a document on screen inside `host` (its own shadow root, so app styles stay out).
function showDoc(host, bodyHtml) {
  const root = host.shadowRoot || host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${docCss(docScreenAccent())}${SCREEN_CSS}</style><div class="doc">${bodyHtml}</div>`;
}
// On screen the document keeps its original plain look (owner, 2026-12-06): no letterhead bands,
// no A4 length, business name first. Printing, PDF and saved pictures get the letterhead page.
const SCREEN_CSS =
  "*{scrollbar-width:none}*::-webkit-scrollbar{display:none}.doc{padding:22px 26px 18px;aspect-ratio:auto;display:block}.doc .lh-img,.doc .lh-bar{display:none}" +
  ".doc>*{margin-left:0!important;margin-right:0!important}.doc>table{width:100%}.doc-foot{margin-top:14px!important}" +
  ".on-page{display:none}.on-screen{display:inline}" +
  // a phone: less empty edge, one line per fact, two tiles in a row, and readable small text
  "@media (max-width:599px){.doc{padding:12px 0 10px}.doc-meta{grid-template-columns:minmax(0,1fr)}" +
  ".cr-k-row{grid-template-columns:repeat(2,minmax(0,1fr))!important}.cr-two{grid-template-columns:minmax(0,1fr)!important}" +
  ".cr-k span{font-size:11.5px!important}.cr-k b{white-space:normal!important}" +
  "th,table.cr-t th{font-size:11.5px!important;letter-spacing:0;padding:5px 4px!important}" +
  "td,table.cr-t td{font-size:12px!important;padding:5px 4px!important;overflow-wrap:anywhere}" +
  ".n{overflow-wrap:normal!important}h4,.bc,.tm{font-size:12px}}";

// Saves the same document as an A4 PDF in the ledger template (vector text, sharp at any zoom).
async function saveDocPdf(bodyHtml, name, biz = shownBusiness()) {
  const file = await call("savePdf", docPrintPage(bodyHtml, name, biz), { name });
  if (file && file !== true) toast("✓ PDF saved: " + file, 4000);
}

// Saves the same document as a PNG picture (the owner or cashier picks the folder). The picture is
// the PDF page itself (owner, 2026-12-06).
async function saveDocPicture(bodyHtml, name, biz = shownBusiness()) {
  const file = await call("savePicture", docPrintPage(bodyHtml, name, biz), { name });
  if (file && file !== true) toast("✓ Picture saved: " + file, 4000);
}
