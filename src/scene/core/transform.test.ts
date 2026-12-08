import { describe, expect, it } from 'vitest';
import { Object3D } from 'three';
import { MACHINE_SURFACES } from '../../shared';
import { applyTransform, clampTransform, fitDistanceFactor, floorTransform, nudgeTransform, pointToFaceUv, transformFromObject, viewPosition, wrapAngle } from './transform';
import { surfaceFrame, MACHINE_W, MACHINE_H, MACHINE_D } from '../machine/layout';

const T = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };

describe('transforms', () => {
  it('object ↔ transform round trip', () => {
    const o = new Object3D();
    const t = { position: [1, 2, 3] as [number, number, number], rotation: [0.1, 0.2, 0.3] as [number, number, number], scale: [2, 2, 2] as [number, number, number] };
    applyTransform(o, t);
    expect(transformFromObject(o)).toEqual(t);
  });

  it('clamps position / scale and wraps rotation', () => {
    const c = clampTransform({ position: [5, -5, 0.5], rotation: [0, 7, -7], scale: [10, 0.01, 1] }, { min: [-1, -1, -1], max: [1, 1, 1], minScale: 0.5, maxScale: 2 });
    expect(c.position).toEqual([1, -1, 0.5]);
    expect(c.scale).toEqual([2, 0.5, 1]);
    expect(c.rotation[1]).toBeCloseTo(7 - Math.PI * 2, 3);
    expect(wrapAngle(Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI);
  });

  it('nudge (keyboard alternative)', () => {
    expect(nudgeTransform(T, 'x', 0.1, 'move').position).toEqual([0.1, 0, 0]);
    expect(nudgeTransform(T, 'y', 0.5, 'rotate').rotation).toEqual([0, 0.5, 0]);
    expect(nudgeTransform(T, 'x', 0.1, 'scale').scale.map((v) => +v.toFixed(3))).toEqual([1.1, 1.1, 1.1]);
    expect(nudgeTransform(T, 'z', 9, 'move', { min: [-1, -1, -1], max: [1, 1, 1] }).position).toEqual([0, 0, 1]);
  });

  it('floorTransform keeps objects on the floor with yaw only', () => {
    const f = floorTransform({ position: [9, 3, -9], rotation: [1, 0.5, 1], scale: [1, 1, 1] }, 2.6);
    expect(f.position).toEqual([2.6, 0, -2.6]);
    expect(f.rotation).toEqual([0, 0.5, 0]);
  });

  it('view presets: front/back on z, left/right on x, all at the given distance', () => {
    const tgt: [number, number, number] = [0, 1, 0];
    const f = viewPosition('front', tgt, 4);
    const b = viewPosition('back', tgt, 4);
    const l = viewPosition('left', tgt, 4);
    const r = viewPosition('right', tgt, 4);
    expect(f[2]).toBeGreaterThan(3);
    expect(b[2]).toBeLessThan(-3);
    expect(l[0]).toBeLessThan(-3);
    expect(r[0]).toBeGreaterThan(3);
    for (const p of [f, b, l, r]) expect(Math.hypot(p[0] - tgt[0], p[1] - tgt[1], p[2] - tgt[2])).toBeCloseTo(4, 3);
  });

  it('camera fit: portrait canvases move the camera back, landscape unchanged', () => {
    expect(fitDistanceFactor(2.2)).toBe(1);
    expect(fitDistanceFactor(1.6)).toBe(1);
    expect(fitDistanceFactor(1)).toBeCloseTo(1.6);
    expect(fitDistanceFactor(390 / 844)).toBeCloseTo(2.6); // capped
    expect(fitDistanceFactor(0)).toBe(1);
    expect(fitDistanceFactor(NaN)).toBe(1);
  });

  it('surface click → decal uv on every machine face', () => {
    // centre of each face → (0.5, 0.5)
    for (const id of MACHINE_SURFACES) {
      const f = surfaceFrame(id);
      expect(pointToFaceUv(f.center, f)).toEqual([0.5, 0.5]);
    }
    // front: bottom-left corner seen from the front
    expect(pointToFaceUv([-MACHINE_W / 2, 0, MACHINE_D / 2], surfaceFrame('front'))).toEqual([0, 0]);
    // left face seen from outside (-x): its right edge is the front (+z)
    expect(pointToFaceUv([-MACHINE_W / 2, MACHINE_H, MACHINE_D / 2], surfaceFrame('left'))).toEqual([1, 1]);
    // right face seen from outside (+x): its right edge is the back (-z)
    expect(pointToFaceUv([MACHINE_W / 2, 0, -MACHINE_D / 2], surfaceFrame('right'))[0]).toBe(1);
    // back face seen from behind: its right edge is -x
    expect(pointToFaceUv([-MACHINE_W / 2, MACHINE_H / 2, -MACHINE_D / 2], surfaceFrame('back'))[0]).toBe(1);
    // top face: v = 1 at the back
    expect(pointToFaceUv([0, MACHINE_H, -MACHINE_D / 2], surfaceFrame('top'))[1]).toBe(1);
  });
});
