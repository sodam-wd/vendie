/**
 * Vendie domain + API contract.
 * All money/stock/budget values are integers (virtual coins).
 */
import type {
  CabinetConfig,
  CabinetType,
  GoodsConfig,
  GoodsType,
  MachineConfig,
  MachineType,
  RoomConfig,
  RoomObject,
  Transform,
} from './config';

export type UUID = string;
export type ISODate = string;

/** Everything lives in this browser (IndexedDB via Dexie). There is a single local owner. */
export const LOCAL_OWNER_ID = 'local';

/** Where a record came from: made here, or brought in from a .vendie file. */
export type Origin = 'own' | 'imported';

/** Local nickname profile. No password, nothing leaves the browser. */
export interface Profile {
  /** 2-15 chars, see validateNickname */
  nickname: string;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface Asset {
  id: UUID;
  ownerId: UUID;
  origin: Origin;
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  size: number;
  /** object URL for the stored blob; valid for this page session */
  url: string;
  createdAt: ISODate;
}

export interface Goods {
  id: UUID;
  ownerId: UUID;
  /** imported goods belong to an imported machine and are not listed in the workshop */
  origin: Origin;
  type: GoodsType;
  config: GoodsConfig;
  /** optimistic concurrency version, increments on each update */
  version: number;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export type MachineStatus = 'active' | 'paused';

export interface Machine {
  id: UUID;
  ownerId: UUID;
  type: MachineType;
  name: string;
  config: MachineConfig;
  status: MachineStatus;
  /** 'imported' machines are read-only designs with their own independent stock */
  origin: Origin;
  /** creator's nickname for imported machines, own nickname otherwise (null if no profile) */
  creatorNickname: string | null;
  version: number;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface Listing {
  id: UUID;
  machineId: UUID;
  goodsId: UUID;
  /** live goods config for the manage view */
  goods?: Goods;
  price: number; // > 0
  stock: number; // >= 0
  weight: number; // > 0, used when machine uses weighted probability
  rarity: Rarity | null;
  category: string | null; // 'category' machine buttons
  displayTransform: Transform | null;
  soldCount: number; // computed from purchases
  createdAt: ISODate;
}

export type ProbabilityMode = 'uniform' | 'weighted';

export interface BuySession {
  id: UUID;
  buyerId: UUID;
  machineId: UUID;
  initialBudget: number;
  remaining: number;
  status: 'open' | 'finished';
  createdAt: ISODate;
}

export interface Purchase {
  id: UUID;
  sessionId: UUID;
  listingId: UUID;
  buyerId: UUID;
  requestId: string;
  price: number;
  /** immutable snapshot of goods at purchase time; referenced images are kept */
  goodsSnapshot: { type: GoodsType; config: GoodsConfig; imageUrls: Record<string, string> };
  rarity: Rarity | null;
  machineName: string;
  createdAt: ISODate;
  claimedAt: ISODate | null;
}

export interface Cabinet {
  id: UUID;
  ownerId: UUID;
  type: CabinetType;
  config: CabinetConfig;
  version: number;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface Placement {
  id: UUID;
  cabinetId: UUID;
  purchaseId: UUID;
  transform: Transform;
}

export interface Room {
  ownerId: UUID;
  config: RoomConfig;
  objects: RoomObject[];
  version: number;
}

/* ───────────── Buy screen payload ───────────── */

export interface SharedListing {
  id: UUID;
  price: number;
  stock: number;
  rarity: Rarity | null;
  category: string | null;
  displayTransform: Transform | null;
  goods: { type: GoodsType; config: GoodsConfig; imageUrls: Record<string, string> };
}

/** What the buy screen needs for one machine. */
export interface SharedMachine {
  machine: Pick<Machine, 'id' | 'type' | 'name' | 'config' | 'status' | 'origin' | 'creatorNickname'>;
  listings: SharedListing[];
  probabilityMode: ProbabilityMode;
  /** resolved urls for assets referenced by machine config */
  imageUrls: Record<string, string>;
}

/* ───────────── Read-only display (opened from a .vendie file) ───────────── */

export interface SharedDisplay {
  kind: 'cabinet' | 'room';
  /** export time, shown to the viewer */
  exportedAt: ISODate;
  creatorNickname: string | null;
  cabinet?: Cabinet & { placements: (Placement & { purchase: Purchase })[] };
  room?: Room;
  /** for room: cabinets placed in the room with their placements */
  cabinets?: (Cabinet & { placements: (Placement & { purchase: Purchase })[] })[];
  machines?: Pick<Machine, 'id' | 'type' | 'name' | 'config'>[];
  imageUrls: Record<string, string>;
}

/* ───────────── Purchase ───────────── */

export type PurchaseSelection =
  | { mode: 'fixed'; listingId: UUID }
  | { mode: 'category'; category: string }
  | { mode: 'random' };

export type PurchaseErrorCode =
  | 'SOLD_OUT'
  | 'INSUFFICIENT_BUDGET'
  | 'MACHINE_PAUSED'
  | 'SESSION_CLOSED'
  | 'NOT_FOUND'
  | 'UNKNOWN';

export interface PurchaseResult {
  purchase: Purchase;
  remaining: number;
}

/* ───────────── Errors ───────────── */

export type ApiErrorCode =
  | PurchaseErrorCode
  | 'FILE_TYPE'
  | 'FILE_SIZE'
  | 'VERSION_CONFLICT'
  | 'LIMIT_EXCEEDED'
  | 'VALIDATION'
  /** browser storage quota exceeded or IndexedDB unavailable */
  | 'STORAGE'
  /** imported file is not a valid .vendie file, or is the wrong kind for this action */
  | 'IMPORT_INVALID'
  /** imported file was made by a newer Vendie version */
  | 'IMPORT_VERSION'
  /** action not allowed on an imported (read-only) record */
  | 'READ_ONLY';

export class ApiError extends Error {
  constructor(
    public code: ApiErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ApiError';
  }
}

/* ───────────── API interface (implemented by src/api) ───────────── */

export interface StorageInfo {
  /** bytes used / quota from navigator.storage.estimate(), null if unknown */
  usage: number | null;
  quota: number | null;
  /** true if the browser granted persistent storage */
  persisted: boolean;
  /** last successful full backup export, null if never */
  lastBackupAt: ISODate | null;
}

/** .vendie file kinds. A .vendie file is a ZIP (JSZip) with manifest.json, data.json and images/. */
export type VendieFileKind = 'machine' | 'cabinet' | 'room' | 'backup';

/** Summary read from a .vendie file without importing it. */
export interface VendieFileInfo {
  kind: VendieFileKind;
  /** file format version */
  formatVersion: number;
  exportedAt: ISODate;
  creatorNickname: string | null;
  /** machine/cabinet name, null for room/backup */
  name: string | null;
  imageCount: number;
}

export interface VendieApi {
  // assets
  uploadAsset(file: File): Promise<Asset>;
  listAssets(): Promise<Asset[]>;
  resolveAssetUrls(assetIds: UUID[]): Promise<Record<UUID, string>>;

