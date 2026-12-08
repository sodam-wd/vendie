/**
 * Test double for features/scene-bridge (jsdom has no WebGL).
 * Usage in a test file: vi.mock('../scene-bridge', () => import('../testing/sceneMock'))
 */
import { useEffect } from 'react';
import type { GoodsConfig } from '../../shared';

export type CameraView = 'front' | 'left' | 'right' | 'back' | 'free';

export function GoodsStage({ label }: { label: string }) {
  return <div role="region" aria-label={label} data-testid="goods-stage" />;
}

export function MachineStage(props: {
  label: string;
  listings?: { id: string }[];
  dropping?: { purchaseId: string } | null;
  onDropComplete?: (id: string) => void;
  onOutletClick?: () => void;
  onSelectListing?: (id: string) => void;
}) {
  const { dropping, onDropComplete } = props;
  useEffect(() => {
    if (dropping) onDropComplete?.(dropping.purchaseId);
  }, [dropping, onDropComplete]);
  return (
    <div role="region" aria-label={props.label} data-testid="machine-stage">
      <button type="button" data-testid="stage-outlet" onClick={() => props.onOutletClick?.()}>
        outlet
      </button>
    </div>
  );
}

export function CabinetStage({ label }: { label: string }) {
  return <div role="region" aria-label={label} data-testid="cabinet-stage" />;
}

export function RoomStage({
  label,
  objects,
  onObjectClick,
}: {
  label: string;
  objects: { id: string; objectType: string; objectId: string | null }[];
  onObjectClick?: (o: never) => void;
}) {
  return (
    <div role="region" aria-label={label} data-testid="room-stage">
      {objects.map((o) => (
        <button key={o.id} type="button" data-testid={`room-obj-${o.objectType}`} onClick={() => onObjectClick?.(o as never)}>
          {o.objectType}
        </button>
      ))}
    </div>
  );
}

export { suggestPlacement, cabinetBounds } from '../../scene/cabinet/layout';

export async function exportGoodsPng(_c: GoodsConfig): Promise<Blob> {
  return new Blob([], { type: 'image/png' });
}
