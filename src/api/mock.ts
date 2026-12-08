/**
 * In-memory VendieApi for tests and `?mock=1` local development (DEV only).
 * Follows the same rules as the server: integer coins, atomic stock/budget,
 * idempotent requestId, ownership checks, share-link checks, one placement per purchase.
 * Never used in production builds (see src/api/index.ts).
 */
import {
  ApiError,
  LIMITS,
  collectAssetIds,
  isNonNegativeInt,
  isPositiveInt,
  normalizeNickname,
  validateNickname,
  validatePassword,
  type Asset,
  type BuySession,
  type Cabinet,
  type CabinetConfig,
  type CabinetType,
  type Goods,
  type GoodsConfig,
  type Listing,
  type Machine,
  type MachineConfig,
  type MachineType,
  type Placement,
  type ProbabilityMode,
  type Profile,
  type Purchase,
  type PurchaseSelection,
  type Room,
  type RoomConfig,
  type RoomObject,
  type Session,
  type SharedDisplay,
  type SharedListing,
  type SharedMachine,
  type Transform,
  type UUID,
  type VendieApi,
  defaultRoomConfig,
} from '../shared';
import {
  drawCandidate,
  generateRecoveryCode,
  isValidRequestId,
  normalizeRecoveryCode,
  selectionMatchesMachine,
} from './logic';

interface MockUser {
  profile: Profile;
  norm: string;
  password: string;
  recovery: string | null; // normalized code
}
interface MockMachine extends Machine {
  probabilityMode: ProbabilityMode;
}
interface MockListing extends Omit<Listing, 'goods' | 'soldCount'> {}
interface MockAsset extends Asset {
  deleted: boolean;
}
interface MockRoom extends Room {}

export interface MockOptions {
  /** deterministic draws in tests */
  random?: () => number;
  /** simulated latency in ms (default 0) */
  latency?: number;
}

const DELETED_NICKNAME = '탈퇴한 사용자';

