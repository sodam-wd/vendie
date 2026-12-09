import { ApiError } from '../shared';

/** Native IndexedDB and Dexie error names that mean "the browser storage failed". */
const STORAGE_ERRORS = new Set([
  'QuotaExceededError',
  'UnknownError',
  'InvalidStateError',
  'AbortError',
  'TransactionInactiveError',
  'VersionError',
  'NotFoundError',
  'SecurityError',
  'DataCloneError',
  'DataError',
  'ReadOnlyError',
  'TimeoutError',
  'DatabaseClosedError',
  'OpenFailedError',
  'MissingAPIError',
  'UpgradeError',
  'BlockedError',
]);

type ErrLike = { name?: unknown; message?: unknown; inner?: unknown; failures?: unknown };

/** The error itself, plus the native errors Dexie wraps (inner / bulk failures). */
function chain(e: unknown): ErrLike[] {
  const out: ErrLike[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur && typeof cur === 'object'; i++) {
    const x = cur as ErrLike;
    out.push(x);
    if (Array.isArray(x.failures) && x.failures.length) out.push(...chain(x.failures[0]));
    cur = x.inner;
  }
  return out;
}

/**
 * Maps a storage error to ApiError.
 * - QuotaExceededError anywhere in the chain (disk full, browser quota) → STORAGE
 * - ConstraintError (unique index) → VALIDATION
 * - other IndexedDB / Dexie storage failures (including "IndexedDB unavailable"
 *   and a newer schema opened by another tab) → STORAGE
 * - anything else (a bug) → UNKNOWN
 */
export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  const list = chain(e);
  const inner = list.find((x) => x instanceof ApiError);
  if (inner) return inner as unknown as ApiError;
  const names = list.map((x) => (typeof x.name === 'string' ? x.name : ''));
  const message = list.map((x) => x.message).find((m): m is string => typeof m === 'string' && m.length > 0);
  if (names.includes('QuotaExceededError')) return new ApiError('STORAGE', message ?? 'QuotaExceededError');
  if (names.includes('ConstraintError')) return new ApiError('VALIDATION');
  const storage = names.find((n) => STORAGE_ERRORS.has(n));
  if (storage) return new ApiError('STORAGE', message ?? storage);
  return new ApiError('UNKNOWN', message);
}
