/** A group with a controlled Transform; when `editing`, a TransformControls gizmo edits it. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { TransformControls } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import type { Group } from 'three';
import type { Transform } from '../../shared';
import { applyTransform, clampTransform, transformFromObject, type Bounds } from './transform';

export type TransformMode = 'translate' | 'rotate' | 'scale';

interface EditableProps {
  transform: Transform;
  editing?: boolean;
  mode?: TransformMode;
  bounds?: Bounds;
  /** restrict gizmo axes, e.g. floor objects: translate XZ, rotate Y */
  axes?: { x?: boolean; y?: boolean; z?: boolean };
  /** post-process the committed transform (e.g. floor snapping) */
  constrain?: (t: Transform) => Transform;
  onCommit?: (t: Transform) => void;
  onSelect?: () => void;
  children: ReactNode;
  size?: number;
}

export function Editable({ transform, editing, mode = 'translate', bounds, axes, constrain, onCommit, onSelect, children, size = 0.7 }: EditableProps) {
  const ref = useRef<Group>(null);
  const [obj, setObj] = useState<Group | null>(null);
  useLayoutEffect(() => {
    if (ref.current) applyTransform(ref.current, transform);
  }, [transform]);
  const commit = () => {
    const g = ref.current;
    if (!g) return;
    let t = transformFromObject(g);
    if (bounds) t = clampTransform(t, bounds);
    if (constrain) t = constrain(t);
    applyTransform(g, t);
    onCommit?.(t);
  };
  const click = onSelect
    ? (e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelect();
      }
    : undefined;
  return (
    <>
      <group
        ref={(g) => {
          ref.current = g;
          if (g !== obj) setObj(g);
        }}
        onClick={click}
      >
        {children}
      </group>
      {editing && obj && (
        <TransformControls
          object={obj}
          mode={mode}
          size={size}
          showX={axes?.x ?? true}
          showY={axes?.y ?? true}
          showZ={axes?.z ?? true}
          onMouseUp={commit}
        />
      )}
    </>
  );
}
