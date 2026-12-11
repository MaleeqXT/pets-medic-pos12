// Builds the app's brand images from the owner's own artwork (src/assets/brand/source):
//   pm-logo.jpg         The Pets Medic logo (clean, from the owner)
//   pm-pad.jpg          The Pet's Medic prescription pad (badge, title, doctors, branches)
//   kt-letterhead.jpg   Khosa Traders letterhead
//   kt-logo-mockup.jpg  Khosa Traders logo on a grey mock-up wall
// Crops are taken exactly from the artwork (nothing redrawn), in a hidden Edge window, and saved
// as PNGs in src/assets/brand plus src/brand-data.js (the same images as data URLs, so receipts,
// printouts and saved pictures carry them inside the file). Run: node scripts/make-brand.js

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src/assets/brand/source');
const OUT = path.join(ROOT, 'src/assets/brand');
const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p));
const DEBUG = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// [name, source, crop {x, y, w, h}, options]
//   circle: keep only the circle that fills the crop (outside = transparent)
//   scale: enlarge to print resolution (high-quality smoothing + light sharpening)
//   keyGrey: make the grey mock-up wall transparent (low colour, not bright)
const JOBS = [
  ['pm-badge', 'pm-logo.jpg', { x: 160, y: 418, w: 780, h: 780 }, { circle: true, fit: true }],
  ['pm-head', 'pm-pad.jpg', { x: 0, y: 0, w: 1286, h: 238 }, { jpeg: 0.95, scale: 2 }],
  ['pm-foot', 'pm-pad.jpg', { x: 0, y: 1318, w: 1286, h: 282 }, { jpeg: 0.95, scale: 2 }],
  ['pm-bar', 'pm-pad.jpg', { x: 0, y: 560, w: 96, h: 40 }, { jpeg: 0.95, scale: 2 }],
  ['pm-pad', 'pm-pad.jpg', { x: 0, y: 0, w: 1286, h: 1600 }, { jpeg: 0.93, scale: 2 }],
  [
    'kt-logo',
    'kt-logo-mockup.jpg',
    { x: 446, y: 126, w: 372, h: 364 },
    {
      keyGrey: true,
      scale: 2,
      clean: { scale: 3, otherBox: [270, 530, 470, 690] },
      vector: {
        frame: 744,
        henBox: [270, 530, 470, 690],
        eps: 0.3,
        smooth: 16,
        ring: true,
        lineEps: 0.9,
      },
    },
  ],
];

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  return new Promise((resolve) => (ws.onopen = () => resolve({ send, close: () => ws.close() })));
}

