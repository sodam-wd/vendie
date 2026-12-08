import { admin, reauth, requireUser, revokeAllSessions, serve } from '../_shared/server.ts';

serve(async (body, req) => {
  const { userId, jwt } = await requireUser(req);
  await reauth(userId, body.currentPassword);
  const a = admin();

  // 1) storage objects nobody else's purchase references
  const { data: paths, error: pErr } = await a.rpc('svc_deletable_asset_paths', { p_user: userId });
  if (pErr) throw pErr;
  const list = (paths ?? []) as string[];
  for (let i = 0; i < list.length; i += 100) {
    const { error } = await a.storage.from('assets').remove(list.slice(i, i + 100));
    if (error) throw new Error('storage cleanup failed');
  }
  // 2) all public data (profile cascade); referenced assets stay for other buyers' snapshots
  const { error: dErr } = await a.rpc('svc_delete_account_data', { p_user: userId });
  if (dErr) throw dErr;
  // 3) auth user; if deletion is refused, lock the account permanently instead
  await revokeAllSessions(userId, jwt);
  const { error: uErr } = await a.auth.admin.deleteUser(userId);
  if (uErr) {
    const pw = crypto.randomUUID() + crypto.randomUUID();
    await a.auth.admin.updateUserById(userId, { password: pw, ban_duration: '876000h' });
    console.error('deleteUser refused; account banned and data removed');
  }
  return { ok: true };
});
