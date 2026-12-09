/** Pure purchase helpers used by the local (IndexedDB) api. */
import type { MachineType, ProbabilityMode, PurchaseSelection } from '../shared';

export interface DrawCandidate {
  id: string;
  weight: number;
}

/** Uniform or weighted pick. `rand` returns a float in [0,1). */
export function drawCandidate<T extends DrawCandidate>(
  candidates: T[],
  mode: ProbabilityMode,
  rand: () => number = Math.random,
): T | null {
  if (candidates.length === 0) return null;
  if (mode === 'uniform') {
    return candidates[Math.min(candidates.length - 1, Math.floor(rand() * candidates.length))];
  }
  const total = candidates.reduce((s, c) => s + c.weight, 0);
  let r = rand() * total;
  for (const c of candidates) {
    r -= c.weight;
    if (r < 0) return c;
  }
  return candidates[candidates.length - 1];
}

/** A selection is only valid for the matching machine type. */
export function selectionMatchesMachine(type: MachineType, sel: PurchaseSelection): boolean {
  return (
    (type === 'fixed' && sel.mode === 'fixed' && typeof sel.listingId === 'string') ||
    (type === 'category' && sel.mode === 'category' && typeof sel.category === 'string') ||
    (type === 'random' && sel.mode === 'random')
  );
}

/** requestId: 8..64 chars of [A-Za-z0-9_-] (crypto.randomUUID() fits). */
export function isValidRequestId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(id);
}
