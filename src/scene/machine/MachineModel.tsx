/**
 * Vending machine model: fixed rectangular body for all three types with
 * type-specific front layouts. Origin at floor centre, front = +Z.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { BackSide, Color, Shape, type Group } from 'three';
import {
  MACHINE_SURFACES,
  type DisplayItem,
  type GoodsConfig,
  type MachineConfig,
  type MachineSurfaceId,
  type SurfaceMaterial,
} from '../../shared';
import { restoreMachineConfig } from '../core/restore';
import { useSceneEnv } from '../core/context';
import { SurfaceDecals, useGeometry, useResolvedUrl } from '../core/components';
import { GlassMat, PlainMat, SurfaceMat } from '../core/materials';
import { extrudeCentered, rectPath, circlePath } from '../core/shapes';
import { FONT_STACKS, useCanvasTexture, useFontsReady, useImage, useImageTexture } from '../core/textures';
import { drawPlaced, fitText } from '../core/draw2d';
import { shade } from '../core/patterns';
import { Editable, type TransformMode } from '../core/Editable';
import { pointToFaceUv } from '../core/transform';
import { GoodsModel } from '../goods/GoodsModel';
import { CoinInsert } from '../misc/Coin';
import {
  ITEM_SCALE,
  MACHINE_D,
  MACHINE_H,
  MACHINE_W,
  PANEL_T,
  WALL_T,
  machineLayout,
  resolveDisplayTransforms,
  surfaceFrame,
  upsertDisplayItem,
  windowBounds,
  type Rect,
} from './layout';

export interface MachineListing {
  id: string;
  goods: GoodsConfig;
  imageUrls?: Record<string, string>;
  soldOut?: boolean;
  category?: string | null;
}

export interface MachineDrop {
  key: string;
  goods: GoodsConfig;
  imageUrls?: Record<string, string>;
  /** listing the item comes from (fixed type: falls from its window slot) */
  listingId?: string;
}

export interface MachineModelProps {
  config: MachineConfig;
  listings?: MachineListing[];
  categories?: string[];
  selectedListingId?: string | null;
  onListingClick?: (listingId: string) => void;
  onCategoryClick?: (category: string) => void;
  onButtonClick?: () => void;
  onOutletClick?: () => void;
  drop?: MachineDrop | null;
  onDropComplete?: (key: string) => void;
  coinKey?: string | null;
  onCoinInserted?: (key: string) => void;
  /** decal: surface clicks report uv; display: drag window items; all: both */
  editMode?: 'none' | 'decal' | 'display' | 'all';
  onSurfacePick?: (surfaceId: MachineSurfaceId, uv: [number, number]) => void;
  selectedDecalId?: string | null;
  displayTransformMode?: TransformMode;
  onDisplayItemsChange?: (items: DisplayItem[]) => void;
  /** disable all buttons (sold out / paused / no budget) */
  disabled?: boolean;
}

const pointer = {
  over: (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = 'pointer';
  },
  out: () => {
    document.body.style.cursor = '';
  },
};

