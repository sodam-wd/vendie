/** Procedural surface patterns drawn on a 2D canvas (check, dot, stripe, grid, heart, star, paper, hologram). */
import type { HexColor, PatternId } from '../../shared';

export const PATTERN_IDS: PatternId[] = ['none', 'check', 'dot', 'stripe', 'grid', 'heart', 'star', 'paper', 'hologram'];

/** Deterministic PRNG so the paper texture is stable between renders/exports. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Darken/lighten a hex colour by `amt` (-1..1). Used when no pattern colour is given. */
export function shade(hex: HexColor, amt: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (v: number) => {
    const t = amt < 0 ? v * (1 + amt) : v + (255 - v) * amt;
    return Math.max(0, Math.min(255, Math.round(t)));
  };
  const r = ch((n >> 16) & 255);
  const g = ch((n >> 8) & 255);
  const b = ch(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export function patternKey(pattern: PatternId, base: HexColor, fg?: HexColor): string {
  return `pattern:${pattern}:${base}:${fg ?? ''}`;
}

function heartPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.35);
  ctx.bezierCurveTo(cx - s * 0.6, cy - s * 0.1, cx - s * 0.3, cy - s * 0.55, cx, cy - s * 0.2);
  ctx.bezierCurveTo(cx + s * 0.3, cy - s * 0.55, cx + s * 0.6, cy - s * 0.1, cx, cy + s * 0.35);
  ctx.closePath();
}

function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * Fill a `size`×`size` tile. Tiles are seamless so textures can repeat.
 * `cells` = pattern repetitions per tile.
 */
export function drawPattern(
  ctx: CanvasRenderingContext2D,
  size: number,
  pattern: PatternId,
  base: HexColor,
  fg?: HexColor,
  cells = 4,
): void {
  const color = fg ?? shade(base, -0.15);
  ctx.save();
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  const c = size / cells;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  switch (pattern) {
    case 'check':
      for (let y = 0; y < cells; y++)
        for (let x = 0; x < cells; x++) if ((x + y) % 2 === 0) ctx.fillRect(x * c, y * c, c, c);
      break;
    case 'dot':
      for (let y = 0; y < cells; y++)
        for (let x = 0; x < cells; x++) {
          const px = x * c + c / 2 + (y % 2 === 0 ? 0 : c / 2);
          for (const wx of px + c * 0.18 > size ? [px, px - size] : [px]) {
            ctx.beginPath();
            ctx.arc(wx, y * c + c / 2, c * 0.18, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      break;
    case 'stripe':
      for (let x = 0; x < cells; x++) ctx.fillRect(x * c, 0, c / 2, size);
      break;
    case 'grid':
      ctx.lineWidth = Math.max(1, c * 0.06);
      for (let i = 0; i <= cells; i++) {
        ctx.beginPath();
        ctx.moveTo(i * c, 0);
        ctx.lineTo(i * c, size);
        ctx.moveTo(0, i * c);
        ctx.lineTo(size, i * c);
        ctx.stroke();
      }
      break;
    case 'heart':
      for (let y = 0; y < cells; y++)
        for (let x = 0; x < cells; x++) {
          heartPath(ctx, x * c + c / 2 + (y % 2 ? c / 2 : 0), y * c + c / 2, c * 0.55);
          ctx.fill();
          if (y % 2 && x === cells - 1) {
            heartPath(ctx, c / 2 - c / 2, y * c + c / 2, c * 0.55);
            ctx.fill();
          }
        }
      break;
    case 'star':
      for (let y = 0; y < cells; y++)
        for (let x = 0; x < cells; x++) {
          starPath(ctx, x * c + c / 2 + (y % 2 ? c / 2 : 0), y * c + c / 2, c * 0.28);
          ctx.fill();
          if (y % 2 && x === cells - 1) {
            starPath(ctx, 0, y * c + c / 2, c * 0.28);
            ctx.fill();
          }
        }
      break;
    case 'paper': {
      const rnd = mulberry32(7);
      const n = Math.round(size * size * 0.02);
      for (let i = 0; i < n; i++) {
        ctx.globalAlpha = 0.05 + rnd() * 0.12;
        ctx.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 2, 1 + rnd() * 2);
      }
      ctx.globalAlpha = 0.08;
      ctx.lineWidth = 1;
      for (let i = 0; i < 24; i++) {
        ctx.beginPath();
        const x = rnd() * size;
        const y = rnd() * size;
        ctx.moveTo(x, y);
        ctx.lineTo(x + (rnd() - 0.5) * c, y + (rnd() - 0.5) * c * 0.3);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'hologram': {
      const g = ctx.createLinearGradient(0, 0, size, size);
      const stops = ['#F9C6D8', '#C8B8E0', '#B5E3F0', '#B9D5C4', '#F5E6A8', '#F9C6D8'];
      stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = '#FFFFFF';
      for (let i = -cells; i < cells * 2; i++) {
        ctx.beginPath();
        ctx.moveTo(i * c, 0);
        ctx.lineTo(i * c + c * 0.3, 0);
        ctx.lineTo(i * c + c * 0.3 + size, size);
        ctx.lineTo(i * c + size, size);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'none':
    default:
      break;
  }
  ctx.restore();
}
