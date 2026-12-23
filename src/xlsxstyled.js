// Formatted Excel workbooks (owner, 2026-12-06: "excel should be well formatted and presented").
// The bundled SheetJS community build writes no fonts, colours or borders, so this writes the
// .xlsx parts (SpreadsheetML) itself and zips them with SheetJS's own zip code (XLSX.CFB).
// Each sheet: a title and subtitle, then blocks (an optional heading, a coloured header row,
// banded rows with borders, a bold total row). Amounts show as whole rupees with thousands
// separators (the value keeps its decimals); negatives red. Gridlines off, header frozen,
// A4 print set to fit the width, page x of y in the footer.
// With `letter` (src/reporthead.js) the sheets follow the owner's ledger template (2026-12-23): logo,
// business name, address and phones, a heavy rule, dark-headed table with grey rows and a dark closing
// row; and they are locked: a report cannot be typed over. Import templates have neither.
// Works in the app window (window.XLSX_STYLED) and in Node (require).
(function (root) {
  const XLSX = typeof module !== 'undefined' && module.exports ? require('xlsx') : root.XLSX;

  // Cell style numbers (index into cellXfs below).
  const ST = {
    title: 1,
    sub: 2,
    head: 3,
    headR: 4,
    text: 5,
    money: 6,
    int: 7,
    pct: 8,
    textZ: 9,
    moneyZ: 10,
    intZ: 11,
    pctZ: 12,
    totText: 13,
    totMoney: 14,
    totInt: 15,
    section: 16,
    redText: 17,
    redMoney: 18,
    note: 19,
    date: 20,
    dateZ: 21,
    redDate: 22,
    num: 23, // quantities, percentages: shown as entered (General), right aligned
    numZ: 24,
    plain: 25, // codes, phone numbers, years: no thousands separator
    plainZ: 26,
    totNum: 27,
    // amounts with paisa (a `financial` workbook shows them; whole amounts stay whole)
    moneyD: 28,
    moneyZD: 29,
    totMoneyD: 30,
    redMoneyD: 31,
    bizName: 32,
    bizLine: 33,
    rule: 34,
    titleC: 35,
    subC: 36,
  };
  const WITH_PAISA = {
    [ST.money]: ST.moneyD,
    [ST.moneyZ]: ST.moneyZD,
    [ST.totMoney]: ST.totMoneyD,
    [ST.redMoney]: ST.redMoneyD,
  };

  function stylesXml(accent, letter) {
    if (letter) accent = '#4a4a4a';
    const ink = letter ? 'FF000000' : undefined;
    const a =
      'FF' +
      String(accent || '#26206B')
        .replace('#', '')
        .toUpperCase();
    const font = (o) =>
      `<font>${o.b ? '<b/>' : ''}<sz val="${o.sz || 10}"/><color rgb="${o.c || 'FF1C1F24'}"/><name val="Calibri"/><family val="2"/></font>`;
    const fonts = [
      font({ sz: 11 }), // 0 default
      font({ b: 1, sz: letter ? 14 : 15, c: ink || a }), // 1 title
      font({ sz: 10, c: 'FF6B6F76' }), // 2 subtitle / note
      font({ b: 1, sz: 10, c: 'FFFFFFFF' }), // 3 header
      font({}), // 4 body
      font({ b: 1, c: letter ? 'FFFFFFFF' : undefined }), // 5 total
      font({ b: 1, sz: 11.5, c: ink || a }), // 6 section heading
      font({ c: 'FFB42318' }), // 7 red
      font({ b: 1, sz: 18, c: 'FF000000' }), // 8 business name
      font({ sz: 10.5, c: 'FF000000' }), // 9 address and phones
    ];
    const fill = (rgb) =>
      `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
    const fills = [
      '<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
      fill(a), // 2 header
      fill(letter ? 'FFE6E6E6' : 'FFF4F6FA'), // 3 band
      fill(letter ? a : 'FFE6E9F2'), // 4 total
    ];
    const side = (k, style, rgb) => `<${k} style="${style}"><color rgb="${rgb}"/></${k}>`;
    const borders = [
      '<border><left/><right/><top/><bottom/><diagonal/></border>',
      `<border>${['left', 'right', 'top', 'bottom'].map((k) => side(k, 'thin', letter ? 'FFFFFFFF' : 'FFD9DCE3')).join('')}<diagonal/></border>`,
      `<border>${side('left', 'thin', 'FFD9DCE3')}${side('right', 'thin', 'FFD9DCE3')}${side('top', 'medium', a)}${side('bottom', 'medium', a)}<diagonal/></border>`,
      `<border><left/><right/><top/>${side('bottom', 'medium', 'FF000000')}<diagonal/></border>`,
    ];
    // numFmt 164: whole rupees with separators, negatives red; 165: whole number; 9 = 0%
    const xf = (font, fill, border, num, align = '') =>
      `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${num ? ' applyNumberFormat="1"' : ''} applyFont="1" applyFill="1" applyBorder="1"${align ? ` applyAlignment="1"><alignment ${align}/></xf>` : '/>'}`;
    const V = 'vertical="center"';
    const xfs = [
      xf(0, 0, 0, 0), // 0
      xf(1, 0, 0, 0, V), // title
      xf(2, 0, 0, 0, V), // sub
      xf(3, 2, 1, 0, `${V} wrapText="1"`), // head
      xf(3, 2, 1, 0, `horizontal="right" ${V} wrapText="1"`), // headR
      xf(4, 0, 1, 0, V), // text
      xf(4, 0, 1, 164, V), // money
      xf(4, 0, 1, 165, V), // int
      xf(4, 0, 1, 9, V), // pct
      xf(4, 3, 1, 0, V), // textZ
      xf(4, 3, 1, 164, V), // moneyZ
      xf(4, 3, 1, 165, V), // intZ
      xf(4, 3, 1, 9, V), // pctZ
      xf(5, 4, 2, 0, V), // totText
      xf(5, 4, 2, letter ? 168 : 164, V), // totMoney
      xf(5, 4, 2, 165, V), // totInt
      xf(6, 0, 0, 0, 'vertical="bottom"'), // section
      xf(7, 0, 1, 0, V), // redText
      xf(7, 0, 1, 164, V), // redMoney
      xf(2, 0, 0, 0, `${V} wrapText="0"`), // note
      xf(4, 0, 1, 166, `horizontal="left" ${V}`), // date
      xf(4, 3, 1, 166, `horizontal="left" ${V}`), // dateZ
      xf(7, 0, 1, 166, `horizontal="left" ${V}`), // redDate
      xf(4, 0, 1, 0, `horizontal="right" ${V}`), // num
      xf(4, 3, 1, 0, `horizontal="right" ${V}`), // numZ
      xf(4, 0, 1, 1, `horizontal="left" ${V}`), // plain
      xf(4, 3, 1, 1, `horizontal="left" ${V}`), // plainZ
      xf(5, 4, 2, 0, `horizontal="right" ${V}`), // totNum
      xf(4, 0, 1, 167, V), // moneyD
      xf(4, 3, 1, 167, V), // moneyZD
      xf(5, 4, 2, 169, V), // totMoneyD
      xf(7, 0, 1, 167, V), // redMoneyD
      xf(8, 0, 0, 0, `horizontal="center" ${V}`), // bizName
      xf(9, 0, 0, 0, `horizontal="center" ${V}`), // bizLine
      xf(9, 0, 3, 0, V), // rule
      xf(1, 0, 0, 0, `horizontal="center" ${V} wrapText="1"`), // titleC
      xf(2, 0, 0, 0, `horizontal="center" ${V} wrapText="1"`), // subC
    ];
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="6"><numFmt numFmtId="164" formatCode="#,##0;[Red]\\-#,##0;&quot;–&quot;"/><numFmt numFmtId="165" formatCode="#,##0;\\-#,##0;&quot;–&quot;"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy"/><numFmt numFmtId="167" formatCode="#,##0.00#######;[Red]\\-#,##0.00#######;&quot;–&quot;"/><numFmt numFmtId="168" formatCode="#,##0;\\-#,##0;&quot;–&quot;"/><numFmt numFmtId="169" formatCode="#,##0.00#######;\\-#,##0.00#######;&quot;–&quot;"/></numFmts>
<fonts count="${fonts.length}">${fonts.join('')}</fonts>
<fills count="${fills.length}">${fills.join('')}</fills>
<borders count="${borders.length}">${borders.join('')}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  }

  const xmlEsc = (s) =>
    String(s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const colName = (i) => {
    let s = '';
    for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
    return s;
  };
  // A yyyy-mm-dd date as an Excel date serial (days since 30/12/1899), so it sorts and filters.
  const serial = (d) => {
    const [y, m, day] = d.split('-').map(Number);
    return (Date.UTC(y, m - 1, day) - Date.UTC(1899, 11, 30)) / 86400000;
  };
  const DATE = /^\d{4}-\d\d-\d\d$/;
  const DMY = /^(\d\d)\/(\d\d)\/(\d{4})$/;
  function cellXml(ref, v, s) {
    if (typeof v === 'string' && (s === ST.date || s === ST.dateZ || s === ST.redDate)) {
      if (DATE.test(v)) v = serial(v);
      else if (DMY.test(v)) v = serial(v.replace(DMY, '$3-$2-$1'));
    }
    if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${s}"/>`;
    if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
    return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  }
  const kindStyle = (t, band) =>
    t === 'num'
      ? band
        ? ST.numZ
        : ST.num
      : t === 'plain'
        ? band
          ? ST.plainZ
          : ST.plain
        : kindStyle0(t, band);
  const kindStyle0 = (t, band) =>
    t === 'date'
      ? band
        ? ST.dateZ
        : ST.date
      : t === 'money'
        ? band
          ? ST.moneyZ
          : ST.money
        : t === 'int'
          ? band
            ? ST.intZ
            : ST.int
          : t === 'pct'
            ? band
              ? ST.pctZ
              : ST.pct
            : band
              ? ST.textZ
              : ST.text;
  const isNum = (t) => t === 'money' || t === 'int' || t === 'pct' || t === 'num';

  /** sheet: { name, title, subtitle, landscape, blocks: [{ heading, cols: [{ h, w, t }],
   *  rows: [[...] | { v: [...], red: true }], total: [...] | null, note }] , footer } */
  function sheetXml(sh) {
    const width = Math.max(1, ...sh.blocks.map((b) => b.cols.length));
    const widths = [];
    for (const b of sh.blocks)
      b.cols.forEach((c, i) => (widths[i] = Math.max(widths[i] || 0, c.w || 12)));
    // room for the logo beside the address, however narrow the table
    const letter = sh.title ? sh.letter : null;
    const total = () => widths.reduce((s, w) => s + w, 0);
    if (letter && total() < 84) widths[0] += 84 - total();
    // An amount with paisa shows them; the others stay whole rupees.
    const cell = (ref, v, s) =>
      cellXml(
        ref,
        v,
        sh.financial && WITH_PAISA[s] && typeof v === 'number' && !Number.isInteger(v)
          ? WITH_PAISA[s]
          : s,
      );
    const rows = [];
    const merges = [];
    let r = 0;
    const row = (cells, ht) =>
      rows.push(
        `<row r="${++r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells.join('')}</row>`,
      );
    // A sheet without a title (an import template) keeps its column names in row 1.
    if (letter) {
      const wide = (text, style, ht) => {
        row([cell(`A${r + 1}`, text, style)], ht);
        if (width > 1) merges.push(`A${r}:${colName(width - 1)}${r}`);
      };
      // a long title or subtitle goes on to a second line, never cut off
      const lines = (text, size) => Math.ceil((String(text).length * size) / total());
      wide(letter.name, ST.bizName, 30);
      for (const l of letter.lines) wide(l, ST.bizLine, 16);
      row(
        widths.map((_, i) => cell(`${colName(i)}${r + 1}`, '', ST.rule)),
        8,
      );
      wide(sh.title, ST.titleC, 8 + 19 * lines(sh.title, 1.45));
      if (sh.subtitle) wide(sh.subtitle, ST.subC, 4 + 13.5 * lines(sh.subtitle, 1.05));
      row([], 6);
    } else if (sh.title) {
      row([cell('A1', sh.title, ST.title)], 24);
      if (width > 1) merges.push(`A1:${colName(width - 1)}1`);
      if (sh.subtitle) {
        row([cell('A2', sh.subtitle, ST.sub)], 16);
        if (width > 1) merges.push(`A2:${colName(width - 1)}2`);
      }
      row([], 8);
    }
    let freeze = 0;
    sh.blocks.forEach((b, bi) => {
      if (bi) row([], 10);
      if (b.heading) row([cell(`A${r + 1}`, b.heading, ST.section)], 20);
      if (!b.noHead) {
        row(
          b.cols.map((c, i) => cell(`${colName(i)}${r + 1}`, c.h, isNum(c.t) ? ST.headR : ST.head)),
          20,
        );
        if (sh.blocks.length === 1) freeze = r;
      }
      (b.rows || []).forEach((x, k) => {
        const vals = Array.isArray(x) ? x : x.v;
        const red = !Array.isArray(x) && x.red;
        const numRow = !Array.isArray(x) && x.num; // a percentage / rate row inside amount columns
        const band = k % 2 === 1;
        row(
          b.cols.map((c, i) =>
            cell(
              `${colName(i)}${r + 1}`,
              vals[i],
              red
                ? c.t === 'date'
                  ? ST.redDate
                  : isNum(c.t)
                    ? ST.redMoney
                    : ST.redText
                : numRow && (c.t === 'money' || c.t === 'int')
                  ? band
                    ? ST.numZ
                    : ST.num
                  : kindStyle(c.t, band),
            ),
          ),
        );
      });
      if (b.total)
        row(
          b.cols.map((c, i) =>
            cell(
              `${colName(i)}${r + 1}`,
              b.total[i],
              c.t === 'money'
                ? ST.totMoney
                : c.t === 'int' || c.t === 'pct'
                  ? ST.totInt
                  : c.t === 'num'
                    ? ST.totNum
                    : ST.totText,
            ),
          ),
          18,
        );
      if (b.note) row([cell(`A${r + 1}`, b.note, ST.note)]);
    });
    const last = `${colName(width - 1)}${Math.max(r, 1)}`;
    const pane = freeze
      ? `<pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freeze + 1}" sqref="A${freeze + 1}"/>`
      : '';
    const footer = xmlEsc(
      `&L${(sh.footer || '').replace(/&/g, '&&')}${sh.plain ? '' : `&C&"-,Bold"Copyright © ${new Date().getFullYear()} &"-,Regular"All rights reserved.`}&RPage &P of &N`,
    );
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${last}"/>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"${sh.first ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rows.join('')}</sheetData>
${letter ? `<sheetProtection password="${sh.lock}" sheet="1" objects="1" scenarios="1" formatColumns="0" formatRows="0"/>` : ''}
${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}
<printOptions horizontalCentered="1"/>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="${sh.landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>
<headerFooter><oddFooter>${footer}</oddFooter></headerFooter>
${letter ? '<drawing r:id="rId1"/>' : ''}
</worksheet>`;
  }

  // ---- Any table the app exports (array of rows) → a formatted sheet ----
  const blank = (row) => !row || row.every((v) => v === '' || v === null || v === undefined);
  const lone = (row) =>
    row.length >= 1 &&
    row[0] !== '' &&
    row[0] != null &&
    row.slice(1).every((v) => v === '' || v == null);
  const textRow = (row) =>
    row.some((v) => v !== '' && v != null) &&
    row.every((v) => v === '' || v == null || typeof v === 'string');
  const TOTAL = /^(total|grand total|all branches|all\b)/i;

  /** Column type from its heading and values: amounts (whole rupees), counts, quantities and
   *  percentages (as entered), codes / phone numbers (no separators), dates, or text. */
  function typeOf(h, vals) {
    const ne = vals.filter((v) => v !== '' && v != null);
    if (!ne.length) return 'text';
    const H = String(h || '').toLowerCase();
    if (ne.every((v) => typeof v === 'string' && (DATE.test(v) || DMY.test(v)))) return 'date';
    const nums = ne.filter((v) => typeof v === 'number');
    if (nums.length < ne.length * 0.5) return 'text';
    if (/code|\bid\b|phone|whatsapp|year|cnic|barcode|^no\.?$|number/.test(H)) return 'plain';
    if (/%|pct|percent|share|growth|change|margin/.test(H)) return 'num';
    if (
      /qty|quantity|weight|kg|\bunits?\b|stock|cover|rate|per day|avg|average|alert|level|days|count|bills|entries|visits|rank|#|times|items|lines|sold|bought/.test(
        H,
      )
    )
      return nums.every(Number.isInteger) &&
        !/qty|quantity|weight|kg|stock|rate|avg|average|per day|cover/.test(H)
        ? 'int'
        : 'num';
    return 'money';
  }
  const shown = (v, t) =>
    v == null
      ? ''
      : t === 'money' || t === 'int'
        ? Math.round(v).toLocaleString('en-US')
        : t === 'date'
          ? '00/00/0000'
          : String(v);

  /** aoa → sheet for build(). Blank rows split sections; a one-cell row before a section is its
   *  heading (the first ones, when no title is given, are the sheet's title and subtitle); a row of
   *  words is the header; a last row starting "Total" is the total row.
   *  opts: { title, subtitle, footer, landscape, plain: true = header in row 1, no title (import templates) } */
  function fromAoa(name, aoa, opts = {}) {
    const rows = (aoa || []).map((r) => (Array.isArray(r) ? r : [r]));
    const segs = [];
    let cur = [];
    for (const r of rows) {
      if (blank(r)) {
        if (cur.length) segs.push(cur);
        cur = [];
      } else cur.push(r);
    }
    if (cur.length) segs.push(cur);
    let title = opts.title,
      subtitle = opts.subtitle;
    const blocks = [];
    segs.forEach((seg, si) => {
      let i = 0;
      const lones = [];
      while (i < seg.length && lone(seg[i]) && (seg.length - i > 1 || si === 0))
        lones.push(String(seg[i++][0]));
      if (!opts.plain && si === 0 && !opts.title && lones.length) {
        title = lones.shift();
        if (!subtitle && lones.length) subtitle = lones.shift();
      }
      let heading = lones.join(' · ');
      if (opts.plain && lones.length) {
        // import templates never have these; keep any such row as data
        i = 0;
        heading = '';
      }
      if (i >= seg.length) {
        if (heading) blocks.push({ heading, cols: [{ h: '' }], rows: [], noHead: true });
        return;
      }
      // a text-only row is the header — also when nothing follows it (an empty list)
      const head = textRow(seg[i]) && (seg.length - i > 1 || seg[i].length > 1) ? seg[i++] : null;
      let data = seg.slice(i);
      let total = null;
      if (data.length > 1 && TOTAL.test(String(data[data.length - 1][0] || ''))) total = data.pop();
      const n = Math.max(
        head ? head.length : 0,
        ...data.map((r) => r.length),
        total ? total.length : 0,
      );
      const cols = [];
      for (let c = 0; c < n; c++) {
        const vals = data.map((r) => r[c]);
        const h = head ? (head[c] ?? '') : '';
        const t =
          c === 0 && !head && vals.every((v) => typeof v === 'string') ? 'text' : typeOf(h, vals);
        const len = Math.max(
          String(h).length + 2,
          ...vals.concat(total ? [total[c]] : []).map((v) => shown(v, t).length + 2),
        );
        cols.push({ h, t, w: Math.min(50, Math.max(t === 'date' ? 12 : 8, len)) });
      }
      blocks.push({
        heading,
        cols,
        rows: data.map((r) => {
          const v = cols.map((_, c) => r[c]);
          return typeof r[0] === 'string' &&
            /%|percent|margin|change|growth|rate|average|avg/i.test(r[0])
            ? { v, num: true }
            : v;
        }),
        total: total && cols.map((_, c) => total[c]),
        noHead: !head,
      });
    });
    if (!blocks.length) blocks.push({ cols: [{ h: '' }], rows: [], noHead: true });
    const wide = Math.max(...blocks.map((b) => b.cols.length)) > 7;
    return {
      name,
      title: opts.plain ? '' : title || String(name),
      subtitle: opts.plain ? '' : subtitle,
      footer: opts.footer || (opts.plain ? '' : title || name),
      landscape: opts.landscape ?? wide,
      blocks,
    };
  }

  const safeName = (n, used) => {
    let s =
      String(n)
        .replace(/[\[\]:*?/\\]/g, ' ')
        .slice(0, 31) || 'Sheet';
    for (let i = 2; used.has(s.toLowerCase()); i++) s = s.slice(0, 28) + ' ' + i;
    used.add(s.toLowerCase());
    return s;
  };

  // A plain sheet of text cells, for data the app reads back (branch files). Kept "veryHidden":
  // Excel users do not see it, and editing the visible sheets does not change it.
  function rawSheetXml(rows) {
    const out = rows.map(
      (cells, r) =>
        `<row r="${r + 1}">${cells
          .map(
            (v, c) =>
              `<c r="${colName(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(String(v ?? ''))}</t></is></c>`,
          )
          .join('')}</row>`,
    );
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${out.join('')}</sheetData></worksheet>`;
  }

  const rel = (type, target) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/></Relationships>`;
  // The logo, 78 px square, over the first rows at the left (9525 units to a pixel).
  const LOGO_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>47625</xdr:rowOff></xdr:from><xdr:ext cx="914400" cy="914400"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;

  /** Builds the .xlsx; returns a Uint8Array (app window) or Buffer (Node).
   *  letter: the business's heading from reporthead.js = the owner's template, locked.
   *  hidden: [{ name, rows: [[text, …], …] }] — extra sheets the app reads, hidden from people. */
  function build({ accent, sheets, hidden = [], financial = false, letter = null }) {
    // Nobody is told the password: a changed report would no longer be the app's report. (Excel's own
    // lock is a weak one; the PDF is the copy to send out.)
    const lock = (0x8000 | Math.floor(Math.random() * 0x7fff)).toString(16).toUpperCase();
    const lettered = sheets.map((s) => !!(letter && s.title));
    const used = new Set();
    const names = [...sheets, ...hidden].map((s) => safeName(s.name, used));
    const isHidden = (i) => i >= sheets.length;
    const files = {
      '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
${lettered.includes(true) ? '<Default Extension="png" ContentType="image/png"/>' : ''}
${lettered.map((x, i) => (x ? `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>` : '')).join('')}
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>`,
      '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
${lettered.includes(true) ? `<workbookProtection workbookPassword="${lock}" lockStructure="1"/>` : ''}
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets>${names.map((n, i) => `<sheet name="${xmlEsc(n)}" sheetId="${i + 1}"${isHidden(i) ? ' state="veryHidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>
</workbook>`,
      'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join(
          '',
        )}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      'xl/styles.xml': stylesXml(accent, letter),
    };
    sheets.forEach((s, i) => {
      files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml({
        ...s,
        first: i === 0,
        financial,
        letter,
        lock,
      });
      if (!lettered[i]) return;
      files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = rel(
        'drawing',
        `../drawings/drawing${i + 1}.xml`,
      );
      files[`xl/drawings/drawing${i + 1}.xml`] = LOGO_XML;
      files[`xl/drawings/_rels/drawing${i + 1}.xml.rels`] = rel('image', '../media/logo.png');
    });
    hidden.forEach(
      (h, i) => (files[`xl/worksheets/sheet${sheets.length + i + 1}.xml`] = rawSheetXml(h.rows)),
    );
    const C = XLSX.CFB;
    const zip = C.utils.cfb_new();
    const enc = new TextEncoder();
    for (const [name, text] of Object.entries(files)) C.utils.cfb_add(zip, name, enc.encode(text));
    if (lettered.includes(true))
      C.utils.cfb_add(
        zip,
        'xl/media/logo.png',
        Uint8Array.from(atob(letter.logo), (c) => c.charCodeAt(0)),
      );
    C.utils.cfb_del(zip, '\u0001Sh33tJ5');
    const out = C.write(zip, { fileType: 'zip', type: 'array', compression: true });
    return typeof Buffer !== 'undefined' ? Buffer.from(out) : new Uint8Array(out);
  }

  const api = { build, fromAoa, ST };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XLSX_STYLED = api;
})(this);
