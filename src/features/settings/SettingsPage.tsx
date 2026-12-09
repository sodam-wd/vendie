import { useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '../api/ApiContext';
import { qk, useProfile } from '../api/queries';
import { NicknameForm } from '../profile/ProfilePages';
import { formatDate } from '../shared/ImportPage';
import { useT } from '../i18n';
import { DownloadButton, today } from '../common/files';
import { Button, Card, InlineError, Page, Segmented, TextField, Toggle } from '../common/ui';
import { useSettings, type Lang } from './store';

export function SettingsPage() {
  const t = useT();
  const lang = useSettings((s) => s.lang);
  const setLang = useSettings((s) => s.setLang);
  const sound = useSettings((s) => s.sound);
  const setSound = useSettings((s) => s.setSound);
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
        <ProfileSection />
        <MyDataSection />
      </div>
    </Page>
  );
}

function ProfileSection() {
  const t = useT();
  const profile = useProfile();
  const id = useId();
  if (!profile.data) return null;
  return (
    <Card as="section" aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="font-display text-xl text-cocoa">
        {t('profile.title')}
      </h2>
      <NicknameForm initial={profile.data.nickname} submitLabel={t('profile.change')} />
    </Card>
  );
}

const BACKUP_REMIND_DAYS = 7;

/** True when there was never a backup, or the last one is older than a week. */
export function backupIsDue(lastBackupAt: string | null, now = Date.now()): boolean {
  if (!lastBackupAt) return true;
  const at = new Date(lastBackupAt).getTime();
  return Number.isNaN(at) || now - at > BACKUP_REMIND_DAYS * 24 * 60 * 60 * 1000;
}

/** Human-readable byte size (KB/MB/GB). */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

function MyDataSection() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const headingId = useId();
  const info = useQuery({ queryKey: qk.storageInfo, queryFn: () => api.getStorageInfo() });
  const fileRef = useRef<HTMLInputElement>(null);
  const fileId = useId();
  const [pending, setPending] = useState<File | null>(null);
  const [imported, setImported] = useState(false);
  const [clearWord, setClearWord] = useState('');
  const [clearOpen, setClearOpen] = useState(false);
  const [cleared, setCleared] = useState(false);

  const afterReplace = async () => {
    // every cached list is stale after a restore or wipe. The profile is
    // refetched in place (not reset) so this page stays mounted until the
    // new profile arrives; a wipe then shows the nickname setup.
    await qc.resetQueries({ predicate: (q) => q.queryKey[0] !== qk.profile[0] });
    await qc.invalidateQueries({ queryKey: qk.profile });
  };
  const restore = useMutation({
    mutationFn: (file: File) => api.importBackup(file),
    onSuccess: async () => {
      setPending(null);
      setImported(true);
      await afterReplace();
    },
  });
  const wipe = useMutation({
    mutationFn: () => api.clearAllData(),
    onSuccess: async () => {
      setClearOpen(false);
      setClearWord('');
      setCleared(true);
      await afterReplace();
    },
  });

  const lang = useSettings((s) => s.lang);
  const usage = info.data?.usage;
  const lastBackupAt = info.data?.lastBackupAt ?? null;
  const quota = info.data?.quota;
  const clearWordOk = clearWord.trim() === t('settings.clearWord');

  return (
    <Card as="section" aria-labelledby={headingId} className="flex flex-col gap-5">
      <div>
        <h2 id={headingId} className="mb-1 font-display text-xl text-cocoa">
          {t('settings.data')}
        </h2>
        <p className="text-sm">{t('settings.data.body')}</p>
        <p className="mt-1 text-sm font-semibold text-red-900">{t('settings.data.warn')}</p>
      </div>

      <div className="flex flex-col gap-1">
        <h3 className="font-semibold">{t('settings.usage')}</h3>
        <p className="text-sm" data-testid="storage-usage">
          {info.isPending
            ? t('common.loading')
            : usage != null && quota != null
              ? t('settings.usage.value', { used: formatBytes(usage), quota: formatBytes(quota) })
              : usage != null
                ? formatBytes(usage)
                : t('settings.usage.unknown')}
        </p>
        {info.data && (
          <p className="text-xs text-cocoa">{info.data.persisted ? t('settings.persisted.on') : t('settings.persisted.off')}</p>
        )}
        <InlineError error={info.error} />
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-semibold">{t('settings.backup')}</h3>
        <p className="text-sm">{t('settings.backup.desc')}</p>
        {info.data && (
          <p className="text-sm" data-testid="last-backup">
            {lastBackupAt ? t('settings.backup.last', { date: formatDate(lastBackupAt, lang) }) : t('settings.backup.never')}
          </p>
        )}
        {info.data && backupIsDue(lastBackupAt) && (
          <p role="note" className="rounded-xl border-2 border-cocoa/30 bg-butter/60 p-3 text-sm">
            <span aria-hidden>▲ </span>
            {t('settings.backup.remind', { days: BACKUP_REMIND_DAYS })}
          </p>
        )}
        <div>
          <DownloadButton
            variant="primary"
            label={t('settings.backup.export')}
            make={async () => {
              const blob = await api.exportBackup();
              void qc.invalidateQueries({ queryKey: qk.storageInfo });
              return blob;
            }}
            filename={() => `vendie-backup-${today()}.vendie`}
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-semibold">{t('settings.restore')}</h3>
        <p className="text-sm">{t('settings.restore.desc')}</p>
        <label htmlFor={fileId} className="sr-only">
          {t('settings.restore.choose')}
        </label>
        <input
          id={fileId}
          ref={fileRef}
          type="file"
          accept=".vendie,application/zip"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) {
              setPending(f);
              setImported(false);
              restore.reset();
            }
            e.target.value = '';
          }}
        />
        {!pending ? (
          <div>
            <Button onClick={() => fileRef.current?.click()} disabled={restore.isPending}>
              {t('settings.restore.choose')}
            </Button>
          </div>
        ) : (
          <div role="group" aria-label={t('settings.restore')} className="flex flex-col gap-2 rounded-xl border-2 border-red-800/40 bg-red-50 p-3">
            <p className="text-sm text-red-900">{t('settings.restore.confirm', { file: pending.name })}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" onClick={() => restore.mutate(pending)} disabled={restore.isPending}>
                {restore.isPending ? t('common.loading') : t('settings.restore.submit')}
              </Button>
              <Button variant="ghost" onClick={() => setPending(null)} disabled={restore.isPending}>
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        )}
        {imported && (
          <p role="status" className="text-sm">
            ✓ {t('settings.restore.done')}
          </p>
        )}
        <InlineError error={restore.error} />
      </div>

      <div className="flex flex-col gap-2 rounded-xl border-2 border-red-800/40 bg-red-50 p-3">
        <h3 className="font-semibold text-red-900">{t('settings.clear')}</h3>
        <p className="text-sm text-red-900">{t('settings.clear.desc')}</p>
        {!clearOpen ? (
          <div>
            <Button variant="danger" onClick={() => setClearOpen(true)}>
              {t('settings.clear')}
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (clearWordOk) wipe.mutate();
            }}
          >
            <TextField label={t('settings.clear.label', { word: t('settings.clearWord') })} value={clearWord} onChange={(e) => setClearWord(e.target.value)} autoComplete="off" />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger" disabled={!clearWordOk || wipe.isPending}>
                {t('settings.clear.submit')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setClearOpen(false);
                  setClearWord('');
                }}
              >
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        )}
        {cleared && (
          <p role="status" className="text-sm">
            ✓ {t('settings.clear.done')}
          </p>
        )}
        <InlineError error={wipe.error} />
      </div>
    </Card>
  );
}
