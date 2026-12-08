/**
 * Vendie 3D config contract.
 * All persisted 3D configs carry schemaVersion and a discriminating `type`.
 * scene renders these; frontend edits them; backend stores them as jsonb.
 */

export const CONFIG_SCHEMA_VERSION = 1 as const;

export type Vec3 = [number, number, number];

export interface Transform {
  position: Vec3;
  /** Euler radians, XYZ order */
  rotation: Vec3;
  scale: Vec3;
}

export const IDENTITY_TRANSFORM: Transform = {
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
};

/** Hex color string like "#FAF6ED" */
export type HexColor = string;

export type MaterialFinish = 'matte' | 'glossy' | 'metal';

export type PatternId =
  | 'none'
  | 'check'
  | 'dot'
  | 'stripe'
  | 'grid'
  | 'heart'
  | 'star'
  | 'paper'
  | 'hologram';

/**
 * Reference to an image. Either a user-uploaded asset (assets table) or a
 * bundled library image under public/assets (e.g. "sticker-heart.png").
 */
export type ImageRef =
  | { kind: 'asset'; assetId: string }
  | { kind: 'library'; file: string };

export interface SurfaceMaterial {
  color: HexColor;
  finish: MaterialFinish;
  pattern: PatternId;
  patternColor?: HexColor;
  image?: ImageRef | null;
}

/** Image or sticker placed on a surface. uv in [0,1]^2 on that surface. */
export interface Decal {
  id: string;
  surfaceId: string;
  image: ImageRef;
  uv: [number, number];
  /** relative size, 1 = 25% of surface width */
  scale: number;
  /** radians */
  rotation: number;
}

export interface LightConfig {
  color: HexColor;
  intensity: number; // 0..3
}

export interface ShelfConfig {
  count: number; // 1..8
  /** heights as fractions 0..1 from bottom; length === count */
  heights: number[];
  color: HexColor;
}

/** Something placed in 3D space referencing another entity */
export interface DisplayItem {
  id: string;
  /** listing id (machine window) or purchase id (cabinet) */
  refId: string;
  transform: Transform;
}

/* ───────────────────────── Machines ───────────────────────── */

/** fixed: buyer picks a specific item through the window
 *  category: buyer picks a category button, then random among it
 *  random: fully random */
export type MachineType = 'fixed' | 'category' | 'random';

export const MACHINE_SURFACES = ['front', 'left', 'right', 'back', 'top'] as const;
export type MachineSurfaceId = (typeof MACHINE_SURFACES)[number];

export interface MachineConfig {
  schemaVersion: typeof CONFIG_SCHEMA_VERSION;
  type: MachineType;
  surfaces: Record<MachineSurfaceId, SurfaceMaterial>;
  decals: Decal[];
  sign: {
    text: string; // <= 24 chars
    font: 'rounded' | 'serif' | 'mono' | 'hand';
    color: HexColor;
    background: HexColor;
    image?: ImageRef | null;
  };
  button: { color: HexColor; image?: ImageRef | null };
  window: { borderColor: HexColor; opacity: number /* 0.05..0.9 */ };
  interior: { background: HexColor; light: LightConfig; outletColor: HexColor };
  /** used by 'fixed' (window shelves); ignored visually for others */
  shelves: ShelfConfig;
  /** 3D placement of listings in the window ('fixed' type) */
  displayItems: DisplayItem[];
}

/* ───────────────────────── Goods ───────────────────────── */

export type GoodsType =
  | 'image'
  | 'photocard'
  | 'keyring'
  | 'stand'
  | 'sticker'
  | 'badge'
  | 'block'
  | 'polaroid'
  | 'charm';

export const GOODS_TYPES: GoodsType[] = [
  'image',
  'photocard',
  'keyring',
  'stand',
  'sticker',
  'badge',
  'block',
  'polaroid',
  'charm',
];

