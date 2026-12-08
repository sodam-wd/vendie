import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LIMITS, isNonNegativeInt, isPositiveInt, type Listing, type Machine, type ProbabilityMode, type Rarity } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { GoodsThumb } from '../common/GoodsThumb';
import { useImageResolver } from '../common/images';
import {
  Badge,
  Button,
  Card,
  ConfirmButton,
  CopyLink,
  EmptyState,
  ErrorState,
  InlineError,
  LinkButton,
  Loading,
  NumberField,
  Page,
  Segmented,
  SelectField,
  TextField,
  shareUrl,
} from '../common/ui';
import { RegisterToMachine, WEIGHT_MAX } from '../workshop/GoodsWizard';

export function ManageListPage() {
  const t = useT();
  const api = useApi();
  const machines = useQuery({ queryKey: qk.machines, queryFn: () => api.listMachines() });
  return (
    <Page title={t('manage.title')}>
      {machines.isPending ? (
        <Loading />
      ) : machines.error ? (
        <ErrorState error={machines.error} onRetry={() => machines.refetch()} />
      ) : machines.data.length === 0 ? (
        <EmptyState
          message={t('manage.empty')}
          cta={
            <LinkButton to="/studio" variant="primary">
              {t('studio.emptyCta')}
            </LinkButton>
          }
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {machines.data.map((m) => (
            <Card as="li" key={m.id} className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{m.name}</span>
                <span className="flex gap-1">
                  <Badge tone={m.status === 'active' ? 'ok' : 'warn'}>{t(`manage.status.${m.status}`)}</Badge>
                  <Badge tone={m.shareEnabled ? 'info' : 'off'}>{m.shareEnabled ? t('manage.linkOn') : t('manage.linkOff')}</Badge>
                </span>
              </div>
              <p className="text-xs text-cocoa">{t(`studio.type.${m.type}` as DictKey)}</p>
              <LinkButton to={`/manage/${m.id}`}>{t('nav.manage')}</LinkButton>
            </Card>
          ))}
        </ul>
      )}
    </Page>
  );
}

const RARITIES: (Rarity | 'none')[] = ['none', 'common', 'rare', 'epic', 'legendary'];

