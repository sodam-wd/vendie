import { ApiError, type ApiErrorCode } from '../../shared';
import type { DictKey } from '../i18n';

const KNOWN: readonly ApiErrorCode[] = [
  'SOLD_OUT',
  'INSUFFICIENT_BUDGET',
  'MACHINE_PAUSED',
  'SESSION_CLOSED',
  'NOT_FOUND',
  'UNKNOWN',
  'FILE_TYPE',
  'FILE_SIZE',
  'VERSION_CONFLICT',
  'LIMIT_EXCEEDED',
  'VALIDATION',
  'STORAGE',
  'IMPORT_INVALID',
  'IMPORT_VERSION',
  'READ_ONLY',
];

export function errorCode(err: unknown): ApiErrorCode {
  if (err instanceof ApiError) return err.code;
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string') {
    const code = (err as { code: string }).code as ApiErrorCode;
    if (KNOWN.includes(code)) return code;
  }
  // raw browser storage failures (quota, private mode, blocked IndexedDB)
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name: unknown }).name);
    if (
      ['QuotaExceededError', 'InvalidStateError', 'UnknownError', 'NotAllowedError', 'DatabaseClosedError', 'OpenFailedError', 'VersionChangeError', 'MissingAPIError', 'AbortError'].includes(name)
    )
      return 'STORAGE';
  }
  return 'UNKNOWN';
}

export function errorKey(err: unknown): DictKey {
  return `error.${errorCode(err)}` as DictKey;
}

/** Errors where retrying the same request may succeed. */
export function isRetryable(err: unknown): boolean {
  return ['STORAGE', 'UNKNOWN'].includes(errorCode(err));
}
