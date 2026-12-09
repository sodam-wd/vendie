import { useId, useRef, useState, type DragEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Machine, SharedDisplay, VendieFileInfo } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { useSettings } from '../settings/store';
import { Badge, Button, Card, InlineError, LinkButton, Page, cx } from '../common/ui';
import { SharedDisplayView, displayTitle } from './SharedDisplayPage';

export function formatDate(iso: string, lang: 'ko' | 'en'): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US');
}

/**
 * #/import: pick or drop a .vendie file, see what it is, then
 * save a machine as a received machine, view a cabinet/room read-only,
 * or go to settings to restore a backup.
 */
export function ImportPage() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const lang = useSettings((s) => s.lang);
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [display, setDisplay] = useState<SharedDisplay | null>(null);
  const [saved, setSaved] = useState<Machine | null>(null);

  const inspect = useMutation({ mutationFn: (f: File) => api.inspectVendieFile(f) });
  const importMachine = useMutation({
    mutationFn: (f: File) => api.importMachineFile(f),
    onSuccess: (m) => {
      setSaved(m);
      void qc.invalidateQueries({ queryKey: qk.machines });
    },
  });
  const openDisplay = useMutation({ mutationFn: (f: File) => api.openDisplayFile(f), onSuccess: setDisplay });

  const reset = () => {
    setFile(null);
    setDisplay(null);
    setSaved(null);
    inspect.reset();
    importMachine.reset();
    openDisplay.reset();
  };
  const pick = (files: FileList | null | undefined) => {
    const f = files?.[0];
    if (!f) return;
    reset();
    setFile(f);
    inspect.mutate(f);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    pick(e.dataTransfer?.files);
  };

  if (display)
    return (
      <Page wide title={displayTitle(display, t)} actions={<Button onClick={reset}>{t('import.another')}</Button>}>
        <p className="mb-2 text-sm text-cocoa">{t('import.notSaved')}</p>
        <SharedDisplayView display={display} />
      </Page>
    );

  const info: VendieFileInfo | undefined = inspect.data;

  return (
    <Page title={t('import.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm">{t('import.intro')}</p>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          data-testid="import-dropzone"
          className={cx(
            'flex flex-col items-center gap-3 rounded-diary border-2 border-dashed p-8 text-center transition-colors',
            dragOver ? 'border-cocoa bg-pink/40' : 'border-cocoa/30 bg-white/60',
          )}
        >
          <p className="font-display text-lg text-cocoa">{t('import.drop')}</p>
          <label htmlFor={inputId} className="sr-only">
            {t('import.choose')}
          </label>
          <input
            id={inputId}
            ref={inputRef}
            type="file"
            accept=".vendie,application/zip"
            className="sr-only"
            onChange={(e) => {
              pick(e.target.files);
              e.target.value = '';
            }}
          />
          <Button variant="primary" onClick={() => inputRef.current?.click()} disabled={inspect.isPending}>
            {inspect.isPending ? t('import.checking') : t('import.choose')}
          </Button>
          <InlineError error={inspect.error} />
        </div>

        {file && info && (
          <Card as="section" aria-label={t('import.fileInfo')} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">{t(`import.kind.${info.kind}` as DictKey)}</Badge>
              {info.name && <span className="font-semibold">{info.name}</span>}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-cocoa">{t('import.creator')}</dt>
              <dd>{info.creatorNickname ?? t('import.unknownCreator')}</dd>
              <dt className="text-cocoa">{t('import.exportedAt')}</dt>
              <dd>{formatDate(info.exportedAt, lang)}</dd>
              <dt className="text-cocoa">{t('import.fileName')}</dt>
              <dd className="break-all">{file.name}</dd>
            </dl>

            {info.kind === 'machine' &&
              (saved ? (
                <div role="status" className="flex flex-col gap-2 rounded-xl bg-mint/50 p-3">
                  <p className="text-sm">✓ {t('import.machine.saved', { name: saved.name })}</p>
                  <div className="flex flex-wrap gap-2">
                    <LinkButton to={`/buy/${saved.id}`} variant="primary">
                      {t('manage.tryBuy')}
                    </LinkButton>
                    <LinkButton to={`/manage/${saved.id}`}>{t('import.machine.toManage')}</LinkButton>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <p className="text-sm">{t('import.machine.desc')}</p>
                  <div>
                    <Button variant="primary" onClick={() => importMachine.mutate(file)} disabled={importMachine.isPending}>
                      {importMachine.isPending ? t('common.saving') : t('import.machine.save')}
                    </Button>
                  </div>
                  <InlineError error={importMachine.error} />
                </div>
              ))}

            {(info.kind === 'cabinet' || info.kind === 'room') && (
              <div className="flex flex-col gap-2">
                <p className="text-sm">{t('import.display.desc')}</p>
                <div>
                  <Button variant="primary" onClick={() => openDisplay.mutate(file)} disabled={openDisplay.isPending}>
                    {openDisplay.isPending ? t('common.loading') : t('import.display.open')}
                  </Button>
                </div>
                <InlineError error={openDisplay.error} />
              </div>
            )}

            {info.kind === 'backup' && (
              <div className="flex flex-col gap-2">
                <p className="text-sm">{t('import.backup.desc')}</p>
                <div>
                  <LinkButton to="/settings" variant="primary">
                    {t('import.backup.toSettings')}
                  </LinkButton>
                </div>
              </div>
            )}

            <div>
              <Button variant="ghost" onClick={reset}>
                {t('import.another')}
              </Button>
            </div>
          </Card>
        )}

        <Card className="text-sm">
          <p>{t('import.howToMake')}</p>
          <p className="mt-1 text-cocoa">{t('import.notSaved')}</p>
        </Card>
      </div>
    </Page>
  );
}
