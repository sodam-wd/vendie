import { describe, expect, it } from 'vitest';
import { convertRenderTargetPixels } from './exportPng';
import { PATTERN_IDS, drawPattern, mulberry32, shade } from './patterns';
import { makeImageResolver, resolveRef } from './context';
import { stableImageKey } from './textures';

describe('transparent PNG pixel conversion', () => {
  it('flips rows, keeps transparent pixels empty, encodes sRGB and un-premultiplies', () => {
    // 1×2 image: bottom row (first in buffer) = opaque linear 0.5 grey; top row = transparent
    const src = new Uint8Array([128, 128, 128, 255, 0, 0, 0, 0]);
    const out = convertRenderTargetPixels(src, 1, 2);
    expect([...out.slice(0, 4)]).toEqual([0, 0, 0, 0]); // top row transparent
    expect(out[7]).toBe(255);
    expect(out[4]).toBeGreaterThan(180); // linear 0.5 → sRGB ≈ 188
    expect(out[4]).toBeLessThan(195);
    // premultiplied half-transparent white → straight white, alpha 128
    const half = convertRenderTargetPixels(new Uint8Array([128, 128, 128, 128]), 1, 1);
    expect([...half]).toEqual([255, 255, 255, 128]);
  });
});

describe('patterns', () => {
  it('shade lightens / darkens hex colours', () => {
    expect(shade('#808080', 0)).toBe('#808080');
    expect(shade('#808080', -1)).toBe('#000000');
    expect(shade('#808080', 1)).toBe('#ffffff');
    expect(shade('not-a-color', 0.5)).toBe('not-a-color');
  });

  it('PRNG is deterministic (paper texture stable across exports)', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it.each(PATTERN_IDS)('draws %s without errors on a 2D context', (p) => {
    const calls: string[] = [];
    const ctx = new Proxy(
      {},
      {
        get: (_t, key) => {
          if (key === 'createLinearGradient') return () => ({ addColorStop: () => calls.push('stop') });
          return (..._args: unknown[]) => calls.push(String(key));
        },
        set: () => true,
      },
    ) as unknown as CanvasRenderingContext2D;
    expect(() => drawPattern(ctx, 64, p, '#FAF6ED', '#E8B9C9')).not.toThrow();
    expect(calls).toContain('fillRect');
    if (p !== 'none') expect(calls.length).toBeGreaterThan(2);
  });
});

describe('image cache key', () => {
  it('blob: and library URLs are kept whole', () => {
    const blob = 'blob:http://localhost:5173/5b7c1f2e-0000-4000-8000-000000000000';
    expect(stableImageKey(blob)).toBe(blob);
    expect(stableImageKey('/vendie/assets/sticker-heart.png?v=1')).toBe('/vendie/assets/sticker-heart.png?v=1');
    expect(stableImageKey('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });
  it('long data: URLs map to a short, stable, distinct key', () => {
    const a = `data:image/png;base64,${'A'.repeat(5000)}`;
    const b = `data:image/png;base64,${'B'.repeat(5000)}`;
    const ka = stableImageKey(a);
    expect(ka.length).toBeLessThan(32);
    expect(stableImageKey(`${a}`)).toBe(ka);
    expect(stableImageKey(b)).not.toBe(ka);
  });
});

describe('image resolving', () => {
  const env = { resolveImage: () => null, reducedMotion: false, reportError: () => {} };
  it('asset ids come from the snapshot map first, library files from BASE_URL', () => {
    expect(resolveRef({ kind: 'asset', assetId: 'a' }, env, { a: 'https://x/a.png' })).toBe('https://x/a.png');
    expect(resolveRef({ kind: 'asset', assetId: 'missing' }, env, {})).toBeNull();
    expect(resolveRef({ kind: 'library', file: 'sticker-heart.png' }, env)).toMatch(/assets\/sticker-heart\.png$/);
    expect(resolveRef(null, env)).toBeNull();
  });
  it('makeImageResolver falls back to the given resolver', () => {
    const r = makeImageResolver({ a: 'u1' }, (ref) => (ref.kind === 'asset' ? `fb-${ref.assetId}` : null));
    expect(r({ kind: 'asset', assetId: 'a' })).toBe('u1');
    expect(r({ kind: 'asset', assetId: 'b' })).toBe('fb-b');
  });
});
