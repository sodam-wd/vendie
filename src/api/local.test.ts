import { Dexie } from 'dexie';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  IDENTITY_TRANSFORM,
  LIMITS,
  collectAssetIds,
  defaultCabinetConfig,
  defaultGoodsConfig,
  defaultMachineConfig,
  defaultRoomConfig,
  type GoodsConfig,
  type VendieApi,
} from '../shared';
import { imageSize, readBytes } from './files';
import { createLocalApi } from './local';

/** 1x1 transparent PNG */
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const pngBytes = () => Uint8Array.from(atob(PNG_B64), (c) => c.charCodeAt(0));
const pngFile = (name = 'a.png') => new File([pngBytes()], name, { type: 'image/png' });

const newDb = () => `vendie-test-${crypto.randomUUID()}`;

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ApiError ? e.code : `THROWN:${String(e)}`;
  }
  return 'OK';
};

function goodsWithAsset(assetId: string): GoodsConfig {
  const cfg = defaultGoodsConfig('photocard', 'card');
  return { ...cfg, image: { kind: 'asset', assetId } } as unknown as GoodsConfig;
}

async function shop(api: VendieApi, opts: { stock?: number; price?: number; type?: 'fixed' | 'random' } = {}) {
  const g = await api.createGoods(defaultGoodsConfig('photocard', 'card'));
  const type = opts.type ?? 'fixed';
  const m = await api.createMachine(type, 'shop', defaultMachineConfig(type));
  const l = await api.createListing(m.id, {
    goodsId: g.id,
    price: opts.price ?? 100,
    stock: opts.stock ?? 1,
    weight: 1,
    rarity: 'rare',
    category: null,
    displayTransform: null,
  });
  return { g, m, l };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('local api: persistence', () => {
  it('keeps data after reopening the database', async () => {
    const dbName = newDb();
    const a = createLocalApi({ dbName });
    const { g, m, l } = await shop(a);
    const asset = await a.uploadAsset(pngFile());

    const b = createLocalApi({ dbName });
    expect((await b.listGoods()).map((x) => x.id)).toEqual([g.id]);
    expect((await b.listMachines()).map((x) => x.id)).toEqual([m.id]);
    const ls = await b.listListings(m.id);
    expect(ls[0]).toMatchObject({ id: l.id, stock: 1, price: 100, soldCount: 0 });
    expect(ls[0].goods?.id).toBe(g.id);
    const assets = await b.listAssets();
    expect(assets.map((x) => x.id)).toEqual([asset.id]);
    expect(assets[0].url).toBeTruthy();
    expect(Object.keys(await b.resolveAssetUrls([asset.id, 'missing-id']))).toEqual([asset.id]);
  });

  it('room defaults to version 1 and saves with optimistic version', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const r = await api.getRoom();
    expect(r.version).toBe(1);
    const saved = await api.saveRoom(defaultRoomConfig(), [], 1);
    expect(saved.version).toBe(2);
    expect(await code(api.saveRoom(defaultRoomConfig(), [], 1))).toBe('VERSION_CONFLICT');
    const bad = [{ id: 'o1', objectType: 'machine' as const, objectId: 'nope', transform: IDENTITY_TRANSFORM }];
    expect(await code(api.saveRoom(defaultRoomConfig(), bad, 2))).toBe('VALIDATION');
  });

  it('version conflict on goods / machines / cabinets', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const g = await api.createGoods(defaultGoodsConfig('badge', 'b'));
    await api.updateGoods(g.id, g.config, 1);
    expect(await code(api.updateGoods(g.id, g.config, 1))).toBe('VERSION_CONFLICT');
    const m = await api.createMachine('fixed', 'm', defaultMachineConfig('fixed'));
    await api.updateMachine(m.id, { name: 'n' }, 1);
    expect(await code(api.updateMachine(m.id, { name: 'x' }, 1))).toBe('VERSION_CONFLICT');
    const c = await api.createCabinet('glass', defaultCabinetConfig('glass', 'c'));
    await api.updateCabinet(c.id, { config: c.config }, 1);
    expect(await code(api.updateCabinet(c.id, { config: c.config }, 1))).toBe('VERSION_CONFLICT');
  });

  it('rejects configs that reference unknown uploads', async () => {
    const api = createLocalApi({ dbName: newDb() });
    expect(await code(api.createGoods(goodsWithAsset('not-uploaded')))).toBe('VALIDATION');
    expect(await api.listGoods()).toEqual([]);
  });
});

