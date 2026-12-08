/** Finish (matte / glossy / metal) → PBR parameters, and surface material components. */
import { useContext } from 'react';
import { DoubleSide, FrontSide, type Side } from 'three';
import type { MaterialFinish, SurfaceMaterial } from '../../shared';
import { ImageUrlsContext, resolveRef, useSceneEnv } from './context';
import { useImageTexture, usePatternTexture } from './textures';

export interface FinishParams {
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
}

export function finishParams(finish: MaterialFinish | 'hologram'): FinishParams {
  switch (finish) {
    case 'matte':
      return { roughness: 0.85, metalness: 0, clearcoat: 0, clearcoatRoughness: 1 };
    case 'glossy':
      return { roughness: 0.3, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.08 };
    case 'metal':
      return { roughness: 0.32, metalness: 0.6, clearcoat: 0.3, clearcoatRoughness: 0.2 };
    case 'hologram':
      return { roughness: 0.2, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 };
  }
}

interface SurfaceMatProps {
  surface: SurfaceMaterial;
  /** texture repetitions across this face */
  repeat?: [number, number];
  side?: Side;
  attach?: string;
}

/** Material for a configurable surface: colour + finish + pattern or image. */
export function SurfaceMat({ surface, repeat = [1, 1], side = FrontSide, attach }: SurfaceMatProps) {
  const env = useSceneEnv();
  const urls = useContext(ImageUrlsContext);
  const imgUrl = resolveRef(surface.image ?? null, env, urls);
  const { texture: imgTex } = useImageTexture(imgUrl);
  const patTex = usePatternTexture(surface.pattern, surface.color, surface.patternColor, repeat);
  const map = imgTex ?? patTex;
  const f = finishParams(surface.finish);
  return (
    <meshPhysicalMaterial
      attach={attach}
      color={map ? '#ffffff' : surface.color}
      map={map}
      roughness={f.roughness}
      metalness={f.metalness}
      clearcoat={f.clearcoat}
      clearcoatRoughness={f.clearcoatRoughness}
      side={side}
    />
  );
}

export function PlainMat({
  color,
  finish = 'matte',
  attach,
  side = FrontSide,
  transparent,
  opacity,
}: {
  color: string;
  finish?: MaterialFinish;
  attach?: string;
  side?: Side;
  transparent?: boolean;
  opacity?: number;
}) {
  const f = finishParams(finish);
  return (
    <meshPhysicalMaterial
      attach={attach}
      color={color}
      roughness={f.roughness}
      metalness={f.metalness}
      clearcoat={f.clearcoat}
      clearcoatRoughness={f.clearcoatRoughness}
      side={side}
      transparent={transparent}
      opacity={opacity ?? 1}
    />
  );
}

/** Clear acrylic: cheap transparency (no transmission pass) with a glossy coat. */
export function AcrylicMat({ opacity = 0.35, tint = '#ffffff', attach }: { opacity?: number; tint?: string; attach?: string }) {
  return (
    <meshPhysicalMaterial
      attach={attach}
      color={tint}
      transparent
      opacity={opacity}
      roughness={0.05}
      metalness={0}
      clearcoat={0.6}
      clearcoatRoughness={0.05}
      depthWrite={false}
      side={DoubleSide}
    />
  );
}

/** Glass pane (machine window, glass cabinet). */
export function GlassMat({ opacity, tint = '#EAF4F7' }: { opacity: number; tint?: string }) {
  return (
    <meshPhysicalMaterial
      color={tint}
      transparent
      opacity={opacity}
      roughness={0.04}
      metalness={0}
      clearcoat={1}
      clearcoatRoughness={0.02}
      depthWrite={false}
      side={DoubleSide}
    />
  );
}
