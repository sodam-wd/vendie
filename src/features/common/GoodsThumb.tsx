import type { GoodsConfig } from '../../shared';
import type { ImageResolver } from './images';
import { cx } from './ui';

/** Lightweight 2D representation of goods for lists and as the no-WebGL fallback. */
export function GoodsThumb({
  config,
  resolve,
  className,
  label,
}: {
  config: GoodsConfig;
  resolve: ImageResolver;
  className?: string;
  label?: string;
}) {
  const src = resolve(config.main.image);
  const m = config.main;
  const shape = (() => {
    switch (config.type) {
      case 'badge':
        return { cls: 'rounded-full', style: { background: config.background, border: `${Math.max(2, config.border.width * 60)}px solid ${config.border.color}` } };
      case 'photocard':
        return {
          cls: 'aspect-[5/7]',
          style: {
            background: config.background,
            border: `${Math.max(2, config.border.width * 60)}px solid ${config.border.color}`,
            borderRadius: `${config.cornerRadius * 100}%`,
          },
        };
      case 'polaroid':
        return { cls: 'aspect-[4/5] pb-[18%]', style: { background: config.frameColor, padding: '8%' } };
      case 'block':
        return { cls: '', style: { background: 'rgba(255,255,255,0.6)', opacity: config.opacity, aspectRatio: String(config.aspect) } };
      case 'sticker':
        return { cls: 'rounded-xl', style: { filter: `drop-shadow(0 0 0 ${config.border.color})` } };
      default:
        return { cls: '', style: {} };
    }
  })();
  return (
    <div className={cx('flex aspect-square items-center justify-center p-2', className)} role={label ? 'img' : undefined} aria-label={label}>
      <div className={cx('relative flex h-full max-h-full w-auto max-w-full items-center justify-center overflow-hidden', shape.cls)} style={shape.style}>
        {src ? (
          <img
            src={src}
            alt=""
            className="max-h-full max-w-full object-contain"
            style={{ transform: `translate(${m.offset[0] * 25}%, ${-m.offset[1] * 25}%) scale(${m.scale}) rotate(${-m.rotation}rad)` }}
            draggable={false}
          />
        ) : (
          <span aria-hidden className="text-3xl text-cocoa/40">?</span>
        )}
        {config.type === 'polaroid' && config.caption && (
          <span className="absolute bottom-[3%] left-0 right-0 truncate text-center text-[10px]" style={{ color: config.captionColor }}>
            {config.caption}
          </span>
        )}
      </div>
    </div>
  );
}
