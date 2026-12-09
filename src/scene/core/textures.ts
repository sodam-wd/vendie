/**
 * Image / texture caches with reference counting and dispose.
 * - Images load with crossOrigin="anonymous". Same-origin blob: and data: URLs never
 *   taint the canvas, so WebGL upload and alpha reading work for them.
 * - A loaded image stays usable after its object URL is revoked; textures and
 *   outlines are rebuilt from the cached element. A revoked URL that is no longer
 *   cached fails to load, is reported as IMAGE_LOAD, and renders without the image.
 * - Shared textures (images, patterns) are ref-counted; the GPU texture is disposed
 *   when the last user unmounts.
 * - Per-instance canvas textures are disposed when their inputs change or on unmount.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, Texture } from 'three';
import type { HexColor, PatternId } from '../../shared';
import { useSceneEnv } from './context';
import { drawPattern, patternKey } from './patterns';
import { extractOutline, toShapeSpace, type OutlinePolygon } from './outline';

/* ───────── images ───────── */

const IMAGE_CACHE_MAX = 96;
const imageCache = new Map<string, Promise<HTMLImageElement>>();
let pending = 0;
/** Number of images still loading (used by offscreen export to wait for textures). */
export const pendingImageLoads = () => pending;

const DATA_KEY_MAX = 256;
const dataKeys = new Map<string, string>();
let dataKeySeq = 0;

/**
 * Cache key for an image URL. Images come from same-origin object URLs (blob:)
 * or, for opened display files, inline data: URLs that can be megabytes long.
 * Long data: URLs are mapped to a short id so per-render key strings, effect
 * deps and texture cache keys stay cheap. Other URLs are used as-is.
 */
export function stableImageKey(url: string): string {
  if (!url.startsWith('data:') || url.length <= 256) return url;
  let k = dataKeys.get(url);
  if (k) return k;
  k = `data#${++dataKeySeq}`;
  dataKeys.set(url, k);
  // forgetting an old id only costs a reload if that URL shows up again
  while (dataKeys.size > DATA_KEY_MAX) dataKeys.delete(dataKeys.keys().next().value as string);
  return k;
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  const ck = stableImageKey(url);
  const hit = imageCache.get(ck);
  if (hit) {
    imageCache.delete(ck);
    imageCache.set(ck, hit); // LRU touch
    return hit;
  }
  pending++;
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      pending--;
      resolve(img);
    };
    img.onerror = () => {
      pending--;
      imageCache.delete(ck);
      reject(new Error(`Image failed to load`));
    };
    img.src = url;
  });
  imageCache.set(ck, p);
  while (imageCache.size > IMAGE_CACHE_MAX) {
    const first = imageCache.keys().next().value as string;
    imageCache.delete(first);
  }
  return p;
}