const now = () => new Date().toISOString();
const uuid = (): UUID => crypto.randomUUID();
const token = (): string => {
  const b = new Uint8Array(18);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const clone = <T>(v: T): T => structuredClone(v);

export function createMockApi(opts: MockOptions = {}): VendieApi {
  const rand = opts.random ?? Math.random;
  const users = new Map<UUID, MockUser>();
  const assets = new Map<UUID, MockAsset>();
  const goods = new Map<UUID, Goods>();
  const machines = new Map<UUID, MockMachine>();
  const listings = new Map<UUID, MockListing>();
  const sessions = new Map<UUID, BuySession>();
  const purchases = new Map<UUID, Purchase & { machineId: UUID | null; sellerId: UUID | null }>();
  const purchaseAssets = new Map<UUID, Set<UUID>>(); // purchaseId -> assetIds
  const cabinets = new Map<UUID, Cabinet>();
  const placements = new Map<UUID, Placement>();
  const rooms = new Map<UUID, MockRoom>();
  const listeners = new Set<(s: Session | null) => void>();
  let current: UUID | null = null;

  const wait = async () => {
    if (opts.latency) await new Promise((r) => setTimeout(r, opts.latency));
  };
  const fail = (code: ConstructorParameters<typeof ApiError>[0]): never => {
    throw new ApiError(code);
  };
  const me = (): MockUser => {
    const u = current ? users.get(current) : undefined;
    if (!u) fail('UNAUTHORIZED');
    return u!;
  };
  const session = (): Session | null => {
    const u = current ? users.get(current) : undefined;
    return u ? { user: clone(u.profile), accessToken: `mock-${u.profile.id}` } : null;
  };
  const emit = () => {
    const s = session();
    listeners.forEach((cb) => cb(s));
  };
  const byNorm = (norm: string) => [...users.values()].find((u) => u.norm === norm);
  const nicknameOf = (id: UUID | null) => (id && users.get(id)?.profile.nickname) || DELETED_NICKNAME;
  const assertNickname = (n: string) => {
    if (validateNickname(n) !== 'ok') fail('NICKNAME_INVALID');
  };
  const assertPassword = (p: string) => {
    if (!validatePassword(p)) fail('PASSWORD_INVALID');
  };
  const reauth = (u: MockUser, password: string) => {
    if (u.password !== password) fail('INVALID_CREDENTIALS');
  };
  /** assets referenced by config must belong to the owner */
  const assertOwnAssets = (ownerId: UUID, config: unknown) => {
    for (const id of collectAssetIds(config)) {
      const a = assets.get(id);
      if (!a || a.ownerId !== ownerId) fail('VALIDATION');
    }
  };
  const assertConfig = (config: { type?: unknown; schemaVersion?: unknown }, type: string) => {
    if (!config || config.type !== type || config.schemaVersion !== 1) fail('VALIDATION');
    if (JSON.stringify(config).length > 200_000) fail('VALIDATION');
  };
  const urlMap = (ids: Iterable<UUID>): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const id of ids) {
      const a = assets.get(id);
      if (a) out[id] = a.url;
    }
    return out;
  };
  const publicPurchase = (p: Purchase & { machineId: UUID | null; sellerId: UUID | null }): Purchase => {
    const { machineId: _m, sellerId: _s, ...rest } = p;
    const ids = purchaseAssets.get(p.id) ?? new Set<UUID>();
    return clone({ ...rest, goodsSnapshot: { ...rest.goodsSnapshot, imageUrls: urlMap(ids) } });
  };
  const ownMachine = (id: UUID): MockMachine => {
    const m = machines.get(id);
    if (!m) fail('NOT_FOUND');
    if (m!.ownerId !== me().profile.id) fail('NOT_OWNER');
    return m!;
  };
  const ownListing = (id: UUID): MockListing => {
    const l = listings.get(id);
    if (!l) fail('NOT_FOUND');
    ownMachine(l!.machineId);
    return l!;
  };
  const ownCabinet = (id: UUID): Cabinet => {
    const c = cabinets.get(id);
    if (!c) fail('NOT_FOUND');
    if (c!.ownerId !== me().profile.id) fail('NOT_OWNER');
    return c!;
  };
  const soldCount = (listingId: UUID) => [...purchases.values()].filter((p) => p.listingId === listingId).length;
  const listingOut = (l: MockListing): Listing => ({
    ...clone(l),
    goods: goods.has(l.goodsId) ? clone(goods.get(l.goodsId)!) : undefined,
    soldCount: soldCount(l.id),
  });
  const machineOut = (m: MockMachine): Machine => {
    const { probabilityMode: _p, ...rest } = m;
    return clone(rest);
  };
  const checkVersion = (actual: number, expected: number) => {
    if (actual !== expected) fail('VERSION_CONFLICT');
  };
  const machineByToken = (t: string): MockMachine => {
    const m = [...machines.values()].find((x) => x.shareToken === t);
    if (!m) fail('NOT_FOUND');
    if (!m!.shareEnabled) fail('LINK_DISABLED');
    return m!;
  };
  const ensureRoom = (ownerId: UUID): MockRoom => {
    let r = rooms.get(ownerId);
    if (!r) {
      r = { ownerId, config: defaultRoomConfig(), objects: [], shareToken: token(), shareEnabled: false, version: 1 };
      rooms.set(ownerId, r);
    }
    return r;
  };
  const cabinetWithPlacements = (c: Cabinet) => ({
    ...clone(c),
    placements: [...placements.values()]
      .filter((p) => p.cabinetId === c.id)
      .map((p) => ({ ...clone(p), purchase: publicPurchase(purchases.get(p.purchaseId)!) })),
  });
  const assertTransform = (t: Transform) => {
    const ok =
      t &&
      [t.position, t.rotation, t.scale].every(
        (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)),
      );
    if (!ok) fail('VALIDATION');
  };

  const api: VendieApi = {
    isConfigured: () => true,

    /* ───────── auth ───────── */
    async getSession() {
      return session();
    },
    onAuthChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async checkNickname(nickname) {
      await wait();
      assertNickname(nickname);
      return { available: !byNorm(normalizeNickname(nickname)) };
    },
    async signup(nickname, password) {
      await wait();
      assertNickname(nickname);
      assertPassword(password);
      const norm = normalizeNickname(nickname);
      if (byNorm(norm)) fail('NICKNAME_TAKEN');
      const id = uuid();
      const code = generateRecoveryCode();
      users.set(id, {
        profile: { id, nickname: nickname.normalize('NFKC').trim(), createdAt: now() },
        norm,
        password,
        recovery: normalizeRecoveryCode(code),
      });
      current = id;
      emit();
      return { session: session()!, recoveryCode: code };
    },
    async login(nickname, password) {
      await wait();
      const u = byNorm(normalizeNickname(nickname));
      if (!u || u.password !== password) fail('INVALID_CREDENTIALS');
      current = u!.profile.id;
      emit();
      return session()!;
    },
    async logout() {
      current = null;
      emit();
    },
    async recover(nickname, recoveryCode, newPassword) {
      await wait();
      assertPassword(newPassword);
      const u = byNorm(normalizeNickname(nickname));
      if (!u || !u.recovery || u.recovery !== normalizeRecoveryCode(recoveryCode)) fail('RECOVERY_INVALID');
      const code = generateRecoveryCode();
      u!.recovery = normalizeRecoveryCode(code);
      u!.password = newPassword;
      if (current === u!.profile.id) {
        current = null; // all sessions revoked
        emit();
      }
      return { recoveryCode: code };
    },
    async changeNickname(newNickname, currentPassword) {
      await wait();
      const u = me();
      reauth(u, currentPassword);
      assertNickname(newNickname);
      const norm = normalizeNickname(newNickname);
      const other = byNorm(norm);
      if (other && other !== u) fail('NICKNAME_TAKEN');
      u.norm = norm;
      u.profile.nickname = newNickname.normalize('NFKC').trim();
      emit();
      return clone(u.profile);
    },
    async changePassword(currentPassword, newPassword) {
      await wait();
      const u = me();
      reauth(u, currentPassword);
      assertPassword(newPassword);
      u.password = newPassword;
    },
    async deleteAccount(currentPassword) {
      await wait();
      const u = me();
      reauth(u, currentPassword);
      const uid = u.profile.id;
      // buyer data
      for (const p of [...purchases.values()]) if (p.buyerId === uid) {
        purchases.delete(p.id);
        purchaseAssets.delete(p.id);
      }
      for (const s of [...sessions.values()]) if (s.buyerId === uid) sessions.delete(s.id);
      // owned content (purchases of others keep their snapshots)
      for (const c of [...cabinets.values()]) if (c.ownerId === uid) await removeCabinet(c.id);
      for (const m of [...machines.values()]) if (m.ownerId === uid) removeMachine(m.id);
      for (const g of [...goods.values()]) if (g.ownerId === uid) goods.delete(g.id);
      for (const a of assets.values()) if (a.ownerId === uid) a.deleted = true; // kept if referenced
      for (const p of purchases.values()) if (p.sellerId === uid) p.sellerId = null;
      rooms.delete(uid);
      users.delete(uid);
      current = null;
      emit();
    },

    /* ───────── assets ───────── */
    async uploadAsset(file) {
      await wait();
      const u = me();
      if (!(LIMITS.uploadMimes as readonly string[]).includes(file.type)) fail('FILE_TYPE');
      if (file.size <= 0 || file.size > LIMITS.uploadMaxBytes) fail('FILE_SIZE');
      const id = uuid();
      const ext = file.type.split('/')[1];
      const url =
        typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : `mock://asset/${id}.${ext}`;
      const a: MockAsset = {
        id,
        ownerId: u.profile.id,
        storagePath: `${u.profile.id}/${id}.${ext}`,
        mime: file.type as Asset['mime'],
        size: file.size,
        url,
        createdAt: now(),
        deleted: false,
      };
      assets.set(id, a);
      const { deleted: _d, ...out } = a;
      return clone(out);
    },
    async listAssets() {
      const uid = me().profile.id;
      return [...assets.values()]
        .filter((a) => a.ownerId === uid && !a.deleted)
        .map(({ deleted: _d, ...a }) => clone(a));
    },
    async resolveAssetUrls(ids) {
      const uid = me().profile.id;
      const mine = new Set<UUID>();
      for (const p of purchases.values()) if (p.buyerId === uid) purchaseAssets.get(p.id)?.forEach((x) => mine.add(x));
      return urlMap(ids.filter((id) => assets.get(id)?.ownerId === uid || mine.has(id)));
    },

    /* ───────── goods ───────── */
    async listGoods() {
      const uid = me().profile.id;
      return [...goods.values()].filter((g) => g.ownerId === uid).map(clone);
    },
    async createGoods(config: GoodsConfig) {
      await wait();
      const uid = me().profile.id;
      assertConfig(config, config?.type);
      assertOwnAssets(uid, config);
      const g: Goods = { id: uuid(), ownerId: uid, type: config.type, config: clone(config), version: 1, createdAt: now(), updatedAt: now() };
      goods.set(g.id, g);
      return clone(g);
    },
    async updateGoods(id, config, expectedVersion) {
      await wait();
      const uid = me().profile.id;
      const g = goods.get(id);
      if (!g) fail('NOT_FOUND');
      if (g!.ownerId !== uid) fail('NOT_OWNER');
      assertConfig(config, g!.type);
      assertOwnAssets(uid, config);
      checkVersion(g!.version, expectedVersion);
      g!.config = clone(config);
      g!.version += 1;
      g!.updatedAt = now();
      return clone(g!);
    },
    async duplicateGoods(id) {
      const uid = me().profile.id;
      const g = goods.get(id);
      if (!g) fail('NOT_FOUND');
      if (g!.ownerId !== uid) fail('NOT_OWNER');
      const copy: Goods = { ...clone(g!), id: uuid(), version: 1, createdAt: now(), updatedAt: now() };
      goods.set(copy.id, copy);
      return clone(copy);
    },
    async deleteGoods(id) {
      const uid = me().profile.id;
      const g = goods.get(id);
      if (!g) fail('NOT_FOUND');
      if (g!.ownerId !== uid) fail('NOT_OWNER');
      goods.delete(id);
      for (const l of [...listings.values()]) if (l.goodsId === id) listings.delete(l.id);
    },

    /* ───────── machines ───────── */
    async listMachines() {
      const uid = me().profile.id;
      return [...machines.values()].filter((m) => m.ownerId === uid).map(machineOut);
    },
    async createMachine(type: MachineType, name: string, config: MachineConfig) {
      await wait();
      const uid = me().profile.id;
      assertConfig(config, type);
      assertOwnAssets(uid, config);
      if (typeof name !== 'string' || name.trim().length < 1 || name.length > 40) fail('VALIDATION');
      const m: MockMachine = {
        id: uuid(),
        ownerId: uid,
        type,
        name: name.trim(),
        config: clone(config),
        status: 'active',
        shareToken: token(),
        shareEnabled: true,
        version: 1,
        createdAt: now(),
        updatedAt: now(),
        probabilityMode: 'uniform',
      };
      machines.set(m.id, m);
      return machineOut(m);
    },
    async updateMachine(id, patch, expectedVersion) {
      await wait();
      const m = ownMachine(id);
      checkVersion(m.version, expectedVersion);
      if (patch.config !== undefined) {
        assertConfig(patch.config, m.type);
        assertOwnAssets(m.ownerId, patch.config);
        m.config = clone(patch.config);
      }
      if (patch.name !== undefined) {
        if (patch.name.trim().length < 1 || patch.name.length > 40) fail('VALIDATION');
        m.name = patch.name.trim();
      }
      if (patch.status !== undefined) {
        if (patch.status !== 'active' && patch.status !== 'paused') fail('VALIDATION');
        m.status = patch.status;
      }
      if (patch.shareEnabled !== undefined) m.shareEnabled = !!patch.shareEnabled;
      if (patch.probabilityMode !== undefined) {
        if (patch.probabilityMode !== 'uniform' && patch.probabilityMode !== 'weighted') fail('VALIDATION');
        m.probabilityMode = patch.probabilityMode;
      }
      m.version += 1;
      m.updatedAt = now();
      return machineOut(m);
    },
    async regenerateMachineToken(id) {
      const m = ownMachine(id);
      m.shareToken = token();
      m.version += 1;
      m.updatedAt = now();
      return machineOut(m);
    },
    async deleteMachine(id) {
      ownMachine(id);
      removeMachine(id);
    },
    async getMachineProbabilityMode(id) {
      return ownMachine(id).probabilityMode;
    },

    /* ───────── listings ───────── */
    async listListings(machineId) {
      ownMachine(machineId);
      return [...listings.values()].filter((l) => l.machineId === machineId).map(listingOut);
    },
    async createListing(machineId, input) {
      await wait();
      const m = ownMachine(machineId);
      const g = goods.get(input.goodsId);
      if (!g || g.ownerId !== m.ownerId) fail('VALIDATION');
      validateListingFields(input);
      if (!isNonNegativeInt(input.stock, LIMITS.stockMax)) fail('VALIDATION');
      const l: MockListing = {
        id: uuid(),
        machineId,
        goodsId: input.goodsId,
        price: input.price,
        stock: input.stock,
        weight: input.weight,
        rarity: input.rarity ?? null,
        category: input.category ?? null,
        displayTransform: input.displayTransform ? clone(input.displayTransform) : null,
        createdAt: now(),
      };
      listings.set(l.id, l);
      return listingOut(l);
    },
    async updateListing(id, patch) {
      await wait();
      const l = ownListing(id);
      validateListingFields({ ...l, ...patch });
      Object.assign(l, clone(patch));
      return listingOut(l);
    },
    async restock(listingId, quantity) {
      await wait();
      const l = ownListing(listingId);
      if (!isPositiveInt(quantity, LIMITS.stockMax) || l.stock + quantity > LIMITS.stockMax) fail('VALIDATION');
      l.stock += quantity;
      return listingOut(l);
    },
    async deleteListing(id) {
      ownListing(id);
      listings.delete(id);
    },

    /* ───────── shared + buying ───────── */
    async getSharedMachine(t) {
      await wait();
      const m = machineByToken(t);
      const ids = new Set<UUID>(collectAssetIds(m.config));
      const ls: SharedListing[] = [...listings.values()]
        .filter((l) => l.machineId === m.id)
        .map((l) => {
          const g = goods.get(l.goodsId)!;
          const gIds = collectAssetIds(g.config);
          gIds.forEach((x) => ids.add(x));
          return {
            id: l.id,
            price: l.price,
            stock: l.stock,
            rarity: l.rarity,
            category: l.category,
            displayTransform: clone(l.displayTransform),
            goods: { type: g.type, config: clone(g.config), imageUrls: urlMap(gIds) },
          };
        });
      const out: SharedMachine = {
        machine: { id: m.id, type: m.type, name: m.name, config: clone(m.config), status: m.status },
        ownerNickname: nicknameOf(m.ownerId),
        listings: ls,
        probabilityMode: m.probabilityMode,
        imageUrls: urlMap(ids),
      };
      return out;
    },
    async startSession(t, budget) {
      await wait();
      const uid = me().profile.id;
      const m = machineByToken(t);
      if (m.status !== 'active') fail('MACHINE_PAUSED');
      if (!isPositiveInt(budget, LIMITS.budgetMax)) fail('VALIDATION');
      for (const s of sessions.values())
        if (s.buyerId === uid && s.machineId === m.id && s.status === 'open') s.status = 'finished';
      const s: BuySession = {
        id: uuid(),
        buyerId: uid,
        machineId: m.id,
        initialBudget: budget,
        remaining: budget,
        status: 'open',
        createdAt: now(),
      };
      sessions.set(s.id, s);
      return clone(s);
    },
    async getOpenSession(t) {
      const uid = me().profile.id;
      const m = machineByToken(t);
      const s = [...sessions.values()].find((x) => x.buyerId === uid && x.machineId === m.id && x.status === 'open');
      return s ? clone(s) : null;
    },
    async purchase(sessionId, selection: PurchaseSelection, requestId) {
      await wait();
      // Everything below runs synchronously: the JS equivalent of one DB transaction.
      const uid = me().profile.id;
      if (!isValidRequestId(requestId)) fail('VALIDATION');
      const s = sessions.get(sessionId);
      if (!s || s.buyerId !== uid) fail('NOT_FOUND');
      const dup = [...purchases.values()].find((p) => p.buyerId === uid && p.requestId === requestId);
      if (dup) return { purchase: publicPurchase(dup), remaining: sessions.get(dup.sessionId)?.remaining ?? s!.remaining };
      if (s!.status !== 'open') fail('SESSION_CLOSED');
      const m = machines.get(s!.machineId);
      if (!m) fail('NOT_FOUND');
      if (!m!.shareEnabled) fail('LINK_DISABLED');
      if (m!.status !== 'active') fail('MACHINE_PAUSED');
      if (!selection || !selectionMatchesMachine(m!.type, selection)) fail('VALIDATION');
      let pool = [...listings.values()].filter((l) => l.machineId === m!.id);
      if (selection.mode === 'fixed') {
        pool = pool.filter((l) => l.id === selection.listingId);
        if (pool.length === 0) fail('NOT_FOUND');
      } else if (selection.mode === 'category') {
        pool = pool.filter((l) => l.category === selection.category);
        if (pool.length === 0) fail('NOT_FOUND');
      }
      const candidates = pool.filter((l) => l.stock > 0).sort((a, b) => (a.id < b.id ? -1 : 1));
      const chosen = drawCandidate(candidates, m!.probabilityMode, rand);
      if (!chosen) fail('SOLD_OUT');
      if (chosen!.price > s!.remaining) fail('INSUFFICIENT_BUDGET');
      const g = goods.get(chosen!.goodsId);
      if (!g) fail('NOT_FOUND');
      chosen!.stock -= 1;
      s!.remaining -= chosen!.price;
      const p = {
        id: uuid(),
        sessionId: s!.id,
        listingId: chosen!.id,
        buyerId: uid,
        requestId,
        price: chosen!.price,
        goodsSnapshot: { type: g!.type, config: clone(g!.config), imageUrls: {} },
        rarity: chosen!.rarity,
        machineName: m!.name,
        createdAt: now(),
        claimedAt: null,
        machineId: m!.id,
        sellerId: m!.ownerId,
      };
      purchases.set(p.id, p);
      purchaseAssets.set(
        p.id,
        new Set([...collectAssetIds(g!.config)].filter((id) => assets.get(id)?.ownerId === m!.ownerId)),
      );
      return { purchase: publicPurchase(p), remaining: s!.remaining };
    },
    async listUnclaimed(sessionId) {
      const uid = me().profile.id;
      return [...purchases.values()]
        .filter((p) => p.buyerId === uid && p.sessionId === sessionId && !p.claimedAt)
        .map(publicPurchase);
    },
    async claim(purchaseId) {
      const uid = me().profile.id;
      const p = purchases.get(purchaseId);
      if (!p || p.buyerId !== uid) fail('NOT_FOUND');
      p!.claimedAt ??= now();
      return publicPurchase(p!);
    },
    async finishSession(sessionId) {
      const uid = me().profile.id;
      const s = sessions.get(sessionId);
      if (!s || s.buyerId !== uid) fail('NOT_FOUND');
      s!.status = 'finished';
      return clone(s!);
    },

    /* ───────── collection ───────── */
    async listPurchases() {
      const uid = me().profile.id;
      return [...purchases.values()]
        .filter((p) => p.buyerId === uid)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .map(publicPurchase);
    },

    /* ───────── cabinets ───────── */
    async listCabinets() {
      const uid = me().profile.id;
      return [...cabinets.values()]
        .filter((c) => c.ownerId === uid)
        .map((c) => ({ ...clone(c), placements: [...placements.values()].filter((p) => p.cabinetId === c.id).map(clone) }));
    },
    async createCabinet(type: CabinetType, config: CabinetConfig) {
      await wait();
      const uid = me().profile.id;
      assertConfig(config, type);
      assertOwnAssets(uid, config);
      const c: Cabinet = {
        id: uuid(),
        ownerId: uid,
        type,
        config: clone(config),
        shareToken: token(),
        shareEnabled: false,
        version: 1,
        createdAt: now(),
        updatedAt: now(),
      };
      cabinets.set(c.id, c);
      return clone(c);
    },
    async updateCabinet(id, patch, expectedVersion) {
      await wait();
      const c = ownCabinet(id);
      checkVersion(c.version, expectedVersion);
      if (patch.config !== undefined) {
        assertConfig(patch.config, c.type);
        assertOwnAssets(c.ownerId, patch.config);
        c.config = clone(patch.config);
      }
      if (patch.shareEnabled !== undefined) c.shareEnabled = !!patch.shareEnabled;
      c.version += 1;
      c.updatedAt = now();
      return clone(c);
    },
    async deleteCabinet(id) {
      ownCabinet(id);
      await removeCabinet(id);
    },
    async place(cabinetId, purchaseId, transform) {
      await wait();
      const uid = me().profile.id;
      ownCabinet(cabinetId);
      assertTransform(transform);
      const p = purchases.get(purchaseId);
      if (!p || p.buyerId !== uid) fail('NOT_OWNER');
      if (!p!.claimedAt) fail('VALIDATION');
      if ([...placements.values()].some((x) => x.purchaseId === purchaseId)) fail('LIMIT_EXCEEDED');
      const pl: Placement = { id: uuid(), cabinetId, purchaseId, transform: clone(transform) };
      placements.set(pl.id, pl);
      return clone(pl);
    },
    async movePlacement(placementId, transform) {
      const pl = placements.get(placementId);
      if (!pl) fail('NOT_FOUND');
      ownCabinet(pl!.cabinetId);
      assertTransform(transform);
      pl!.transform = clone(transform);
      return clone(pl!);
    },
    async removePlacement(placementId) {
      const pl = placements.get(placementId);
      if (!pl) fail('NOT_FOUND');
      ownCabinet(pl!.cabinetId);
      placements.delete(placementId);
    },

    /* ───────── room ───────── */
    async getRoom() {
      return clone(ensureRoom(me().profile.id));
    },
    async saveRoom(config: RoomConfig, objects: RoomObject[], expectedVersion) {
      await wait();
      const uid = me().profile.id;
      const r = ensureRoom(uid);
      checkVersion(r.version, expectedVersion);
      if (!config || config.schemaVersion !== 1 || !Array.isArray(objects) || objects.length > 100) fail('VALIDATION');
      for (const o of objects) {
        assertTransform(o.transform);
        if (o.objectType === 'machine' && machines.get(o.objectId ?? '')?.ownerId !== uid) fail('NOT_OWNER');
        if (o.objectType === 'cabinet' && cabinets.get(o.objectId ?? '')?.ownerId !== uid) fail('NOT_OWNER');
      }
      assertOwnAssets(uid, config);
      r.config = clone(config);
      r.objects = clone(objects);
      r.version += 1;
      return clone(r);
    },
    async setRoomShare(enabled) {
      const r = ensureRoom(me().profile.id);
      r.shareEnabled = !!enabled;
      r.version += 1;
      return clone(r);
    },
    async getSharedDisplay(kind, t) {
      await wait();
      if (kind === 'cabinet') {
        const c = [...cabinets.values()].find((x) => x.shareToken === t);
        if (!c) fail('NOT_FOUND');
        if (!c!.shareEnabled) fail('LINK_DISABLED');
        const full = cabinetWithPlacements(c!);
        const ids = new Set<UUID>(collectAssetIds(c!.config));
        full.placements.forEach((p) => purchaseAssets.get(p.purchaseId)?.forEach((x) => ids.add(x)));
        const out: SharedDisplay = { kind, ownerNickname: nicknameOf(c!.ownerId), cabinet: full, imageUrls: urlMap(ids) };
        return out;
      }
      const r = [...rooms.values()].find((x) => x.shareToken === t);
      if (!r) fail('NOT_FOUND');
      if (!r!.shareEnabled) fail('LINK_DISABLED');
      const ids = new Set<UUID>(collectAssetIds(r!.config));
      const cabIds = r!.objects.filter((o) => o.objectType === 'cabinet').map((o) => o.objectId);
      const macIds = r!.objects.filter((o) => o.objectType === 'machine').map((o) => o.objectId);
      const cabs = [...cabinets.values()].filter((c) => c.ownerId === r!.ownerId && cabIds.includes(c.id)).map(cabinetWithPlacements);
      cabs.forEach((c) => {
        collectAssetIds(c.config, ids);
        c.placements.forEach((p) => purchaseAssets.get(p.purchaseId)?.forEach((x) => ids.add(x)));
      });
      const macs = [...machines.values()]
        .filter((m) => m.ownerId === r!.ownerId && macIds.includes(m.id))
        .map((m) => ({ id: m.id, type: m.type, name: m.name, config: clone(m.config) }));
      macs.forEach((m) => collectAssetIds(m.config, ids));
      const out: SharedDisplay = {
        kind,
        ownerNickname: nicknameOf(r!.ownerId),
        room: clone(r!),
        cabinets: cabs,
        machines: macs,
        imageUrls: urlMap(ids),
      };
      return out;
    },
  };

  function validateListingFields(x: {
    price: number;
    weight: number;
    rarity: Listing['rarity'];
    category: string | null;
    displayTransform: Transform | null;
  }) {
    if (!isPositiveInt(x.price, LIMITS.priceMax)) fail('VALIDATION');
    if (!isPositiveInt(x.weight, 1_000_000)) fail('VALIDATION');
    if (x.rarity != null && !['common', 'rare', 'epic', 'legendary'].includes(x.rarity)) fail('VALIDATION');
    if (x.category != null && (typeof x.category !== 'string' || x.category.length < 1 || x.category.length > 20))
      fail('VALIDATION');
    if (x.displayTransform) assertTransform(x.displayTransform);
  }
  function removeMachine(id: UUID) {
    for (const l of [...listings.values()]) if (l.machineId === id) listings.delete(l.id);
    for (const s of [...sessions.values()]) if (s.machineId === id) s.status = 'finished';
    for (const p of purchases.values()) if (p.machineId === id) p.machineId = null;
    machines.delete(id);
  }
  async function removeCabinet(id: UUID) {
    for (const p of [...placements.values()]) if (p.cabinetId === id) placements.delete(p.id);
    cabinets.delete(id);
  }

  return api;
}
