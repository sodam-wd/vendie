import {
  HttpError,
  RATE,
  generateRecoveryCode,
  normalizeNickname,
  normalizeRecoveryCode,
  sha256Hex,
  validNickname,
  validPassword,
} from '../_shared/core.ts';
import { admin, ip, rateLimit, recordFailure, revokeAllSessions, serve, signIn } from '../_shared/server.ts';

serve(async (body, req) => {
  const { nickname, recoveryCode, newPassword } = body;
  if (!validPassword(newPassword)) throw new HttpError('PASSWORD_INVALID');
  const code = normalizeRecoveryCode(recoveryCode);
  if (!validNickname(nickname) || !code) throw new HttpError('RECOVERY_INVALID');
  const norm = normalizeNickname(nickname);
  const addr = ip(req.headers);
  if (!(await rateLimit(RATE.recoverFail, false, addr, norm))) throw new HttpError('RATE_LIMITED');

  const a = admin();
  const next = generateRecoveryCode();
  // atomic: marks the code used and stores the next one in one statement block
  const { data: c, error } = await a.rpc('svc_consume_recovery', {
    p_norm: norm,
    p_hash: await sha256Hex(code),
    p_new_hash: await sha256Hex(normalizeRecoveryCode(next)!),
  });
  if (error) throw error;
  if (!c) {
    await recordFailure(RATE.recoverFail, addr, norm);
    throw new HttpError('RECOVERY_INVALID');
  }

  const { error: uErr } = await a.auth.admin.updateUserById(c.userId, { password: newPassword });
  if (uErr) {
    await a.rpc('svc_restore_recovery', { p_used: c.usedId, p_new: c.newId });
    if ((uErr as { code?: string }).code === 'weak_password') throw new HttpError('PASSWORD_INVALID');
    throw new Error('password update failed');
  }
  // revoke every existing session; a fresh sign-in yields a JWT for admin.signOut(global)
  const s = await signIn(c.email, newPassword);
  await revokeAllSessions(c.userId, s?.access_token);
  return { recoveryCode: next };
});
