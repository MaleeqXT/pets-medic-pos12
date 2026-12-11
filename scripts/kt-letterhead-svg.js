// The Khosa Traders letterhead, redrawn as vector artwork (owner's request 2026-12-06: the
// supplied letterhead picture is only 588 px wide and prints blurred). Same layout, colours,
// wording and positions as src/assets/brand/source/kt-letterhead.jpg, measured on it, in the
// same 588-unit-wide frame so it lines up exactly where the picture was used. Text is real
// text (Times New Roman / Arial, both on every Windows PC) and stays sharp at any size.
// textLength pins every line to the width it has on the original by adjusting the spacing only;
// the letters keep their true shape (font sizes chosen so no line has to squeeze).

const BLUE = '#1f4f9e'; // the band and the bottom bar
const NAVY = '#1d3f7c'; // doctors' names and numbers
const RULE = '#93a6cc'; // the thin double rule

const SERIF = "'Times New Roman', Times, serif";
const SANS = 'Arial, Helvetica, sans-serif';

function stripes(x, w) {
  let s = '';
  for (let i = 0; i < 9; i++) {
    const y = 11.6 + i * 4.3;
    s += `<rect x="${x}" y="${y.toFixed(2)}" width="${w}" height="1.05" fill="#e4ebf7"/>`;
  }
  return s;
}

/** The top band: name strip, both doctors, logo, double rule. Frame 588 x 152. */
function headParts(logo) {
  return `
  <rect x="8" y="7" width="578" height="45" fill="${BLUE}"/>
  ${stripes(12, 86)}${stripes(496, 86)}
  <text x="297" y="33.2" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="31" fill="#fff" textLength="264" lengthAdjust="spacing">KHOSA TRADERS</text>
  <text x="297" y="45.4" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="11.6" fill="#fff" textLength="200" lengthAdjust="spacing">ANIMAL HEALTH PROFESSIONALS</text>
  <g font-family="${SERIF}" font-weight="700" fill="${NAVY}">
    <text x="164" y="83.3" text-anchor="end" font-size="20.2" textLength="148" lengthAdjust="spacing">Dr Rashid Khosa</text>
    <text x="164" y="98.6" text-anchor="end" font-size="11.8" textLength="132" lengthAdjust="spacing">DVM-UVAS  RVMP (Pak)</text>
    <text x="164" y="125" text-anchor="end" font-size="21" textLength="122" lengthAdjust="spacing">0306-0328064</text>
    <text x="577" y="83.3" text-anchor="end" font-size="20.2" textLength="152" lengthAdjust="spacing">Dr Nadir  Khosa</text>
    <text x="577" y="98.6" text-anchor="end" font-size="11.8" textLength="134" lengthAdjust="spacing">DVM-UVAS  RVMP (Pak)</text>
    <text x="577" y="125" text-anchor="end" font-size="21" textLength="124" lengthAdjust="spacing">0304-4022640</text>
  </g>
  <image href="${logo}" x="259" y="60" width="75" height="74" preserveAspectRatio="xMidYMid meet"/>
  <rect x="10" y="142.2" width="568" height="1.3" fill="${RULE}"/>
  <rect x="10" y="146.2" width="568" height="1.3" fill="${RULE}"/>`;
}

/** The bottom bar with the address. Frame 588 x 25 (y offset given). */
function footParts(y0) {
  return `
  <rect x="8" y="${y0 + 1}" width="578" height="22" fill="${BLUE}"/>
  <text x="296" y="${y0 + 17}" text-anchor="middle" font-family="${SERIF}" font-weight="400" font-size="15.5" fill="#fff" textLength="358" lengthAdjust="spacing">493-A Satellite Town Sargodha. Ph: 048-2154849</text>`;
}

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 4}" height="${h * 4}" viewBox="0 0 ${w} ${h}">` +
  `<rect width="${w}" height="${h}" fill="#fff"/>${body}</svg>`;

/** The compact top band used on documents and printouts (owner's request: smaller header).
 *  Same pieces, tighter: frame 588 x 112. The full-size band stays on the pad. */
function ktHead(logo) {
  let st = '';
  for (let i = 0; i < 7; i++)
    st += `<rect x="12" y="${(10.4 + i * 4).toFixed(1)}" width="86" height="1" fill="#e4ebf7"/><rect x="490" y="${(10.4 + i * 4).toFixed(1)}" width="86" height="1" fill="#e4ebf7"/>`;
  return svg(
    588,
    112,
    `
  <rect x="8" y="6" width="572" height="36" fill="${BLUE}"/>${st}
  <text x="294" y="26" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="22.5" fill="#fff" textLength="214" lengthAdjust="spacing">KHOSA TRADERS</text>
  <text x="294" y="37.2" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="8.4" fill="#fff" textLength="160" lengthAdjust="spacing">ANIMAL HEALTH PROFESSIONALS</text>
  <g font-family="${SERIF}" font-weight="700" fill="${NAVY}">
    <text x="12" y="62" font-size="17.5">Dr Rashid Khosa</text>
    <text x="12" y="75.5" font-size="9.6">DVM-UVAS  RVMP (Pak)</text>
    <text x="12" y="95" font-size="16.5">0306-0328064</text>
    <text x="576" y="62" text-anchor="end" font-size="17.5">Dr Nadir Khosa</text>
    <text x="576" y="75.5" text-anchor="end" font-size="9.6">DVM-UVAS  RVMP (Pak)</text>
    <text x="576" y="95" text-anchor="end" font-size="16.5">0304-4022640</text>
  </g>
  <image href="${logo}" x="265" y="45" width="58" height="57" preserveAspectRatio="xMidYMid meet"/>
  <rect x="8" y="104.4" width="572" height="1.1" fill="${RULE}"/>
  <rect x="8" y="107.6" width="572" height="1.1" fill="${RULE}"/>`,
  );
}
function ktFoot() {
  return svg(588, 25, footParts(0));
}
/** The whole pad (for farm-visit prescriptions): head, Name / Date, Diagnosis column, faint logo. */
function ktPad(logo) {
  return svg(
    588,
    750,
    `${headParts(logo)}
  <g font-family="${SANS}" font-weight="700" font-style="italic" fill="${NAVY}">
    <text x="10" y="171" font-size="14">Name</text>
    <text x="444" y="171" font-size="14">Date</text>
    <text x="31" y="238" font-size="19">Diagnosis</text>
  </g>
  <rect x="55" y="169.4" width="365" height="1" fill="${NAVY}"/>
  <rect x="482" y="169.4" width="101" height="1" fill="${NAVY}"/>
  <rect x="156.4" y="177" width="1.1" height="540" fill="${NAVY}"/>
  <image href="${logo}" x="243" y="313" width="228" height="228" opacity="0.16" preserveAspectRatio="xMidYMid meet"/>
  ${footParts(717)}`,
  );
}

module.exports = { ktHead, ktFoot, ktPad };
