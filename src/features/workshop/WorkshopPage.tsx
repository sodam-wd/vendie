import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Goods } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { GoodsThumb } from '../common/GoodsThumb';
import { useImageResolver } from '../common/images';
import { Button, Card, ConfirmButton, EmptyState, ErrorState, InlineError, LinkButton, Loading, Page } from '../common/ui';

export function WorkshopPage() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const goods = useQuery({ queryKey: qk.goods, queryFn: () => api.listGoods() });
  const configs = useMemo(() => goods.data?.map((g) => g.config) ?? [], [goods.data]);
  const resolve = useImageResolver(configs);
  const dup = useMutation({
    mutationFn: (id: string) => api.duplicateGoods(id),
    onSuccess: (g) => qc.setQueryData<Goods[]>(qk.goods, (old) => [g, ...(old ?? [])]),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.deleteGoods(id),
    onSuccess: (_r, id) => {
      qc.setQueryData<Goods[]>(qk.goods, (old) => (old ?? []).filter((g) => g.id !== id));
      // listings using these goods are removed by the server
      void qc.invalidateQueries({ queryKey: ['listings'] });
    },
  });

  return (
    <Page
      title={t('workshop.title')}
      actions={
        <LinkButton to="/workshop/new" variant="primary">
          + {t('workshop.new')}
        </LinkButton>
      }
    >
      <h2 className="mb-2 font-display text-xl text-cocoa">{t('workshop.myGoods')}</h2>
      {goods.isPending ? (
        <Loading />
      ) : goods.error ? (
        <ErrorState error={goods.error} onRetry={() => goods.refetch()} />
      ) : goods.data.length === 0 ? (
        <EmptyState
          message={t('workshop.empty')}
          cta={
            <LinkButton to="/workshop/new" variant="primary">
              {t('workshop.emptyCta')}
            </LinkButton>
          }
        />
      ) : (
        <>
          <InlineError error={dup.error ?? del.error} />
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {goods.data.map((g) => (
              <Card as="li" key={g.id} className="flex flex-col gap-2">
                <GoodsThumb config={g.config} resolve={resolve} className="h-36" />
                <div>
                  <p className="truncate font-semibold">{g.config.name}</p>
                  <p className="text-xs text-cocoa">{t(`goods.${g.type}` as DictKey)}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <LinkButton to={`/workshop/${g.id}`}>{t('common.edit')}</LinkButton>
                  <Button onClick={() => dup.mutate(g.id)} disabled={dup.isPending} aria-label={`${t('common.duplicate')}: ${g.config.name}`}>
                    {t('common.duplicate')}
                  </Button>
                  <ConfirmButton label={t('common.delete')} message={t('workshop.deleteConfirm')} onConfirm={() => del.mutate(g.id)} />
                </div>
              </Card>
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}
