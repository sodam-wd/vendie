import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, validateNickname, validatePassword } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';
import { useT } from '../i18n';
import { Button, Card, InlineError, TextField, cx } from '../common/ui';
import { errorKey } from '../common/errors';

function safeNext(next: string | null): string {
  // only allow in-app hash paths
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/room';
}

function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-md flex-col gap-4 px-3 py-8" aria-labelledby="page-title">
      <img src={`${import.meta.env.BASE_URL}assets/logo-full.png`} alt="Vendie — Make, Pick, Collect" className="mx-auto h-28 object-contain" />
      <Card>
        <h1 id="page-title" tabIndex={-1} className="mb-4 font-display text-2xl text-cocoa">
          {title}
        </h1>
        {children}
      </Card>
    </section>
  );
}

function nicknameError(t: ReturnType<typeof useT>, nickname: string): string | undefined {
  if (!nickname) return undefined;
  return validateNickname(nickname) === 'ok' ? undefined : t('error.NICKNAME_INVALID');
}

export function LoginPage() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const m = useMutation({
    mutationFn: () => api.login(nickname, password, remember),
    onSuccess: (session) => {
      qc.setQueryData(qk.session, session);
      navigate(safeNext(params.get('next')));
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!nickname || !password) return;
    m.mutate();
  };
  return (
    <AuthShell title={t('auth.login.title')}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <TextField label={t('auth.nickname')} value={nickname} onChange={(e) => setNickname(e.target.value)} autoComplete="username" required />
        <TextField label={t('auth.password')} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-5 w-5 accent-cocoa" />
          {t('auth.remember')}
        </label>
        <InlineError error={m.error} />
        <Button type="submit" variant="primary" disabled={m.isPending || !nickname || !password}>
          {m.isPending ? t('common.loading') : t('auth.submitLogin')}
        </Button>
      </form>
      <div className="mt-4 flex flex-col gap-2 text-sm">
        <Link className="underline" to="/signup">
          {t('auth.toSignup')}
        </Link>
        <Link className="underline" to="/recover">
          {t('auth.toRecover')}
        </Link>
      </div>
      <p className="mt-3 text-xs text-cocoa">{t('auth.noPersonal')}</p>
    </AuthShell>
  );
}

export function RecoveryCodeNotice({ code, onDone, doneLabel }: { code: string; onDone: () => void; doneLabel: string }) {
  const t = useT();
  const [ack, setAck] = useState(false);
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <h2 className="font-display text-xl text-cocoa">{t('auth.recovery.title')}</h2>
      <p className="text-sm">{t('auth.recovery.body')}</p>
      <p data-testid="recovery-code" className="select-all break-all rounded-xl border-2 border-dashed border-cocoa bg-butter/50 p-3 text-center font-mono text-lg tracking-wider">
        {code}
      </p>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="h-5 w-5 accent-cocoa" />
        {t('auth.recovery.ack')}
      </label>
      <Button variant="primary" disabled={!ack} onClick={onDone}>
        {doneLabel}
      </Button>
    </div>
  );
}

