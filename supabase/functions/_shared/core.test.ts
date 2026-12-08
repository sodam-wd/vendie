import { describe, expect, it } from 'vitest';
import { normalizeNickname as sharedNormalize, validateNickname } from '../../../src/shared/defaults';
import {
  aliasEmail,
  clientIp,
  collectAssetIds,
  corsHeaders,
  dbCode,
  generateRecoveryCode,
  normalizeNickname,
  normalizeRecoveryCode,
  parseOrigins,
  pickKey,
  sha256Hex,
  validNickname,
  validPassword,
  validShareToken,
} from './core';

describe('edge core', () => {
  it('nickname normalization matches src/shared', () => {
    for (const n of ['Ｓｏｄａ', '  Hello ', 'İstanbul', 'ß_name', '자판기', 'ＡＢｃ-1.2', 'ﬁne']) {
      expect(normalizeNickname(n)).toBe(sharedNormalize(n));
      expect(validNickname(n)).toBe(validateNickname(n) === 'ok');
    }
    expect(validNickname('a')).toBe(false);
    expect(validNickname('a'.repeat(16))).toBe(false);
    expect(validNickname('has space')).toBe(false);
    expect(validNickname('<script>')).toBe(false);
  });

  it('password rules', () => {
    expect(validPassword('1234567')).toBe(false);
    expect(validPassword('12345678')).toBe(true);
    expect(validPassword('x'.repeat(73))).toBe(false);
  });

  it('recovery codes are long, random and normalizable', () => {
    const a = generateRecoveryCode();
    const b = generateRecoveryCode();
    expect(a).toMatch(/^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/);
    expect(a).not.toBe(b);
    expect(normalizeRecoveryCode(a.toLowerCase().replace(/-/g, ' '))).toBe(a.replace(/-/g, ''));
    expect(normalizeRecoveryCode('short')).toBeNull();
  });

  it('hash, alias, tokens', async () => {
    expect(await sha256Hex('a')).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
    expect(aliasEmail('vendie.invalid')).toMatch(/^u[0-9a-f]{32}@vendie\.invalid$/);
    expect(validShareToken('abcDEF123_-abcDEF12')).toBe(true);
    expect(validShareToken("x' or 1=1")).toBe(false);
  });

  it('cors allow-list', () => {
    const allowed = parseOrigins('https://example.github.io/, http://localhost:5173');
    expect(corsHeaders('https://example.github.io', allowed)['Access-Control-Allow-Origin']).toBe('https://example.github.io');
    expect(corsHeaders('https://evil.test', allowed)['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('misc helpers', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '203.0.113.1, 10.0.0.1' }))).toBe('203.0.113.1');
    expect(pickKey(undefined, '{"default":"sb_secret_x"}')).toBe('sb_secret_x');
    expect(pickKey(undefined, 'plain')).toBe('plain');
    expect(pickKey('legacy', 'x')).toBe('legacy');
    expect(dbCode({ message: 'NICKNAME_TAKEN' })).toBe('NICKNAME_TAKEN');
    expect(dbCode({ message: 'other' })).toBeNull();
    expect([...collectAssetIds({ a: { kind: 'asset', assetId: 'x' }, b: [{ kind: 'asset', assetId: 'y' }] })]).toEqual(['x', 'y']);
  });
});
