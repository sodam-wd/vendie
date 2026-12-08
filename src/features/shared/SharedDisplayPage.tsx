import { useMemo } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { SharedDisplay } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk, useSession } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { GoodsThumb } from '../common/GoodsThumb';
import { useImageResolver } from '../common/images';
import { Card, ErrorState, LinkButton, Loading, Page } from '../common/ui';
import { CabinetStage, RoomStage, type CabinetItemView } from '../scene-bridge';

type SharedCabinet = NonNullable<SharedDisplay['cabinet']>;

function cabinetItems(c: SharedCabinet): CabinetItemView[] {
  return c.placements.map((pl) => ({
    id: pl.id,
    goods: { type: pl.purchase.goodsSnapshot.type, config: pl.purchase.goodsSnapshot.config },
    transform: pl.transform,
  }));
}

/** Read-only shared cabinet (#/c/:token) or room (#/r/:token). No public plaza. */
export function SharedDisplayPage({ kind }: { kind: 'cabinet' | 'room' }) {
  const { token = '' } = useParams();
  const t = useT();
  const api = useApi();
  const { data: session } = useSession();
  const q = useQuery({ queryKey: qk.sharedDisplay(kind, token), queryFn: () => api.getSharedDisplay(kind, token), retry: false });
  const urls = useMemo(() => {
    const all: Record<string, string> = { ...(q.data?.imageUrls ?? {}) };
    const cabs = [q.data?.cabinet, ...(q.data?.cabinets ?? [])].filter(Boolean) as SharedCabinet[];
    for (const c of cabs) for (const pl of c.placements) Object.assign(all, pl.purchase.goodsSnapshot.imageUrls);
    return all;
  }, [q.data]);
  const resolve = useImageResolver(null, urls, false);

  if (q.isPending) return <Loading />;
  if (q.error)
    return (
      <Page title={t('error.title')}>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </Page>
    );
  const d = q.data;
  const title = kind === 'cabinet' ? t('shared.cabinet', { owner: d.ownerNickname }) : t('shared.room', { owner: d.ownerNickname });
  const cabinetsAll = d.kind === 'cabinet' && d.cabinet ? [d.cabinet] : (d.cabinets ?? []);

  return (
    <Page wide title={title}>
      <p role="note" className="mb-3 inline-flex items-center gap-1 rounded-full bg-lavender/60 px-3 py-1 text-sm">
        <span aria-hidden>◆</span>
        {t('common.readOnly')}
      </p>
      {d.kind === 'cabinet' && d.cabinet ? (
        <CabinetStage
          label={d.cabinet.config.name}
          config={d.cabinet.config}
          items={cabinetItems(d.cabinet)}
          resolve={resolve}
          className="h-[380px] sm:h-[520px]"
        />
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
            <p className="text-sm text-cocoa">{t('cabinets.noItems')}</p>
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
      {!session && (
        <Card className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">{t('room.guest.body')}</p>
          <LinkButton to="/signup" variant="primary">
            {t('auth.submitSignup')}
          </LinkButton>
        </Card>
      )}
    </Page>
  );
}
