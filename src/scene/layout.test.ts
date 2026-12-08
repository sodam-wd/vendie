import { describe, expect, it } from 'vitest';
import { defaultCabinetConfig, defaultMachineConfig, type CabinetType, type MachineType, type Transform } from '../shared';
import { ITEM_SCALE, MACHINE_H, MACHINE_W, autoDisplayTransforms, machineLayout, resolveDisplayTransforms, upsertDisplayItem, windowBounds } from './machine/layout';
import { CABINET_ITEM_SIZE, cabinetBounds, cabinetDims, suggestPlacement } from './cabinet/layout';
import { clampTransform } from './core/transform';

const TYPES: MachineType[] = ['fixed', 'category', 'random'];

describe('machine layout', () => {
  it.each(TYPES)('%s: window and outlet inside the body and not overlapping', (t) => {
    const L = machineLayout(t);
    for (const r of [L.window, L.outlet]) {
      expect(r.x0).toBeGreaterThanOrEqual(-MACHINE_W / 2);
      expect(r.x1).toBeLessThanOrEqual(MACHINE_W / 2);
      expect(r.y0).toBeGreaterThan(0);
      expect(r.y1).toBeLessThan(MACHINE_H);
    }
    expect(L.outlet.y1).toBeLessThan(L.window.y0);
    expect(L.sign.y - L.sign.h / 2).toBeGreaterThan(L.window.y1);
  });

  it('three types have different fronts', () => {
    const [f, c, r] = TYPES.map(machineLayout);
    expect(f.keypad).not.toBeNull();
    expect(c.categoryRow).not.toBeNull();
    expect(r.dial).not.toBeNull();
    expect(f.window).not.toEqual(c.window);
    expect(c.window).not.toEqual(r.window);
  });

  it.each(TYPES)('%s: auto layout keeps every item inside the window bounds', (t) => {
    const cfg = defaultMachineConfig(t);
    const L = machineLayout(t);
    const ids = Array.from({ length: 9 }, (_, i) => `l${i}`);
    const map = autoDisplayTransforms(t, L.window, cfg.shelves, ids);
    expect(map.size).toBe(9);
    const b = windowBounds(L.window);
    for (const tr of map.values()) expect(clampTransform(tr, b).position).toEqual(tr.position.map((v) => Math.round(v * 1e4) / 1e4));
  });

  it('fixed: auto-placed items fill 60–70% of the shelf gap', () => {
    const cfg = defaultMachineConfig('fixed');
    const L = machineLayout('fixed');
    const h = L.window.y1 - L.window.y0;
    const gap = (cfg.shelves.heights[1] - cfg.shelves.heights[0]) * h - 0.01;
    const t = autoDisplayTransforms('fixed', L.window, cfg.shelves, ['a', 'b', 'c']).get('a')!;
    const size = t.scale[0] * ITEM_SCALE;
    expect(size / gap).toBeGreaterThanOrEqual(0.6);
    expect(size / gap).toBeLessThanOrEqual(0.7);
  });

  it('saved display items override the auto layout (fixed only) and unknown refs are ignored', () => {
    const cfg = defaultMachineConfig('fixed');
    const L = machineLayout('fixed');
    const saved: Transform = { position: [0.1, 0.1, 0], rotation: [0, 1, 0], scale: [1.5, 1.5, 1.5] };
    cfg.displayItems = [
      { id: 'a', refId: 'l1', transform: saved },
      { id: 'b', refId: 'gone', transform: saved },
    ];
    const m = resolveDisplayTransforms('fixed', L.window, cfg.shelves, ['l0', 'l1'], cfg.displayItems);
    expect(m.get('l1')).toEqual(saved);
    expect(m.has('gone')).toBe(false);
    const other = resolveDisplayTransforms('random', machineLayout('random').window, cfg.shelves, ['l1'], cfg.displayItems);
    expect(other.get('l1')).not.toEqual(saved);
  });

  it('upsertDisplayItem replaces or appends', () => {
    const t1: Transform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    const t2: Transform = { position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    const a = upsertDisplayItem([], 'l1', t1);
    expect(a).toHaveLength(1);
    const b = upsertDisplayItem(a, 'l1', t2);
    expect(b).toHaveLength(1);
    expect(b[0].transform).toEqual(t2);
    expect(upsertDisplayItem(b, 'l2', t1)).toHaveLength(2);
  });
});

describe('cabinet layout', () => {
  const CT: CabinetType[] = ['glass', 'pegboard', 'open', 'scrapboard'];
  it.each(CT)('%s: suggested placements stay in bounds and do not overlap', (t) => {
    const cfg = defaultCabinetConfig(t);
    const b = cabinetBounds(t);
    const placed: Transform[] = [];
    for (let i = 0; i < 6; i++) placed.push(suggestPlacement(cfg, placed));
    for (const p of placed) {
      for (let k = 0; k < 3; k++) {
        expect(p.position[k]).toBeGreaterThanOrEqual(b.min[k] - 1e-6);
        expect(p.position[k]).toBeLessThanOrEqual(b.max[k] + 1e-6);
      }
    }
    const keys = new Set(placed.map((p) => p.position.join(',')));
    expect(keys.size).toBe(placed.length);
  });

  it('glass: first suggested item fills 60–70% of the floor row', () => {
    const cfg = defaultCabinetConfig('glass');
    const d = cabinetDims('glass');
    const t = suggestPlacement(cfg, []);
    const firstShelf = d.floorY + cfg.shelves.heights[0] * (d.h - d.t - d.floorY);
    const gap = firstShelf - 0.012 - d.floorY;
    const ratio = (t.scale[0] * CABINET_ITEM_SIZE) / gap;
    expect(ratio).toBeGreaterThanOrEqual(0.6);
    expect(ratio).toBeLessThanOrEqual(0.7);
  });

  it('bounds lie inside the cabinet', () => {
    for (const t of CT) {
      const d = cabinetDims(t);
      const b = cabinetBounds(t);
      expect(b.max[0]).toBeLessThan(d.w / 2);
      expect(b.max[1]).toBeLessThan(d.h);
      expect(b.min[1]).toBeGreaterThan(0);
    }
  });
});
