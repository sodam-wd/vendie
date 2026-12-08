/**
 * Ready-made views (canvas + camera + model) for the app screens. Each view owns
 * one SceneCanvas. Render errors and
 * context loss propagate to the parent error boundary unless `onError` is given.
 */
import { useMemo, useState } from 'react';
import type {
  CabinetConfig,
  DisplayItem,
  GoodsConfig,
  GoodsType,
  ImageRef,
  MachineConfig,
  RoomConfig,
  RoomObject,
  Transform,
} from '../shared';
import { SceneCanvas, type SceneHandle } from './SceneCanvas';
import type { SceneError } from './core/context';
import type { ViewPreset } from './core/transform';
import type { TransformMode } from './core/Editable';
import { GoodsModel } from './goods/GoodsModel';
import { MachineModel, type MachineListing } from './machine/MachineModel';
import { MACHINE_H } from './machine/layout';
import { CabinetModel, type CabinetItem } from './cabinet/CabinetModel';
import { cabinetDims } from './cabinet/layout';
import { RoomModel } from './room/RoomModel';
import { restoreCabinetConfig } from './core/restore';

/** Resolver accepted by views (app resolvers may also accept null). */
export type ViewImageResolver = (ref: ImageRef) => string | null;

interface ViewCommon {
  resolveImage: ViewImageResolver;
  reducedMotion?: boolean;
  ariaLabel?: string;
  view?: ViewPreset;
  onViewChange?: (v: ViewPreset) => void;
  onError?: (e: SceneError) => void;
  onReady?: (h: SceneHandle) => void;
  className?: string;
}

export interface GoodsLikeView {
  type: GoodsType;
  config: GoodsConfig;
  imageUrls?: Record<string, string>;
}

/* ───────── goods ───────── */

export interface GoodsViewProps extends ViewCommon {
  config: GoodsConfig;
  imageUrls?: Record<string, string>;
  autoRotate?: boolean;
}

export function GoodsView({ config, imageUrls, autoRotate, ...c }: GoodsViewProps) {
  return (
    <SceneCanvas
      resolveImage={c.resolveImage}
      reducedMotion={c.reducedMotion}
      ariaLabel={c.ariaLabel}
      view={c.view}
      onViewChange={c.onViewChange}
      onError={c.onError}
      onReady={c.onReady}
      className={c.className}
      propagateErrors={!c.onError}
      target={[0, 0, 0]}
      distance={2.8}
      minDistance={1.2}
      maxDistance={5}
    >
      <GoodsModel config={config} imageUrls={imageUrls} spin={autoRotate} />
    </SceneCanvas>
  );
}

/* ───────── machine ───────── */

export interface MachineViewListing {
  id: string;
  goods: GoodsLikeView;
  stock?: number;
  soldOut?: boolean;
  category?: string | null;
}

export interface MachineViewProps extends ViewCommon {
  config: MachineConfig;
  listings?: MachineViewListing[];
  categories?: string[];
  /** editing: surface clicks report uv, window items can be selected and dragged */
  editable?: boolean;
  displayTransformMode?: TransformMode;
  selectedDecalId?: string | null;
  selectedListingId?: string | null;
  onSelectListing?: (listingId: string) => void;
  onSurfaceClick?: (surfaceId: string, uv: [number, number]) => void;
  onDisplayItemChange?: (items: DisplayItem[]) => void;
  onCategoryClick?: (category: string) => void;
  onButtonClick?: () => void;
  /** already-decided purchase result to animate */
  dropping?: { purchaseId: string; goods: GoodsLikeView; listingId?: string } | null;
  onDropComplete?: (purchaseId: string) => void;
  onOutletClick?: () => void;
  coinKey?: string | null;
  onCoinInserted?: (key: string) => void;
  disabled?: boolean;
}

export function MachineView(p: MachineViewProps) {
  const [localSel, setLocalSel] = useState<string | null>(null);
  const selected = p.selectedListingId !== undefined ? p.selectedListingId : localSel;
  const listings = useMemo<MachineListing[]>(
    () =>
      (p.listings ?? []).map((l) => ({
        id: l.id,
        goods: l.goods.config,
        imageUrls: l.goods.imageUrls,
        soldOut: l.soldOut ?? (l.stock !== undefined ? l.stock <= 0 : false),
        category: l.category ?? null,
      })),
    [p.listings],
  );
  const drop = useMemo(
    () =>
      p.dropping
        ? { key: p.dropping.purchaseId, goods: p.dropping.goods.config, imageUrls: p.dropping.goods.imageUrls, listingId: p.dropping.listingId }
        : null,
    [p.dropping],
  );
  return (
    <SceneCanvas
      resolveImage={p.resolveImage}
      reducedMotion={p.reducedMotion}
      ariaLabel={p.ariaLabel}
      view={p.view}
      onViewChange={p.onViewChange}
      onError={p.onError}
      onReady={p.onReady}
      className={p.className}
      propagateErrors={!p.onError}
      target={[0, MACHINE_H / 2, 0]}
      distance={4.6}
      minDistance={1.6}
      maxDistance={8}
    >
      <MachineModel
        config={p.config}
        listings={listings}
        categories={p.categories}
        selectedListingId={selected}
        onListingClick={(id) => {
          setLocalSel(id);
          p.onSelectListing?.(id);
        }}
        onCategoryClick={p.onCategoryClick}
        onButtonClick={p.onButtonClick}
        onOutletClick={p.onOutletClick}
        drop={drop}
        onDropComplete={p.onDropComplete}
        coinKey={p.coinKey}
        onCoinInserted={p.onCoinInserted}
        editMode={p.editable ? 'all' : 'none'}
        onSurfacePick={p.onSurfaceClick}
        selectedDecalId={p.selectedDecalId}
        displayTransformMode={p.displayTransformMode}
        onDisplayItemsChange={p.onDisplayItemChange}
        disabled={p.disabled}
      />
    </SceneCanvas>
  );
}

