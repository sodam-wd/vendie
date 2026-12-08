import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { collectAssetIds, libraryUrl, type ImageRef } from '../../shared';
import { useApi } from '../api/ApiContext';
import { qk } from '../api/queries';

export type ImageResolver = (ref: ImageRef | null | undefined) => string | null;

export function makeResolver(urls: Record<string, string>): ImageResolver {
  return (ref) => {
    if (!ref) return null;
    if (ref.kind === 'library') return libraryUrl(ref.file);
    return urls[ref.assetId] ?? null;
  };
}

/**
 * Resolver for ImageRefs inside `value` (any config). `known` urls (e.g. from a
 * shared payload) are used first; the rest are fetched via api.resolveAssetUrls.
 */
export function useImageResolver(value: unknown, known: Record<string, string> = {}, fetchMissing = true): ImageResolver {
  const api = useApi();
  const ids = useMemo(() => [...collectAssetIds(value)].filter((id) => !known[id]).sort(), [value, known]);
  const { data } = useQuery({
    queryKey: qk.assetUrls(ids),
    queryFn: () => api.resolveAssetUrls(ids),
    enabled: fetchMissing && ids.length > 0 && api.isConfigured(),
    staleTime: 30 * 60 * 1000,
  });
  const merged = useMemo(() => ({ ...(data ?? {}), ...known }), [data, known]);
  return useCallback((ref: ImageRef | null | undefined) => makeResolver(merged)(ref), [merged]);
}