export function MachineModel(props: MachineModelProps) {
  const cfg = useMemo(() => restoreMachineConfig(props.config), [props.config]);
  const L = useMemo(() => machineLayout(cfg.type), [cfg.type]);
  const groupRef = useRef<Group>(null);
  const editMode = props.editMode ?? 'none';

  const pick = (id: MachineSurfaceId) =>
    (editMode === 'decal' || editMode === 'all') && props.onSurfacePick
      ? (e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          const g = groupRef.current;
          if (!g) return;
          const p = g.worldToLocal(e.point.clone());
          props.onSurfacePick!(id, pointToFaceUv([p.x, p.y, p.z], surfaceFrame(id)));
        }
      : undefined;

  const W = MACHINE_W;
  const H = MACHINE_H;
  const D = MACHINE_D;
  const inner = cfg.interior.background;

  return (
    <group ref={groupRef}>
      {/* side / top / back walls: outer face uses the surface material */}
      <Wall size={[WALL_T, H, D]} pos={[-W / 2 + WALL_T / 2, H / 2, 0]} face={1} surface={cfg.surfaces.left} inner={inner} repeat={[D / 0.4, H / 0.4]} onClick={pick('left')} />
      <Wall size={[WALL_T, H, D]} pos={[W / 2 - WALL_T / 2, H / 2, 0]} face={0} surface={cfg.surfaces.right} inner={inner} repeat={[D / 0.4, H / 0.4]} onClick={pick('right')} />
      <Wall size={[W, WALL_T, D]} pos={[0, H - WALL_T / 2, 0]} face={2} surface={cfg.surfaces.top} inner={inner} repeat={[W / 0.4, D / 0.4]} onClick={pick('top')} />
      <Wall size={[W, H, WALL_T]} pos={[0, H / 2, -D / 2 + WALL_T / 2]} face={5} surface={cfg.surfaces.back} inner={inner} repeat={[W / 0.4, H / 0.4]} onClick={pick('back')} />
      <mesh position={[0, 0.02, 0]}>
        <boxGeometry args={[W, 0.04, D]} />
        <PlainMat color={shade(cfg.surfaces.front.color, -0.25)} />
      </mesh>
      {/* feet */}
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * (W / 2 - 0.08), -0.02, sz * (D / 2 - 0.08)]}>
            <cylinderGeometry args={[0.035, 0.04, 0.04, 12]} />
            <PlainMat color={shade(cfg.surfaces.front.color, -0.4)} />
          </mesh>
        )),
      )}

      <FrontPanel surface={cfg.surfaces.front} win={L.window} outlet={L.outlet} onClick={pick('front')} />

      {/* interior back wall with soft glow + light */}
      <mesh position={[0, H / 2, -D / 2 + WALL_T + 0.002]}>
        <planeGeometry args={[W - WALL_T * 2, H - 0.1]} />
        <meshStandardMaterial
          color={cfg.interior.background}
          emissive={new Color(cfg.interior.light.color)}
          emissiveIntensity={0.08 * cfg.interior.light.intensity}
          roughness={0.9}
        />
      </mesh>
      <pointLight
        position={[(L.window.x0 + L.window.x1) / 2, L.window.y1 - 0.08, 0.1]}
        color={cfg.interior.light.color}
        intensity={cfg.interior.light.intensity * 0.8}
        distance={1.6}
        decay={1.5}
      />

      <WindowFrame win={L.window} borderColor={cfg.window.borderColor} opacity={cfg.window.opacity} />

      {cfg.type === 'fixed' && <Shelves win={L.window} shelves={cfg.shelves} />}

      <WindowItems
        cfg={cfg}
        win={L.window}
        listings={props.listings ?? []}
        selectedId={props.selectedListingId ?? null}
        onClick={editMode === 'none' ? props.onListingClick : undefined}
        editing={editMode === 'display' || editMode === 'all'}
        transformMode={props.displayTransformMode ?? 'translate'}
        onSelect={props.onListingClick}
        onDisplayItemsChange={props.onDisplayItemsChange}
      />

      <Sign cfg={cfg} y={L.sign.y} h={L.sign.h} />

      {L.keypad && <Keypad rect={L.keypad} color={cfg.button.color} />}
      {L.mainButton && (
        <RoundButton
          pos={L.mainButton}
          color={cfg.button.color}
          image={cfg.button.image ?? null}
          radius={0.075}
          disabled={props.disabled}
          onClick={editMode === 'none' ? props.onButtonClick : undefined}
        />
      )}
      {L.dial && <Dial pos={L.dial} color={cfg.button.color} image={cfg.button.image ?? null} disabled={props.disabled} onClick={editMode === 'none' ? props.onButtonClick : undefined} />}
      {L.categoryRow && (
        <CategoryButtons
          rect={L.categoryRow}
          color={cfg.button.color}
          categories={props.categories ?? []}
          disabled={props.disabled}
          onClick={editMode === 'none' ? props.onCategoryClick : undefined}
        />
      )}
      <CoinSlot pos={L.coinSlot} coinKey={props.coinKey} onCoinInserted={props.onCoinInserted} />

      <Outlet
        rect={L.outlet}
        color={cfg.interior.outletColor}
        onClick={editMode === 'none' ? props.onOutletClick : undefined}
        drop={props.drop ?? null}
        onDropComplete={props.onDropComplete}
        startFrom={dropStart(cfg, L.window, props.listings ?? [], props.drop ?? null)}
      />

      {MACHINE_SURFACES.map((id) => (
        <SurfaceDecals key={id} decals={cfg.decals.filter((d) => d.surfaceId === id)} frame={surfaceFrame(id)} selectedId={props.selectedDecalId} />
      ))}
    </group>
  );
}

