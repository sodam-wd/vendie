/** Machine dimensions and per-type front layout (pure; shared by model and tests). */
import type { DisplayItem, MachineSurfaceId, MachineType, ShelfConfig, Transform, Vec3 } from '../../shared';
import type { FaceFrame } from '../core/transform';

export const MACHINE_W = 1.2;
export const MACHINE_H = 2;
export const MACHINE_D = 0.8;
export const PANEL_T = 0.04;
export const WALL_T = 0.03;

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface MachineLayout {
  window: Rect;
  outlet: Rect;
  sign: { y: number; h: number };
  coinSlot: Vec3;
  mainButton: Vec3 | null;
  dial: Vec3 | null;
  keypad: Rect | null;
  categoryRow: Rect | null;
}

/** All three types keep the same rectangular body; the front layout differs. */
export function machineLayout(type: MachineType): MachineLayout {
  const z = MACHINE_D / 2;
  const outlet = { x0: -0.34, y0: 0.18, x1: 0.34, y1: 0.42 };
  const sign = { y: 1.83, h: 0.22 };
  switch (type) {
    case 'fixed':
      return {
        window: { x0: -0.52, y0: 0.62, x1: 0.24, y1: 1.66 },
        outlet,
        sign,
        coinSlot: [0.42, 1.48, z],
        mainButton: [0.42, 0.76, z],
        dial: null,
        keypad: { x0: 0.31, y0: 0.92, x1: 0.53, y1: 1.34 },
        categoryRow: null,
      };
    case 'category':
      return {
        window: { x0: -0.52, y0: 1.02, x1: 0.52, y1: 1.66 },
        outlet,
        sign,
        coinSlot: [0.44, 0.6, z],
        mainButton: null,
        dial: null,
        keypad: null,
        categoryRow: { x0: -0.52, y0: 0.66, x1: 0.32, y1: 0.94 },
      };
    case 'random':
      return {
        window: { x0: -0.36, y0: 1.12, x1: 0.36, y1: 1.64 },
        outlet,
        sign,
        coinSlot: [0.4, 0.84, z],
        mainButton: null,
        dial: [0, 0.8, z],
        keypad: null,
        categoryRow: null,
      };
  }
}

/** Decal frames for the five editable outer surfaces (origin at floor centre). */
export function surfaceFrame(id: MachineSurfaceId): FaceFrame {
  const W = MACHINE_W;
  const H = MACHINE_H;
  const D = MACHINE_D;
  switch (id) {
    case 'front':
      return { center: [0, H / 2, D / 2 + 0.001], rotation: [0, 0, 0], width: W, height: H };
    case 'back':
      return { center: [0, H / 2, -D / 2 - 0.001], rotation: [0, Math.PI, 0], width: W, height: H };
    case 'left':
      return { center: [-W / 2 - 0.001, H / 2, 0], rotation: [0, -Math.PI / 2, 0], width: D, height: H };
    case 'right':
      return { center: [W / 2 + 0.001, H / 2, 0], rotation: [0, Math.PI / 2, 0], width: D, height: H };
    case 'top':
      return { center: [0, H + 0.001, 0], rotation: [-Math.PI / 2, 0, 0], width: W, height: D };
  }
}

export const ITEM_SCALE = 0.17;

/**
 * Automatic placement of listings in the window, local to the window centre
 * (x right, y up, z towards the glass). Items sit on shelves (fixed type) or
 * in a grid. Saved displayItems override these per listing.
 */
export function autoDisplayTransforms(type: MachineType, win: Rect, shelves: ShelfConfig, ids: string[]): Map<string, Transform> {
  const out = new Map<string, Transform>();
  if (!ids.length) return out;
  const w = win.x1 - win.x0;
  const h = win.y1 - win.y0;
  // rows: base y (shelf top) and the free height above it
  let rows: { base: number; gap: number }[];
  if (type === 'fixed' && shelves.count > 0) {
    const bases = [...shelves.heights].sort((a, b) => a - b).map((f) => -h / 2 + f * h + 0.01);
    rows = bases.map((b, i) => ({ base: b, gap: (i + 1 < bases.length ? bases[i + 1] - 0.01 : h / 2) - b }));
  } else {
    const n = type === 'random' ? 2 : Math.max(1, Math.min(3, Math.ceil(ids.length / 5)));
    const gap = (h - 0.02) / n;
    rows = Array.from({ length: n }, (_, i) => ({ base: -h / 2 + 0.01 + i * gap, gap }));
  }
  rows = rows.filter((r) => r.gap >= ITEM_SCALE * 0.8);
  if (!rows.length) rows = [{ base: -h / 2 + 0.01, gap: h - 0.02 }];
  const perRow = Math.max(1, Math.ceil(ids.length / rows.length));
  const step = w / perRow;
  ids.forEach((id, i) => {
    const r = rows[Math.min(Math.floor(i / perRow), rows.length - 1)];
    const c = i % perRow;
    // fill ~68% of the free shelf height, limited by the slot width
    const size = Math.max(ITEM_SCALE * 0.6, Math.min(r.gap * 0.68, step * 0.9, ITEM_SCALE * 2.2));
    const k = Math.round((size / ITEM_SCALE) * 1e4) / 1e4;
    const jitter = type === 'random' ? ((i * 37) % 7) / 7 - 0.5 : 0;
    out.set(id, {
      position: [-w / 2 + step * (c + 0.5), r.base + size / 2 + 0.004, 0.05 + jitter * 0.05],
      rotation: [0, type === 'random' ? jitter * 0.8 : 0, type === 'random' ? jitter * 0.5 : 0],
      scale: [k, k, k],
    });
  });
  return out;
}

/** Merge saved display items with auto layout: saved transform wins, unknown refs dropped. */
export function resolveDisplayTransforms(
  type: MachineType,
  win: Rect,
  shelves: ShelfConfig,
  ids: string[],
  saved: DisplayItem[],
): Map<string, Transform> {
  const auto = autoDisplayTransforms(type, win, shelves, ids);
  if (type !== 'fixed') return auto;
  for (const d of saved) if (auto.has(d.refId)) auto.set(d.refId, d.transform);
  return auto;
}

/** Replace/insert the display item for a listing. */
export function upsertDisplayItem(items: DisplayItem[], refId: string, transform: Transform): DisplayItem[] {
  const idx = items.findIndex((d) => d.refId === refId);
  if (idx >= 0) return items.map((d, i) => (i === idx ? { ...d, transform } : d));
  return [...items, { id: `disp-${refId}`, refId, transform }];
}

/** Bounds for dragging items inside the window (window-local). */
export function windowBounds(win: Rect) {
  const w = win.x1 - win.x0;
  const h = win.y1 - win.y0;
  const half = ITEM_SCALE / 2;
  return {
    min: [-w / 2 + half * 0.6, -h / 2 + half * 0.6, -0.22] as Vec3,
    max: [w / 2 - half * 0.6, h / 2 - half * 0.6, 0.2] as Vec3,
    minScale: 0.5,
    maxScale: 2.5,
  };
}
