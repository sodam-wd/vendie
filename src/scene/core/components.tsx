/** Small reusable scene pieces: disposable geometry hook, image plane, decals. */
import { useContext, useEffect, useMemo, type DependencyList } from 'react';
import { DoubleSide, FrontSide, type BufferGeometry } from 'three';
import type { Decal, ImageRef } from '../../shared';
import { ImageUrlsContext, resolveRef, useSceneEnv } from './context';
import { useImageTexture } from './textures';

/** Memoised geometry disposed when deps change or on unmount. */
export function useGeometry<T extends BufferGeometry | null>(factory: () => T, deps: DependencyList): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const g = useMemo(factory, deps);
  useEffect(() => () => g?.dispose(), [g]);
  return g;
}

export function useResolvedUrl(ref: ImageRef | null | undefined): string | null {
  const env = useSceneEnv();
  const urls = useContext(ImageUrlsContext);
  return resolveRef(ref ?? null, env, urls);
}

export function useResolvedUrls(refs: (ImageRef | null | undefined)[]): (string | null)[] {
  const env = useSceneEnv();
  const urls = useContext(ImageUrlsContext);
  return refs.map((r) => resolveRef(r ?? null, env, urls));
}

interface ImagePlaneProps {
  image: ImageRef | null | undefined;
  /** longer side of the plane, in world units */
  size: number;
  position?: [number, number, number];
  rotation?: number;
  doubleSided?: boolean;
  opacity?: number;
  renderOrder?: number;
  /** keep alpha cut-out sharp (stickers, keyrings) */
  cutout?: boolean;
}

/** A flat plane showing an image with its natural aspect ratio. Renders nothing until loaded. */
export function ImagePlane({ image, size, position = [0, 0, 0], rotation = 0, doubleSided, opacity = 1, renderOrder, cutout = true }: ImagePlaneProps) {
  const url = useResolvedUrl(image);
  const { texture, image: img } = useImageTexture(url);
  if (!texture || !img) return null;
  const iw = img.naturalWidth || 1;
  const ih = img.naturalHeight || 1;
  const k = size / Math.max(iw, ih);
  return (
    <mesh position={position} rotation={[0, 0, rotation]} renderOrder={renderOrder}>
      <planeGeometry args={[iw * k, ih * k]} />
      <meshStandardMaterial
        map={texture}
        transparent={!cutout || opacity < 1}
        alphaTest={cutout ? 0.5 : 0}
        opacity={opacity}
        roughness={0.6}
        side={doubleSided ? DoubleSide : FrontSide}
        polygonOffset
        polygonOffsetFactor={-2}
      />
    </mesh>
  );
}

export interface SurfaceFrame {
  /** centre of the face in parent space */
  center: [number, number, number];
  /** face rotation (Euler) so local +Z is the outward normal */
  rotation: [number, number, number];
  width: number;
  height: number;
}

/** Decals for one surface: uv (0..1, origin bottom-left) mapped onto the face; scale 1 = 25% face width. */
export function SurfaceDecals({ decals, frame, selectedId }: { decals: Decal[]; frame: SurfaceFrame; selectedId?: string | null }) {
  if (!decals.length) return null;
  return (
    <group position={frame.center} rotation={frame.rotation}>
      {decals.map((d, i) => (
        <group key={d.id} position={[(d.uv[0] - 0.5) * frame.width, (d.uv[1] - 0.5) * frame.height, 0.003 + i * 0.0004]}>
          <ImagePlane image={d.image} size={d.scale * 0.25 * frame.width} rotation={d.rotation} renderOrder={2 + i} />
          {selectedId === d.id && (
            <mesh rotation={[0, 0, d.rotation]}>
              <ringGeometry args={[d.scale * 0.14 * frame.width, d.scale * 0.15 * frame.width, 32]} />
              <meshBasicMaterial color="#E8B9C9" />
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
}
