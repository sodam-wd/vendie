/**
 * data.json formats inside .vendie files and their validation.
 * Everything here is pure and runs before anything is written; invalid input
 * throws ApiError('IMPORT_INVALID'). Records are rebuilt field by field so
 * unknown properties from a file never reach the database.
 */
import {
  ApiError,
  GOODS_TYPES,
  LOCAL_OWNER_ID,
  collectAssetIds,
  type BuySession,
  type Cabinet,
  type Goods,
  type GoodsConfig,
  type GoodsType,
  type Machine,
  type MachineConfig,
  type MachineType,
  type Placement,
  type ProbabilityMode,
  type Purchase,
  type Rarity,
  type Room,
  type RoomObject,
  type Transform,
  type VendieFileKind,
} from '../shared';
import type { AssetRec, ListingRec, MachineRec, PurchaseRec, RoomRec } from './db';
import {
  CONFIG_MAX,
  MACHINE_TYPES,
  isAssetShape,
  isCabinetShape,
  isCategory,
  isConfig,
  isGoodsShape,
  isId,
  isIso,
  isListingShape,
  isMachineLiteShape,
  isMachineName,
  isMachineShape,
  isNicknameOrNull,
  isObj,
  isPlacementShape,
  isPurchaseShape,
  isRarity,
  isRoomShape,
  isSessionShape,
  isTransform,
  oneOf,
  type ImageMime,
} from './files';
import { isNonNegativeInt, isPositiveInt, LIMITS } from '../shared';
import { isValidRequestId } from './logic';

export const FORMAT = 'vendie';
export const FORMAT_VERSION = 1;

const MACHINE_MAX_LISTINGS = 1000;
const MACHINE_MAX_GOODS = 1000;
const DISPLAY_MAX_CABINETS = 100;
const DISPLAY_MAX_MACHINES = 100;
const DISPLAY_MAX_PLACEMENTS = 2000;
const BACKUP_MAX_ROWS = 100_000;

function invalid(message?: string): never {
  throw new ApiError('IMPORT_INVALID', message);
}

/** Purchase as stored in files: snapshot without urls or internal fields. */
export type FilePurchase = Omit<Purchase, 'goodsSnapshot'> & { goodsSnapshot: { type: GoodsType; config: GoodsConfig } };
export type DisplayCabinet = Cabinet & { placements: (Placement & { purchase: FilePurchase })[] };

export function toFilePurchase(p: FilePurchase | PurchaseRec): FilePurchase {
  return {
    id: p.id,
    sessionId: p.sessionId,
    listingId: p.listingId,
    buyerId: p.buyerId,
    requestId: p.requestId,
    price: p.price,
    goodsSnapshot: { type: p.goodsSnapshot.type, config: p.goodsSnapshot.config },
    rarity: p.rarity,
    machineName: p.machineName,
    createdAt: p.createdAt,
    claimedAt: p.claimedAt,
  };
}

const cleanTransform = (t: Transform): Transform => ({
  position: [t.position[0], t.position[1], t.position[2]],
  rotation: [t.rotation[0], t.rotation[1], t.rotation[2]],
  scale: [t.scale[0], t.scale[1], t.scale[2]],
});

const cleanRoomObject = (o: RoomObject): RoomObject => ({
  id: o.id,
  objectType: o.objectType,
  objectId: o.objectId,
  transform: cleanTransform(o.transform),
});

/** images in the file must be exactly the referenced ones (or a subset when `allowMissing`) */
function checkImages(referenced: Set<string>, imageIds: Set<string>, allowMissing: boolean) {
  for (const id of imageIds) if (!referenced.has(id)) invalid('unreferenced image');
  if (!allowMissing) for (const id of referenced) if (!imageIds.has(id)) invalid('image missing');
}

function uniqueIds<T>(list: unknown, max: number, check: (x: unknown) => boolean): T[] {
  if (!Array.isArray(list) || list.length > max) invalid('bad list');
  const seen = new Set<string>();
  for (const x of list) {
    if (!check(x)) invalid('bad record');
    const id = (x as { id: string }).id;
    if (seen.has(id)) invalid('duplicate id');
    seen.add(id);
  }
  return list as T[];
}

/* ───────── machine file ───────── */

export interface MachineFileData {
  machine: { id: string; type: MachineType; name: string; config: MachineConfig; probabilityMode: ProbabilityMode };
  goods: { id: string; type: GoodsType; config: GoodsConfig }[];
  listings: Omit<ListingRec, 'machineId'>[];
}

