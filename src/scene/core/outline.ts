/**
 * PNG alpha → outline polygons (pure, no DOM / three dependency).
 *
 * Pipeline: alpha mask → optional dilation (margin) → pixel-edge loop tracing →
 * collinear removal + Ramer–Douglas–Peucker simplification → outer loops with
 * their holes. Coordinates are returned in pixel space (y down); callers map
 * them to world units with `toShapeSpace`.
 */

export type Pt = [number, number];

export interface Mask {
  width: number;
  height: number;
  /** 1 = filled, 0 = empty, row-major */
  data: Uint8Array;
}

export interface OutlinePolygon {
  outer: Pt[];
  holes: Pt[][];
}

export interface RGBAImage {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** Build a mask from RGBA pixels. Pixels with alpha > threshold are filled. */
export function alphaMask(img: RGBAImage, threshold = 24, pad = 0): Mask {
  const width = img.width + pad * 2;
  const height = img.height + pad * 2;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3] > threshold) data[(y + pad) * width + x + pad] = 1;
    }
  }
  return { width, height, data };
}

/** Dilate a mask by `radius` pixels using a 3-4 chamfer distance transform (O(w·h)). */
export function dilateMask(mask: Mask, radius: number): Mask {
  if (radius <= 0) return mask;
  const { width: w, height: h } = mask;
  const INF = 1e9;
  const d = new Float64Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = mask.data[i] ? 0 : INF;
  const a = 3;
  const b = 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + a);
      if (y > 0) {
        v = Math.min(v, d[i - w] + a);
        if (x > 0) v = Math.min(v, d[i - w - 1] + b);
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + b);
      }
      d[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + a);
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + a);
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + b);
        if (x > 0) v = Math.min(v, d[i + w - 1] + b);
      }
      d[i] = v;
    }
  }
  const limit = radius * a;
  const data = new Uint8Array(w * h);
  for (let i = 0; i < d.length; i++) data[i] = d[i] <= limit ? 1 : 0;
  return { width: w, height: h, data };
}

/**
 * Trace closed loops along pixel edges. Each filled pixel contributes the edges
 * it shares with empty space, directed clockwise (screen space, y down), so
 * outer boundaries are clockwise and holes counter-clockwise.
 */