/* ───────── cabinet ───────── */

export interface CabinetViewItem {
  id: string;
  goods: GoodsLikeView;
  transform: Transform;
}

export interface CabinetViewProps extends ViewCommon {
  config: CabinetConfig;
  items: CabinetViewItem[];
  editable?: boolean;
  transformMode?: TransformMode;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onTransformChange?: (id: string, t: Transform) => void;
}

export function CabinetView(p: CabinetViewProps) {
  const [localSel, setLocalSel] = useState<string | null>(null);
  const selected = p.selectedId !== undefined ? p.selectedId : localSel;
  const items = useMemo<CabinetItem[]>(
    () => p.items.map((i) => ({ id: i.id, goods: i.goods.config, imageUrls: i.goods.imageUrls, transform: i.transform })),
    [p.items],
  );
  const d = cabinetDims(restoreCabinetConfig(p.config).type);
  return (
    <SceneCanvas
      resolveImage={p.resolveImage}
      reducedMotion={p.reducedMotion}
      ariaLabel={p.ariaLabel}
      view={p.view}
      onViewChange={p.onViewChange}
      onError={p.onError}
      onReady={p.onReady}
      className={p.className}
      propagateErrors={!p.onError}
      target={[0, d.h / 2, 0]}
      distance={4.2}
      minDistance={1.2}
      maxDistance={7}
    >
      <CabinetModel
        config={p.config}
        items={items}
        selectedItemId={selected}
        onItemSelect={(id) => {
          setLocalSel(id);
          p.onSelect?.(id);
        }}
        transformMode={p.editable ? (p.transformMode ?? 'translate') : null}
        onItemTransform={p.onTransformChange}
      />
    </SceneCanvas>
  );
}

/* ───────── room ───────── */

export interface RoomViewProps extends ViewCommon {
  config: RoomConfig;
  objects: RoomObject[];
  machines?: { id: string; config: MachineConfig }[];
  cabinets?: { id: string; config: CabinetConfig; items?: CabinetViewItem[] }[];
  editable?: boolean;
  transformMode?: 'translate' | 'rotate';
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onObjectClick?: (obj: RoomObject) => void;
  onObjectTransformChange?: (id: string, t: Transform) => void;
}

export function RoomView(p: RoomViewProps) {
  const [localSel, setLocalSel] = useState<string | null>(null);
  const selected = p.selectedId !== undefined && p.selectedId !== null ? p.selectedId : localSel;
  const machines = useMemo(() => Object.fromEntries((p.machines ?? []).map((m) => [m.id, m.config])), [p.machines]);
  const cabinets = useMemo(
    () =>
      Object.fromEntries(
        (p.cabinets ?? []).map((c) => [
          c.id,
          { config: c.config, items: (c.items ?? []).map((i) => ({ id: i.id, goods: i.goods.config, imageUrls: i.goods.imageUrls, transform: i.transform })) },
        ]),
      ),
    [p.cabinets],
  );
  return (
    <SceneCanvas
      resolveImage={p.resolveImage}
      reducedMotion={p.reducedMotion}
      ariaLabel={p.ariaLabel}
      view={p.view ?? 'free'}
      onViewChange={p.onViewChange}
      onError={p.onError}
      onReady={p.onReady}
      className={p.className}
      propagateErrors={!p.onError}
      target={[0, 0.7, 0]}
      freePosition={[6.3, 5.6, 8.7]}
      distance={9}
      minDistance={4}
      maxDistance={14}
    >
      <RoomModel
        config={p.config}
        objects={p.objects}
        machines={machines}
        cabinets={cabinets}
        editable={p.editable}
        transformMode={p.transformMode}
        selectedObjectId={selected}
        onObjectSelect={(id) => {
          setLocalSel(id);
          p.onSelect?.(id);
        }}
        onObjectClick={p.onObjectClick}
        onObjectTransform={p.onObjectTransformChange}
      />
    </SceneCanvas>
  );
}
