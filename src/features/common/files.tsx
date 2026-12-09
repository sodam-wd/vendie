import { useState } from 'react';
import { useT } from '../i18n';
import { Button, InlineError } from './ui';

/** Saves a blob through a temporary download link. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // give the browser a moment to start the download before revoking
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** File-name safe slug; keeps letters of any script, drops path/control characters. */
export function fileSlug(name: string, fallback: string): string {
  const s = name
    .trim()
    .replace(/[\/:*?"<>|\u0000-\u001f]+/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 40);
  return s || fallback;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Button that builds a file with `make` and downloads it, with busy/done/error states. */
export function DownloadButton({
  label,
  make,
  filename,
  variant = 'secondary',
}: {
  label: string;
  make: () => Promise<Blob>;
  filename: () => string;
  variant?: 'primary' | 'secondary';
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant={variant}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setDone(false);
          setError(null);
          try {
            downloadBlob(await make(), filename());
            setDone(true);
          } catch (e) {
            setError(e);
          } finally {
            setBusy(false);
          }
        }}
      >
        <span aria-hidden>⤓</span> {busy ? t('file.preparing') : label}
      </Button>
      <span role="status" aria-live="polite" className="text-xs text-cocoa">
        {done ? t('file.downloaded') : ''}
      </span>
      <InlineError error={error} />
    </div>
  );
}