export function traceLoops(mask: Mask): Pt[][] {
  const { width: w, height: h, data } = mask;
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[y * w + x] === 1;
  const W = w + 1;
  const key = (x: number, y: number) => y * W + x;
  // edges stored as flat arrays
  const ex0: number[] = [];
  const ey0: number[] = [];
  const ex1: number[] = [];
  const ey1: number[] = [];
  const out = new Map<number, number[]>();
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const idx = ex0.length;
    ex0.push(x0);
    ey0.push(y0);
    ex1.push(x1);
    ey1.push(y1);
    const k = key(x0, y0);
    const list = out.get(k);
    if (list) list.push(idx);
    else out.set(k, [idx]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!filled(x, y)) continue;
      if (!filled(x, y - 1)) add(x, y, x + 1, y);
      if (!filled(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!filled(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!filled(x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const used = new Uint8Array(ex0.length);
  const loops: Pt[][] = [];
  for (let start = 0; start < ex0.length; start++) {
    if (used[start]) continue;
    const loop: Pt[] = [];
    let e = start;
    let guard = 0;
    while (!used[e] && guard++ < ex0.length + 4) {
      used[e] = 1;
      loop.push([ex0[e], ey0[e]]);
      const dx = ex1[e] - ex0[e];
      const dy = ey1[e] - ey0[e];
      const cands = out.get(key(ex1[e], ey1[e]));
      if (!cands) break;
      let next = -1;
      if (cands.length === 1) next = cands[0];
      else {
        // ambiguous vertex (diagonal pixels): prefer a right turn (screen space)
        // so diagonally touching pixels are kept as separate loops.
        let best = -Infinity;
        for (const c of cands) {
          if (used[c]) continue;
          const cx = ex1[c] - ex0[c];
          const cy = ey1[c] - ey0[c];
          const cross = dx * cy - dy * cx; // >0 = right turn in y-down space
          const score = cross > 0 ? 2 : cross === 0 ? 1 : 0;
          if (score > best) {
            best = score;
            next = c;
          }
        }
      }
      if (next < 0) break;
      e = next;
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

/** Signed area (shoelace). Positive = clockwise in y-down screen space. */
export function signedArea(pts: Pt[]): number {
  let s = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

function removeCollinear(pts: Pt[]): Pt[] {
  const n = pts.length;
  if (n < 4) return pts;
  const res: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[(i - 1 + n) % n];
    const c = pts[i];
    const q = pts[(i + 1) % n];
    const cross = (c[0] - p[0]) * (q[1] - c[1]) - (c[1] - p[1]) * (q[0] - c[0]);
    if (cross !== 0) res.push(c);
  }
  return res;
}

function perpDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
}

function rdp(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDist(pts[i], pts[s], pts[e]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > eps) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Simplify a closed loop. Keeps orientation. */
export function simplifyLoop(loop: Pt[], eps = 0.9): Pt[] {
  const pts = removeCollinear(loop);
  if (pts.length < 4 || eps <= 0) return pts;
  // split the closed loop at the point farthest from pts[0]
  let far = 0;
  let farD = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const a = rdp(pts.slice(0, far + 1), eps);
  const b = rdp([...pts.slice(far), pts[0]], eps);
  const res = [...a.slice(0, -1), ...b.slice(0, -1)];
  return res.length >= 3 ? res : pts;
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface OutlineOptions {
  /** alpha threshold 0..255 */
  threshold?: number;
  /** dilation in pixels (margin around the artwork) */
  dilate?: number;
  /** simplification tolerance in pixels */
  epsilon?: number;
  /** loops whose |area| is below this fraction of the image area are dropped */
  minAreaRatio?: number;
}

export interface OutlineResult {
  polygons: OutlinePolygon[];
  /** mask size including padding */
  width: number;
  height: number;
  /** padding added on each side (pixels) */
  pad: number;
}

/** Full pipeline: RGBA image → simplified polygons with holes, in padded pixel space. */
export function extractOutline(img: RGBAImage, opts: OutlineOptions = {}): OutlineResult {
  const dil = Math.max(0, Math.round(opts.dilate ?? 0));
  const pad = dil + 1;
  let mask = alphaMask(img, opts.threshold ?? 24, pad);
  mask = dilateMask(mask, dil);
  const loops = traceLoops(mask).map((l) => simplifyLoop(l, opts.epsilon ?? 0.9));
  const minArea = (opts.minAreaRatio ?? 0.002) * img.width * img.height;
  const outers: OutlinePolygon[] = [];
  const holes: Pt[][] = [];
  for (const l of loops) {
    if (l.length < 3) continue;
    const a = signedArea(l);
    if (Math.abs(a) < minArea) continue;
    if (a > 0) outers.push({ outer: l, holes: [] });
    else holes.push(l);
  }
  // assign holes to the smallest outer that contains them
  for (const hole of holes) {
    let best: OutlinePolygon | null = null;
    let bestArea = Infinity;
    for (const o of outers) {
      if (pointInPolygon(hole[0], o.outer) || pointInPolygon(centroid(hole), o.outer)) {
        const a = Math.abs(signedArea(o.outer));
        if (a < bestArea) {
          bestArea = a;
          best = o;
        }
      }
    }
    if (best) best.holes.push(hole);
  }
  outers.sort((p, q) => Math.abs(signedArea(q.outer)) - Math.abs(signedArea(p.outer)));
  return { polygons: outers, width: mask.width, height: mask.height, pad };
}

function centroid(pts: Pt[]): Pt {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
  }
  return [x / pts.length, y / pts.length];
}

/**
 * Map pixel-space polygons to shape space: origin at the image centre, y up,
 * `unitsPerPixel` scale. The original (unpadded) image spans
 * [-imgW/2, imgW/2] × [-imgH/2, imgH/2] (times unitsPerPixel).
 */
export function toShapeSpace(res: OutlineResult, unitsPerPixel: number): OutlinePolygon[] {
  const cx = res.width / 2;
  const cy = res.height / 2;
  const map = (p: Pt): Pt => [(p[0] - cx) * unitsPerPixel, (cy - p[1]) * unitsPerPixel];
  return res.polygons.map((poly) => ({
    outer: poly.outer.map(map),
    holes: poly.holes.map((h) => h.map(map)),
  }));
}

/** Axis-aligned bounds of polygons (outer loops only). */
export function polygonBounds(polys: OutlinePolygon[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of polys)
    for (const [x, y] of p.outer) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

/**
 * Rim polygons: each outer polygon gets the inner polygons it contains as holes
 * (used for coloured borders around clear acrylic). Inner holes are filled back
 * in as separate rims so islands stay correct.
 */
export function ringPolygons(outer: OutlinePolygon[], inner: OutlinePolygon[]): OutlinePolygon[] {
  return outer.map((o) => {
    const holes = inner.filter((i) => i.outer.length >= 3 && pointInPolygon(i.outer[0], o.outer)).map((i) => i.outer);
    return { outer: o.outer, holes: holes.length ? holes : o.holes };
  });
}

/** Fallback outline: rounded rectangle centred at origin (shape space, y up). */
export function roundedRectPolygon(w: number, h: number, r: number, seg = 6): OutlinePolygon {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const pts: Pt[] = [];
  const corners: [number, number, number][] = [
    [w / 2 - rr, h / 2 - rr, 0],
    [-w / 2 + rr, h / 2 - rr, Math.PI / 2],
    [-w / 2 + rr, -h / 2 + rr, Math.PI],
    [w / 2 - rr, -h / 2 + rr, (3 * Math.PI) / 2],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
  }
  return { outer: pts, holes: [] };
}
