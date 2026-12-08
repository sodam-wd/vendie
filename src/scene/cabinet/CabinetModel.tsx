/** Display cabinets: glass / pegboard / open shelf / scrap board. Origin at floor centre, front = +Z. */
import { useMemo } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { Shape } from 'three';
import type { CabinetConfig, GoodsConfig, Transform } from '../../shared';
import { restoreCabinetConfig } from '../core/restore';
import { useGeometry } from '../core/components';
import { GlassMat, PlainMat, SurfaceMat } from '../core/materials';
import { extrudeCentered, rectPath } from '../core/shapes';
import { FONT_STACKS, useCanvasTexture, useFontsReady, usePatternTexture } from '../core/textures';
import { fitText } from '../core/draw2d';
import { shade } from '../core/patterns';
import { Editable, type TransformMode } from '../core/Editable';
import { clampTransform } from '../core/transform';
import { GoodsModel } from '../goods/GoodsModel';
import { CABINET_ITEM_SIZE, cabinetBounds, cabinetDims, shelfYs, type CabinetDims } from './layout';

export interface CabinetItem {
  /** placement id */
  id: string;
  goods: GoodsConfig;
  imageUrls?: Record<string, string>;
  /** cabinet space; scale 1 = CABINET_ITEM_SIZE tall */
  transform: Transform;
}

export interface CabinetModelProps {
  config: CabinetConfig;
  items?: CabinetItem[];
  selectedItemId?: string | null;
  onItemSelect?: (id: string | null) => void;
  /** null/undefined = read-only (shared view) */
  transformMode?: TransformMode | null;
  onItemTransform?: (id: string, t: Transform) => void;
  /** whole-cabinet click (room navigation) */
  onClick?: () => void;
}

export function CabinetModel({ config, items = [], selectedItemId, onItemSelect, transformMode, onItemTransform, onClick }: CabinetModelProps) {
  const cfg = useMemo(() => restoreCabinetConfig(config), [config]);
  const d = cabinetDims(cfg.type);
  const bounds = useMemo(() => cabinetBounds(cfg.type), [cfg.type]);
  const editable = !!transformMode;
  // items saved outside the cabinet (e.g. identity transform) are shown inside its bounds
  const shown = useMemo(() => new Map(items.map((it) => [it.id, clampTransform(it.transform, bounds)])), [items, bounds]);
  const click = onClick
    ? (e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onClick();
      }
    : editable && onItemSelect
      ? (e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          onItemSelect(null);
        }
      : undefined;
  return (
    <group>
      <group onClick={click}>
        {cfg.type === 'glass' && <GlassCabinet cfg={cfg} d={d} />}
        {cfg.type === 'open' && <OpenShelf cfg={cfg} d={d} />}
        {cfg.type === 'pegboard' && <Pegboard cfg={cfg} d={d} />}
        {cfg.type === 'scrapboard' && <Scrapboard cfg={cfg} d={d} />}
        <Nameplate cfg={cfg} d={d} />
      </group>
      <pointLight position={[0, d.h - d.t - 0.1, d.d / 2 + 0.2]} color={cfg.light.color} intensity={cfg.light.intensity * 0.9} distance={2.4} decay={1.4} />
      {items.map((it) => (
        <Editable
          key={it.id}
          transform={shown.get(it.id) ?? it.transform}
          editing={editable && selectedItemId === it.id}
          mode={transformMode ?? 'translate'}
          bounds={bounds}
          size={0.6}
          onSelect={onClick ? undefined : onItemSelect ? () => onItemSelect(it.id) : undefined}
          onCommit={(t) => onItemTransform?.(it.id, t)}
        >
          <group scale={CABINET_ITEM_SIZE}>
            <GoodsModel config={it.goods} imageUrls={it.imageUrls} />
          </group>
          {cfg.type === 'scrapboard' && (
            <mesh position={[0, CABINET_ITEM_SIZE * 0.42, 0.02]}>
              <sphereGeometry args={[0.014, 12, 8]} />
              <PlainMat color="#E8B9C9" finish="glossy" />
            </mesh>
          )}
          {cfg.type === 'pegboard' && (
            <mesh position={[0, CABINET_ITEM_SIZE * 0.55, -0.03]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.006, 0.006, 0.08, 8]} />
              <PlainMat color="#B9B4AE" finish="metal" />
            </mesh>
          )}
          {editable && selectedItemId === it.id && (
            <mesh position={[0, -CABINET_ITEM_SIZE / 2 - 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[CABINET_ITEM_SIZE * 0.42, CABINET_ITEM_SIZE * 0.5, 32]} />
              <meshBasicMaterial color="#E8B9C9" />
            </mesh>
          )}
        </Editable>
      ))}
    </group>
  );
}

/* ───────── shared parts ───────── */

