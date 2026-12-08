/**
 * Config restore / serialization (pure).
 * Any persisted config (possibly older, partial or tampered) is turned into a
 * valid config: unknown types fall back, numbers are clamped, missing fields
 * come from the shared defaults. Rendering always goes through these.
 */
import {
  CONFIG_SCHEMA_VERSION,
  GOODS_TYPES,
  LIMITS,
  MACHINE_SURFACES,
  defaultCabinetConfig,
  defaultGoodsConfig,
  defaultMachineConfig,
  defaultRoomConfig,
  type CabinetConfig,
  type CabinetType,
  type Decal,
  type DisplayItem,
  type GoodsConfig,
  type GoodsType,
  type ImagePlacement,
  type ImageRef,
  type LightConfig,
  type MachineConfig,
  type MachineType,
  type MaterialFinish,
  type PatternId,
  type RoomConfig,
  type RoomObject,
  type RoomObjectType,
  type ShelfConfig,
  type SurfaceMaterial,
  type Transform,
} from '../../shared';
import { PATTERN_IDS } from './patterns';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function num(v: unknown, def: number, lo = -Infinity, hi = Infinity): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : def;
}

export function int(v: unknown, def: number, lo: number, hi: number): number {
  return Math.round(num(v, def, lo, hi));
}

