/**
 * The only place the UI imports src/scene. Scene components are lazy-loaded so
 * three.js stays out of the first bundle. Tests vi.mock this module.
 */
import { lazy, useState, type ReactNode } from 'react';
import type {
  CabinetConfig,
  DisplayItem,
  GoodsConfig,
  GoodsType,
  MachineConfig,
  RoomConfig,
  RoomObject,
  Transform,
} from '../../shared';
import type { ImageResolver } from '../common/images';
import { Stage, usePrefersReducedMotion } from './Stage';

export type CameraView = 'front' | 'left' | 'right' | 'back' | 'free';
export interface GoodsLike {
  type: GoodsType;
  config: GoodsConfig;
  /** purchase snapshot urls (assetId → url) */
  imageUrls?: Record<string, string>;
}

/** Pure placement helpers (no three.js import, safe for the main bundle). */
export { suggestPlacement, cabinetBounds } from '../../scene/cabinet/layout';

const GoodsView = lazy(() => import('../../scene').then((m) => ({ default: m.GoodsView })));
const MachineView = lazy(() => import('../../scene').then((m) => ({ default: m.MachineView })));
const CabinetView = lazy(() => import('../../scene').then((m) => ({ default: m.CabinetView })));
const RoomView = lazy(() => import('../../scene').then((m) => ({ default: m.RoomView })));

/**
 * Fatal scene errors (no WebGL, lost context, render crash) are rethrown during
 * render so the Stage error boundary shows the explanation + retry. Image load
 * failures are not fatal.
 */
function useFatalSceneError() {
  const [err, setErr] = useState<Error | null>(null);
  if (err) throw err;
  return (e: { code: string; message: string }) => {
    if (e.code !== 'IMAGE_LOAD') setErr(new Error(`${e.code}: ${e.message}`));
  };
}

function Relay({ children }: { children: (onError: (e: { code: string; message: string }) => void) => ReactNode }) {
  const onError = useFatalSceneError();
  return <>{children(onError)}</>;
}

interface Common {
  label: string;
  resolve: ImageResolver;
  className?: string;
  fallback?: ReactNode;
}

export function GoodsStage({ config, autoRotate = true, ...c }: Common & { config: GoodsConfig; autoRotate?: boolean }) {
  const reduced = usePrefersReducedMotion();
  return (
    <Stage label={c.label} className={c.className} fallback={c.fallback}>
      <Relay>
        {(onError) => (
          <GoodsView onError={onError} config={config} resolveImage={c.resolve} autoRotate={autoRotate && !reduced} reducedMotion={reduced} ariaLabel={c.label} />
        )}
      </Relay>
    </Stage>
  );
}

export interface MachineListingView {
  id: string;
  goods: GoodsLike;
  stock: number;
}

export function MachineStage({
  config,
  listings,
  view,
  editable,
  selectedDecalId,
  onSelectListing,
  onSurfaceClick,
  onDisplayItemsChange,
  dropping,
  onDropComplete,
  onOutletClick,
  categories,
  onCategoryClick,
  onButtonClick,
  selectedListingId,
  disabled,
  ...c
}: Common & {
  config: MachineConfig;
  listings?: MachineListingView[];
  view?: CameraView;
  editable?: boolean;
  selectedDecalId?: string | null;
  onSelectListing?: (listingId: string) => void;
  onSurfaceClick?: (surfaceId: string, uv: [number, number]) => void;
  onDisplayItemsChange?: (items: DisplayItem[]) => void;
  dropping?: { purchaseId: string; goods: GoodsLike } | null;
  onDropComplete?: (purchaseId: string) => void;
  onOutletClick?: () => void;
  categories?: string[];
  onCategoryClick?: (category: string) => void;
  onButtonClick?: () => void;
  selectedListingId?: string | null;
  disabled?: boolean;
}) {
  const reduced = usePrefersReducedMotion();
  return (
    <Stage label={c.label} className={c.className} fallback={c.fallback}>
      <Relay>
        {(onError) => (
          <MachineView onError={onError}
        config={config}
        listings={listings}
        view={view}
        editable={editable}
        selectedDecalId={selectedDecalId}
        onSelectListing={onSelectListing}
        onSurfaceClick={onSurfaceClick}
        onDisplayItemChange={onDisplayItemsChange}
        dropping={dropping}
        onDropComplete={onDropComplete}
        onOutletClick={onOutletClick}
        categories={categories}
        onCategoryClick={onCategoryClick}
        onButtonClick={onButtonClick}
        selectedListingId={selectedListingId}
        disabled={disabled}
        resolveImage={c.resolve}
        reducedMotion={reduced}
        ariaLabel={c.label}
      />
        )}
      </Relay>
    </Stage>
  );
}

export interface CabinetItemView {
  id: string;
  goods: GoodsLike;
  transform: Transform;
}

export function CabinetStage({
  config,
  items,
  editable,
  selectedId,
  onSelect,
  onTransformChange,
  ...c
}: Common & {
  config: CabinetConfig;
  items: CabinetItemView[];
  editable?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onTransformChange?: (id: string, t: Transform) => void;
}) {
  const reduced = usePrefersReducedMotion();
  return (
    <Stage label={c.label} className={c.className} fallback={c.fallback}>
      <Relay>
        {(onError) => (
          <CabinetView onError={onError}
        config={config}
        items={items}
        editable={editable}
        selectedId={selectedId}
        onSelect={onSelect}
        onTransformChange={onTransformChange}
        resolveImage={c.resolve}
        reducedMotion={reduced}
        ariaLabel={c.label}
      />
        )}
      </Relay>
    </Stage>
  );
}

export function RoomStage({
  config,
  objects,
  machines,
  cabinets,
  editable,
  selectedId,
  onObjectClick,
  onObjectTransformChange,
  onSelect,
  ...c
}: Common & {
  config: RoomConfig;
  objects: RoomObject[];
  machines?: { id: string; config: MachineConfig }[];
  cabinets?: { id: string; config: CabinetConfig; items: CabinetItemView[] }[];
  editable?: boolean;
  selectedId?: string | null;
  onObjectClick?: (obj: RoomObject) => void;
  onObjectTransformChange?: (id: string, t: Transform) => void;
  /** selection while editing (onObjectClick is not called in edit mode) */
  onSelect?: (id: string | null) => void;
}) {
  const reduced = usePrefersReducedMotion();
  return (
    <Stage label={c.label} className={c.className} fallback={c.fallback}>
      <Relay>
        {(onError) => (
          <RoomView onError={onError}
        config={config}
        objects={objects}
        machines={machines}
        cabinets={cabinets}
        editable={editable}
        selectedId={selectedId}
        onObjectClick={onObjectClick}
        onObjectTransformChange={onObjectTransformChange}
        onSelect={onSelect}
        resolveImage={c.resolve}
        reducedMotion={reduced}
        ariaLabel={c.label}
      />
        )}
      </Relay>
    </Stage>
  );
}

/** Transparent PNG export. Loaded on demand. */
export async function exportGoodsPng(config: GoodsConfig, resolve: ImageResolver): Promise<Blob> {
  const m = await import('../../scene');
  return m.exportGoodsPng(config, resolve);
}
