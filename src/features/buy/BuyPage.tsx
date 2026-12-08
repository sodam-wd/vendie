import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LIMITS,
  isPositiveInt,
  type BuySession,
  type Purchase,
  type PurchaseSelection,
  type SharedListing,
  type SharedMachine,
} from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk, useSession } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { playSound } from '../sound/sound';
import { errorCode } from '../common/errors';
import { GoodsThumb } from '../common/GoodsThumb';
import { useImageResolver } from '../common/images';
import { Badge, Button, Card, EmptyState, ErrorState, InlineError, LinkButton, Loading, NumberField, Page, cx } from '../common/ui';
import { MachineStage, type GoodsLike } from '../scene-bridge';

type Dropping = { purchaseId: string; goods: GoodsLike } | null;
import { usePrefersReducedMotion } from '../scene-bridge/Stage';

interface FlowHandlers {
  onDropComplete: (id: string) => void;
  onOutlet: () => void;
  onSelect: (id: string) => void;
  onCategory: (c: string) => void;
  onRandom: () => void;
}

type Phase = 'budget' | 'pick' | 'processing' | 'dropping' | 'outlet' | 'claiming' | 'receipt' | 'finished';

/** Safety net: if the 3D drop never reports completion (e.g. no WebGL), move on. */
const DROP_FALLBACK_MS = 3500;

export function newRequestId(): string {
  return crypto.randomUUID();
}

/** Lowest price among in-stock listings, or null when everything is sold out. */
export function minPrice(listings: SharedListing[]): number | null {
  const avail = listings.filter((l) => l.stock > 0).map((l) => l.price);
  return avail.length ? Math.min(...avail) : null;
}

/** Highest price among in-stock listings (a draw may pick it; budget is checked after the draw). */
export function maxPrice(listings: SharedListing[]): number | null {
  const avail = listings.filter((l) => l.stock > 0).map((l) => l.price);
  return avail.length ? Math.max(...avail) : null;
}

function PriceRange({ listings, remaining }: { listings: SharedListing[]; remaining: number }) {
  const t = useT();
  const lo = minPrice(listings);
  const hi = maxPrice(listings);
  if (lo === null || hi === null) return null;
  return (
    <>
      <span>{lo === hi ? t('common.coins', { n: lo }) : t('buy.priceRange', { min: lo, max: hi })}</span>
      {hi > remaining && lo <= remaining && (
        <span className="block text-[11px] font-normal">
          <span aria-hidden>▲ </span>
          {t('buy.mayFail')}
        </span>
      )}
    </>
  );
}

export function BuyPage() {
  const { token = '' } = useParams();
  const t = useT();
  const api = useApi();
  const { data: session, isPending: sessionPending } = useSession();
  const shared = useQuery({
    queryKey: qk.sharedMachine(token),
    queryFn: () => api.getSharedMachine(token),
    retry: (n, e) => n < 2 && ['NETWORK', 'UNKNOWN'].includes(errorCode(e)),
  });

  if (shared.isPending || sessionPending) return <Loading />;
  if (shared.error)
    return (
      <Page title={t('error.title')}>
        <ErrorState error={shared.error} onRetry={() => shared.refetch()} />
      </Page>
    );
  return <MachineScreen token={token} data={shared.data} loggedIn={!!session} />;
}

