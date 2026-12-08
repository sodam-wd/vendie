/** My Room diorama: wallpaper / floor + placed machines, cabinets, workbench, storage and furniture. */
import { useMemo, type ReactNode } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { DoubleSide } from 'three';
import {
  defaultGoodsConfig,
  defaultMachineConfig,
  type CabinetConfig,
  type FurnitureKind,
  type MachineConfig,
  type RoomConfig,
  type RoomObject,
  type Transform,
} from '../../shared';
import { ROOM_HALF, restoreRoomConfig, restoreRoomObjects } from '../core/restore';
import { PlainMat, SurfaceMat } from '../core/materials';
import { shade } from '../core/patterns';
import { Editable } from '../core/Editable';
import { floorTransform } from '../core/transform';
import { MachineModel } from '../machine/MachineModel';
import { CabinetModel, type CabinetItem } from '../cabinet/CabinetModel';
import { GoodsModel } from '../goods/GoodsModel';

export const ROOM_SIZE = ROOM_HALF * 2;
export const ROOM_HEIGHT = 3;

export interface RoomModelProps {
  config: RoomConfig;
  objects: RoomObject[];
  machines?: Record<string, MachineConfig>;
  cabinets?: Record<string, { config: CabinetConfig; items?: CabinetItem[] }>;
  /** navigation click (not called while editing) */
  onObjectClick?: (obj: RoomObject) => void;
  editable?: boolean;
  transformMode?: 'translate' | 'rotate';
  selectedObjectId?: string | null;
  onObjectSelect?: (id: string | null) => void;
  onObjectTransform?: (id: string, t: Transform) => void;
  /** custom renderer; return undefined to use the built-in model */
  renderObject?: (obj: RoomObject) => ReactNode | undefined;
}

const constrain = (t: Transform) => floorTransform(t, ROOM_HALF - 0.4);

