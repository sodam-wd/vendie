import { describe, expect, it } from 'vitest';
import {
  GOODS_TYPES,
  defaultCabinetConfig,
  defaultGoodsConfig,
  defaultMachineConfig,
  defaultRoomConfig,
  type CabinetType,
  type MachineType,
} from '../../shared';
import {
  parseConfig,
  restoreCabinetConfig,
  restoreGoodsConfig,
  restoreMachineConfig,
  restoreRoomConfig,
  restoreRoomObjects,
  serializeConfig,
} from './restore';

const MACHINES: MachineType[] = ['fixed', 'category', 'random'];
const CABINETS: CabinetType[] = ['glass', 'pegboard', 'open', 'scrapboard'];
/** shared contract: shelves.heights.length === count (pegboard/scrapboard defaults carry 3 spare heights with count 0) */
const cabinetDefault = (t: CabinetType, name: string) => {
  const c = defaultCabinetConfig(t, name);
  return { ...c, shelves: { ...c.shelves, heights: c.shelves.heights.slice(0, c.shelves.count) } };
};

describe('restore keeps valid configs unchanged (all 3 + 9 + 4 + room)', () => {
  it.each(MACHINES)('machine %s', (t) => {
    const d = defaultMachineConfig(t);
    expect(restoreMachineConfig(d)).toEqual(d);
  });
  it.each(GOODS_TYPES)('goods %s', (t) => {
    const d = defaultGoodsConfig(t, 'name');
    expect(restoreGoodsConfig(d)).toEqual(d);
  });
  it.each(CABINETS)('cabinet %s', (t) => {
    const d = cabinetDefault(t, 'My shelf');
    expect(restoreCabinetConfig(d)).toEqual(d);
  });
  it('room', () => {
    const d = defaultRoomConfig();
    expect(restoreRoomConfig(d)).toEqual(d);
  });
});

describe('serialize → parse round trip (save / reload)', () => {
  it('machine with decals, shelves, display items and images', () => {
    const m = defaultMachineConfig('fixed');
    m.surfaces.left = { color: '#C8B8E0', finish: 'metal', pattern: 'heart', patternColor: '#FAF6ED', image: { kind: 'asset', assetId: 'a1' } };
    m.decals = [{ id: 'd1', surfaceId: 'front', image: { kind: 'library', file: 'sticker-heart.png' }, uv: [0.25, 0.75], scale: 1.5, rotation: 0.3 }];
    m.shelves = { count: 2, heights: [0.3, 0.7], color: '#B9D5C4' };
    m.displayItems = [{ id: 'x', refId: 'listing-1', transform: { position: [0.1, 0.2, 0], rotation: [0, 0.5, 0], scale: [1.2, 1.2, 1.2] } }];
    m.sign = { text: '안녕 Vendie', font: 'hand', color: '#897568', background: '#FAF6ED', image: { kind: 'library', file: 'logo-symbol.png' } };
    const back = parseConfig('machine', serializeConfig(m));
    expect(back).toEqual(m);
  });

  it.each(GOODS_TYPES)('goods %s with non-default options', (t) => {
    const g = defaultGoodsConfig(t, 'test');
    g.main = { image: { kind: 'asset', assetId: 'img-1' }, offset: [0.2, -0.1], scale: 1.4, rotation: 0.5 };
    const back = parseConfig('goods', serializeConfig(g));
    expect(back).toEqual(g);
  });

  it.each(CABINETS)('cabinet %s', (t) => {
    const c = cabinetDefault(t, 'x');
    c.glass.opacity = 0.4;
    c.background.pattern = 'star';
    expect(parseConfig('cabinet', serializeConfig(c))).toEqual(c);
  });

  it('serialization is stable regardless of key order', () => {
    expect(serializeConfig({ b: 1, a: { d: 2, c: 3 } })).toBe(serializeConfig({ a: { c: 3, d: 2 }, b: 1 }));
    expect(serializeConfig({ n: 0.123456789 })).toBe('{"n":0.1235}');
  });

  it('invalid JSON falls back to defaults', () => {
    expect(parseConfig('room', '{oops')).toEqual(defaultRoomConfig());
    expect(parseConfig('machine', 'null')).toEqual(defaultMachineConfig('fixed'));
  });
});

