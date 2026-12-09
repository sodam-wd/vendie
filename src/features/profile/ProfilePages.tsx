import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LIBRARY, LIMITS, libraryUrl, validateNickname, type Profile } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk, useProfile } from '../api/queries';
import { useT } from '../i18n';
import { Button, ErrorState, InlineError, Loading, Page, TextField } from '../common/ui';

/** Validation message key for a nickname, or undefined when valid / still empty. */
function nicknameError(t: ReturnType<typeof useT>, value: string): string | undefined {
  if (!value.trim()) return undefined;
  const r = validateNickname(value);
  if (r === 'length') return t('profile.nickname.length', { min: LIMITS.nicknameMin, max: LIMITS.nicknameMax });
  if (r === 'chars') return t('profile.nickname.chars');
  return undefined;
}

/** Nickname form shared by first-visit setup and settings. */
export function NicknameForm({
  initial = '',
  submitLabel,
  onSaved,
}: {
  initial?: string;
  submitLabel: string;
  onSaved?: (p: Profile) => void;
}) {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const [nick, setNick] = useState(initial);
  const save = useMutation({
    mutationFn: () => api.saveProfile(nick.normalize('NFKC').trim()),
    onSuccess: (p) => {
      qc.setQueryData(qk.profile, p);
      // creator names shown on my own machines follow the profile
      void qc.invalidateQueries({ queryKey: qk.machines });
      onSaved?.(p);
    },
  });
  const err = nicknameError(t, nick);
  const valid = validateNickname(nick) === 'ok';
  const unchanged = nick.normalize('NFKC').trim() === initial;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !unchanged) save.mutate();
      }}
    >
      <TextField
        label={t('profile.nickname')}
        value={nick}
        maxLength={30}
        autoComplete="nickname"
        onChange={(e) => {
          setNick(e.target.value);
          if (save.isSuccess || save.isError) save.reset();
        }}
        error={err}
        hint={t('profile.nickname.hint')}
      />
      <InlineError error={save.error} />
      {save.isSuccess && initial !== '' && (
        <p role="status" className="text-sm">
          ✓ {t('profile.saved')}
        </p>
      )}
      <div>
        <Button type="submit" variant="primary" disabled={!valid || unchanged || save.isPending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** First visit: pick a nickname (no password). Stored only in this browser. */
export function ProfileSetupPage() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <Page title={t('profile.setup.title')}>
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 text-center">
        <img src={libraryUrl('logo-full.png')} alt="Vendie — Make, Pick, Collect" className="h-32 object-contain" />
        <div className="flex flex-wrap justify-center gap-3">
          {LIBRARY.characters.map((c) => (
            <img key={c} src={libraryUrl(c)} alt="" className="h-16 w-16 object-contain" />
          ))}
        </div>
        <p className="text-cocoa">{t('profile.setup.body')}</p>
        <div className="w-full rounded-diary border-2 border-cocoa/20 bg-white/80 p-4 text-left">
          <NicknameForm submitLabel={t('profile.setup.submit')} onSaved={() => navigate('/room', { replace: true })} />
        </div>
        <p className="text-sm text-cocoa">{t('profile.setup.local')}</p>
      </div>
    </Page>
  );
}

/** Shows the nickname setup until a profile exists. */
export function ProfileGate({ children }: { children: ReactNode }) {
  const profile = useProfile();
  if (profile.isPending) return <Loading />;
  if (profile.error) return <ErrorState error={profile.error} onRetry={() => profile.refetch()} />;
  if (!profile.data) return <ProfileSetupPage />;
  return <>{children}</>;
}
