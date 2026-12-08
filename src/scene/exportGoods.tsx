/**
 * Offscreen transparent PNG export of a goods design, without a mounted
 * canvas: renders the goods into a temporary R3F root, waits for its images,
 * reads it through a render target and disposes everything.
 */
import { createRoot, useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type { Camera, Scene, WebGLRenderer } from 'three';
import type { GoodsConfig, ImageRef } from '../shared';
import { SceneEnvContext, type SceneEnv } from './core/context';
import { SceneLights } from './core/Lights';
import { exportTransparentPng } from './core/exportPng';
import { pendingImageLoads } from './core/textures';
import { GoodsModel } from './goods/GoodsModel';
import { isWebGLAvailable } from './SceneCanvas';

export interface GoodsExportOptions {
  size?: number;
  /** yaw in radians (0 = front) */
  angle?: number;
  imageUrls?: Record<string, string>;
  timeoutMs?: number;
}

interface Ctx {
  gl: WebGLRenderer;
  scene: Scene;
  camera: Camera;
  frames: number;
}

function Probe({ onFrame }: { onFrame: (c: Ctx) => void }) {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    camera.lookAt(0, 0, 0);
  }, [camera]);
  let frames = 0;
  useFrame(() => {
    frames++;
    onFrame({ gl, scene, camera, frames });
  });
  return null;
}

export async function exportGoodsPng(
  config: GoodsConfig,
  resolve: (ref: ImageRef) => string | null,
  { size = 1024, angle = 0, imageUrls, timeoutMs = 10000 }: GoodsExportOptions = {},
): Promise<Blob> {
  if (!isWebGLAvailable()) throw new Error('WebGL is not available in this browser.');
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const root = createRoot(canvas);
  const dist = 2.6;
  await root.configure({
    size: { width: size, height: size, top: 0, left: 0 },
    dpr: 1,
    flat: true,
    frameloop: 'always',
    gl: { antialias: true, alpha: true, preserveDrawingBuffer: false },
    camera: { position: [Math.sin(angle) * dist, 0.15, Math.cos(angle) * dist], fov: 35, near: 0.05, far: 50 },
  });
  const env: SceneEnv = { resolveImage: resolve, reducedMotion: true, reportError: () => {} };
  try {
    const ctx = await new Promise<Ctx>((ok, fail) => {
      const started = performance.now();
      let settledFrames = 0;
      const timer = setTimeout(() => fail(new Error('Export timed out while loading images.')), timeoutMs);
      root.render(
        <SceneEnvContext.Provider value={env}>
          <SceneLights />
          <GoodsModel config={config} imageUrls={imageUrls} />
          <Probe
            onFrame={(c) => {
              // wait until no image is loading for a few consecutive frames
              settledFrames = pendingImageLoads() === 0 ? settledFrames + 1 : 0;
              if (c.frames > 3 && settledFrames > 6 && performance.now() - started > 120) {
                clearTimeout(timer);
                ok(c);
              }
            }}
          />
        </SceneEnvContext.Provider>,
      );
    });
    return await exportTransparentPng(ctx.gl, ctx.scene, ctx.camera, { width: size, height: size });
  } finally {
    root.unmount();
  }
}
