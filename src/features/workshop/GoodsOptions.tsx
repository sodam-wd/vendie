import { LIBRARY, type Decal, type GoodsConfig, type ImageRef, type PatternId } from '../../shared';
import { useT, type DictKey } from '../i18n';
import { ImagePicker } from '../common/ImagePicker';
import { Button, ColorField, RangeField, Segmented, TextField, Toggle } from '../common/ui';
import { setIn } from '../editor/history';

export const PATTERNS: PatternId[] = ['none', 'check', 'dot', 'stripe', 'grid', 'heart', 'star', 'paper', 'hologram'];
const deg = (r: number) => Math.round((r * 180) / Math.PI);
const rad = (d: number) => (d * Math.PI) / 180;

type Edit = (updater: (c: GoodsConfig) => GoodsConfig, key?: string) => void;

/** Image position/size/rotation shared by all 9 types. */
export function PlacementOptions({ config, edit }: { config: GoodsConfig; edit: Edit }) {
  const t = useT();
  const m = config.main;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-display text-lg text-cocoa">{t('workshop.position')}</legend>
      <RangeField label={t('workshop.offsetX')} min={-1} max={1} value={m.offset[0]} onChange={(v) => edit((c) => setIn(c, ['main', 'offset', 0], v), 'ox')} />
      <RangeField label={t('workshop.offsetY')} min={-1} max={1} value={m.offset[1]} onChange={(v) => edit((c) => setIn(c, ['main', 'offset', 1], v), 'oy')} />
      <RangeField label={t('workshop.scale')} min={0.1} max={4} value={m.scale} onChange={(v) => edit((c) => setIn(c, ['main', 'scale'], v), 'sc')} />
      <RangeField
        label={t('workshop.rotation')}
        min={-180}
        max={180}
        step={1}
        value={deg(m.rotation)}
        format={(v) => `${v}°`}
        onChange={(v) => edit((c) => setIn(c, ['main', 'rotation'], rad(v)), 'rot')}
      />
    </fieldset>
  );
}