function Board({ size, pos, cfg }: { size: [number, number, number]; pos: [number, number, number]; cfg: CabinetConfig }) {
  return (
    <mesh position={pos}>
      <boxGeometry args={size} />
      <SurfaceMat surface={cfg.body} repeat={[Math.max(1, size[0] / 0.4), Math.max(1, size[1] / 0.4)]} />
    </mesh>
  );
}

function BackPanel({ cfg, d, z }: { cfg: CabinetConfig; d: CabinetDims; z: number }) {
  return (
    <mesh position={[0, d.h / 2, z]}>
      <planeGeometry args={[d.w - d.t * 2, d.h - d.t * 2]} />
      <SurfaceMat surface={cfg.background} repeat={[(d.w - d.t * 2) / 0.4, (d.h - d.t * 2) / 0.4]} />
    </mesh>
  );
}

function Frame({ cfg, d }: { cfg: CabinetConfig; d: CabinetDims }) {
  const { w, h, t } = d;
  const depth = d.d;
  return (
    <group>
      <Board cfg={cfg} size={[t, h, depth]} pos={[-w / 2 + t / 2, h / 2, 0]} />
      <Board cfg={cfg} size={[t, h, depth]} pos={[w / 2 - t / 2, h / 2, 0]} />
      <Board cfg={cfg} size={[w, t, depth]} pos={[0, h - t / 2, 0]} />
      <Board cfg={cfg} size={[w, d.floorY, depth]} pos={[0, d.floorY / 2, 0]} />
      <Board cfg={cfg} size={[w, h, 0.02]} pos={[0, h / 2, -depth / 2 + 0.01]} />
    </group>
  );
}

function Shelves({ cfg, d, depth, glass, z }: { cfg: CabinetConfig; d: CabinetDims; depth: number; glass?: boolean; z?: number }) {
  return (
    <group>
      {shelfYs(cfg).map((y, i) => (
        <mesh key={i} position={[0, y - 0.006, z ?? -d.d / 2 + 0.02 + depth / 2]}>
          <boxGeometry args={[d.w - d.t * 2, 0.012, depth]} />
          {glass ? (
            <meshPhysicalMaterial color={cfg.shelves.color} transparent opacity={0.55} roughness={0.08} clearcoat={1} />
          ) : (
            <PlainMat color={cfg.shelves.color} finish="glossy" />
          )}
        </mesh>
      ))}
    </group>
  );
}

/* ───────── types ───────── */

function GlassCabinet({ cfg, d }: { cfg: CabinetConfig; d: CabinetDims }) {
  const innerW = d.w - d.t * 2;
  const innerH = d.h - d.t - d.floorY;
  const border = 0.025;
  const frameGeo = useGeometry(() => {
    const s = new Shape();
    s.moveTo(-innerW / 2, -innerH / 2);
    s.lineTo(innerW / 2, -innerH / 2);
    s.lineTo(innerW / 2, innerH / 2);
    s.lineTo(-innerW / 2, innerH / 2);
    s.closePath();
    s.holes.push(rectPath(innerW - border * 2, innerH - border * 2));
    return extrudeCentered(s, 0.02);
  }, [innerW, innerH]);
  return (
    <group>
      <Frame cfg={cfg} d={d} />
      <BackPanel cfg={cfg} d={d} z={-d.d / 2 + 0.021} />
      <Shelves cfg={cfg} d={d} depth={d.d - 0.08} glass />
      <group position={[0, d.floorY + innerH / 2, d.d / 2 - 0.02]}>
        <mesh geometry={frameGeo}>
          <PlainMat color={cfg.glass.borderColor} finish="glossy" />
        </mesh>
        <mesh raycast={() => null} renderOrder={10}>
          <planeGeometry args={[innerW - border * 2, innerH - border * 2]} />
          <GlassMat opacity={cfg.glass.opacity} />
        </mesh>
        {/* small knob */}
        <mesh position={[innerW / 2 - 0.06, 0, 0.02]}>
          <sphereGeometry args={[0.015, 12, 8]} />
          <PlainMat color={cfg.glass.borderColor} finish="metal" />
        </mesh>
      </group>
    </group>
  );
}

function OpenShelf({ cfg, d }: { cfg: CabinetConfig; d: CabinetDims }) {
  return (
    <group>
      <Frame cfg={cfg} d={d} />
      <BackPanel cfg={cfg} d={d} z={-d.d / 2 + 0.021} />
      <Shelves cfg={cfg} d={d} depth={d.d - 0.03} />
    </group>
  );
}

