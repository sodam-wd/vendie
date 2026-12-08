/** Cabinet dimensions, bounds and placement helpers (pure). */
import type { CabinetConfig, CabinetType, Transform, Vec3 } from '../../shared';
import type { Bounds } from '../core/transform';

export interface CabinetDims {
  w: number;
  h: number;
  d: number;
  /** y of the lowest usable surface */
  floorY: number;
  /** thickness of frame boards */
  t: number;
}

export function cabinetDims(type: CabinetType): CabinetDims {
  switch (type) {
    case 'glass':
      return { w: 1.4, h: 1.8, d: 0.5, floorY: 0.1, t: 0.05 };
    case 'open':
      return { w: 1.4, h: 1.7, d: 0.42, floorY: 0.1, t: 0.05 };
    case 'pegboard':
      return { w: 1.4, h: 1.7, d: 0.16, floorY: 0.25, t: 0.04 };
    case 'scrapboard':
      return { w: 1.4, h: 1.5, d: 0.1, floorY: 0.25, t: 0.06 };
  }
}

/** Default goods size inside cabinets: item transform scale 1 = this many units tall. */
export const CABINET_ITEM_SIZE = 0.28;

/** Allowed region for item centres (cabinet space, floor origin). */
export function cabinetBounds(type: CabinetType): Bounds {
  const d = cabinetDims(type);
  const half = CABINET_ITEM_SIZE / 2;
  const inner = { x: d.w / 2 - d.t - half * 0.5, y0: d.floorY + half * 0.5, y1: d.h - d.t - half * 0.5 };
  const z =
    type === 'glass' || type === 'open'
      ? { min: -d.d / 2 + d.t + half * 0.4, max: d.d / 2 - half * 0.4 - (type === 'glass' ? 0.04 : 0) }
      : { min: d.d / 2 + 0.02, max: d.d / 2 + 0.2 };
  return {
    min: [-inner.x, inner.y0, z.min] as Vec3,
    max: [inner.x, inner.y1, z.max] as Vec3,
    minScale: 0.3,
    maxScale: 3,
  };
}

/** World y of each shelf top (sorted bottom → top). */
export function shelfYs(cfg: CabinetConfig): number[] {
  const d = cabinetDims(cfg.type);
  const span = d.h - d.t - d.floorY;
  return [...cfg.shelves.heights].sort((a, b) => a - b).map((f) => d.floorY + f * span);
}

/**
 * Suggest a transform for a newly displayed item: next free slot on the floor or
 * shelves (glass/open), or a grid position on boards (pegboard/scrapboard).
 */
export function suggestPlacement(cfg: CabinetConfig, existing: Transform[]): Transform {
  const d = cabinetDims(cfg.type);
  const b = cabinetBounds(cfg.type);
  const occupied = (x: number, y: number, size: number) =>
    existing.some((t) => Math.abs(t.position[0] - x) < size * 0.7 && Math.abs(t.position[1] - y) < size * 0.7);
  // rows: base y + free height; items fill ~68% of the free height
  let rows: { base: number; gap: number }[];
  let z: number;
  if (cfg.type === 'glass' || cfg.type === 'open') {
    const bases = [d.floorY, ...shelfYs(cfg)];
    rows = bases.map((y, i) => ({ base: y + 0.006, gap: (i + 1 < bases.length ? bases[i + 1] - 0.012 : d.h - d.t) - y }));
    z = 0;
  } else {
    const gap = CABINET_ITEM_SIZE * 1.9;
    rows = [];
    for (let top = d.h - d.t; top - gap >= d.floorY; top -= gap) rows.push({ base: top - gap, gap });
    z = cfg.type === 'pegboard' ? d.d / 2 + 0.06 : d.d / 2 + 0.025;
  }
  rows = rows.filter((r) => r.gap > CABINET_ITEM_SIZE * 0.7);
  for (const r of rows) {
    const size = Math.min(r.gap * 0.68, CABINET_ITEM_SIZE * 2.2);
    const k = r4(size / CABINET_ITEM_SIZE);
    const y = r.base + size / 2;
    const step = size * 1.15;
    const x0 = b.min[0] + size / 2 - CABINET_ITEM_SIZE * 0.25;
    for (let x = x0; x <= b.max[0] + 1e-6; x += step) {
      if (!occupied(x, y, size)) return { position: [r4(x), r4(Math.min(y, b.max[1])), r4(z)], rotation: [0, 0, 0], scale: [k, k, k] };
    }
  }
  const r0 = rows[0];
  const size = r0 ? Math.min(r0.gap * 0.68, CABINET_ITEM_SIZE * 2.2) : CABINET_ITEM_SIZE;
  const k = r4(size / CABINET_ITEM_SIZE);
  return { position: [0, r4(r0 ? r0.base + size / 2 : b.min[1]), r4(z)], rotation: [0, 0, 0], scale: [k, k, k] };
}
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
