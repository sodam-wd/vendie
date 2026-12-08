/** Virtual coin model and coin-insert animation. */
import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { useSceneEnv } from '../core/context';
import { useCanvasTexture, useFontsReady, FONT_STACKS } from '../core/textures';

export const COIN_RADIUS = 0.05;

export function Coin({ spinning, radius = COIN_RADIUS }: { spinning?: boolean; radius?: number }) {
  const env = useSceneEnv();
  const ref = useRef<Group>(null);
  const fonts = useFontsReady();
  const face = useCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#E9C46A';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#B8902F';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w / 2 - 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#9C7A2A';
      ctx.font = `700 64px ${FONT_STACKS.rounded}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('V', w / 2, h / 2 + 4);
    },
    [fonts],
  );
  useFrame((_, dt) => {
    if (spinning && !env.reducedMotion && ref.current) ref.current.rotation.y += dt * 2.5;
  });
  const t = radius * 0.22;
  return (
    <group ref={ref}>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[radius, radius, t, 40]} />
        <meshPhysicalMaterial color="#E2B84F" metalness={0.8} roughness={0.3} clearcoat={0.5} />
      </mesh>
      {[1, -1].map((s) => (
        <mesh key={s} position={[0, 0, (s * t) / 2 + s * 0.0005]} rotation={[0, s > 0 ? 0 : Math.PI, 0]}>
          <circleGeometry args={[radius * 0.98, 40]} />
          <meshPhysicalMaterial map={face} metalness={0.6} roughness={0.35} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Coin sliding into a slot. Place it at the slot position; the coin starts in
 * front (+Z) and moves into the slot. Plays whenever `playKey` changes.
 */
export function CoinInsert({ playKey, onDone, duration = 0.6 }: { playKey?: string | null; onDone?: (key: string) => void; duration?: number }) {
  const env = useSceneEnv();
  const ref = useRef<Group>(null);
  const state = useRef<{ key: string | null; t: number; done: boolean }>({ key: null, t: 0, done: true });
  useEffect(() => {
    if (!playKey) return;
    state.current = { key: playKey, t: 0, done: false };
    if (env.reducedMotion) {
      state.current.done = true;
      onDone?.(playKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playKey]);
  useFrame((_, dt) => {
    const g = ref.current;
    const s = state.current;
    if (!g) return;
    if (s.done) {
      g.visible = false;
      return;
    }
    s.t = Math.min(1, s.t + dt / duration);
    const k = s.t;
    g.visible = true;
    // approach (0..0.6) then slide in (0.6..1)
    const z = k < 0.6 ? 0.25 * (1 - k / 0.6) + 0.02 : 0.02 - ((k - 0.6) / 0.4) * 0.06;
    g.position.set(0, 0, z);
    g.rotation.set(0, Math.PI / 2, 0);
    if (s.t >= 1) {
      s.done = true;
      g.visible = false;
      if (s.key) onDone?.(s.key);
    }
  });
  return (
    <group ref={ref} visible={false}>
      <group rotation={[0, 0, Math.PI / 2]}>
        <Coin />
      </group>
    </group>
  );
}