describe('local api: listings and purchase rules', () => {
  it('validates price, stock, weight, rarity', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { g, m, l } = await shop(api);
    const base = { goodsId: g.id, price: 10, stock: 1, weight: 1, rarity: null, category: null, displayTransform: null };
    expect(await code(api.createListing(m.id, { ...base, price: 0 }))).toBe('VALIDATION');
    expect(await code(api.createListing(m.id, { ...base, price: 1.5 }))).toBe('VALIDATION');
    expect(await code(api.createListing(m.id, { ...base, stock: -1 }))).toBe('VALIDATION');
    expect(await code(api.createListing(m.id, { ...base, weight: 0 }))).toBe('VALIDATION');
    expect(await code(api.createListing(m.id, { ...base, rarity: 'mythic' as never }))).toBe('VALIDATION');
    expect(await code(api.updateListing(l.id, { price: -5 }))).toBe('VALIDATION');
    expect(await code(api.restock(l.id, 0))).toBe('VALIDATION');
    expect(await code(api.restock(l.id, LIMITS.stockMax))).toBe('VALIDATION');
    expect((await api.restock(l.id, 4)).stock).toBe(5);
  });

  it('stock 1: one purchase succeeds, failures never charge', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { m, l } = await shop(api, { stock: 1, price: 100 });
    const s = await api.startSession(m.id, 150);
    const r = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-aaaaaaaa');
    expect(r.remaining).toBe(50);
    expect(r.purchase.machineName).toBe('shop');
    expect(r.purchase.buyerId).toBe('local');
    expect(await code(api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-bbbbbbbb'))).toBe('SOLD_OUT');
    await api.restock(l.id, 1);
    expect(await code(api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-cccccccc'))).toBe('INSUFFICIENT_BUDGET');
    expect((await api.getOpenSession(m.id))?.remaining).toBe(50);
    const [listing] = await api.listListings(m.id);
    expect(listing.stock).toBe(1);
    expect(listing.soldCount).toBe(1);
  });

  it('requestId is idempotent: same result, single charge', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { m, l } = await shop(api, { stock: 5, price: 100 });
    const s = await api.startSession(m.id, 1000);
    const r1 = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-same-0001');
    const r2 = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-same-0001');
    expect(r2.purchase.id).toBe(r1.purchase.id);
    expect(r2.remaining).toBe(900);
    expect((await api.listListings(m.id))[0].stock).toBe(4);
    expect((await api.listPurchases()).length).toBe(1);
    expect(await code(api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'bad id!'))).toBe('VALIDATION');
  });

  it('concurrent purchases (also from a second connection) never oversell', async () => {
    const dbName = newDb();
    const tabA = createLocalApi({ dbName });
    const tabB = createLocalApi({ dbName });
    const { m, l } = await shop(tabA, { stock: 3, price: 10 });
    const s = await tabA.startSession(m.id, 1000);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        code((i % 2 ? tabA : tabB).purchase(s.id, { mode: 'fixed', listingId: l.id }, `req-conc-${i}000`)),
      ),
    );
    expect(results.filter((x) => x === 'OK')).toHaveLength(3);
    expect(results.filter((x) => x === 'SOLD_OUT')).toHaveLength(5);
    expect((await tabB.listListings(m.id))[0].stock).toBe(0);
    expect((await tabB.getOpenSession(m.id))?.remaining).toBe(970);
  });

  it('paused machine, closed session, wrong selection', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { m, l } = await shop(api, { stock: 3 });
    const s = await api.startSession(m.id, 500);
    expect(await code(api.purchase(s.id, { mode: 'random' }, 'req-wrong-01'))).toBe('VALIDATION');
    const paused = await api.updateMachine(m.id, { status: 'paused' }, m.version);
    expect(await code(api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-pause-01'))).toBe('MACHINE_PAUSED');
    expect(await code(api.startSession(m.id, 500))).toBe('MACHINE_PAUSED');
    await api.updateMachine(m.id, { status: 'active' }, paused.version);
    await api.finishSession(s.id);
    expect(await code(api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-close-01'))).toBe('SESSION_CLOSED');
    expect(await code(api.startSession(m.id, 0))).toBe('VALIDATION');
    expect(await code(api.startSession(m.id, LIMITS.budgetMax + 1))).toBe('VALIDATION');
    expect(await api.getOpenSession(m.id)).toBeNull();
  });

  it('weighted random uses weights over in-stock listings only', async () => {
    let next = 0;
    const api = createLocalApi({ dbName: newDb(), random: () => next });
    const g = await api.createGoods(defaultGoodsConfig('sticker', 's'));
    const m = await api.createMachine('random', 'gacha', defaultMachineConfig('random'));
    await api.updateMachine(m.id, { probabilityMode: 'weighted' }, m.version);
    expect(await api.getMachineProbabilityMode(m.id)).toBe('weighted');
    const mk = (weight: number, stock: number, rarity: 'common' | 'legendary') =>
      api.createListing(m.id, { goodsId: g.id, price: 1, stock, weight, rarity, category: null, displayTransform: null });
    const a = await mk(1, 5, 'legendary');
    const b = await mk(99, 5, 'common');
    const [first, second] = [a, b].sort((x, y) => (x.id < y.id ? -1 : 1));
    const s = await api.startSession(m.id, 100);
    next = 0.999;
    const r1 = await api.purchase(s.id, { mode: 'random' }, 'req-weight-01');
    expect(r1.purchase.listingId).toBe(second.id);
    next = 0;
    const r2 = await api.purchase(s.id, { mode: 'random' }, 'req-weight-02');
    expect(r2.purchase.listingId).toBe(first.id);
    expect(r2.purchase.rarity).toBe(first.rarity);
  });

  it('category machine draws only from the chosen category', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const g = await api.createGoods(defaultGoodsConfig('badge', 'b'));
    const m = await api.createMachine('category', 'cat', defaultMachineConfig('category'));
    const base = { goodsId: g.id, price: 1, stock: 1, weight: 1, rarity: null, displayTransform: null };
    const red = await api.createListing(m.id, { ...base, category: 'red' });
    await api.createListing(m.id, { ...base, category: 'blue' });
    const s = await api.startSession(m.id, 10);
    const r = await api.purchase(s.id, { mode: 'category', category: 'red' }, 'req-cat-0001');
    expect(r.purchase.listingId).toBe(red.id);
    expect(await code(api.purchase(s.id, { mode: 'category', category: 'red' }, 'req-cat-0002'))).toBe('SOLD_OUT');
    expect(await code(api.purchase(s.id, { mode: 'category', category: 'green' }, 'req-cat-0003'))).toBe('NOT_FOUND');
  });

  it('unclaimed purchases survive reload; claim and place once', async () => {
    const dbName = newDb();
    const api = createLocalApi({ dbName });
    const { m, l } = await shop(api, { stock: 2 });
    const s = await api.startSession(m.id, 1000);
    const { purchase } = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-claim-001');
    const reopened = createLocalApi({ dbName });
    expect((await reopened.listUnclaimed(s.id)).map((p) => p.id)).toEqual([purchase.id]);
    const c = await reopened.createCabinet('glass', defaultCabinetConfig('glass', 'c'));
    expect(await code(reopened.place(c.id, purchase.id, IDENTITY_TRANSFORM))).toBe('VALIDATION');
    await reopened.claim(purchase.id);
    expect(await reopened.listUnclaimed(s.id)).toEqual([]);
    const pl = await reopened.place(c.id, purchase.id, IDENTITY_TRANSFORM);
    expect(await code(reopened.place(c.id, purchase.id, IDENTITY_TRANSFORM))).toBe('LIMIT_EXCEEDED');
    expect(await code(reopened.place(c.id, 'missing-purchase', IDENTITY_TRANSFORM))).toBe('NOT_FOUND');
    const moved = await reopened.movePlacement(pl.id, { ...IDENTITY_TRANSFORM, position: [1, 2, 3] });
    expect(moved.transform.position).toEqual([1, 2, 3]);
    expect((await reopened.listCabinets())[0].placements).toHaveLength(1);
    await reopened.deleteCabinet(c.id);
    expect(await reopened.listCabinets()).toEqual([]);
  });
});

