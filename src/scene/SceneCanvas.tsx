/**
 * The single R3F canvas wrapper used by every 3D screen.
 * - DPR capped at [1, 2], no preserveDrawingBuffer, alpha canvas (CSS background shows).
 * - WebGL availability check + context-lost + render error boundary → onError.
 * - View presets (front/left/right/back/free) with OrbitControls; reduced motion snaps instantly.
 * - Provides the image resolver and reduced-motion flag to all models.
 */
import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type CSSProperties, type ErrorInfo, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { SceneLights } from './core/Lights';
import { Vector3 } from 'three';
import type { Vec3 } from '../shared';
import { SceneEnvContext, type ImageResolver, type SceneEnv, type SceneError } from './core/context';
import { exportTransparentPng, type ExportOptions } from './core/exportPng';
import { fitDistanceFactor, viewPosition, type ViewPreset } from './core/transform';

export interface SceneHandle {
  /** Render the current scene to a transparent PNG (current camera, no background). */
  exportPng(opts?: ExportOptions): Promise<Blob>;
  /** Return to the current preset view (front if 'free'). */
  resetView(): void;
}

export interface SceneCanvasProps {
  children: ReactNode;
  resolveImage: ImageResolver;
  view?: ViewPreset;
  onViewChange?: (v: ViewPreset) => void;
  target?: Vec3;
  distance?: number;
  controls?: boolean;
  minDistance?: number;
  maxDistance?: number;
  reducedMotion?: boolean;
  /** transparent canvas background (default true) */
  transparent?: boolean;
  onError?: (e: SceneError) => void;
  fallback?: ReactNode;
  onReady?: (h: SceneHandle) => void;
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
  /** field of view in degrees */
  fov?: number;
  /** rethrow render errors / context loss to the parent error boundary (retry UI lives there) */
  propagateErrors?: boolean;
  /** initial camera position when view is 'free' */
  freePosition?: Vec3;
}

