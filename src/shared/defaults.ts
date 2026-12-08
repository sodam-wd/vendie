/** Default configs & validation helpers. Pure functions, safe for all layers. */
import {
  CONFIG_SCHEMA_VERSION,
  IDENTITY_TRANSFORM,
  MACHINE_SURFACES,
  type CabinetConfig,
  type CabinetType,
  type GoodsConfig,
  type GoodsType,
  type MachineConfig,
  type MachineType,
  type RoomConfig,
  type SurfaceMaterial,
  type Transform,
} from './config';
import { COLORS, LIMITS } from './constants';

const surface = (color: string, finish: SurfaceMaterial['finish'] = 'glossy'): SurfaceMaterial => ({
  color,
  finish,
  pattern: 'none',
});

/** Type-specific default looks so the 3 machine types differ visually. */
export function defaultMachineConfig(type: MachineType): MachineConfig {
  const body = { fixed: COLORS.pink, category: COLORS.mint, random: COLORS.lavender }[type];
  const surfaces = Object.fromEntries(MACHINE_SURFACES.map((s) => [s, surface(body)])) as MachineConfig['surfaces'];
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    type,
    surfaces,
    decals: [],
    sign: {
      text: { fixed: 'Pick Me', category: 'Choose', random: 'Surprise!' }[type],
      font: 'rounded',
      color: COLORS.cocoa,
      background: COLORS.cream,
      image: null,
    },
    button: { color: COLORS.butter, image: null },
    window: { borderColor: COLORS.cocoa, opacity: 0.25 },
    interior: {
      background: COLORS.cream,
      light: { color: '#FFF6E0', intensity: 1.2 },
      outletColor: COLORS.cocoa,
    },
    shelves: { count: 3, heights: [0.2, 0.5, 0.8], color: COLORS.cream },
    displayItems: [],
  };
}

export function defaultGoodsConfig(type: GoodsType, name = ''): GoodsConfig {
  const base = {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    name: name || type,
    main: { image: null, offset: [0, 0] as [number, number], scale: 1, rotation: 0 },
  };
  switch (type) {
    case 'image':
      return { ...base, type };
    case 'photocard':
      return {
        ...base,
        type,
        background: COLORS.cream,
        border: { width: 0.04, color: '#FFFFFF' },
        cornerRadius: 0.06,
        back: { color: COLORS.pink, pattern: 'dot', image: null },
        hologram: false,
      };
    case 'keyring':
      return {
        ...base,
        type,
        thickness: 3,
        margin: 0.06,
        hook: { position: [0, 1], shape: 'ring', color: '#C9C9C9' },
      };
    case 'stand':
      return {
        ...base,
        type,
        size: 1,
        thickness: 3,
        base: { shape: 'oval', color: COLORS.lavender, image: null },
      };
    case 'sticker':
      return { ...base, type, margin: 0.06, border: { width: 0.03, color: '#FFFFFF' }, finish: 'glossy' };
    case 'badge':
      return {
        ...base,
        type,
        background: COLORS.butter,
        size: 1,
        border: { width: 0.03, color: COLORS.cocoa },
        finish: 'glossy',
      };
    case 'block':
      return { ...base, type, aspect: 0.75, thickness: 15, opacity: 0.85 };
    case 'polaroid':
      return { ...base, type, frameColor: '#FFFFFF', caption: '', captionColor: COLORS.cocoa, stickers: [] };
    case 'charm':
      return {
        ...base,
        type,
        holePosition: [0, 1],
        size: 0.6,
        thickness: 3,
        border: { width: 0.02, color: COLORS.cocoa },
      };
  }
}

export function defaultCabinetConfig(type: CabinetType, name = ''): CabinetConfig {
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    type,
    name: name || type,
    body: surface({ glass: COLORS.cream, pegboard: COLORS.butter, open: COLORS.mint, scrapboard: '#D9C3A5' }[type], 'matte'),
    background: surface(COLORS.cream, 'matte'),
    light: { color: '#FFF6E0', intensity: 1 },
    shelves:
      type === 'glass' || type === 'open'
        ? { count: 3, heights: [0.25, 0.55, 0.85], color: COLORS.cream }
        : { count: 0, heights: [], color: COLORS.cream },
    glass: { opacity: 0.2, borderColor: COLORS.cocoa },
    nameplate: { text: name || '', color: COLORS.cocoa },
  };
}

export function defaultRoomConfig(): RoomConfig {
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    wall: { color: COLORS.cream, finish: 'matte', pattern: 'stripe', patternColor: COLORS.pink },
    floor: { color: '#E6D3B8', finish: 'matte', pattern: 'grid', patternColor: '#D7C1A1' },
  };
}

export const cloneTransform = (t: Transform = IDENTITY_TRANSFORM): Transform => ({
  position: [...t.position],
  rotation: [...t.rotation],
  scale: [...t.scale],
});

/* ───────── validation ───────── */

/** NFKC + trim + lowercase. Backend MUST use the same normalization. */
export function normalizeNickname(n: string): string {
  return n.normalize('NFKC').trim().toLowerCase();
}

export function validateNickname(n: string): 'ok' | 'length' | 'chars' {
  const t = n.normalize('NFKC').trim();
  const len = [...t].length;
  if (len < LIMITS.nicknameMin || len > LIMITS.nicknameMax) return 'length';
  // letters (any script incl. Hangul), digits, underscore, hyphen, period
  if (!/^[\p{L}\p{N}_.-]+$/u.test(t)) return 'chars';
  return 'ok';
}

export function validatePassword(p: string): boolean {
  return p.length >= LIMITS.passwordMin;
}

export function isPositiveInt(n: unknown, max = Number.MAX_SAFE_INTEGER): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= max;
}

export function isNonNegativeInt(n: unknown, max = Number.MAX_SAFE_INTEGER): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
}

/** Collect every user-uploaded asset id referenced from any config. */
export function collectAssetIds(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => collectAssetIds(v, out));
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (o.kind === 'asset' && typeof o.assetId === 'string') out.add(o.assetId);
    for (const v of Object.values(o)) collectAssetIds(v, out);
  }
  return out;
}