function Pegboard({ cfg, d }: { cfg: CabinetConfig; d: CabinetDims }) {
  const holes = usePatternTexture('dot', cfg.background.color, shade(cfg.background.color, -0.55), [(d.w - d.t * 2) / 0.24, (d.h - d.floorY - d.t) / 0.24]);
  const boardH = d.h - d.floorY;
  return (
    <group>
      {/* frame around the board */}
      <Board cfg={cfg} size={[d.w, d.t, d.d]} pos={[0, d.h - d.t / 2, 0]} />
      <Board cfg={cfg} size={[d.w, d.t, d.d]} pos={[0, d.floorY + d.t / 2, 0]} />
      <Board cfg={cfg} size={[d.t, boardH, d.d]} pos={[-d.w / 2 + d.t / 2, d.floorY + boardH / 2, 0]} />
      <Board cfg={cfg} size={[d.t, boardH, d.d]} pos={[d.w / 2 - d.t / 2, d.floorY + boardH / 2, 0]} />
      <mesh position={[0, d.floorY + boardH / 2, 0]}>
        <boxGeometry args={[d.w - d.t * 2, boardH - d.t * 2, 0.02]} />
        <meshStandardMaterial map={holes} color={holes ? '#ffffff' : cfg.background.color} roughness={0.8} />
      </mesh>
      {/* legs */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (d.w / 2 - d.t / 2), d.floorY / 2, 0]}>
          <boxGeometry args={[d.t, d.floorY, d.d * 2.5]} />
          <SurfaceMat surface={cfg.body} />
        </mesh>
      ))}
      <Shelves cfg={cfg} d={d} depth={0.18} z={d.d / 2 + 0.09} />
    </group>
  );
}

function Scrapboard({ cfg, d }: { cfg: CabinetConfig; d: CabinetDims }) {
  const boardH = d.h - d.floorY;
  const cork = usePatternTexture(
    cfg.background.pattern === 'none' ? 'paper' : cfg.background.pattern,
    cfg.background.color === '#FAF6ED' ? '#D9B98F' : cfg.background.color,
    cfg.background.patternColor,
    [3, 3],
  );
  return (
    <group>
      <Board cfg={cfg} size={[d.w, d.t, d.d]} pos={[0, d.h - d.t / 2, 0]} />
      <Board cfg={cfg} size={[d.w, d.t, d.d]} pos={[0, d.floorY + d.t / 2, 0]} />
      <Board cfg={cfg} size={[d.t, boardH, d.d]} pos={[-d.w / 2 + d.t / 2, d.floorY + boardH / 2, 0]} />
      <Board cfg={cfg} size={[d.t, boardH, d.d]} pos={[d.w / 2 - d.t / 2, d.floorY + boardH / 2, 0]} />
      <mesh position={[0, d.floorY + boardH / 2, 0]}>
        <boxGeometry args={[d.w - d.t * 2, boardH - d.t * 2, 0.03]} />
        <meshStandardMaterial map={cork} roughness={0.95} />
      </mesh>
      {/* easel legs */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (d.w / 2 - 0.15), d.floorY / 2, -0.06]} rotation={[0.18, 0, 0]}>
          <boxGeometry args={[0.05, d.floorY + 0.1, 0.05]} />
          <SurfaceMat surface={cfg.body} />
        </mesh>
      ))}
    </group>
  );
}

/* ───────── nameplate ───────── */

function Nameplate({ cfg, d }: { cfg: CabinetConfig; d: CabinetDims }) {
  const text = cfg.nameplate.text || cfg.name;
  const fonts = useFontsReady();
  const w = 0.5;
  const h = 0.09;
  const tex = useCanvasTexture(
    512,
    Math.round((512 * h) / w),
    (ctx, cw, ch) => {
      ctx.fillStyle = '#FAF6ED';
      ctx.fillRect(0, 0, cw, ch);
      ctx.strokeStyle = cfg.nameplate.color;
      ctx.lineWidth = 6;
      ctx.strokeRect(5, 5, cw - 10, ch - 10);
      const s = fitText(ctx, text, FONT_STACKS.rounded, ch * 0.6, cw * 0.88);
      ctx.font = `400 ${s}px ${FONT_STACKS.rounded}`;
      ctx.fillStyle = cfg.nameplate.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cw / 2, ch / 2 + s * 0.05);
    },
    [text, cfg.nameplate.color, fonts],
  );
  if (!text) return null;
  const y = cfg.type === 'glass' || cfg.type === 'open' ? d.floorY / 2 : d.h + h / 2 + 0.01;
  const z = cfg.type === 'glass' || cfg.type === 'open' ? d.d / 2 + 0.003 : 0;
  return (
    <group position={[0, y, z]}>
      {!(cfg.type === 'glass' || cfg.type === 'open') && (
        <mesh position={[0, 0, -0.006]}>
          <boxGeometry args={[w + 0.02, h + 0.02, 0.01]} />
          <PlainMat color={shade(cfg.body.color, -0.2)} />
        </mesh>
      )}
      <mesh>
        <planeGeometry args={[w, h]} />
        <meshStandardMaterial map={tex} roughness={0.5} />
      </mesh>
    </group>
  );
}
