import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LIMITS,
  MACHINE_SURFACES,
  defaultMachineConfig,
  type Decal,
  type Machine,
  type MachineConfig,
  type MachineSurfaceId,
  type MachineType,
} from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { createHistoryStore, setIn } from '../editor/history';
import { useAutosave, useEditorShortcuts } from '../editor/useAutosave';
import { useImageResolver } from '../common/images';
import { DownloadButton, fileSlug } from '../common/files';
import { ImagePicker } from '../common/ImagePicker';
import { SurfaceEditor } from '../common/SurfaceEditor';
import { ShelfEditor } from '../common/ShelfEditor';
import {
  Button,
  Card,
  ColorField,
  EmptyState,
  ErrorState,
  InlineError,
  LinkButton,
  Loading,
  Page,
  RangeField,
  SaveIndicator,
  Segmented,
  TextField,
  cx,
} from '../common/ui';
import { MachineStage, type CameraView } from '../scene-bridge';

export const MACHINE_TYPES: MachineType[] = ['fixed', 'category', 'random'];

/* ───────────── list + create ───────────── */

export function StudioListPage() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const machines = useQuery({ queryKey: qk.machines, queryFn: () => api.listMachines() });
  // received machines are read-only designs and live only in manage
  const own = useMemo(() => (machines.data ?? []).filter((m) => m.origin !== 'imported'), [machines.data]);
  const [type, setType] = useState<MachineType>('fixed');
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => api.createMachine(type, name.trim() || t(`studio.type.${type}` as DictKey), defaultMachineConfig(type)),
    onSuccess: (m) => {
      qc.setQueryData<Machine[]>(qk.machines, (old) => [m, ...(old ?? [])]);
      navigate(`/studio/${m.id}`);
    },
  });
  return (
    <Page title={t('studio.title')}>
      <div className="grid gap-4 md:grid-cols-2">
        <Card as="section">
          <h2 className="mb-3 font-display text-xl text-cocoa">{t('studio.new')}</h2>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">{t('studio.chooseType')}</legend>
              <div className="flex flex-col gap-2">
                {MACHINE_TYPES.map((mt) => (
                  <label
                    key={mt}
                    className={cx(
                      'flex min-h-14 cursor-pointer items-start gap-2 rounded-xl border-2 p-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-cocoa',
                      type === mt ? 'border-cocoa bg-lavender' : 'border-cocoa/20 bg-white',
                    )}
                  >
                    <input type="radio" name="machine-type" className="mt-1 h-5 w-5 accent-cocoa" checked={type === mt} onChange={() => setType(mt)} />
                    <span>
                      <span className="block font-semibold">{t(`studio.type.${mt}` as DictKey)}</span>
                      <span className="block text-xs text-cocoa">{t(`studio.type.${mt}.desc` as DictKey)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <TextField label={t('studio.name')} value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
            <InlineError error={create.error} />
            <Button type="submit" variant="primary" disabled={create.isPending}>
              {t('common.create')}
            </Button>
          </form>
        </Card>
        <section aria-labelledby="my-machines">
          <h2 id="my-machines" className="mb-3 font-display text-xl text-cocoa">
            {t('studio.list')}
          </h2>
          {machines.isPending ? (
            <Loading />
          ) : machines.error ? (
            <ErrorState error={machines.error} onRetry={() => machines.refetch()} />
          ) : own.length === 0 ? (
            <EmptyState message={t('studio.empty')} />
          ) : (
            <ul className="flex flex-col gap-2">
              {own.map((m) => (
                <Card as="li" key={m.id} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <span aria-hidden className="h-8 w-8 rounded-lg border-2 border-cocoa/30" style={{ background: m.config.surfaces.front.color }} />
                    <span>
                      <span className="block font-semibold">{m.name}</span>
                      <span className="block text-xs text-cocoa">{t(`studio.type.${m.type}` as DictKey)}</span>
                    </span>
                  </span>
                  <span className="flex gap-1.5">
                    <LinkButton to={`/studio/${m.id}`}>{t('common.edit')}</LinkButton>
                    <LinkButton to={`/manage/${m.id}`}>{t('nav.manage')}</LinkButton>
                    <LinkButton to={`/buy/${m.id}`}>{t('manage.tryBuy')}</LinkButton>
                  </span>
                </Card>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Page>
  );
}

/* ───────────── editor ───────────── */

interface MachineDoc {
  name: string;
  config: MachineConfig;
}
export const useMachineEditor = createHistoryStore<MachineDoc>();

type Tool = 'body' | 'sign' | 'button' | 'window' | 'interior' | 'shelves' | 'decals';
const TOOLS: Tool[] = ['body', 'sign', 'button', 'window', 'interior', 'shelves', 'decals'];
const VIEWS: CameraView[] = ['front', 'left', 'right', 'back', 'free'];

export function StudioEditorPage() {
  const { machineId = '' } = useParams();
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const machines = useQuery({ queryKey: qk.machines, queryFn: () => api.listMachines() });
  const listings = useQuery({ queryKey: qk.listings(machineId), queryFn: () => api.listListings(machineId), enabled: !!machineId });
  const machine = machines.data?.find((m) => m.id === machineId);
  const doc = useMachineEditor((s) => s.present);
  const edit = useMachineEditor((s) => s.edit);
  const undo = useMachineEditor((s) => s.undo);
  const redo = useMachineEditor((s) => s.redo);
  const canUndo = useMachineEditor((s) => s.past.length > 0);
  const canRedo = useMachineEditor((s) => s.future.length > 0);
  const [tool, setTool] = useState<Tool>('body');
  const [view, setView] = useState<CameraView>('front');
  const [surface, setSurface] = useState<MachineSurfaceId>('front');
  const [selectedDecal, setSelectedDecal] = useState<string | null>(null);
  const version = useRef(0);
  const loaded = useRef<string | null>(null);

  useEffect(() => {
    if (!machine || machine.origin === 'imported' || loaded.current === machine.id) return;
    useMachineEditor.getState().reset({ name: machine.name, config: structuredClone(machine.config) });
    version.current = machine.version;
    loaded.current = machine.id;
  }, [machine]);

  const resolve = useImageResolver(doc?.config);
  const save = async (d: MachineDoc) => {
    const m = await api.updateMachine(machineId, { name: d.name.trim() || machine!.name, config: d.config }, version.current);
    version.current = m.version;
    qc.setQueryData<Machine[]>(qk.machines, (old) => (old ?? []).map((x) => (x.id === m.id ? m : x)));
  };
  const autosave = useAutosave(useMachineEditor, save, { enabled: !!machine });
  useEditorShortcuts({ undo, redo, save: () => void autosave.saveNow() });

  const stageListings = useMemo(
    () => (listings.data ?? []).filter((l) => l.goods).map((l) => ({ id: l.id, goods: { type: l.goods!.type, config: l.goods!.config }, stock: l.stock })),
    [listings.data],
  );

  if (machines.isPending) return <Loading />;
  if (machines.error) return <ErrorState error={machines.error} onRetry={() => machines.refetch()} />;
  if (!machine) return <ErrorState error={{ code: 'NOT_FOUND' }} />;
  if (machine.origin === 'imported')
    return (
      <Page title={machine.name}>
        <ErrorState error={{ code: 'READ_ONLY' }} />
        <div className="mt-3 flex flex-wrap gap-2">
          <LinkButton to={`/manage/${machine.id}`}>{t('nav.manage')}</LinkButton>
          <LinkButton to={`/buy/${machine.id}`} variant="primary">
            {t('manage.tryBuy')}
          </LinkButton>
        </div>
      </Page>
    );
  if (!doc) return <Loading />;

  const c = doc.config;
  const editConfig = (fn: (c: MachineConfig) => MachineConfig, key?: string) => edit((d) => ({ ...d, config: fn(d.config) }), key);
  const set = (path: (string | number)[], key?: string) => (v: unknown) => editConfig((cfg) => setIn(cfg, path, v), key ?? path.join('.'));

  const addDecal = (image: Decal['image'], uv: [number, number] = [0.5, 0.5]) => {
    if (c.decals.length >= LIMITS.decalsMax) return;
    const d: Decal = { id: crypto.randomUUID(), surfaceId: surface, image, uv, scale: 1, rotation: 0 };
    editConfig((cfg) => ({ ...cfg, decals: [...cfg.decals, d] }));
    setSelectedDecal(d.id);
  };
  const updateDecal = (id: string, patch: Partial<Decal>, key?: string) =>
    editConfig((cfg) => ({ ...cfg, decals: cfg.decals.map((d) => (d.id === id ? { ...d, ...patch } : d)) }), key ? `${key}-${id}` : undefined);

  const conflict = (autosave.error as { code?: string } | null)?.code === 'VERSION_CONFLICT';

  return (
    // Desktop: the editor fills the screen exactly (see Layout); the side panels scroll on their own
    // and the 3D view takes whatever height is left, so nothing here grows the page.
    <div data-fit-screen className="flex flex-col lg:min-h-0 lg:flex-1">
      {/* top bar: name, save, undo/redo, view */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b-2 border-dashed border-cocoa/30 bg-white/60 px-3 py-2">
        <h1 id="page-title" tabIndex={-1} className="sr-only">
          {t('studio.title')}: {doc.name}
        </h1>
        <label className="sr-only" htmlFor="machine-name">
          {t('studio.name')}
        </label>
        <input
          id="machine-name"
          value={doc.name}
          maxLength={30}
          onChange={(e) => edit((d) => ({ ...d, name: e.target.value }), 'name')}
          className="min-h-11 min-w-0 flex-1 rounded-xl border-2 border-cocoa/30 bg-white px-3 font-display text-lg text-cocoa sm:max-w-xs"
        />
        <span className="rounded-full bg-lavender px-2 py-0.5 text-xs font-semibold">{t(`studio.type.${machine.type}` as DictKey)}</span>
        <Button onClick={undo} disabled={!canUndo} aria-keyshortcuts="Control+Z">
          <span aria-hidden>↶</span> {t('common.undo')}
        </Button>
        <Button onClick={redo} disabled={!canRedo} aria-keyshortcuts="Control+Shift+Z">
          <span aria-hidden>↷</span> {t('common.redo')}
        </Button>
        <Button variant="primary" onClick={() => void autosave.saveNow()} aria-keyshortcuts="Control+S" disabled={autosave.status === 'saving'}>
          {t('common.save')}
        </Button>
        <SaveIndicator status={autosave.status} />
        <span className="text-xs text-cocoa">{t('common.autosave')}</span>
        <LinkButton to={`/manage/${machine.id}`} className="ml-auto">
          {t('studio.toManage')}
        </LinkButton>
        <DownloadButton
          label={t('file.exportMachine')}
          make={async () => {
            await autosave.saveNow();
            return api.exportMachine(machine.id);
          }}
          filename={() => `vendie-machine-${fileSlug(doc.name || machine.name, 'machine')}.vendie`}
        />
        <Button
          onClick={async () => {
            await autosave.saveNow();
            navigate(`/buy/${machine.id}`);
          }}
        >
          {t('manage.tryBuy')}
        </Button>
      </div>
      {autosave.error != null && (
        <div className="shrink-0 px-3 pt-2">
          <InlineError error={autosave.error} />
          {conflict && (
            <Button
              onClick={() => {
                loaded.current = null;
                void qc.invalidateQueries({ queryKey: qk.machines });
              }}
            >
              {t('common.retry')}
            </Button>
          )}
        </div>
      )}

      <div
        data-testid="studio-layout"
        className="grid flex-1 gap-3 p-3 lg:min-h-0 lg:grid-cols-[180px_minmax(0,1fr)_320px] lg:grid-rows-[minmax(0,1fr)]"
      >
        {/* left: tools */}
        <nav aria-label={t('studio.tools')} className="min-w-0 lg:flex lg:min-h-0 lg:flex-col">
          <h2 className="mb-2 shrink-0 text-sm font-semibold text-cocoa">{t('studio.tools')}</h2>
          <ul className="relative flex gap-1.5 overflow-x-auto lg:min-h-0 lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto lg:p-1">
            {TOOLS.map((tl) => (
              <li key={tl}>
                <button
                  type="button"
                  id={`tool-${tl}`}
                  aria-pressed={tool === tl}
                  aria-controls="studio-props"
                  onClick={() => setTool(tl)}
                  className={cx(
                    'min-h-11 w-full whitespace-nowrap rounded-xl border-2 px-3 text-left text-sm font-semibold',
                    tool === tl ? 'border-cocoa bg-butter' : 'border-cocoa/20 bg-white',
                  )}
                >
                  {tool === tl && <span aria-hidden>▸ </span>}
                  {t(`studio.tool.${tl}` as DictKey)}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* center: 3D */}
        <section aria-label="3D" className="flex min-h-0 min-w-0 flex-col gap-2">
          <Segmented label={t('studio.view')} value={view} options={VIEWS.map((v) => ({ value: v, label: t(`studio.view.${v}` as DictKey) }))} onChange={setView} />
          <MachineStage
            label={`${doc.name} 3D`}
            config={c}
            listings={stageListings}
            view={view}
            editable
            selectedDecalId={selectedDecal}
            resolve={resolve}
            className="h-[360px] shrink-0 sm:h-[440px] lg:h-auto lg:min-h-0 lg:flex-1"
            onSurfaceClick={(surfaceId, uv) => {
              if (tool !== 'decals') return;
              if (selectedDecal) updateDecal(selectedDecal, { surfaceId, uv });
            }}
            onDisplayItemsChange={(items) => editConfig((cfg) => ({ ...cfg, displayItems: items }), 'displayItems')}
          />
        </section>

        {/* right: properties */}
        <section id="studio-props" aria-labelledby="studio-props-h" data-testid="studio-props" className="relative flex min-w-0 flex-col lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pb-1">
          <Card className="p-3!">
            <h2 id="studio-props-h" className="mb-2 font-display text-lg text-cocoa">
              {t('studio.properties')} · {t(`studio.tool.${tool}` as DictKey)}
            </h2>
            {tool === 'body' && (
              <div className="flex flex-col gap-2.5">
                <Segmented
                  label={t('studio.surface')}
                  value={surface}
                  options={MACHINE_SURFACES.map((s) => ({ value: s, label: t(`studio.surface.${s}` as DictKey) }))}
                  onChange={setSurface}
                />
                <SurfaceEditor value={c.surfaces[surface]} onChange={(v, k) => editConfig((cfg) => setIn(cfg, ['surfaces', surface], v), k && `${surface}-${k}`)} />
                <Button onClick={() => editConfig((cfg) => ({ ...cfg, surfaces: Object.fromEntries(MACHINE_SURFACES.map((s) => [s, { ...cfg.surfaces[surface] }])) as MachineConfig['surfaces'] }))}>
                  {t('studio.applyAll')}
                </Button>
              </div>
            )}
            {tool === 'sign' && (
              <div className="flex flex-col gap-2.5">
                <TextField label={t('studio.signText')} value={c.sign.text} maxLength={24} onChange={(e) => set(['sign', 'text'], 'signText')(e.target.value)} />
                <Segmented
                  label={t('studio.signFont')}
                  value={c.sign.font}
                  options={(['rounded', 'serif', 'mono', 'hand'] as const).map((f) => ({ value: f, label: t(`studio.font.${f}`) }))}
                  onChange={set(['sign', 'font'])}
                />
                <ColorField label={t('studio.textColor')} value={c.sign.color} onChange={set(['sign', 'color'])} />
                <ColorField label={t('studio.bgColor')} value={c.sign.background} onChange={set(['sign', 'background'])} />
                <details name="studio-section" className="rounded-xl border-2 border-cocoa/20 p-2">
                  <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{t('studio.image')}</summary>
                  <ImagePicker compact value={c.sign.image} onChange={set(['sign', 'image'])} libraryGroups={['characters', 'stickers', 'brand']} />
                  {c.sign.image && (
                    <Button variant="ghost" onClick={() => set(['sign', 'image'])(null)}>
                      {t('studio.removeImage')}
                    </Button>
                  )}
                </details>
              </div>
            )}
            {tool === 'button' && (
              <div className="flex flex-col gap-2.5">
                <ColorField label={t('common.color')} value={c.button.color} onChange={set(['button', 'color'])} />
                <details name="studio-section" className="rounded-xl border-2 border-cocoa/20 p-2">
                  <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{t('studio.image')}</summary>
                  <ImagePicker compact value={c.button.image} onChange={set(['button', 'image'])} />
                  {c.button.image && (
                    <Button variant="ghost" onClick={() => set(['button', 'image'])(null)}>
                      {t('studio.removeImage')}
                    </Button>
                  )}
                </details>
              </div>
            )}
            {tool === 'window' && (
              <div className="flex flex-col gap-2.5">
                <ColorField label={t('studio.windowBorder')} value={c.window.borderColor} onChange={set(['window', 'borderColor'])} />
                <RangeField label={t('studio.windowOpacity')} min={0.05} max={0.9} value={c.window.opacity} onChange={set(['window', 'opacity'])} format={(v) => `${Math.round(v * 100)}%`} />
              </div>
            )}
            {tool === 'interior' && (
              <div className="flex flex-col gap-2.5">
                <ColorField label={t('studio.interiorBg')} value={c.interior.background} onChange={set(['interior', 'background'])} />
                <ColorField label={t('studio.lightColor')} value={c.interior.light.color} onChange={set(['interior', 'light', 'color'])} />
                <RangeField label={t('studio.lightIntensity')} min={0} max={3} value={c.interior.light.intensity} onChange={set(['interior', 'light', 'intensity'])} />
                <ColorField label={t('studio.outletColor')} value={c.interior.outletColor} onChange={set(['interior', 'outletColor'])} />
              </div>
            )}
            {tool === 'shelves' && <ShelfEditor value={c.shelves} onChange={(v, k) => editConfig((cfg) => ({ ...cfg, shelves: v }), k)} />}
            {tool === 'decals' && (
              <div className="flex flex-col gap-2.5">
                <p className="text-xs text-cocoa">{t('studio.decalHint')}</p>
                <Segmented
                  label={t('studio.surface')}
                  value={surface}
                  options={MACHINE_SURFACES.map((s) => ({ value: s, label: t(`studio.surface.${s}` as DictKey) }))}
                  onChange={setSurface}
                />
                <details name="studio-section" open className="rounded-xl border-2 border-cocoa/20 p-2">
                  <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">{t('studio.addDecal')}</summary>
                  <ImagePicker compact value={null} onChange={(ref) => addDecal(ref)} libraryGroups={['stickers', 'characters']} />
                </details>
                <h3 className="text-sm font-semibold">
                  {t('studio.decalList')} ({c.decals.length}/{LIMITS.decalsMax})
                </h3>
                <ul className="flex flex-col gap-2">
                  {c.decals.map((d, i) => (
                    <li key={d.id} className={cx('rounded-xl border-2 p-2', selectedDecal === d.id ? 'border-cocoa bg-pink/30' : 'border-cocoa/20')}>
                      <div className="flex items-center justify-between gap-2">
                        <button type="button" className="min-h-11 flex-1 text-left text-sm" aria-pressed={selectedDecal === d.id} onClick={() => setSelectedDecal(d.id)}>
                          {i + 1}. {d.image.kind === 'library' ? d.image.file.replace(/sticker-|character-|\.png/g, '') : t('common.image')} ·{' '}
                          {t(`studio.surface.${d.surfaceId}` as DictKey)}
                        </button>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            editConfig((cfg) => ({ ...cfg, decals: cfg.decals.filter((x) => x.id !== d.id) }));
                            if (selectedDecal === d.id) setSelectedDecal(null);
                          }}
                        >
                          {t('common.delete')}
                        </Button>
                      </div>
                      {selectedDecal === d.id && (
                        <div className="mt-2 flex flex-col gap-2">
                          <RangeField label={t('studio.u')} min={0} max={1} value={d.uv[0]} onChange={(v) => updateDecal(d.id, { uv: [v, d.uv[1]] }, 'u')} />
                          <RangeField label={t('studio.v')} min={0} max={1} value={d.uv[1]} onChange={(v) => updateDecal(d.id, { uv: [d.uv[0], v] }, 'v')} />
                          <RangeField label={t('workshop.scale')} min={0.1} max={4} value={d.scale} onChange={(v) => updateDecal(d.id, { scale: v }, 's')} />
                          <RangeField
                            label={t('workshop.rotation')}
                            min={-180}
                            max={180}
                            step={1}
                            value={Math.round((d.rotation * 180) / Math.PI)}
                            format={(v) => `${v}°`}
                            onChange={(v) => updateDecal(d.id, { rotation: (v * Math.PI) / 180 }, 'r')}
                          />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        </section>
      </div>
    </div>
  );
}

