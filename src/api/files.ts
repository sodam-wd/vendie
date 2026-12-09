/**
 * Helpers for image bytes and for validating data that comes from .vendie
 * files. Everything read from a file is untrusted.
 */
import {
  GOODS_TYPES,
  LIMITS,
  isNonNegativeInt,
  isPositiveInt,
  validateNickname,
  type Asset,
  type Transform,
} from '../shared';

export type ImageMime = Asset['mime'];

export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** bundled library images are plain file names, never paths */
export const LIBRARY_FILE_RE = /^[a-z0-9][a-z0-9-]{0,63}\.(png|jpe?g|webp)$/;

export const MACHINE_TYPES = ['fixed', 'category', 'random'] as const;
export const CABINET_TYPES = ['glass', 'pegboard', 'open', 'scrapboard'] as const;
export const RARITIES = ['common', 'rare', 'epic', 'legendary'] as const;
export const ORIGINS = ['own', 'imported'] as const;
export const ROOM_OBJECT_TYPES = ['machine', 'cabinet', 'workbench', 'storage', 'furniture'] as const;

export const CONFIG_MAX = { goods: 200_000, machine: 200_000, cabinet: 100_000, room: 100_000 } as const;
export const ROOM_OBJECTS_MAX = 100;

/* ───────── image bytes ───────── */

/** Detects the real image format from magic bytes. */
export function sniffMime(b: Uint8Array): ImageMime | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a)
    return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && // RIFF
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 // WEBP
  )
    return 'image/webp';
  return null;
}

/**
 * Pixel size from the image header (PNG IHDR, JPEG SOFn, WebP VP8 / VP8L / VP8X),
 * read without decoding. Returns null when the header cannot be read.
 */
export function imageSize(b: Uint8Array, mime: ImageMime): { width: number; height: number } | null {
  const be16 = (o: number) => (b[o] << 8) | b[o + 1];
  const le16 = (o: number) => b[o] | (b[o + 1] << 8);
  const le24 = (o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
  const be32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const tag = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (mime === 'image/png') {
    if (b.length < 24 || tag(12) !== 'IHDR') return null;
    return { width: be32(16), height: be32(20) };
  }
  if (mime === 'image/jpeg') {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) {
        i++; // fill byte
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2; // markers without a length
        continue;
      }
      if (m === 0xd9 || m === 0xda) return null; // end of image / scan data before a frame header
      const isSof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
      if (isSof) return { height: be16(i + 5), width: be16(i + 7) };
      const len = be16(i + 2);
      if (len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  // webp: RIFF....WEBP then the first chunk
  if (b.length < 30) return null;
  const chunk = tag(12);
  if (chunk === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    return {
      width: 1 + (b[21] | ((b[22] & 0x3f) << 8)),
      height: 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)),
    };
  }
  if (chunk === 'VP8X') return { width: 1 + le24(24), height: 1 + le24(27) };
  return null;
}

export const MIME_EXT: Record<ImageMime, 'png' | 'jpg' | 'webp'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
export const EXT_MIME: Record<string, ImageMime> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/* ───────── reading files (with fallbacks for older engines) ───────── */

function viaReader<T>(blob: Blob, kind: 'text' | 'buffer'): Promise<T> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as T);
    r.onerror = () => reject(r.error);
    if (kind === 'text') r.readAsText(blob);
    else r.readAsArrayBuffer(blob);
  });
}

export function readText(blob: Blob): Promise<string> {
  return typeof blob.text === 'function' ? blob.text() : viaReader<string>(blob, 'text');
}

export function readBytes(blob: Blob): Promise<ArrayBuffer> {
  return typeof blob.arrayBuffer === 'function' ? blob.arrayBuffer() : viaReader<ArrayBuffer>(blob, 'buffer');
}

/* ───────── shape checks ───────── */

export const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
export const isId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);
export const isStr = (v: unknown, min = 0, max = 200): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max;
export const isIso = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
export const isNicknameOrNull = (v: unknown): v is string | null =>
  v === null || (typeof v === 'string' && v.length <= 40 && validateNickname(v) === 'ok');
export const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

export function isTransform(t: unknown): t is Transform {
  if (!isObj(t)) return false;
  return [t.position, t.rotation, t.scale].every(
    (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)),
  );
}

/** Image references inside a config: asset ids must look like ids, library files like file names. */
export function imageRefsOk(value: unknown, depth = 0): boolean {
  if (depth > 40) return false;
  if (Array.isArray(value)) return value.every((v) => imageRefsOk(v, depth + 1));
  if (isObj(value)) {
    // a "__proto__" key from JSON.parse is plain data, but it is never valid in a config
    if (Object.prototype.hasOwnProperty.call(value, '__proto__')) return false;
    if (value.kind === 'asset' && 'assetId' in value && !isId(value.assetId)) return false;
    if (value.kind === 'library' && 'file' in value && !(typeof value.file === 'string' && LIBRARY_FILE_RE.test(value.file)))
      return false;
    return Object.values(value).every((v) => imageRefsOk(v, depth + 1));
  }
  return true;
}

/** Config object: schemaVersion 1, optional type match, size cap, safe image refs. */
export function isConfig(cfg: unknown, maxChars: number, type?: string): cfg is Record<string, unknown> {
  if (!isObj(cfg) || cfg.schemaVersion !== 1) return false;
  if (type !== undefined && cfg.type !== type) return false;
  let size: number;
  try {
    size = JSON.stringify(cfg).length;
  } catch {
    return false;
  }
  return size <= maxChars && imageRefsOk(cfg);
}