describe('local api: images', () => {
  it('validates uploads (type, real bytes, size)', async () => {
    const api = createLocalApi({ dbName: newDb() });
    expect(await code(api.uploadAsset(new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' })))).toBe('FILE_TYPE');
    expect(await code(api.uploadAsset(new File(['not a png at all'], 'a.png', { type: 'image/png' })))).toBe('FILE_TYPE');
    expect(await code(api.uploadAsset(new File([pngBytes()], 'a.jpg', { type: 'image/jpeg' })))).toBe('FILE_TYPE');
    const big = new Uint8Array(LIMITS.uploadMaxBytes + 1);
    big.set(pngBytes());
    expect(await code(api.uploadAsset(new File([big], 'big.png', { type: 'image/png' })))).toBe('FILE_SIZE');
    expect(await api.listAssets()).toEqual([]);
  });

  it('purchase snapshot keeps its image after goods and machine are deleted', async () => {
    const dbName = newDb();
    const api = createLocalApi({ dbName });
    const asset = await api.uploadAsset(pngFile());
    const g = await api.createGoods(goodsWithAsset(asset.id));
    const m = await api.createMachine('fixed', 'shop', defaultMachineConfig('fixed'));
    const l = await api.createListing(m.id, {
      goodsId: g.id,
      price: 5,
      stock: 1,
      weight: 1,
      rarity: null,
      category: null,
      displayTransform: null,
    });
    const buy = await api.getMachineForBuy(m.id);
    expect(buy.listings[0].goods.imageUrls[asset.id]).toBeTruthy();
    const s = await api.startSession(m.id, 10);
    const { purchase } = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-image-001');
    expect(purchase.goodsSnapshot.imageUrls[asset.id]).toBeTruthy();
    await api.deleteGoods(g.id);
    await api.deleteMachine(m.id);
    expect(await api.listListings(m.id).catch((e) => e.code)).toBe('NOT_FOUND');

    const reopened = createLocalApi({ dbName });
    const [p] = await reopened.listPurchases();
    expect(p.id).toBe(purchase.id);
    expect(p.goodsSnapshot.imageUrls[asset.id]).toBeTruthy();
    expect(p.machineName).toBe('shop');
  });
});

describe('local api: profile', () => {
  it('starts empty, validates, renames and survives reopening', async () => {
    const dbName = newDb();
    const api = createLocalApi({ dbName });
    expect(await api.getProfile()).toBeNull();
    for (const bad of ['a', 'x'.repeat(16), 'bad name!', '   ', '<b>hi</b>']) {
      expect(await code(api.saveProfile(bad))).toBe('VALIDATION');
    }
    expect(await api.getProfile()).toBeNull();

    const m = await api.createMachine('fixed', 'shop', defaultMachineConfig('fixed'));
    expect(m.origin).toBe('own');
    expect(m.creatorNickname).toBeNull();

    const p1 = await api.saveProfile('  자판기_01 ');
    expect(p1.nickname).toBe('자판기_01');
    const p2 = await api.saveProfile('maker');
    expect(p2.createdAt).toBe(p1.createdAt);
    expect((await api.listMachines())[0].creatorNickname).toBe('maker');

    const reopened = createLocalApi({ dbName });
    expect((await reopened.getProfile())?.nickname).toBe('maker');
  });
});

/* ───────── .vendie helpers ───────── */

async function bytesOf(b: Blob): Promise<Uint8Array> {
  return new Uint8Array(await readBytes(b));
}
const vfile = (data: Blob | Uint8Array, name = 'x.vendie') =>
  new File([data as BlobPart], name, { type: 'application/zip' });

/** unzip -> change entries -> zip again (normal, well-formed ZIP) */
async function rezip(blob: Blob, change: (files: Map<string, Uint8Array>) => void): Promise<File> {
  const zip = await JSZip.loadAsync(await bytesOf(blob));
  const files = new Map<string, Uint8Array>();
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir) files.set(name, await zip.files[name].async('uint8array'));
  }
  change(files);
  const out = new JSZip();
  files.forEach((data, name) => out.file(name, data, { createFolders: false }));
  return vfile(await out.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}
const enc = (v: unknown) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
const dec = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b));
async function editJson(blob: Blob, name: string, edit: (v: any) => any): Promise<File> {
  return rezip(blob, (files) => files.set(name, enc(edit(dec(files.get(name)!)))));
}
async function entryNames(blob: Blob): Promise<string[]> {
  return Object.keys((await JSZip.loadAsync(await bytesOf(blob))).files).sort();
}
async function readJson(blob: Blob, name: string): Promise<any> {
  return dec(await (await JSZip.loadAsync(await bytesOf(blob))).files[name].async('uint8array'));
}