/* ───────── walls & panels ───────── */

function Wall({
  size,
  pos,
  face,
  surface,
  inner,
  repeat,
  onClick,
}: {
  size: [number, number, number];
  pos: [number, number, number];
  face: number;
  surface: SurfaceMaterial;
  inner: string;
  repeat: [number, number];
  onClick?: (e: ThreeEvent<MouseEvent>) => void;
}) {
  return (
    <mesh position={pos} onClick={onClick}>
      <boxGeometry args={size} />
      {[0, 1, 2, 3, 4, 5].map((i) =>
        i === face ? (
          <SurfaceMat key={i} attach={`material-${i}`} surface={surface} repeat={repeat} />
        ) : (
          <PlainMat key={i} attach={`material-${i}`} color={i === 3 || i === 2 ? surface.color : inner} />
        ),
      )}
    </mesh>
  );
}

function FrontPanel({ surface, win, outlet, onClick }: { surface: SurfaceMaterial; win: Rect; outlet: Rect; onClick?: (e: ThreeEvent<MouseEvent>) => void }) {
  const geo = useGeometry(() => {
    const s = new Shape();
    s.moveTo(-MACHINE_W / 2, 0);
    s.lineTo(MACHINE_W / 2, 0);
    s.lineTo(MACHINE_W / 2, MACHINE_H);
    s.lineTo(-MACHINE_W / 2, MACHINE_H);
    s.closePath();
    s.holes.push(rectPath(win.x1 - win.x0, win.y1 - win.y0, (win.x0 + win.x1) / 2, (win.y0 + win.y1) / 2));
    s.holes.push(rectPath(outlet.x1 - outlet.x0, outlet.y1 - outlet.y0, (outlet.x0 + outlet.x1) / 2, (outlet.y0 + outlet.y1) / 2));
    return extrudeCentered(s, PANEL_T, { uvBounds: { minX: -MACHINE_W / 2, minY: 0, maxX: MACHINE_W / 2, maxY: MACHINE_H } });
  }, [win.x0, win.x1, win.y0, win.y1, outlet.x0, outlet.x1, outlet.y0, outlet.y1]);
  return (
    <mesh geometry={geo} position={[0, 0, MACHINE_D / 2 - PANEL_T / 2]} onClick={onClick}>
      <SurfaceMat surface={surface} repeat={[MACHINE_W / 0.4, MACHINE_H / 0.4]} />
    </mesh>
  );
}

function WindowFrame({ win, borderColor, opacity }: { win: Rect; borderColor: string; opacity: number }) {
  const b = 0.035;
  const w = win.x1 - win.x0;
  const h = win.y1 - win.y0;
  const cx = (win.x0 + win.x1) / 2;
  const cy = (win.y0 + win.y1) / 2;
  const geo = useGeometry(() => {
    const s = new Shape();
    s.moveTo(-w / 2 - b, -h / 2 - b);
    s.lineTo(w / 2 + b, -h / 2 - b);
    s.lineTo(w / 2 + b, h / 2 + b);
    s.lineTo(-w / 2 - b, h / 2 + b);
    s.closePath();
    s.holes.push(rectPath(w, h));
    return extrudeCentered(s, 0.03, { bevel: 0.008 });
  }, [w, h]);
  return (
    <group position={[cx, cy, MACHINE_D / 2 + 0.008]}>
      <mesh geometry={geo}>
        <PlainMat color={borderColor} finish="glossy" />
      </mesh>
      {/* glass never blocks clicks on the items behind it */}
      <mesh position={[0, 0, -0.02]} raycast={() => null} renderOrder={10}>
        <planeGeometry args={[w, h]} />
        <GlassMat opacity={opacity} />
      </mesh>
    </group>
  );
}

