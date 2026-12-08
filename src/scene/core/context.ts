import { createContext, useContext } from 'react';
import { libraryUrl, type ImageRef } from '../../shared';

export type ImageResolver = (ref: ImageRef) => string | null;

export type SceneErrorCode = 'WEBGL_UNAVAILABLE' | 'CONTEXT_LOST' | 'RENDER_ERROR' | 'IMAGE_LOAD';
export interface SceneError {
  code: SceneErrorCode;
  message: string;
}

export interface SceneEnv {
  resolveImage: ImageResolver;
  reducedMotion: boolean;
  reportError: (e: SceneError) => void;
}

const defaultEnv: SceneEnv = {
  resolveImage: (ref) => (ref.kind === 'library' ? libraryUrl(ref.file) : null),
  reducedMotion: false,
  reportError: () => {},
};

export const SceneEnvContext = createContext<SceneEnv>(defaultEnv);

export const useSceneEnv = () => useContext(SceneEnvContext);

/** Resolve an image ref to a URL: model-level map → canvas resolver → library fallback. */
export function resolveRef(ref: ImageRef | null | undefined, env: SceneEnv, urls?: Record<string, string>): string | null {
  if (!ref) return null;
  if (ref.kind === 'asset' && urls && urls[ref.assetId]) return urls[ref.assetId];
  const r = env.resolveImage(ref);
  if (r) return r;
  return ref.kind === 'library' ? libraryUrl(ref.file) : null;
}

/** Build a resolver from an `assetId → url` map (shared payloads, purchase snapshots). */
export function makeImageResolver(imageUrls: Record<string, string> = {}, fallback?: ImageResolver): ImageResolver {
  return (ref) => {
    if (ref.kind === 'asset' && imageUrls[ref.assetId]) return imageUrls[ref.assetId];
    const f = fallback?.(ref);
    if (f) return f;
    return ref.kind === 'library' ? libraryUrl(ref.file) : null;
  };
}

/** Per-model image map (goods snapshot urls) propagated to nested components. */
export const ImageUrlsContext = createContext<Record<string, string> | undefined>(undefined);
