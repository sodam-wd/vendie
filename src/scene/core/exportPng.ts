/**
 * Transparent PNG export through an offscreen render target.
 * The render target stores linear, alpha-premultiplied colour (three renders to
 * targets in the working colour space without output conversion), so pixels
 * are un-premultiplied, sRGB-encoded and flipped on the CPU.
 */
import { Color, LinearFilter, RGBAFormat, UnsignedByteType, WebGLRenderTarget } from 'three';
import type { Camera, PerspectiveCamera, Scene, WebGLRenderer } from 'three';

let srgbLut: Uint8Array | null = null;
function lut(): Uint8Array {
  if (srgbLut) return srgbLut;
  srgbLut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    srgbLut[i] = Math.round(Math.min(1, Math.max(0, s)) * 255);
  }
  return srgbLut;
}

/**
 * Convert raw render-target pixels (bottom-up rows, linear premultiplied RGBA)
 * into top-down straight-alpha sRGB RGBA. Pure; exported for tests.
 */
export function convertRenderTargetPixels(src: Uint8Array, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(width * height * 4));
  const L = lut();
  for (let y = 0; y < height; y++) {
    const sy = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const si = (sy * width + x) * 4;
      const di = (y * width + x) * 4;
      const a = src[si + 3];
      if (a === 0) continue;
      for (let c = 0; c < 3; c++) {
        const lin = Math.min(255, Math.round((src[si + c] * 255) / a));
        out[di + c] = L[lin];
      }
      out[di + 3] = a;
    }
  }
  return out;
}

export interface ExportOptions {
  width?: number;
  height?: number;
}

export async function exportTransparentPng(
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  { width = 1024, height = 1024 }: ExportOptions = {},
): Promise<Blob> {
  const w = Math.max(16, Math.min(4096, Math.round(width)));
  const h = Math.max(16, Math.min(4096, Math.round(height)));
  const rt = new WebGLRenderTarget(w, h, {
    format: RGBAFormat,
    type: UnsignedByteType,
    samples: 4,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  });
  const prevTarget = gl.getRenderTarget();
  const prevClear = new Color();
  gl.getClearColor(prevClear);
  const prevAlpha = gl.getClearAlpha();
  const prevBg = scene.background;
  const cam = camera as PerspectiveCamera;
  const prevAspect = cam.isPerspectiveCamera ? cam.aspect : 0;
  try {
    scene.background = null;
    if (cam.isPerspectiveCamera) {
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    }
    gl.setRenderTarget(rt);
    gl.setClearColor(0x000000, 0);
    gl.clear(true, true, true);
    gl.render(scene, camera);
    const buf = new Uint8Array(w * h * 4);
    await gl.readRenderTargetPixelsAsync(rt, 0, 0, w, h, buf);
    const pixels = convertRenderTargetPixels(buf, w, h);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.putImageData(new ImageData(pixels, w, h, { colorSpace: 'srgb' }), 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
    );
  } finally {
    scene.background = prevBg;
    if (cam.isPerspectiveCamera) {
      cam.aspect = prevAspect;
      cam.updateProjectionMatrix();
    }
    gl.setRenderTarget(prevTarget);
    gl.setClearColor(prevClear, prevAlpha);
    rt.dispose();
  }
}

