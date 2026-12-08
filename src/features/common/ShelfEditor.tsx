import { LIMITS, type ShelfConfig } from '../../shared';
import { useT } from '../i18n';
import { ColorField, NumberField, RangeField } from './ui';

/** Evenly spaced default heights for n shelves. */
export function spreadHeights(n: number): number[] {
  return Array.from({ length: n }, (_, i) => Math.round(((i + 1) / (n + 1)) * 100) / 100);
}

export function ShelfEditor({
  value,
  onChange,
  min = 1,
}: {
  value: ShelfConfig;
  onChange: (v: ShelfConfig, coalesceKey?: string) => void;
  min?: number;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3">
      <NumberField
        label={t('studio.shelfCount')}
        value={value.count}
        min={min}
        max={LIMITS.shelvesMax}
        onChange={(n) => {
          const count = Math.max(min, Math.min(LIMITS.shelvesMax, Math.round(n)));
          if (count !== value.count) onChange({ ...value, count, heights: spreadHeights(count) });
        }}
      />
      {value.heights.slice(0, value.count).map((h, i) => (
        <RangeField
          key={i}
          label={t('studio.shelfHeight', { n: i + 1 })}
          min={0.05}
          max={0.95}
          value={h}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => onChange({ ...value, heights: value.heights.map((x, j) => (j === i ? v : x)) }, `shelf-${i}`)}
        />
      ))}
      <ColorField label={t('studio.shelfColor')} value={value.color} onChange={(color) => onChange({ ...value, color }, 'shelfColor')} />
    </div>
  );
}