export function ManageMachinePage() {
  const { machineId = '' } = useParams();
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const machines = useQuery({ queryKey: qk.machines, queryFn: () => api.listMachines() });
  const machine = machines.data?.find((m) => m.id === machineId);
  const listings = useQuery({ queryKey: qk.listings(machineId), queryFn: () => api.listListings(machineId), enabled: !!machine });
  const prob = useQuery({ queryKey: ['prob', machineId], queryFn: () => api.getMachineProbabilityMode(machineId), enabled: !!machine });
  const [adding, setAdding] = useState(false);
  const goodsCfgs = useMemo(() => (listings.data ?? []).map((l) => l.goods?.config), [listings.data]);
  const resolve = useImageResolver(goodsCfgs);

  const replaceMachine = (m: Machine) => qc.setQueryData<Machine[]>(qk.machines, (old) => (old ?? []).map((x) => (x.id === m.id ? m : x)));
  const patch = useMutation({
    mutationFn: (p: Parameters<typeof api.updateMachine>[1]) => api.updateMachine(machineId, p, machine!.version),
    onSuccess: (m, p) => {
      replaceMachine(m);
      if (p.probabilityMode) qc.setQueryData(['prob', machineId], p.probabilityMode);
    },
    onError: () => void qc.invalidateQueries({ queryKey: qk.machines }),
  });
  const regen = useMutation({ mutationFn: () => api.regenerateMachineToken(machineId), onSuccess: replaceMachine });
  const del = useMutation({
    mutationFn: () => api.deleteMachine(machineId),
    onSuccess: () => {
      qc.setQueryData<Machine[]>(qk.machines, (old) => (old ?? []).filter((x) => x.id !== machineId));
      navigate('/manage');
    },
  });

  if (machines.isPending) return <Loading />;
  if (machines.error) return <ErrorState error={machines.error} onRetry={() => machines.refetch()} />;
  if (!machine) return <ErrorState error={{ code: 'NOT_FOUND' }} />;

  const totalSold = (listings.data ?? []).reduce((n, l) => n + l.soldCount, 0);
  const url = shareUrl(`/m/${machine.shareToken}`);

  return (
    <Page
      title={`${t('manage.title')} · ${machine.name}`}
      actions={<LinkButton to={`/studio/${machine.id}`}>{t('nav.studio')}</LinkButton>}
    >
      <div className="flex flex-col gap-4">
        <Card as="section" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={machine.status === 'active' ? 'ok' : 'warn'}>{t(`manage.status.${machine.status}`)}</Badge>
            <span className="text-sm text-cocoa">{t(`studio.type.${machine.type}` as DictKey)}</span>
            <span className="text-sm font-semibold">{t('manage.totalSold', { n: totalSold })}</span>
            <Button
              className="ml-auto"
              onClick={() => patch.mutate({ status: machine.status === 'active' ? 'paused' : 'active' })}
              disabled={patch.isPending}
            >
              {machine.status === 'active' ? t('manage.pause') : t('manage.resume')}
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            <h2 className="font-display text-lg text-cocoa">{t('manage.link')}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={machine.shareEnabled ? 'info' : 'off'}>{machine.shareEnabled ? t('manage.linkOn') : t('manage.linkOff')}</Badge>
              <Button onClick={() => patch.mutate({ shareEnabled: !machine.shareEnabled })} disabled={patch.isPending}>
                {machine.shareEnabled ? t('manage.linkDisable') : t('manage.linkEnable')}
              </Button>
              <Button onClick={() => regen.mutate()} disabled={regen.isPending}>
                {t('manage.linkRegenerate')}
              </Button>
            </div>
            {machine.shareEnabled && <CopyLink url={url} />}
          </div>
          {machine.type !== 'fixed' && prob.data && (
            <Segmented<ProbabilityMode>
              label={t('manage.probability')}
              value={prob.data}
              options={[
                { value: 'uniform', label: t('manage.prob.uniform') },
                { value: 'weighted', label: t('manage.prob.weighted') },
              ]}
              onChange={(v) => patch.mutate({ probabilityMode: v })}
            />
          )}
          <InlineError error={patch.error ?? regen.error} />
        </Card>

        <section aria-labelledby="listings-h" className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 id="listings-h" className="font-display text-xl text-cocoa">
              {t('manage.listings')}
            </h2>
            <Button variant="primary" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
              + {t('manage.addListing')}
            </Button>
          </div>
          {adding && (
            <Card>
              <AddListing machineId={machineId} />
            </Card>
          )}
          {listings.isPending ? (
            <Loading />
          ) : listings.error ? (
            <ErrorState error={listings.error} onRetry={() => listings.refetch()} />
          ) : listings.data.length === 0 ? (
            <EmptyState
              message={t('manage.noListings')}
              cta={
                <LinkButton to="/workshop/new" variant="primary">
                  {t('workshop.new')}
                </LinkButton>
              }
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {listings.data.map((l) => (
                <ListingRow key={l.id} listing={l} machineId={machineId} showWeight={prob.data === 'weighted'} resolve={resolve} />
              ))}
            </ul>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <ConfirmButton label={t('manage.deleteMachine')} message={t('manage.deleteMachineConfirm')} onConfirm={() => del.mutate()} />
          <InlineError error={del.error} />
        </section>
      </div>
    </Page>
  );
}

function AddListing({ machineId }: { machineId: string }) {
  const t = useT();
  const api = useApi();
  const goods = useQuery({ queryKey: qk.goods, queryFn: () => api.listGoods() });
  const [goodsId, setGoodsId] = useState('');
  if (goods.isPending) return <Loading />;
  if (goods.error) return <ErrorState error={goods.error} onRetry={() => goods.refetch()} />;
  if (goods.data.length === 0)
    return (
      <EmptyState
        message={t('workshop.empty')}
        cta={
          <LinkButton to="/workshop/new" variant="primary">
            {t('workshop.emptyCta')}
          </LinkButton>
        }
      />
    );
  return (
    <div className="flex flex-col gap-3">
      <SelectField
        label={t('manage.chooseGoods')}
        value={goodsId}
        onChange={(e) => setGoodsId(e.target.value)}
        options={[{ value: '', label: '—' }, ...goods.data.map((g) => ({ value: g.id, label: `${g.config.name} · ${t(`goods.${g.type}` as DictKey)}` }))]}
      />
      {goodsId && <RegisterToMachine key={goodsId} goodsId={goodsId} machineId={machineId} />}
    </div>
  );
}

function ListingRow({
  listing,
  machineId,
  showWeight,
  resolve,
}: {
  listing: Listing;
  machineId: string;
  showWeight: boolean;
  resolve: ReturnType<typeof useImageResolver>;
}) {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const [price, setPrice] = useState(listing.price);
  const [weight, setWeight] = useState(listing.weight);
  const [rarity, setRarity] = useState<Rarity | 'none'>(listing.rarity ?? 'none');
  const [category, setCategory] = useState(listing.category ?? '');
  const [qty, setQty] = useState(5);
  const replace = (l: Listing) =>
    qc.setQueryData<Listing[]>(qk.listings(machineId), (old) => (old ?? []).map((x) => (x.id === l.id ? { ...x, ...l, goods: l.goods ?? x.goods } : x)));
  const update = useMutation({
    mutationFn: () =>
      api.updateListing(listing.id, { price, weight, rarity: rarity === 'none' ? null : rarity, category: category.trim() || null }),
    onSuccess: replace,
  });
  const restock = useMutation({ mutationFn: () => api.restock(listing.id, qty), onSuccess: replace });
  const remove = useMutation({
    mutationFn: () => api.deleteListing(listing.id),
    onSuccess: () => qc.setQueryData<Listing[]>(qk.listings(machineId), (old) => (old ?? []).filter((x) => x.id !== listing.id)),
  });
  const soldOut = listing.stock === 0;
  const name = listing.goods?.config.name ?? '—';
  const dirty =
    price !== listing.price || weight !== listing.weight || (rarity === 'none' ? null : rarity) !== listing.rarity || (category.trim() || null) !== listing.category;
  const valid = isPositiveInt(price, LIMITS.priceMax) && isPositiveInt(weight, WEIGHT_MAX);

  return (
    <Card as="li" className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        {listing.goods && <GoodsThumb config={listing.goods.config} resolve={resolve} className="h-16 w-16 shrink-0" />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{name}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-cocoa">
            {listing.goods && t(`goods.${listing.goods.type}` as DictKey)}
            <span>· {t('manage.stock')} {listing.stock}</span>
            <span>· {t('manage.sold', { n: listing.soldCount })}</span>
            {soldOut && <Badge tone="off">{t('manage.soldOut')}</Badge>}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <NumberField label={t('manage.price')} value={price} min={1} max={LIMITS.priceMax} onChange={setPrice} error={isPositiveInt(price, LIMITS.priceMax) ? undefined : t('error.VALIDATION')} />
        {showWeight && <NumberField label={t('manage.weight')} value={weight} min={1} max={WEIGHT_MAX} onChange={setWeight} />}
        <SelectField
          label={t('manage.rarity')}
          value={rarity}
          onChange={(e) => setRarity(e.target.value as Rarity | 'none')}
          options={RARITIES.map((r) => ({ value: r, label: t(`rarity.${r}` as DictKey) }))}
        />
        <TextField label={t('manage.category')} value={category} maxLength={20} onChange={(e) => setCategory(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Button variant="primary" disabled={!dirty || !valid || update.isPending} onClick={() => update.mutate()}>
          {t('common.save')}
        </Button>
        <div className="w-32">
          <NumberField label={t('manage.restockQty')} value={qty} min={1} max={LIMITS.stockMax} onChange={setQty} />
        </div>
        <Button disabled={!isNonNegativeInt(qty) || qty < 1 || restock.isPending} onClick={() => restock.mutate()}>
          {t('manage.restock')}
        </Button>
        <ConfirmButton label={t('manage.removeListing')} message={name} onConfirm={() => remove.mutate()} />
      </div>
      <InlineError error={update.error ?? restock.error ?? remove.error} />
    </Card>
  );
}
