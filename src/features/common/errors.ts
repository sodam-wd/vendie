import { ApiError, type ApiErrorCode } from '../../shared';
import type { DictKey } from '../i18n';

export function errorCode(err: unknown): ApiErrorCode {
  if (err instanceof ApiError) return err.code;
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string') {
    return (err as { code: ApiErrorCode }).code;
  }
  if (err instanceof TypeError) return 'NETWORK';
  return 'UNKNOWN';
}

export function errorKey(err: unknown): DictKey {
  const key = `error.${errorCode(err)}` as DictKey;
  return key;
}

/** Errors where retrying the same request may succeed. */
export function isRetryable(err: unknown): boolean {
  return ['NETWORK', 'RATE_LIMITED', 'UNKNOWN'].includes(errorCode(err));
}