// Runs in the page: crop, mask, return a PNG data URL.
const CROP = `async (src, c, o) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  if (o.fit) {
    // find the logo's real edge: the box of non-white pixels around the rough crop
    const t = document.createElement('canvas');
    t.width = img.width; t.height = img.height;
    const tg = t.getContext('2d');
    tg.drawImage(img, 0, 0);
    const x0 = Math.max(0, c.x - 60), y0 = Math.max(0, c.y - 60);
    const x1 = Math.min(img.width, c.x + c.w + 60), y1 = Math.min(img.height, c.y + c.h + 60);
    const q = tg.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    let L = 1e9, T = 1e9, R = -1, B = -1;
    for (let y = 0; y < y1 - y0; y++)
      for (let x = 0; x < x1 - x0; x++) {
        const k = (y * (x1 - x0) + x) * 4;
        if (Math.min(q[k], q[k + 1], q[k + 2]) < 200) {
          if (x < L) L = x; if (x > R) R = x; if (y < T) T = y; if (y > B) B = y;
        }
      }
    const side = Math.max(R - L, B - T) + 1;
    c = { x: x0 + (L + R + 1) / 2 - side / 2, y: y0 + (T + B + 1) / 2 - side / 2, w: side, h: side, out: o.size || Math.round(side) };
  }
  const cv = document.createElement('canvas');
  const ow = c.out || c.w, oh = c.out || c.h;
  cv.width = ow; cv.height = oh;
  const g = cv.getContext('2d');
  if (o.circle) {
    g.beginPath();
    g.arc(ow / 2, oh / 2, Math.min(ow, oh) / 2 - 0.5, 0, Math.PI * 2);
    g.clip();
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, ow, oh);
  if (o.keyGrey) {
    const d = g.getImageData(0, 0, c.w, c.h), p = d.data;
    for (let i = 0; i < p.length; i += 4) {
      const r = p[i], gg = p[i + 1], b = p[i + 2];
      const sat = Math.max(r, gg, b) - Math.min(r, gg, b);
      const lum = 0.299 * r + 0.587 * gg + 0.114 * b;
      if (lum > 170) continue;                 // white hen, white text
      const a = Math.max(0, Math.min(1, (sat - 34) / 26));
      p[i + 3] = Math.round(p[i + 3] * a);
    }
    // drop specks of the wall texture: a pixel mostly surrounded by clear pixels goes too
    const A = (x, y) => (x < 0 || y < 0 || x >= c.w || y >= c.h ? 0 : p[(y * c.w + x) * 4 + 3]);
    const clear = [];
    for (let y = 0; y < c.h; y++)
      for (let x = 0; x < c.w; x++) {
        if (!A(x, y)) continue;
        let n = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (A(x + dx, y + dy) < 40) n++;
        if (n >= 15) clear.push((y * c.w + x) * 4 + 3);
      }
    for (const i of clear) p[i] = 0;
    g.putImageData(d, 0, 0);
  }
  let res = cv;
  if (o.scale && o.scale > 1) {
    // print resolution: enlarge with high-quality smoothing, then a light unsharp mask so
    // edges and lettering stay crisp. Nothing is redrawn: the same picture, more pixels.
    const W = Math.round(cv.width * o.scale), H = Math.round(cv.height * o.scale);
    const big = document.createElement('canvas');
    big.width = W; big.height = H;
    const bg = big.getContext('2d');
    bg.imageSmoothingEnabled = true;
    bg.imageSmoothingQuality = 'high';
    bg.drawImage(cv, 0, 0, W, H);
    const soft = document.createElement('canvas');
    soft.width = W; soft.height = H;
    const sg = soft.getContext('2d');
    sg.filter = 'blur(' + (o.scale * 0.6).toFixed(2) + 'px)';
    sg.drawImage(big, 0, 0);
    const a = bg.getImageData(0, 0, W, H), b = sg.getImageData(0, 0, W, H);
    const A = a.data, Bd = b.data, k = o.sharpen ?? 0.7;
    for (let i = 0; i < A.length; i += 4)
      for (let ch = 0; ch < 3; ch++) {
        const v = A[i + ch] + k * (A[i + ch] - Bd[i + ch]);
        A[i + ch] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    bg.putImageData(a, 0, 0);
    res = big;
  }
  return o.jpeg ? res.toDataURL('image/jpeg', o.jpeg) : res.toDataURL('image/png');
}`;