function MachineScreen({ token, data, loggedIn }: { token: string; data: SharedMachine; loggedIn: boolean }) {
  const t = useT();
  const resolve = useImageResolver(null, data.imageUrls, false);
  const listingsForStage = useMemo(
    () => data.listings.map((l) => ({ id: l.id, goods: { type: l.goods.type, config: l.goods.config }, stock: l.stock })),
    [data.listings],
  );
  const [dropping, setDropping] = useState<Dropping>(null);
  const flow = useRef<FlowHandlers | null>(null);
  const paused = data.machine.status === 'paused';
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const categories = useMemo(
    () => (data.machine.type === 'category' ? [...new Set(data.listings.map((l) => l.category).filter((c): c is string => !!c))] : undefined),
    [data],
  );

  return (
    <Page wide title={t('buy.title', { owner: data.ownerNickname })}>
      <p className="-mt-2 mb-3 font-display text-lg text-cocoa">{data.machine.name}</p>
      <div className="grid gap-4 lg:grid-cols-[1fr_minmax(300px,420px)]">
        <MachineStage
          label={`${data.machine.name} 3D`}
          config={data.machine.config}
          listings={listingsForStage}
          resolve={resolve}
          className="h-[380px] sm:h-[520px]"
          dropping={dropping}
          onDropComplete={(id) => flow.current?.onDropComplete(id)}
          onOutletClick={() => flow.current?.onOutlet()}
          onSelectListing={(id) => flow.current?.onSelect(id)}
          categories={categories}
          onCategoryClick={(cat) => flow.current?.onCategory(cat)}
          onButtonClick={() => flow.current?.onRandom()}
          selectedListingId={selectedId}
          disabled={!loggedIn || paused}
          fallback={<p className="text-xs">{t('buy.pick')} →</p>}
        />
        <div className="flex flex-col gap-3">
          {paused && (
            <p role="status" className="rounded-xl border-2 border-cocoa/30 bg-butter/60 p-3 text-sm">
              <span aria-hidden>▲ </span>
              {t('buy.paused')}
            </p>
          )}
          {!loggedIn ? (
            <GuestPanel token={token} data={data} />
          ) : paused ? (
            <ListingList data={data} resolve={resolve} />
          ) : (
            <BuyFlow token={token} data={data} resolve={resolve} setDropping={setDropping} flowRef={flow} selectedId={selectedId} setSelectedId={setSelectedId} />
          )}
        </div>
      </div>
    </Page>
  );
}

function GuestPanel({ token, data }: { token: string; data: SharedMachine }) {
  const t = useT();
  const resolve = useImageResolver(null, data.imageUrls, false);
  return (
    <>
      <Card className="flex flex-col gap-2">
        <p className="text-sm">
          {t('common.readOnly')}
        </p>
        <LinkButton to={`/login?next=${encodeURIComponent(`/m/${token}`)}`} variant="primary">
          {t('common.loginToBuy')}
        </LinkButton>
      </Card>
      <ListingList data={data} resolve={resolve} />
    </>
  );
}

function ListingList({ data, resolve }: { data: SharedMachine; resolve: ReturnType<typeof useImageResolver> }) {
  const t = useT();
  if (!data.listings.length) return <EmptyState message={t('buy.empty')} />;
  return (
    <ul className="grid grid-cols-2 gap-2">
      {data.listings.map((l) => (
        <Card as="li" key={l.id} className="flex flex-col gap-1 p-2">
          <GoodsThumb config={l.goods.config} resolve={resolve} className="h-24" />
          <p className="truncate text-sm font-semibold">{l.goods.config.name}</p>
          <p className="text-xs">{t('common.coins', { n: l.price })}</p>
          {l.stock === 0 ? <Badge tone="off">{t('buy.soldOut')}</Badge> : <span className="text-xs text-cocoa">{t('buy.stockLeft', { n: l.stock })}</span>}
        </Card>
      ))}
    </ul>
  );
}