/** Type-specific options for each of the 9 goods types. */
export function TypeOptions({ config, edit }: { config: GoodsConfig; edit: Edit }) {
  const t = useT();
  const set = (path: (string | number)[], key?: string) => (v: unknown) => edit((c) => setIn(c, path, v), key ?? path.join('.'));
  const patternOpts = PATTERNS.map((p) => ({ value: p, label: t(`pattern.${p}` as DictKey) }));

  switch (config.type) {
    case 'image':
      return null;
    case 'photocard':
      return (
        <div className="flex flex-col gap-3">
          <ColorField label={t('opt.background')} value={config.background} onChange={set(['background'])} />
          <RangeField label={t('opt.borderWidth')} min={0} max={0.15} value={config.border.width} onChange={set(['border', 'width'])} />
          <ColorField label={t('opt.borderColor')} value={config.border.color} onChange={set(['border', 'color'])} />
          <RangeField label={t('opt.cornerRadius')} min={0} max={0.2} value={config.cornerRadius} onChange={set(['cornerRadius'])} />
          <ColorField label={t('opt.backColor')} value={config.back.color} onChange={set(['back', 'color'])} />
          <Segmented label={t('opt.backPattern')} value={config.back.pattern} options={patternOpts} onChange={set(['back', 'pattern'])} />
          <details className="rounded-xl border-2 border-cocoa/20 p-2">
            <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{t('opt.backImage')}</summary>
            <ImagePicker compact value={config.back.image} onChange={(r) => edit((c) => setIn(c, ['back', 'image'], r))} />
            {config.back.image && (
              <Button variant="ghost" onClick={() => edit((c) => setIn(c, ['back', 'image'], null))}>
                {t('studio.removeImage')}
              </Button>
            )}
          </details>
          <Toggle label={t('opt.hologram')} checked={config.hologram} onChange={(v) => edit((c) => setIn(c, ['hologram'], v))} />
        </div>
      );
    case 'keyring':
      return (
        <div className="flex flex-col gap-3">
          <OutlineHint />
          <RangeField label={t('opt.thickness')} min={2} max={8} step={0.5} value={config.thickness} onChange={set(['thickness'])} />
          <RangeField label={t('opt.margin')} min={0} max={0.2} value={config.margin} onChange={set(['margin'])} />
          <Segmented
            label={t('opt.hookShape')}
            value={config.hook.shape}
            options={(['ring', 'heart', 'star'] as const).map((s) => ({ value: s, label: t(`opt.hook.${s}`) }))}
            onChange={set(['hook', 'shape'])}
          />
          <ColorField label={t('opt.hookColor')} value={config.hook.color} onChange={set(['hook', 'color'])} />
          <RangeField label={t('opt.hookX')} min={-1} max={1} value={config.hook.position[0]} onChange={set(['hook', 'position', 0])} />
          <RangeField label={t('opt.hookY')} min={-1} max={1} value={config.hook.position[1]} onChange={set(['hook', 'position', 1])} />
        </div>
      );
    case 'stand':
      return (
        <div className="flex flex-col gap-3">
          <OutlineHint />
          <RangeField label={t('opt.size')} min={0.5} max={2} value={config.size} onChange={set(['size'])} />
          <RangeField label={t('opt.thickness')} min={2} max={8} step={0.5} value={config.thickness} onChange={set(['thickness'])} />
          <Segmented
            label={t('opt.baseShape')}
            value={config.base.shape}
            options={(['oval', 'rect', 'heart', 'star'] as const).map((s) => ({ value: s, label: t(`opt.shape.${s}`) }))}
            onChange={set(['base', 'shape'])}
          />
          <ColorField label={t('opt.baseColor')} value={config.base.color} onChange={set(['base', 'color'])} />
          <details className="rounded-xl border-2 border-cocoa/20 p-2">
            <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{t('opt.baseImage')}</summary>
            <ImagePicker compact value={config.base.image} onChange={(r) => edit((c) => setIn(c, ['base', 'image'], r))} />
            {config.base.image && (
              <Button variant="ghost" onClick={() => edit((c) => setIn(c, ['base', 'image'], null))}>
                {t('studio.removeImage')}
              </Button>
            )}
          </details>
        </div>
      );
    case 'sticker':
      return (
        <div className="flex flex-col gap-3">
          <OutlineHint />
          <RangeField label={t('opt.margin')} min={0} max={0.2} value={config.margin} onChange={set(['margin'])} />
          <RangeField label={t('opt.borderWidth')} min={0} max={0.1} value={config.border.width} onChange={set(['border', 'width'])} />
          <ColorField label={t('opt.borderColor')} value={config.border.color} onChange={set(['border', 'color'])} />
          <Segmented
            label={t('opt.finish')}
            value={config.finish}
            options={(['matte', 'glossy', 'hologram'] as const).map((s) => ({ value: s, label: t(`finish.${s}`) }))}
            onChange={set(['finish'])}
          />
        </div>
      );
    case 'badge':
      return (
        <div className="flex flex-col gap-3">
          <ColorField label={t('opt.background')} value={config.background} onChange={set(['background'])} />
          <RangeField label={t('opt.size')} min={0.5} max={2} value={config.size} onChange={set(['size'])} />
          <RangeField label={t('opt.borderWidth')} min={0} max={0.15} value={config.border.width} onChange={set(['border', 'width'])} />
          <ColorField label={t('opt.borderColor')} value={config.border.color} onChange={set(['border', 'color'])} />
          <Segmented
            label={t('opt.finish')}
            value={config.finish}
            options={(['matte', 'glossy', 'metal'] as const).map((s) => ({ value: s, label: t(`finish.${s}`) }))}
            onChange={set(['finish'])}
          />
        </div>
      );
    case 'block':
      return (
        <div className="flex flex-col gap-3">
          <RangeField label={t('opt.aspect')} min={0.5} max={2} value={config.aspect} onChange={set(['aspect'])} />
          <RangeField label={t('opt.thickness')} min={5} max={40} step={1} value={config.thickness} onChange={set(['thickness'])} />
          <RangeField label={t('opt.opacity')} min={0.2} max={1} value={config.opacity} onChange={set(['opacity'])} />
        </div>
      );
    case 'polaroid':
      return (
        <div className="flex flex-col gap-3">
          <ColorField label={t('opt.frameColor')} value={config.frameColor} onChange={set(['frameColor'])} />
          <TextField label={t('opt.caption')} value={config.caption} maxLength={30} onChange={(e) => edit((c) => setIn(c, ['caption'], e.target.value), 'caption')} />
          <ColorField label={t('opt.captionColor')} value={config.captionColor} onChange={set(['captionColor'])} />
          <PolaroidStickers stickers={config.stickers} onChange={(s) => edit((c) => setIn(c, ['stickers'], s), 'stickers')} />
        </div>
      );
    case 'charm':
      return (
        <div className="flex flex-col gap-3">
          <OutlineHint />
          <RangeField label={t('opt.size')} min={0.3} max={1.5} value={config.size} onChange={set(['size'])} />
          <RangeField label={t('opt.thickness')} min={2} max={8} step={0.5} value={config.thickness} onChange={set(['thickness'])} />
          <RangeField label={t('opt.holeX')} min={-1} max={1} value={config.holePosition[0]} onChange={set(['holePosition', 0])} />
          <RangeField label={t('opt.holeY')} min={-1} max={1} value={config.holePosition[1]} onChange={set(['holePosition', 1])} />
          <RangeField label={t('opt.borderWidth')} min={0} max={0.1} value={config.border.width} onChange={set(['border', 'width'])} />
          <ColorField label={t('opt.borderColor')} value={config.border.color} onChange={set(['border', 'color'])} />
        </div>
      );
  }
}