export function str(v: unknown, def: string, maxLen = 200): string {
  return typeof v === 'string' ? [...v].slice(0, maxLen).join('') : def;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
export function color(v: unknown, def: string): string {
  if (typeof v === 'string') {
    const t = v.trim();
    if (HEX.test(t)) return t.toUpperCase();
    if (/^#[0-9a-fA-F]{3}$/.test(t))
      return `#${t
        .slice(1)
        .split('')
        .map((c) => c + c)
        .join('')}`.toUpperCase();
  }
  return def;
}

export function oneOf<T extends string>(v: unknown, allowed: readonly T[], def: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : def;
}

function bool(v: unknown, def: boolean): boolean {
  return typeof v === 'boolean' ? v : def;
}

/** Library file names must be plain names (no path traversal / URLs). */
const LIB_FILE = /^[a-z0-9][a-z0-9._-]*\.(png|jpe?g|webp)$/i;

export function imageRef(v: unknown): ImageRef | null {
  if (!isObj(v)) return null;
  if (v.kind === 'asset' && typeof v.assetId === 'string' && v.assetId.length > 0 && v.assetId.length <= 64)
    return { kind: 'asset', assetId: v.assetId };
  if (v.kind === 'library' && typeof v.file === 'string' && LIB_FILE.test(v.file)) return { kind: 'library', file: v.file };
  return null;
}

function vec2(v: unknown, def: [number, number], lo: number, hi: number): [number, number] {
  const a = Array.isArray(v) ? v : [];
  return [num(a[0], def[0], lo, hi), num(a[1], def[1], lo, hi)];
}

const FINISHES: MaterialFinish[] = ['matte', 'glossy', 'metal'];

export function surface(v: unknown, def: SurfaceMaterial): SurfaceMaterial {
  const o = obj(v);
  const res: SurfaceMaterial = {
    color: color(o.color, def.color),
    finish: oneOf(o.finish, FINISHES, def.finish),
    pattern: oneOf<PatternId>(o.pattern, PATTERN_IDS, def.pattern),
  };
  const pc = o.patternColor ?? def.patternColor;
  if (pc !== undefined) res.patternColor = color(pc, def.patternColor ?? res.color);
  const img = 'image' in o ? imageRef(o.image) : (def.image ?? null);
  if (img || 'image' in o || 'image' in def) res.image = img;
  return res;
}

export function light(v: unknown, def: LightConfig): LightConfig {
  const o = obj(v);
  return { color: color(o.color, def.color), intensity: num(o.intensity, def.intensity, 0, 3) };
}

export function shelves(v: unknown, def: ShelfConfig): ShelfConfig {
  const o = obj(v);
  const count = int(o.count, def.count, 0, LIMITS.shelvesMax);
  const raw = Array.isArray(o.heights) ? o.heights : def.heights;
  const heights: number[] = [];
  for (let i = 0; i < count; i++) {
    const fallback = def.heights[i] ?? (i + 1) / (count + 1);
    heights.push(num(raw[i], fallback, 0, 1));
  }
  return { count, heights, color: color(o.color, def.color) };
}

export function transform(v: unknown, limit = 50): Transform {
  const o = obj(v);
  const v3 = (a: unknown, d: number, lo: number, hi: number): [number, number, number] => {
    const arr = Array.isArray(a) ? a : [];
    return [num(arr[0], d, lo, hi), num(arr[1], d, lo, hi), num(arr[2], d, lo, hi)];
  };
  return {
    position: v3(o.position, 0, -limit, limit),
    rotation: v3(o.rotation, 0, -Math.PI * 4, Math.PI * 4),
    scale: v3(o.scale, 1, 0.05, 10),
  };
}

export function decal(v: unknown, idx: number): Decal | null {
  const o = obj(v);
  const image = imageRef(o.image);
  if (!image) return null;
  return {
    id: str(o.id, `decal-${idx}`, 64) || `decal-${idx}`,
    surfaceId: str(o.surfaceId, 'front', 32),
    image,
    uv: vec2(o.uv, [0.5, 0.5], 0, 1),
    scale: num(o.scale, 1, 0.05, 4),
    rotation: num(o.rotation, 0, -Math.PI * 4, Math.PI * 4),
  };
}

function decals(v: unknown, allowedSurfaces?: readonly string[]): Decal[] {
  if (!Array.isArray(v)) return [];
  const out: Decal[] = [];
  v.slice(0, LIMITS.decalsMax).forEach((d, i) => {
    const r = decal(d, i);
    if (r && (!allowedSurfaces || allowedSurfaces.includes(r.surfaceId))) out.push(r);
  });
  return out;
}

function displayItems(v: unknown): DisplayItem[] {
  if (!Array.isArray(v)) return [];
  const out: DisplayItem[] = [];
  for (const [i, d] of v.slice(0, 200).entries()) {
    const o = obj(d);
    if (typeof o.refId !== 'string' || !o.refId) continue;
    out.push({ id: str(o.id, `item-${i}`, 64) || `item-${i}`, refId: o.refId.slice(0, 64), transform: transform(o.transform, 5) });
  }
  return out;
}

const MACHINE_TYPES: MachineType[] = ['fixed', 'category', 'random'];
const FONTS = ['rounded', 'serif', 'mono', 'hand'] as const;

export function restoreMachineConfig(raw: unknown, fallbackType: MachineType = 'fixed'): MachineConfig {
  const o = obj(raw);
  const type = oneOf(o.type, MACHINE_TYPES, fallbackType);
  const d = defaultMachineConfig(type);
  const s = obj(o.surfaces);
  const surfaces = Object.fromEntries(MACHINE_SURFACES.map((id) => [id, surface(s[id], d.surfaces[id])])) as MachineConfig['surfaces'];
  const sign = obj(o.sign);
  const button = obj(o.button);
  const win = obj(o.window);
  const interior = obj(o.interior);
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    type,
    surfaces,
    decals: decals(o.decals, MACHINE_SURFACES),
    sign: {
      text: str(sign.text, d.sign.text, 24),
      font: oneOf(sign.font, FONTS, d.sign.font),
      color: color(sign.color, d.sign.color),
      background: color(sign.background, d.sign.background),
      image: imageRef(sign.image),
    },
    button: { color: color(button.color, d.button.color), image: imageRef(button.image) },
    window: { borderColor: color(win.borderColor, d.window.borderColor), opacity: num(win.opacity, d.window.opacity, 0.05, 0.9) },
    interior: {
      background: color(interior.background, d.interior.background),
      light: light(interior.light, d.interior.light),
      outletColor: color(interior.outletColor, d.interior.outletColor),
    },
    shelves: shelves(o.shelves, d.shelves),
    displayItems: displayItems(o.displayItems),
  };
}

function placement(v: unknown, def: ImagePlacement): ImagePlacement {
  const o = obj(v);
  return {
    image: imageRef(o.image),
    offset: vec2(o.offset, def.offset, -1, 1),
    scale: num(o.scale, def.scale, 0.1, 4),
    rotation: num(o.rotation, def.rotation, -Math.PI * 4, Math.PI * 4),
  };
}

const HOOKS = ['ring', 'heart', 'star'] as const;
const BASES = ['oval', 'rect', 'heart', 'star'] as const;
const STICKER_FINISH = ['matte', 'glossy', 'hologram'] as const;

export function restoreGoodsConfig(raw: unknown, fallbackType: GoodsType = 'image'): GoodsConfig {
  const o = obj(raw);
  const type = oneOf(o.type, GOODS_TYPES, fallbackType);
  const d = defaultGoodsConfig(type);
  const base = {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    name: str(o.name, d.name, 40) || d.name,
    main: placement(o.main, d.main),
  };
  switch (d.type) {
    case 'image':
      return { ...base, type: d.type };
    case 'photocard': {
      const border = obj(o.border);
      const back = obj(o.back);
      return {
        ...base,
        type: d.type,
        background: color(o.background, d.background),
        border: { width: num(border.width, d.border.width, 0, 0.3), color: color(border.color, d.border.color) },
        cornerRadius: num(o.cornerRadius, d.cornerRadius, 0, 0.2),
        back: {
          color: color(back.color, d.back.color),
          image: imageRef(back.image),
          pattern: oneOf<PatternId>(back.pattern, PATTERN_IDS, d.back.pattern),
        },
        hologram: bool(o.hologram, d.hologram),
      };
    }
    case 'keyring': {
      const hook = obj(o.hook);
      return {
        ...base,
        type: d.type,
        thickness: num(o.thickness, d.thickness, 2, 8),
        margin: num(o.margin, d.margin, 0, 0.2),
        hook: {
          position: vec2(hook.position, d.hook.position, -1, 1),
          shape: oneOf(hook.shape, HOOKS, d.hook.shape),
          color: color(hook.color, d.hook.color),
        },
      };
    }
    case 'stand': {
      const b = obj(o.base);
      return {
        ...base,
        type: d.type,
        size: num(o.size, d.size, 0.5, 2),
        thickness: num(o.thickness, d.thickness, 2, 8),
        base: { shape: oneOf(b.shape, BASES, d.base.shape), color: color(b.color, d.base.color), image: imageRef(b.image) },
      };
    }
    case 'sticker': {
      const border = obj(o.border);
      return {
        ...base,
        type: d.type,
        margin: num(o.margin, d.margin, 0, 0.2),
        border: { width: num(border.width, d.border.width, 0, 0.1), color: color(border.color, d.border.color) },
        finish: oneOf(o.finish, STICKER_FINISH, d.finish),
      };
    }
    case 'badge': {
      const border = obj(o.border);
      return {
        ...base,
        type: d.type,
        background: color(o.background, d.background),
        size: num(o.size, d.size, 0.5, 2),
        border: { width: num(border.width, d.border.width, 0, 0.2), color: color(border.color, d.border.color) },
        finish: oneOf(o.finish, FINISHES, d.finish),
      };
    }
    case 'block':
      return {
        ...base,
        type: d.type,
        aspect: num(o.aspect, d.aspect, 0.5, 2),
        thickness: num(o.thickness, d.thickness, 5, 40),
        opacity: num(o.opacity, d.opacity, 0.2, 1),
      };
    case 'polaroid':
      return {
        ...base,
        type: d.type,
        frameColor: color(o.frameColor, d.frameColor),
        caption: str(o.caption, d.caption, 30),
        captionColor: color(o.captionColor, d.captionColor),
        stickers: decals(o.stickers).map((s) => ({ ...s, surfaceId: 'frame' })),
      };
    case 'charm': {
      const border = obj(o.border);
      return {
        ...base,
        type: d.type,
        holePosition: vec2(o.holePosition, d.holePosition, -1, 1),
        size: num(o.size, d.size, 0.3, 1.5),
        thickness: num(o.thickness, d.thickness, 2, 8),
        border: { width: num(border.width, d.border.width, 0, 0.1), color: color(border.color, d.border.color) },
      };
    }
  }
}

const CABINET_TYPES: CabinetType[] = ['glass', 'pegboard', 'open', 'scrapboard'];

export function restoreCabinetConfig(raw: unknown, fallbackType: CabinetType = 'glass'): CabinetConfig {
  const o = obj(raw);
  const type = oneOf(o.type, CABINET_TYPES, fallbackType);
  const d = defaultCabinetConfig(type);
  const glass = obj(o.glass);
  const plate = obj(o.nameplate);
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    type,
    name: str(o.name, d.name, 30) || d.name,
    body: surface(o.body, d.body),
    background: surface(o.background, d.background),
    light: light(o.light, d.light),
    shelves: shelves(o.shelves, d.shelves),
    glass: { opacity: num(glass.opacity, d.glass.opacity, 0.05, 0.9), borderColor: color(glass.borderColor, d.glass.borderColor) },
    nameplate: { text: str(plate.text, d.nameplate.text, 30), color: color(plate.color, d.nameplate.color) },
  };
}