// Runs in the page. Rebuilds a flat-colour logo clean at a larger size: each colour area
// (navy, orange) is taken from the logo itself, its edge smoothed and re-drawn crisp, and filled
// with that area's own colours; everything else (the hen and chick) stays the original picture,
// enlarged smoothly. Same shapes, same colours, no jagged or blurred edges.
// Runs in the page. Traces a clean flat-colour logo into vector outlines (marching squares on
// each colour's own anti-aliased edge, so the outline follows the logo exactly, then lightly
// simplified). Navy and orange become SVG paths, sharp at any zoom; the hen and chick (small
// detail) stay a picture. Returns the SVG text.
async function vectorLogo(src, o) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const W = img.width,
    H = img.height;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, W, H).data;
  const isNavy = (r, gg, b) => b > r + 40 && b > gg + 20 && r < 120;
  const isOrange = (r, gg, b) => r > 170 && r > b + 70 && gg > 50 && gg < 190;
  const sums = { a: [0, 0, 0, 0], b: [0, 0, 0, 0], n: [0, 0, 0, 0] };
  const field = (test) => {
    const f = new Float32Array((W + 2) * (H + 2)); // a clear border closes every outline
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (test(px[i], px[i + 1], px[i + 2])) f[(y + 1) * (W + 2) + x + 1] = px[i + 3] / 255;
      }
    return f;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (px[i + 3] < 250) continue;
      const r = px[i],
        gg = px[i + 1],
        b = px[i + 2];
      const s = isNavy(r, gg, b)
        ? sums.n
        : isOrange(r, gg, b)
          ? x / W - y / H > 0
            ? sums.a
            : sums.b
          : null;
      if (s) {
        s[0] += r;
        s[1] += gg;
        s[2] += b;
        s[3]++;
      }
    }
  const hex = (s) =>
    '#' +
    [0, 1, 2]
      .map((c) =>
        Math.round(s[c] / s[3])
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');

  // marching squares at 0.5 → closed outlines in pixel units
  function trace(f) {
    const FW = W + 2,
      FH = H + 2,
      T = 0.5;
    const v = (x, y) => f[y * FW + x];
    const pt = new Map(); // edge key → [x, y]
    const next = new Map(); // edge key → following edge key
    const ek = (x, y, h) => (h ? 'h' : 'v') + x + ',' + y;
    const at = (k, x0, y0, x1, y1) => {
      if (!pt.has(k)) {
        const a = v(x0, y0),
          b = v(x1, y1),
          t = (T - a) / (b - a);
        pt.set(k, [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
      }
      return k;
    };
    for (let y = 0; y < FH - 1; y++)
      for (let x = 0; x < FW - 1; x++) {
        const tl = v(x, y) > T,
          tr = v(x + 1, y) > T,
          br = v(x + 1, y + 1) > T,
          bl = v(x, y + 1) > T;
        const c = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
        if (c === 0 || c === 15) continue;
        const top = () => at(ek(x, y, 1), x, y, x + 1, y);
        const bot = () => at(ek(x, y + 1, 1), x, y + 1, x + 1, y + 1);
        const lef = () => at(ek(x, y, 0), x, y, x, y + 1);
        const rig = () => at(ek(x + 1, y, 0), x + 1, y, x + 1, y + 1);
        // segments oriented so the inside is on the right (consistent winding)
        const seg = (a, b) => next.set(a(), b());
        const mid = (v(x, y) + v(x + 1, y) + v(x + 1, y + 1) + v(x, y + 1)) / 4 > T;
        switch (c) {
          case 1:
            seg(bot, lef);
            break;
          case 2:
            seg(rig, bot);
            break;
          case 3:
            seg(rig, lef);
            break;
          case 4:
            seg(top, rig);
            break;
          case 5:
            if (mid) {
              seg(top, lef);
              seg(bot, rig);
            } else {
              seg(top, rig);
              seg(bot, lef);
            }
            break;
          case 6:
            seg(top, bot);
            break;
          case 7:
            seg(top, lef);
            break;
          case 8:
            seg(lef, top);
            break;
          case 9:
            seg(bot, top);
            break;
          case 10:
            if (mid) {
              seg(lef, bot);
              seg(rig, top);
            } else {
              seg(lef, top);
              seg(rig, bot);
            }
            break;
          case 11:
            seg(rig, top);
            break;
          case 12:
            seg(lef, rig);
            break;
          case 13:
            seg(bot, rig);
            break;
          case 14:
            seg(lef, bot);
            break;
        }
      }
    const loops = [];
    const seen = new Set();
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      const loop = [];
      let k = start;
      while (k !== undefined && !seen.has(k)) {
        seen.add(k);
        const p = pt.get(k);
        loop.push([p[0] - 1, p[1] - 1]); // back to image pixels (border removed)
        k = next.get(k);
      }
      if (loop.length > 8) loops.push(loop);
    }
    return loops;
  }
  // Ramer–Douglas–Peucker on a closed loop
  function simplify(pts, eps) {
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = pts[a],
        [bx, by] = pts[b];
      const dx = bx - ax,
        dy = by - ay,
        L = Math.hypot(dx, dy) || 1;
      let best = -1,
        bd = 0;
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L;
        if (d > bd) {
          bd = d;
          best = i;
        }
      }
      if (bd > eps) {
        keep[best] = 1;
        stack.push([a, best], [best, b]);
      }
    }
    return pts.filter((_, i) => keep[i]);
  }
  // Smooth the outline (the source artwork wobbles a little along every edge) but keep real
  // corners: a point where the outline turns sharply is fixed, and smoothing runs between them.
  function smooth(loop, sigma) {
    const n = loop.length;
    if (!sigma || n < 40) return loop;
    const K = Math.max(4, Math.round(sigma * 1.2));
    const P = (i) => loop[((i % n) + n) % n];
    const corner = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const a = P(i - K),
        b = P(i),
        c = P(i + K);
      const ux = a[0] - b[0],
        uy = a[1] - b[1],
        vx = c[0] - b[0],
        vy = c[1] - b[1];
      const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
      corner[i] = cos > -0.6 ? 1 : 0; // turns more than ~53°
    }
    // keep only the sharpest point of each run of corner points
    const fixed = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!corner[i] || corner[(i - 1 + n) % n]) continue;
      let j = i,
        best = i,
        bc = 2;
      while (corner[j % n] && j < i + n) {
        const a = P(j - K),
          b = P(j),
          c = P(j + K);
        const ux = a[0] - b[0],
          uy = a[1] - b[1],
          vx = c[0] - b[0],
          vy = c[1] - b[1];
        const cs = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
        if (-cs < bc) {
          bc = -cs;
          best = j;
        } // most acute angle
        j++;
      }
      fixed[best % n] = 1;
    }
    let pts = loop.map((p) => [p[0], p[1]]);
    const r = Math.max(1, Math.round(sigma * 0.9));
    for (let pass = 0; pass < 3; pass++) {
      const out = pts.map((p) => [p[0], p[1]]);
      for (let i = 0; i < n; i++) {
        if (fixed[i]) continue;
        // average over the window, but never across a fixed corner
        let sx = pts[i][0],
          sy = pts[i][1],
          c = 1;
        for (const dir of [-1, 1])
          for (let d = 1; d <= r; d++) {
            const j = (((i + dir * d) % n) + n) % n;
            if (fixed[j]) {
              // pull toward the corner with the remaining weight so edges still meet it
              const w = r - d + 1;
              sx += pts[j][0] * w;
              sy += pts[j][1] * w;
              c += w;
              break;
            }
            sx += pts[j][0];
            sy += pts[j][1];
            c++;
          }
        out[i] = [sx / c, sy / c];
      }
      pts = out;
    }
    return pts;
  }
  // The ring is a circle drawn by hand. Find its centre and its outer and inner radius from the
  // outlines, then put every edge point that lies on the ring exactly on the true circle.
  function fitRing(loopSets) {
    const all = [].concat(...loopSets.map((ls) => [].concat(...ls)));
    const kasa = (pts) => {
      // least-squares circle: x²+y² + Dx + Ey + F = 0
      let sx = 0,
        sy = 0,
        sxx = 0,
        syy = 0,
        sxy = 0,
        sz = 0,
        sxz = 0,
        syz = 0;
      for (const [x, y] of pts) {
        const z = x * x + y * y;
        sx += x;
        sy += y;
        sxx += x * x;
        syy += y * y;
        sxy += x * y;
        sz += z;
        sxz += x * z;
        syz += y * z;
      }
      const n = pts.length;
      const A = [
          [sxx, sxy, sx],
          [sxy, syy, sy],
          [sx, sy, n],
        ],
        b = [-sxz, -syz, -sz];
      const det = (m) =>
        m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
        m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
        m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const d = det(A);
      const col = (i) => A.map((row, r) => row.map((v, c) => (c === i ? b[r] : v)));
      const D = det(col(0)) / d,
        E = det(col(1)) / d;
      return [-D / 2, -E / 2];
    };
    let c = [W / 2, H / 2],
      radii = [];
    for (let it = 0; it < 4; it++) {
      const hist = new Map();
      for (const [x, y] of all) {
        const b = Math.round(Math.hypot(x - c[0], y - c[1]) / 6);
        hist.set(b, (hist.get(b) || 0) + 1);
      }
      const peaks = [...hist.entries()].sort((a, b) => b[1] - a[1]);
      const R1 = peaks[0][0] * 6;
      const R2 = peaks.find(([b]) => Math.abs(b * 6 - R1) > R1 * 0.08)[0] * 6;
      radii = [R1, R2].sort((a, b) => b - a);
      const near = all.filter(([x, y]) =>
        radii.some((R) => Math.abs(Math.hypot(x - c[0], y - c[1]) - R) < R * 0.03),
      );
      c = kasa(near);
      // refine each radius as the median distance of its own points
      radii = radii.map((R) => {
        const ds = near
          .map(([x, y]) => Math.hypot(x - c[0], y - c[1]))
          .filter((d) => Math.abs(d - R) < R * 0.03)
          .sort((a, b) => a - b);
        return ds[ds.length >> 1];
      });
    }
    return { c, radii };
  }
  function snapRing(loop, ring) {
    const tol = o.ringTol || 0.025,
      n = loop.length;
    // which radius each point lies on (−1 = none)
    const SPAN = 40;
    const on = loop.map(([x, y], j) => {
      const d = Math.hypot(x - ring.c[0], y - ring.c[1]);
      // the edge must run along the circle here, not just pass near it (the K's stem runs
      // close to the ring on the left but at a different angle)
      const a = loop[(((j - SPAN) % n) + n) % n],
        b = loop[(j + SPAN) % n];
      const tx = b[0] - a[0],
        ty = b[1] - a[1],
        tl = Math.hypot(tx, ty) || 1;
      const along = Math.abs((tx * (x - ring.c[0]) + ty * (y - ring.c[1])) / (tl * d)) < 0.15;
      const i = along ? ring.radii.findIndex((R) => Math.abs(d - R) < R * tol) : -1;
      if (i >= 0) return i;
      // where the source picture cut the ring off flat at its edge, the ring goes on round
      // (the frame crops it back to the same straight edge)
      const edge = x < 2 || y < 2 || x > W - 3 || y > H - 3;
      return edge && Math.abs(d - ring.radii[0]) < ring.radii[0] * 0.1 ? 0 : -1;
    });
    // only long stretches along the ring count (a stroke end that merely crosses it does not)
    const MIN = 80,
      BLEND = 60;
    const w = new Float32Array(n);
    let start = on.findIndex((v, i) => v !== on[(i - 1 + n) % n]);
    if (start < 0) start = 0;
    for (let s = 0; s < n;) {
      const i0 = (start + s) % n,
        v = on[i0];
      let len = 1;
      while (len < n && on[(i0 + len) % n] === v) len++;
      if (v >= 0 && len >= MIN)
        for (let t = 0; t < len; t++)
          w[(i0 + t) % n] = Math.min(1, (Math.min(t, len - 1 - t) + 1) / BLEND);
      s += len;
    }
    return loop.map(([x, y], i) => {
      if (!w[i]) return [x, y, 0];
      const R = ring.radii[on[i]],
        dx = x - ring.c[0],
        dy = y - ring.c[1],
        d = Math.hypot(dx, dy);
      const sx = ring.c[0] + (dx / d) * R,
        sy = ring.c[1] + (dy / d) * R;
      return [x + (sx - x) * w[i], y + (sy - y) * w[i], w[i] === 1 ? 1 : 0];
    });
  }
  // simplify with a tight tolerance on the ring (keeps the curve) and a looser one elsewhere
  // (so a hand-drawn wobble along a straight stroke becomes one straight edge)
  function simplify2(pts, epsRing, epsLine) {
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = pts[a],
        [bx, by] = pts[b];
      const dx = bx - ax,
        dy = by - ay,
        L = Math.hypot(dx, dy) || 1;
      let best = -1,
        bd = 0;
      for (let i = a + 1; i < b; i++) {
        const d =
          Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) /
          L /
          (pts[i][2] ? epsRing : epsLine);
        if (d > bd) {
          bd = d;
          best = i;
        }
      }
      if (bd > 1) {
        keep[best] = 1;
        stack.push([a, best], [best, b]);
      }
    }
    return pts.filter((_, i) => keep[i]);
  }
  const k = o.frame / W; // output frame units per pixel
  let RING = null;
  const toPath = (loops) =>
    loops
      .map((l) => {
        const s = RING
          ? simplify2(snapRing(smooth(l, o.smooth || 0), RING), o.eps || 0.35, o.lineEps || 2)
          : simplify(smooth(l, o.smooth || 0), o.eps || 0.35);
        return (
          'M' + s.map(([x, y]) => (x * k).toFixed(2) + ' ' + (y * k).toFixed(2)).join('L') + 'Z'
        );
      })
      .join('');
  const navyLoops = trace(field(isNavy));
  const orangeLoops = trace(field(isOrange));
  if (o.ring) {
    RING = fitRing([navyLoops, orangeLoops]);
    console.log('ring', JSON.stringify(RING));
  }
  const navyPath = toPath(navyLoops);
  const orangePath = toPath(orangeLoops);

  // the hen and chick: only their own pixels, as a picture
  const [hx0, hy0, hx1, hy1] = o.henBox.map((v) => Math.round(v * (W / o.frame)));
  const hc = document.createElement('canvas');
  hc.width = hx1 - hx0;
  hc.height = hy1 - hy0;
  const hg = hc.getContext('2d');
  const hd = hg.createImageData(hc.width, hc.height);
  for (let y = hy0; y < hy1; y++)
    for (let x = hx0; x < hx1; x++) {
      const i = (y * W + x) * 4,
        j = ((y - hy0) * hc.width + (x - hx0)) * 4;
      if (isNavy(px[i], px[i + 1], px[i + 2]) || isOrange(px[i], px[i + 1], px[i + 2])) continue;
      for (let c = 0; c < 4; c++) hd.data[j + c] = px[i + c];
    }
  hg.putImageData(hd, 0, 0);
  const hen = hc.toDataURL('image/png');
  const F = o.frame,
    FH = (H * F) / W;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${F * 2}" height="${(FH * 2).toFixed(0)}" viewBox="0 0 ${F} ${FH.toFixed(2)}">` +
    `<defs><linearGradient id="kto" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hex(sums.a)}"/><stop offset="1" stop-color="${hex(sums.b)}"/></linearGradient></defs>` +
    `<path fill="${hex(sums.n)}" fill-rule="evenodd" d="${navyPath}"/>` +
    `<path fill="url(#kto)" fill-rule="evenodd" d="${orangePath}"/>` +
    `<image href="${hen}" x="${(hx0 * k).toFixed(2)}" y="${(hy0 * k).toFixed(2)}" width="${(hc.width * k).toFixed(2)}" height="${(hc.height * k).toFixed(2)}"/>` +
    '</svg>'
  );
}