function crc32(b: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < b.length; i++) {
    c ^= b[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** Hand-made STORE zip, so tests can use names and sizes JSZip would never write. */
function rawZip(entries: { name: string; data: Uint8Array; declared?: number }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const crc = crc32(e.data);
    const size = e.declared ?? e.data.length;
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cen.set(name, 46);
    parts.push(local, e.data);
    central.push(cen);
    offset += local.length + e.data.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of all) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Overwrites the uncompressed size of one entry in the central directory. */
function patchCentralSize(zip: Uint8Array, name: string, size: number): Uint8Array {
  const out = zip.slice();
  const v = new DataView(out.buffer);
  const target = new TextEncoder().encode(name);
  for (let p = 0; p + 46 < out.length; p++) {
    if (v.getUint32(p, true) !== 0x02014b50) continue;
    const len = v.getUint16(p + 28, true);
    const n = out.subarray(p + 46, p + 46 + len);
    if (len === target.length && n.every((b, i) => b === target[i])) {
      v.setUint32(p + 24, size, true);
      return out;
    }
  }
  throw new Error('entry not found');
}

const manifest = (kind: string, extra: Record<string, unknown> = {}) => ({
  format: 'vendie',
  formatVersion: 1,
  kind,
  exportedAt: '2026-12-01T00:00:00.000Z',
  creatorNickname: null,
  name: null,
  ...extra,
});

async function machineShop(api: VendieApi) {
  await api.saveProfile('maker');
  const asset = await api.uploadAsset(pngFile());
  const g = await api.createGoods(goodsWithAsset(asset.id));
  const m = await api.createMachine('fixed', 'Pink Shop', defaultMachineConfig('fixed'));
  const l = await api.createListing(m.id, {
    goodsId: g.id,
    price: 10,
    stock: 2,
    weight: 1,
    rarity: 'rare',
    category: null,
    displayTransform: IDENTITY_TRANSFORM,
  });
  const cfg = { ...m.config, displayItems: [{ id: 'd1', refId: l.id, transform: IDENTITY_TRANSFORM }] };
  const m2 = await api.updateMachine(m.id, { config: cfg }, m.version);
  return { asset, g, m: m2, l };
}

describe('local api: machine files', () => {
  it('exports a zip with manifest, data and images', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { asset, m } = await machineShop(api);
    const blob = await api.exportMachine(m.id);
    expect(blob.type).toBe('application/zip');
    expect(await entryNames(blob)).toEqual(['data.json', `images/${asset.id}.png`, 'manifest.json']);
    expect(await readJson(blob, 'manifest.json')).toMatchObject({
      format: 'vendie',
      formatVersion: 1,
      kind: 'machine',
      creatorNickname: 'maker',
      name: 'Pink Shop',
    });
    const info = await createLocalApi({ dbName: newDb() }).inspectVendieFile(vfile(blob));
    expect(info).toMatchObject({ kind: 'machine', formatVersion: 1, creatorNickname: 'maker', name: 'Pink Shop', imageCount: 1 });
  });

  it('imports as a read-only machine with its own stock', async () => {
    const maker = createLocalApi({ dbName: newDb() });
    const { m, l } = await machineShop(maker);
    const blob = await maker.exportMachine(m.id);

    const friend = createLocalApi({ dbName: newDb() });
    const got = await friend.importMachineFile(vfile(blob));
    expect(got).toMatchObject({ origin: 'imported', creatorNickname: 'maker', name: 'Pink Shop', type: 'fixed', status: 'active' });
    expect(got.id).not.toBe(m.id);
    expect((await friend.listMachines()).map((x) => x.id)).toEqual([got.id]);
    // received goods and images are not part of the friend's workshop
    expect(await friend.listGoods()).toEqual([]);
    expect(await friend.listAssets()).toEqual([]);

    const buy = await friend.getMachineForBuy(got.id);
    expect(buy.machine.origin).toBe('imported');
    expect(buy.listings).toHaveLength(1);
    expect(buy.listings[0].stock).toBe(2);
    const imgIds = Object.keys(buy.listings[0].goods.imageUrls);
    expect(imgIds).toHaveLength(1);
    // display items point at the new listing ids
    const newListing = buy.listings[0].id;
    expect(newListing).not.toBe(l.id);
    expect(got.config.displayItems[0].refId).toBe(newListing);

    const s = await friend.startSession(got.id, 100);
    const r = await friend.purchase(s.id, { mode: 'fixed', listingId: newListing }, 'req-friend-01');
    expect(r.remaining).toBe(90);
    expect((await friend.listListings(got.id))[0].stock).toBe(1);
    // the maker's stock is untouched
    expect((await maker.listListings(m.id))[0].stock).toBe(2);

    // read-only design
    const [fl] = await friend.listListings(got.id);
    expect(await code(friend.updateMachine(got.id, { name: 'mine now' }, got.version))).toBe('READ_ONLY');
    expect(await code(friend.updateMachine(got.id, { config: got.config }, got.version))).toBe('READ_ONLY');
    expect(await code(friend.updateMachine(got.id, { probabilityMode: 'weighted' }, got.version))).toBe('READ_ONLY');
    // restocking is the holder's own stock, so it is allowed
    expect((await friend.restock(fl.id, 5)).stock).toBe(6);
    expect((await maker.listListings(m.id))[0].stock).toBe(2);
    expect(await code(friend.updateListing(fl.id, { price: 1 }))).toBe('READ_ONLY');
    expect(await code(friend.deleteListing(fl.id))).toBe('READ_ONLY');
    const base = { goodsId: fl.goodsId, price: 1, stock: 1, weight: 1, rarity: null, category: null, displayTransform: null };
    expect(await code(friend.createListing(got.id, base))).toBe('READ_ONLY');
    expect(await code(friend.updateGoods(fl.goodsId, fl.goods!.config, 1))).toBe('READ_ONLY');
    expect(await code(friend.duplicateGoods(fl.goodsId))).toBe('READ_ONLY');
    expect(await code(friend.deleteGoods(fl.goodsId))).toBe('READ_ONLY');
    const own = await friend.createMachine('fixed', 'own', defaultMachineConfig('fixed'));
    expect(await code(friend.createListing(own.id, base))).toBe('READ_ONLY');

    // pausing and deleting are allowed
    const paused = await friend.updateMachine(got.id, { status: 'paused' }, got.version);
    expect(paused.status).toBe('paused');
    await friend.deleteMachine(got.id);
    expect((await friend.listMachines()).map((x) => x.id)).toEqual([own.id]);
    // the bought item keeps its picture after the machine is gone
    const [p] = await friend.listPurchases();
    expect(Object.keys(p.goodsSnapshot.imageUrls)).toEqual(imgIds);
    expect(Object.keys(await friend.resolveAssetUrls(imgIds))).toEqual(imgIds);
  });

  it('remaps every reference to new ids and rejects references it cannot map', async () => {
    const maker = createLocalApi({ dbName: newDb() });
    const { m, asset, g, l } = await machineShop(maker);
    const blob = await maker.exportMachine(m.id);
    const friend = createLocalApi({ dbName: newDb() });

    const got = await friend.importMachineFile(vfile(blob));
    const [fl] = await friend.listListings(got.id);
    const machineRefs = [...collectAssetIds(got.config)];
    const goodsRefs = [...collectAssetIds(fl.goods!.config)];
    const newAssetIds = Object.keys(await friend.resolveAssetUrls([...machineRefs, ...goodsRefs]));
    expect(goodsRefs).toHaveLength(1);
    expect(goodsRefs[0]).not.toBe(asset.id);
    expect(newAssetIds).toEqual(goodsRefs);
    expect(fl.goodsId).not.toBe(g.id);
    expect(fl.goods?.id).toBe(fl.goodsId);
    expect(got.config.displayItems.map((d) => d.refId)).toEqual([fl.id]);
    const text = JSON.stringify({ m: await friend.listMachines(), l: await friend.listListings(got.id) });
    for (const old of [m.id, asset.id, g.id, l.id]) expect(text).not.toContain(old);

    const bad: File[] = [
      // image reference without an image in the file
      await editJson(blob, 'data.json', (d) => ({
        ...d,
        machine: { ...d.machine, config: { ...d.machine.config, button: { ...d.machine.config.button, image: { kind: 'asset', assetId: 'not-in-file' } } } },
      })),
      // listing pointing at goods that are not in the file
      await editJson(blob, 'data.json', (d) => ({ ...d, listings: [{ ...d.listings[0], goodsId: 'ghost-goods' }] })),
      // window placement pointing at a listing that is not in the file
      await editJson(blob, 'data.json', (d) => ({
        ...d,
        machine: { ...d.machine, config: { ...d.machine.config, displayItems: [{ id: 'd1', refId: 'ghost-listing', transform: IDENTITY_TRANSFORM }] } },
      })),
    ];
    for (const f of bad) expect(await code(friend.importMachineFile(f))).toBe('IMPORT_INVALID');
    expect((await friend.listMachines()).map((x) => x.id)).toEqual([got.id]);
  });

  it('can be imported twice and next to the original', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { m } = await machineShop(api);
    const blob = await api.exportMachine(m.id);
    const a = await api.importMachineFile(vfile(blob));
    const b = await api.importMachineFile(vfile(blob));
    expect(new Set([m.id, a.id, b.id]).size).toBe(3);
    expect(await api.listGoods()).toHaveLength(1);
    expect(await api.listAssets()).toHaveLength(1);
    expect((await api.listMachines()).map((x) => x.origin).sort()).toEqual(['imported', 'imported', 'own']);
  });
});

