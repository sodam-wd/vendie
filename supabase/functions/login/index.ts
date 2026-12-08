import { HttpError, RATE, normalizeNickname, validNickname } from '../_shared/core.ts';
import { ALIAS_DOMAIN, admin, ip, rateLimit, recordFailure, serve, signIn } from '../_shared/server.ts';

serve(async (body, req) => {
  const { nickname, password } = body;
  if (!validNickname(nickname) || typeof password !== 'string' || password.length > 72) {
    throw new HttpError('INVALID_CREDENTIALS');
  }
  const norm = normalizeNickname(nickname);
  const addr = ip(req.headers);
  if (!(await rateLimit(RATE.loginFail, false, addr, norm))) throw new HttpError('RATE_LIMITED');

  const { data: alias, error } = await admin().rpc('svc_get_alias', { p_norm: norm });
  if (error) throw error;
  // unknown nicknames still perform a sign-in attempt so timing does not reveal existence
  const session = await signIn(alias?.email ?? `nobody@${ALIAS_DOMAIN}`, password);
  if (!alias || !session) {
    await recordFailure(RATE.loginFail, addr, norm);
    throw new HttpError('INVALID_CREDENTIALS');
  }
  return { session, profile: alias.profile };
});
