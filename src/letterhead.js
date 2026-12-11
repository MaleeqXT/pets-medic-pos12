// The two businesses' own stationery, used exactly as the owner gave it (src/assets/brand):
//   The Pets Medic: the prescription pad's top band (badge + name), its orange side bar and its
//                   bottom band (doctors + branches); the whole pad for OPD prescriptions.
//   Khosa Traders:  the letterhead's top band and its bottom bar.
// a4Page() wraps any document in the letterhead for printing on A4: top band on the first page,
// bottom band on the last. Works in the main process (require) and in the app window (window.LETTERHEAD).
(function (root) {
  const BRAND =
    typeof module !== 'undefined' && module.exports ? require('./brand-data') : root.BRAND;

  // Sizes on a 210 mm wide page, from the artwork's own proportions (pixels of the source).
  const PAD_W = 1286;
  const KT_W = 588;
  const SETS = {
    pets_medic: {
      head: 'pm-head',
      foot: 'pm-foot',
      logo: 'pm-badge',
      bar: 'pm-bar',
      headMm: (210 * 238) / PAD_W,
      footMm: (210 * 282) / PAD_W,
      barMm: (210 * 96) / PAD_W,
      sideMm: (210 * 100) / PAD_W,
    },
    khosa_traders: {
      head: 'kt-head',
      foot: 'kt-foot',
      logo: 'kt-logo',
      bar: null,
      headMm: (210 * 112) / KT_W,
      footMm: (210 * 25) / KT_W,
      barMm: 0,
      sideMm: 14,
    },
  };
  const set = (biz) => SETS[biz] || SETS.pets_medic;

  /** The pictures for a business: { head, foot, logo, bar, pad } as data URLs. */
  function brand(biz) {
    const s = set(biz);
    return {
      head: BRAND[s.head],
      foot: BRAND[s.foot],
      logo: BRAND[s.logo],
      bar: s.bar ? BRAND[s.bar] : null,
      pad: BRAND[biz === 'khosa_traders' ? 'kt-pad' : 'pm-pad'],
    };
  }

  /** A whole A4 page (html) with the business letterhead; `body` is ready-made html.
   *  The letterhead's top band goes on the first page only and its bottom band at the foot of the
   *  last page (owner, 2026-12-06). The print window lays the sheets out with paginate() below;
   *  without it the page still reads top to bottom: header, document, footer. */
  function a4Page(biz, { title = '', css = '', body = '' } = {}) {
    const s = set(biz);
    const b = brand(biz);
    const t = String(title).replace(
      /[&<>"]/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
    );
    const geo = JSON.stringify({ headMm: s.headMm, footMm: s.footMm, barMm: s.barMm });
    const left = (s.sideMm + 3).toFixed(1);
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="script-src 'none'">
<title>${t}</title><style>
  @page { size: A4; margin: 0; }
  html, body { margin: 0; background: #fff; }
  html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  #lh-src { width: 210mm; }
  #lh-src > img { display: block; width: 210mm; }
  #lh-src > img.lhp-barsrc { display: none; }
  #lh-src > .lhp-body { padding: 4mm 12mm 5mm ${left}mm; display: flow-root; }
  .lhp-sheet { position: relative; width: 210mm; height: ${SHEET_MM}mm; overflow: hidden; break-after: page; }
  .lhp-sheet:last-child { break-after: auto; }
  .lhp-sheet > img { position: absolute; left: 0; display: block; }
  .lhp-sheet > .lhp-head { top: 0; width: 210mm; z-index: 2; }
  .lhp-sheet > .lhp-foot { bottom: 0; width: 210mm; z-index: 2; }
  .lhp-sheet > .lhp-bar { width: ${s.barMm}mm; z-index: 1; }
  .lhp-content { position: absolute; left: ${left}mm; right: 12mm; display: flow-root; z-index: 3; }
  ${css}
</style></head><body>
<div id="lh-src" data-lh='${geo}'>
  <img class="lhp-head" src="${b.head}" alt="">${b.bar ? `<img class="lhp-barsrc" src="${b.bar}" alt="">` : ''}
  <div class="lhp-body">${body}</div>
  <img class="lhp-foot" src="${b.foot}" alt="">
</div><div id="lh-pages"></div>
</body></html>`;
  }

  // Height of one sheet, a hair under A4 so rounding never spills a blank page.
  const SHEET_MM = 296.6;

  /** Runs inside the print window (main process: webContents.executeJavaScript). Moves the
   *  document onto A4 sheets: tables split between rows (their column headings repeat), small
   *  blocks are never cut. Sheet 1 gets the top band, the last sheet the bottom band; if the
   *  footer does not fit under the last rows, those rows move to a new sheet. Returns pages. */
  function paginate(SHEET) {
    const src = document.getElementById('lh-src');
    if (!src || src.dataset.done) return 0;
    const o = JSON.parse(src.dataset.lh);
    const mm = 96 / 25.4;
    const PH = SHEET * mm;
    const TOP1 = (o.headMm + 4) * mm,
      TOP = 12 * mm,
      BOT = 12 * mm,
      FOOT = (o.footMm + 5) * mm;
    const out = document.getElementById('lh-pages');
    // keep each table's column widths the same on every sheet (measured once, laid out whole)
    for (const t of src.querySelectorAll('.lhp-body table')) {
      const row = t.rows[0];
      if (!row || t.querySelector(':scope > colgroup') || [...row.cells].some((c) => c.colSpan > 1))
        continue;
      const cg = document.createElement('colgroup');
      for (const c of row.cells) {
        const col = document.createElement('col');
        col.style.width = c.getBoundingClientRect().width + 'px';
        cg.appendChild(col);
      }
      t.insertBefore(cg, t.firstChild);
      t.style.width = t.getBoundingClientRect().width + 'px';
      t.style.tableLayout = 'fixed';
    }
    const isTable = (n) => n.tagName === 'TABLE' || n.tagName === 'TBODY';
    const container = (n) =>
      /^(DIV|SECTION|ARTICLE|MAIN)$/.test(n.tagName) && n.children.length > 1;
    const shell = (n) => {
      const c = n.cloneNode(false);
      if (n.tagName === 'TABLE')
        for (const k of n.children)
          if (/^(CAPTION|COLGROUP|THEAD)$/.test(k.tagName)) {
            const x = k.cloneNode(true);
            x.setAttribute('data-lhs', '1');
            c.appendChild(x);
          }
      return c;
    };
    const empty = (el) =>
      ![...el.childNodes].some((k) =>
        k.nodeType === 1 ? !k.hasAttribute('data-lhs') : k.textContent.trim(),
      );
    function run(reduceFrom) {
      out.innerHTML = '';
      const pages = [],
        stack = [];
      let cur = null;
      function newPage() {
        if (cur)
          for (let i = stack.length - 1; i >= 0; i--)
            if (empty(stack[i].clone)) stack[i].clone.remove();
        const i = pages.length,
          top = i ? TOP : TOP1;
        const s = document.createElement('div');
        s.className = 'lhp-sheet';
        const c = document.createElement('div');
        c.className = 'lhp-content';
        c.style.top = top + 'px';
        s.appendChild(c);
        out.appendChild(s);
        cur = { s, c, n: 0, top, avail: PH - top - (i >= reduceFrom ? FOOT : BOT) };
        pages.push(cur);
        let into = c;
        for (const lv of stack) {
          lv.clone = shell(lv.orig);
          into.appendChild(lv.clone);
          into = lv.clone;
        }
      }
      const fits = () => cur.c.getBoundingClientRect().height <= cur.avail + 0.5;
      function place(node) {
        const into = stack.length ? stack[stack.length - 1].clone : cur.c;
        const real = node.nodeType === 1 || (node.nodeType === 3 && node.textContent.trim());
        into.appendChild(node);
        if (!real || fits()) {
          if (real) cur.n++;
          return;
        }
        const h = node.nodeType === 1 ? node.getBoundingClientRect().height : 0;
        node.remove();
        if (
          node.nodeType === 1 &&
          ((isTable(node) &&
            (node.tagName === 'TABLE' ? node.tBodies.length : node.rows.length > 1)) ||
            (container(node) && h > PH / 3))
        ) {
          const lv = { orig: node, clone: shell(node) };
          into.appendChild(lv.clone);
          stack.push(lv);
          const kids =
            node.tagName === 'TABLE'
              ? [...node.children].filter((k) => /^(TBODY|TFOOT)$/.test(k.tagName))
              : [...node.childNodes];
          for (const k of kids) place(k);
          stack.pop();
          return;
        }
        if (cur.n > 0) {
          newPage();
          place(node);
          return;
        }
        into.appendChild(node); // taller than a whole sheet: it stays, cut at the sheet's foot
        cur.n++;
      }
      newPage();
      for (const k of [...src.querySelector('.lhp-body').cloneNode(true).childNodes]) place(k);
      return pages;
    }
    let pages = run(Infinity);
    const lastFits = (p) => p.c.getBoundingClientRect().height <= PH - p.top - FOOT + 0.5;
    if (!lastFits(pages[pages.length - 1])) pages = run(pages.length - 1);
    const img = (sel, cls) => {
      const x = src.querySelector(sel).cloneNode();
      x.className = cls;
      return x;
    };
    const bar = src.querySelector('.lhp-barsrc');
    pages.forEach((p, i) => {
      const last = i === pages.length - 1;
      if (i === 0) p.s.appendChild(img('.lhp-head', 'lhp-head'));
      if (last) p.s.appendChild(img('.lhp-foot', 'lhp-foot'));
      if (bar) {
        // the pad's side bar runs from band to band; on sheets without a band it runs nearly edge to edge
        const top = i === 0 ? o.headMm / 2 : 8,
          bottom = last ? o.footMm / 2 : 8;
        const b = img('.lhp-barsrc', 'lhp-bar');
        b.style.top = top + 'mm';
        b.style.height = SHEET - top - bottom + 'mm';
        p.s.appendChild(b);
      }
    });
    src.style.display = 'none';
    src.dataset.done = '1';
    return pages.length;
  }
  /** Script text for executeJavaScript in a print window. */
  const PAGINATE = `(${paginate.toString()})(${SHEET_MM})`;

  const api = { brand, a4Page, paginate, PAGINATE, SETS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LETTERHEAD = api;
})(this);
