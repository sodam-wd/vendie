import { HttpError, RATE, normalizeNickname, validNickname } from '../_shared/core.ts';
import { admin, ip, rateLimit, serve } from '../_shared/server.ts';

serve(async (body, req) => {
  if (!(await rateLimit(RATE.nicknameCheck, true, ip(req.headers)))) throw new HttpError('RATE_LIMITED');
  if (!validNickname(body.nickname)) throw new HttpError('NICKNAME_INVALID');
  const { data, error } = await admin().rpc('svc_nickname_available', { p_norm: normalizeNickname(body.nickname) });
  if (error) throw error;
  return { available: data === true };
});
