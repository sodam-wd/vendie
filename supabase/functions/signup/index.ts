import {
  HttpError,
  RATE,
  aliasEmail,
  displayNickname,
  generateRecoveryCode,
  normalizeNickname,
  normalizeRecoveryCode,
  sha256Hex,
  validNickname,
  validPassword,
} from '../_shared/core.ts';
import { ALIAS_DOMAIN, admin, ip, rateLimit, serve, signIn } from '../_shared/server.ts';

serve(async (body, req) => {
  const { nickname, password } = body;
  if (!(await rateLimit(RATE.signup, true, ip(req.headers)))) throw new HttpError('RATE_LIMITED');
  if (!validNickname(nickname)) throw new HttpError('NICKNAME_INVALID');
  if (!validPassword(password)) throw new HttpError('PASSWORD_INVALID');

  const norm = normalizeNickname(nickname);
  const a = admin();
  // DB-level reservation: concurrent signups for the same nickname cannot both pass
  const { data: reserved, error: rErr } = await a.rpc('svc_reserve_nickname', { p_norm: norm });
  if (rErr) throw rErr;
  if (!reserved) throw new HttpError('NICKNAME_TAKEN');

  let userId: string | null = null;
  try {
    const email = aliasEmail(ALIAS_DOMAIN);
    const { data: created, error: cErr } = await a.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { vendie: true },
    });
    if (cErr || !created.user) {
      if (cErr && (cErr as { code?: string }).code === 'weak_password') throw new HttpError('PASSWORD_INVALID');
      throw new Error('createUser failed');
    }
    userId = created.user.id;

    const recoveryCode = generateRecoveryCode();
    const { data: profile, error: pErr } = await a.rpc('svc_complete_signup', {
      p_user: userId,
      p_nickname: displayNickname(nickname),
      p_norm: norm,
      p_email: email,
      p_code_hash: await sha256Hex(normalizeRecoveryCode(recoveryCode)!),
    });
    if (pErr) {
      if (pErr.code === '23505') throw new HttpError('NICKNAME_TAKEN');
      throw pErr;
    }
    const session = await signIn(email, password);
    if (!session) throw new Error('sign-in after signup failed');
    return { session, profile, recoveryCode };
  } catch (e) {
    // compensation: remove the half-created account and free the nickname
    if (userId) await a.auth.admin.deleteUser(userId).catch(() => {});
    await a.rpc('svc_release_nickname', { p_norm: norm });
    throw e;
  }
});
