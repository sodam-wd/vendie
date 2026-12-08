import { HttpError, RATE, collectAssetIds, dbCode, pick, validShareToken } from '../_shared/core.ts';
import { admin, ip, rateLimit, serve } from '../_shared/server.ts';

const TTL_SECONDS = 3600;

async function sign(assetPaths: Record<string, string>): Promise<Record<string, string>> {
  const ids = Object.keys(assetPaths);
  if (ids.length === 0) return {};
  const paths = ids.map((id) => assetPaths[id]);
  const { data, error } = await admin().storage.from('assets').createSignedUrls(paths, TTL_SECONDS);
  if (error || !data) throw new Error('signing failed');
  const byPath = new Map(data.filter((d) => d.signedUrl && !d.error).map((d) => [d.path, d.signedUrl]));
  const out: Record<string, string> = {};
  for (const id of ids) {
    const u = byPath.get(assetPaths[id]);
    if (u) out[id] = u;
  }
  return out;
}

// deno-lint-ignore no-explicit-any
type Json = any;

function withSnapshotUrls(cabinet: Json, urls: Record<string, string>) {
  for (const pl of cabinet.placements ?? []) {
    const snap = pl.purchase.goodsSnapshot;
    snap.imageUrls = pick(urls, collectAssetIds(snap.config));
  }
  return cabinet;
}

serve(async (body, req) => {
  if (!(await rateLimit(RATE.shared, true, ip(req.headers)))) throw new HttpError('RATE_LIMITED');
  const { kind, token } = body;
  if (!validShareToken(token) || !['machine', 'cabinet', 'room'].includes(kind as string)) {
    throw new HttpError('NOT_FOUND');
  }
  const a = admin();
  const { data, error } =
    kind === 'machine'
      ? await a.rpc('svc_shared_machine', { p_token: token })
      : await a.rpc('svc_shared_display', { p_kind: kind, p_token: token });
  if (error) {
    const c = dbCode(error);
    if (c === 'NOT_FOUND' || c === 'LINK_DISABLED') throw new HttpError(c);
    throw error;
  }
  const d = data as Json;
  const imageUrls = await sign(d.assetPaths ?? {});
  delete d.assetPaths;

  if (kind === 'machine') {
    for (const l of d.listings) {
      l.goods.imageUrls = pick(imageUrls, l.goods.assetIds ?? []);
      delete l.goods.assetIds;
    }
    return { ...d, imageUrls };
  }
  if (d.cabinet) withSnapshotUrls(d.cabinet, imageUrls);
  for (const c of d.cabinets ?? []) withSnapshotUrls(c, imageUrls);
  return { ...d, imageUrls };
});
