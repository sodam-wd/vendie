/**
 * VendieApi backed by Supabase (supabase-js). Uses only the public URL + anon/publishable key.
 * Privileged work (accounts, shared links) goes through Edge Functions; stock, budget and
 * purchases change only through SQL functions (see supabase/migrations).
 */
import {
  createClient,
  FunctionsFetchError,
  FunctionsHttpError,
  FunctionsRelayError,
  type Session as SbSession,
  type SupabaseClient,
} from '@supabase/supabase-js';
import {
  ApiError,
  LIMITS,
  collectAssetIds,
  isPositiveInt,
  validateNickname,
  validatePassword,
  type Asset,
  type BuySession,
  type Cabinet,
  type Goods,
  type Listing,
  type Machine,
  type Placement,
  type Profile,
  type Purchase,
  type Room,
  type Session,
  type SharedDisplay,
  type SharedMachine,
  type UUID,
  type VendieApi,
} from '../shared';
import { fromDbError, fromFunctionBody, fromStorageError, isNetworkMessage } from './errors';
import { isValidRequestId } from './logic';

const BUCKET = 'assets';
const URL_TTL_S = 3600;
const MAX_IMAGE_PX = 8192;
const REMEMBER_KEY = 'vendie.remember';

/* ───────── row mappers (snake_case → contract) ───────── */

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const toGoods = (r: Row): Goods => ({
  id: r.id,
  ownerId: r.owner_id,
  type: r.type,
  config: r.config,
  version: r.version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toMachine = (r: Row): Machine => ({
  id: r.id,
  ownerId: r.owner_id,
  type: r.type,
  name: r.name,
  config: r.config,
  status: r.status,
  shareToken: r.share_token,
  shareEnabled: r.share_enabled,
  version: r.version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toListing = (r: Row, sold: number): Listing => ({
  id: r.id,
  machineId: r.machine_id,
  goodsId: r.goods_id,
  goods: r.goods ? toGoods(r.goods) : undefined,
  price: r.price,
  stock: r.stock,
  weight: r.weight,
  rarity: r.rarity,
  category: r.category,
  displayTransform: r.display_transform,
  soldCount: sold,
  createdAt: r.created_at,
});
const toPurchase = (r: Row): Purchase => ({
  id: r.id,
  sessionId: r.session_id,
  listingId: r.listing_id,
  buyerId: r.buyer_id,
  requestId: r.request_id,
  price: r.price,
  goodsSnapshot: { ...r.goods_snapshot, imageUrls: {} },
  rarity: r.rarity,
  machineName: r.machine_name,
  createdAt: r.created_at,
  claimedAt: r.claimed_at,
});
const toCabinet = (r: Row): Cabinet => ({
  id: r.id,
  ownerId: r.owner_id,
  type: r.type,
  config: r.config,
  shareToken: r.share_token,
  shareEnabled: r.share_enabled,
  version: r.version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toPlacement = (r: Row): Placement => ({
  id: r.id,
  cabinetId: r.cabinet_id,
  purchaseId: r.purchase_id,
  transform: r.transform,
});
const toProfile = (r: Row): Profile => ({ id: r.id, nickname: r.nickname, createdAt: r.created_at ?? r.createdAt });

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Session storage that honours "keep me signed in". */
function rememberStorage() {
  const hasWindow = typeof window !== 'undefined';
  const target = () =>
    hasWindow && window.localStorage.getItem(REMEMBER_KEY) === '0' ? window.sessionStorage : window.localStorage;
  return {
    getItem: (k: string) => (hasWindow ? target().getItem(k) : null),
    setItem: (k: string, v: string) => {
      if (hasWindow) target().setItem(k, v);
    },
    removeItem: (k: string) => {
      if (!hasWindow) return;
      window.localStorage.removeItem(k);
      window.sessionStorage.removeItem(k);
    },
  };
}

function setRemember(remember: boolean) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0');
}

/** Checks the browser can decode the file as an image (rejects disguised files). */
async function assertDecodable(file: File) {
  if (typeof createImageBitmap !== 'function') return;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new ApiError('FILE_TYPE');
  }
  const tooBig = bmp.width > MAX_IMAGE_PX || bmp.height > MAX_IMAGE_PX || bmp.width < 1 || bmp.height < 1;
  bmp.close?.();
  if (tooBig) throw new ApiError('FILE_SIZE');
}

export function createSupabaseApi(url: string, anonKey: string, opts: { fetch?: typeof fetch } = {}): VendieApi {
  const sb: SupabaseClient = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storage: rememberStorage() },
    ...(opts.fetch ? { global: { fetch: opts.fetch } } : {}),
  });

  let profile: Profile | null = null;
  const urlCache = new Map<string, { url: string; exp: number }>();
  const localListeners = new Set<(s: Session | null) => void>();

  /* ───────── internals ───────── */

  async function sbSession(): Promise<SbSession | null> {
    const { data } = await sb.auth.getSession();
    return data.session;
  }
  async function uid(): Promise<UUID> {
    const s = await sbSession();
    if (!s) throw new ApiError('UNAUTHORIZED');
    return s.user.id;
  }
  async function loadProfile(userId: UUID): Promise<Profile | null> {
    if (profile?.id === userId) return profile;
    const { data, error } = await sb.from('profiles').select('id,nickname,created_at').eq('id', userId).maybeSingle();
    if (error || !data) return null;
    profile = toProfile(data);
    return profile;
  }
  async function toSession(s: SbSession | null): Promise<Session | null> {
    if (!s) return null;
    const p = await loadProfile(s.user.id);
    return p ? { user: p, accessToken: s.access_token } : null;
  }
  function notify(s: Session | null) {
    localListeners.forEach((cb) => cb(s));
  }

  async function fn<T>(name: string, body: Record<string, unknown>): Promise<T> {
    let res: { data: unknown; error: unknown };
    try {
      res = await sb.functions.invoke(name, { body });
    } catch (e) {
      throw new ApiError(isNetworkMessage(String(e)) ? 'NETWORK' : 'UNKNOWN');
    }
    const { data, error } = res;
    if (error) {
      if (error instanceof FunctionsHttpError) {
        const r = error.context as Response;
        const json = await r.json().catch(() => null);
        throw fromFunctionBody(json, r.status);
      }
      if (error instanceof FunctionsFetchError || error instanceof FunctionsRelayError) throw new ApiError('NETWORK');
      throw new ApiError('UNKNOWN');
    }
    return data as T;
  }

  async function rpc<T>(name: string, args: Record<string, unknown>, unique?: Parameters<typeof fromDbError>[1]) {
    const { data, error } = await sb.rpc(name, args);
    if (error) throw fromDbError(error, unique);
    return data as T;
  }

  async function adoptSession(s: { access_token: string; refresh_token: string }, p: Profile | null) {
    if (p) profile = p;
    const { data, error } = await sb.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
    if (error || !data.session) throw new ApiError('UNKNOWN');
    const out = await toSession(data.session);
    if (!out) throw new ApiError('UNKNOWN');
    return out;
  }

  /** Signs storage paths, reusing unexpired URLs. */
  async function signPaths(paths: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const now = Date.now();
    const need: string[] = [];
    for (const p of new Set(paths)) {
      const c = urlCache.get(p);
      if (c && c.exp - now > 5 * 60_000) out[p] = c.url;
      else need.push(p);
    }
    for (let i = 0; i < need.length; i += 100) {
      const chunk = need.slice(i, i + 100);
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(chunk, URL_TTL_S);
      if (error) throw fromStorageError(error);
      for (const d of data ?? []) {
        if (d.signedUrl && d.path && !d.error) {
          out[d.path] = d.signedUrl;
          urlCache.set(d.path, { url: d.signedUrl, exp: now + URL_TTL_S * 1000 });
        }
      }
    }
    return out;
  }

  async function urlsForAssetIds(ids: UUID[]): Promise<Record<UUID, string>> {
    const unique = [...new Set(ids)].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    if (unique.length === 0) return {};
    const { data, error } = await sb.from('assets').select('id,storage_path').in('id', unique);
    if (error) throw fromDbError(error);
    const signed = await signPaths((data ?? []).map((r) => r.storage_path));
    const out: Record<UUID, string> = {};
    for (const r of data ?? []) if (signed[r.storage_path]) out[r.id] = signed[r.storage_path];
    return out;
  }

  async function withImageUrls(list: Purchase[]): Promise<Purchase[]> {
    const ids = new Set<string>();
    list.forEach((p) => collectAssetIds(p.goodsSnapshot.config, ids));
    const urls = await urlsForAssetIds([...ids]);
    for (const p of list) {
      const own: Record<string, string> = {};
      for (const id of collectAssetIds(p.goodsSnapshot.config)) if (urls[id]) own[id] = urls[id];
      p.goodsSnapshot.imageUrls = own;
    }
    return list;
  }

  async function soldCounts(machineId: UUID): Promise<Map<UUID, number>> {
    const data = await rpc<{ listing_id: UUID; sold: number }[]>('listing_sold_counts', { p_machine: machineId });
    return new Map((data ?? []).map((r) => [r.listing_id, r.sold]));
  }

  /** optimistic update: 0 rows means missing (or not ours) vs stale version */
  async function versionedUpdate(table: string, id: UUID, patch: Row, expected: number, select = '*'): Promise<Row> {
    const { data, error } = await sb.from(table).update(patch).eq('id', id).eq('version', expected).select(select);
    if (error) throw fromDbError(error);
    if (data && data.length === 1) return data[0] as unknown as Row;
    const { data: exists } = await sb.from(table).select('id').eq('id', id).maybeSingle();
    throw new ApiError(exists ? 'VERSION_CONFLICT' : 'NOT_FOUND');
  }

  async function deleteOwned(table: string, id: UUID) {
    const { data, error } = await sb.from(table).delete().eq('id', id).select('id');
    if (error) throw fromDbError(error);
    if (!data || data.length === 0) throw new ApiError('NOT_FOUND');
  }

  /* ───────── API ───────── */

  const api: VendieApi = {
    isConfigured: () => true,

    async getSession() {
      return toSession(await sbSession());
    },

    onAuthChange(cb) {
      localListeners.add(cb);
      const { data } = sb.auth.onAuthStateChange((_event, s) => {
        // supabase-js: do not await other supabase calls inside this callback
        setTimeout(() => {
          if (!s) profile = null;
          toSession(s).then(cb, () => cb(null));
        }, 0);
      });
      return () => {
        localListeners.delete(cb);
        data.subscription.unsubscribe();
      };
    },

    async checkNickname(nickname) {
      if (validateNickname(nickname) !== 'ok') throw new ApiError('NICKNAME_INVALID');
      return fn<{ available: boolean }>('check-nickname', { nickname });
    },

    async signup(nickname, password, remember) {
      if (validateNickname(nickname) !== 'ok') throw new ApiError('NICKNAME_INVALID');
      if (!validatePassword(password)) throw new ApiError('PASSWORD_INVALID');
      const r = await fn<{ session: SbSession; profile: Row; recoveryCode: string }>('signup', { nickname, password });
      setRemember(remember);
      const session = await adoptSession(r.session, toProfile(r.profile));
      return { session, recoveryCode: r.recoveryCode };
    },

    async login(nickname, password, remember) {
      if (validateNickname(nickname) !== 'ok' || !password) throw new ApiError('INVALID_CREDENTIALS');
      const r = await fn<{ session: SbSession; profile: Row }>('login', { nickname, password });
      setRemember(remember);
      return adoptSession(r.session, toProfile(r.profile));
    },

    async logout() {
      profile = null;
      await sb.auth.signOut({ scope: 'local' });
    },

    async recover(nickname, recoveryCode, newPassword) {
      if (!validatePassword(newPassword)) throw new ApiError('PASSWORD_INVALID');
      const r = await fn<{ recoveryCode: string }>('recover', { nickname, recoveryCode, newPassword });
      // all sessions of that account were revoked on the server
      const cur = await sbSession();
      if (cur && profile && profile.nickname.normalize('NFKC').trim().toLowerCase() === nickname.normalize('NFKC').trim().toLowerCase()) {
        profile = null;
        await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      }
      return { recoveryCode: r.recoveryCode };
    },

    async changeNickname(newNickname, currentPassword) {
      if (validateNickname(newNickname) !== 'ok') throw new ApiError('NICKNAME_INVALID');
      const r = await fn<{ profile: Row }>('change-nickname', { newNickname, currentPassword });
      profile = toProfile(r.profile);
      notify(await toSession(await sbSession()));
      return profile;
    },

    async changePassword(currentPassword, newPassword) {
      if (!validatePassword(newPassword)) throw new ApiError('PASSWORD_INVALID');
      const r = await fn<{ session: SbSession }>('change-password', { currentPassword, newPassword });
      await adoptSession(r.session, profile);
    },

    async deleteAccount(currentPassword) {
      await fn<{ ok: true }>('delete-account', { currentPassword });
      profile = null;
      urlCache.clear();
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
    },

    /* assets */
    async uploadAsset(file) {
      const userId = await uid();
      if (!(LIMITS.uploadMimes as readonly string[]).includes(file.type)) throw new ApiError('FILE_TYPE');
      if (file.size <= 0 || file.size > LIMITS.uploadMaxBytes) throw new ApiError('FILE_SIZE');
      await assertDecodable(file);
      const id = crypto.randomUUID();
      const path = `${userId}/${id}.${EXT[file.type]}`;
      const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (up.error) throw fromStorageError(up.error);
      const { data, error } = await sb
        .from('assets')
        .insert({ id, storage_path: path, mime: file.type, size: file.size })
        .select('*')
        .single();
      if (error) {
        await sb.storage.from(BUCKET).remove([path]).catch(() => {});
        throw fromDbError(error);
      }
      const signed = await signPaths([path]);
      return {
        id: data.id,
        ownerId: data.owner_id,
        storagePath: data.storage_path,
        mime: data.mime,
        size: data.size,
        url: signed[path] ?? '',
        createdAt: data.created_at,
      } satisfies Asset;
    },

    async listAssets() {
      const userId = await uid();
      const { data, error } = await sb
        .from('assets')
        .select('*')
        .eq('owner_id', userId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      if (error) throw fromDbError(error);
      const signed = await signPaths((data ?? []).map((r) => r.storage_path));
      return (data ?? []).map((r) => ({
        id: r.id,
        ownerId: r.owner_id,
        storagePath: r.storage_path,
        mime: r.mime,
        size: r.size,
        url: signed[r.storage_path] ?? '',
        createdAt: r.created_at,
      }));
    },

    async resolveAssetUrls(assetIds) {
      await uid();
      return urlsForAssetIds(assetIds);
    },

    /* goods */
    async listGoods() {
      const userId = await uid();
      const { data, error } = await sb.from('goods').select('*').eq('owner_id', userId).order('created_at', { ascending: false });
      if (error) throw fromDbError(error);
      return (data ?? []).map(toGoods);
    },
    async createGoods(config) {
      await uid();
      const { data, error } = await sb.from('goods').insert({ type: config.type, config }).select('*').single();
      if (error) throw fromDbError(error);
      return toGoods(data);
    },
    async updateGoods(id, config, expectedVersion) {
      await uid();
      return toGoods(await versionedUpdate('goods', id, { config }, expectedVersion));
    },
    async duplicateGoods(id) {
      await uid();
      const { data: src, error } = await sb.from('goods').select('type,config').eq('id', id).maybeSingle();
      if (error) throw fromDbError(error);
      if (!src) throw new ApiError('NOT_FOUND');
      const { data, error: e2 } = await sb.from('goods').insert({ type: src.type, config: src.config }).select('*').single();
      if (e2) throw fromDbError(e2);
      return toGoods(data);
    },
    async deleteGoods(id) {
      await uid();
      await deleteOwned('goods', id);
    },

    /* machines */
    async listMachines() {
      const userId = await uid();
      const { data, error } = await sb.from('machines').select('*').eq('owner_id', userId).order('created_at', { ascending: false });
      if (error) throw fromDbError(error);
      return (data ?? []).map(toMachine);
    },
    async createMachine(type, name, config) {
      await uid();
      const { data, error } = await sb.from('machines').insert({ type, name: name.trim(), config }).select('*').single();
      if (error) throw fromDbError(error);
      return toMachine(data);
    },
    async updateMachine(id, patch, expectedVersion) {
      await uid();
      const row: Row = {};
      if (patch.name !== undefined) row.name = patch.name.trim();
      if (patch.config !== undefined) row.config = patch.config;
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.shareEnabled !== undefined) row.share_enabled = patch.shareEnabled;
      if (patch.probabilityMode !== undefined) row.probability_mode = patch.probabilityMode;
      return toMachine(await versionedUpdate('machines', id, row, expectedVersion));
    },
    async regenerateMachineToken(id) {
      await uid();
      const m = await rpc<Row>('regenerate_machine_token', { p_machine: id });
      return m as unknown as Machine;
    },
    async deleteMachine(id) {
      await uid();
      await deleteOwned('machines', id);
    },
    async getMachineProbabilityMode(id) {
      await uid();
      const { data, error } = await sb.from('machines').select('probability_mode').eq('id', id).maybeSingle();
      if (error) throw fromDbError(error);
      if (!data) throw new ApiError('NOT_FOUND');
      return data.probability_mode;
    },

    /* listings */
    async listListings(machineId) {
      await uid();
      const { data, error } = await sb
        .from('listings')
        .select('*, goods(*)')
        .eq('machine_id', machineId)
        .order('created_at', { ascending: true });
      if (error) throw fromDbError(error);
      const sold = await soldCounts(machineId);
      return (data ?? []).map((r) => toListing(r, sold.get(r.id) ?? 0));
    },
    async createListing(machineId, input) {
      await uid();
      const { data, error } = await sb
        .from('listings')
        .insert({
          machine_id: machineId,
          goods_id: input.goodsId,
          price: input.price,
          stock: input.stock,
          weight: input.weight,
          rarity: input.rarity ?? null,
          category: input.category ?? null,
          display_transform: input.displayTransform ?? null,
        })
        .select('*, goods(*)')
        .single();
      if (error) throw fromDbError(error);
      return toListing(data, 0);
    },
    async updateListing(id, patch) {
      await uid();
      const row: Row = {};
      if (patch.price !== undefined) row.price = patch.price;
      if (patch.weight !== undefined) row.weight = patch.weight;
      if (patch.rarity !== undefined) row.rarity = patch.rarity;
      if (patch.category !== undefined) row.category = patch.category;
      if (patch.displayTransform !== undefined) row.display_transform = patch.displayTransform;
      const { data, error } = await sb.from('listings').update(row).eq('id', id).select('*, goods(*)');
      if (error) throw fromDbError(error);
      if (!data || data.length === 0) throw new ApiError('NOT_FOUND');
      const sold = await soldCounts(data[0].machine_id);
      return toListing(data[0], sold.get(id) ?? 0);
    },
    async restock(listingId, quantity) {
      await uid();
      if (!isPositiveInt(quantity, LIMITS.stockMax)) throw new ApiError('VALIDATION');
      return rpc<Listing>('restock', { p_listing: listingId, p_quantity: quantity });
    },
    async deleteListing(id) {
      await uid();
      await deleteOwned('listings', id);
    },

    /* shared + buying */
    async getSharedMachine(token) {
      return fn<SharedMachine>('shared', { kind: 'machine', token });
    },
    async startSession(machineToken, budget) {
      await uid();
      if (!isPositiveInt(budget, LIMITS.budgetMax)) throw new ApiError('VALIDATION');
      return rpc<BuySession>('start_session', { p_token: machineToken, p_budget: budget });
    },
    async getOpenSession(machineToken) {
      await uid();
      return (await rpc<BuySession | null>('get_open_session', { p_token: machineToken })) ?? null;
    },
    async purchase(sessionId, selection, requestId) {
      await uid();
      if (!isValidRequestId(requestId)) throw new ApiError('VALIDATION');
      const r = await rpc<{ purchase: Purchase; remaining: number }>('purchase', {
        p_session: sessionId,
        p_selection: selection,
        p_request_id: requestId,
      });
      const [p] = await withImageUrls([r.purchase]);
      return { purchase: p, remaining: r.remaining };
    },
    async listUnclaimed(sessionId) {
      const userId = await uid();
      const { data, error } = await sb
        .from('purchases')
        .select('*')
        .eq('buyer_id', userId)
        .eq('session_id', sessionId)
        .is('claimed_at', null)
        .order('created_at', { ascending: true });
      if (error) throw fromDbError(error);
      return withImageUrls((data ?? []).map(toPurchase));
    },
    async claim(purchaseId) {
      await uid();
      const p = await rpc<Purchase>('claim_purchase', { p_purchase: purchaseId });
      return (await withImageUrls([p]))[0];
    },
    async finishSession(sessionId) {
      await uid();
      return rpc<BuySession>('finish_session', { p_session: sessionId });
    },

    /* collection */
    async listPurchases() {
      const userId = await uid();
      const { data, error } = await sb
        .from('purchases')
        .select('*')
        .eq('buyer_id', userId)
        .order('created_at', { ascending: false });
      if (error) throw fromDbError(error);
      return withImageUrls((data ?? []).map(toPurchase));
    },

    /* cabinets */
    async listCabinets() {
      const userId = await uid();
      const { data, error } = await sb
        .from('cabinets')
        .select('*, placements(*)')
        .eq('owner_id', userId)
        .order('created_at', { ascending: true });
      if (error) throw fromDbError(error);
      return (data ?? []).map((r) => ({ ...toCabinet(r), placements: (r.placements ?? []).map(toPlacement) }));
    },
    async createCabinet(type, config) {
      await uid();
      const { data, error } = await sb.from('cabinets').insert({ type, config }).select('*').single();
      if (error) throw fromDbError(error);
      return toCabinet(data);
    },
    async updateCabinet(id, patch, expectedVersion) {
      await uid();
      const row: Row = {};
      if (patch.config !== undefined) row.config = patch.config;
      if (patch.shareEnabled !== undefined) row.share_enabled = patch.shareEnabled;
      return toCabinet(await versionedUpdate('cabinets', id, row, expectedVersion));
    },
    async deleteCabinet(id) {
      await uid();
      await deleteOwned('cabinets', id);
    },
    async place(cabinetId, purchaseId, transform) {
      await uid();
      const { data, error } = await sb
        .from('placements')
        .insert({ cabinet_id: cabinetId, purchase_id: purchaseId, transform })
        .select('*')
        .single();
      if (error) throw fromDbError(error, 'LIMIT_EXCEEDED');
      return toPlacement(data);
    },
    async movePlacement(placementId, transform) {
      await uid();
      const { data, error } = await sb.from('placements').update({ transform }).eq('id', placementId).select('*');
      if (error) throw fromDbError(error);
      if (!data || data.length === 0) throw new ApiError('NOT_FOUND');
      return toPlacement(data[0]);
    },
    async removePlacement(placementId) {
      await uid();
      await deleteOwned('placements', placementId);
    },

    /* room */
    async getRoom() {
      await uid();
      return rpc<Room>('get_room', {});
    },
    async saveRoom(config, objects, expectedVersion) {
      await uid();
      return rpc<Room>('save_room', { p_config: config, p_objects: objects, p_expected: expectedVersion });
    },
    async setRoomShare(enabled) {
      await uid();
      return rpc<Room>('set_room_share', { p_enabled: enabled });
    },

    async getSharedDisplay(kind, token) {
      return fn<SharedDisplay>('shared', { kind, token });
    },
  };

  return api;
}

/** VendieApi whose every call rejects with NOT_CONFIGURED (missing env). */
export function createUnconfiguredApi(): VendieApi {
  const reject = () => Promise.reject(new ApiError('NOT_CONFIGURED'));
  return new Proxy({} as VendieApi, {
    get(_t, prop) {
      if (prop === 'isConfigured') return () => false;
      if (prop === 'onAuthChange') return () => () => {};
      return reject;
    },
  });
}
