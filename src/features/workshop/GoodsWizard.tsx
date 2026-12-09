import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GOODS_TYPES,
  LIMITS,
  defaultGoodsConfig,
  isPositiveInt,
  isNonNegativeInt,
  type Goods,
  type GoodsConfig,
  type GoodsType,
  type Rarity,
} from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { createHistoryStore } from '../editor/history';
import { useAutosave, useEditorShortcuts } from '../editor/useAutosave';
import { ImagePicker } from '../common/ImagePicker';
import { GoodsThumb } from '../common/GoodsThumb';
import { useImageResolver } from '../common/images';
import { Button, Card, ErrorState, InlineError, LinkButton, Loading, NumberField, Page, SaveIndicator, SelectField, TextField, cx } from '../common/ui';
import { GoodsStage, exportGoodsPng } from '../scene-bridge';
import { PlacementOptions, TypeOptions } from './GoodsOptions';

export const useGoodsEditor = createHistoryStore<GoodsConfig>();

const STEPS = ['image', 'type', 'options', 'preview', 'save', 'register'] as const;
type Step = (typeof STEPS)[number];

/** Change type but keep name and main image placement. */
export function switchGoodsType(c: GoodsConfig, type: GoodsType): GoodsConfig {
  if (c.type === type) return c;
  const next = defaultGoodsConfig(type, c.name);
  return { ...next, main: c.main } as GoodsConfig;
}

