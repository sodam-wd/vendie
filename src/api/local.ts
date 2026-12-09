/**
 * VendieApi backed by IndexedDB through Dexie. All data stays in this browser.
 *
 * Consistency:
 * - Every mutation runs inside ONE Dexie readwrite transaction covering every
 *   table it reads and writes. A failure (validation, quota, ...) aborts the
 *   transaction, so nothing is partially written. Inside a transaction only
 *   Dexie operations are awaited; file reading, image checks and ZIP work
 *   happen before the transaction starts.
 * - IndexedDB serialises overlapping readwrite transactions, also across tabs,
 *   so read-check-write sequences (stock, budget, requestId) are atomic with
 *   several tabs open. Goods / machines / cabinets / room also carry versions,
 *   so a stale tab gets VERSION_CONFLICT instead of overwriting newer edits.
 * - When another tab opens a newer schema (`versionchange`), Dexie closes this
 *   connection and `onVersionChange` fires so the UI can ask for a reload.
 *   Later calls fail with STORAGE until the page is reloaded.
 *
 * Images are stored as bytes in the `blobs` table and exposed through object
 * URLs that stay valid for the page session (revoked by clearAllData /
 * importBackup). Images referenced by purchase snapshots are never deleted.
 */
import {
  ApiError,
  GOODS_TYPES,
  LIMITS,
  LOCAL_OWNER_ID,
  collectAssetIds,
  defaultRoomConfig,
  isNonNegativeInt,
  isPositiveInt,
  validateNickname,
  type ApiErrorCode,
  type Asset,
  type BuySession,
  type Cabinet,
  type Goods,
  type Listing,
  type Machine,
  type MachineConfig,
  type Placement,
  type Profile,
  type Purchase,
  type SharedDisplay,
  type SharedListing,
  type SharedMachine,
  type StorageInfo,
  type UUID,
  type VendieApi,
  type VendieFileInfo,
  type VendieFileKind,
} from '../shared';
import {
  PROFILE_KEY,
  TABLES,
  VendieDB,
  type AssetRec,
  type BlobRec,
  type ListingRec,
  type MachineRec,
  type PurchaseRec,
  type RoomRec,
  type TableName,
} from './db';
import { toApiError } from './errors';
import {
  CABINET_TYPES,
  CONFIG_MAX,
  EXT_MIME,
  MACHINE_TYPES,
  MIME_EXT,
  ROOM_OBJECTS_MAX,
  isCategory,
  isConfig,
  isId,
  isMachineName,
  isObj,
  isRarity,
  isRoomConfig,
  isRoomObject,
  isTransform,
  oneOf,
  imageSize,
  readBytes,
  sniffMime,
  type ImageMime,
} from './files';
import { drawCandidate, isValidRequestId, selectionMatchesMachine } from './logic';
import {
  FORMAT,
  FORMAT_VERSION,
  inspectData,
  parseBackupData,
  parseDisplayData,
  parseMachineData,
  type DisplayCabinet,
  type FilePurchase,
  toFilePurchase,
} from './vendie';
import { openZip, readEntry, scanZip, writeZip, type ZipEntry } from './zip';

export const DEFAULT_DB_NAME = 'vendie';

/** .vendie file limits */
export const SHARE_MAX_BYTES = 100 * 1024 * 1024;
export const BACKUP_MAX_BYTES = 1024 * 1024 * 1024;
const SHARE_MAX_IMAGES = 500;
const BACKUP_MAX_IMAGES = 20_000;
const SHARE_MAX_TOTAL = 256 * 1024 * 1024;
const BACKUP_MAX_TOTAL = 1280 * 1024 * 1024;
const MANIFEST_MAX_BYTES = 16 * 1024;
const SHARE_DATA_MAX_BYTES = 32 * 1024 * 1024;
const BACKUP_DATA_MAX_BYTES = 256 * 1024 * 1024;
const MAX_IMAGE_PX = 8192;
/** decoded RGBA size stays under about 128 MB */
const MAX_IMAGE_PIXELS = 32 * 1024 * 1024;

/** Reads the pixel size from the file header, before anything is decoded. */
function headerSizeOk(bytes: Uint8Array, mime: ImageMime): 'ok' | 'type' | 'size' {
  const size = imageSize(bytes, mime);
  if (!size) return 'type';
  const { width, height } = size;
  if (width < 1 || height < 1 || width > MAX_IMAGE_PX || height > MAX_IMAGE_PX || width * height > MAX_IMAGE_PIXELS)
    return 'size';
  return 'ok';
}

const IMAGE_PATH_RE = /^images\/([A-Za-z0-9_-]{1,64})\.(png|jpg|webp)$/;

const now = () => new Date().toISOString();
const uuid = (): UUID => crypto.randomUUID();
const fail = (code: ApiErrorCode, message?: string): never => {
  throw new ApiError(code, message);
};
const byCreated = <T extends { createdAt: string }>(a: T, b: T) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;

export type ExternalChangeKind = 'data' | 'reset';

export interface LocalApiOptions {
  /** IndexedDB database name (tests use a unique name per api) */
  dbName?: string;
  /** deterministic draws in tests */
  random?: () => number;
  /** another tab opened a newer database version; this tab should reload */
  onVersionChange?: () => void;
  /** another tab changed the data ('data') or replaced / cleared all of it ('reset') */
  onExternalChange?: (kind: ExternalChangeKind) => void;
}

interface Manifest {
  format: typeof FORMAT;
  formatVersion: number;
  kind: VendieFileKind;
  exportedAt: string;
  creatorNickname: string | null;
  name: string | null;
}

interface LoadedFile {
  manifest: Manifest;
  data: unknown;
  /** image id -> entry and mime (from the file extension) */
  images: Map<string, { entry: ZipEntry; mime: ImageMime }>;
  zip: Awaited<ReturnType<typeof openZip>>;
}