async function cleanLogo(src, o) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const w = img.width,
    h = img.height,
    S = o.scale || 3,
    W = w * S,
    H = h * S;
  const base = document.createElement('canvas');
  base.width = w;
  base.height = h;
  const bg = base.getContext('2d');
  bg.drawImage(img, 0, 0);
  const px = bg.getImageData(0, 0, w, h).data;
  const kind = new Uint8Array(w * h); // 0 none, 1 navy, 2 orange, 3 other (hen, chick)
  const sums = { 1: [0, 0, 0, 0], 2: [0, 0, 0, 0], a: [0, 0, 0, 0], b: [0, 0, 0, 0] };
  for (let i = 0; i < w * h; i++) {
    const r = px[i * 4],
      g = px[i * 4 + 1],
      b = px[i * 4 + 2],
      a = px[i * 4 + 3];
    if (a < 60) continue;
    let k = 3;
    if (b > r + 40 && b > g + 20 && r < 120) k = 1;
    else if (r > 170 && r > b + 70 && g > 50 && g < 190) k = 2;
    kind[i] = k;
    if (k === 1 || k === 2) {
      const s = sums[k];
      s[0] += r;
      s[1] += g;
      s[2] += b;
      s[3]++;
      if (k === 2) {
        const y = Math.floor(i / w),
          x = i % w,
          t = (x - y + h) / (w + h); // top-right vs bottom-left
        const q = t > 0.5 ? sums.a : sums.b;
        q[0] += r;
        q[1] += g;
        q[2] += b;
        q[3]++;
      }
    }
  }
  // the hen box: inside it only clearly orange/navy pixels count as the logo shapes
  const [hx0, hy0, hx1, hy1] = o.otherBox;
  for (let y = hy0; y < hy1; y++)
    for (let x = hx0; x < hx1; x++) {
      const i = y * w + x;
      const r = px[i * 4],
        g = px[i * 4 + 1],
        b = px[i * 4 + 2];
      if (kind[i] === 2 && !(r > 200 && g > 70 && g < 150 && b < 90)) kind[i] = 3;
    }
  const avg = (s) => [s[0] / s[3], s[1] / s[3], s[2] / s[3]].map(Math.round);
  const navy = avg(sums[1]),
    orA = avg(sums.a),
    orB = avg(sums.b);

  // a smoothed, enlarged mask of one colour area → crisp alpha
  function mask(k) {
    const m = document.createElement('canvas');
    m.width = w;
    m.height = h;
    const mg = m.getContext('2d');
    const d = mg.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const on = kind[i] === k ? 255 : 0;
      d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = on;
      d.data[i * 4 + 3] = 255;
    }
    mg.putImageData(d, 0, 0);
    const big = document.createElement('canvas');
    big.width = W;
    big.height = H;
    const gg = big.getContext('2d');
    gg.filter = 'blur(' + (2.2 * S).toFixed(1) + 'px)';
    gg.imageSmoothingQuality = 'high';
    gg.drawImage(m, 0, 0, W, H);
    const v = gg.getImageData(0, 0, W, H).data;
    const a = new Uint8ClampedArray(W * H);
    for (let i = 0; i < W * H; i++) {
      const t = (v[i * 4] / 255 - 0.5) * 6 + 0.5; // steep edge = crisp, still anti-aliased
      a[i] = Math.max(0, Math.min(1, t)) * 255;
    }
    return a;
  }
  const mN = mask(1),
    mO = mask(2);

  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const og = out.getContext('2d');
  // the hen and chick: the original picture, smoothly enlarged, only where they are
  const other = document.createElement('canvas');
  other.width = w;
  other.height = h;
  const ot = other.getContext('2d');
  const od = ot.createImageData(w, h);
  for (let i = 0; i < w * h; i++)
    if (kind[i] === 3) for (let c = 0; c < 4; c++) od.data[i * 4 + c] = px[i * 4 + c];
  ot.putImageData(od, 0, 0);
  og.imageSmoothingQuality = 'high';
  og.drawImage(other, 0, 0, W, H);
  const res = og.getImageData(0, 0, W, H);
  const R = res.data;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const an = mN[i] / 255,
        ao = mO[i] / 255;
      if (!an && !ao) continue;
      const t = Math.max(0, Math.min(1, (x / W - y / H + 1) / 2)); // orange shading as in the logo
      const oc = [0, 1, 2].map((c) => orB[c] + (orA[c] - orB[c]) * t);
      const p = i * 4,
        base0 = R[p + 3] / 255;
      for (let c = 0; c < 3; c++) {
        let v = R[p + c] * base0 * (1 - an - ao > 0 ? 1 - an - ao : 0);
        v += navy[c] * an + oc[c] * ao;
        const aOut = Math.min(1, an + ao + base0 * Math.max(0, 1 - an - ao));
        R[p + c] = aOut ? v / aOut : 0;
      }
      R[p + 3] = Math.min(255, (an + ao + base0 * Math.max(0, 1 - an - ao)) * 255);
    }
  og.putImageData(res, 0, 0);
  return out.toDataURL('image/png');
}