function OutlineHint() {
  const t = useT();
  return <p className="rounded-xl bg-lavender/40 p-2 text-xs">{t('workshop.outlineHint')}</p>;
}

function PolaroidStickers({ stickers, onChange }: { stickers: Decal[]; onChange: (s: Decal[]) => void }) {
  const t = useT();
  const add = (file: string) => {
    const image: ImageRef = { kind: 'library', file };
    onChange([...stickers, { id: crypto.randomUUID(), surfaceId: 'frame', image, uv: [0.8, 0.15], scale: 0.4, rotation: 0 }]);
  };
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-semibold">{t('opt.stickers')}</legend>
      <div className="flex flex-wrap gap-1">
        {LIBRARY.stickers.map((f) => (
          <button key={f} type="button" className="h-11 w-11 rounded-lg border-2 border-cocoa/20 bg-white p-1" onClick={() => add(f)} aria-label={`${t('opt.addSticker')}: ${f.replace(/sticker-|\.png/g, '')}`}>
            <img src={`${import.meta.env.BASE_URL}assets/${f}`} alt="" className="h-full w-full object-contain" />
          </button>
        ))}
      </div>
      <ul className="flex flex-col gap-2">
        {stickers.map((s, i) => (
          <li key={s.id} className="rounded-xl border-2 border-cocoa/20 p-2">
            <div className="flex items-center justify-between">
              <span className="text-sm">
                {t('opt.stickers')} {i + 1}
              </span>
              <Button variant="ghost" onClick={() => onChange(stickers.filter((x) => x.id !== s.id))}>
                {t('common.delete')}
              </Button>
            </div>
            <RangeField label={t('studio.u')} min={0} max={1} value={s.uv[0]} onChange={(v) => onChange(stickers.map((x) => (x.id === s.id ? { ...x, uv: [v, x.uv[1]] } : x)))} />
            <RangeField label={t('studio.v')} min={0} max={1} value={s.uv[1]} onChange={(v) => onChange(stickers.map((x) => (x.id === s.id ? { ...x, uv: [x.uv[0], v] } : x)))} />
            <RangeField label={t('workshop.scale')} min={0.1} max={1.5} value={s.scale} onChange={(v) => onChange(stickers.map((x) => (x.id === s.id ? { ...x, scale: v } : x)))} />
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