/** Load several images; entries are null until loaded or when failed. */
export function useImages(urls: (string | null)[]): (HTMLImageElement | null)[] {
  const env = useSceneEnv();
  const key = urls.map((u) => (u ? stableImageKey(u) : '')).join('|');
  const urlsRef = useRef(urls);
  urlsRef.current = urls;
  const [state, setState] = useState<{ key: string; imgs: (HTMLImageElement | null)[] }>({ key: '', imgs: [] });
  useEffect(() => {
    let alive = true;
    const list = urlsRef.current;
    Promise.all(
      list.map((u) =>
        u
          ? loadImage(u).catch(() => {
              env.reportError({ code: 'IMAGE_LOAD', message: 'An image could not be loaded.' });
              return null;
            })
          : Promise.resolve(null),
      ),
    ).then((imgs) => {
      if (alive) setState({ key, imgs });
    });
    return () => {
      alive = false;
    };
    // env.reportError is stable per canvas
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state.imgs : urls.map(() => null);
}

export const useImage = (url: string | null) => useImages([url])[0];

/* ───────── shared ref-counted textures ───────── */

interface Entry {
  tex: Texture;
  refs: number;
}
const texCache = new Map<string, Entry>();

function getOrCreate(key: string, create: () => Texture): Entry {
  let e = texCache.get(key);
  if (!e) {
    e = { tex: create(), refs: 0 };
    texCache.set(key, e);
  }
  return e;
}

function acquire(key: string) {
  const e = texCache.get(key);
  if (e) e.refs++;
}

function release(key: string) {
  const e = texCache.get(key);
  if (!e) return;
  e.refs--;
  if (e.refs <= 0) {
    // defer so a quick remount (StrictMode, key swaps) can reuse it
    setTimeout(() => {
      const cur = texCache.get(key);
      if (cur && cur.refs <= 0) {
        cur.tex.dispose();
        texCache.delete(key);
      }
    }, 0);
  }
}

function useShared(key: string | null, create: () => Texture): Texture | null {
  const tex = useMemo(() => (key ? getOrCreate(key, create).tex : null), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!key) return;
    // the entry may have been disposed between render and effect; recreate if needed
    getOrCreate(key, create);
    acquire(key);
    return () => release(key);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return tex;
}

/** Number of live shared textures (for tests / debugging). */
export const sharedTextureCount = () => texCache.size;

export function configureColorTexture<T extends Texture>(t: T, repeat?: [number, number]): T {
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  t.minFilter = LinearMipmapLinearFilter;
  if (repeat) {
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.needsUpdate = true;
  return t;
}

/** Image texture from a URL (shared). Returns the image too, for aspect ratio. */
export function useImageTexture(url: string | null, repeat?: [number, number]): { texture: Texture | null; image: HTMLImageElement | null } {
  const image = useImage(url);
  const key = image && url ? `img:${stableImageKey(url)}:${repeat ? repeat.join('x') : ''}` : null;
  const texture = useShared(key, () => configureColorTexture(new Texture(image!), repeat));
  return { texture, image };
}

/** Procedural pattern texture (shared). */
export function usePatternTexture(pattern: PatternId, base: HexColor, fg?: HexColor, repeat: [number, number] = [1, 1]): Texture | null {
  const key = pattern === 'none' ? null : `${patternKey(pattern, base, fg)}:${repeat.join('x')}`;
  return useShared(key, () => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    if (ctx) drawPattern(ctx, 256, pattern, base, fg);
    return configureColorTexture(new CanvasTexture(c), repeat);
  });
}

/* ───────── per-instance canvas textures ───────── */

/**
 * A CanvasTexture redrawn whenever `deps` change; disposed on change/unmount.
 * `draw` receives a 2D context of the given size.
 */
export function useCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  deps: unknown[],
): CanvasTexture | null {
  const tex = useMemo(() => {
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    draw(ctx, width, height);
    return configureColorTexture(new CanvasTexture(c));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, ...deps]);
  useEffect(() => () => tex?.dispose(), [tex]);
  return tex;
}

/** Fonts are loaded by the app (fontsource); redraw text textures when they become ready. */
export function useFontsReady(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts) return;
    let alive = true;
    document.fonts.ready.then(() => alive && setN((v) => v + 1));
    const onDone = () => alive && setN((v) => v + 1);
    document.fonts.addEventListener?.('loadingdone', onDone);
    return () => {
      alive = false;
      document.fonts.removeEventListener?.('loadingdone', onDone);
    };
  }, []);
  return n;
}

export const FONT_STACKS: Record<'rounded' | 'serif' | 'mono' | 'hand', string> = {
  rounded: "'Jua', 'Nunito Variable', 'Nunito', system-ui, sans-serif",
  serif: "Georgia, 'Noto Serif KR', serif",
  mono: "ui-monospace, 'Consolas', monospace",
  hand: "'Jua', 'Comic Sans MS', cursive",
};

/* ───────── outlines from PNG alpha ───────── */

export interface OutlineShapeData {
  polygons: OutlinePolygon[];
  /** image size in shape units (longer side = 1) */
  imageW: number;
  imageH: number;
  /** false when the outline could not be read (fallback rectangle used) */
  fromAlpha: boolean;
}

const outlineCache = new Map<string, OutlineShapeData>();
const OUTLINE_RES = 160;

/** Compute outline polygons for an image. `margin` is in shape units (fraction of the longer side). */
export function computeOutline(img: HTMLImageElement, margin: number, cacheKey?: string): OutlineShapeData {
  const k = cacheKey ? `${stableImageKey(cacheKey)}:${margin.toFixed(3)}` : null;
  if (k && outlineCache.has(k)) return outlineCache.get(k)!;
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const s = OUTLINE_RES / Math.max(iw, ih);
  const w = Math.max(1, Math.round(iw * s));
  const h = Math.max(1, Math.round(ih * s));
  const imageW = iw / Math.max(iw, ih);
  const imageH = ih / Math.max(iw, ih);
  let result: OutlineShapeData;
  try {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('no 2d');
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    const res = extractOutline(data, { dilate: margin * Math.max(w, h), epsilon: 0.8 });
    const polys = toShapeSpace(res, 1 / Math.max(w, h));
    result = polys.length
      ? { polygons: polys, imageW, imageH, fromAlpha: true }
      : { polygons: [rectPoly(imageW + margin * 2, imageH + margin * 2)], imageW, imageH, fromAlpha: false };
  } catch {
    // tainted canvas (CORS) or no 2D context → plain rectangle
    result = { polygons: [rectPoly(imageW + margin * 2, imageH + margin * 2)], imageW, imageH, fromAlpha: false };
  }
  if (k) {
    outlineCache.set(k, result);
    if (outlineCache.size > 64) outlineCache.delete(outlineCache.keys().next().value as string);
  }
  return result;
}

function rectPoly(w: number, h: number): OutlinePolygon {
  return {
    outer: [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ],
    holes: [],
  };
}