(async () => {
  if (!EDGE) throw new Error('Microsoft Edge not found');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-brand-'));
  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  try {
    let page;
    for (let i = 0; i < 80 && !page; i++) {
      try {
        const targets = await (await fetch(`http://127.0.0.1:${DEBUG}/json/list`)).json();
        page = targets.find((t) => t.type === 'page');
        if (!page && i > 8)
          page = await (
            await fetch(`http://127.0.0.1:${DEBUG}/json/new?about:blank`, { method: 'PUT' })
          ).json();
      } catch {
        /* not up yet */
      }
      if (!page) await sleep(250);
    }
    if (!page) throw new Error('Edge did not open a page');
    const c = await cdp(page.webSocketDebuggerUrl);
    const data = {};
    for (const [name, file, crop, opt] of JOBS) {
      const src =
        'data:image/jpeg;base64,' + fs.readFileSync(path.join(SRC, file)).toString('base64');
      const r = await c.send('Runtime.evaluate', {
        expression: `(${CROP})(${JSON.stringify(src)}, ${JSON.stringify(crop)}, ${JSON.stringify(opt)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails) throw new Error(name + ': ' + r.exceptionDetails.text);
      let url = r.result.value;
      if (opt.clean) {
        const r2 = await c.send('Runtime.evaluate', {
          expression: `(${cleanLogo.toString()})(${JSON.stringify(url)}, ${JSON.stringify(opt.clean)})`,
          awaitPromise: true,
          returnByValue: true,
        });
        if (r2.exceptionDetails) throw new Error(name + ' clean: ' + r2.exceptionDetails.text);
        url = r2.result.value;
      }
      if (opt.vector) {
        // the PNG stays on disk; the app gets the traced vector logo (smooth at any zoom)
        fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
        const r3 = await c.send('Runtime.evaluate', {
          expression: `(${vectorLogo.toString()})(${JSON.stringify(url)}, ${JSON.stringify(opt.vector)})`,
          awaitPromise: true,
          returnByValue: true,
        });
        if (r3.exceptionDetails)
          throw new Error(name + ' vector: ' + JSON.stringify(r3.exceptionDetails).slice(0, 300));
        const svgText = r3.result.value;
        fs.writeFileSync(path.join(OUT, name + '.svg'), svgText);
        data[name] = 'data:image/svg+xml;base64,' + Buffer.from(svgText).toString('base64');
        console.log(name, 'vector', Math.round(data[name].length / 1024) + ' KB');
        continue;
      }
      fs.writeFileSync(
        path.join(OUT, name + (url.startsWith('data:image/jpeg') ? '.jpg' : '.png')),
        Buffer.from(url.split(',')[1], 'base64'),
      );
      data[name] = url;
      console.log(
        name,
        crop.w + 'x' + crop.h,
        'x' + (opt.scale || 1),
        Math.round(data[name].length / 1024) + ' KB',
      );
    }
    c.close();
    // Khosa Traders letterhead: redrawn as vector artwork (the picture is too small to print sharp).
    const KT = require('./kt-letterhead-svg');
    for (const [name, make] of [
      ['kt-head', KT.ktHead],
      ['kt-foot', KT.ktFoot],
      ['kt-pad', KT.ktPad],
    ]) {
      const svgText = make(data['kt-logo']);
      fs.writeFileSync(path.join(OUT, name + '.svg'), svgText);
      data[name] = 'data:image/svg+xml;base64,' + Buffer.from(svgText).toString('base64');
      console.log(name, 'vector', Math.round(data[name].length / 1024) + ' KB');
    }
    const js = `// Made by scripts/make-brand.js from the owner's artwork. Do not edit by hand.
(function (root) {
  const BRAND = ${JSON.stringify(data, null, 2)};
  if (typeof module !== 'undefined' && module.exports) module.exports = BRAND;
  else root.BRAND = BRAND;
})(this);
`;
    fs.writeFileSync(path.join(ROOT, 'src/brand-data.js'), js);
    console.log('wrote src/brand-data.js', Math.round(js.length / 1024) + ' KB');
  } finally {
    edge.kill();
    await sleep(500);
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      /* Edge may still hold the profile; it is in the temp folder */
    }
  }
})();
