import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  defaultCabinetConfig,
  type Cabinet,
  type CabinetConfig,
  type CabinetType,
  type Placement,
  type Purchase,
  type Transform,
} from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { createHistoryStore, setIn } from '../editor/history';
import { useAutosave, useEditorShortcuts } from '../editor/useAutosave';
import { GoodsThumb } from '../common/GoodsThumb';
import { useImageResolver } from '../common/images';
import { SurfaceEditor } from '../common/SurfaceEditor';
import { ShelfEditor } from '../common/ShelfEditor';
import {
  Badge,
  Button,
  Card,
  ColorField,
  ConfirmButton,
  CopyLink,
  EmptyState,
  ErrorState,
  InlineError,
  LinkButton,
  Loading,
  Page,
  RangeField,
  SaveIndicator,
  TextField,
  Toggle,
  cx,
  shareUrl,
} from '../common/ui';
import { CabinetStage, cabinetBounds, suggestPlacement, type CabinetItemView } from '../scene-bridge';

export const CABINET_TYPES: CabinetType[] = ['glass', 'pegboard', 'open', 'scrapboard'];
type CabinetWithPlacements = Cabinet & { placements: Placement[] };

export function CabinetsListPage() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const cabinets = useQuery({ queryKey: qk.cabinets, queryFn: () => api.listCabinets() });
  const [type, setType] = useState<CabinetType>('glass');
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => api.createCabinet(type, defaultCabinetConfig(type, name.trim() || t(`cabinets.type.${type}` as DictKey))),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: qk.cabinets });
      navigate(`/cabinets/${c.id}`);
    },
  });
  return (
    <Page title={t('cabinets.title')}>
      <div className="grid gap-4 md:grid-cols-2">
        <Card as="section">
          <h2 className="mb-3 font-display text-xl text-cocoa">{t('cabinets.emptyCta')}</h2>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">{t('cabinets.title')}</legend>
              <div className="grid grid-cols-2 gap-2">
                {CABINET_TYPES.map((ct) => (
                  <label
                    key={ct}
                    className={cx(
                      'flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border-2 p-2 text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-cocoa',
                      type === ct ? 'border-cocoa bg-butter font-bold' : 'border-cocoa/20 bg-white',
                    )}
                  >
                    <input type="radio" name="cabinet-type" className="h-5 w-5 accent-cocoa" checked={type === ct} onChange={() => setType(ct)} />
                    {t(`cabinets.type.${ct}` as DictKey)}
                  </label>
                ))}
              </div>
            </fieldset>
            <TextField label={t('common.name')} value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
            <InlineError error={create.error} />
            <Button type="submit" variant="primary" disabled={create.isPending}>
              {t('common.create')}
            </Button>
          </form>
        </Card>
        <section>
          {cabinets.isPending ? (
            <Loading />
          ) : cabinets.error ? (
            <ErrorState error={cabinets.error} onRetry={() => cabinets.refetch()} />
          ) : cabinets.data.length === 0 ? (
            <EmptyState message={t('cabinets.empty')} />
          ) : (
            <ul className="flex flex-col gap-2">
              {cabinets.data.map((c) => (
                <Card as="li" key={c.id} className="flex items-center justify-between gap-2">
                  <span>
                    <span className="block font-semibold">{c.config.name}</span>
                    <span className="block text-xs text-cocoa">
                      {t(`cabinets.type.${c.type}` as DictKey)} · {c.placements.length}
                    </span>
                  </span>
                  <LinkButton to={`/cabinets/${c.id}`}>{t('common.edit')}</LinkButton>
                </Card>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Page>
  );
}

export const useCabinetEditor = createHistoryStore<CabinetConfig>();

export function CabinetEditorPage() {
  const { cabinetId = '' } = useParams();
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const cabinets = useQuery({ queryKey: qk.cabinets, queryFn: () => api.listCabinets() });
  const purchases = useQuery({ queryKey: qk.purchases, queryFn: () => api.listPurchases() });
  const cabinet = cabinets.data?.find((c) => c.id === cabinetId);
  const cfg = useCabinetEditor((s) => s.present);
  const edit = useCabinetEditor((s) => s.edit);
  const undo = useCabinetEditor((s) => s.undo);
  const redo = useCabinetEditor((s) => s.redo);
  const canUndo = useCabinetEditor((s) => s.past.length > 0);
  const canRedo = useCabinetEditor((s) => s.future.length > 0);
  const version = useRef(0);
  const loaded = useRef<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, Transform>>({});
  const moveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    if (!cabinet || loaded.current === cabinet.id) return;
    useCabinetEditor.getState().reset(structuredClone(cabinet.config));
    version.current = cabinet.version;
    loaded.current = cabinet.id;
  }, [cabinet]);

  const replace = (c: Cabinet) =>
    qc.setQueryData<CabinetWithPlacements[]>(qk.cabinets, (old) => (old ?? []).map((x) => (x.id === c.id ? { ...x, ...c, placements: x.placements } : x)));
  const save = async (config: CabinetConfig) => {
    const c = await api.updateCabinet(cabinetId, { config }, version.current);
    version.current = c.version;
    replace(c);
  };
  const autosave = useAutosave(useCabinetEditor, save, { enabled: !!cabinet });
  useEditorShortcuts({ undo, redo, save: () => void autosave.saveNow() });

  const share = useMutation({
    mutationFn: (enabled: boolean) => api.updateCabinet(cabinetId, { shareEnabled: enabled }, version.current),
    onSuccess: (c) => {
      version.current = c.version;
      replace(c);
    },
  });
  const del = useMutation({
    mutationFn: () => api.deleteCabinet(cabinetId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.cabinets });
      navigate('/cabinets');
    },
  });
  const place = useMutation({
    mutationFn: (purchaseId: string) =>
      api.place(cabinetId, purchaseId, suggestPlacement(useCabinetEditor.getState().present ?? cabinet!.config, items.map((i) => i.transform))),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.cabinets }),
  });
  const remove = useMutation({
    mutationFn: (placementId: string) => api.removePlacement(placementId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.cabinets }),
  });
  const move = useMutation({
    mutationFn: ({ id, tr }: { id: string; tr: Transform }) => api.movePlacement(id, tr),
    onSuccess: (pl) =>
      qc.setQueryData<CabinetWithPlacements[]>(qk.cabinets, (old) =>
        (old ?? []).map((c) => (c.id === cabinetId ? { ...c, placements: c.placements.map((x) => (x.id === pl.id ? pl : x)) } : c)),
      ),
  });
  const moveDebounced = (id: string, tr: Transform) => {
    setOverrides((o) => ({ ...o, [id]: tr }));
    clearTimeout(moveTimers.current[id]);
    moveTimers.current[id] = setTimeout(() => move.mutate({ id, tr }), 400);
  };

  const byPurchase = useMemo(() => new Map((purchases.data ?? []).map((p) => [p.id, p])), [purchases.data]);
  const allUrls = useMemo(() => Object.assign({}, ...(purchases.data ?? []).map((p) => p.goodsSnapshot.imageUrls)) as Record<string, string>, [purchases.data]);
  const resolve = useImageResolver(cfg, allUrls);
  const items: (CabinetItemView & { placement: Placement; purchase: Purchase })[] = useMemo(
    () =>
      (cabinet?.placements ?? [])
        .map((pl) => {
          const p = byPurchase.get(pl.purchaseId);
          return p
            ? { id: pl.id, goods: { type: p.goodsSnapshot.type, config: p.goodsSnapshot.config }, transform: overrides[pl.id] ?? pl.transform, placement: pl, purchase: p }
            : null;
        })
        .filter((x): x is NonNullable<typeof x> => !!x),
    [cabinet, byPurchase, overrides],
  );
  const displayedIds = useMemo(() => {
    const s = new Set<string>();
    for (const c of cabinets.data ?? []) for (const pl of c.placements) s.add(pl.purchaseId);
    return s;
  }, [cabinets.data]);
  const available = (purchases.data ?? []).filter((p) => p.claimedAt && !displayedIds.has(p.id));

  if (cabinets.isPending) return <Loading />;
  if (cabinets.error) return <ErrorState error={cabinets.error} onRetry={() => cabinets.refetch()} />;
  if (!cabinet) return <ErrorState error={{ code: 'NOT_FOUND' }} />;
  if (!cfg) return <Loading />;

  const set = (path: (string | number)[], key?: string) => (v: unknown) => edit((c) => setIn(c, path, v), key ?? path.join('.'));
  const sel = items.find((i) => i.id === selected);
  const bounds = cabinetBounds(cabinet.type);

  return (
    <Page
      wide
      title={cfg.name || t('cabinets.title')}
      actions={
        <>
          <Button onClick={undo} disabled={!canUndo}>
            <span aria-hidden>↶</span> {t('common.undo')}
          </Button>
          <Button onClick={redo} disabled={!canRedo}>
            <span aria-hidden>↷</span> {t('common.redo')}
          </Button>
          <Button variant="primary" onClick={() => void autosave.saveNow()}>
            {t('common.save')}
          </Button>
          <SaveIndicator status={autosave.status} />
        </>
      }
    >
      <InlineError error={autosave.error} />
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-3">
          <CabinetStage
            label={`${cfg.name} 3D`}
            config={cfg}
            items={items}
            editable
            selectedId={selected}
            onSelect={setSelected}
            onTransformChange={(id, tr) => moveDebounced(id, tr)}
            resolve={resolve}
            className="h-[380px] sm:h-[480px]"
          />
          <p className="text-xs text-cocoa">{t('cabinets.zoomHint')}</p>
          <Card as="section">
            <h2 className="mb-2 font-display text-lg text-cocoa">{t('cabinets.items')}</h2>
            {items.length === 0 ? (
              <p className="text-sm">{t('cabinets.noItems')}</p>
            ) : (
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {items.map((it) => (
                  <li key={it.id}>
                    <button
                      type="button"
                      aria-pressed={selected === it.id}
                      onClick={() => setSelected(it.id)}
                      className={cx('w-full rounded-xl border-2 bg-white p-1', selected === it.id ? 'border-cocoa ring-2 ring-pink' : 'border-cocoa/20')}
                    >
                      <GoodsThumb config={it.goods.config} resolve={resolve} className="h-16" />
                      <span className="block truncate text-xs">{it.goods.config.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {sel && (
              <div className="mt-3 flex flex-col gap-2 rounded-xl border-2 border-cocoa/20 p-2">
                <p className="font-semibold">{sel.goods.config.name}</p>
                {(['x', 'y', 'z'] as const).map((axis, i) => (
                  <RangeField
                    key={axis}
                    label={t(`cabinets.${axis}`)}
                    min={bounds.min[i]}
                    max={bounds.max[i]}
                    value={sel.transform.position[i]}
                    onChange={(v) => moveDebounced(sel.id, setIn(sel.transform, ['position', i], v))}
                  />
                ))}
                <RangeField label={t('workshop.scale')} min={bounds.minScale ?? 0.3} max={bounds.maxScale ?? 3} value={sel.transform.scale[0]} onChange={(v) => moveDebounced(sel.id, { ...sel.transform, scale: [v, v, v] })} />
                <RangeField
                  label={t('workshop.rotation')}
                  min={-180}
                  max={180}
                  step={1}
                  value={Math.round((sel.transform.rotation[1] * 180) / Math.PI)}
                  format={(v) => `${v}°`}
                  onChange={(v) => moveDebounced(sel.id, setIn(sel.transform, ['rotation', 1], (v * Math.PI) / 180))}
                />
                <Button
                  variant="danger"
                  onClick={() => {
                    remove.mutate(sel.id);
                    setSelected(null);
                  }}
                >
                  {t('cabinets.remove')}
                </Button>
              </div>
            )}
            <InlineError error={remove.error ?? move.error} />
          </Card>
          <Card as="section">
            <h2 className="mb-2 font-display text-lg text-cocoa">{t('cabinets.addFromCollection')}</h2>
            {available.length === 0 ? (
              <p className="text-sm text-cocoa">
                {(purchases.data ?? []).some((p) => p.claimedAt) ? t('cabinets.allDisplayed') : t('collection.empty')}
              </p>
            ) : (
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {available.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => place.mutate(p.id)}
                      disabled={place.isPending}
                      className="w-full rounded-xl border-2 border-cocoa/20 bg-white p-1 hover:border-cocoa"
                      aria-label={`${t('collection.place')}: ${p.goodsSnapshot.config.name}`}
                    >
                      <GoodsThumb config={p.goodsSnapshot.config} resolve={resolve} className="h-16" />
                      <span className="block truncate text-xs">+ {p.goodsSnapshot.config.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <InlineError error={place.error} />
          </Card>
        </div>

        <aside aria-label={t('studio.properties')} className="flex flex-col gap-3">
          <Card className="flex flex-col gap-3">
            <TextField label={t('common.name')} value={cfg.name} maxLength={30} onChange={(e) => set(['name'], 'name')(e.target.value)} />
            <p className="text-xs text-cocoa">{t(`cabinets.type.${cabinet.type}` as DictKey)}</p>
          </Card>
          <details open className="rounded-diary border-2 border-cocoa/20 bg-white/80 p-3">
            <summary className="min-h-11 cursor-pointer content-center font-display text-lg text-cocoa">{t('cabinets.body')}</summary>
            <SurfaceEditor value={cfg.body} onChange={(v, k) => edit((c) => ({ ...c, body: v }), k && `body-${k}`)} />
          </details>
          <details className="rounded-diary border-2 border-cocoa/20 bg-white/80 p-3">
            <summary className="min-h-11 cursor-pointer content-center font-display text-lg text-cocoa">{t('cabinets.background')}</summary>
            <SurfaceEditor value={cfg.background} onChange={(v, k) => edit((c) => ({ ...c, background: v }), k && `bg-${k}`)} />
          </details>
          <details className="rounded-diary border-2 border-cocoa/20 bg-white/80 p-3">
            <summary className="min-h-11 cursor-pointer content-center font-display text-lg text-cocoa">{t('cabinets.light')}</summary>
            <div className="flex flex-col gap-3">
              <ColorField label={t('studio.lightColor')} value={cfg.light.color} onChange={set(['light', 'color'])} />
              <RangeField label={t('studio.lightIntensity')} min={0} max={3} value={cfg.light.intensity} onChange={set(['light', 'intensity'])} />
            </div>
          </details>
          {(cabinet.type === 'glass' || cabinet.type === 'open') && (
            <details className="rounded-diary border-2 border-cocoa/20 bg-white/80 p-3">
              <summary className="min-h-11 cursor-pointer content-center font-display text-lg text-cocoa">{t('studio.tool.shelves')}</summary>
              <ShelfEditor value={cfg.shelves} onChange={(v, k) => edit((c) => ({ ...c, shelves: v }), k)} />
            </details>
          )}
          {cabinet.type === 'glass' && (
            <details className="rounded-diary border-2 border-cocoa/20 bg-white/80 p-3">
              <summary className="min-h-11 cursor-pointer content-center font-display text-lg text-cocoa">{t('cabinets.glass')}</summary>
              <div className="flex flex-col gap-3">
                <RangeField label={t('opt.opacity')} min={0.05} max={0.9} value={cfg.glass.opacity} onChange={set(['glass', 'opacity'])} />
                <ColorField label={t('opt.borderColor')} value={cfg.glass.borderColor} onChange={set(['glass', 'borderColor'])} />
              </div>
            </details>
          )}
          <details className="rounded-diary border-2 border-cocoa/20 bg-white/80 p-3">
            <summary className="min-h-11 cursor-pointer content-center font-display text-lg text-cocoa">{t('cabinets.nameplate')}</summary>
            <div className="flex flex-col gap-3">
              <TextField label={t('cabinets.nameplate')} value={cfg.nameplate.text} maxLength={30} onChange={(e) => set(['nameplate', 'text'], 'np')(e.target.value)} />
              <ColorField label={t('studio.textColor')} value={cfg.nameplate.color} onChange={set(['nameplate', 'color'])} />
            </div>
          </details>
          <Card className="flex flex-col gap-2">
            <Toggle label={t('cabinets.share')} checked={cabinet.shareEnabled} onChange={(v) => share.mutate(v)} />
            {cabinet.shareEnabled && <CopyLink url={shareUrl(`/c/${cabinet.shareToken}`)} />}
            {!cabinet.shareEnabled && <Badge tone="off">{t('manage.linkOff')}</Badge>}
            <InlineError error={share.error} />
          </Card>
          <ConfirmButton label={t('common.delete')} message={t('cabinets.deleteConfirm')} onConfirm={() => del.mutate()} />
          <InlineError error={del.error} />
        </aside>
      </div>
    </Page>
  );
}
