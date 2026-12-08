import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IDENTITY_TRANSFORM, LIBRARY, libraryUrl, type FurnitureKind, type Room, type RoomConfig, type RoomObject, type Transform } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk, useSession } from '../api/queries';
import { useT, type DictKey } from '../i18n';
import { createHistoryStore, setIn } from '../editor/history';
import { useAutosave, useEditorShortcuts } from '../editor/useAutosave';
import { useImageResolver } from '../common/images';
import { SurfaceEditor } from '../common/SurfaceEditor';
import { Button, Card, CopyLink, ErrorState, InlineError, LinkButton, Loading, Page, RangeField, SaveIndicator, Toggle, cx, shareUrl } from '../common/ui';
import { RoomStage } from '../scene-bridge';

interface RoomDoc {
  config: RoomConfig;
  objects: RoomObject[];
}
export const useRoomEditor = createHistoryStore<RoomDoc>();

const FURNITURE: FurnitureKind[] = ['rug', 'plant', 'lamp', 'chair', 'table'];

const at = (x: number, z: number, ry = 0): Transform => ({ ...IDENTITY_TRANSFORM, position: [x, 0, z], rotation: [0, ry, 0] });

/** Workbench and storage box always exist so the room works as navigation. */
export function ensureFixedObjects(objects: RoomObject[]): RoomObject[] {
  const out = [...objects];
  if (!out.some((o) => o.objectType === 'workbench')) out.push({ id: 'workbench', objectType: 'workbench', objectId: null, transform: at(-1.5, -1) });
  if (!out.some((o) => o.objectType === 'storage')) out.push({ id: 'storage', objectType: 'storage', objectId: null, transform: at(1.5, -1) });
  return out;
}

export function RoomPage() {
  const { data: session, isPending } = useSession();
  if (isPending) return <Loading />;
  return session ? <MyRoom /> : <GuestLanding />;
}

function GuestLanding() {
  const t = useT();
  return (
    <Page title={t('room.guest.title')}>
      <div className="flex flex-col items-center gap-4 text-center">
        <img src={libraryUrl('logo-full.png')} alt="Vendie — Make, Pick, Collect" className="h-40 object-contain" />
        <div className="flex flex-wrap justify-center gap-3">
          {LIBRARY.characters.map((c) => (
            <img key={c} src={libraryUrl(c)} alt="" className="h-20 w-20 object-contain motion-safe:hover:-translate-y-1" />
          ))}
        </div>
        <p className="max-w-md text-cocoa">{t('room.guest.body')}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <LinkButton to="/signup" variant="primary">
            {t('auth.submitSignup')}
          </LinkButton>
          <LinkButton to="/login">{t('nav.login')}</LinkButton>
        </div>
      </div>
    </Page>
  );
}

