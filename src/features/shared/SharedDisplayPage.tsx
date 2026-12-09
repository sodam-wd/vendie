import { useMemo } from 'react';
import type { SharedDisplay } from '../../shared';
import { useT, type DictKey } from '../i18n';
import { useSettings } from '../settings/store';
import { GoodsThumb } from '../common/GoodsThumb';
import { useImageResolver } from '../common/images';
import { Card } from '../common/ui';
import { CabinetStage, RoomStage, type CabinetItemView } from '../scene-bridge';

type SharedCabinet = NonNullable<SharedDisplay['cabinet']>;

function cabinetItems(c: SharedCabinet): CabinetItemView[] {
  return c.placements.map((pl) => ({
    id: pl.id,
    goods: { type: pl.purchase.goodsSnapshot.type, config: pl.purchase.goodsSnapshot.config },
    transform: pl.transform,
  }));
}

export function displayTitle(d: SharedDisplay, t: ReturnType<typeof useT>): string {
  return d.kind === 'cabinet' && d.cabinet ? t('viewer.cabinetTitle', { name: d.cabinet.config.name }) : t('viewer.roomTitle');
}

/** Read-only 3D view of a cabinet or room opened from an exported display file. */
export function SharedDisplayView({ display: d }: { display: SharedDisplay }) {
  const t = useT();
  const lang = useSettings((s) => s.lang);
  const urls = useMemo(() => {
    const all: Record<string, string> = { ...d.imageUrls };
    const cabs = [d.cabinet, ...(d.cabinets ?? [])].filter(Boolean) as SharedCabinet[];
    for (const c of cabs) for (const pl of c.placements) Object.assign(all, pl.purchase.goodsSnapshot.imageUrls);
    return all;
  }, [d]);
  const resolve = useImageResolver(null, urls, false);
  const title = displayTitle(d, t);
  const cabinetsAll = d.kind === 'cabinet' && d.cabinet ? [d.cabinet] : (d.cabinets ?? []);
  const exported = new Date(d.exportedAt);

  return (
    <>
      <p role="note" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="inline-flex items-center gap-1 rounded-full bg-lavender/60 px-3 py-1">
          <span aria-hidden>◆</span>
          {t('common.readOnly')}
        </span>
        {d.creatorNickname && <span className="text-cocoa">{t('viewer.creator', { name: d.creatorNickname })}</span>}
        {!Number.isNaN(exported.getTime()) && (
          <span className="text-cocoa">{t('viewer.exportedAt', { date: exported.toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US') })}</span>
        )}
      </p>
      {d.kind === 'cabinet' && d.cabinet ? (
        <CabinetStage label={title} config={d.cabinet.config} items={cabinetItems(d.cabinet)} resolve={resolve} className="h-[380px] sm:h-[520px]" />
      ) : d.room ? (
        <RoomStage
          label={title}
          config={d.room.config}
          objects={d.room.objects}
          machines={(d.machines ?? []).map((m) => ({ id: m.id, config: m.config }))}
          cabinets={(d.cabinets ?? []).map((c) => ({ id: c.id, config: c.config, items: cabinetItems(c) }))}
          resolve={resolve}
          className="h-[380px] sm:h-[520px]"
        />
      ) : null}
      <p className="mt-1 text-xs text-cocoa">{t('cabinets.zoomHint')}</p>

      {cabinetsAll.map((c) => (
        <section key={c.id} className="mt-4" aria-label={c.config.name}>
          <h2 className="mb-2 font-display text-lg text-cocoa">
            {c.config.name} · {t(`cabinets.type.${c.type}` as DictKey)}
          </h2>
          {c.placements.length === 0 ? (
            <p className="text-sm text-cocoa">{t('viewer.noItems')}</p>
          ) : (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {c.placements.map((pl) => (
                <Card as="li" key={pl.id} className="p-2">
                  <GoodsThumb config={pl.purchase.goodsSnapshot.config} resolve={resolve} className="h-20" />
                  <p className="truncate text-xs">{pl.purchase.goodsSnapshot.config.name}</p>
                </Card>
              ))}
            </ul>
          )}
        </section>
      ))}
    </>
  );
}