async function cabinetWithItem(api: VendieApi) {
  const asset = await api.uploadAsset(pngFile());
  const g = await api.createGoods(goodsWithAsset(asset.id));
  const m = await api.createMachine('fixed', 'shop', defaultMachineConfig('fixed'));
  const l = await api.createListing(m.id, { goodsId: g.id, price: 5, stock: 1, weight: 1, rarity: null, category: null, displayTransform: null });
  const s = await api.startSession(m.id, 10);
  const { purchase } = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-display-1');
  await api.claim(purchase.id);
  const c = await api.createCabinet('glass', defaultCabinetConfig('glass', 'mine'));
  await api.place(c.id, purchase.id, IDENTITY_TRANSFORM);
  return { asset, m, c, purchase };
}

describe('local api: cabinet and room files', () => {
  it('cabinet round trip without saving anything', async () => {
    const api = createLocalApi({ dbName: newDb() });
    await api.saveProfile('collector');
    const { asset, c, purchase } = await cabinetWithItem(api);
    const blob = await api.exportCabinet(c.id);
    expect(await readJson(blob, 'manifest.json')).toMatchObject({ kind: 'cabinet', name: 'mine', creatorNickname: 'collector' });

    const viewer = createLocalApi({ dbName: newDb() });
    expect((await viewer.inspectVendieFile(vfile(blob))).kind).toBe('cabinet');
    const shown = await viewer.openDisplayFile(vfile(blob));
    expect(shown.kind).toBe('cabinet');
    expect(shown.creatorNickname).toBe('collector');
    expect(shown.cabinet?.id).toBe(c.id);
    expect(shown.cabinet?.placements[0].purchase.id).toBe(purchase.id);
    expect(shown.cabinet?.placements[0].purchase.goodsSnapshot.imageUrls[asset.id]).toBeTruthy();
    expect(shown.imageUrls[asset.id]).toBeTruthy();
    expect(await viewer.listCabinets()).toEqual([]);
    expect(await viewer.listPurchases()).toEqual([]);
    expect(await viewer.listAssets()).toEqual([]);
    expect(await viewer.listMachines()).toEqual([]);
  });

  it('room round trip includes placed cabinets and machines', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { m, c } = await cabinetWithItem(api);
    await api.saveRoom(
      defaultRoomConfig(),
      [
        { id: 'o1', objectType: 'cabinet', objectId: c.id, transform: IDENTITY_TRANSFORM },
        { id: 'o2', objectType: 'machine', objectId: m.id, transform: IDENTITY_TRANSFORM },
        { id: 'o3', objectType: 'furniture', objectId: 'plant', transform: IDENTITY_TRANSFORM },
      ],
      1,
    );
    const blob = await api.exportRoom();
    const shown = await createLocalApi({ dbName: newDb() }).openDisplayFile(vfile(blob));
    expect(shown.kind).toBe('room');
    expect(shown.creatorNickname).toBeNull();
    expect(shown.room?.objects).toHaveLength(3);
    expect(shown.cabinets?.map((x) => x.id)).toEqual([c.id]);
    expect(shown.cabinets?.[0].placements).toHaveLength(1);
    expect(shown.machines?.map((x) => x.id)).toEqual([m.id]);
  });

  it('rejects invalid display data', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { asset, c } = await cabinetWithItem(api);
    const blob = await api.exportCabinet(c.id);
    const edits: ((d: any) => any)[] = [
      (d) => ({ ...d, cabinet: { ...d.cabinet, config: { ...d.cabinet.config, schemaVersion: 9 } } }),
      (d) => ({ ...d, cabinet: { ...d.cabinet, placements: [{ ...d.cabinet.placements[0], transform: { position: [0, 0] } }] } }),
      (d) => ({
        ...d,
        cabinet: { ...d.cabinet, config: { ...d.cabinet.config, body: { ...d.cabinet.config.body, image: { kind: 'library', file: '../../secret' } } } },
      }),
      (d) => ({ ...d, cabinet: 'nope' }),
    ];
    for (const e of edits) {
      expect(await code(api.openDisplayFile(await editJson(blob, 'data.json', e)))).toBe('IMPORT_INVALID');
    }
    // an image nothing refers to
    const stray = await rezip(blob, (f) => f.set('images/stray-id.png', f.get(`images/${asset.id}.png`)!));
    expect(await code(api.openDisplayFile(stray))).toBe('IMPORT_INVALID');
  });
});