export function restoreRoomConfig(raw: unknown): RoomConfig {
  const o = obj(raw);
  const d = defaultRoomConfig();
  return { schemaVersion: CONFIG_SCHEMA_VERSION, wall: surface(o.wall, d.wall), floor: surface(o.floor, d.floor) };
}

const ROOM_OBJECT_TYPES: RoomObjectType[] = ['machine', 'cabinet', 'workbench', 'storage', 'furniture'];

export function restoreRoomObjects(raw: unknown): RoomObject[] {
  if (!Array.isArray(raw)) return [];
  const out: RoomObject[] = [];
  for (const [i, v] of raw.slice(0, 100).entries()) {
    const o = obj(v);
    if (typeof o.objectType !== 'string' || !(ROOM_OBJECT_TYPES as string[]).includes(o.objectType)) continue;
    out.push({
      id: str(o.id, `obj-${i}`, 64) || `obj-${i}`,
      objectType: o.objectType as RoomObjectType,
      objectId: typeof o.objectId === 'string' ? o.objectId.slice(0, 64) : null,
      transform: transform(o.transform, ROOM_HALF + 1),
    });
  }
  return out;
}

/** Room floor half-size (world units). Objects are clamped inside it. */
export const ROOM_HALF = 3;

/** Stable JSON: keys sorted, numbers rounded to 4 decimals (keeps diffs/undo small). */
export function serializeConfig(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : 0;
  if (isObj(v)) {
    const out: Obj = {};
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[k] = sortKeys(v[k]);
    return out;
  }
  return v;
}

export type AnyConfig = MachineConfig | GoodsConfig | CabinetConfig | RoomConfig;

/** Parse a serialized config of a known kind. Invalid JSON → defaults. */
export function parseConfig(kind: 'machine', json: string): MachineConfig;
export function parseConfig(kind: 'goods', json: string): GoodsConfig;
export function parseConfig(kind: 'cabinet', json: string): CabinetConfig;
export function parseConfig(kind: 'room', json: string): RoomConfig;
export function parseConfig(kind: 'machine' | 'goods' | 'cabinet' | 'room', json: string): AnyConfig {
  let raw: unknown = null;
  try {
    raw = JSON.parse(json);
  } catch {
    raw = null;
  }
  switch (kind) {
    case 'machine':
      return restoreMachineConfig(raw);
    case 'goods':
      return restoreGoodsConfig(raw);
    case 'cabinet':
      return restoreCabinetConfig(raw);
    case 'room':
      return restoreRoomConfig(raw);
  }
}
