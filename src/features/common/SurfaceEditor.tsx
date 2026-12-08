import type { MaterialFinish, SurfaceMaterial } from '../../shared';
import { useT, type DictKey } from '../i18n';
import { ImagePicker } from './ImagePicker';
import { Button, ColorField, Segmented } from './ui';
import { PATTERNS } from '../workshop/GoodsOptions';

/** Color / finish / pattern / image editor for any SurfaceMaterial (machines, cabinets, room). */
export function SurfaceEditor({
  value,
  onChange,
  finishes = ['matte', 'glossy', 'metal'],
  allowImage = true,
}: {
  value: SurfaceMaterial;
  onChange: (v: SurfaceMaterial, coalesceKey?: string) => void;
  finishes?: MaterialFinish[];
  allowImage?: boolean;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3">
      <ColorField label={t('common.color')} value={value.color} onChange={(color) => onChange({ ...value, color }, 'color')} />
      <Segmented
        label={t('opt.finish')}
        value={value.finish}
        options={finishes.map((f) => ({ value: f, label: t(`finish.${f}` as DictKey) }))}
        onChange={(finish) => onChange({ ...value, finish })}
      />
      <Segmented
        label={t('room.pattern')}
        value={value.pattern}
        options={PATTERNS.map((p) => ({ value: p, label: t(`pattern.${p}` as DictKey) }))}
        onChange={(pattern) => onChange({ ...value, pattern })}
      />
      {value.pattern !== 'none' && (
        <ColorField
          label={`${t('room.pattern')} ${t('common.color')}`}
          value={value.patternColor ?? '#FFFFFF'}
          onChange={(patternColor) => onChange({ ...value, patternColor }, 'patternColor')}
        />
      )}
      {allowImage && (
        <details className="rounded-xl border-2 border-cocoa/20 p-2">
          <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{t('studio.image')}</summary>
          <ImagePicker compact value={value.image} onChange={(image) => onChange({ ...value, image })} />
          {value.image && (
            <Button variant="ghost" onClick={() => onChange({ ...value, image: null })}>
              {t('studio.removeImage')}
            </Button>
          )}
        </details>
      )}
    </div>
  );
}