describe('local api: backup files', () => {
  async function seed(api: VendieApi) {
    await api.saveProfile('owner');
    const asset = await api.uploadAsset(pngFile());
    const g = await api.createGoods(goodsWithAsset(asset.id));
    const m = await api.createMachine('fixed', 'shop', defaultMachineConfig('fixed'));
    const l = await api.createListing(m.id, { goodsId: g.id, price: 5, stock: 2, weight: 1, rarity: 'epic', category: null, displayTransform: null });
    const s = await api.startSession(m.id, 100);
    const { purchase } = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-backup-01');
    await api.claim(purchase.id);
    const c = await api.createCabinet('glass', defaultCabinetConfig('glass', 'shelf'));
    await api.place(c.id, purchase.id, IDENTITY_TRANSFORM);
    await api.saveRoom(defaultRoomConfig(), [{ id: 'o1', objectType: 'cabinet', objectId: c.id, transform: IDENTITY_TRANSFORM }], 1);
    return { asset, g, m, l, s, purchase, c };
  }

  async function summary(api: VendieApi) {
    const machines = await api.listMachines();
    return {
      profile: await api.getProfile(),
      assets: (await api.listAssets()).map((a) => [a.id, a.size, a.mime, a.origin]),
      goods: await api.listGoods(),
      machines,
      listings: (await Promise.all(machines.map((m) => api.listListings(m.id)))).flat().map((l) => ({ ...l, goods: undefined })),
      purchases: (await api.listPurchases()).map((p) => ({ ...p, goodsSnapshot: { ...p.goodsSnapshot, imageUrls: Object.keys(p.goodsSnapshot.imageUrls) } })),
      cabinets: await api.listCabinets(),
      room: await api.getRoom(),
    };
  }

  it('export -> clear -> import restores everything including images', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { asset, m } = await seed(api);
    // a received machine is part of the backup too
    const maker = createLocalApi({ dbName: newDb() });
    const shop = await machineShop(maker);
    await api.importMachineFile(vfile(await maker.exportMachine(shop.m.id)));
    const before = await summary(api);
    expect((await api.getStorageInfo()).lastBackupAt).toBeNull();

    const blob = await api.exportBackup();
    const info = await api.getStorageInfo();
    expect(info.lastBackupAt).toBeTruthy();
    const names = await entryNames(blob);
    expect(names).toContain(`images/${asset.id}.png`);
    expect(names.filter((n) => n.startsWith('images/'))).toHaveLength(2);
    expect(await api.inspectVendieFile(vfile(blob))).toMatchObject({ kind: 'backup', creatorNickname: 'owner', name: null, imageCount: 2 });

    await api.clearAllData();
    expect(await api.getProfile()).toBeNull();
    expect(await api.listGoods()).toEqual([]);
    expect(await api.listPurchases()).toEqual([]);
    expect((await api.getRoom()).version).toBe(1);

    await api.importBackup(vfile(blob));
    expect(await summary(api)).toEqual(before);
    expect(Object.keys(await api.resolveAssetUrls([asset.id]))).toEqual([asset.id]);
    expect((await api.getOpenSession(m.id))?.remaining).toBe(95);
    expect((await api.getStorageInfo()).lastBackupAt).toBe(info.lastBackupAt);

    // restored into a different browser profile (fresh database)
    const other = createLocalApi({ dbName: newDb() });
    await other.importBackup(vfile(blob));
    expect(await summary(other)).toEqual(before);
  });

  it('rejects invalid backups and keeps existing data', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { c, asset } = await seed(api);
    const before = await summary(api);
    const blob = await api.exportBackup();
    const img = `images/${asset.id}.png`;

    const files: File[] = [
      await editJson(blob, 'manifest.json', (m) => ({ ...m, format: 'other' })),
      await editJson(blob, 'data.json', (d) => ({ ...d, listings: [{ ...d.listings[0], price: 0 }] })),
      await editJson(blob, 'data.json', (d) => ({ ...d, listings: [{ ...d.listings[0], machineId: 'ghost' }] })),
      await editJson(blob, 'data.json', (d) => ({ ...d, placements: [{ ...d.placements[0], cabinetId: 'ghost' }] })),
      await editJson(blob, 'data.json', (d) => ({ ...d, goods: [...d.goods, d.goods[0]] })),
      await editJson(blob, 'data.json', (d) => ({ ...d, purchases: [{ ...d.purchases[0], assetIds: ['ghost'] }] })),
      await editJson(blob, 'data.json', (d) => ({ ...d, room: { ...d.room, objects: 'x' } })),
      await editJson(blob, 'data.json', (d) => ({ ...d, machines: [{ ...d.machines[0], origin: 'stolen' }] })),
      await editJson(blob, 'data.json', (d) => ({ ...d, profile: { ...d.profile, nickname: 'x' } })),
      await rezip(blob, (f) => f.delete(img)),
      await rezip(blob, (f) => f.set(img, enc('<svg xmlns="http://www.w3.org/2000/svg"/>'))),
      await rezip(blob, (f) => f.set('data.json', enc('{not json'))),
      await rezip(blob, (f) => f.delete('data.json')),
      await rezip(blob, (f) => f.delete('manifest.json')),
    ];
    for (const f of files) {
      expect(await code(api.importBackup(f))).toBe('IMPORT_INVALID');
    }
    expect(await code(api.importBackup(new File([], 'empty.vendie')))).toBe('IMPORT_INVALID');
    expect(await summary(api)).toEqual(before);
    expect((await api.listCabinets())[0].id).toBe(c.id);
  });

  it('restores the profile exactly as in the backup', async () => {
    const empty = createLocalApi({ dbName: newDb() });
    const noProfile = await empty.exportBackup();
    const api = createLocalApi({ dbName: newDb() });
    await seed(api);
    const withProfile = await api.exportBackup();
    await api.saveProfile('renamed');
    await api.importBackup(vfile(withProfile));
    expect((await api.getProfile())?.nickname).toBe('owner');
    await api.importBackup(vfile(noProfile));
    expect(await api.getProfile()).toBeNull();
    expect(await api.listGoods()).toEqual([]);
  });

  it('a storage failure during import rolls back to the previous data', async () => {
    const api = createLocalApi({ dbName: newDb() });
    await seed(api);
    const before = await summary(api);
    const blob = await api.exportBackup();
    let calls = 0;
    const realPut = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (++calls === 5) throw new DOMException('disk full', 'QuotaExceededError');
      return realPut.apply(this, args as Parameters<typeof realPut>);
    });
    expect(await code(api.importBackup(vfile(blob)))).toBe('STORAGE');
    vi.restoreAllMocks();
    expect(await summary(api)).toEqual(before);
  });
});