export function parseMachineData(d: unknown, imageIds: Set<string>): MachineFileData {
  if (!isObj(d) || !isObj(d.machine)) invalid('bad machine data');
  const m = d.machine;
  if (!isId(m.id) || !oneOf(MACHINE_TYPES, m.type) || !isMachineName(m.name) || !isConfig(m.config, CONFIG_MAX.machine, m.type))
    invalid('bad machine');
  if (!oneOf(['uniform', 'weighted'] as const, m.probabilityMode)) invalid('bad machine');

  const goods = uniqueIds<Record<string, unknown>>(
    d.goods,
    MACHINE_MAX_GOODS,
    (g) => isObj(g) && isId(g.id) && oneOf(GOODS_TYPES, g.type) && isConfig(g.config, CONFIG_MAX.goods, g.type),
  ).map((g) => ({ id: g.id as string, type: g.type as GoodsType, config: g.config as unknown as GoodsConfig }));
  const goodsIds = new Set(goods.map((g) => g.id));

  const listings = uniqueIds<Record<string, unknown>>(
    d.listings,
    MACHINE_MAX_LISTINGS,
    (l) =>
      isObj(l) &&
      isId(l.id) &&
      typeof l.goodsId === 'string' &&
      goodsIds.has(l.goodsId) &&
      isPositiveInt(l.price, LIMITS.priceMax) &&
      isNonNegativeInt(l.stock, LIMITS.stockMax) &&
      isPositiveInt(l.weight, 1_000_000) &&
      isRarity(l.rarity) &&
      isCategory(l.category) &&
      (l.displayTransform === null || isTransform(l.displayTransform)) &&
      isIso(l.createdAt),
  ).map((l) => ({
    id: l.id as string,
    goodsId: l.goodsId as string,
    price: l.price as number,
    stock: l.stock as number,
    weight: l.weight as number,
    rarity: l.rarity as Rarity | null,
    category: l.category as string | null,
    displayTransform: l.displayTransform ? cleanTransform(l.displayTransform as Transform) : null,
    createdAt: l.createdAt as string,
  }));

  const referenced = new Set<string>(collectAssetIds(m.config));
  goods.forEach((g) => collectAssetIds(g.config, referenced));
  checkImages(referenced, imageIds, false);

  // window placements must point at listings of this file (their ids are remapped on import)
  const listingIds = new Set(listings.map((l) => l.id));
  const items = (m.config as Record<string, unknown>).displayItems;
  if (items !== undefined) {
    if (!Array.isArray(items)) invalid('bad display items');
    for (const di of items) {
      if (!isObj(di) || typeof di.refId !== 'string' || !listingIds.has(di.refId)) invalid('display item without listing');
    }
  }

  return {
    machine: {
      id: m.id,
      type: m.type,
      name: m.name,
      config: m.config as unknown as MachineConfig,
      probabilityMode: m.probabilityMode,
    },
    goods,
    listings,
  };
}

/* ───────── cabinet / room files ───────── */

export type DisplayData =
  | { kind: 'cabinet'; cabinet: DisplayCabinet }
  | {
      kind: 'room';
      room: Room;
      cabinets: DisplayCabinet[];
      machines: Pick<Machine, 'id' | 'type' | 'name' | 'config'>[];
    };