export function RoomModel(props: RoomModelProps) {
  const cfg = useMemo(() => restoreRoomConfig(props.config), [props.config]);
  const objects = useMemo(() => restoreRoomObjects(props.objects), [props.objects]);
  const S = ROOM_SIZE;
  const H = ROOM_HEIGHT;
  const T = 0.12;
  const deselect =
    props.editable && props.onObjectSelect
      ? (e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          props.onObjectSelect!(null);
        }
      : undefined;
  return (
    <group>
      <group onClick={deselect}>
        {/* floor slab */}
        <mesh position={[0, -T / 2, 0]}>
          <boxGeometry args={[S + T, T, S + T]} />
          <PlainMat color={shade(cfg.floor.color, -0.2)} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
          <planeGeometry args={[S, S]} />
          <SurfaceMat surface={cfg.floor} repeat={[S / 0.75, S / 0.75]} />
        </mesh>
        {/* back wall */}
        <mesh position={[0, H / 2, -S / 2 - T / 2]}>
          <boxGeometry args={[S + T * 2, H, T]} />
          <PlainMat color={shade(cfg.wall.color, -0.12)} />
        </mesh>
        <mesh position={[0, H / 2, -S / 2 + 0.001]}>
          <planeGeometry args={[S, H]} />
          <SurfaceMat surface={cfg.wall} repeat={[S / 0.6, H / 0.6]} />
        </mesh>
        {/* left wall */}
        <mesh position={[-S / 2 - T / 2, H / 2, 0]}>
          <boxGeometry args={[T, H, S]} />
          <PlainMat color={shade(cfg.wall.color, -0.12)} />
        </mesh>
        <mesh position={[-S / 2 + 0.001, H / 2, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[S, H]} />
          <SurfaceMat surface={cfg.wall} repeat={[S / 0.6, H / 0.6]} />
        </mesh>
        {/* skirting */}
        <mesh position={[0, 0.05, -S / 2 + 0.012]}>
          <boxGeometry args={[S, 0.1, 0.024]} />
          <PlainMat color="#FAF6ED" finish="glossy" />
        </mesh>
        <mesh position={[-S / 2 + 0.012, 0.05, 0]}>
          <boxGeometry args={[0.024, 0.1, S]} />
          <PlainMat color="#FAF6ED" finish="glossy" />
        </mesh>
        {/* window on the back wall for a toy-shop feel */}
        <group position={[1.4, 1.8, -S / 2 + 0.02]}>
          <mesh>
            <boxGeometry args={[1.1, 0.9, 0.03]} />
            <PlainMat color="#FAF6ED" finish="glossy" />
          </mesh>
          <mesh position={[0, 0, 0.016]}>
            <planeGeometry args={[0.96, 0.76]} />
            <meshStandardMaterial color="#CFE6F2" emissive="#CFE6F2" emissiveIntensity={0.35} />
          </mesh>
          <mesh position={[0, 0, 0.02]}>
            <boxGeometry args={[0.03, 0.76, 0.01]} />
            <PlainMat color="#FAF6ED" />
          </mesh>
        </group>
      </group>

      {objects.map((o) => {
        const selected = props.selectedObjectId === o.id;
        const editing = !!props.editable && selected;
        const nav = !props.editable && props.onObjectClick ? () => props.onObjectClick!(o) : undefined;
        return (
          <Editable
            key={o.id}
            transform={o.transform}
            editing={editing}
            mode={props.transformMode ?? 'translate'}
            axes={props.transformMode === 'rotate' ? { x: false, y: true, z: false } : { x: true, y: false, z: true }}
            constrain={constrain}
            size={0.9}
            onSelect={props.editable ? () => props.onObjectSelect?.(o.id) : nav}
            onCommit={(t) => props.onObjectTransform?.(o.id, t)}
          >
            <group
              onPointerOver={
                nav || props.editable
                  ? (e) => {
                      e.stopPropagation();
                      document.body.style.cursor = 'pointer';
                    }
                  : undefined
              }
              onPointerOut={nav || props.editable ? () => (document.body.style.cursor = '') : undefined}
            >
              {props.renderObject?.(o) ?? <BuiltInObject obj={o} machines={props.machines} cabinets={props.cabinets} />}
            </group>
            {selected && props.editable && (
              <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
                <ringGeometry args={[0.75, 0.82, 48]} />
                <meshBasicMaterial color="#E8B9C9" />
              </mesh>
            )}
          </Editable>
        );
      })}
    </group>
  );
}

function BuiltInObject({ obj, machines, cabinets }: { obj: RoomObject; machines?: RoomModelProps['machines']; cabinets?: RoomModelProps['cabinets'] }) {
  switch (obj.objectType) {
    case 'machine': {
      const m = (obj.objectId && machines?.[obj.objectId]) || defaultMachineConfig('fixed');
      return <MachineModel config={m} />;
    }
    case 'cabinet': {
      const c = obj.objectId ? cabinets?.[obj.objectId] : undefined;
      if (!c) return <Storage />;
      return <CabinetModel config={c.config} items={c.items ?? []} />;
    }
    case 'workbench':
      return <Workbench />;
    case 'storage':
      return <Storage />;
    case 'furniture':
      return <Furniture kind={(obj.objectId as FurnitureKind) ?? 'plant'} />;
  }
}

/* ───────── built-in props ───────── */

function Workbench() {
  const sample = useMemo(() => defaultGoodsConfig('badge'), []);
  return (
    <group>
      <mesh position={[0, 0.78, 0]}>
        <boxGeometry args={[1.3, 0.06, 0.7]} />
        <PlainMat color="#D9B98F" />
      </mesh>
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * 0.58, 0.375, sz * 0.28]}>
            <boxGeometry args={[0.06, 0.75, 0.06]} />
            <PlainMat color="#B89A74" />
          </mesh>
        )),
      )}
      {/* cutting mat, paint pots, a badge in progress */}
      <mesh position={[-0.15, 0.815, 0]}>
        <boxGeometry args={[0.6, 0.01, 0.4]} />
        <PlainMat color="#B9D5C4" />
      </mesh>
      {['#E8B9C9', '#C8B8E0', '#EAD4A0'].map((c, i) => (
        <mesh key={c} position={[0.35 + i * 0.1, 0.85, -0.18]}>
          <cylinderGeometry args={[0.035, 0.035, 0.08, 16]} />
          <PlainMat color={c} finish="glossy" />
        </mesh>
      ))}
      <group position={[-0.15, 0.84, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={0.2}>
        <GoodsModel config={sample} />
      </group>
    </group>
  );
}