function Shelves({ win, shelves }: { win: Rect; shelves: MachineConfig['shelves'] }) {
  const w = win.x1 - win.x0;
  const h = win.y1 - win.y0;
  const cx = (win.x0 + win.x1) / 2;
  const depth = MACHINE_D - WALL_T - PANEL_T - 0.04;
  return (
    <group>
      {shelves.heights.map((f, i) => (
        <mesh key={i} position={[cx, win.y0 + f * h, -MACHINE_D / 2 + WALL_T + depth / 2]}>
          <boxGeometry args={[w + 0.04, 0.018, depth]} />
          <PlainMat color={shelves.color} finish="glossy" />
        </mesh>
      ))}
    </group>
  );
}

/* ───────── window items ───────── */

function WindowItems({
  cfg,
  win,
  listings,
  selectedId,
  onClick,
  editing,
  transformMode,
  onSelect,
  onDisplayItemsChange,
}: {
  cfg: MachineConfig;
  win: Rect;
  listings: MachineListing[];
  selectedId: string | null;
  onClick?: (id: string) => void;
  editing: boolean;
  transformMode: TransformMode;
  onSelect?: (id: string) => void;
  onDisplayItemsChange?: (items: DisplayItem[]) => void;
}) {
  const ids = listings.map((l) => l.id);
  const transforms = useMemo(
    () => resolveDisplayTransforms(cfg.type, win, cfg.shelves, ids, cfg.displayItems),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg.type, cfg.shelves, cfg.displayItems, ids.join('|'), win],
  );
  const bounds = useMemo(() => windowBounds(win), [win]);
  const cx = (win.x0 + win.x1) / 2;
  const cy = (win.y0 + win.y1) / 2;
  const shown = cfg.type === 'fixed' ? listings : listings.slice(0, 12);
  return (
    <group position={[cx, cy, 0]}>
      {shown.map((l) => {
        const t = transforms.get(l.id);
        if (!t) return null;
        const selected = selectedId === l.id;
        const clickable = !!onClick && cfg.type === 'fixed' && !l.soldOut;
        return (
          <Editable
            key={l.id}
            transform={t}
            editing={editing && selected && cfg.type === 'fixed'}
            mode={transformMode}
            bounds={bounds}
            size={0.5}
            onSelect={editing ? () => onSelect?.(l.id) : clickable ? () => onClick!(l.id) : undefined}
            onCommit={(nt) => onDisplayItemsChange?.(upsertDisplayItem(cfg.displayItems, l.id, nt))}
          >
            <group
              scale={ITEM_SCALE}
              onPointerOver={clickable || editing ? pointer.over : undefined}
              onPointerOut={clickable || editing ? pointer.out : undefined}
            >
              <GoodsModel config={l.goods} imageUrls={l.imageUrls} />
            </group>
            {selected && (
              <mesh position={[0, -ITEM_SCALE / 2 + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[ITEM_SCALE * 0.42, ITEM_SCALE * 0.52, 32]} />
                <meshBasicMaterial color="#E8B9C9" />
              </mesh>
            )}
            {l.soldOut && <SoldOutTag />}
          </Editable>
        );
      })}
    </group>
  );
}