export function parseDisplayData(kind: 'cabinet' | 'room', d: unknown, imageIds: Set<string>): DisplayData {
  if (!isObj(d)) invalid('bad display data');
  const referenced = new Set<string>();
  let placementsTotal = 0;

  const cabinet = (c: unknown): DisplayCabinet => {
    if (!isCabinetShape(c) || !Array.isArray(c.placements)) invalid('bad cabinet');
    placementsTotal += c.placements.length;
    if (placementsTotal > DISPLAY_MAX_PLACEMENTS) invalid('too many items');
    const placements = c.placements.map((p: unknown) => {
      if (!isPlacementShape(p) || p.cabinetId !== c.id || !isPurchaseShape(p.purchase) || p.purchase.id !== p.purchaseId)
        invalid('bad placement');
      const purchase = toFilePurchase(p.purchase as unknown as FilePurchase);
      collectAssetIds(purchase.goodsSnapshot.config, referenced);
      return {
        id: p.id as string,
        cabinetId: p.cabinetId as string,
        purchaseId: p.purchaseId as string,
        transform: cleanTransform(p.transform as Transform),
        purchase,
      };
    });
    collectAssetIds(c.config, referenced);
    return {
      id: c.id as string,
      ownerId: c.ownerId as string,
      type: c.type as Cabinet['type'],
      config: c.config as unknown as Cabinet['config'],
      version: c.version as number,
      createdAt: c.createdAt as string,
      updatedAt: c.updatedAt as string,
      placements,
    };
  };

  let out: DisplayData;
  if (kind === 'cabinet') {
    out = { kind, cabinet: cabinet(d.cabinet) };
  } else {
    if (!isRoomShape(d.room)) invalid('bad room');
    const r = d.room as unknown as Room;
    collectAssetIds(r.config, referenced);
    if (!Array.isArray(d.cabinets) || d.cabinets.length > DISPLAY_MAX_CABINETS) invalid('bad cabinets');
    const cabinets = d.cabinets.map(cabinet);
    const machines = uniqueIds<Record<string, unknown>>(d.machines, DISPLAY_MAX_MACHINES, isMachineLiteShape).map((m) => {
      collectAssetIds(m.config, referenced);
      return { id: m.id as string, type: m.type as MachineType, name: m.name as string, config: m.config as unknown as MachineConfig };
    });
    out = {
      kind,
      room: { ownerId: r.ownerId, config: r.config, objects: r.objects.map(cleanRoomObject), version: r.version },
      cabinets,
      machines,
    };
  }
  // missing images are tolerated (shown without the picture); extra files are not
  checkImages(referenced, imageIds, true);
  return out;
}

/* ───────── backup file ───────── */

export interface ParsedBackup {
  profile: { nickname: string; createdAt: string; updatedAt: string } | null;
  assets: AssetRec[];
  goods: Goods[];
  machines: MachineRec[];
  listings: ListingRec[];
  sessions: BuySession[];
  purchases: PurchaseRec[];
  cabinets: Cabinet[];
  placements: Placement[];
  room: RoomRec | null;
}

