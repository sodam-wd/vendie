/** three.js Shape / geometry helpers. */
import { ExtrudeGeometry, Path, Shape, ShapeGeometry, ShapeUtils, Vector2, type BufferGeometry } from 'three';
import type { OutlinePolygon, Pt } from './outline';

function toVec(pts: Pt[]): Vector2[] {
  return pts.map(([x, y]) => new Vector2(x, y));
}

/** Polygons (shape space, y up) → three Shapes with holes. Orientation is normalised. */
export function polygonsToShapes(polys: OutlinePolygon[]): Shape[] {
  return polys.map((p) => {
    let outer = toVec(p.outer);
    if (ShapeUtils.isClockWise(outer)) outer = outer.reverse();
    const shape = new Shape(outer);
    for (const h of p.holes) {
      let hole = toVec(h);
      if (!ShapeUtils.isClockWise(hole)) hole = hole.reverse();
      shape.holes.push(new Path(hole));
    }
    return shape;
  });
}

/**
 * Extrude shapes centred on z (front face at +depth/2). UVs are remapped so the
 * front/back caps span [0,1] over `uvBounds` (defaults to the shape bounds).
 */
export function extrudeCentered(
  shapes: Shape | Shape[],
  depth: number,
  opts: { bevel?: number; curveSegments?: number; uvBounds?: { minX: number; minY: number; maxX: number; maxY: number } } = {},
): ExtrudeGeometry {
  const bevel = opts.bevel ?? 0;
  const g = new ExtrudeGeometry(shapes, {
    depth: Math.max(0.0005, depth - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: opts.curveSegments ?? 12,
  });
  g.translate(0, 0, -depth / 2 + bevel);
  remapPlanarUV(g, opts.uvBounds);
  return g;
}

/** Planar XY UV projection over bounds (used for caps; sides get stretched, which is fine for thin pieces). */
export function remapPlanarUV(g: BufferGeometry, b?: { minX: number; minY: number; maxX: number; maxY: number }) {
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const minX = b?.minX ?? bb.min.x;
  const minY = b?.minY ?? bb.min.y;
  const w = (b?.maxX ?? bb.max.x) - minX || 1;
  const h = (b?.maxY ?? bb.max.y) - minY || 1;
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  if (!uv) return;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - minX) / w, (pos.getY(i) - minY) / h);
  uv.needsUpdate = true;
}

export function flatShape(shapes: Shape | Shape[], uvBounds?: { minX: number; minY: number; maxX: number; maxY: number }): ShapeGeometry {
  const g = new ShapeGeometry(shapes, 12);
  remapPlanarUV(g, uvBounds);
  return g;
}

export function roundedRectShape(w: number, h: number, r: number): Shape {
  const s = new Shape();
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + rr, y);
  s.lineTo(x + w - rr, y);
  s.quadraticCurveTo(x + w, y, x + w, y + rr);
  s.lineTo(x + w, y + h - rr);
  s.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  s.lineTo(x + rr, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - rr);
  s.lineTo(x, y + rr);
  s.quadraticCurveTo(x, y, x + rr, y);
  return s;
}

export function rectPath(w: number, h: number, cx = 0, cy = 0): Path {
  const p = new Path();
  p.moveTo(cx - w / 2, cy - h / 2);
  p.lineTo(cx - w / 2, cy + h / 2);
  p.lineTo(cx + w / 2, cy + h / 2);
  p.lineTo(cx + w / 2, cy - h / 2);
  p.closePath();
  return p;
}

export function circlePath(r: number, cx = 0, cy = 0): Path {
  const p = new Path();
  p.absarc(cx, cy, r, 0, Math.PI * 2, true);
  return p;
}

export function heartShape(size: number): Shape {
  const s = new Shape();
  const k = size;
  s.moveTo(0, -0.45 * k);
  s.bezierCurveTo(-0.15 * k, -0.3 * k, -0.5 * k, -0.1 * k, -0.5 * k, 0.15 * k);
  s.bezierCurveTo(-0.5 * k, 0.4 * k, -0.2 * k, 0.5 * k, 0, 0.28 * k);
  s.bezierCurveTo(0.2 * k, 0.5 * k, 0.5 * k, 0.4 * k, 0.5 * k, 0.15 * k);
  s.bezierCurveTo(0.5 * k, -0.1 * k, 0.15 * k, -0.3 * k, 0, -0.45 * k);
  return s;
}

export function starShape(outer: number, inner = outer * 0.48, points = 5): Shape {
  const s = new Shape();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = Math.PI / 2 + (i * Math.PI) / points;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  return s;
}

export function ellipseShape(rx: number, ry: number): Shape {
  const s = new Shape();
  s.absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, 0);
  return s;
}