export function SignupPage() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [nickname, setNickname] = useState('');
  const [checked, setChecked] = useState<{ nickname: string; available: boolean } | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [remember, setRemember] = useState(true);
  const [touched, setTouched] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null);

  const check = useMutation({
    mutationFn: (n: string) => api.checkNickname(n),
    onSuccess: (r, n) => setChecked({ nickname: n, available: r.available }),
  });
  const signup = useMutation({
    mutationFn: () => api.signup(nickname, password, remember),
    onSuccess: (r) => {
      // keep the session in a pending state until the user acknowledges the code
      setRecovery(r.recoveryCode);
      qc.setQueryData(qk.session, r.session);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'NICKNAME_TAKEN') setChecked({ nickname, available: false });
    },
  });

  if (recovery)
    return (
      <AuthShell title={t('auth.signup.title')}>
        <RecoveryCodeNotice code={recovery} doneLabel={t('auth.recovery.continue')} onDone={() => navigate('/room')} />
      </AuthShell>
    );

  const nickErr = nicknameError(t, nickname);
  const isChecked = checked?.nickname === nickname;
  const pwErr = touched && password && !validatePassword(password) ? t('error.PASSWORD_INVALID') : undefined;
  const confirmErr = touched && confirm && confirm !== password ? t('auth.passwordMismatch') : undefined;
  const canSubmit =
    !nickErr && isChecked && checked?.available && validatePassword(password) && confirm === password && !signup.isPending;

  let nickStatus: string | undefined;
  if (isChecked) nickStatus = checked!.available ? t('auth.available') : undefined;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (canSubmit) signup.mutate();
  };

  return (
    <AuthShell title={t('auth.signup.title')}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <TextField
              label={t('auth.nickname')}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              autoComplete="username"
              maxLength={30}
              hint={t('auth.nickname.hint')}
              error={nickErr ?? (isChecked && !checked!.available ? t('error.NICKNAME_TAKEN') : undefined)}
              required
            />
          </div>
          <Button
            className="mb-5"
            onClick={() => check.mutate(nickname)}
            disabled={!nickname || !!nickErr || check.isPending}
          >
            {check.isPending ? t('auth.checking') : t('auth.check')}
          </Button>
        </div>
        <p role="status" aria-live="polite" className={cx('text-sm font-semibold', nickStatus ? 'text-emerald-800' : 'sr-only')}>
          {nickStatus && <span aria-hidden>✓ </span>}
          {nickStatus}
        </p>
        {check.error && <InlineError error={check.error} />}
        <TextField
          label={t('auth.password')}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onBlur={() => setTouched(true)}
          autoComplete="new-password"
          hint={t('auth.password.hint')}
          error={pwErr}
          required
        />
        <TextField
          label={t('auth.passwordConfirm')}
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          onBlur={() => setTouched(true)}
          autoComplete="new-password"
          error={confirmErr}
          required
        />
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-5 w-5 accent-cocoa" />
          {t('auth.remember')}
        </label>
        {touched && !isChecked && !nickErr && nickname && (
          <p role="alert" className="text-sm font-semibold text-red-800">
            {t('auth.checkFirst')}
          </p>
        )}
        {signup.error && (
          <p role="alert" className="text-sm font-semibold text-red-800">
            {t(errorKey(signup.error))}
          </p>
        )}
        <Button type="submit" variant="primary" disabled={signup.isPending}>
          {signup.isPending ? t('common.loading') : t('auth.submitSignup')}
        </Button>
      </form>
      <div className="mt-4 text-sm">
        <Link className="underline" to="/login">
          {t('auth.toLogin')}
        </Link>
      </div>
      <p className="mt-3 text-xs text-cocoa">{t('auth.noPersonal')}</p>
    </AuthShell>
  );
}

export function RecoverPage() {
  const t = useT();
  const api = useApi();
  const navigate = useNavigate();
  const [nickname, setNickname] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [newCode, setNewCode] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api.recover(nickname, code.trim(), password),
    onSuccess: (r) => setNewCode(r.recoveryCode),
  });
  if (newCode)
    return (
      <AuthShell title={t('auth.recover.title')}>
        <p className="mb-3 text-sm" role="status">
          {t('auth.recover.done')}
        </p>
        <RecoveryCodeNotice code={newCode} doneLabel={t('nav.login')} onDone={() => navigate('/login')} />
      </AuthShell>
    );
  const pwErr = password && !validatePassword(password) ? t('error.PASSWORD_INVALID') : undefined;
  return (
    <AuthShell title={t('auth.recover.title')}>
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (nickname && code && validatePassword(password)) m.mutate();
        }}
      >
        <TextField label={t('auth.nickname')} value={nickname} onChange={(e) => setNickname(e.target.value)} autoComplete="username" required />
        <TextField label={t('auth.recover.code')} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required />
        <TextField
          label={t('auth.recover.newPassword')}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          hint={t('auth.password.hint')}
          error={pwErr}
          required
        />
        <InlineError error={m.error} />
        <Button type="submit" variant="primary" disabled={m.isPending || !nickname || !code || !validatePassword(password)}>
          {t('auth.recover.submit')}
        </Button>
      </form>
      <div className="mt-4 text-sm">
        <Link className="underline" to="/login">
          {t('auth.toLogin')}
        </Link>
      </div>
    </AuthShell>
  );
}
