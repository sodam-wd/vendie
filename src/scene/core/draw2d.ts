/** 2D canvas compositing helpers used by composite textures (cards, badges, polaroids, signs). */
import type { ImagePlacement } from '../../shared';

export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/**
 * Draw `img` covering the rect (x,y,w,h), then apply placement: offset (-1..1 of
 * half the rect), scale, rotation. Caller sets up clipping.
 */
export function drawPlaced(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource & { width: number; height: number; naturalWidth?: number; naturalHeight?: number },
  x: number,
  y: number,
  w: number,
  h: number,
  p: Pick<ImagePlacement, 'offset' | 'scale' | 'rotation'>,
  fit: 'cover' | 'contain' = 'cover',
) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const base = fit === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
  const s = base * p.scale;
  ctx.save();
  ctx.translate(x + w / 2 + (p.offset[0] * w) / 2, y + h / 2 - (p.offset[1] * h) / 2);
  ctx.rotate(-p.rotation);
  ctx.drawImage(img, (-iw * s) / 2, (-ih * s) / 2, iw * s, ih * s);
  ctx.restore();
}

/** Fit text into maxWidth by shrinking the font size. Returns the size used. */
export function fitText(ctx: CanvasRenderingContext2D, text: string, family: string, maxSize: number, maxWidth: number, weight = '400'): number {
  let size = maxSize;
  ctx.font = `${weight} ${size}px ${family}`;
  while (size > 8 && ctx.measureText(text).width > maxWidth) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${family}`;
  }
  return size;
}