function Storage() {
  return (
    <group>
      <mesh position={[0, 0.25, 0]}>
        <boxGeometry args={[0.8, 0.5, 0.55]} />
        <PlainMat color="#EAD4A0" />
      </mesh>
      <mesh position={[0, 0.52, 0]}>
        <boxGeometry args={[0.84, 0.06, 0.59]} />
        <PlainMat color="#E8B9C9" finish="glossy" />
      </mesh>
      <mesh position={[0, 0.3, 0.28]}>
        <boxGeometry args={[0.2, 0.06, 0.02]} />
        <PlainMat color="#897568" />
      </mesh>
    </group>
  );
}

function Furniture({ kind }: { kind: FurnitureKind }) {
  switch (kind) {
    case 'rug':
      return (
        <mesh position={[0, 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[1, 0.7, 1]}>
          <circleGeometry args={[0.9, 48]} />
          <PlainMat color="#C8B8E0" />
        </mesh>
      );
    case 'plant':
      return (
        <group>
          <mesh position={[0, 0.18, 0]}>
            <cylinderGeometry args={[0.16, 0.12, 0.36, 20]} />
            <PlainMat color="#E8B9C9" finish="glossy" />
          </mesh>
          {[
            [0, 0.55, 0, 0.2],
            [0.12, 0.45, 0.05, 0.15],
            [-0.11, 0.47, -0.04, 0.15],
          ].map(([x, y, z, r], i) => (
            <mesh key={i} position={[x, y, z]}>
              <sphereGeometry args={[r, 16, 12]} />
              <PlainMat color="#9CC5A8" />
            </mesh>
          ))}
        </group>
      );
    case 'lamp':
      return (
        <group>
          <mesh position={[0, 0.03, 0]}>
            <cylinderGeometry args={[0.15, 0.17, 0.06, 20]} />
            <PlainMat color="#897568" />
          </mesh>
          <mesh position={[0, 0.65, 0]}>
            <cylinderGeometry args={[0.015, 0.015, 1.2, 8]} />
            <PlainMat color="#897568" finish="metal" />
          </mesh>
          <mesh position={[0, 1.3, 0]}>
            <cylinderGeometry args={[0.14, 0.24, 0.26, 24, 1, true]} />
            <meshStandardMaterial color="#FFF6E0" emissive="#FFE7B0" emissiveIntensity={0.6} side={DoubleSide} />
          </mesh>
          <pointLight position={[0, 1.25, 0]} color="#FFE7B0" intensity={0.8} distance={3} decay={1.6} />
        </group>
      );
    case 'chair':
      return (
        <group>
          <mesh position={[0, 0.45, 0]}>
            <boxGeometry args={[0.45, 0.06, 0.45]} />
            <PlainMat color="#B9D5C4" />
          </mesh>
          <mesh position={[0, 0.75, -0.2]}>
            <boxGeometry args={[0.45, 0.55, 0.05]} />
            <PlainMat color="#B9D5C4" />
          </mesh>
          {[-1, 1].map((sx) =>
            [-1, 1].map((sz) => (
              <mesh key={`${sx}${sz}`} position={[sx * 0.19, 0.21, sz * 0.19]}>
                <cylinderGeometry args={[0.02, 0.02, 0.42, 8]} />
                <PlainMat color="#897568" />
              </mesh>
            )),
          )}
        </group>
      );
    case 'table':
    default:
      return (
        <group>
          <mesh position={[0, 0.55, 0]}>
            <cylinderGeometry args={[0.45, 0.45, 0.05, 32]} />
            <PlainMat color="#FAF6ED" finish="glossy" />
          </mesh>
          <mesh position={[0, 0.27, 0]}>
            <cylinderGeometry args={[0.04, 0.04, 0.52, 12]} />
            <PlainMat color="#897568" />
          </mesh>
          <mesh position={[0, 0.02, 0]}>
            <cylinderGeometry args={[0.22, 0.24, 0.04, 24]} />
            <PlainMat color="#897568" />
          </mesh>
        </group>
      );
  }
}
