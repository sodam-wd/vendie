import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type Purchase } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { GoodsThumb } from '../common/GoodsThumb';
import { useImageResolver } from '../common/images';
import { Badge, Button, Card, EmptyState, ErrorState, InlineError, LinkButton, Loading, Page, SelectField, cx } from '../common/ui';
import { GoodsStage, suggestPlacement } from '../scene-bridge';
import { Receipt } from '../buy/BuyPage';

export function CollectionPage() {
  const t = useT();
  const api = useApi();
  const purchases = useQuery({ queryKey: qk.purchases, queryFn: () => api.listPurchases() });
  const cabinets = useQuery({ queryKey: qk.cabinets, queryFn: () => api.listCabinets() });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const allUrls = useMemo(() => Object.assign({}, ...(purchases.data ?? []).map((p) => p.goodsSnapshot.imageUrls)) as Record<string, string>, [purchases.data]);
  const resolve = useImageResolver(null, allUrls, false);
  const displayed = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of cabinets.data ?? []) for (const pl of c.placements) m.set(pl.purchaseId, c.config.name);
    return m;
  }, [cabinets.data]);

  if (purchases.isPending) return <Loading />;
  if (purchases.error)
    return (
      <Page title={t('collection.title')}>
        <ErrorState error={purchases.error} onRetry={() => purchases.refetch()} />
      </Page>
    );
  const list = purchases.data;
  const selected = list.find((p) => p.id === selectedId) ?? null;

  return (
    <Page wide title={t('collection.title')}>
      {list.length === 0 ? (
        <EmptyState
          message={t('collection.empty')}
          cta={
            <LinkButton to="/studio" variant="primary">
              {t('collection.emptyCta')}
            </LinkButton>
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_minmax(300px,420px)]">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4" aria-label={t('collection.title')}>
            {list.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(p.id)}
                  aria-pressed={selectedId === p.id}
                  className={cx(
                    'flex w-full flex-col gap-1 rounded-diary border-2 bg-white/80 p-2 text-left',
                    selectedId === p.id ? 'border-cocoa ring-4 ring-pink' : 'border-cocoa/20 hover:border-cocoa/50',
                  )}
                >
                  <GoodsThumb config={p.goodsSnapshot.config} resolve={resolve} className="h-28" />
                  <span className="truncate text-sm font-semibold">{p.goodsSnapshot.config.name}</span>
                  <span className="text-xs text-cocoa">{t(`goods.${p.goodsSnapshot.type}` as DictKey)}</span>
                  <span className="flex flex-wrap gap-1">
                    {p.rarity && <Badge tone="info">{t(`rarity.${p.rarity}` as DictKey)}</Badge>}
                    {!p.claimedAt && <Badge tone="warn">{t('collection.unclaimed')}</Badge>}
                    {displayed.has(p.id) && <Badge tone="ok">{t('collection.displayed')}</Badge>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <aside aria-label={t('collection.preview')} className="flex flex-col gap-3">
            {selected ? (
              <SelectedPanel purchase={selected} displayedIn={displayed.get(selected.id)} />
            ) : (
              <Card>
                <p className="text-sm text-cocoa">{t('collection.select')}</p>
              </Card>
            )}
          </aside>
        </div>
      )}
    </Page>
  );
}

function SelectedPanel({ purchase, displayedIn }: { purchase: Purchase; displayedIn?: string }) {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const resolve = useImageResolver(null, purchase.goodsSnapshot.imageUrls, false);
  const cabinets = useQuery({ queryKey: qk.cabinets, queryFn: () => api.listCabinets() });
  const [cabinetId, setCabinetId] = useState('');
  const claim = useMutation({
    mutationFn: () => api.claim(purchase.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.purchases }),
  });
  const place = useMutation({
    mutationFn: () => {
      const cab = cabinets.data?.find((c) => c.id === cabinetId);
      if (!cab) throw new ApiError('NOT_FOUND');
      return api.place(cabinetId, purchase.id, suggestPlacement(cab.config, cab.placements.map((p) => p.transform)));
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.cabinets }),
  });
  const cfg = purchase.goodsSnapshot.config;
  return (
    <>
      <GoodsStage
        label={`${cfg.name} ${t('collection.preview')}`}
        config={cfg}
        resolve={resolve}
        className="h-72"
        fallback={<GoodsThumb config={cfg} resolve={resolve} className="h-40" />}
      />
      <Receipt purchase={purchase} />
      {!purchase.claimedAt && (
        <Button variant="primary" onClick={() => claim.mutate()} disabled={claim.isPending}>
          {t('buy.outlet')}
        </Button>
      )}
      <Card className="flex flex-col gap-2">
        <h2 className="font-display text-lg text-cocoa">{t('collection.place')}</h2>
        {displayedIn ? (
          <p className="text-sm">
            <Badge tone="ok">{t('collection.displayed')}</Badge> {displayedIn}
          </p>
        ) : cabinets.data && cabinets.data.length === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm">{t('collection.noCabinet')}</p>
            <LinkButton to="/cabinets">{t('cabinets.emptyCta')}</LinkButton>
          </div>
        ) : (
          <>
            <SelectField
              label={t('collection.chooseCabinet')}
              value={cabinetId}
              onChange={(e) => setCabinetId(e.target.value)}
              options={[{ value: '', label: '—' }, ...(cabinets.data ?? []).map((c) => ({ value: c.id, label: c.config.name }))]}
            />
            <Button variant="primary" disabled={!cabinetId || place.isPending || !purchase.claimedAt} onClick={() => place.mutate()}>
              {t('collection.place')}
            </Button>
          </>
        )}
        <InlineError error={place.error ?? claim.error} />
      </Card>
    </>
  );
}
