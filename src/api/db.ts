/**
 * Dexie database for all local data.
 *
 * Schema rules:
 * - Only primary keys and the fields we query by are indexed. Image bytes,
 *   configs and snapshots are never indexed.
 * - Future schema changes add `this.version(n).stores(...).upgrade(...)` below
 *   the existing versions so data saved by older releases is migrated, never
 *   dropped.
 */
import { Dexie, type EntityTable } from 'dexie';
import type {
  BuySession,
  Cabinet,
  Goods,
  GoodsConfig,
  Listing,
  Machine,
  Origin,
  Placement,
  ProbabilityMode,
  Purchase,
  Room,
  UUID,
} from '../shared';
import type { ImageMime } from './files';

export const PROFILE_KEY = 'local';

export interface ProfileRec {
  id: typeof PROFILE_KEY;
  nickname: string;
  createdAt: string;
  updatedAt: string;
}

export interface MetaRec {
  key: string;
  value: string | null;
}

export interface AssetRec {
  id: UUID;
  ownerId: UUID;
  origin: Origin;
  mime: ImageMime;
  size: number;
  createdAt: string;
}

/** Image bytes, kept apart from the metadata so listing assets stays cheap. */
export interface BlobRec {
  id: UUID;
  mime: ImageMime;
  data: ArrayBuffer;
}

export interface MachineRec extends Machine {
  probabilityMode: ProbabilityMode;
}

export type ListingRec = Omit<Listing, 'goods' | 'soldCount'>;

export interface PurchaseRec extends Omit<Purchase, 'goodsSnapshot'> {
  goodsSnapshot: { type: Goods['type']; config: GoodsConfig };
  /** uploaded images referenced by the snapshot; these are never deleted */
  assetIds: UUID[];
}

export type RoomRec = Room;

export const TABLES = [
  'profile',
  'meta',
  'assets',
  'blobs',
  'goods',
  'machines',
  'listings',
  'sessions',
  'purchases',
  'cabinets',
  'placements',
  'room',
] as const;
export type TableName = (typeof TABLES)[number];

export interface DbDeps {
  indexedDB: IDBFactory;
  IDBKeyRange: typeof IDBKeyRange;
}

export class VendieDB extends Dexie {
  declare profile: EntityTable<ProfileRec, 'id'>;
  declare meta: EntityTable<MetaRec, 'key'>;
  declare assets: EntityTable<AssetRec, 'id'>;
  declare blobs: EntityTable<BlobRec, 'id'>;
  declare goods: EntityTable<Goods, 'id'>;
  declare machines: EntityTable<MachineRec, 'id'>;
  declare listings: EntityTable<ListingRec, 'id'>;
  declare sessions: EntityTable<BuySession, 'id'>;
  declare purchases: EntityTable<PurchaseRec, 'id'>;
  declare cabinets: EntityTable<Cabinet, 'id'>;
  declare placements: EntityTable<Placement, 'id'>;
  declare room: EntityTable<RoomRec, 'ownerId'>;

  constructor(name: string, deps: DbDeps) {
    super(name, {
      indexedDB: deps.indexedDB,
      IDBKeyRange: deps.IDBKeyRange,
      // commit to disk before resolving (Chromium defaults to relaxed)
      chromeTransactionDurability: 'strict',
    });
    this.version(1).stores({
      profile: 'id',
      meta: 'key',
      assets: 'id, origin',
      blobs: 'id',
      goods: 'id, origin',
      machines: 'id, origin',
      listings: 'id, machineId, goodsId',
      sessions: 'id, machineId',
      purchases: 'id, sessionId, listingId, &requestId',
      cabinets: 'id',
      placements: 'id, cabinetId, &purchaseId',
      room: 'ownerId',
    });
  }
}