describe('local api: hostile .vendie files', () => {
  const okData = { cabinet: null };

  it('rejects unsafe entry names', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const png = pngBytes();
    const base = [
      { name: 'manifest.json', data: enc(manifest('cabinet')) },
      { name: 'data.json', data: enc(okData) },
    ];
    for (const name of [
      '../evil.png',
      'images/../../evil.png',
      '/manifest2.json',
      'C:/evil.png',
      'images\\a.png',
      'images/./a.png',
      'images//a.png',
      'images/a.svg',
      'images/a.png.html',
      'evil.html',
      'images/sub/a.png',
    ]) {
      const zip = rawZip([...base, { name, data: png }]);
      expect(await code(api.openDisplayFile(vfile(zip))), name).toBe('IMPORT_INVALID');
      expect(await code(api.inspectVendieFile(vfile(zip))), name).toBe('IMPORT_INVALID');
    }
    // duplicate names
    const dup = rawZip([...base, { name: 'data.json', data: enc(okData) }]);
    expect(await code(api.openDisplayFile(vfile(dup)))).toBe('IMPORT_INVALID');
  });

  it('rejects oversized or lying sizes before or while inflating', async () => {
    const maker = createLocalApi({ dbName: newDb() });
    const { m } = await machineShop(maker);
    const good = await bytesOf(await maker.exportMachine(m.id));
    const api = createLocalApi({ dbName: newDb() });

    // declared size over the limit: rejected from the central directory alone
    const huge = patchCentralSize(good, 'data.json', 0xfffffff0);
    expect(await code(api.importMachineFile(vfile(huge)))).toBe('IMPORT_INVALID');
    const hugeImage = rawZip([
      { name: 'manifest.json', data: enc(manifest('machine')) },
      { name: 'data.json', data: enc({}) },
      { name: 'images/big.png', data: pngBytes(), declared: LIMITS.uploadMaxBytes + 1 },
    ]);
    expect(await code(api.importMachineFile(vfile(hugeImage)))).toBe('IMPORT_INVALID');

    // a highly compressible entry that claims to be tiny: stopped while inflating
    const padded = await editJson(await maker.exportMachine(m.id), 'data.json', (d) => ({ ...d, pad: ' '.repeat(3_000_000) }));
    const lying = patchCentralSize(await bytesOf(padded), 'data.json', 100);
    expect(await code(api.importMachineFile(vfile(lying)))).toBe('IMPORT_INVALID');

    // the file itself is too big
    const big = { size: 100 * 1024 * 1024 + 1, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as File;
    expect(await code(api.importMachineFile(big))).toBe('FILE_SIZE');
    expect(await api.listMachines()).toEqual([]);
  });

  it('rejects disguised images', async () => {
    const maker = createLocalApi({ dbName: newDb() });
    const { m, asset } = await machineShop(maker);
    const blob = await maker.exportMachine(m.id);
    const api = createLocalApi({ dbName: newDb() });
    const img = `images/${asset.id}.png`;
    for (const fake of [
      enc('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
      enc('<!doctype html><script>alert(1)</script>'),
      enc('GIF89a....'),
    ]) {
      expect(await code(api.importMachineFile(await rezip(blob, (f) => f.set(img, fake))))).toBe('IMPORT_INVALID');
    }
    // png bytes under a .webp name
    const renamed = await rezip(blob, (f) => {
      f.set(`images/${asset.id}.webp`, f.get(img)!);
      f.delete(img);
    });
    expect(await code(api.importMachineFile(renamed))).toBe('IMPORT_INVALID');
    expect(await api.listMachines()).toEqual([]);
  });

  it('rejects the wrong kind, newer versions and broken zips', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { c } = await cabinetWithItem(api);
    const { m } = await machineShop(api);
    const cabinetFile = vfile(await api.exportCabinet(c.id));
    const machineFile = vfile(await api.exportMachine(m.id));
    const backupFile = vfile(await api.exportBackup());
    const machinesBefore = await api.listMachines();

    expect(await code(api.importMachineFile(cabinetFile))).toBe('IMPORT_INVALID');
    expect(await code(api.importMachineFile(backupFile))).toBe('IMPORT_INVALID');
    expect(await code(api.openDisplayFile(machineFile))).toBe('IMPORT_INVALID');
    expect(await code(api.openDisplayFile(backupFile))).toBe('IMPORT_INVALID');
    expect(await code(api.importBackup(machineFile))).toBe('IMPORT_INVALID');
    expect(await code(api.importBackup(cabinetFile))).toBe('IMPORT_INVALID');
    // the manifest says machine but the data is a cabinet
    const mixed = await editJson(await api.exportCabinet(c.id), 'manifest.json', (x) => ({ ...x, kind: 'machine' }));
    expect(await code(api.importMachineFile(mixed))).toBe('IMPORT_INVALID');

    // made by a newer version (may contain entries this version does not know)
    const newer = rawZip([
      { name: 'manifest.json', data: enc(manifest('machine', { formatVersion: 2 })) },
      { name: 'data.json', data: enc({}) },
      { name: 'thumbs/preview.bin', data: new Uint8Array(10) },
    ]);
    expect(await code(api.importMachineFile(vfile(newer)))).toBe('IMPORT_VERSION');
    expect(await code(api.inspectVendieFile(vfile(newer)))).toBe('IMPORT_VERSION');

    const good = await bytesOf(machineFile);
    const broken: Uint8Array[] = [
      new Uint8Array([1, 2, 3]),
      enc('{"format":"vendie"}'),
      good.slice(0, good.length - 10),
      good.slice(0, Math.floor(good.length / 2)),
      (() => {
        const x = good.slice();
        x.fill(0, 30, 200);
        return x;
      })(),
    ];
    for (const b of broken) {
      expect(await code(api.importMachineFile(vfile(b)))).toBe('IMPORT_INVALID');
    }
    expect(await api.listMachines()).toEqual(machinesBefore);
  });
});

/** the 1x1 PNG with another size written into its IHDR header */
function pngWithSize(width: number, height: number): Uint8Array {
  const b = pngBytes();
  const v = new DataView(b.buffer);
  v.setUint32(16, width);
  v.setUint32(20, height);
  return b;
}

describe('local api: image header sizes', () => {
  it('reads sizes from PNG, JPEG and WebP headers', () => {
    expect(imageSize(pngBytes(), 'image/png')).toEqual({ width: 1, height: 1 });
    expect(imageSize(pngWithSize(30000, 20), 'image/png')).toEqual({ width: 30000, height: 20 });
    // SOI, APP0 (16 bytes), SOF0 with height 300, width 400
    const jpeg = Uint8Array.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0x90, 0x03,
      ...new Array(12).fill(0),
    ]);
    expect(imageSize(jpeg, 'image/jpeg')).toEqual({ width: 400, height: 300 });
    expect(imageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, 0, 0, 0, 0]), 'image/jpeg')).toBeNull();
    const riff = (chunk: string, body: number[]) =>
      Uint8Array.from([...enc('RIFF'), 0, 0, 0, 0, ...enc('WEBP'), ...enc(chunk), 0, 0, 0, 0, ...body, ...new Array(16).fill(0)]);
    // VP8X: canvas 1000 x 9000 stored minus one, 24-bit little endian
    expect(imageSize(riff('VP8X', [0, 0, 0, 0, 0xe7, 0x03, 0x00, 0x27, 0x23, 0x00]), 'image/webp')).toEqual({ width: 1000, height: 9000 });
    // VP8L: signature 0x2f, then 14-bit width-1 and height-1 (16 x 8)
    expect(imageSize(riff('VP8L', [0x2f, 0x0f, 0xc0, 0x01, 0x00]), 'image/webp')).toEqual({ width: 16, height: 8 });
    // VP8: frame tag, start code 9d 01 2a, 14-bit width / height (320 x 240)
    expect(imageSize(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0x01, 0xf0, 0x00]), 'image/webp')).toEqual({ width: 320, height: 240 });
    expect(imageSize(riff('ABCD', []), 'image/webp')).toBeNull();
  });

  it('rejects huge pixel sizes before decoding, on upload and on import', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const up = (b: Uint8Array) => api.uploadAsset(new File([b as BlobPart], 'a.png', { type: 'image/png' }));
    expect(await code(up(pngWithSize(30000, 30000)))).toBe('FILE_SIZE');
    expect(await code(up(pngWithSize(8193, 1)))).toBe('FILE_SIZE');
    expect(await code(up(pngWithSize(8000, 8000)))).toBe('FILE_SIZE'); // over the total pixel cap
    expect(await code(up(pngWithSize(0, 10)))).toBe('FILE_SIZE');
    expect((await up(pngWithSize(8192, 1))).mime).toBe('image/png');

    const maker = createLocalApi({ dbName: newDb() });
    const { m, asset } = await machineShop(maker);
    const blob = await maker.exportMachine(m.id);
    const bomb = await rezip(blob, (f) => f.set(`images/${asset.id}.png`, pngWithSize(30000, 30000)));
    const friend = createLocalApi({ dbName: newDb() });
    expect(await code(friend.importMachineFile(bomb))).toBe('IMPORT_INVALID');
    expect(await friend.listMachines()).toEqual([]);
  });
});