  // goods
  listGoods(): Promise<Goods[]>;
  createGoods(config: GoodsConfig): Promise<Goods>;
  updateGoods(id: UUID, config: GoodsConfig, expectedVersion: number): Promise<Goods>;
  duplicateGoods(id: UUID): Promise<Goods>;
  deleteGoods(id: UUID): Promise<void>;

  // machines
  listMachines(): Promise<Machine[]>;
  createMachine(type: MachineType, name: string, config: MachineConfig): Promise<Machine>;
  updateMachine(
    id: UUID,
    patch: Partial<Pick<Machine, 'name' | 'config' | 'status'>> & { probabilityMode?: ProbabilityMode },
    expectedVersion: number,
  ): Promise<Machine>;
  deleteMachine(id: UUID): Promise<void>;
  getMachineProbabilityMode(id: UUID): Promise<ProbabilityMode>;

  // listings
  listListings(machineId: UUID): Promise<Listing[]>;
  createListing(
    machineId: UUID,
    input: Pick<Listing, 'goodsId' | 'price' | 'stock' | 'weight' | 'rarity' | 'category' | 'displayTransform'>,
  ): Promise<Listing>;
  updateListing(
    id: UUID,
    patch: Partial<Pick<Listing, 'price' | 'weight' | 'rarity' | 'category' | 'displayTransform'>>,
  ): Promise<Listing>;
  restock(listingId: UUID, quantity: number): Promise<Listing>;
  deleteListing(id: UUID): Promise<void>;

  // buying (from one of my machines)
  getMachineForBuy(machineId: UUID): Promise<SharedMachine>;
  startSession(machineId: UUID, budget: number): Promise<BuySession>;
  getOpenSession(machineId: UUID): Promise<BuySession | null>;
  purchase(sessionId: UUID, selection: PurchaseSelection, requestId: string): Promise<PurchaseResult>;
  /** unclaimed purchases of a session (restored after refresh) */
  listUnclaimed(sessionId: UUID): Promise<Purchase[]>;
  claim(purchaseId: UUID): Promise<Purchase>;
  finishSession(sessionId: UUID): Promise<BuySession>;

  // collection
  listPurchases(): Promise<Purchase[]>;

  // cabinets
  listCabinets(): Promise<(Cabinet & { placements: Placement[] })[]>;
  createCabinet(type: CabinetType, config: CabinetConfig): Promise<Cabinet>;
  updateCabinet(id: UUID, patch: Partial<Pick<Cabinet, 'config'>>, expectedVersion: number): Promise<Cabinet>;
  deleteCabinet(id: UUID): Promise<void>;
  place(cabinetId: UUID, purchaseId: UUID, transform: Transform): Promise<Placement>;
  movePlacement(placementId: UUID, transform: Transform): Promise<Placement>;
  removePlacement(placementId: UUID): Promise<void>;

  // room
  getRoom(): Promise<Room>;
  saveRoom(config: RoomConfig, objects: RoomObject[], expectedVersion: number): Promise<Room>;

  // profile (local, no password)
  getProfile(): Promise<Profile | null>;
  /** create or rename the local profile; VALIDATION if the nickname is invalid */
  saveProfile(nickname: string): Promise<Profile>;

  // .vendie files (replace link sharing)
  exportMachine(machineId: UUID): Promise<Blob>;
  exportCabinet(cabinetId: UUID): Promise<Blob>;
  exportRoom(): Promise<Blob>;
  /** validate and summarize any .vendie file; nothing is saved */
  inspectVendieFile(file: File): Promise<VendieFileInfo>;
  /** save a machine file as a new imported machine with its own independent stock */
  importMachineFile(file: File): Promise<Machine>;
  /** parse a cabinet or room file for read-only viewing; nothing is saved */
  openDisplayFile(file: File): Promise<SharedDisplay>;

  // whole-data backup
  exportBackup(): Promise<Blob>;
  /** replaces ALL local data with the backup contents; validated fully before anything changes */
  importBackup(file: File): Promise<void>;
  clearAllData(): Promise<void>;
  getStorageInfo(): Promise<StorageInfo>;
}