/** Validates backup data completely and returns records ready to store. */
export function parseBackupData(raw: unknown, images: Map<string, ImageMime>): ParsedBackup {
  if (!isObj(raw)) invalid('bad backup data');
  const d = raw;

  let profile: ParsedBackup['profile'] = null;
  if (d.profile !== null && d.profile !== undefined) {
    const p = d.profile;
    if (!isObj(p) || typeof p.nickname !== 'string' || !isNicknameOrNull(p.nickname) || !isIso(p.createdAt) || !isIso(p.updatedAt))
      invalid('bad profile');
    profile = { nickname: p.nickname.normalize('NFKC').trim(), createdAt: p.createdAt as string, updatedAt: p.updatedAt as string };
  }

  const assets = uniqueIds<Record<string, unknown>>(d.assets, BACKUP_MAX_ROWS, isAssetShape).map(
    (a): AssetRec => ({
      id: a.id as string,
      ownerId: LOCAL_OWNER_ID,
      origin: a.origin as AssetRec['origin'],
      mime: a.mime as ImageMime,
      size: a.size as number,
      createdAt: a.createdAt as string,
    }),
  );
  const assetIds = new Set(assets.map((a) => a.id));
  // every asset needs its image with the same type, and no stray images
  if (images.size !== assets.length) invalid('image count mismatch');
  for (const a of assets) if (images.get(a.id) !== a.mime) invalid('image missing');

  const assetsKnown = (cfg: unknown) => [...collectAssetIds(cfg)].every((id) => assetIds.has(id));

  const goods = uniqueIds<Record<string, unknown>>(d.goods, BACKUP_MAX_ROWS, (g) => isGoodsShape(g) && assetsKnown(g.config)).map(
    (g): Goods => ({
      id: g.id as string,
      ownerId: LOCAL_OWNER_ID,
      origin: g.origin as Goods['origin'],
      type: g.type as GoodsType,
      config: g.config as unknown as GoodsConfig,
      version: g.version as number,
      createdAt: g.createdAt as string,
      updatedAt: g.updatedAt as string,
    }),
  );
  const goodsIds = new Set(goods.map((g) => g.id));

  const machines = uniqueIds<Record<string, unknown>>(d.machines, BACKUP_MAX_ROWS, (m) => isMachineShape(m) && assetsKnown(m.config)).map(
    (m): MachineRec => ({
      id: m.id as string,
      ownerId: LOCAL_OWNER_ID,
      type: m.type as MachineType,
      name: m.name as string,
      config: m.config as unknown as MachineConfig,
      status: m.status as MachineRec['status'],
      origin: m.origin as MachineRec['origin'],
      creatorNickname: m.origin === 'own' ? null : (m.creatorNickname as string | null),
      version: m.version as number,
      createdAt: m.createdAt as string,
      updatedAt: m.updatedAt as string,
      probabilityMode: m.probabilityMode as ProbabilityMode,
    }),
  );
  const machineIds = new Set(machines.map((m) => m.id));

  const listings = uniqueIds<Record<string, unknown>>(
    d.listings,
    BACKUP_MAX_ROWS,
    (l) => isListingShape(l) && machineIds.has(l.machineId as string) && goodsIds.has(l.goodsId as string),
  ).map(
    (l): ListingRec => ({
      id: l.id as string,
      machineId: l.machineId as string,
      goodsId: l.goodsId as string,
      price: l.price as number,
      stock: l.stock as number,
      weight: l.weight as number,
      rarity: l.rarity as Rarity | null,
      category: l.category as string | null,
      displayTransform: l.displayTransform ? cleanTransform(l.displayTransform as Transform) : null,
      createdAt: l.createdAt as string,
    }),
  );

  const sessions = uniqueIds<Record<string, unknown>>(d.sessions, BACKUP_MAX_ROWS, isSessionShape).map(
    (s): BuySession => ({
      id: s.id as string,
      buyerId: LOCAL_OWNER_ID,
      machineId: s.machineId as string,
      initialBudget: s.initialBudget as number,
      remaining: s.remaining as number,
      status: s.status as BuySession['status'],
      createdAt: s.createdAt as string,
    }),
  );

  const requestIds = new Set<string>();
  const purchases = uniqueIds<Record<string, unknown>>(d.purchases, BACKUP_MAX_ROWS, (p) => {
    if (!isPurchaseShape(p) || !isValidRequestId(p.requestId)) return false;
    if (requestIds.has(p.requestId as string)) return false;
    requestIds.add(p.requestId as string);
    return Array.isArray(p.assetIds) && p.assetIds.length <= 1000 && p.assetIds.every((id: unknown) => isId(id) && assetIds.has(id));
  }).map(
    (p): PurchaseRec => ({
      ...toFilePurchase(p as unknown as FilePurchase),
      buyerId: LOCAL_OWNER_ID,
      assetIds: [...new Set(p.assetIds as string[])],
    }),
  );
  const purchaseIds = new Set(purchases.map((p) => p.id));

  const cabinets = uniqueIds<Record<string, unknown>>(d.cabinets, BACKUP_MAX_ROWS, (c) => isCabinetShape(c) && assetsKnown(c.config)).map(
    (c): Cabinet => ({
      id: c.id as string,
      ownerId: LOCAL_OWNER_ID,
      type: c.type as Cabinet['type'],
      config: c.config as unknown as Cabinet['config'],
      version: c.version as number,
      createdAt: c.createdAt as string,
      updatedAt: c.updatedAt as string,
    }),
  );
  const cabinetIds = new Set(cabinets.map((c) => c.id));

  const placed = new Set<string>();
  const placements = uniqueIds<Record<string, unknown>>(d.placements, BACKUP_MAX_ROWS, (p) => {
    if (!isPlacementShape(p) || !cabinetIds.has(p.cabinetId as string) || !purchaseIds.has(p.purchaseId as string)) return false;
    if (placed.has(p.purchaseId as string)) return false;
    placed.add(p.purchaseId as string);
    return true;
  }).map(
    (p): Placement => ({
      id: p.id as string,
      cabinetId: p.cabinetId as string,
      purchaseId: p.purchaseId as string,
      transform: cleanTransform(p.transform as Transform),
    }),
  );

  let room: RoomRec | null = null;
  if (d.room !== null && d.room !== undefined) {
    if (!isRoomShape(d.room) || !assetsKnown(d.room.config)) invalid('bad room');
    const r = d.room as unknown as RoomRec;
    room = { ownerId: LOCAL_OWNER_ID, config: r.config, objects: r.objects.map(cleanRoomObject), version: r.version };
  }

  return { profile, assets, goods, machines, listings, sessions, purchases, cabinets, placements, room };
}

/** Full data validation for any kind, without reading image bytes. */
export function inspectData(kind: VendieFileKind, data: unknown, images: Map<string, ImageMime>): void {
  const ids = new Set(images.keys());
  if (kind === 'machine') parseMachineData(data, ids);
  else if (kind === 'backup') parseBackupData(data, images);
  else parseDisplayData(kind, data, ids);
}
