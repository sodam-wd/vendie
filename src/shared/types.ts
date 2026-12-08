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

export interface Profile {
  id: UUID;
  nickname: string;
  createdAt: ISODate;
}

export interface Session {
  user: Profile;
  /** opaque; managed by supabase-js */
  accessToken: string;
}

export interface Asset {
  id: UUID;
  ownerId: UUID;
  storagePath: string;
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  size: number;
  /** signed or public URL resolved by api layer; may expire */
  url: string;
  createdAt: ISODate;
}

export interface Goods {
  id: UUID;
  ownerId: UUID;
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
  shareToken: string;
  shareEnabled: boolean;
  version: number;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface Listing {
  id: UUID;
  machineId: UUID;
  goodsId: UUID;
  /** live goods config for owner view; buyers see snapshot via shared payload */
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
  /** immutable snapshot of goods at purchase time; images copied/preserved */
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
  shareToken: string;
  shareEnabled: boolean;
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
  shareToken: string;
  shareEnabled: boolean;
  version: number;
}

/* ───────────── Shared (read-only, token-based) payloads ───────────── */

export interface SharedListing {
  id: UUID;
  price: number;
  stock: number;
  rarity: Rarity | null;
  category: string | null;
  displayTransform: Transform | null;
  goods: { type: GoodsType; config: GoodsConfig; imageUrls: Record<string, string> };
}

export interface SharedMachine {
  machine: Pick<Machine, 'id' | 'type' | 'name' | 'config' | 'status'>;
  ownerNickname: string;
  listings: SharedListing[];
  probabilityMode: ProbabilityMode;
  /** resolved urls for assets referenced by machine config */
  imageUrls: Record<string, string>;
}

export interface SharedDisplay {
  kind: 'cabinet' | 'room';
  ownerNickname: string;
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
  | 'LINK_DISABLED'
  | 'SESSION_CLOSED'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'UNKNOWN';

export interface PurchaseResult {
  purchase: Purchase;
  remaining: number;
}

/* ───────────── Errors ───────────── */

export type ApiErrorCode =
  | PurchaseErrorCode
  | 'NICKNAME_TAKEN'
  | 'NICKNAME_INVALID'
  | 'PASSWORD_INVALID'
  | 'INVALID_CREDENTIALS'
  | 'RECOVERY_INVALID'
  | 'FILE_TYPE'
  | 'FILE_SIZE'
  | 'VERSION_CONFLICT'
  | 'LIMIT_EXCEEDED'
  | 'NOT_OWNER'
  | 'VALIDATION'
  | 'NOT_CONFIGURED';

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

export interface SignupResult {
  session: Session;
  /** shown exactly once */
  recoveryCode: string;
}

export interface VendieApi {
  /** true when VITE_SUPABASE_URL / key are present */
  isConfigured(): boolean;

  // auth
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  checkNickname(nickname: string): Promise<{ available: boolean }>;
  signup(nickname: string, password: string, remember: boolean): Promise<SignupResult>;
  login(nickname: string, password: string, remember: boolean): Promise<Session>;
  logout(): Promise<void>;
  /** consumes code, sets new password, returns a fresh recovery code */
  recover(nickname: string, recoveryCode: string, newPassword: string): Promise<{ recoveryCode: string }>;
  changeNickname(newNickname: string, currentPassword: string): Promise<Profile>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  deleteAccount(currentPassword: string): Promise<void>;

  // assets
  uploadAsset(file: File): Promise<Asset>;
  listAssets(): Promise<Asset[]>;
  /** resolve URLs for asset ids (owner or shared context) */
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
    patch: Partial<Pick<Machine, 'name' | 'config' | 'status' | 'shareEnabled'>> & {
      probabilityMode?: ProbabilityMode;
    },
    expectedVersion: number,
  ): Promise<Machine>;
  regenerateMachineToken(id: UUID): Promise<Machine>;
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

  // shared + buying
  getSharedMachine(token: string): Promise<SharedMachine>;
  startSession(machineToken: string, budget: number): Promise<BuySession>;
  getOpenSession(machineToken: string): Promise<BuySession | null>;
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
  updateCabinet(
    id: UUID,
    patch: Partial<Pick<Cabinet, 'config' | 'shareEnabled'>>,
    expectedVersion: number,
  ): Promise<Cabinet>;
  deleteCabinet(id: UUID): Promise<void>;
  place(cabinetId: UUID, purchaseId: UUID, transform: Transform): Promise<Placement>;
  movePlacement(placementId: UUID, transform: Transform): Promise<Placement>;
  removePlacement(placementId: UUID): Promise<void>;

  // room
  getRoom(): Promise<Room>;
  saveRoom(config: RoomConfig, objects: RoomObject[], expectedVersion: number): Promise<Room>;
  setRoomShare(enabled: boolean): Promise<Room>;

  getSharedDisplay(kind: 'cabinet' | 'room', token: string): Promise<SharedDisplay>;
}