export function createLocalApi(opts: LocalApiOptions = {}): VendieApi {
  const dbName = opts.dbName ?? DEFAULT_DB_NAME;
  const rand = opts.random ?? Math.random;

  /* ───────── connection ───────── */

  let db: VendieDB | null = null;
  let persistAsked = false;

  /* ───────── changes made in other tabs ───────── */

  // BroadcastChannel never delivers a message to the channel that sent it, so
  // listeners only hear about writes made by other tabs (or other api instances)
  let channel: BroadcastChannel | null = null;
  function getChannel(): BroadcastChannel | null {
    if (channel) return channel;
    if (typeof BroadcastChannel !== 'function') return null;
    try {
      channel = new BroadcastChannel(`vendie-changes:${dbName}`);
      (channel as unknown as { unref?: () => void }).unref?.();
    } catch {
      return null;
    }
    channel.onmessage = (ev: MessageEvent) => {
      const kind = (ev.data as { kind?: unknown } | null)?.kind;
      if (kind !== 'data' && kind !== 'reset') return;
      if (kind === 'reset') revokeAllAssetUrls();
      try {
        opts.onExternalChange?.(kind);
      } catch {
        /* listener errors stay in the listener */
      }
    };
    return channel;
  }
  function announce(kind: ExternalChangeKind) {
    try {
      getChannel()?.postMessage({ kind });
    } catch {
      /* best effort */
    }
  }
  if (opts.onExternalChange) getChannel();

  function getDb(): VendieDB {
    if (db) return db;
    let factory: IDBFactory | undefined;
    let keyRange: typeof IDBKeyRange | undefined;
    try {
      factory = globalThis.indexedDB;
      keyRange = globalThis.IDBKeyRange;
    } catch {
      factory = undefined;
    }
    if (!factory || !keyRange) return fail('STORAGE', 'IndexedDB is not available');
    const d = new VendieDB(dbName, { indexedDB: factory, IDBKeyRange: keyRange });
    // Dexie's own handler closes the connection so the other tab can upgrade
    d.on('versionchange', () => {
      try {
        opts.onVersionChange?.();
      } catch {
        /* listener errors must not block the upgrade */
      }
    });
    db = d;
    return d;
  }

  function requestPersistOnce() {
    if (persistAsked) return;
    persistAsked = true;
    try {
      const s = (globalThis.navigator as Navigator | undefined)?.storage;
      void s?.persist?.().catch(() => {});
    } catch {
      /* best effort */
    }
  }

  /**
   * Runs `fn` in one Dexie transaction. `fn` may only await Dexie calls.
   * If it throws, the transaction is aborted and nothing is written.
   */
  async function tx<T>(
    mode: 'r' | 'rw',
    tables: readonly TableName[],
    fn: (d: VendieDB) => Promise<T>,
    change: ExternalChangeKind | 'none' = 'data',
  ): Promise<T> {
    try {
      const d = getDb();
      // the scope must be a native async function: Dexie only keeps the
      // transaction zone across native awaits for async scopes
      const result = await d.transaction(mode, tables as unknown as string[], async () => fn(d));
      if (mode === 'rw') {
        requestPersistOnce();
        if (change !== 'none') announce(change);
      }
      return result;
    } catch (e) {
      throw toApiError(e);
    }
  }

  async function must<T>(p: PromiseLike<T | undefined>): Promise<T> {
    const v = await p;
    if (v === undefined) fail('NOT_FOUND');
    return v as T;
  }

  /* ───────── object urls ───────── */

  const urlCache = new Map<UUID, string>();
  let displayUrls: string[] = [];

  function objectUrl(blob: Blob, fallbackId: string): string {
    return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : `blob:vendie/${fallbackId}`;
  }
  function revoke(url: string) {
    if (url.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
    }
  }
  function revokeAllAssetUrls() {
    urlCache.forEach(revoke);
    urlCache.clear();
  }
  function cacheUrl(id: UUID, blob: Blob): string {
    let u = urlCache.get(id);
    if (!u) {
      u = objectUrl(blob, id);
      urlCache.set(id, u);
    }
    return u;
  }

  /** object urls for stored images (unknown ids are skipped) */
  async function urlsFor(ids: Iterable<UUID>): Promise<Record<UUID, string>> {
    const out: Record<UUID, string> = {};
    const missing: UUID[] = [];
    for (const id of new Set(ids)) {
      const c = urlCache.get(id);
      if (c) out[id] = c;
      else if (typeof id === 'string') missing.push(id);
    }
    if (missing.length) {
      const recs = await tx('r', ['blobs'], (d) => d.blobs.bulkGet(missing));
      for (const r of recs) if (r) out[r.id] = cacheUrl(r.id, new Blob([r.data], { type: r.mime }));
    }
    return out;
  }

  const pick = (urls: Record<string, string>, ids: Iterable<string>) => {
    const out: Record<string, string> = {};
    for (const id of ids) if (urls[id]) out[id] = urls[id];
    return out;
  };

  /* ───────── mappers & checks ───────── */

  const nicknameOf = async (d: VendieDB) => (await d.profile.get(PROFILE_KEY))?.nickname ?? null;

  const assetOut = (a: AssetRec, url: string): Asset => ({ ...a, url });
  const machineOut = (m: MachineRec, myNickname: string | null): Machine => {
    const { probabilityMode: _p, ...rest } = m;
    return { ...rest, creatorNickname: m.origin === 'own' ? myNickname : m.creatorNickname };
  };
  const purchaseOut = (p: PurchaseRec, urls: Record<string, string>): Purchase => {
    const { assetIds, ...rest } = p;
    return { ...rest, goodsSnapshot: { ...p.goodsSnapshot, imageUrls: pick(urls, assetIds) } };
  };
  async function purchasesOut(list: PurchaseRec[]): Promise<Purchase[]> {
    const urls = await urlsFor(list.flatMap((p) => p.assetIds));
    return list.map((p) => purchaseOut(p, urls));
  }
  async function listingOut(d: VendieDB, l: ListingRec): Promise<Listing> {
    const [g, sold] = await Promise.all([d.goods.get(l.goodsId), d.purchases.where('listingId').equals(l.id).count()]);
    return { ...l, goods: g, soldCount: sold };
  }

  const checkVersion = (actual: number, expected: number) => {
    if (actual !== expected) fail('VERSION_CONFLICT');
  };
  const assertConfig = (config: unknown, type: string, max: number) => {
    if (!isConfig(config, max, type)) fail('VALIDATION');
  };
  /** every uploaded image referenced by a config must exist */
  async function assertAssets(d: VendieDB, config: unknown) {
    const ids = [...collectAssetIds(config)];
    if (!ids.length) return;
    const found = await d.assets.bulkGet(ids);
    if (found.some((a) => !a)) fail('VALIDATION');
  }
  const assertTransform = (t: unknown) => {
    if (!isTransform(t)) fail('VALIDATION');
  };
  const assertOwn = (x: { origin: string }) => {
    if (x.origin !== 'own') fail('READ_ONLY');
  };
  function validateListingFields(x: {
    price: unknown;
    weight: unknown;
    rarity: unknown;
    category: unknown;
    displayTransform: unknown;
  }) {
    if (!isPositiveInt(x.price, LIMITS.priceMax)) fail('VALIDATION');
    if (!isPositiveInt(x.weight, 1_000_000)) fail('VALIDATION');
    if (!isRarity(x.rarity ?? null)) fail('VALIDATION');
    if (!isCategory(x.category ?? null)) fail('VALIDATION');
    if (x.displayTransform != null) assertTransform(x.displayTransform);
  }
  /** listing writes are only allowed on my own machines */
  async function ownMachineOfListing(d: VendieDB, l: ListingRec) {
    const m = await must(d.machines.get(l.machineId));
    assertOwn(m);
    return m;
  }
  const defaultRoom = (): RoomRec => ({ ownerId: LOCAL_OWNER_ID, config: defaultRoomConfig(), objects: [], version: 1 });

  async function cabinetFull(d: VendieDB, c: Cabinet) {
    const pls = await d.placements.where('cabinetId').equals(c.id).toArray();
    const purchases = await d.purchases.bulkGet(pls.map((p) => p.purchaseId));
    const placements = pls
      .map((p, i) => ({ p, purchase: purchases[i] }))
      .filter((x): x is { p: Placement; purchase: PurchaseRec } => !!x.purchase);
    return { cabinet: c, placements };
  }

  /* ───────── image checks ───────── */

  /** decodes the image when the browser can (after the header check), and rejects broken images */
  async function imageDimensionsOk(blob: Blob): Promise<'ok' | 'type' | 'size'> {
    if (typeof createImageBitmap !== 'function') return 'ok';
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(blob);
    } catch {
      return 'type';
    }
    const bad = bmp.width < 1 || bmp.height < 1 || bmp.width > MAX_IMAGE_PX || bmp.height > MAX_IMAGE_PX;
    bmp.close?.();
    return bad ? 'size' : 'ok';
  }

  /* ───────── .vendie files ───────── */

  const fileTime = () => now();

  async function buildVendie(
    kind: VendieFileKind,
    meta: { creatorNickname: string | null; name: string | null },
    data: unknown,
    blobs: (BlobRec | undefined)[],
    exportedAt = fileTime(),
  ): Promise<Blob> {
    const manifest: Manifest = { format: FORMAT, formatVersion: FORMAT_VERSION, kind, exportedAt, ...meta };
    const files: { name: string; data: string | Uint8Array }[] = [
      { name: 'manifest.json', data: JSON.stringify(manifest) },
      { name: 'data.json', data: JSON.stringify(data) },
    ];
    for (const b of blobs) if (b) files.push({ name: `images/${b.id}.${MIME_EXT[b.mime]}`, data: new Uint8Array(b.data) });
    try {
      return await writeZip(files);
    } catch (e) {
      throw toApiError(e);
    }
  }

  const decodeJson = (bytes: Uint8Array): unknown => {
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      return fail('IMPORT_INVALID', 'invalid JSON');
    }
  };

  function parseManifest(raw: unknown): Manifest {
    if (!isObj(raw) || raw.format !== FORMAT) return fail('IMPORT_INVALID', 'not a .vendie file');
    if (!isPositiveInt(raw.formatVersion)) return fail('IMPORT_INVALID', 'bad format version');
    if (raw.formatVersion > FORMAT_VERSION) return fail('IMPORT_VERSION');
    const kind = raw.kind;
    if (!oneOf(['machine', 'cabinet', 'room', 'backup'] as const, kind)) return fail('IMPORT_INVALID', 'unknown kind');
    const exportedAt = raw.exportedAt;
    if (typeof exportedAt !== 'string' || exportedAt.length > 40 || Number.isNaN(Date.parse(exportedAt)))
      return fail('IMPORT_INVALID', 'bad export time');
    const nick = raw.creatorNickname ?? null;
    if (nick !== null && !(typeof nick === 'string' && nick.length <= 40 && validateNickname(nick) === 'ok'))
      return fail('IMPORT_INVALID', 'bad nickname');
    const name = raw.name ?? null;
    if (name !== null && !(typeof name === 'string' && name.length <= 40)) return fail('IMPORT_INVALID', 'bad name');
    return { format: FORMAT, formatVersion: raw.formatVersion, kind, exportedAt, creatorNickname: nick, name };
  }

  /**
   * Opens and checks a .vendie file: size, ZIP structure, entry names and
   * sizes, manifest, allowed paths, data.json. Image bytes are read later.
   */
  async function loadVendie(file: File, kinds: readonly VendieFileKind[] | null): Promise<LoadedFile> {
    if (!file || typeof file.size !== 'number' || file.size <= 0) return fail('IMPORT_INVALID', 'empty file');
    const maxFile = kinds && !kinds.includes('backup') ? SHARE_MAX_BYTES : BACKUP_MAX_BYTES;
    if (file.size > maxFile) return fail('FILE_SIZE');
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await readBytes(file));
    } catch {
      return fail('IMPORT_INVALID', 'unreadable file');
    }
    if (bytes.length !== file.size || bytes.length > maxFile) return fail('FILE_SIZE');

    // generous limits first; the kind-specific ones are applied after the manifest
    const entries = scanZip(bytes, {
      maxEntries: BACKUP_MAX_IMAGES + 3,
      maxEntryBytes: (n) =>
        n === 'manifest.json' ? MANIFEST_MAX_BYTES : n === 'data.json' ? BACKUP_DATA_MAX_BYTES : LIMITS.uploadMaxBytes,
      maxTotalBytes: BACKUP_MAX_TOTAL,
    });
    const byName = new Map(entries.map((e) => [e.name, e]));
    const manifestEntry = byName.get('manifest.json');
    if (!manifestEntry) return fail('IMPORT_INVALID', 'manifest missing');
    const zip = await openZip(bytes, entries);
    const manifest = parseManifest(decodeJson(await readEntry(zip, manifestEntry)));
    if (kinds && !kinds.includes(manifest.kind)) return fail('IMPORT_INVALID', 'wrong file kind');

    const share = manifest.kind !== 'backup';
    if (share && bytes.length > SHARE_MAX_BYTES) return fail('FILE_SIZE');
    const images = new Map<string, { entry: ZipEntry; mime: ImageMime }>();
    let total = 0;
    for (const e of entries) {
      total += e.uncompressedSize;
      if (e.name === 'manifest.json' || e.name === 'data.json' || e.name === 'images/') continue;
      const m = IMAGE_PATH_RE.exec(e.name);
      if (!m) return fail('IMPORT_INVALID', 'unexpected entry');
      if (images.has(m[1])) return fail('IMPORT_INVALID', 'duplicate image');
      images.set(m[1], { entry: e, mime: EXT_MIME[m[2]] });
    }
    if (images.size > (share ? SHARE_MAX_IMAGES : BACKUP_MAX_IMAGES)) return fail('IMPORT_INVALID', 'too many images');
    if (share && total > SHARE_MAX_TOTAL) return fail('IMPORT_INVALID', 'content too large');
    const dataEntry = byName.get('data.json');
    if (!dataEntry) return fail('IMPORT_INVALID', 'data missing');
    if (dataEntry.uncompressedSize > (share ? SHARE_DATA_MAX_BYTES : BACKUP_DATA_MAX_BYTES))
      return fail('IMPORT_INVALID', 'data too large');
    const data = decodeJson(await readEntry(zip, dataEntry));
    return { manifest, data, images, zip };
  }

  /** reads and checks image bytes (magic bytes must match the file extension) */
  async function readImages(f: LoadedFile, ids: Iterable<string>): Promise<BlobRec[]> {
    const out: BlobRec[] = [];
    for (const id of ids) {
      const img = f.images.get(id);
      if (!img) return fail('IMPORT_INVALID', 'image missing');
      const bytes = await readEntry(f.zip, img.entry);
      if (bytes.length === 0 || bytes.length > LIMITS.uploadMaxBytes) return fail('IMPORT_INVALID', 'bad image size');
      if (sniffMime(bytes.subarray(0, 16)) !== img.mime) return fail('IMPORT_INVALID', 'not an image');
      if (headerSizeOk(bytes, img.mime) !== 'ok') return fail('IMPORT_INVALID', 'bad image size');
      const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      if ((await imageDimensionsOk(new Blob([data], { type: img.mime }))) !== 'ok') return fail('IMPORT_INVALID', 'bad image');
      out.push({ id, mime: img.mime, data });
    }
    return out;
  }

  /** replaces asset ids inside a config (deep copy) */
  function remapAssets<T>(value: T, map: Map<string, string>): T {
    if (Array.isArray(value)) return value.map((v) => remapAssets(v, map)) as T;
    if (value && typeof value === 'object') {
      const o = value as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      // defineProperty keeps keys such as "__proto__" as plain data
      for (const [k, v] of Object.entries(o))
        Object.defineProperty(out, k, { value: remapAssets(v, map), enumerable: true, writable: true, configurable: true });
      if (o.kind === 'asset' && typeof o.assetId === 'string' && map.has(o.assetId)) out.assetId = map.get(o.assetId);
      return out as T;
    }
    return value;
  }

  /* ───────── api ───────── */

  const api: VendieApi = {
    /* ───────── assets ───────── */
    async uploadAsset(file) {
      if (!file || !(LIMITS.uploadMimes as readonly string[]).includes(file.type)) fail('FILE_TYPE');
      if (file.size <= 0 || file.size > LIMITS.uploadMaxBytes) fail('FILE_SIZE');
      let data: ArrayBuffer;
      try {
        data = await readBytes(file);
      } catch {
        return fail('FILE_TYPE');
      }
      if (data.byteLength <= 0 || data.byteLength > LIMITS.uploadMaxBytes) fail('FILE_SIZE');
      // the declared type must match the real bytes
      if (sniffMime(new Uint8Array(data, 0, Math.min(16, data.byteLength))) !== file.type) fail('FILE_TYPE');
      // reject huge pixel sizes from the header so a tiny file cannot make the browser decode gigabytes
      const header = headerSizeOk(new Uint8Array(data), file.type as ImageMime);
      if (header === 'type') fail('FILE_TYPE');
      if (header === 'size') fail('FILE_SIZE');
      const dims = await imageDimensionsOk(file);
      if (dims === 'type') fail('FILE_TYPE');
      if (dims === 'size') fail('FILE_SIZE');
      const a: AssetRec = {
        id: uuid(),
        ownerId: LOCAL_OWNER_ID,
        origin: 'own',
        mime: file.type as ImageMime,
        size: data.byteLength,
        createdAt: now(),
      };
      await tx('rw', ['assets', 'blobs'], async (d) => {
        await d.blobs.put({ id: a.id, mime: a.mime, data });
        await d.assets.put(a);
      });
      return assetOut(a, cacheUrl(a.id, new Blob([data], { type: a.mime })));
    },
    async listAssets() {
      const list = await tx('r', ['assets'], (d) => d.assets.where('origin').equals('own').toArray());
      list.sort((x, y) => -byCreated(x, y));
      const urls = await urlsFor(list.map((a) => a.id));
      return list.map((a) => assetOut(a, urls[a.id] ?? ''));
    },
    async resolveAssetUrls(ids) {
      if (!Array.isArray(ids)) fail('VALIDATION');
      return urlsFor(ids.filter(isId));
    },

    /* ───────── goods ───────── */
    async listGoods() {
      return tx('r', ['goods'], (d) => d.goods.where('origin').equals('own').toArray());
    },
    async createGoods(config) {
      if (!isObj(config) || !oneOf(GOODS_TYPES, config.type)) fail('VALIDATION');
      assertConfig(config, config.type, CONFIG_MAX.goods);
      return tx('rw', ['assets', 'goods'], async (d) => {
        await assertAssets(d, config);
        const ts = now();
        const g: Goods = {
          id: uuid(),
          ownerId: LOCAL_OWNER_ID,
          origin: 'own',
          type: config.type,
          config,
          version: 1,
          createdAt: ts,
          updatedAt: ts,
        };
        await d.goods.put(g);
        return g;
      });
    },
    async updateGoods(id, config, expectedVersion) {
      return tx('rw', ['assets', 'goods'], async (d) => {
        const g = await must(d.goods.get(id));
        assertOwn(g);
        assertConfig(config, g.type, CONFIG_MAX.goods);
        await assertAssets(d, config);
        checkVersion(g.version, expectedVersion);
        const next: Goods = { ...g, config, version: g.version + 1, updatedAt: now() };
        await d.goods.put(next);
        return next;
      });
    },
    async duplicateGoods(id) {
      return tx('rw', ['goods'], async (d) => {
        const g = await must(d.goods.get(id));
        assertOwn(g);
        const ts = now();
        const copy: Goods = { ...g, id: uuid(), version: 1, createdAt: ts, updatedAt: ts };
        await d.goods.put(copy);
        return copy;
      });
    },
    async deleteGoods(id) {
      await tx('rw', ['goods', 'listings'], async (d) => {
        const g = await must(d.goods.get(id));
        assertOwn(g);
        const ls = await d.listings.where('goodsId').equals(id).toArray();
        await d.listings.bulkDelete(ls.map((l) => l.id));
        await d.goods.delete(id);
      });
    },

    /* ───────── machines ───────── */
    async listMachines() {
      const { list, nick } = await tx('r', ['machines', 'profile'], async (d) => ({
        list: await d.machines.toArray(),
        nick: await nicknameOf(d),
      }));
      return list.sort(byCreated).map((m) => machineOut(m, nick));
    },
    async createMachine(type, name, config) {
      if (!oneOf(MACHINE_TYPES, type)) fail('VALIDATION');
      assertConfig(config, type, CONFIG_MAX.machine);
      if (!isMachineName(name)) fail('VALIDATION');
      return tx('rw', ['assets', 'machines', 'profile'], async (d) => {
        await assertAssets(d, config);
        const ts = now();
        const m: MachineRec = {
          id: uuid(),
          ownerId: LOCAL_OWNER_ID,
          type,
          name: name.trim(),
          config,
          status: 'active',
          origin: 'own',
          creatorNickname: null,
          version: 1,
          createdAt: ts,
          updatedAt: ts,
          probabilityMode: 'uniform',
        };
        await d.machines.put(m);
        return machineOut(m, await nicknameOf(d));
      });
    },
    async updateMachine(id, patch, expectedVersion) {
      if (!isObj(patch)) fail('VALIDATION');
      return tx('rw', ['assets', 'machines', 'profile'], async (d) => {
        const m = await must(d.machines.get(id));
        // received machines: only pausing / resuming is allowed
        if (m.origin !== 'own' && (patch.config !== undefined || patch.name !== undefined || patch.probabilityMode !== undefined))
          fail('READ_ONLY');
        checkVersion(m.version, expectedVersion);
        const next: MachineRec = { ...m };
        if (patch.config !== undefined) {
          assertConfig(patch.config, m.type, CONFIG_MAX.machine);
          await assertAssets(d, patch.config);
          next.config = patch.config;
        }
        if (patch.name !== undefined) {
          if (!isMachineName(patch.name)) fail('VALIDATION');
          next.name = patch.name.trim();
        }
        if (patch.status !== undefined) {
          if (patch.status !== 'active' && patch.status !== 'paused') fail('VALIDATION');
          next.status = patch.status;
        }
        if (patch.probabilityMode !== undefined) {
          if (patch.probabilityMode !== 'uniform' && patch.probabilityMode !== 'weighted') fail('VALIDATION');
          next.probabilityMode = patch.probabilityMode;
        }
        next.version = m.version + 1;
        next.updatedAt = now();
        await d.machines.put(next);
        return machineOut(next, await nicknameOf(d));
      });
    },
    async deleteMachine(id) {
      const removedAssets = await tx('rw', TABLES, async (d) => {
        const m = await must(d.machines.get(id));
        const ls = await d.listings.where('machineId').equals(id).toArray();
        const ss = await d.sessions.where('machineId').equals(id).toArray();
        await d.listings.bulkDelete(ls.map((l) => l.id));
        await d.sessions.bulkPut(ss.filter((s) => s.status === 'open').map((s) => ({ ...s, status: 'finished' as const })));
        await d.machines.delete(id);
        if (m.origin === 'own') return [];

        // a received machine brought its own goods and images: remove what nothing else uses
        const candidates = new Set<string>(collectAssetIds(m.config));
        const goodsIds = [...new Set(ls.map((l) => l.goodsId))];
        const goods = (await d.goods.bulkGet(goodsIds)).filter((g): g is Goods => !!g && g.origin === 'imported');
        for (const g of goods) {
          if ((await d.listings.where('goodsId').equals(g.id).count()) > 0) continue;
          collectAssetIds(g.config, candidates);
          await d.goods.delete(g.id);
        }
        const imported = (await d.assets.bulkGet([...candidates])).filter((a): a is AssetRec => !!a && a.origin === 'imported');
        if (!imported.length) return [];
        const used = new Set<string>();
        (await d.goods.toArray()).forEach((g) => collectAssetIds(g.config, used));
        (await d.machines.toArray()).forEach((x) => collectAssetIds(x.config, used));
        (await d.cabinets.toArray()).forEach((c) => collectAssetIds(c.config, used));
        (await d.purchases.toArray()).forEach((p) => {
          p.assetIds.forEach((a) => used.add(a));
          collectAssetIds(p.goodsSnapshot.config, used);
        });
        const room = await d.room.get(LOCAL_OWNER_ID);
        if (room) collectAssetIds(room.config, used);
        const drop = imported.map((a) => a.id).filter((a) => !used.has(a));
        await d.assets.bulkDelete(drop);
        await d.blobs.bulkDelete(drop);
        return drop;
      });
      for (const a of removedAssets) {
        const u = urlCache.get(a);
        if (u) revoke(u);
        urlCache.delete(a);
      }
    },
    async getMachineProbabilityMode(id) {
      const m = await tx('r', ['machines'], (d) => must(d.machines.get(id)));
      return m.probabilityMode;
    },

    /* ───────── listings ───────── */
    async listListings(machineId) {
      return tx('r', ['machines', 'listings', 'goods', 'purchases'], async (d) => {
        await must(d.machines.get(machineId));
        const ls = await d.listings.where('machineId').equals(machineId).toArray();
        ls.sort(byCreated);
        return Promise.all(ls.map((l) => listingOut(d, l)));
      });
    },
    async createListing(machineId, input) {
      if (!isObj(input)) fail('VALIDATION');
      validateListingFields(input);
      if (!isNonNegativeInt(input.stock, LIMITS.stockMax)) fail('VALIDATION');
      return tx('rw', ['machines', 'listings', 'goods', 'purchases'], async (d) => {
        const m = await must(d.machines.get(machineId));
        assertOwn(m);
        const g = await d.goods.get(input.goodsId);
        if (!g) fail('VALIDATION');
        assertOwn(g!);
        const l: ListingRec = {
          id: uuid(),
          machineId,
          goodsId: input.goodsId,
          price: input.price,
          stock: input.stock,
          weight: input.weight,
          rarity: input.rarity ?? null,
          category: input.category ?? null,
          displayTransform: input.displayTransform ?? null,
          createdAt: now(),
        };
        await d.listings.put(l);
        return listingOut(d, l);
      });
    },
    async updateListing(id, patch) {
      if (!isObj(patch)) fail('VALIDATION');
      return tx('rw', ['machines', 'listings', 'goods', 'purchases'], async (d) => {
        const l = await must(d.listings.get(id));
        await ownMachineOfListing(d, l);
        const next: ListingRec = { ...l };
        if (patch.price !== undefined) next.price = patch.price;
        if (patch.weight !== undefined) next.weight = patch.weight;
        if (patch.rarity !== undefined) next.rarity = patch.rarity;
        if (patch.category !== undefined) next.category = patch.category;
        if (patch.displayTransform !== undefined) next.displayTransform = patch.displayTransform;
        validateListingFields(next);
        await d.listings.put(next);
        return listingOut(d, next);
      });
    },
    async restock(listingId, quantity) {
      return tx('rw', ['machines', 'listings', 'goods', 'purchases'], async (d) => {
        const l = await must(d.listings.get(listingId));
        // stock is the holder's own, so restocking is allowed on received machines too
        await must(d.machines.get(l.machineId));
        if (!isPositiveInt(quantity, LIMITS.stockMax) || l.stock + quantity > LIMITS.stockMax) fail('VALIDATION');
        const next = { ...l, stock: l.stock + quantity };
        await d.listings.put(next);
        return listingOut(d, next);
      });
    },
    async deleteListing(id) {
      await tx('rw', ['machines', 'listings'], async (d) => {
        const l = await must(d.listings.get(id));
        await ownMachineOfListing(d, l);
        await d.listings.delete(id);
      });
    },

    /* ───────── buying ───────── */
    async getMachineForBuy(machineId) {
      const { m, rows, nick } = await tx('r', ['machines', 'listings', 'goods', 'profile'], async (d) => {
        const m = await must(d.machines.get(machineId));
        const ls = await d.listings.where('machineId').equals(machineId).toArray();
        const gs = await d.goods.bulkGet(ls.map((l) => l.goodsId));
        const rows = ls.map((l, i) => ({ l, g: gs[i] })).filter((r): r is { l: ListingRec; g: Goods } => !!r.g);
        return { m, rows, nick: await nicknameOf(d) };
      });
      rows.sort((a, b) => byCreated(a.l, b.l));
      const ids = new Set<UUID>(collectAssetIds(m.config));
      rows.forEach((r) => collectAssetIds(r.g.config, ids));
      const urls = await urlsFor(ids);
      const listings: SharedListing[] = rows.map(({ l, g }) => ({
        id: l.id,
        price: l.price,
        stock: l.stock,
        rarity: l.rarity,
        category: l.category,
        displayTransform: l.displayTransform,
        goods: { type: g.type, config: g.config, imageUrls: pick(urls, collectAssetIds(g.config)) },
      }));
      const mo = machineOut(m, nick);
      const out: SharedMachine = {
        machine: {
          id: mo.id,
          type: mo.type,
          name: mo.name,
          config: mo.config,
          status: mo.status,
          origin: mo.origin,
          creatorNickname: mo.creatorNickname,
        },
        listings,
        probabilityMode: m.probabilityMode,
        imageUrls: urls,
      };
      return out;
    },
    async startSession(machineId, budget) {
      return tx('rw', ['machines', 'sessions'], async (d) => {
        const m = await must(d.machines.get(machineId));
        if (m.status !== 'active') fail('MACHINE_PAUSED');
        if (!isPositiveInt(budget, LIMITS.budgetMax)) fail('VALIDATION');
        const open = (await d.sessions.where('machineId').equals(machineId).toArray()).filter((s) => s.status === 'open');
        await d.sessions.bulkPut(open.map((s) => ({ ...s, status: 'finished' as const })));
        const s: BuySession = {
          id: uuid(),
          buyerId: LOCAL_OWNER_ID,
          machineId,
          initialBudget: budget,
          remaining: budget,
          status: 'open',
          createdAt: now(),
        };
        await d.sessions.put(s);
        return s;
      });
    },
    async getOpenSession(machineId) {
      return tx('r', ['machines', 'sessions'], async (d) => {
        await must(d.machines.get(machineId));
        const ss = await d.sessions.where('machineId').equals(machineId).toArray();
        const open = ss.filter((s) => s.status === 'open').sort((a, b) => -byCreated(a, b));
        return open[0] ?? null;
      });
    },
    async purchase(sessionId, selection, requestId) {
      if (!isValidRequestId(requestId)) fail('VALIDATION');
      const { rec, remaining } = await tx(
        'rw',
        ['sessions', 'purchases', 'machines', 'listings', 'goods', 'assets'],
        async (d) => {
          const s = await must(d.sessions.get(sessionId));
          // idempotent retry: same requestId returns the original result, no second charge
          const dup = await d.purchases.where('requestId').equals(requestId).first();
          if (dup) {
            const ds = dup.sessionId === s.id ? s : await d.sessions.get(dup.sessionId);
            return { rec: dup, remaining: ds?.remaining ?? s.remaining };
          }
          if (s.status !== 'open') fail('SESSION_CLOSED');
          const m = await must(d.machines.get(s.machineId));
          if (m.status !== 'active') fail('MACHINE_PAUSED');
          if (!isObj(selection) || !selectionMatchesMachine(m.type, selection)) fail('VALIDATION');
          let pool = await d.listings.where('machineId').equals(m.id).toArray();
          if (selection.mode === 'fixed') {
            pool = pool.filter((l) => l.id === selection.listingId);
            if (pool.length === 0) fail('NOT_FOUND');
          } else if (selection.mode === 'category') {
            pool = pool.filter((l) => l.category === selection.category);
            if (pool.length === 0) fail('NOT_FOUND');
          }
          const candidates = pool.filter((l) => l.stock > 0).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
          const chosen = drawCandidate(candidates, m.probabilityMode, rand);
          if (!chosen) return fail('SOLD_OUT');
          if (chosen.price > s.remaining) fail('INSUFFICIENT_BUDGET');
          const g = await must(d.goods.get(chosen.goodsId));
          const ids = [...collectAssetIds(g.config)];
          const present = ids.length ? await d.assets.bulkGet(ids) : [];
          const ts = now();
          const p: PurchaseRec = {
            id: uuid(),
            sessionId: s.id,
            listingId: chosen.id,
            buyerId: LOCAL_OWNER_ID,
            requestId,
            price: chosen.price,
            goodsSnapshot: { type: g.type, config: g.config },
            rarity: chosen.rarity,
            machineName: m.name,
            createdAt: ts,
            claimedAt: null,
            assetIds: ids.filter((_, i) => !!present[i]),
          };
          const nextSession: BuySession = { ...s, remaining: s.remaining - chosen.price };
          await d.listings.put({ ...chosen, stock: chosen.stock - 1 });
          await d.sessions.put(nextSession);
          await d.purchases.add(p);
          return { rec: p, remaining: nextSession.remaining };
        },
      );
      const [purchase] = await purchasesOut([rec]);
      return { purchase, remaining };
    },
    async listUnclaimed(sessionId) {
      const list = await tx('r', ['purchases'], (d) => d.purchases.where('sessionId').equals(sessionId).toArray());
      return purchasesOut(list.filter((p) => !p.claimedAt).sort(byCreated));
    },
    async claim(purchaseId) {
      const rec = await tx('rw', ['purchases'], async (d) => {
        const p = await must(d.purchases.get(purchaseId));
        if (p.claimedAt) return p;
        const next = { ...p, claimedAt: now() };
        await d.purchases.put(next);
        return next;
      });
      return (await purchasesOut([rec]))[0];
    },
    async finishSession(sessionId) {
      return tx('rw', ['sessions'], async (d) => {
        const s = await must(d.sessions.get(sessionId));
        if (s.status === 'finished') return s;
        const next: BuySession = { ...s, status: 'finished' };
        await d.sessions.put(next);
        return next;
      });
    },

    /* ───────── collection ───────── */
    async listPurchases() {
      const list = await tx('r', ['purchases'], (d) => d.purchases.toArray());
      list.sort((a, b) => -byCreated(a, b));
      return purchasesOut(list);
    },

    /* ───────── cabinets ───────── */
    async listCabinets() {
      return tx('r', ['cabinets', 'placements'], async (d) => {
        const cs = await d.cabinets.toArray();
        cs.sort(byCreated);
        return Promise.all(cs.map(async (c) => ({ ...c, placements: await d.placements.where('cabinetId').equals(c.id).toArray() })));
      });
    },
    async createCabinet(type, config) {
      if (!oneOf(CABINET_TYPES, type)) fail('VALIDATION');
      assertConfig(config, type, CONFIG_MAX.cabinet);
      return tx('rw', ['assets', 'cabinets'], async (d) => {
        await assertAssets(d, config);
        const ts = now();
        const c: Cabinet = { id: uuid(), ownerId: LOCAL_OWNER_ID, type, config, version: 1, createdAt: ts, updatedAt: ts };
        await d.cabinets.put(c);
        return c;
      });
    },
    async updateCabinet(id, patch, expectedVersion) {
      if (!isObj(patch)) fail('VALIDATION');
      return tx('rw', ['assets', 'cabinets'], async (d) => {
        const c = await must(d.cabinets.get(id));
        checkVersion(c.version, expectedVersion);
        const next: Cabinet = { ...c };
        if (patch.config !== undefined) {
          assertConfig(patch.config, c.type, CONFIG_MAX.cabinet);
          await assertAssets(d, patch.config);
          next.config = patch.config;
        }
        next.version = c.version + 1;
        next.updatedAt = now();
        await d.cabinets.put(next);
        return next;
      });
    },
    async deleteCabinet(id) {
      await tx('rw', ['cabinets', 'placements'], async (d) => {
        await must(d.cabinets.get(id));
        await d.placements.where('cabinetId').equals(id).delete();
        await d.cabinets.delete(id);
      });
    },
    async place(cabinetId, purchaseId, transform) {
      assertTransform(transform);
      return tx('rw', ['cabinets', 'purchases', 'placements'], async (d) => {
        await must(d.cabinets.get(cabinetId));
        const p = await must(d.purchases.get(purchaseId));
        if (!p.claimedAt) fail('VALIDATION');
        // one placement per purchased item
        if ((await d.placements.where('purchaseId').equals(purchaseId).count()) > 0) fail('LIMIT_EXCEEDED');
        const pl: Placement = { id: uuid(), cabinetId, purchaseId, transform };
        await d.placements.add(pl);
        return pl;
      });
    },
    async movePlacement(placementId, transform) {
      assertTransform(transform);
      return tx('rw', ['placements'], async (d) => {
        const pl = await must(d.placements.get(placementId));
        const next = { ...pl, transform };
        await d.placements.put(next);
        return next;
      });
    },
    async removePlacement(placementId) {
      await tx('rw', ['placements'], async (d) => {
        await must(d.placements.get(placementId));
        await d.placements.delete(placementId);
      });
    },

    /* ───────── room ───────── */
    async getRoom() {
      const r = await tx('r', ['room'], (d) => d.room.get(LOCAL_OWNER_ID));
      return r ?? defaultRoom();
    },
    async saveRoom(config, objects, expectedVersion) {
      return tx('rw', ['room', 'machines', 'cabinets', 'assets'], async (d) => {
        const r = (await d.room.get(LOCAL_OWNER_ID)) ?? defaultRoom();
        checkVersion(r.version, expectedVersion);
        if (!isRoomConfig(config) || !Array.isArray(objects) || objects.length > ROOM_OBJECTS_MAX) fail('VALIDATION');
        if (!objects.every(isRoomObject)) fail('VALIDATION');
        for (const o of objects) {
          if (o.objectType === 'machine' && !(await d.machines.get(o.objectId ?? ''))) fail('VALIDATION');
          if (o.objectType === 'cabinet' && !(await d.cabinets.get(o.objectId ?? ''))) fail('VALIDATION');
        }
        await assertAssets(d, config);
        const next: RoomRec = { ownerId: LOCAL_OWNER_ID, config, objects, version: r.version + 1 };
        await d.room.put(next);
        return next;
      });
    },

    /* ───────── profile ───────── */
    async getProfile() {
      const p = await tx('r', ['profile'], (d) => d.profile.get(PROFILE_KEY));
      return p ? { nickname: p.nickname, createdAt: p.createdAt, updatedAt: p.updatedAt } : null;
    },
    async saveProfile(nickname) {
      if (typeof nickname !== 'string' || validateNickname(nickname) !== 'ok') fail('VALIDATION');
      const clean = nickname.normalize('NFKC').trim();
      return tx('rw', ['profile'], async (d) => {
        const cur = await d.profile.get(PROFILE_KEY);
        const ts = now();
        const next = { id: PROFILE_KEY, nickname: clean, createdAt: cur?.createdAt ?? ts, updatedAt: ts } as const;
        await d.profile.put(next);
        const out: Profile = { nickname: next.nickname, createdAt: next.createdAt, updatedAt: next.updatedAt };
        return out;
      });
    },

    /* ───────── .vendie sharing ───────── */
    async exportMachine(machineId) {
      const snap = await tx('r', ['machines', 'listings', 'goods', 'blobs', 'profile'], async (d) => {
        const m = await must(d.machines.get(machineId));
        const ls = (await d.listings.where('machineId').equals(machineId).toArray()).sort(byCreated);
        const gs = (await d.goods.bulkGet([...new Set(ls.map((l) => l.goodsId))])).filter((g): g is Goods => !!g);
        const ids = new Set<string>(collectAssetIds(m.config));
        gs.forEach((g) => collectAssetIds(g.config, ids));
        const blobs = await d.blobs.bulkGet([...ids]);
        return { m, ls, gs, blobs, nick: await nicknameOf(d) };
      });
      const goodsIds = new Set(snap.gs.map((g) => g.id));
      const data = {
        machine: {
          id: snap.m.id,
          type: snap.m.type,
          name: snap.m.name,
          config: snap.m.config,
          probabilityMode: snap.m.probabilityMode,
        },
        listings: snap.ls
          .filter((l) => goodsIds.has(l.goodsId))
          .map((l) => ({
            id: l.id,
            goodsId: l.goodsId,
            price: l.price,
            stock: l.stock,
            weight: l.weight,
            rarity: l.rarity,
            category: l.category,
            displayTransform: l.displayTransform,
            createdAt: l.createdAt,
          })),
        goods: snap.gs.map((g) => ({ id: g.id, type: g.type, config: g.config })),
      };
      const creator = snap.m.origin === 'own' ? snap.nick : snap.m.creatorNickname;
      return buildVendie('machine', { creatorNickname: creator, name: snap.m.name }, data, snap.blobs);
    },

    async exportCabinet(cabinetId) {
      const snap = await tx('r', ['cabinets', 'placements', 'purchases', 'blobs', 'profile'], async (d) => {
        const c = await must(d.cabinets.get(cabinetId));
        const full = await cabinetFull(d, c);
        const ids = new Set<string>(collectAssetIds(c.config));
        full.placements.forEach((x) => x.purchase.assetIds.forEach((id) => ids.add(id)));
        return { full, blobs: await d.blobs.bulkGet([...ids]), nick: await nicknameOf(d) };
      });
      const data = { cabinet: toDisplayCabinet(snap.full) };
      return buildVendie('cabinet', { creatorNickname: snap.nick, name: snap.full.cabinet.config.name ?? null }, data, snap.blobs);
    },

    async exportRoom() {
      const snap = await tx('r', ['cabinets', 'placements', 'purchases', 'room', 'machines', 'blobs', 'profile'], async (d) => {
        const ids = new Set<UUID>();
        const fulls: Awaited<ReturnType<typeof cabinetFull>>[] = [];
        const machines: MachineRec[] = [];
        const room = (await d.room.get(LOCAL_OWNER_ID)) ?? defaultRoom();
        collectAssetIds(room.config, ids);
        for (const o of room.objects) {
          if (!o.objectId) continue;
          if (o.objectType === 'cabinet') {
            const c = await d.cabinets.get(o.objectId);
            if (c && !fulls.some((f) => f.cabinet.id === c.id)) fulls.push(await cabinetFull(d, c));
          } else if (o.objectType === 'machine') {
            const m = await d.machines.get(o.objectId);
            if (m && !machines.some((x) => x.id === m.id)) machines.push(m);
          }
        }
        for (const f of fulls) {
          collectAssetIds(f.cabinet.config, ids);
          f.placements.forEach((x) => x.purchase.assetIds.forEach((id) => ids.add(id)));
        }
        machines.forEach((m) => collectAssetIds(m.config, ids));
        return { fulls, room, machines, blobs: await d.blobs.bulkGet([...ids]), nick: await nicknameOf(d) };
      });
      const data = {
        room: { ownerId: LOCAL_OWNER_ID, config: snap.room.config, objects: snap.room.objects, version: snap.room.version },
        cabinets: snap.fulls.map(toDisplayCabinet),
        machines: snap.machines.map((m) => ({ id: m.id, type: m.type, name: m.name, config: m.config })),
      };
      return buildVendie('room', { creatorNickname: snap.nick, name: null }, data, snap.blobs);
    },

    async inspectVendieFile(file): Promise<VendieFileInfo> {
      const f = await loadVendie(file, null);
      inspectData(f.manifest.kind, f.data, new Map([...f.images].map(([id, x]) => [id, x.mime])));
      return {
        kind: f.manifest.kind,
        formatVersion: f.manifest.formatVersion,
        exportedAt: f.manifest.exportedAt,
        creatorNickname: f.manifest.creatorNickname,
        name: f.manifest.kind === 'machine' || f.manifest.kind === 'cabinet' ? f.manifest.name : null,
        imageCount: f.images.size,
      };
    },

    async importMachineFile(file) {
      const f = await loadVendie(file, ['machine']);
      const parsed = parseMachineData(f.data, new Set(f.images.keys()));
      const blobs = await readImages(f, f.images.keys());

      // fresh ids so a file can be imported many times, also next to its original
      const assetMap = new Map(blobs.map((b) => [b.id, uuid()]));
      const goodsMap = new Map(parsed.goods.map((g) => [g.id, uuid()]));
      const listingMap = new Map(parsed.listings.map((l) => [l.id, uuid()]));
      const ts = now();
      const machineConfig = remapAssets(parsed.machine.config, assetMap) as MachineConfig;
      if (Array.isArray(machineConfig.displayItems)) {
        // every refId was checked against the file's listings
        machineConfig.displayItems = machineConfig.displayItems.map((di) => ({ ...di, refId: listingMap.get(di.refId)! }));
      }
      const m: MachineRec = {
        id: uuid(),
        ownerId: LOCAL_OWNER_ID,
        type: parsed.machine.type,
        name: parsed.machine.name.trim(),
        config: machineConfig,
        status: 'active',
        origin: 'imported',
        creatorNickname: f.manifest.creatorNickname,
        version: 1,
        createdAt: ts,
        updatedAt: ts,
        probabilityMode: parsed.machine.probabilityMode,
      };
      const assets: AssetRec[] = blobs.map((b) => ({
        id: assetMap.get(b.id)!,
        ownerId: LOCAL_OWNER_ID,
        origin: 'imported',
        mime: b.mime,
        size: b.data.byteLength,
        createdAt: ts,
      }));
      const newBlobs: BlobRec[] = blobs.map((b) => ({ id: assetMap.get(b.id)!, mime: b.mime, data: b.data }));
      const goods: Goods[] = parsed.goods.map((g) => ({
        id: goodsMap.get(g.id)!,
        ownerId: LOCAL_OWNER_ID,
        origin: 'imported',
        type: g.type,
        config: remapAssets(g.config, assetMap),
        version: 1,
        createdAt: ts,
        updatedAt: ts,
      }));
      const listings: ListingRec[] = parsed.listings.map((l) => ({
        id: listingMap.get(l.id)!,
        machineId: m.id,
        goodsId: goodsMap.get(l.goodsId)!,
        price: l.price,
        stock: l.stock,
        weight: l.weight,
        rarity: l.rarity,
        category: l.category,
        displayTransform: l.displayTransform,
        createdAt: l.createdAt,
      }));
      // every reference must use the new ids; anything left over means a mapping was missed
      const newAssetIds = new Set(assets.map((a) => a.id));
      const refs = new Set<string>(collectAssetIds(m.config));
      goods.forEach((g) => collectAssetIds(g.config, refs));
      const newListingIds = new Set(listings.map((l) => l.id));
      if (
        [...refs].some((id) => !newAssetIds.has(id)) ||
        listings.some((l) => !l.goodsId) ||
        (m.config.displayItems ?? []).some((di) => !newListingIds.has(di.refId))
      )
        fail('IMPORT_INVALID', 'unmapped reference');
      await tx('rw', ['assets', 'blobs', 'goods', 'machines', 'listings'], async (d) => {
        await d.blobs.bulkAdd(newBlobs);
        await d.assets.bulkAdd(assets);
        await d.goods.bulkAdd(goods);
        await d.machines.add(m);
        await d.listings.bulkAdd(listings);
      });
      return machineOut(m, null);
    },

    async openDisplayFile(file) {
      const f = await loadVendie(file, ['cabinet', 'room']);
      const parsed = parseDisplayData(f.manifest.kind as 'cabinet' | 'room', f.data, new Set(f.images.keys()));
      const blobs = await readImages(f, f.images.keys());

      // nothing is stored: images become object urls owned by this view
      displayUrls.forEach(revoke);
      displayUrls = [];
      const imageUrls: Record<string, string> = {};
      for (const img of blobs) {
        const u = objectUrl(new Blob([img.data], { type: img.mime }), img.id);
        displayUrls.push(u);
        imageUrls[img.id] = u;
      }
      const withUrls = (p: FilePurchase): Purchase => ({
        ...p,
        goodsSnapshot: { ...p.goodsSnapshot, imageUrls: pick(imageUrls, collectAssetIds(p.goodsSnapshot.config)) },
      });
      const cab = (c: DisplayCabinet) => ({ ...c, placements: c.placements.map((p) => ({ ...p, purchase: withUrls(p.purchase) })) });
      const out: SharedDisplay = {
        kind: parsed.kind,
        exportedAt: f.manifest.exportedAt,
        creatorNickname: f.manifest.creatorNickname,
        imageUrls,
      };
      if (parsed.kind === 'cabinet') {
        out.cabinet = cab(parsed.cabinet);
      } else {
        out.room = parsed.room;
        out.cabinets = parsed.cabinets.map(cab);
        out.machines = parsed.machines;
      }
      return out;
    },

    /* ───────── backup ───────── */
    async exportBackup() {
      const snap = await tx('r', TABLES, async (d) => ({
        profile: (await d.profile.get(PROFILE_KEY)) ?? null,
        assets: await d.assets.toArray(),
        blobs: await d.blobs.toArray(),
        goods: await d.goods.toArray(),
        machines: await d.machines.toArray(),
        listings: await d.listings.toArray(),
        sessions: await d.sessions.toArray(),
        purchases: await d.purchases.toArray(),
        cabinets: await d.cabinets.toArray(),
        placements: await d.placements.toArray(),
        room: (await d.room.get(LOCAL_OWNER_ID)) ?? null,
      }));
      const { blobs, profile, ...rest } = snap;
      const data = {
        profile: profile ? { nickname: profile.nickname, createdAt: profile.createdAt, updatedAt: profile.updatedAt } : null,
        ...rest,
      };
      const exportedAt = fileTime();
      const blob = await buildVendie('backup', { creatorNickname: profile?.nickname ?? null, name: null }, data, blobs, exportedAt);
      await tx('rw', ['meta'], (d) => d.meta.put({ key: 'lastBackupAt', value: exportedAt }));
      return blob;
    },

    async importBackup(file) {
      const f = await loadVendie(file, ['backup']);
      const parsed = parseBackupData(f.data, new Map([...f.images].map(([id, x]) => [id, x.mime])));
      const blobs = await readImages(f, parsed.assets.map((a) => a.id));
      parsed.assets.forEach((a, i) => (a.size = blobs[i].data.byteLength));
      await tx('rw', TABLES, async (d) => {
        await Promise.all(TABLES.map((t) => d.table(t).clear()));
        // the profile is part of the backup: restored as it was (none if the backup had none)
        if (parsed.profile) await d.profile.put({ id: PROFILE_KEY, ...parsed.profile });
        await d.meta.put({ key: 'lastBackupAt', value: f.manifest.exportedAt });
        await d.assets.bulkPut(parsed.assets);
        await d.blobs.bulkPut(blobs);
        await d.goods.bulkPut(parsed.goods);
        await d.machines.bulkPut(parsed.machines);
        await d.listings.bulkPut(parsed.listings);
        await d.sessions.bulkPut(parsed.sessions);
        await d.purchases.bulkPut(parsed.purchases);
        await d.cabinets.bulkPut(parsed.cabinets);
        await d.placements.bulkPut(parsed.placements);
        if (parsed.room) await d.room.put(parsed.room);
      }, 'reset');
      revokeAllAssetUrls();
    },

    async clearAllData() {
      await tx('rw', TABLES, async (d) => {
        await Promise.all(TABLES.map((t) => d.table(t).clear()));
      }, 'reset');
      revokeAllAssetUrls();
    },

    async getStorageInfo(): Promise<StorageInfo> {
      const s = (globalThis.navigator as Navigator | undefined)?.storage;
      let usage: number | null = null;
      let quota: number | null = null;
      let persisted = false;
      let lastBackupAt: string | null = null;
      try {
        if (s?.estimate) {
          const e = await s.estimate();
          usage = typeof e.usage === 'number' ? e.usage : null;
          quota = typeof e.quota === 'number' ? e.quota : null;
        }
      } catch {
        /* unknown */
      }
      try {
        if (s?.persisted) persisted = (await s.persisted()) === true;
      } catch {
        /* unknown */
      }
      try {
        lastBackupAt = (await tx('r', ['meta'], (d) => d.meta.get('lastBackupAt')))?.value ?? null;
      } catch {
        /* storage unavailable */
      }
      return { usage, quota, persisted, lastBackupAt };
    },
  };

  return api;
}

function toDisplayCabinet(f: { cabinet: Cabinet; placements: { p: Placement; purchase: PurchaseRec }[] }): DisplayCabinet {
  return {
    ...f.cabinet,
    placements: f.placements.map(({ p, purchase }) => ({
      id: p.id,
      cabinetId: p.cabinetId,
      purchaseId: p.purchaseId,
      transform: p.transform,
      purchase: toFilePurchase(purchase),
    })),
  };
}