/** Placement of the main image within the goods face */
export interface ImagePlacement {
  image: ImageRef | null;
  offset: [number, number]; // -1..1
  scale: number; // 0.1..4
  rotation: number; // radians
}

interface GoodsBase<T extends GoodsType> {
  schemaVersion: typeof CONFIG_SCHEMA_VERSION;
  type: T;
  name: string; // 1..40
  main: ImagePlacement;
}

export type HookShape = 'ring' | 'heart' | 'star';

export interface ImageGoodsOptions extends GoodsBase<'image'> {}

export interface PhotocardOptions extends GoodsBase<'photocard'> {
  background: HexColor;
  border: { width: number; color: HexColor };
  cornerRadius: number; // 0..0.2
  back: { color: HexColor; image?: ImageRef | null; pattern: PatternId };
  hologram: boolean;
}

export interface KeyringOptions extends GoodsBase<'keyring'> {
  /** outline is derived from the PNG alpha */
  thickness: number; // mm-ish 2..8
  margin: number; // 0..0.2
  hook: { position: [number, number]; shape: HookShape; color: HexColor };
}

export interface StandOptions extends GoodsBase<'stand'> {
  size: number; // 0.5..2
  thickness: number;
  base: { shape: 'oval' | 'rect' | 'heart' | 'star'; color: HexColor; image?: ImageRef | null };
}

export interface StickerOptions extends GoodsBase<'sticker'> {
  margin: number;
  border: { width: number; color: HexColor };
  finish: 'matte' | 'glossy' | 'hologram';
}

export interface BadgeOptions extends GoodsBase<'badge'> {
  background: HexColor;
  size: number; // diameter 0.5..2
  border: { width: number; color: HexColor };
  finish: MaterialFinish;
}

export interface BlockOptions extends GoodsBase<'block'> {
  aspect: number; // width/height 0.5..2
  thickness: number;
  opacity: number; // 0.2..1
}

export interface PolaroidOptions extends GoodsBase<'polaroid'> {
  frameColor: HexColor;
  caption: string; // <= 30
  captionColor: HexColor;
  stickers: Decal[]; // surfaceId 'frame'
}

export interface CharmOptions extends GoodsBase<'charm'> {
  /** outline derived from PNG alpha */
  holePosition: [number, number];
  size: number;
  thickness: number;
  border: { width: number; color: HexColor };
}

export type GoodsConfig =
  | ImageGoodsOptions
  | PhotocardOptions
  | KeyringOptions
  | StandOptions
  | StickerOptions
  | BadgeOptions
  | BlockOptions
  | PolaroidOptions
  | CharmOptions;

/** goods types whose shape is derived from a transparent PNG outline */
export const OUTLINE_GOODS: GoodsType[] = ['keyring', 'stand', 'sticker', 'charm'];

/* ───────────────────────── Cabinets / Room ───────────────────────── */

export type CabinetType = 'glass' | 'pegboard' | 'open' | 'scrapboard';

export interface CabinetConfig {
  schemaVersion: typeof CONFIG_SCHEMA_VERSION;
  type: CabinetType;
  name: string; // 1..30
  body: SurfaceMaterial;
  background: SurfaceMaterial;
  light: LightConfig;
  shelves: ShelfConfig;
  glass: { opacity: number; borderColor: HexColor }; // glass type
  nameplate: { text: string; color: HexColor };
}

export type RoomObjectType = 'machine' | 'cabinet' | 'workbench' | 'storage' | 'furniture';
export type FurnitureKind = 'rug' | 'plant' | 'lamp' | 'chair' | 'table';

export interface RoomConfig {
  schemaVersion: typeof CONFIG_SCHEMA_VERSION;
  wall: SurfaceMaterial;
  floor: SurfaceMaterial;
}

export interface RoomObject {
  id: string;
  objectType: RoomObjectType;
  /** machine/cabinet id, or FurnitureKind for 'furniture', null for workbench/storage */
  objectId: string | null;
  transform: Transform;
}
