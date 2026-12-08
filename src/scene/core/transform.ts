/** Transform helpers (pure except transformFromObject/applyTransform, which only read/write an Object3D). */
import { Euler, Quaternion, Vector3, type Object3D } from 'three';
import type { Transform, Vec3 } from '../../shared';
import { clamp } from './restore';

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

export function transformFromObject(o: Object3D): Transform {
  return {
    position: [r4(o.position.x), r4(o.position.y), r4(o.position.z)],
    rotation: [r4(o.rotation.x), r4(o.rotation.y), r4(o.rotation.z)],
    scale: [r4(o.scale.x), r4(o.scale.y), r4(o.scale.z)],
  };
}

export function applyTransform(o: Object3D, t: Transform): void {
  o.position.set(...t.position);
  o.rotation.set(t.rotation[0], t.rotation[1], t.rotation[2], 'XYZ');
  o.scale.set(...t.scale);
}

export interface Bounds {
  min: Vec3;
  max: Vec3;
  /** scale range (uniform clamp per axis) */
  minScale?: number;
  maxScale?: number;
}

export function clampTransform(t: Transform, b: Bounds): Transform {
  const lo = b.minScale ?? 0.1;
  const hi = b.maxScale ?? 4;
  return {
    position: [0, 1, 2].map((i) => r4(clamp(t.position[i], b.min[i], b.max[i]))) as Vec3,
    rotation: t.rotation.map((v) => r4(wrapAngle(v))) as Vec3,
    scale: t.scale.map((v) => r4(clamp(v, lo, hi))) as Vec3,
  };
}

/** Wrap to (-π, π]. */
export function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  let r = a % twoPi;
  if (r <= -Math.PI) r += twoPi;
  if (r > Math.PI) r -= twoPi;
  return r;
}

export type NudgeKind = 'move' | 'rotate' | 'scale';

/**
 * Keyboard/button alternative to dragging. move: delta in world units on axis;
 * rotate: delta radians around axis; scale: multiplies all axes by (1+delta).
 */
export function nudgeTransform(t: Transform, axis: 'x' | 'y' | 'z', delta: number, kind: NudgeKind, bounds?: Bounds): Transform {
  const i = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const next: Transform = { position: [...t.position], rotation: [...t.rotation], scale: [...t.scale] };
  if (kind === 'move') next.position[i] += delta;
  else if (kind === 'rotate') next.rotation[i] += delta;
  else next.scale = next.scale.map((s) => s * (1 + delta)) as Vec3;
  return bounds ? clampTransform(next, bounds) : next;
}

/** Restrict a transform to floor movement + yaw (room furniture). */
export function floorTransform(t: Transform, half: number): Transform {
  return {
    position: [r4(clamp(t.position[0], -half, half)), 0, r4(clamp(t.position[2], -half, half))],
    rotation: [0, r4(wrapAngle(t.rotation[1])), 0],
    scale: [...t.scale],
  };
}

export type ViewPreset = 'front' | 'left' | 'right' | 'back' | 'free';

export const VIEW_PRESETS: ViewPreset[] = ['front', 'left', 'right', 'back', 'free'];

/** Camera position for a preset around `target` at `distance` (slightly elevated). */
export function viewPosition(view: Exclude<ViewPreset, 'free'>, target: Vec3, distance: number, elevation = 0.18): Vec3 {
  const yaw = { front: 0, right: Math.PI / 2, back: Math.PI, left: -Math.PI / 2 }[view];
  const h = Math.cos(elevation) * distance;
  return [
    r4(target[0] + Math.sin(yaw) * h),
    r4(target[1] + Math.sin(elevation) * distance),
    r4(target[2] + Math.cos(yaw) * h),
  ];
}

export interface FaceFrame {
  center: Vec3;
  rotation: Vec3;
  width: number;
  height: number;
}

/** Convert a point (in the parent space of the face) to face UV (0..1, origin bottom-left), clamped. */
export function pointToFaceUv(p: Vec3, f: FaceFrame): [number, number] {
  const q = new Quaternion().setFromEuler(new Euler(...f.rotation)).invert();
  const local = new Vector3(p[0] - f.center[0], p[1] - f.center[1], p[2] - f.center[2]).applyQuaternion(q);
  return [r4(clamp(local.x / f.width + 0.5, 0, 1)), r4(clamp(local.y / f.height + 0.5, 0, 1))];
}
/**
 * Camera distance multiplier for the canvas aspect ratio: views are framed for
 * a landscape canvas (`ref` = width/height); narrower canvases move the camera
 * back proportionally so the horizontal extent stays visible. Never closer.
 */
export function fitDistanceFactor(aspect: number, ref = 1.6, max = 2.6): number {
  if (!Number.isFinite(aspect) || aspect <= 0) return 1;
  return r4(clamp(ref / aspect, 1, max));
}