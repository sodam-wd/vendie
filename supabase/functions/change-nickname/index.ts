import { HttpError, dbCode, displayNickname, normalizeNickname, validNickname } from '../_shared/core.ts';
import { admin, reauth, requireUser, serve } from '../_shared/server.ts';

serve(async (body, req) => {
  const { userId } = await requireUser(req);
  const { newNickname, currentPassword } = body;
  await reauth(userId, currentPassword);
  if (!validNickname(newNickname)) throw new HttpError('NICKNAME_INVALID');
  const { data, error } = await admin().rpc('svc_change_nickname', {
    p_user: userId,
    p_nickname: displayNickname(newNickname),
    p_norm: normalizeNickname(newNickname),
  });
  if (error) {
    const c = dbCode(error);
    if (c) throw new HttpError(c);
    throw error;
  }
  return { profile: data };
});
