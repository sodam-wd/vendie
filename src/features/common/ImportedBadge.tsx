import type { Machine } from '../../shared';
import { useT } from '../i18n';
import { Badge } from './ui';

/** "Received" badge plus creator nickname for machines imported from a file. */
export function ImportedBadge({ machine }: { machine: Pick<Machine, 'origin' | 'creatorNickname'> }) {
  const t = useT();
  if (machine.origin !== 'imported') return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone="info">
        <span aria-hidden>✉ </span>
        {t('manage.imported')}
      </Badge>
      <span className="text-xs text-cocoa">{t('manage.creator', { name: machine.creatorNickname ?? t('import.unknownCreator') })}</span>
    </span>
  );
}