describe('restore repairs broken / tampered input', () => {
  it('clamps numbers and limits', () => {
    const m = restoreMachineConfig({
      type: 'random',
      window: { opacity: 5, borderColor: 'red' },
      shelves: { count: 99, heights: [2, -1], color: '#abc' },
      interior: { light: { intensity: 100 } },
      sign: { text: 'x'.repeat(100) },
    });
    expect(m.type).toBe('random');
    expect(m.window.opacity).toBe(0.9);
    expect(m.window.borderColor).toBe(defaultMachineConfig('random').window.borderColor);
    expect(m.shelves.count).toBe(8);
    expect(m.shelves.heights).toHaveLength(8);
    expect(m.shelves.heights[0]).toBe(1);
    expect(m.shelves.heights[1]).toBe(0);
    expect(m.shelves.color).toBe('#AABBCC');
    expect(m.interior.light.intensity).toBe(3);
    expect([...m.sign.text]).toHaveLength(24);
  });

  it('unknown types fall back, wrong-typed fields get defaults', () => {
    expect(restoreGoodsConfig({ type: 'capsule' }).type).toBe('image');
    expect(restoreCabinetConfig({ type: 'nope' }, 'open').type).toBe('open');
    const k = restoreGoodsConfig({ type: 'keyring', thickness: 'thick', hook: { shape: 'triangle', position: [5, -5] } });
    expect(k.type === 'keyring' && k.thickness).toBe(3);
    expect(k.type === 'keyring' && k.hook.shape).toBe('ring');
    expect(k.type === 'keyring' && k.hook.position).toEqual([1, -1]);
  });

  it('rejects unsafe image refs (paths / urls / svg)', () => {
    const m = restoreMachineConfig({
      decals: [
        { id: 'a', surfaceId: 'front', image: { kind: 'library', file: '../secret.png' }, uv: [0.5, 0.5], scale: 1, rotation: 0 },
        { id: 'b', surfaceId: 'front', image: { kind: 'library', file: 'https://x/y.png' }, uv: [0.5, 0.5], scale: 1, rotation: 0 },
        { id: 'c', surfaceId: 'front', image: { kind: 'library', file: 'icon.svg' }, uv: [0.5, 0.5], scale: 1, rotation: 0 },
        { id: 'd', surfaceId: 'nowhere', image: { kind: 'asset', assetId: 'ok' }, uv: [0.5, 0.5], scale: 1, rotation: 0 },
        { id: 'e', surfaceId: 'top', image: { kind: 'asset', assetId: 'ok' }, uv: [3, -2], scale: 99, rotation: 0 },
      ],
    });
    expect(m.decals.map((d) => d.id)).toEqual(['e']);
    expect(m.decals[0].uv).toEqual([1, 0]);
    expect(m.decals[0].scale).toBe(4);
  });

  it('decal count is limited', () => {
    const decals = Array.from({ length: 50 }, (_, i) => ({ id: `d${i}`, surfaceId: 'front', image: { kind: 'asset', assetId: 'a' }, uv: [0.5, 0.5], scale: 1, rotation: 0 }));
    expect(restoreMachineConfig({ decals }).decals.length).toBe(30);
  });

  it('restore is idempotent', () => {
    const junk = { type: 'category', surfaces: { front: { color: '#123', pattern: 'zigzag', finish: 'shiny' } }, decals: 'no' };
    const once = restoreMachineConfig(junk);
    expect(restoreMachineConfig(once)).toEqual(once);
    expect(once.surfaces.front).toEqual({ color: '#112233', finish: 'glossy', pattern: 'none' });
  });

  it('room objects: invalid entries dropped, transforms clamped', () => {
    const objs = restoreRoomObjects([
      { id: 'm', objectType: 'machine', objectId: 'abc', transform: { position: [100, 0, -100], rotation: [0, 1, 0], scale: [1, 1, 1] } },
      { id: 'x', objectType: 'spaceship' },
      'garbage',
      { objectType: 'furniture', objectId: 'plant' },
    ]);
    expect(objs.map((o) => o.objectType)).toEqual(['machine', 'furniture']);
    expect(objs[0].transform.position).toEqual([4, 0, -4]);
    expect(objs[1].transform).toEqual({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
  });
});
