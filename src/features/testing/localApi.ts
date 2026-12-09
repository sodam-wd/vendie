import { createLocalApi, type LocalApiOptions } from '../../api';
import type { VendieApi } from '../../shared';

/** Fresh browser-storage api on its own IndexedDB database (fake-indexeddb in tests). */
export function newTestApi(opts: Omit<LocalApiOptions, 'dbName'> = {}): VendieApi {
  return createLocalApi({ ...opts, dbName: `vendie-test-${crypto.randomUUID()}` });
}
