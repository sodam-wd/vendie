import { describe, expect, it } from 'vitest';
import { alphaMask, dilateMask, extractOutline, polygonBounds, ringPolygons, signedArea, simplifyLoop, toShapeSpace, traceLoops, type RGBAImage } from './outline';

/** Build an RGBA image from rows of '#' (opaque) and '.' (transparent). */
function img(rows: string[]): RGBAImage {
  const h = rows.length;
  const w = rows[0].length;
  const data = new Uint8ClampedArray(w * h * 4);
  rows.forEach((r, y) =>
    [...r].forEach((ch, x) => {
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 200;
      data[i + 3] = ch === '#' ? 255 : 0;
    }),
  );
  return { width: w, height: h, data };
}

function filled(w: number, h: number, fn: (x: number, y: number) => boolean): RGBAImage {
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let r = '';
    for (let x = 0; x < w; x++) r += fn(x, y) ? '#' : '.';
    rows.push(r);
  }
  return img(rows);
}

describe('outline extraction', () => {
  it('square → one clockwise outer loop simplified to 4 corners', () => {
    const res = extractOutline(filled(20, 20, (x, y) => x >= 5 && x < 15 && y >= 5 && y < 15), { minAreaRatio: 0 });
    expect(res.polygons).toHaveLength(1);
    const p = res.polygons[0];
    expect(p.holes).toHaveLength(0);
    expect(p.outer).toHaveLength(4);
    expect(signedArea(p.outer)).toBeCloseTo(100);
  });

  it('ring → outer with one hole', () => {
    const res = extractOutline(
      filled(30, 30, (x, y) => {
        const d = Math.hypot(x - 15, y - 15);
        return d < 12 && d > 6;
      }),
      { minAreaRatio: 0 },
    );
    expect(res.polygons).toHaveLength(1);
    expect(res.polygons[0].holes).toHaveLength(1);
    expect(signedArea(res.polygons[0].holes[0])).toBeLessThan(0);
  });

  it('separate islands → separate polygons, largest first', () => {
    const res = extractOutline(filled(40, 20, (x, y) => (x >= 2 && x < 12 && y >= 2 && y < 12) || (x >= 25 && x < 30 && y >= 5 && y < 10)), {
      minAreaRatio: 0,
    });
    expect(res.polygons).toHaveLength(2);
    expect(Math.abs(signedArea(res.polygons[0].outer))).toBeGreaterThan(Math.abs(signedArea(res.polygons[1].outer)));
  });

  it('diagonally touching pixels stay separate loops', () => {
    const loops = traceLoops(alphaMask(img(['#.', '.#'])));
    expect(loops).toHaveLength(2);
    loops.forEach((l) => expect(signedArea(l)).toBe(1));
  });

  it('tiny specks are dropped by minAreaRatio', () => {
    const res = extractOutline(filled(50, 50, (x, y) => (x >= 10 && x < 40 && y >= 10 && y < 40) || (x === 2 && y === 2)), {
      minAreaRatio: 0.002,
    });
    expect(res.polygons).toHaveLength(1);
  });

  it('dilation grows the outline by about the margin', () => {
    const base = filled(20, 20, (x, y) => x >= 8 && x < 12 && y >= 8 && y < 12);
    const a = extractOutline(base, { minAreaRatio: 0 });
    const b = extractOutline(base, { dilate: 3, minAreaRatio: 0 });
    const ba = polygonBounds(toShapeSpace(a, 1));
    const bb = polygonBounds(toShapeSpace(b, 1));
    expect(bb.maxX - bb.minX).toBeCloseTo(ba.maxX - ba.minX + 6, 0);
    expect(b.pad).toBe(4);
  });

  it('dilateMask keeps filled pixels and fills neighbours', () => {
    const m = alphaMask(img(['.....', '.....', '..#..', '.....', '.....']));
    const d = dilateMask(m, 1);
    expect(d.data[2 * 5 + 2]).toBe(1);
    expect(d.data[2 * 5 + 3]).toBe(1);
    expect(d.data[0]).toBe(0);
  });

  it('fully transparent image → no polygons; fully opaque (JPG) → rectangle', () => {
    expect(extractOutline(filled(10, 10, () => false)).polygons).toHaveLength(0);
    const full = extractOutline(filled(10, 8, () => true));
    expect(full.polygons).toHaveLength(1);
    expect(full.polygons[0].outer).toHaveLength(4);
  });

  it('toShapeSpace centres the image and flips y', () => {
    const res = extractOutline(filled(10, 10, () => true));
    const polys = toShapeSpace(res, 0.1);
    const b = polygonBounds(polys);
    expect(b.minX).toBeCloseTo(-0.5);
    expect(b.maxX).toBeCloseTo(0.5);
    expect(b.minY).toBeCloseTo(-0.5);
    expect(b.maxY).toBeCloseTo(0.5);
  });

  it('ringPolygons turns the inner outline into holes of the dilated outline (charm border rim)', () => {
    const base = filled(30, 30, (x, y) => x >= 10 && x < 20 && y >= 10 && y < 20);
    const inner = toShapeSpace(extractOutline(base, { dilate: 2, minAreaRatio: 0 }), 1);
    const outer = toShapeSpace(extractOutline(base, { dilate: 5, minAreaRatio: 0 }), 1);
    const ring = ringPolygons(outer, inner);
    expect(ring).toHaveLength(1);
    expect(ring[0].holes).toHaveLength(1);
    expect(ring[0].holes[0]).toEqual(inner[0].outer);
  });

  it('simplifyLoop reduces a staircase diagonal', () => {
    const tri = extractOutline(filled(40, 40, (x, y) => x <= y), { epsilon: 0 }).polygons[0].outer.length;
    const simp = extractOutline(filled(40, 40, (x, y) => x <= y), { epsilon: 1 }).polygons[0].outer.length;
    expect(simp).toBeLessThan(tri);
    expect(simp).toBeLessThanOrEqual(6);
    expect(simplifyLoop([[0, 0], [1, 0], [1, 1]])).toHaveLength(3);
  });
});
