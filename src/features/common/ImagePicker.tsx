import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, LIBRARY, LIMITS, libraryUrl, type Asset, type ImageRef } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';
import { useT } from '../i18n';
import { Button, ErrorState, InlineError, cx } from './ui';

export function sameRef(a: ImageRef | null | undefined, b: ImageRef | null | undefined) {
  if (!a || !b) return false;
  return a.kind === 'asset' ? b.kind === 'asset' && a.assetId === b.assetId : b.kind === 'library' && a.file === b.file;
}

/** Client-side pre-check (server validates again). */
export function precheckFile(file: File): ApiError | null {
  if (!(LIMITS.uploadMimes as readonly string[]).includes(file.type)) return new ApiError('FILE_TYPE');
  if (file.size > LIMITS.uploadMaxBytes) return new ApiError('FILE_SIZE');
  return null;
}

/**
 * Upload (PNG/JPG/WebP) or choose from my images / bundled library.
 * `libraryGroups` limits which library sets are offered.
 */
export function ImagePicker({
  value,
  onChange,
  libraryGroups = ['characters', 'stickers'],
  allowUpload = true,
  compact,
}: {
  value: ImageRef | null | undefined;
  onChange: (ref: ImageRef) => void;
  libraryGroups?: (keyof typeof LIBRARY)[];
  allowUpload?: boolean;
  compact?: boolean;
}) {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState<unknown>(null);
  const assets = useQuery({ queryKey: qk.assets, queryFn: () => api.listAssets(), enabled: allowUpload });
  const upload = useMutation({
    mutationFn: (file: File) => api.uploadAsset(file),
    onSuccess: (a: Asset) => {
      qc.setQueryData<Asset[]>(qk.assets, (old) => [a, ...(old ?? [])]);
      onChange({ kind: 'asset', assetId: a.id });
    },
  });

  const onFile = (file: File | undefined) => {
    if (!file) return;
    const err = precheckFile(file);
    setLocalError(err);
    if (!err) upload.mutate(file);
  };

  const thumb = (selected: boolean) =>
    cx(
      'relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border-2 bg-white p-1',
      selected ? 'border-cocoa ring-2 ring-pink' : 'border-cocoa/20 hover:border-cocoa/60',
    );
  const size = compact ? 'grid-cols-5 sm:grid-cols-6' : 'grid-cols-4 sm:grid-cols-6';

  return (
    <div className="flex flex-col gap-3">
      {allowUpload && (
        <div
          className="flex flex-col gap-2 rounded-xl border-2 border-dashed border-cocoa/40 bg-cream/60 p-3"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onFile(e.dataTransfer.files?.[0]);
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => inputRef.current?.click()} disabled={upload.isPending}>
              {upload.isPending ? t('workshop.uploading') : t('workshop.upload')}
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              aria-label={t('workshop.upload')}
              data-testid="file-input"
              onChange={(e) => {
                onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
          <p className="text-xs text-cocoa">{t('workshop.upload.hint')}</p>
          <InlineError error={localError ?? upload.error} />
        </div>
      )}
      {allowUpload && (
        <section aria-label={t('workshop.myImages')}>
          <h3 className="mb-1 text-sm font-semibold">{t('workshop.myImages')}</h3>
          {assets.error ? (
            <ErrorState error={assets.error} onRetry={() => assets.refetch()} />
          ) : (
            <ul className={cx('grid gap-2', size)}>
              {(assets.data ?? []).map((a, i) => {
                const ref: ImageRef = { kind: 'asset', assetId: a.id };
                const sel = sameRef(value, ref);
                return (
                  <li key={a.id}>
                    <button type="button" className={thumb(sel)} aria-pressed={sel} aria-label={`${t('workshop.myImages')} ${i + 1}`} onClick={() => onChange(ref)}>
                      <img src={a.url} alt="" className="max-h-full max-w-full object-contain" />
                      {sel && <span aria-hidden className="absolute right-1 top-1 rounded-full bg-cocoa px-1 text-xs text-cream">✓</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      <section aria-label={t('workshop.library')}>
        <h3 className="mb-1 text-sm font-semibold">{t('workshop.library')}</h3>
        <ul className={cx('grid gap-2', size)}>
          {libraryGroups.flatMap((g) => LIBRARY[g] as readonly string[]).map((file) => {
            const ref: ImageRef = { kind: 'library', file };
            const sel = sameRef(value, ref);
            const name = file.replace(/\.png$/, '').replace(/-/g, ' ');
            return (
              <li key={file}>
                <button type="button" className={thumb(sel)} aria-pressed={sel} aria-label={name} onClick={() => onChange(ref)}>
                  <img src={libraryUrl(file)} alt="" className="max-h-full max-w-full object-contain" />
                  {sel && <span aria-hidden className="absolute right-1 top-1 rounded-full bg-cocoa px-1 text-xs text-cream">✓</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
