import { Suspense, useState, type ReactNode } from 'react';
import { ErrorBoundary } from '../../app/ErrorBoundary';
import { useT } from '../i18n';
import { Button, cx } from '../common/ui';

/** prefers-reduced-motion */
export function usePrefersReducedMotion(): boolean {
  const [v] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  return v;
}

export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * Frame for a 3D view: lazy loading indicator, WebGL check, error boundary with
 * an explanation and retry. `fallback` (2D/text content) is shown when 3D fails,
 * so every feature stays usable without WebGL.
 * The frame's size always comes from `className`; the content is laid over it so
 * a canvas never stretches the frame (and its layout) taller over time.
 */
export function Stage({
  label,
  children,
  fallback,
  className,
}: {
  label: string;
  children: ReactNode;
  fallback?: ReactNode;
  className?: string;
}) {
  const t = useT();
  const [webgl] = useState(hasWebGL);
  const [attempt, setAttempt] = useState(0);
  const failed = (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-cocoa">
      <p>{t('common.view3dFailed')}</p>
      {fallback}
    </div>
  );
  return (
    <div
      role="region"
      aria-label={label}
      className={cx('relative overflow-hidden rounded-diary border-2 border-cocoa/20 bg-gradient-to-b from-white to-cream', className)}
      style={{ touchAction: 'none' }}
    >
      <div className="absolute inset-0">
        {!webgl ? (
          failed
        ) : (
          <ErrorBoundary
            resetKey={attempt}
            fallback={() => (
              <div className="flex h-full flex-col items-center justify-center gap-2">
                {failed}
                <Button onClick={() => setAttempt((a) => a + 1)}>{t('common.retry')}</Button>
              </div>
            )}
          >
            <Suspense
              fallback={
                <div role="status" className="flex h-full items-center justify-center text-cocoa">
                  {t('common.loading')}
                </div>
              }
            >
              {children}
            </Suspense>
          </ErrorBoundary>
        )}
      </div>
    </div>
  );
}
