import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../shared';
import { createSupabaseApi, createUnconfiguredApi } from './client';
import { fromDbError, fromFunctionBody, fromStorageError } from './errors';

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as ApiError).code;
  }
  return 'OK';
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('error mapping', () => {
  it('maps SQL-raised codes and postgres errors', () => {
    expect(fromDbError({ message: 'SOLD_OUT', code: 'P0001', hint: 'vendie' }).code).toBe('SOLD_OUT');
    expect(fromDbError({ message: 'dup', code: '23505' }, 'LIMIT_EXCEEDED').code).toBe('LIMIT_EXCEEDED');
    expect(fromDbError({ message: 'new row violates row-level security policy', code: '42501' }).code).toBe('NOT_OWNER');
    expect(fromDbError({ message: 'check', code: '23514' }).code).toBe('VALIDATION');
    expect(fromDbError({ message: 'TypeError: Failed to fetch' }).code).toBe('NETWORK');
    expect(fromStorageError({ message: 'The object exceeded the maximum allowed size', statusCode: '413' }).code).toBe('FILE_SIZE');
    expect(fromStorageError({ message: 'mime type image/svg+xml is not supported', statusCode: '415' }).code).toBe('FILE_TYPE');
    expect(fromFunctionBody({ error: 'INVALID_CREDENTIALS' }, 401).code).toBe('INVALID_CREDENTIALS');
    expect(fromFunctionBody({ error: 'weird' }, 429).code).toBe('RATE_LIMITED');
  });
});

describe('unconfigured api', () => {
  it('reports not configured and rejects every call', async () => {
    const api = createUnconfiguredApi();
    expect(api.isConfigured()).toBe(false);
    expect(await code(api.getSession())).toBe('NOT_CONFIGURED');
    expect(await code(api.purchase('x', { mode: 'random' }, 'req-12345678'))).toBe('NOT_CONFIGURED');
    expect(typeof api.onAuthChange(() => {})).toBe('function');
  });
});

describe('supabase api (fake fetch)', () => {
  it('maps Edge Function errors and validates input locally', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const u = String(input);
      if (u.includes('/functions/v1/check-nickname')) return json(429, { error: 'RATE_LIMITED' });
      if (u.includes('/functions/v1/login')) return json(401, { error: 'INVALID_CREDENTIALS' });
      return json(404, {});
    });
    const api = createSupabaseApi('https://example.supabase.co', 'public-anon-key', { fetch: fetch as typeof globalThis.fetch });
    expect(await code(api.checkNickname('validname'))).toBe('RATE_LIMITED');
    expect(await code(api.checkNickname('x'))).toBe('NICKNAME_INVALID');
    expect(await code(api.login('validname', 'password1', true))).toBe('INVALID_CREDENTIALS');
    expect(await code(api.signup('validname', 'short', true))).toBe('PASSWORD_INVALID');
    // no session → server is not even called
    expect(await code(api.purchase('s', { mode: 'random' }, 'req-12345678'))).toBe('UNAUTHORIZED');
    expect(await code(api.listGoods())).toBe('UNAUTHORIZED');
    const calledFns = fetch.mock.calls.map((c) => String(c[0]));
    expect(calledFns.every((u) => !u.includes('/rest/v1/'))).toBe(true);
    // never sends a service key: only the public key is used
    for (const c of fetch.mock.calls) {
      const h = new Headers((c[1] as RequestInit | undefined)?.headers);
      expect(h.get('apikey')).toBe('public-anon-key');
    }
  });

  it('network failure maps to NETWORK', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const api = createSupabaseApi('https://example.supabase.co', 'k', { fetch: fetch as unknown as typeof globalThis.fetch });
    expect(await code(api.checkNickname('validname'))).toBe('NETWORK');
  });
});