export const isRarity = (v: unknown) => v === null || oneOf(RARITIES, v);
export const isCategory = (v: unknown) => v === null || isStr(v, 1, 20);
export const isMachineName = (v: unknown): v is string => typeof v === 'string' && v.trim().length >= 1 && v.length <= 40;

export function isRoomObject(o: unknown): boolean {
  return (
    isObj(o) &&
    isStr(o.id, 1, 64) &&
    oneOf(ROOM_OBJECT_TYPES, o.objectType) &&
    (o.objectId === null || isStr(o.objectId, 0, 64)) &&
    isTransform(o.transform)
  );
}

export function isRoomConfig(cfg: unknown): boolean {
  return isConfig(cfg, CONFIG_MAX.room);
}

export function isGoodsSnapshot(v: unknown): boolean {
  return isObj(v) && oneOf(GOODS_TYPES, v.type) && isConfig(v.config, CONFIG_MAX.goods, v.type);
}

/** Purchase as it appears in files (snapshot without urls). */
export function isPurchaseShape(p: unknown): p is Record<string, unknown> {
  return (
    isObj(p) &&
    isId(p.id) &&
    isId(p.sessionId) &&
    isId(p.listingId) &&
    isStr(p.buyerId, 1, 64) &&
    isStr(p.requestId, 1, 64) &&
    isPositiveInt(p.price, LIMITS.priceMax) &&
    isGoodsSnapshot(p.goodsSnapshot) &&
    isRarity(p.rarity) &&
    isStr(p.machineName, 0, 100) &&
    isIso(p.createdAt) &&
    (p.claimedAt === null || isIso(p.claimedAt))
  );
}

export function isCabinetShape(c: unknown): c is Record<string, unknown> {
  return (
    isObj(c) &&
    isId(c.id) &&
    isStr(c.ownerId, 1, 64) &&
    oneOf(CABINET_TYPES, c.type) &&
    isConfig(c.config, CONFIG_MAX.cabinet, c.type) &&
    isPositiveInt(c.version) &&
    isIso(c.createdAt) &&
    isIso(c.updatedAt)
  );
}

export function isPlacementShape(p: unknown): p is Record<string, unknown> {
  return isObj(p) && isId(p.id) && isId(p.cabinetId) && isId(p.purchaseId) && isTransform(p.transform);
}

export function isMachineLiteShape(m: unknown): m is Record<string, unknown> {
  return (
    isObj(m) &&
    isId(m.id) &&
    oneOf(MACHINE_TYPES, m.type) &&
    isMachineName(m.name) &&
    isConfig(m.config, CONFIG_MAX.machine, m.type)
  );
}

export function isMachineShape(m: unknown): m is Record<string, unknown> {
  return (
    isMachineLiteShape(m) &&
    isStr(m.ownerId, 1, 64) &&
    oneOf(ORIGINS, m.origin) &&
    isNicknameOrNull(m.creatorNickname) &&
    oneOf(['active', 'paused'] as const, m.status) &&
    oneOf(['uniform', 'weighted'] as const, m.probabilityMode) &&
    isPositiveInt(m.version) &&
    isIso(m.createdAt) &&
    isIso(m.updatedAt)
  );
}

export function isGoodsShape(g: unknown): g is Record<string, unknown> {
  return (
    isObj(g) &&
    isId(g.id) &&
    isStr(g.ownerId, 1, 64) &&
    oneOf(ORIGINS, g.origin) &&
    oneOf(GOODS_TYPES, g.type) &&
    isConfig(g.config, CONFIG_MAX.goods, g.type) &&
    isPositiveInt(g.version) &&
    isIso(g.createdAt) &&
    isIso(g.updatedAt)
  );
}

export function isListingShape(l: unknown): l is Record<string, unknown> {
  return (
    isObj(l) &&
    isId(l.id) &&
    isId(l.machineId) &&
    isId(l.goodsId) &&
    isPositiveInt(l.price, LIMITS.priceMax) &&
    isNonNegativeInt(l.stock, LIMITS.stockMax) &&
    isPositiveInt(l.weight, 1_000_000) &&
    isRarity(l.rarity) &&
    isCategory(l.category) &&
    (l.displayTransform === null || isTransform(l.displayTransform)) &&
    isIso(l.createdAt)
  );
}

export function isSessionShape(s: unknown): s is Record<string, unknown> {
  return (
    isObj(s) &&
    isId(s.id) &&
    isStr(s.buyerId, 1, 64) &&
    isId(s.machineId) &&
    isPositiveInt(s.initialBudget, LIMITS.budgetMax) &&
    isNonNegativeInt(s.remaining, s.initialBudget as number) &&
    oneOf(['open', 'finished'] as const, s.status) &&
    isIso(s.createdAt)
  );
}

export function isAssetShape(a: unknown): a is Record<string, unknown> {
  return (
    isObj(a) &&
    isId(a.id) &&
    isStr(a.ownerId, 1, 64) &&
    oneOf(ORIGINS, a.origin) &&
    oneOf(LIMITS.uploadMimes, a.mime) &&
    isPositiveInt(a.size, LIMITS.uploadMaxBytes) &&
    isIso(a.createdAt)
  );
}

export function isRoomShape(r: unknown): r is Record<string, unknown> {
  return (
    isObj(r) &&
    isStr(r.ownerId, 1, 64) &&
    isRoomConfig(r.config) &&
    Array.isArray(r.objects) &&
    r.objects.length <= ROOM_OBJECTS_MAX &&
    r.objects.every(isRoomObject) &&
    isPositiveInt(r.version)
  );
}