function BuyFlow({
  token,
  data,
  resolve,
  setDropping,
  flowRef,
  selectedId,
  setSelectedId,
}: {
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  token: string;
  data: SharedMachine;
  resolve: ReturnType<typeof useImageResolver>;
  setDropping: (d: Dropping) => void;
  flowRef: MutableRefObject<FlowHandlers | null>;
}) {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const reduced = usePrefersReducedMotion();
  const open = useQuery({ queryKey: qk.openSession(token), queryFn: () => api.getOpenSession(token) });
  const [buySession, setBuySession] = useState<BuySession | null>(null);
  const [phase, setPhase] = useState<Phase>('budget');
  const [budget, setBudget] = useState(1000);
  const [current, setCurrent] = useState<Purchase | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [restored, setRestored] = useState(false);
  const requestId = useRef<string | null>(null);
  const restoredFor = useRef<string | null>(null);

  // resume an open session after refresh, including unclaimed purchases
  useEffect(() => {
    const s = open.data;
    if (!s || restoredFor.current === s.id) return;
    restoredFor.current = s.id;
    setBuySession(s);
    setRemaining(s.remaining);
    setPhase('pick');
    void api.listUnclaimed(s.id).then((list) => {
      if (list.length) {
        setCurrent(list[0]);
        setRestored(true);
        setPhase('outlet');
      }
    }, () => undefined);
  }, [open.data, api]);

  const start = useMutation({
    mutationFn: () => api.startSession(token, budget),
    onSuccess: (s) => {
      setBuySession(s);
      setRemaining(s.remaining);
      setPhase('pick');
      qc.setQueryData(qk.openSession(token), s);
    },
  });

  const refreshStock = () => void qc.invalidateQueries({ queryKey: qk.sharedMachine(token) });

  const buy = async (selection: PurchaseSelection) => {
    if (!buySession) return;
    setError(null);
    setPhase('processing');
    // the same requestId is reused when retrying after a network failure, so a
    // purchase that actually went through is never duplicated
    requestId.current ??= newRequestId();
    try {
      const r = await api.purchase(buySession.id, selection, requestId.current);
      requestId.current = null;
      playSound('coin');
      setCurrent(r.purchase);
      setRemaining(r.remaining);
      setPhase('dropping');
      setDropping({
        purchaseId: r.purchase.id,
        goods: { type: r.purchase.goodsSnapshot.type, config: r.purchase.goodsSnapshot.config, imageUrls: r.purchase.goodsSnapshot.imageUrls },
      });
      refreshStock();
    } catch (e) {
      const code = errorCode(e);
      if (code !== 'NETWORK') requestId.current = null;
      setError(e);
      if (code === 'SESSION_CLOSED') {
        setBuySession(null);
        qc.setQueryData(qk.openSession(token), null);
        setPhase('budget');
      } else {
        setPhase('pick');
      }
      if (code === 'SOLD_OUT' || code === 'MACHINE_PAUSED' || code === 'LINK_DISABLED') refreshStock();
    }
  };

  const dropDone = (id?: string) => {
    if (id && current && id !== current.id) return;
    setPhase((p) => {
      if (p !== 'dropping') return p;
      playSound('drop');
      return 'outlet';
    });
  };

  useEffect(() => {
    if (phase !== 'dropping') return;
    const timer = setTimeout(() => dropDone(), reduced ? 0 : DROP_FALLBACK_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, reduced]);

  const claim = async () => {
    if (!current || phase !== 'outlet') return;
    setPhase('claiming');
    setError(null);
    try {
      const p = await api.claim(current.id);
      setCurrent(p);
      setDropping(null);
      setRestored(false);
      setPhase('receipt');
      void qc.invalidateQueries({ queryKey: qk.purchases });
    } catch (e) {
      setError(e);
      setPhase('outlet');
    }
  };

  const finish = useMutation({
    mutationFn: () => api.finishSession(buySession!.id),
    onSuccess: () => {
      qc.setQueryData(qk.openSession(token), null);
      setBuySession(null);
      setPhase('finished');
    },
  });

  flowRef.current = {
    onDropComplete: (id) => dropDone(id),
    onOutlet: () => void claim(),
    onSelect: (id) => {
      if (phase !== 'pick') return;
      setSelectedId(id);
      document.getElementById(`listing-${id}`)?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
    },
    onCategory: (cat) => {
      if (phase === 'pick') void buy({ mode: 'category', category: cat });
    },
    onRandom: () => {
      if (phase === 'pick' && data.machine.type === 'random') void buy({ mode: 'random' });
    },
  };

  if (open.isPending) return <Loading />;

  if (phase === 'finished')
    return (
      <Card className="flex flex-col gap-3">
        <p role="status">{t('buy.finished')}</p>
        <div className="flex flex-wrap gap-2">
          <LinkButton to="/collection" variant="primary">
            {t('buy.toCollection')}
          </LinkButton>
          <Button onClick={() => setPhase('budget')}>{t('buy.newSession')}</Button>
        </div>
      </Card>
    );

  if (phase === 'budget' || !buySession)
    return (
      <Card as="section">
        <h2 className="mb-2 font-display text-xl text-cocoa">{t('buy.budget.title')}</h2>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (isPositiveInt(budget, LIMITS.budgetMax)) start.mutate();
          }}
        >
          <NumberField
            label={t('buy.budget.label')}
            value={budget}
            min={1}
            max={LIMITS.budgetMax}
            onChange={setBudget}
            hint={t('buy.budget.hint')}
            error={isPositiveInt(budget, LIMITS.budgetMax) ? undefined : t('error.VALIDATION')}
          />
          <InlineError error={start.error ?? error} />
          <Button type="submit" variant="primary" disabled={start.isPending || !isPositiveInt(budget, LIMITS.budgetMax)}>
            {t('buy.budget.start')}
          </Button>
        </form>
      </Card>
    );

  const coinBar = (
    <div className="flex items-center justify-between rounded-full border-2 border-cocoa/30 bg-butter/60 px-4 py-2">
      <span className="text-sm font-semibold">{t('buy.remaining')}</span>
      <span aria-live="polite" data-testid="remaining" className="font-display text-xl tabular-nums">
        {t('common.coins', { n: remaining })}
      </span>
    </div>
  );

  if (phase === 'processing' || phase === 'dropping')
    return (
      <div className="flex flex-col gap-3">
        {coinBar}
        <Card>
          <p role="status" aria-live="polite" className="flex items-center gap-2">
            <span aria-hidden className="inline-block h-4 w-4 animate-bounce rounded-full bg-pink" />
            {phase === 'processing' ? t('buy.processing') : t('buy.dropping')}
          </p>
        </Card>
      </div>
    );

  if ((phase === 'outlet' || phase === 'claiming') && current)
    return (
      <div className="flex flex-col gap-3">
        {coinBar}
        <Card className="flex flex-col items-center gap-3 text-center">
          {restored && <p role="status">{t('buy.unclaimedRestored')}</p>}
          <p>{t('buy.outletHint')}</p>
          <button
            type="button"
            onClick={() => void claim()}
            disabled={phase === 'claiming'}
            className="flex min-h-24 w-full max-w-xs flex-col items-center justify-center gap-1 rounded-2xl border-4 border-dashed border-cocoa bg-cocoa/10 p-3 font-display text-lg text-cocoa hover:bg-pink/40 disabled:opacity-60"
          >
            <span aria-hidden className={cx('text-3xl', !restored && 'motion-safe:animate-bounce')}>
              ⬇
            </span>
            {t('buy.outlet')}
          </button>
          <InlineError error={error} />
        </Card>
      </div>
    );

  if (phase === 'receipt' && current)
    return (
      <div className="flex flex-col gap-3">
        {coinBar}
        <Receipt purchase={current} remaining={remaining} />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => setPhase('pick')}>
            {t('buy.again')}
          </Button>
          <Button onClick={() => finish.mutate()} disabled={finish.isPending}>
            {t('buy.finish')}
          </Button>
        </div>
        <InlineError error={finish.error} />
      </div>
    );

  // pick
  const type = data.machine.type;
  const listings = data.listings;
  const lowest = minPrice(listings);
  return (
    <div className="flex flex-col gap-3">
      {coinBar}
      <InlineError error={error} />
      {!listings.length ? (
        <EmptyState message={t('buy.empty')} />
      ) : lowest === null && type !== 'fixed' ? (
        <p role="status" className="rounded-xl bg-cocoa/10 p-3">
          <span aria-hidden>✕ </span>
          {t('buy.allSoldOut')}
        </p>
      ) : type === 'fixed' ? (
        <section aria-labelledby="pick-h">
          <h2 id="pick-h" className="mb-2 font-display text-lg text-cocoa">
            {t('buy.pick')}
          </h2>
          {lowest === null && (
            <p role="status" className="mb-2 rounded-xl bg-cocoa/10 p-3">
              <span aria-hidden>✕ </span>
              {t('buy.allSoldOut')}
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {listings.map((l) => {
              const soldOut = l.stock === 0;
              const poor = !soldOut && l.price > remaining;
              return (
                <Card as="li" key={l.id} id={`listing-${l.id}`} className={cx('flex scroll-mt-20 items-center gap-3 p-2', selectedId === l.id && 'ring-4 ring-pink')}>
                  <GoodsThumb config={l.goods.config} resolve={resolve} className="h-16 w-16 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{l.goods.config.name}</p>
                    <p className="flex flex-wrap items-center gap-1 text-xs">
                      <span>{t('common.coins', { n: l.price })}</span>
                      {l.rarity && <Badge tone="info">{t(`rarity.${l.rarity}` as DictKey)}</Badge>}
                      {soldOut ? <Badge tone="off">{t('buy.soldOut')}</Badge> : <span className="text-cocoa">{t('buy.stockLeft', { n: l.stock })}</span>}
                      {poor && <Badge tone="warn">{t('buy.notEnough')}</Badge>}
                    </p>
                  </div>
                  <Button
                    variant="primary"
                    disabled={soldOut || poor}
                    onClick={() => void buy({ mode: 'fixed', listingId: l.id })}
                    aria-label={`${l.goods.config.name}: ${t('buy.insertCoin', { price: l.price })}`}
                  >
                    {soldOut ? t('buy.soldOut') : poor ? t('buy.notEnough') : t('buy.insertCoin', { price: l.price })}
                  </Button>
                </Card>
              );
            })}
          </ul>
        </section>
      ) : type === 'category' ? (
        <CategoryButtons listings={listings} remaining={remaining} onPick={(category) => void buy({ mode: 'category', category })} />
      ) : (
        <Card className="flex flex-col items-center gap-2">
          <p className="text-center text-sm text-cocoa">
            <PriceRange listings={listings} remaining={remaining} />
          </p>
          <Button variant="primary" className="min-h-16 px-8 text-lg" disabled={lowest! > remaining} onClick={() => void buy({ mode: 'random' })}>
            {lowest! > remaining ? t('buy.notEnough') : t('buy.random')}
          </Button>
          {lowest! > remaining && <Badge tone="warn">{t('error.INSUFFICIENT_BUDGET')}</Badge>}
        </Card>
      )}
      <Button onClick={() => finish.mutate()} disabled={finish.isPending}>
        {t('buy.finish')}
      </Button>
    </div>
  );
}

function CategoryButtons({ listings, remaining, onPick }: { listings: SharedListing[]; remaining: number; onPick: (c: string) => void }) {
  const t = useT();
  const groups = useMemo(() => {
    const m = new Map<string, SharedListing[]>();
    for (const l of listings) {
      const key = l.category ?? '—';
      m.set(key, [...(m.get(key) ?? []), l]);
    }
    return [...m.entries()];
  }, [listings]);
  return (
    <section aria-labelledby="cat-h">
      <h2 id="cat-h" className="mb-2 font-display text-lg text-cocoa">
        {t('buy.pickCategory')}
      </h2>
      <ul className="grid grid-cols-2 gap-2">
        {groups.map(([cat, ls]) => {
          const low = minPrice(ls);
          const soldOut = low === null;
          const poor = !soldOut && low! > remaining;
          return (
            <li key={cat}>
              <Button variant="primary" className="h-auto min-h-16 w-full flex-col py-2" disabled={soldOut || poor || cat === '—'} onClick={() => onPick(cat)}>
                <span className="text-base">{cat}</span>
                <span className="text-xs font-normal">
                  {soldOut ? t('buy.soldOut') : poor ? t('buy.notEnough') : <PriceRange listings={ls} remaining={remaining} />}
                </span>
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function Receipt({ purchase, remaining }: { purchase: Purchase; remaining?: number }) {
  const t = useT();
  const g = purchase.goodsSnapshot;
  const resolve = useImageResolver(null, g.imageUrls, false);
  return (
    <Card as="article" className="flex flex-col gap-2 border-dashed font-mono text-sm">
      <h3 className="text-center font-display text-xl text-cocoa">
        {t('buy.received')} · {t('buy.receipt')}
      </h3>
      <GoodsThumb config={g.config} resolve={resolve} className="mx-auto h-32" />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>{t('buy.receipt.item')}</dt>
        <dd className="text-right">
          {g.config.name} ({t(`goods.${g.type}` as DictKey)})
        </dd>
        {purchase.rarity && (
          <>
            <dt>{t('manage.rarity')}</dt>
            <dd className="text-right">{t(`rarity.${purchase.rarity}` as DictKey)}</dd>
          </>
        )}
        <dt>{t('buy.receipt.machine')}</dt>
        <dd className="text-right">{purchase.machineName}</dd>
        <dt>{t('buy.receipt.price')}</dt>
        <dd className="text-right">{t('common.coins', { n: purchase.price })}</dd>
        {remaining !== undefined && (
          <>
            <dt>{t('buy.receipt.remaining')}</dt>
            <dd className="text-right">{t('common.coins', { n: remaining })}</dd>
          </>
        )}
        <dt>{t('buy.receipt.date')}</dt>
        <dd className="text-right">{new Date(purchase.createdAt).toLocaleString()}</dd>
      </dl>
    </Card>
  );
}