function SoldOutTag() {
  const fonts = useFontsReady();
  const tex = useCanvasTexture(
    256,
    96,
    (ctx, w, h) => {
      ctx.fillStyle = 'rgba(137,117,104,0.92)';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#FAF6ED';
      ctx.font = `400 52px ${FONT_STACKS.rounded}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SOLD OUT', w / 2, h / 2 + 3);
    },
    [fonts],
  );
  return (
    <mesh position={[0, 0, ITEM_SCALE * 0.45]} renderOrder={12}>
      <planeGeometry args={[ITEM_SCALE * 1.1, ITEM_SCALE * 0.41]} />
      <meshBasicMaterial map={tex} transparent depthTest={false} />
    </mesh>
  );
}

/* ───────── sign ───────── */

function Sign({ cfg, y, h }: { cfg: MachineConfig; y: number; h: number }) {
  const fonts = useFontsReady();
  const url = useResolvedUrl(cfg.sign.image ?? null);
  const img = useImage(url);
  const w = MACHINE_W * 0.92;
  const TW = 1024;
  const TH = Math.round((TW * h) / w);
  const tex = useCanvasTexture(
    TW,
    TH,
    (ctx, cw, ch) => {
      ctx.fillStyle = cfg.sign.background;
      ctx.fillRect(0, 0, cw, ch);
      let x0 = ch * 0.3;
      if (img) {
        const s = ch * 0.8;
        drawPlaced(ctx, img, ch * 0.15, ch * 0.1, s, s, { offset: [0, 0], scale: 1, rotation: 0 }, 'contain');
        x0 = ch * 0.15 + s + ch * 0.1;
      }
      if (cfg.sign.text) {
        const family = FONT_STACKS[cfg.sign.font];
        const avail = cw - x0 - ch * 0.3;
        const size = fitText(ctx, cfg.sign.text, family, ch * 0.62, avail, cfg.sign.font === 'rounded' ? '400' : '700');
        ctx.font = `${cfg.sign.font === 'rounded' ? '400' : '700'} ${size}px ${family}`;
        ctx.fillStyle = cfg.sign.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cfg.sign.text, x0 + avail / 2, ch / 2 + size * 0.05);
      }
    },
    [img, fonts, cfg.sign.text, cfg.sign.font, cfg.sign.color, cfg.sign.background],
  );
  return (
    <group position={[0, y, MACHINE_D / 2 + 0.025]}>
      <mesh>
        <boxGeometry args={[w + 0.03, h + 0.03, 0.04]} />
        <PlainMat color={shade(cfg.sign.background, -0.2)} finish="glossy" />
      </mesh>
      <mesh position={[0, 0, 0.0205]}>
        <planeGeometry args={[w, h]} />
        <meshStandardMaterial map={tex} emissive="#ffffff" emissiveMap={tex} emissiveIntensity={0.25} roughness={0.5} />
      </mesh>
    </group>
  );
}

/* ───────── controls ───────── */

function Keypad({ rect, color }: { rect: Rect; color: string }) {
  const cols = 3;
  const rows = 4;
  const w = (rect.x1 - rect.x0) / cols;
  const h = (rect.y1 - rect.y0) / rows;
  return (
    <group>
      <mesh position={[(rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2, MACHINE_D / 2 + 0.004]}>
        <boxGeometry args={[rect.x1 - rect.x0 + 0.03, rect.y1 - rect.y0 + 0.03, 0.008]} />
        <PlainMat color={shade(color, -0.35)} />
      </mesh>
      {Array.from({ length: cols * rows }, (_, i) => {
        const c = i % cols;
        const r = Math.floor(i / cols);
        return (
          <mesh key={i} position={[rect.x0 + w * (c + 0.5), rect.y1 - h * (r + 0.5), MACHINE_D / 2 + 0.014]}>
            <boxGeometry args={[w * 0.7, h * 0.62, 0.014]} />
            <PlainMat color={color} finish="glossy" />
          </mesh>
        );
      })}
    </group>
  );
}

function usePress(env: { reducedMotion: boolean }) {
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (!pressed) return;
    const t = setTimeout(() => setPressed(false), env.reducedMotion ? 0 : 160);
    return () => clearTimeout(t);
  }, [pressed, env.reducedMotion]);
  return [pressed, () => setPressed(true)] as const;
}

function RoundButton({
  pos,
  color,
  image,
  radius,
  disabled,
  onClick,
}: {
  pos: [number, number, number];
  color: string;
  image: MachineConfig['button']['image'];
  radius: number;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const env = useSceneEnv();
  const [pressed, press] = usePress(env);
  const url = useResolvedUrl(image ?? null);
  const { texture } = useImageTexture(url);
  const active = !!onClick && !disabled;
  return (
    <group position={[pos[0], pos[1], pos[2] + (pressed ? 0.006 : 0.016)]}>
      <mesh position={[0, 0, -0.008]}>
        <cylinderGeometry args={[radius * 1.25, radius * 1.25, 0.012, 32]} />
        <PlainMat color={shade(color, -0.35)} finish="metal" />
      </mesh>
      <mesh
        rotation={[Math.PI / 2, 0, 0]}
        onClick={
          active
            ? (e) => {
                e.stopPropagation();
                press();
                onClick!();
              }
            : undefined
        }
        onPointerOver={active ? pointer.over : undefined}
        onPointerOut={active ? pointer.out : undefined}
      >
        <cylinderGeometry args={[radius, radius, 0.03, 32]} />
        <PlainMat color={disabled ? shade(color, -0.3) : color} finish="glossy" />
      </mesh>
      {texture && (
        <mesh position={[0, 0, 0.0155]}>
          <circleGeometry args={[radius * 0.85, 32]} />
          <meshStandardMaterial map={texture} transparent alphaTest={0.3} />
        </mesh>
      )}
    </group>
  );
}

function Dial({ pos, color, image, disabled, onClick }: { pos: [number, number, number]; color: string; image: MachineConfig['button']['image']; disabled?: boolean; onClick?: () => void }) {
  const env = useSceneEnv();
  const knob = useRef<Group>(null);
  const spin = useRef(0);
  const url = useResolvedUrl(image ?? null);
  const { texture } = useImageTexture(url);
  const active = !!onClick && !disabled;
  useFrame((_, dt) => {
    if (!knob.current || spin.current <= 0) return;
    const step = Math.min(spin.current, dt * 6);
    spin.current -= step;
    knob.current.rotation.z -= step;
  });
  const R = 0.16;
  return (
    <group position={[pos[0], pos[1], pos[2] + 0.01]}>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[R * 1.2, R * 1.2, 0.02, 48]} />
        <PlainMat color={shade(color, -0.3)} finish="metal" />
      </mesh>
      <group
        ref={knob}
        position={[0, 0, 0.02]}
        onClick={
          active
            ? (e) => {
                e.stopPropagation();
                if (!env.reducedMotion) spin.current += Math.PI;
                onClick!();
              }
            : undefined
        }
        onPointerOver={active ? pointer.over : undefined}
        onPointerOut={active ? pointer.out : undefined}
      >
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[R, R, 0.03, 48]} />
          <PlainMat color={disabled ? shade(color, -0.3) : color} finish="glossy" />
        </mesh>
        <mesh position={[0, 0, 0.03]}>
          <boxGeometry args={[R * 1.7, 0.05, 0.04]} />
          <PlainMat color={shade(color, -0.15)} finish="glossy" />
        </mesh>
        {texture && (
          <mesh position={[0, 0, 0.0155]}>
            <circleGeometry args={[R * 0.8, 40]} />
            <meshStandardMaterial map={texture} transparent alphaTest={0.3} />
          </mesh>
        )}
      </group>
    </group>
  );
}

function CategoryButtons({
  rect,
  color,
  categories,
  disabled,
  onClick,
}: {
  rect: Rect;
  color: string;
  categories: string[];
  disabled?: boolean;
  onClick?: (c: string) => void;
}) {
  const list = categories.length ? categories.slice(0, 8) : [];
  const n = Math.max(list.length, 3);
  const cols = Math.min(4, n);
  const rows = Math.ceil(n / cols);
  const w = (rect.x1 - rect.x0) / cols;
  const h = (rect.y1 - rect.y0) / rows;
  return (
    <group>
      {Array.from({ length: n }, (_, i) => {
        const c = i % cols;
        const r = Math.floor(i / cols);
        const label = list[i];
        return (
          <CategoryButton
            key={i}
            pos={[rect.x0 + w * (c + 0.5), rect.y1 - h * (r + 0.5), MACHINE_D / 2 + 0.015]}
            size={[w * 0.86, h * 0.74]}
            color={color}
            label={label ?? ''}
            disabled={disabled || !label}
            onClick={label && onClick ? () => onClick(label) : undefined}
          />
        );
      })}
    </group>
  );
}

function CategoryButton({
  pos,
  size,
  color,
  label,
  disabled,
  onClick,
}: {
  pos: [number, number, number];
  size: [number, number];
  color: string;
  label: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const env = useSceneEnv();
  const [pressed, press] = usePress(env);
  const fonts = useFontsReady();
  const tex = useCanvasTexture(
    256,
    Math.round((256 * size[1]) / size[0]),
    (ctx, w, h) => {
      ctx.fillStyle = disabled ? shade(color, -0.25) : color;
      ctx.fillRect(0, 0, w, h);
      if (label) {
        const s = fitText(ctx, label, FONT_STACKS.rounded, h * 0.55, w * 0.86);
        ctx.font = `400 ${s}px ${FONT_STACKS.rounded}`;
        ctx.fillStyle = '#5E4E44';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, w / 2, h / 2 + s * 0.05);
      }
    },
    [label, color, disabled, fonts],
  );
  const active = !!onClick && !disabled;
  return (
    <group position={[pos[0], pos[1], pos[2] - (pressed ? 0.008 : 0)]}>
      <mesh
        onClick={
          active
            ? (e) => {
                e.stopPropagation();
                press();
                onClick!();
              }
            : undefined
        }
        onPointerOver={active ? pointer.over : undefined}
        onPointerOut={active ? pointer.out : undefined}
      >
        <boxGeometry args={[size[0], size[1], 0.024]} />
        <PlainMat color={shade(color, -0.2)} finish="glossy" />
      </mesh>
      <mesh position={[0, 0, 0.0125]}>
        <planeGeometry args={size} />
        <meshStandardMaterial map={tex} roughness={0.4} />
      </mesh>
    </group>
  );
}

function CoinSlot({ pos, coinKey, onCoinInserted }: { pos: [number, number, number]; coinKey?: string | null; onCoinInserted?: (k: string) => void }) {
  return (
    <group position={[pos[0], pos[1], pos[2] + 0.006]}>
      <mesh>
        <boxGeometry args={[0.1, 0.16, 0.014]} />
        <PlainMat color="#B9B4AE" finish="metal" />
      </mesh>
      <mesh position={[0, 0, 0.0075]}>
        <planeGeometry args={[0.014, 0.09]} />
        <meshBasicMaterial color="#2B2622" />
      </mesh>
      <CoinInsert playKey={coinKey} onDone={onCoinInserted} />
    </group>
  );
}

/* ───────── outlet & drop ───────── */

function dropStart(cfg: MachineConfig, win: Rect, listings: MachineListing[], drop: MachineDrop | null): [number, number, number] {
  const cx = (win.x0 + win.x1) / 2;
  const cy = (win.y0 + win.y1) / 2;
  if (drop?.listingId && cfg.type === 'fixed') {
    const t = resolveDisplayTransforms(cfg.type, win, cfg.shelves, listings.map((l) => l.id), cfg.displayItems).get(drop.listingId);
    if (t) return [cx + t.position[0], cy + t.position[1], t.position[2]];
  }
  return [cx, cy, 0];
}

function Outlet({
  rect,
  color,
  onClick,
  drop,
  onDropComplete,
  startFrom,
}: {
  rect: Rect;
  color: string;
  onClick?: () => void;
  drop: MachineDrop | null;
  onDropComplete?: (key: string) => void;
  startFrom: [number, number, number];
}) {
  const env = useSceneEnv();
  const w = rect.x1 - rect.x0;
  const h = rect.y1 - rect.y0;
  const cx = (rect.x0 + rect.x1) / 2;
  const cy = (rect.y0 + rect.y1) / 2;
  const depth = 0.26;
  const zFront = MACHINE_D / 2 - PANEL_T;
  const rest: [number, number, number] = [cx, rect.y0 + ITEM_SCALE * 0.6, zFront - depth / 2 + 0.02];
  const item = useRef<Group>(null);
  const anim = useRef<{ key: string | null; t: number; done: boolean }>({ key: null, t: 0, done: true });
  const startRef = useRef(startFrom);
  startRef.current = startFrom;

  useEffect(() => {
    if (!drop) {
      anim.current = { key: null, t: 0, done: true };
      return;
    }
    if (anim.current.key === drop.key) return;
    anim.current = { key: drop.key, t: 0, done: false };
    if (env.reducedMotion) {
      anim.current.done = true;
      item.current?.position.set(...rest);
      onDropComplete?.(drop.key);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drop?.key]);

  useFrame((_, dt) => {
    const g = item.current;
    const a = anim.current;
    if (!g || !a.key) return;
    if (a.done) {
      g.position.set(...rest);
      g.rotation.set(-0.35, 0.3, 0.1);
      return;
    }
    const DUR = 1.0;
    a.t = Math.min(1, a.t + dt / DUR);
    const s = startRef.current;
    const fall = 0.75;
    if (a.t < fall) {
      const k = a.t / fall;
      const e = k * k; // gravity-like ease-in
      g.position.set(s[0] + (rest[0] - s[0]) * k, s[1] + (rest[1] - s[1]) * e, s[2] + (rest[2] - s[2]) * k);
      g.rotation.set(-0.35 * k, 0.3 * k + k * 2.4, 0.1 * k);
    } else {
      const k = (a.t - fall) / (1 - fall);
      const bounce = Math.sin(k * Math.PI) * 0.05 * (1 - k);
      g.position.set(rest[0], rest[1] + bounce, rest[2]);
      g.rotation.set(-0.35, 0.3 + 2.4, 0.1);
    }
    if (a.t >= 1) {
      a.done = true;
      onDropComplete?.(a.key);
    }
  });

  const clickable = !!onClick;
  const handle = clickable
    ? (e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onClick!();
      }
    : undefined;
  // flap shape: plate with a small handle notch
  const flapGeo = useGeometry(() => {
    const s = new Shape();
    s.moveTo(-w / 2, -h / 2);
    s.lineTo(w / 2, -h / 2);
    s.lineTo(w / 2, h / 2);
    s.lineTo(-w / 2, h / 2);
    s.closePath();
    s.holes.push(circlePath(0.018, 0, -h / 2 + 0.04));
    return extrudeCentered(s, 0.008);
  }, [w, h]);
  return (
    <group>
      {/* recess (open box seen from inside) */}
      <mesh position={[cx, cy, zFront - depth / 2]}>
        <boxGeometry args={[w, h, depth]} />
        <meshStandardMaterial color={color} side={BackSide} roughness={0.8} />
      </mesh>
      {/* translucent flap, hinged at the top, slightly pushed in */}
      <group position={[cx, rect.y1, MACHINE_D / 2 - PANEL_T / 2]} rotation={[-0.12, 0, 0]}>
        <mesh geometry={flapGeo} position={[0, -h / 2, 0]} raycast={() => null} renderOrder={9}>
          <meshPhysicalMaterial color={shade(color, 0.35)} transparent opacity={0.45} roughness={0.2} clearcoat={1} depthWrite={false} />
        </mesh>
      </group>
      {/* click target covering the outlet opening */}
      <mesh position={[cx, cy, MACHINE_D / 2 + 0.002]} onClick={handle} onPointerOver={clickable ? pointer.over : undefined} onPointerOut={clickable ? pointer.out : undefined}>
        <planeGeometry args={[w, h]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {drop && (
        <group ref={item} position={startFrom}>
          <group scale={ITEM_SCALE}>
            <GoodsModel config={drop.goods} imageUrls={drop.imageUrls} />
          </group>
        </group>
      )}
    </group>
  );
}