/** True when a WebGL context can be created. */
export function isWebGLAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export function usePrefersReducedMotion(): boolean {
  const [v, setV] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const on = () => setV(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return v;
}

class SceneErrorBoundary extends Component<
  { onError: (e: SceneError) => void; fallback: ReactNode; children: ReactNode; propagate?: boolean },
  { failed: boolean; error: unknown }
> {
  state = { failed: false, error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }
  componentDidCatch(error: unknown, _info: ErrorInfo) {
    this.props.onError({ code: 'RENDER_ERROR', message: error instanceof Error ? error.message : '3D rendering failed.' });
  }
  render() {
    if (this.state.failed && this.props.propagate) throw this.state.error instanceof Error ? this.state.error : new Error('3D rendering failed.');
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function SceneCanvas({
  children,
  resolveImage,
  view = 'front',
  onViewChange,
  target = [0, 1, 0],
  distance = 4,
  controls = true,
  minDistance,
  maxDistance,
  reducedMotion,
  transparent = true,
  onError,
  fallback = null,
  onReady,
  className,
  style,
  ariaLabel,
  fov = 35,
  propagateErrors = false,
  freePosition,
}: SceneCanvasProps) {
  const prefersReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? prefersReduced;
  const [available] = useState(isWebGLAvailable);
  const [lost, setLost] = useState(false);
  const errRef = useRef(onError);
  errRef.current = onError;
  const reported = useRef(new Set<string>());
  const reportError = useCallback((e: SceneError) => {
    // image errors are reported once per message burst; others always
    if (e.code === 'IMAGE_LOAD') {
      if (reported.current.has(e.code)) return;
      reported.current.add(e.code);
      setTimeout(() => reported.current.delete(e.code), 3000);
    }
    errRef.current?.(e);
  }, []);
  useEffect(() => {
    if (!available) reportError({ code: 'WEBGL_UNAVAILABLE', message: 'WebGL is not available in this browser.' });
  }, [available, reportError]);
  const env = useMemo<SceneEnv>(() => ({ resolveImage, reducedMotion: reduced, reportError }), [resolveImage, reduced, reportError]);

  if (lost && propagateErrors) throw new Error('The 3D view stopped (graphics context lost).');
  if (!available || lost) return <>{fallback}</>;

  const initial = view === 'free' && freePosition ? freePosition : viewPosition(view === 'free' ? 'front' : view, target, distance);
  return (
    <div className={className} style={{ position: 'relative', width: '100%', height: '100%', touchAction: 'none', ...style }} role="img" aria-label={ariaLabel}>
      <SceneErrorBoundary onError={reportError} fallback={fallback} propagate={propagateErrors}>
        <Canvas
          dpr={[1, 2]}
          flat
          shadows={false}
          gl={{ antialias: true, alpha: transparent, preserveDrawingBuffer: false, powerPreference: 'high-performance' }}
          camera={{ position: initial, fov, near: 0.05, far: 100 }}
          onCreated={({ gl }) => {
            const canvas = gl.domElement;
            canvas.addEventListener('webglcontextlost', (ev) => {
              ev.preventDefault();
              reportError({ code: 'CONTEXT_LOST', message: 'The 3D view stopped (graphics context lost).' });
              setLost(true);
            });
          }}
        >
          <SceneEnvContext.Provider value={env}>
            <SceneLights />

            <Suspense fallback={null}>{children}</Suspense>
            <CameraRig
              view={view}
              target={target}
              distance={distance}
              controls={controls}
              minDistance={minDistance ?? distance * 0.35}
              maxDistance={maxDistance ?? distance * 2.2}
              reduced={reduced}
              onViewChange={onViewChange}
              onReady={onReady}
            />
          </SceneEnvContext.Provider>
        </Canvas>
      </SceneErrorBoundary>
    </div>
  );
}

function CameraRig({
  view,
  target,
  distance,
  controls,
  minDistance,
  maxDistance,
  reduced,
  onViewChange,
  onReady,
}: {
  view: ViewPreset;
  target: Vec3;
  distance: number;
  controls: boolean;
  minDistance: number;
  maxDistance: number;
  reduced: boolean;
  onViewChange?: (v: ViewPreset) => void;
  onReady?: (h: SceneHandle) => void;
}) {
  const { camera, gl, scene } = useThree();
  const size = useThree((s) => s.size);
  // narrow (portrait) canvases: move the camera back so the horizontal extent still fits
  const fit = fitDistanceFactor(size.height > 0 ? size.width / size.height : 1);
  const fitRef = useRef(1);
  const mounted = useRef(false);
  const ctrl = useRef<ComponentRef<typeof OrbitControls>>(null);
  const goal = useRef<Vector3 | null>(null);
  const animating = useRef(false);
  const tKey = target.join(',');

  const goTo = useCallback(
    (v: ViewPreset) => {
      if (v === 'free') return;
      const p = new Vector3(...viewPosition(v, target, distance * fit));
      ctrl.current?.target.set(...target);
      const first = !mounted.current;
      mounted.current = true;
      if (reduced || first) {
        camera.position.copy(p);
        camera.lookAt(...target);
        ctrl.current?.update();
        goal.current = null;
      } else {
        goal.current = p;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tKey, distance, reduced, camera, fit],
  );

  useEffect(() => {
    goTo(view);
  }, [view, goTo]);

  // free view (or initial position): scale the camera offset when the fit factor changes
  useEffect(() => {
    const prev = fitRef.current;
    fitRef.current = fit;
    if (view !== 'free' || prev === fit) return;
    const t = new Vector3(...target);
    camera.position.sub(t).multiplyScalar(fit / prev).add(t);
    ctrl.current?.update();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit]);

  useFrame((_, dt) => {
    const g = goal.current;
    if (!g) return;
    animating.current = true;
    const k = 1 - Math.pow(0.0008, dt);
    camera.position.lerp(g, k);
    ctrl.current?.update();
    if (camera.position.distanceTo(g) < 0.005) {
      camera.position.copy(g);
      goal.current = null;
      animating.current = false;
    }
  });

  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    if (!onReady) return;
    onReady({
      exportPng: (opts) => exportTransparentPng(gl, scene, camera, opts),
      resetView: () => goTo(viewRef.current === 'free' ? 'front' : viewRef.current),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, scene, camera, goTo]);

  return (
    <OrbitControls
      ref={ctrl}
      makeDefault
      target={target}
      enabled={controls}
      enablePan={false}
      enableDamping={!reduced}
      dampingFactor={0.12}
      minDistance={minDistance}
      maxDistance={maxDistance * fit}
      minPolarAngle={0.15}
      maxPolarAngle={Math.PI / 2 + 0.05}
      onStart={() => {
        goal.current = null;
        if (viewRef.current !== 'free') onViewChange?.('free');
      }}
    />
  );
}
