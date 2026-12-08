import { ApiError, type ApiErrorCode } from '../shared';

const KNOWN: ApiErrorCode[] = [
  'SOLD_OUT',
  'INSUFFICIENT_BUDGET',
  'MACHINE_PAUSED',
  'LINK_DISABLED',
  'SESSION_CLOSED',
  'NOT_FOUND',
  'UNAUTHORIZED',
  'RATE_LIMITED',
  'NETWORK',
  'UNKNOWN',
  'NICKNAME_TAKEN',
  'NICKNAME_INVALID',
  'PASSWORD_INVALID',
  'INVALID_CREDENTIALS',
  'RECOVERY_INVALID',
  'FILE_TYPE',
  'FILE_SIZE',
  'VERSION_CONFLICT',
  'LIMIT_EXCEEDED',
  'NOT_OWNER',
  'VALIDATION',
  'NOT_CONFIGURED',
];

export function isKnownCode(c: unknown): c is ApiErrorCode {
  return typeof c === 'string' && (KNOWN as string[]).includes(c);
}

interface PgLikeError {
  message?: string;
  code?: string;
  hint?: string | null;
  details?: string | null;
  status?: number;
}

/**
 * Maps a PostgREST / Storage error to ApiError.
 * Codes raised by our SQL functions arrive as the message (hint 'vendie').
 * `unique` lets callers choose the meaning of a unique violation.
 */
export function fromDbError(e: unknown, unique: ApiErrorCode = 'VALIDATION'): ApiError {
  if (e instanceof ApiError) return e;
  const err = (e ?? {}) as PgLikeError;
  const msg = err.message ?? '';
  if (isKnownCode(msg)) return new ApiError(msg);
  switch (err.code) {
    case '23505':
      return new ApiError(unique);
    case '23514':
    case '23502':
    case '22P02':
    case '22023':
    case '23503':
      return new ApiError('VALIDATION');
    case '42501':
      return new ApiError('NOT_OWNER');
    case 'PGRST116':
      return new ApiError('NOT_FOUND');
    case 'PGRST301':
    case 'PGRST302':
      return new ApiError('UNAUTHORIZED');
  }
  if (/row-level security/i.test(msg)) return new ApiError('NOT_OWNER');
  if (/JWT|not authenticated/i.test(msg)) return new ApiError('UNAUTHORIZED');
  if (isNetworkMessage(msg)) return new ApiError('NETWORK');
  return new ApiError('UNKNOWN', msg || undefined);
}

export function isNetworkMessage(msg: string): boolean {
  return /Failed to fetch|NetworkError|Load failed|fetch failed|ECONNREFUSED|ETIMEDOUT/i.test(msg);
}

/** Storage upload errors (bucket enforces MIME and size). */
export function fromStorageError(e: unknown): ApiError {
  const err = (e ?? {}) as PgLikeError & { statusCode?: string | number };
  const msg = err.message ?? '';
  const status = Number(err.statusCode ?? err.status);
  if (status === 413 || /size|too large|exceeded the maximum/i.test(msg)) return new ApiError('FILE_SIZE');
  if (status === 415 || /mime|content type/i.test(msg)) return new ApiError('FILE_TYPE');
  if (/row-level security|unauthorized|403/i.test(msg)) return new ApiError('NOT_OWNER');
  if (isNetworkMessage(msg)) return new ApiError('NETWORK');
  return new ApiError('UNKNOWN', msg || undefined);
}

/** Edge Function error body: { error: CODE } */
export function fromFunctionBody(body: unknown, status?: number): ApiError {
  const code = (body as { error?: unknown } | null)?.error;
  if (isKnownCode(code)) return new ApiError(code);
  if (status === 429) return new ApiError('RATE_LIMITED');
  if (status === 401) return new ApiError('UNAUTHORIZED');
  return new ApiError('UNKNOWN');
}
