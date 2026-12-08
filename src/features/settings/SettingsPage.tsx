import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { validateNickname, validatePassword, type Session } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk, useSession } from '../api/queries';
import { useT } from '../i18n';
import { Button, Card, InlineError, Page, Segmented, TextField, Toggle } from '../common/ui';
import { useSettings, type Lang } from './store';

export function SettingsPage() {
  const t = useT();
  const lang = useSettings((s) => s.lang);
  const setLang = useSettings((s) => s.setLang);
  const sound = useSettings((s) => s.sound);
  const setSound = useSettings((s) => s.setSound);
  const { data: session } = useSession();
  return (
    <Page title={t('settings.title')}>
      <div className="flex flex-col gap-4">
        <Card as="section" className="flex flex-col gap-4">
          <Segmented<Lang>
            label={t('settings.language')}
            value={lang}
            options={[
              { value: 'ko', label: '한국어' },
              { value: 'en', label: 'English' },
            ]}
            onChange={setLang}
          />
          <Toggle label={t('settings.sound')} description={t('settings.sound.desc')} checked={sound} onChange={setSound} />
        </Card>
        {session && <AccountSection session={session} />}
        <Card as="section">
          <h2 className="mb-1 font-display text-lg text-cocoa">{t('settings.data')}</h2>
          <p className="text-sm">{t('settings.data.body')}</p>
        </Card>
      </div>
    </Page>
  );
}

function AccountSection({ session }: { session: Session }) {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [nick, setNick] = useState('');
  const [nickPw, setNickPw] = useState('');
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [delPw, setDelPw] = useState('');
  const [delWord, setDelWord] = useState('');

  const changeNick = useMutation({
    mutationFn: () => api.changeNickname(nick, nickPw),
    onSuccess: (profile) => {
      qc.setQueryData<Session | null>(qk.session, (s) => (s ? { ...s, user: profile } : s));
      setNick('');
      setNickPw('');
    },
  });
  const changePw = useMutation({
    mutationFn: () => api.changePassword(curPw, newPw),
    onSuccess: () => {
      setCurPw('');
      setNewPw('');
    },
  });
  const del = useMutation({
    mutationFn: () => api.deleteAccount(delPw),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(qk.session, null);
      navigate('/room');
    },
  });

  const nickValid = validateNickname(nick) === 'ok';
  return (
    <Card as="section" className="flex flex-col gap-5">
      <h2 className="font-display text-xl text-cocoa">
        {t('settings.account')} · {session.user.nickname}
      </h2>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (nickValid && nickPw) changeNick.mutate();
        }}
      >
        <h3 className="font-semibold">{t('settings.changeNickname')}</h3>
        <TextField label={t('settings.newNickname')} value={nick} maxLength={30} onChange={(e) => setNick(e.target.value)} error={nick && !nickValid ? t('error.NICKNAME_INVALID') : undefined} hint={t('auth.nickname.hint')} />
        <TextField label={t('settings.currentPassword')} type="password" autoComplete="current-password" value={nickPw} onChange={(e) => setNickPw(e.target.value)} />
        <InlineError error={changeNick.error} />
        {changeNick.isSuccess && <p role="status" className="text-sm">✓ {t('settings.done')}</p>}
        <Button type="submit" disabled={!nickValid || !nickPw || changeNick.isPending}>
          {t('settings.changeNickname')}
        </Button>
      </form>

      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (curPw && validatePassword(newPw)) changePw.mutate();
        }}
      >
        <h3 className="font-semibold">{t('settings.changePassword')}</h3>
        <TextField label={t('settings.currentPassword')} type="password" autoComplete="current-password" value={curPw} onChange={(e) => setCurPw(e.target.value)} />
        <TextField
          label={t('settings.newPassword')}
          type="password"
          autoComplete="new-password"
          value={newPw}
          onChange={(e) => setNewPw(e.target.value)}
          hint={t('auth.password.hint')}
          error={newPw && !validatePassword(newPw) ? t('error.PASSWORD_INVALID') : undefined}
        />
        <InlineError error={changePw.error} />
        {changePw.isSuccess && <p role="status" className="text-sm">✓ {t('settings.done')}</p>}
        <Button type="submit" disabled={!curPw || !validatePassword(newPw) || changePw.isPending}>
          {t('settings.changePassword')}
        </Button>
      </form>

      <form
        className="flex flex-col gap-2 rounded-xl border-2 border-red-800/40 bg-red-50 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (delPw && delWord === t('settings.deleteWord')) del.mutate();
        }}
      >
        <h3 className="font-semibold text-red-900">{t('settings.deleteAccount')}</h3>
        <p className="text-sm text-red-900">{t('settings.deleteWarn')}</p>
        <TextField label={t('settings.currentPassword')} type="password" autoComplete="current-password" value={delPw} onChange={(e) => setDelPw(e.target.value)} />
        <TextField label={t('settings.deleteConfirmLabel')} value={delWord} onChange={(e) => setDelWord(e.target.value)} />
        <InlineError error={del.error} />
        <Button type="submit" variant="danger" disabled={!delPw || delWord !== t('settings.deleteWord') || del.isPending}>
          {t('settings.deleteAccount')}
        </Button>
      </form>
    </Card>
  );
}