function MyRoom() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const room = useQuery({ queryKey: qk.room, queryFn: () => api.getRoom() });
  const machines = useQuery({ queryKey: qk.machines, queryFn: () => api.listMachines() });
  const cabinets = useQuery({ queryKey: qk.cabinets, queryFn: () => api.listCabinets() });
  const doc = useRoomEditor((s) => s.present);
  const edit = useRoomEditor((s) => s.edit);
  const undo = useRoomEditor((s) => s.undo);
  const redo = useRoomEditor((s) => s.redo);
  const canUndo = useRoomEditor((s) => s.past.length > 0);
  const canRedo = useRoomEditor((s) => s.future.length > 0);
  const [decorating, setDecorating] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const version = useRef(0);
  const loaded = useRef(false);

  useEffect(() => {
    if (!room.data || loaded.current) return;
    useRoomEditor.getState().reset({ config: structuredClone(room.data.config), objects: ensureFixedObjects(structuredClone(room.data.objects)) });
    version.current = room.data.version;
    loaded.current = true;
  }, [room.data]);

  const save = async (d: RoomDoc) => {
    const r = await api.saveRoom(d.config, d.objects, version.current);
    version.current = r.version;
    qc.setQueryData<Room>(qk.room, r);
  };
  const autosave = useAutosave(useRoomEditor, save, { enabled: loaded.current });
  useEditorShortcuts({ undo, redo, save: () => void autosave.saveNow() });
  const share = useMutation({
    mutationFn: (v: boolean) => api.setRoomShare(v),
    onSuccess: (r) => {
      version.current = r.version;
      qc.setQueryData<Room>(qk.room, r);
    },
  });
  const resolve = useImageResolver(doc?.config);

  const machineById = useMemo(() => new Map((machines.data ?? []).map((m) => [m.id, m])), [machines.data]);
  const cabinetById = useMemo(() => new Map((cabinets.data ?? []).map((c) => [c.id, c])), [cabinets.data]);

  if (room.isPending) return <Loading />;
  if (room.error)
    return (
      <Page title={t('room.title')}>
        <ErrorState error={room.error} onRetry={() => room.refetch()} />
      </Page>
    );
  if (!doc) return <Loading />;

  const label = (o: RoomObject): string => {
    if (o.objectType === 'machine') return `${t('room.obj.machine')}: ${machineById.get(o.objectId ?? '')?.name ?? '—'}`;
    if (o.objectType === 'cabinet') return `${t('room.obj.cabinet')}: ${cabinetById.get(o.objectId ?? '')?.config.name ?? '—'}`;
    if (o.objectType === 'furniture') return t(`room.furniture.${o.objectId}` as DictKey);
    return t(`room.obj.${o.objectType}` as DictKey);
  };
  const target = (o: RoomObject): string | null => {
    switch (o.objectType) {
      case 'machine':
        return o.objectId ? `/studio/${o.objectId}` : '/studio';
      case 'cabinet':
        return o.objectId ? `/cabinets/${o.objectId}` : '/cabinets';
      case 'workbench':
        return '/workshop';
      case 'storage':
        return '/collection';
      default:
        return null;
    }
  };
  // objects referencing deleted machines/cabinets are hidden
  const visible = doc.objects.filter(
    (o) => (o.objectType !== 'machine' || machineById.has(o.objectId ?? '')) && (o.objectType !== 'cabinet' || cabinetById.has(o.objectId ?? '')),
  );
  const navTargets = visible.filter((o) => target(o));

  const addObject = (objectType: RoomObject['objectType'], objectId: string | null) => {
    const id = crypto.randomUUID();
    edit((d) => ({ ...d, objects: [...d.objects, { id, objectType, objectId, transform: at((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2) }] }));
    setSelected(id);
  };
  const updateObj = (id: string, tr: Transform, key?: string) =>
    edit((d) => ({ ...d, objects: d.objects.map((o) => (o.id === id ? { ...o, transform: tr } : o)) }), key ? `${key}-${id}` : undefined);
  const sel = doc.objects.find((o) => o.id === selected);
  const placedMachineIds = new Set(doc.objects.filter((o) => o.objectType === 'machine').map((o) => o.objectId));
  const placedCabinetIds = new Set(doc.objects.filter((o) => o.objectType === 'cabinet').map((o) => o.objectId));
  const roomData = room.data;

  return (
    <Page
      wide
      title={t('room.title')}
      actions={
        <>
          <Button onClick={() => setDecorating((v) => !v)} aria-expanded={decorating} aria-controls="room-decorate" variant={decorating ? 'primary' : 'secondary'}>
            {t('room.decorate')}
          </Button>
          {decorating && (
            <>
              <Button onClick={undo} disabled={!canUndo}>
                <span aria-hidden>↶</span> {t('common.undo')}
              </Button>
              <Button onClick={redo} disabled={!canRedo}>
                <span aria-hidden>↷</span> {t('common.redo')}
              </Button>
              <Button onClick={() => void autosave.saveNow()}>{t('common.save')}</Button>
            </>
          )}
          <SaveIndicator status={autosave.status} />
        </>
      }
    >
      <p className="mb-2 text-sm text-cocoa">{t('room.hint')}</p>
      <InlineError error={autosave.error} />
      <div className={cx('grid gap-4', decorating && 'lg:grid-cols-[1fr_340px]')}>
        <div className="flex flex-col gap-3">
          <RoomStage
            label={t('room.title')}
            config={doc.config}
            objects={visible}
            machines={(machines.data ?? []).map((m) => ({ id: m.id, config: m.config }))}
            cabinets={(cabinets.data ?? []).map((c) => ({ id: c.id, config: c.config, items: [] }))}
            editable={decorating}
            selectedId={selected}
            resolve={resolve}
            className="h-[360px] sm:h-[520px]"
            onObjectClick={(o) => {
              if (decorating) {
                setSelected(o.id);
                return;
              }
              const to = target(o);
              if (to) navigate(to);
            }}
            onObjectTransformChange={(id, tr) => updateObj(id, tr, 'drag')}
            onSelect={setSelected}
          />
          <nav aria-label={t('room.altMenu')}>
            <h2 className="mb-2 font-display text-lg text-cocoa">{t('room.altMenu')}</h2>
            <ul className="flex flex-wrap gap-2">
              {navTargets.map((o) => (
                <li key={o.id}>
                  <Link
                    to={target(o)!}
                    className="inline-flex min-h-11 items-center rounded-full border-2 border-cocoa/30 bg-white px-4 text-sm font-semibold hover:bg-pink/40"
                  >
                    {label(o)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        {decorating && (
          <aside id="room-decorate" aria-label={t('room.decorate')} className="flex flex-col gap-3">
            <details open className="rounded-diary border-2 border-cocoa/20 bg-white/80 p-3">
              <summary className="min-h-11 cursor-pointer content-center font-display text-lg text-cocoa">{t('room.wall')}</summary>
              <SurfaceEditor value={doc.config.wall} finishes={['matte', 'glossy']} onChange={(v, k) => edit((d) => setIn(d, ['config', 'wall'], v), k && `wall-${k}`)} />
            </details>
            <details className="rounded-diary border-2 border-cocoa/20 bg-white/80 p-3">
              <summary className="min-h-11 cursor-pointer content-center font-display text-lg text-cocoa">{t('room.floor')}</summary>
              <SurfaceEditor value={doc.config.floor} finishes={['matte', 'glossy']} onChange={(v, k) => edit((d) => setIn(d, ['config', 'floor'], v), k && `floor-${k}`)} />
            </details>
            <Card className="flex flex-col gap-2">
              <h3 className="font-semibold">{t('room.addMachine')}</h3>
              <div className="flex flex-wrap gap-1.5">
                {(machines.data ?? []).filter((m) => !placedMachineIds.has(m.id)).map((m) => (
                  <Button key={m.id} onClick={() => addObject('machine', m.id)}>
                    + {m.name}
                  </Button>
                ))}
              </div>
              <h3 className="font-semibold">{t('room.addCabinet')}</h3>
              <div className="flex flex-wrap gap-1.5">
                {(cabinets.data ?? []).filter((c) => !placedCabinetIds.has(c.id)).map((c) => (
                  <Button key={c.id} onClick={() => addObject('cabinet', c.id)}>
                    + {c.config.name}
                  </Button>
                ))}
              </div>
              <h3 className="font-semibold">{t('room.addFurniture')}</h3>
              <div className="flex flex-wrap gap-1.5">
                {FURNITURE.map((f) => (
                  <Button key={f} onClick={() => addObject('furniture', f)}>
                    + {t(`room.furniture.${f}` as DictKey)}
                  </Button>
                ))}
              </div>
            </Card>
            <Card className="flex flex-col gap-2">
              <h3 className="font-semibold">{t('room.selected')}</h3>
              <ul className="flex flex-wrap gap-1.5">
                {visible.map((o) => (
                  <li key={o.id}>
                    <button
                      type="button"
                      aria-pressed={selected === o.id}
                      onClick={() => setSelected(o.id)}
                      className={cx('min-h-10 rounded-full border-2 px-3 text-xs', selected === o.id ? 'border-cocoa bg-pink font-bold' : 'border-cocoa/20 bg-white')}
                    >
                      {label(o)}
                    </button>
                  </li>
                ))}
              </ul>
              {sel && (
                <div className="flex flex-col gap-2">
                  <RangeField label={`${t('room.move')} X`} min={-3} max={3} value={sel.transform.position[0]} onChange={(v) => updateObj(sel.id, setIn(sel.transform, ['position', 0], v), 'x')} />
                  <RangeField label={`${t('room.move')} Z`} min={-3} max={3} value={sel.transform.position[2]} onChange={(v) => updateObj(sel.id, setIn(sel.transform, ['position', 2], v), 'z')} />
                  <RangeField
                    label={t('room.rotate')}
                    min={-180}
                    max={180}
                    step={5}
                    value={Math.round((sel.transform.rotation[1] * 180) / Math.PI)}
                    format={(v) => `${v}°`}
                    onChange={(v) => updateObj(sel.id, setIn(sel.transform, ['rotation', 1], (v * Math.PI) / 180), 'ry')}
                  />
                  {sel.objectType !== 'workbench' && sel.objectType !== 'storage' && (
                    <Button
                      variant="danger"
                      onClick={() => {
                        edit((d) => ({ ...d, objects: d.objects.filter((o) => o.id !== sel.id) }));
                        setSelected(null);
                      }}
                    >
                      {t('room.removeObject')}
                    </Button>
                  )}
                </div>
              )}
            </Card>
            <Card className="flex flex-col gap-2">
              <Toggle label={t('room.share')} checked={roomData.shareEnabled} onChange={(v) => share.mutate(v)} />
              {roomData.shareEnabled && <CopyLink url={shareUrl(`/r/${roomData.shareToken}`)} />}
              <InlineError error={share.error} />
            </Card>
          </aside>
        )}
      </div>
    </Page>
  );
}
