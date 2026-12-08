import { HttpError, validPassword } from '../_shared/core.ts';
import { admin, reauth, requireUser, revokeAllSessions, serve, signIn } from '../_shared/server.ts';

serve(async (body, req) => {
  const { userId, jwt } = await requireUser(req);
  const { currentPassword, newPassword } = body;
  const alias = await reauth(userId, currentPassword);
  if (!validPassword(newPassword)) throw new HttpError('PASSWORD_INVALID');
  const { error } = await admin().auth.admin.updateUserById(userId, { password: newPassword });
  if (error) {
    if ((error as { code?: string }).code === 'weak_password') throw new HttpError('PASSWORD_INVALID');
    throw new Error('password update failed');
  }
  // all other devices are signed out; the caller gets a fresh session
  await revokeAllSessions(userId, jwt);
  const session = await signIn(alias.email, newPassword);
  if (!session) throw new Error('sign-in after password change failed');
  return { session };
});
