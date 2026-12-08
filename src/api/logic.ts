/**
 * Pure helpers shared by the Supabase client and the in-memory mock.
 * The authoritative purchase logic lives in SQL (supabase/migrations); this file
 * mirrors the same rules so the mock behaves the same way.
 */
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

/** Crockford-ish base32 alphabet without ambiguous characters. */
const B32 = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** 24 random symbols (~118 bits) grouped as XXXX-XXXX-XXXX-XXXX-XXXX-XXXX. */
export function generateRecoveryCode(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  // 256 % 30 != 0; rejection-free bias is negligible for a 1-time code, but avoid it anyway.
  const out: string[] = [];
  let i = 0;
  while (out.length < 24) {
    if (i >= bytes.length) {
      crypto.getRandomValues(bytes);
      i = 0;
    }
    const b = bytes[i++];
    if (b < 240) out.push(B32[b % 30]);
  }
  return out.join('').match(/.{4}/g)!.join('-');
}

/** Normalize user input of a recovery code before hashing. */
export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