export function GoodsWizard() {
  const { goodsId } = useParams();
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const goods = useQuery({ queryKey: qk.goods, queryFn: () => api.listGoods() });
  const existing = goodsId ? goods.data?.find((g) => g.id === goodsId) : undefined;
  const present = useGoodsEditor((s) => s.present);
  const edit = useGoodsEditor((s) => s.edit);
  const undo = useGoodsEditor((s) => s.undo);
  const redo = useGoodsEditor((s) => s.redo);
  const canUndo = useGoodsEditor((s) => s.past.length > 0);
  const canRedo = useGoodsEditor((s) => s.future.length > 0);
  const initialStep = (location.state as { step?: Step } | null)?.step;
  const [step, setStep] = useState<Step>(initialStep ?? (goodsId ? 'options' : 'image'));
  const version = useRef<number>(0);
  const loadedFor = useRef<string | null>(null);

  // load document into the editor
  useEffect(() => {
    const key = goodsId ?? 'new';
    if (loadedFor.current === key) return;
    if (goodsId) {
      if (!existing) return;
      useGoodsEditor.getState().reset(structuredClone(existing.config));
      version.current = existing.version;
    } else {
      useGoodsEditor.getState().reset(defaultGoodsConfig('photocard', ''));
    }
    loadedFor.current = key;
  }, [goodsId, existing]);

  const resolve = useImageResolver(present);

  const create = useMutation({
    mutationFn: (c: GoodsConfig) => api.createGoods(c),
    onSuccess: (g) => {
      qc.setQueryData<Goods[]>(qk.goods, (old) => [g, ...(old ?? [])]);
      version.current = g.version;
      useGoodsEditor.getState().markSaved(useGoodsEditor.getState().revision);
      // the /workshop/:goodsId route remounts this page; continue at the register step
      navigate(`/workshop/${g.id}`, { replace: true, state: { step: 'register' } });
    },
  });

  const saveExisting = async (c: GoodsConfig) => {
    if (!goodsId) return;
    const g = await api.updateGoods(goodsId, c, version.current);
    version.current = g.version;
    qc.setQueryData<Goods[]>(qk.goods, (old) => (old ?? []).map((x) => (x.id === g.id ? g : x)));
  };
  const autosave = useAutosave(useGoodsEditor, saveExisting, { enabled: !!goodsId });
  const manualSave = () => {
    const c = useGoodsEditor.getState().present;
    if (!c) return;
    if (goodsId) void autosave.saveNow();
    else create.mutate(c);
  };
  useEditorShortcuts({ undo, redo, save: manualSave });

  if (goodsId && goods.isPending) return <Loading />;
  if (goodsId && goods.error) return <ErrorState error={goods.error} onRetry={() => goods.refetch()} />;
  if (goodsId && !existing) return <ErrorState error={{ code: 'NOT_FOUND' }} />;
  if (!present) return <Loading />;

  const hasImage = !!present.main.image;
  const stepIndex = STEPS.indexOf(step);
  const stepEnabled = (s: Step) => {
    if (s === 'image' || s === 'type') return true;
    if (s === 'register') return !!goodsId;
    return hasImage;
  };
  const saveError = create.error ?? autosave.error;

  return (
    <Page
      wide
      title={goodsId ? present.name || t('workshop.title') : t('workshop.new')}
      actions={
        <>
          <Button onClick={undo} disabled={!canUndo} aria-keyshortcuts="Control+Z">
            <span aria-hidden>↶</span> {t('common.undo')}
          </Button>
          <Button onClick={redo} disabled={!canRedo} aria-keyshortcuts="Control+Shift+Z">
            <span aria-hidden>↷</span> {t('common.redo')}
          </Button>
          {goodsId && <SaveIndicator status={autosave.status} />}
        </>
      }
    >
      <nav aria-label={t('workshop.title')} className="mb-4">
        <ol className="flex flex-wrap gap-1.5">
          {STEPS.map((s, i) => (
            <li key={s}>
              <button
                type="button"
                onClick={() => setStep(s)}
                disabled={!stepEnabled(s)}
                aria-current={s === step ? 'step' : undefined}
                className={cx(
                  'min-h-11 rounded-full border-2 px-3 text-sm font-semibold disabled:opacity-40',
                  s === step ? 'border-cocoa bg-pink' : i < stepIndex ? 'border-cocoa/40 bg-mint' : 'border-cocoa/20 bg-white',
                )}
              >
                {i + 1}. {t(`workshop.step.${s}` as DictKey)}
                {i < stepIndex && <span aria-hidden> ✓</span>}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="grid gap-4 lg:grid-cols-[1fr_minmax(280px,380px)]">
        <Card>
          {step === 'image' && (
            <section aria-labelledby="st-image">
              <h2 id="st-image" className="mb-2 font-display text-xl text-cocoa">
                {t('workshop.step.image')}
              </h2>
              <ImagePicker value={present.main.image} onChange={(ref) => edit((c) => ({ ...c, main: { ...c.main, image: ref } }))} />
            </section>
          )}
          {step === 'type' && (
            <fieldset>
              <legend className="mb-2 font-display text-xl text-cocoa">{t('workshop.step.type')}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {GOODS_TYPES.map((type) => (
                  <label
                    key={type}
                    className={cx(
                      'flex min-h-14 cursor-pointer items-center gap-2 rounded-xl border-2 p-2 text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-cocoa',
                      present.type === type ? 'border-cocoa bg-butter font-bold' : 'border-cocoa/20 bg-white',
                    )}
                  >
                    <input type="radio" name="goods-type" className="h-5 w-5 accent-cocoa" checked={present.type === type} onChange={() => edit((c) => switchGoodsType(c, type))} />
                    {t(`goods.${type}` as DictKey)}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {step === 'options' && (
            <section aria-labelledby="st-options" className="flex flex-col gap-4">
              <h2 id="st-options" className="font-display text-xl text-cocoa">
                {t(`goods.${present.type}` as DictKey)} · {t('workshop.step.options')}
              </h2>
              {!hasImage && <p role="alert">{t('workshop.noImage')}</p>}
              <PlacementOptions config={present} edit={edit} />
              <TypeOptions config={present} edit={edit} />
            </section>
          )}
          {step === 'preview' && (
            <section aria-labelledby="st-preview" className="flex flex-col gap-3">
              <h2 id="st-preview" className="font-display text-xl text-cocoa">
                {t('workshop.step.preview')}
              </h2>
              <GoodsStage
                label={`${t(`goods.${present.type}` as DictKey)} 3D`}
                config={present}
                resolve={resolve}
                className="h-80 sm:h-[420px]"
                fallback={<GoodsThumb config={present} resolve={resolve} className="h-48" />}
              />
              <ExportButton config={present} resolve={resolve} />
            </section>
          )}
          {step === 'save' && (
            <section aria-labelledby="st-save" className="flex flex-col gap-3">
              <h2 id="st-save" className="font-display text-xl text-cocoa">
                {t('workshop.step.save')}
              </h2>
              <TextField
                label={t('common.name')}
                value={present.name}
                maxLength={40}
                onChange={(e) => edit((c) => ({ ...c, name: e.target.value }), 'name')}
                error={present.name.trim() ? undefined : t('error.VALIDATION')}
              />
              <InlineError error={saveError} />
              {autosave.error != null && (autosave.error as { code?: string }).code === 'VERSION_CONFLICT' && (
                <Button
                  onClick={() => {
                    loadedFor.current = null;
                    void qc.invalidateQueries({ queryKey: qk.goods });
                  }}
                >
                  {t('common.retry')}
                </Button>
              )}
              <Button variant="primary" onClick={manualSave} disabled={!hasImage || !present.name.trim() || create.isPending || autosave.status === 'saving'}>
                {create.isPending || autosave.status === 'saving' ? t('common.saving') : t('workshop.saveGoods')}
              </Button>
              {goodsId && autosave.status === 'saved' && (
                <p role="status" className="text-sm">
                  <span aria-hidden>✓ </span>
                  {t('workshop.savedGoods')}
                </p>
              )}
            </section>
          )}
          {step === 'register' && goodsId && <RegisterToMachine goodsId={goodsId} />}

          <div className="mt-4 flex justify-between gap-2 border-t-2 border-dashed border-cocoa/20 pt-3">
            <Button onClick={() => setStep(STEPS[stepIndex - 1])} disabled={stepIndex === 0}>
              {t('common.back')}
            </Button>
            {stepIndex < STEPS.length - 1 && (
              <Button variant="primary" onClick={() => setStep(STEPS[stepIndex + 1])} disabled={!stepEnabled(STEPS[stepIndex + 1])}>
                {t('common.next')}
              </Button>
            )}
          </div>
        </Card>
        <aside aria-label={t('workshop.step.preview')} className="flex flex-col gap-2">
          <Card className="sticky top-20">
            <GoodsThumb config={present} resolve={resolve} className="h-56" label={present.name} />
            <p className="text-center text-sm text-cocoa">{t(`goods.${present.type}` as DictKey)}</p>
          </Card>
        </aside>
      </div>
    </Page>
  );
}

function ExportButton({ config, resolve }: { config: GoodsConfig; resolve: ReturnType<typeof useImageResolver> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <div className="flex flex-col gap-1">
      <Button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const blob = await exportGoodsPng(config, resolve);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${(config.name || config.type).replace(/[^\p{L}\p{N}_-]+/gu, '_')}.png`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          } catch (e) {
            setError(e);
          } finally {
            setBusy(false);
          }
        }}
      >
        {t('workshop.exportPng')}
      </Button>
      <InlineError error={error} />
    </div>
  );
}

const RARITIES: (Rarity | 'none')[] = ['none', 'common', 'rare', 'epic', 'legendary'];
/** relative integer weight for custom probability (server accepts 1..1,000,000) */
export const WEIGHT_MAX = 1_000_000;

export function RegisterToMachine({ goodsId, machineId: fixedMachineId }: { goodsId: string; machineId?: string }) {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const machines = useQuery({ queryKey: qk.machines, queryFn: () => api.listMachines() });
  const [machineId, setMachineId] = useState(fixedMachineId ?? '');
  const [price, setPrice] = useState(100);
  const [stock, setStock] = useState(10);
  const [weight, setWeight] = useState(1);
  const [rarity, setRarity] = useState<Rarity | 'none'>('none');
  const [category, setCategory] = useState('');
  const m = useMutation({
    mutationFn: () =>
      api.createListing(machineId, {
        goodsId,
        price,
        stock,
        weight,
        rarity: rarity === 'none' ? null : rarity,
        category: category.trim() || null,
        displayTransform: null,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.listings(machineId) }),
  });
  if (machines.isPending) return <Loading />;
  if (machines.error) return <ErrorState error={machines.error} onRetry={() => machines.refetch()} />;
  // received machines cannot take new listings
  const list = (machines.data ?? []).filter((m) => m.origin !== 'imported');
  const selected = list.find((x) => x.id === machineId);
  const priceOk = isPositiveInt(price, LIMITS.priceMax);
  const stockOk = isNonNegativeInt(stock, LIMITS.stockMax);
  const weightOk = isPositiveInt(weight, WEIGHT_MAX);
  const categoryOk = selected?.type !== 'category' || category.trim().length > 0;
  return (
    <section aria-labelledby="st-register" className="flex flex-col gap-3">
      <h2 id="st-register" className="font-display text-xl text-cocoa">
        {t('workshop.register.title')}
      </h2>
      {list.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <p>{t('workshop.register.noMachine')}</p>
          <LinkButton to="/studio" variant="primary">
            {t('workshop.register.makeMachine')}
          </LinkButton>
        </div>
      ) : (
        <>
          {!fixedMachineId && <SelectField
            label={t('workshop.register.machine')}
            value={machineId}
            onChange={(e) => setMachineId(e.target.value)}
            options={[{ value: '', label: '—' }, ...list.map((x) => ({ value: x.id, label: `${x.name} (${t(`studio.type.${x.type}` as DictKey)})` }))]}
          />}
          <div className="grid grid-cols-2 gap-2">
            <NumberField label={t('manage.price')} value={price} min={1} max={LIMITS.priceMax} onChange={setPrice} error={priceOk ? undefined : t('error.VALIDATION')} />
            <NumberField label={t('manage.stock')} value={stock} min={0} max={LIMITS.stockMax} onChange={setStock} error={stockOk ? undefined : t('error.VALIDATION')} />
            <NumberField label={t('manage.weight')} value={weight} min={1} max={WEIGHT_MAX} onChange={setWeight} error={weightOk ? undefined : t('error.VALIDATION')} />
            <SelectField
              label={t('manage.rarity')}
              value={rarity}
              onChange={(e) => setRarity(e.target.value as Rarity | 'none')}
              options={RARITIES.map((r) => ({ value: r, label: t(`rarity.${r}` as DictKey) }))}
            />
          </div>
          <TextField
            label={t('manage.category')}
            value={category}
            maxLength={20}
            onChange={(e) => setCategory(e.target.value)}
            error={categoryOk ? undefined : t('error.VALIDATION')}
          />
          <InlineError error={m.error} />
          {m.isSuccess && (
            <p role="status" className="text-sm font-semibold">
              <span aria-hidden>✓ </span>
              {t('workshop.register.done')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={!machineId || !priceOk || !stockOk || !weightOk || !categoryOk || m.isPending} onClick={() => m.mutate()}>
              {t('workshop.register.submit')}
            </Button>
            {!fixedMachineId && <LinkButton to="/workshop">{t('workshop.register.skip')}</LinkButton>}
          </div>
        </>
      )}
    </section>
  );
}
