/**
 * Runtime-independent helpers for the Edge Functions (no Deno / npm imports),
 * so they can be unit-tested in Node. Nickname rules must match src/shared/defaults.ts.
 */

export const LIMITS = {
  nicknameMin: 2,
  nicknameMax: 15,
  passwordMin: 8,
  passwordMax: 72, // bcrypt input limit used by Supabase Auth
} as const;

/** Rate limits (per window, in seconds). */
export const RATE = {
  nicknameCheck: { bucket: 'nick', max: 30, windowS: 60 },
  signup: { bucket: 'signup', max: 30, windowS: 60 }, // shares the nickname-check budget per IP
  loginFail: { bucket: 'login', max: 10, windowS: 15 * 60 },
  recoverFail: { bucket: 'recover', max: 10, windowS: 15 * 60 },
  reauthFail: { bucket: 'reauth', max: 10, windowS: 15 * 60 },
  shared: { bucket: 'shared', max: 120, windowS: 60 },
} as const;

export type ErrorCode =
  | 'NICKNAME_TAKEN'
  | 'NICKNAME_INVALID'
  | 'PASSWORD_INVALID'
  | 'INVALID_CREDENTIALS'
  | 'RECOVERY_INVALID'
  | 'RATE_LIMITED'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'LINK_DISABLED'
  | 'VALIDATION'
  | 'UNKNOWN';

export const STATUS: Record<ErrorCode, number> = {
  NICKNAME_TAKEN: 409,
  NICKNAME_INVALID: 400,
  PASSWORD_INVALID: 400,
  INVALID_CREDENTIALS: 401,
  RECOVERY_INVALID: 401,
  RATE_LIMITED: 429,
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  LINK_DISABLED: 403,
  VALIDATION: 400,
  UNKNOWN: 500,
};

export class HttpError extends Error {
  constructor(public code: ErrorCode) {
    super(code);
  }
}

/** NFKC + trim + lowercase (same as src/shared normalizeNickname). */
export function normalizeNickname(n: string): string {
  return n.normalize('NFKC').trim().toLowerCase();
}

/** Display form stored in profiles.nickname. */
export function displayNickname(n: string): string {
  return n.normalize('NFKC').trim();
}

export function validNickname(n: unknown): n is string {
  if (typeof n !== 'string' || n.length > 100) return false;
  const t = displayNickname(n);
  const len = [...t].length;
  return len >= LIMITS.nicknameMin && len <= LIMITS.nicknameMax && /^[\p{L}\p{N}_.-]+$/u.test(t);
}

export function validPassword(p: unknown): p is string {
  return typeof p === 'string' && p.length >= LIMITS.passwordMin && p.length <= LIMITS.passwordMax;
}

const B32 = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** 24 symbols from a 30-char alphabet (~118 bits), shown once as XXXX-XXXX-XXXX-XXXX-XXXX-XXXX. */
export function generateRecoveryCode(): string {
  const out: string[] = [];
  const buf = new Uint8Array(48);
  while (out.length < 24) {
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < 240 && out.length < 24) out.push(B32[b % 30]);
    }
  }
  return out.join('').match(/.{4}/g)!.join('-');
}

export function normalizeRecoveryCode(code: unknown): string | null {
  if (typeof code !== 'string' || code.length > 64) return null;
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === 24 ? c : null;
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Random internal alias (never shown to the user, never a real mailbox). */
export function aliasEmail(domain: string): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return `u${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}@${domain}`;
}

export function parseOrigins(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

export function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  const h: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
  if (origin && allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

/** Client IP as seen by the Supabase edge proxy. */
export function clientIp(headers: Headers): string {
  const xff = headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return headers.get('cf-connecting-ip') ?? headers.get('x-real-ip') ?? 'unknown';
}

/** Hash of the limiter key so raw IPs / nicknames are not stored. */
export function rateKey(salt: string, ...parts: string[]): Promise<string> {
  return sha256Hex(`${salt}|${parts.join('|')}`);
}

/** Reads the first key from SUPABASE_*_KEYS (format may be a JSON object/array or a plain string). */
export function pickKey(single: string | undefined, multi: string | undefined): string | undefined {
  if (single) return single;
  if (!multi) return undefined;
  try {
    const v = JSON.parse(multi);
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.find((x) => typeof x === 'string');
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const d = o.default ?? Object.values(o)[0];
      return typeof d === 'string' ? d : undefined;
    }
  } catch {
    return multi;
  }
  return undefined;
}

/** Maps a Postgres error raised by private.err('CODE') to a known code. */
export function dbCode(err: { message?: string } | null | undefined): ErrorCode | null {
  const m = err?.message ?? '';
  const known: ErrorCode[] = ['NICKNAME_TAKEN', 'NOT_FOUND', 'LINK_DISABLED', 'VALIDATION', 'UNAUTHORIZED'];
  return known.find((k) => m === k || m.startsWith(k)) ?? null;
}

/** Every {kind:'asset', assetId} referenced from a config (same as src/shared collectAssetIds). */
export function collectAssetIds(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => collectAssetIds(v, out));
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (o.kind === 'asset' && typeof o.assetId === 'string') out.add(o.assetId);
    for (const v of Object.values(o)) collectAssetIds(v, out);
  }
  return out;
}

export function validShareToken(t: unknown): t is string {
  return typeof t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(t);
}

export function pick(map: Record<string, string>, ids: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of ids) if (map[id]) out[id] = map[id];
  return out;
}