describe('local api: hardening', () => {
  it('rejects configs with a "__proto__" key', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const cfg = JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(defaultGoodsConfig('badge', 'b')).slice(1)}`);
    expect(await code(api.createGoods(cfg))).toBe('VALIDATION');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects a second end-of-directory signature after the real one', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const { m } = await machineShop(api);
    const good = await bytesOf(await api.exportMachine(m.id));
    // give the real record a comment that contains another signature (not itself a valid record)
    const fake = new Uint8Array(30);
    new DataView(fake.buffer).setUint32(4, 0x06054b50, true);
    const out = new Uint8Array(good.length + fake.length);
    out.set(good);
    out.set(fake, good.length);
    new DataView(out.buffer).setUint16(good.length - 2, fake.length, true);
    expect(await code(api.importMachineFile(vfile(out)))).toBe('IMPORT_INVALID');
  });

  it('deleting a received machine keeps images that purchase snapshots use', async () => {
    const maker = createLocalApi({ dbName: newDb() });
    const { m } = await machineShop(maker);
    const friend = createLocalApi({ dbName: newDb() });
    const got = await friend.importMachineFile(vfile(await maker.exportMachine(m.id)));
    const [fl] = await friend.listListings(got.id);
    const s = await friend.startSession(got.id, 100);
    await friend.purchase(s.id, { mode: 'fixed', listingId: fl.id }, 'req-keep-0001');
    const imgIds = [...collectAssetIds(fl.goods!.config)];
    // a backup whose purchase lost its image list still has the image in the snapshot config
    const backup = await editJson(await friend.exportBackup(), 'data.json', (d) => ({
      ...d,
      purchases: d.purchases.map((p: any) => ({ ...p, assetIds: [] })),
    }));
    await friend.importBackup(backup);
    await friend.deleteMachine(got.id);
    expect(Object.keys(await friend.resolveAssetUrls(imgIds))).toEqual(imgIds);
  });
});

describe('local api: changes from other tabs', () => {
  it("announces writes as 'data' and restore / clear as 'reset'", async () => {
    const dbName = newDb();
    const seen: string[] = [];
    const tabA = createLocalApi({ dbName });
    createLocalApi({ dbName, onExternalChange: (k) => seen.push(k) });
    const wait = (n: number) => vi.waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(n));

    await tabA.createGoods(defaultGoodsConfig('badge', 'b'));
    await wait(1);
    expect(seen).toEqual(['data']);
    await tabA.listGoods(); // reads are not announced
    const backup = await tabA.exportBackup(); // lastBackupAt write
    await wait(2);
    await tabA.clearAllData();
    await wait(3);
    await tabA.importBackup(vfile(backup));
    await wait(4);
    expect(seen).toEqual(['data', 'data', 'reset', 'reset']);
  });

  it('does not notify the tab that made the change', async () => {
    const seen: string[] = [];
    const api = createLocalApi({ dbName: newDb(), onExternalChange: (k) => seen.push(k) });
    await api.createGoods(defaultGoodsConfig('badge', 'b'));
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual([]);
  });
});

describe('local api: other tabs', () => {
  it('reports a newer schema opened by another tab', async () => {
    const dbName = newDb();
    let notified = 0;
    const api = createLocalApi({ dbName, onVersionChange: () => notified++ });
    const g = await api.createGoods(defaultGoodsConfig('badge', 'b'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // a newer release in another tab upgrades the same database
    const newer = new Dexie(dbName);
    newer.version(2).stores({ goods: 'id, origin, type' });
    await newer.open();
    expect(notified).toBe(1);
    newer.close();
    // the connection was closed for the upgrade; the next call reopens it
    expect((await api.listGoods()).map((x) => x.id)).toEqual([g.id]);
  });
});

describe('local api: storage errors', () => {
  it('maps QuotaExceededError to STORAGE and writes nothing', async () => {
    const api = createLocalApi({ dbName: newDb() });
    await api.listGoods(); // open the database first
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    expect(await code(api.createGoods(defaultGoodsConfig('badge', 'b')))).toBe('STORAGE');
    expect(await code(api.uploadAsset(pngFile()))).toBe('STORAGE');
    vi.restoreAllMocks();
    expect(await api.listGoods()).toEqual([]);
    expect(await api.listAssets()).toEqual([]);
  });

  it('maps a quota abort at commit time to STORAGE', async () => {
    const api = createLocalApi({ dbName: newDb() });
    await api.listGoods();
    const realPut = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      const r = realPut.apply(this, args as Parameters<typeof realPut>);
      const t = this.transaction;
      // simulate the browser aborting the transaction because the disk is full
      Object.defineProperty(t, 'error', { value: new DOMException('quota', 'QuotaExceededError'), configurable: true });
      t.abort();
      return r;
    });
    expect(await code(api.createGoods(defaultGoodsConfig('badge', 'b')))).toBe('STORAGE');
    vi.restoreAllMocks();
    expect(await api.listGoods()).toEqual([]);
  });

  it('IndexedDB unavailable -> STORAGE', async () => {
    const original = globalThis.indexedDB;
    try {
      Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true, writable: true });
      const api = createLocalApi({ dbName: newDb() });
      expect(await code(api.listGoods())).toBe('STORAGE');
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', { value: original, configurable: true, writable: true });
    }
  });

  it('getStorageInfo falls back to null/false without navigator.storage', async () => {
    const api = createLocalApi({ dbName: newDb() });
    const info = await api.getStorageInfo();
    expect(info).toHaveProperty('persisted');
    expect(typeof info.persisted).toBe('boolean');
    expect(info.lastBackupAt).toBeNull();
  });
});
