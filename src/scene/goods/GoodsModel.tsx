/**
 * The 9 goods types. Each model is about 1 world unit tall, centred on
 * the origin, front facing +Z. Thickness unit: 1 "mm" = 0.02 units.
 */
import { useMemo, useRef, type ReactNode } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';
import { DoubleSide, type Group } from 'three';
import type {
  BadgeOptions,
  BlockOptions,
  CharmOptions,
  GoodsConfig,
  ImageGoodsOptions,
  KeyringOptions,
  PhotocardOptions,
  PolaroidOptions,
  StandOptions,
  StickerOptions,
} from '../../shared';
import { ImageUrlsContext, useSceneEnv } from '../core/context';
import { restoreGoodsConfig } from '../core/restore';
import { ImagePlane, useGeometry, useResolvedUrl, useResolvedUrls } from '../core/components';
import { AcrylicMat, PlainMat, finishParams } from '../core/materials';
import { drawPattern } from '../core/patterns';
import { drawPlaced, fitText, roundRectPath } from '../core/draw2d';
import { FONT_STACKS, computeOutline, useCanvasTexture, useFontsReady, useImage, useImages, usePatternTexture, type OutlineShapeData } from '../core/textures';
import { ringPolygons, roundedRectPolygon, polygonBounds, type OutlinePolygon } from '../core/outline';
import { circlePath, ellipseShape, extrudeCentered, flatShape, heartShape, polygonsToShapes, roundedRectShape, starShape } from '../core/shapes';

export const MM = 0.02;

export interface GoodsModelProps {
  config: GoodsConfig;
  /** assetId → url (purchase snapshot / shared payload) */
  imageUrls?: Record<string, string>;
  /** slow 360° turntable (disabled with reduced motion) */
  spin?: boolean;
  onClick?: () => void;
  /** extra content (e.g. selection ring) */
  children?: ReactNode;
}

export function GoodsModel({ config, imageUrls, spin, onClick, children }: GoodsModelProps) {
  const cfg = useMemo(() => restoreGoodsConfig(config), [config]);
  const env = useSceneEnv();
  const ref = useRef<Group>(null);
  useFrame((_, dt) => {
    if (spin && !env.reducedMotion && ref.current) ref.current.rotation.y += dt * 0.6;
  });
  const handleClick = onClick
    ? (e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onClick();
      }
    : undefined;
  return (
    <ImageUrlsContext.Provider value={imageUrls}>
      <group
        ref={ref}
        onClick={handleClick}
        onPointerOver={onClick ? () => (document.body.style.cursor = 'pointer') : undefined}
        onPointerOut={onClick ? () => (document.body.style.cursor = '') : undefined}
      >
        <GoodsBody cfg={cfg} />
        {children}
      </group>
    </ImageUrlsContext.Provider>
  );
}

function GoodsBody({ cfg }: { cfg: GoodsConfig }) {
  switch (cfg.type) {
    case 'image':
      return <ImageGoods cfg={cfg} />;
    case 'photocard':
      return <Photocard cfg={cfg} />;
    case 'keyring':
      return <Keyring cfg={cfg} />;
    case 'stand':
      return <Stand cfg={cfg} />;
    case 'sticker':
      return <Sticker cfg={cfg} />;
    case 'badge':
      return <Badge cfg={cfg} />;
    case 'block':
      return <Block cfg={cfg} />;
    case 'polaroid':
      return <Polaroid cfg={cfg} />;
    case 'charm':
      return <Charm cfg={cfg} />;
  }
}

/* ───────── shared outline hook ───────── */

/** Outline for outline-based goods; falls back to a rounded rectangle without image. */
function useOutline(cfg: GoodsConfig, margin: number): OutlineShapeData & { url: string | null; loaded: boolean } {
  const url = useResolvedUrl(cfg.main.image);
  const img = useImage(url);
  return useMemo(() => {
    if (!img || !url) {
      const poly = roundedRectPolygon(0.8 + margin * 2, 0.8 + margin * 2, 0.12 + margin);
      return { polygons: [poly], imageW: 0.8, imageH: 0.8, fromAlpha: false, url, loaded: false };
    }
    return { ...computeOutline(img, margin, url), url, loaded: true };
  }, [img, url, margin]);
}

function PlaceholderMark({ size = 0.5, z = 0 }: { size?: number; z?: number }) {
  // shown while no image is set: soft dotted card so the shape is still visible
  const tex = usePatternTexture('dot', '#FAF6ED', '#E8B9C9', [2, 2]);
  return (
    <mesh position={[0, 0, z]}>
      <planeGeometry args={[size, size]} />
      <meshStandardMaterial map={tex} transparent opacity={0.9} side={DoubleSide} />
    </mesh>
  );
}

/* ───────── 1. image (flat original) ───────── */

function ImageGoods({ cfg }: { cfg: ImageGoodsOptions }) {
  const m = cfg.main;
  return (
    <group position={[m.offset[0] * 0.5, m.offset[1] * 0.5, 0]} scale={m.scale}>
      {m.image ? <ImagePlane image={m.image} size={1} rotation={m.rotation} doubleSided cutout={false} /> : <PlaceholderMark size={0.8} />}
    </group>
  );
}

/* ───────── 2. photocard ───────── */

const CARD_W = 0.647;
const CARD_H = 1;
const CARD_T = 0.012;
const TEX_W = 512;
const TEX_H = Math.round((512 * CARD_H) / CARD_W);

function Photocard({ cfg }: { cfg: PhotocardOptions }) {
  const r = cfg.cornerRadius * CARD_W;
  const frontUrl = useResolvedUrl(cfg.main.image);
  const backUrl = useResolvedUrl(cfg.back.image);
  const [frontImg, backImg] = useImages([frontUrl, backUrl]);
  const shape = useMemo(() => roundedRectShape(CARD_W, CARD_H, r), [r]);
  const edge = useGeometry(() => extrudeCentered(shape, CARD_T), [shape]);
  const face = useGeometry(() => flatShape(shape), [shape]);
  const pxR = (r / CARD_W) * TEX_W;
  const front = useCanvasTexture(
    TEX_W,
    TEX_H,
    (ctx, w, h) => {
      const b = cfg.border.width * w;
      ctx.fillStyle = cfg.border.color;
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      roundRectPath(ctx, b, b, w - b * 2, h - b * 2, Math.max(0, pxR - b));
      ctx.clip();
      ctx.fillStyle = cfg.background;
      ctx.fillRect(0, 0, w, h);
      if (frontImg) drawPlaced(ctx, frontImg, b, b, w - b * 2, h - b * 2, cfg.main);
      ctx.restore();
    },
    [frontImg, cfg.border.width, cfg.border.color, cfg.background, cfg.main.offset[0], cfg.main.offset[1], cfg.main.scale, cfg.main.rotation, pxR],
  );
  const back = useCanvasTexture(
    TEX_W,
    TEX_H,
    (ctx, w, h) => {
      // tile the pattern
      const tile = document.createElement('canvas');
      tile.width = tile.height = 128;
      const tctx = tile.getContext('2d');
      if (tctx) {
        drawPattern(tctx, 128, cfg.back.pattern, cfg.back.color);
        const pat = ctx.createPattern(tile, 'repeat');
        if (pat) {
          ctx.fillStyle = pat;
          ctx.fillRect(0, 0, w, h);
        }
      } else {
        ctx.fillStyle = cfg.back.color;
        ctx.fillRect(0, 0, w, h);
      }
      if (backImg) drawPlaced(ctx, backImg, w * 0.15, h * 0.15, w * 0.7, h * 0.7, { offset: [0, 0], scale: 1, rotation: 0 }, 'contain');
    },
    [backImg, cfg.back.color, cfg.back.pattern],
  );
  const holo = usePatternTexture('hologram', '#FFFFFF', undefined, [1, 1]);
  return (
    <group>
      <mesh geometry={edge}>
        <PlainMat color={cfg.border.color} finish="glossy" />
      </mesh>
      <mesh geometry={face} position={[0, 0, CARD_T / 2 + 0.0006]}>
        <meshPhysicalMaterial map={front} roughness={0.35} clearcoat={0.7} clearcoatRoughness={0.1} />
      </mesh>
      {cfg.hologram && (
        <mesh geometry={face} position={[0, 0, CARD_T / 2 + 0.0012]}>
          <meshPhysicalMaterial
            map={holo}
            transparent
            opacity={0.32}
            iridescence={1}
            iridescenceIOR={1.6}
            roughness={0.15}
            metalness={0.4}
            depthWrite={false}
          />
        </mesh>
      )}
      <mesh geometry={face} position={[0, 0, -CARD_T / 2 - 0.0006]} rotation={[0, Math.PI, 0]}>
        <meshPhysicalMaterial map={back} roughness={0.5} clearcoat={0.4} />
      </mesh>
    </group>
  );
}

/* ───────── outline piece (keyring / stand / charm) ───────── */

function OutlinePiece({
  data,
  depth,
  showImage,
  image,
  border,
}: {
  data: OutlineShapeData & { loaded: boolean };
  depth: number;
  showImage: boolean;
  image: GoodsConfig['main']['image'];
  border?: { polygons: OutlinePolygon[]; color: string } | null;
}) {
  const shapes = useMemo(() => polygonsToShapes(data.polygons), [data]);
  const geo = useGeometry(() => extrudeCentered(shapes, depth, { bevel: Math.min(0.006, depth * 0.2) }), [shapes, depth]);
  // border = rim between the dilated outline and the acrylic outline (centre stays clear)
  const borderShapes = useMemo(() => (border ? polygonsToShapes(ringPolygons(border.polygons, data.polygons)) : null), [border, data]);
  const borderGeo = useGeometry(() => (borderShapes ? extrudeCentered(borderShapes, depth * 0.92, { bevel: Math.min(0.005, depth * 0.15) }) : null), [borderShapes, depth]);
  return (
    <group>
      {borderGeo && border && (
        <mesh geometry={borderGeo}>
          <PlainMat color={border.color} finish="glossy" />
        </mesh>
      )}
      {showImage && data.loaded ? (
        <group position={[0, 0, depth / 2 - 0.003]}>
          <ImagePlane image={image} size={Math.max(data.imageW, data.imageH)} doubleSided />
        </group>
      ) : (
        <PlaceholderMark size={0.6} z={depth / 2 - 0.003} />
      )}
      <mesh geometry={geo} renderOrder={5}>
        <AcrylicMat opacity={0.2} />
      </mesh>
    </group>
  );
}

/** Ring tab + metal ring at a point on the piece edge. Returns the anchor (top of ring). */
function HookTab({ at, depth, ringColor, ringRadius = 0.06 }: { at: [number, number]; depth: number; ringColor: string; ringRadius?: number }) {
  const tabR = ringRadius * 1.15;
  const holeR = ringRadius * 0.45;
  const geo = useGeometry(() => {
    const s = ellipseShape(tabR, tabR);
    s.holes.push(circlePath(holeR));
    return extrudeCentered(s, depth, { curveSegments: 20 });
  }, [tabR, holeR, depth]);
  return (
    <group position={[at[0], at[1], 0]}>
      <mesh geometry={geo} renderOrder={5}>
        <AcrylicMat opacity={0.2} />
      </mesh>
      <mesh position={[0, holeR * 0.2 + ringRadius * 0.9, 0]} rotation={[0, Math.PI / 2, 0]}>
        <torusGeometry args={[ringRadius, ringRadius * 0.12, 10, 32]} />
        <PlainMat color={ringColor} finish="metal" />
      </mesh>
    </group>
  );
}

/** Position on the bounds edge for a (-1..1) hook position, pushed outwards. */
function edgePoint(polys: OutlinePolygon[], pos: [number, number], push: number): [number, number] {
  const b = polygonBounds(polys);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const hw = (b.maxX - b.minX) / 2;
  const hh = (b.maxY - b.minY) / 2;
  const x = cx + pos[0] * hw;
  const y = cy + pos[1] * hh;
  const len = Math.hypot(pos[0], pos[1]) || 1;
  return [x + (pos[0] / len) * push * 0.3, y + (pos[1] / len) * push * 0.3];
}

/* ───────── 3. acrylic keyring ───────── */

function HookCharm({ shape, color, size }: { shape: KeyringOptions['hook']['shape']; color: string; size: number }) {
  const geo = useGeometry(() => {
    if (shape === 'ring') return null;
    const s = shape === 'heart' ? heartShape(size) : starShape(size * 0.55);
    const inner = shape === 'heart' ? heartShape(size * 0.55) : starShape(size * 0.3);
    s.holes.push(inner);
    return extrudeCentered(s, 0.025, { bevel: 0.004 });
  }, [shape, size]);
  if (shape === 'ring')
    return (
      <mesh>
        <torusGeometry args={[size * 0.5, size * 0.05, 12, 40]} />
        <PlainMat color={color} finish="metal" />
      </mesh>
    );
  return (
    <mesh geometry={geo ?? undefined}>
      <PlainMat color={color} finish="metal" />
    </mesh>
  );
}

function Keyring({ cfg }: { cfg: KeyringOptions }) {
  const data = useOutline(cfg, cfg.margin);
  const depth = cfg.thickness * MM;
  const s = Math.min(1 / Math.max(data.imageW + cfg.margin * 2, data.imageH + cfg.margin * 2), 1.2) * cfg.main.scale * 0.85;
  const at = edgePoint(data.polygons, cfg.hook.position, 0.06);
  return (
    <group rotation={[0, 0, cfg.main.rotation]} scale={s}>
      <OutlinePiece data={data} depth={depth / s} showImage image={cfg.main.image} />
      <HookTab at={at} depth={depth / s} ringColor={cfg.hook.color} />
      <group position={[at[0], at[1] + 0.26, 0]}>
        <HookCharm shape={cfg.hook.shape} color={cfg.hook.color} size={0.3} />
      </group>
    </group>
  );
}

/* ───────── 4. acrylic stand ───────── */

function StandBase({ shape, color, image, w, d }: { shape: StandOptions['base']['shape']; color: string; image: StandOptions['base']['image']; w: number; d: number }) {
  const s = useMemo(() => {
    switch (shape) {
      case 'rect':
        return roundedRectShape(w, d, 0.04);
      case 'heart':
        return heartShape(Math.max(w, d) * 1.1);
      case 'star':
        return starShape(Math.max(w, d) * 0.62);
      case 'oval':
      default:
        return ellipseShape(w / 2, d / 2);
    }
  }, [shape, w, d]);
  const H = 0.06;
  const geo = useGeometry(() => extrudeCentered(s, H, { bevel: 0.008 }), [s]);
  const top = useGeometry(() => flatShape(s), [s]);
  const url = useResolvedUrl(image);
  const img = useImage(url);
  const tex = useCanvasTexture(
    256,
    256,
    (ctx, cw, ch) => {
      if (img) drawPlaced(ctx, img, 0, 0, cw, ch, { offset: [0, 0], scale: 1, rotation: 0 }, 'cover');
    },
    [img],
  );
  return (
    <group rotation={[-Math.PI / 2, 0, 0]} position={[0, H / 2, 0]}>
      <mesh geometry={geo}>
        <PlainMat color={color} finish="glossy" />
      </mesh>
      {img && (
        <mesh geometry={top} position={[0, 0, H / 2 + 0.0008]}>
          <meshStandardMaterial map={tex} roughness={0.5} />
        </mesh>
      )}
    </group>
  );
}

function Stand({ cfg }: { cfg: StandOptions }) {
  const margin = 0.03;
  const data = useOutline(cfg, margin);
  const depth = cfg.thickness * MM;
  const pieceH = data.imageH + margin * 2;
  const pieceW = data.imageW + margin * 2;
  const k = (0.85 / Math.max(pieceH, pieceW)) * cfg.size * cfg.main.scale;
  const baseW = Math.max(0.45, pieceW * k * 0.9);
  const baseY = 0.06;
  // whole model centred vertically around ~0.5 height
  const total = baseY + pieceH * k;
  return (
    <group position={[0, -total / 2, 0]}>
      <StandBase shape={cfg.base.shape} color={cfg.base.color} image={cfg.base.image} w={baseW} d={baseW * 0.55} />
      <group position={[0, baseY + (pieceH * k) / 2 - 0.01, 0]} rotation={[0, 0, cfg.main.rotation]} scale={k}>
        <OutlinePiece data={data} depth={depth / k} showImage image={cfg.main.image} />
      </group>
    </group>
  );
}

/* ───────── 5. sticker ───────── */

function Sticker({ cfg }: { cfg: StickerOptions }) {
  const inner = useOutline(cfg, cfg.margin);
  const outerMargin = cfg.margin + cfg.border.width;
  const outer = useOutline(cfg, outerMargin);
  const k = (0.9 / Math.max(inner.imageW + outerMargin * 2, inner.imageH + outerMargin * 2)) * cfg.main.scale;
  const innerShapes = useMemo(() => polygonsToShapes(inner.polygons), [inner]);
  const outerShapes = useMemo(() => polygonsToShapes(outer.polygons), [outer]);
  const T = 0.008;
  const innerGeo = useGeometry(() => extrudeCentered(innerShapes, T), [innerShapes]);
  const outerGeo = useGeometry(() => (cfg.border.width > 0 ? extrudeCentered(outerShapes, T * 0.9) : null), [outerShapes, cfg.border.width]);
  const holo = usePatternTexture('hologram', '#FFFFFF', undefined, [1, 1]);
  const f = finishParams(cfg.finish);
  return (
    <group rotation={[0, 0, cfg.main.rotation]} scale={k}>
      {outerGeo && (
        <mesh geometry={outerGeo} position={[0, 0, -0.001]}>
          <PlainMat color={cfg.border.color} finish={cfg.finish === 'matte' ? 'matte' : 'glossy'} />
        </mesh>
      )}
      <mesh geometry={innerGeo}>
        <meshPhysicalMaterial color="#FFFFFF" roughness={f.roughness} clearcoat={f.clearcoat} clearcoatRoughness={f.clearcoatRoughness} />
      </mesh>
      {inner.loaded ? (
        <group position={[0, 0, T / 2 + 0.001]}>
          <ImagePlane image={cfg.main.image} size={Math.max(inner.imageW, inner.imageH)} />
        </group>
      ) : (
        <PlaceholderMark size={0.6} z={T / 2 + 0.001} />
      )}
      {cfg.finish !== 'matte' && (
        <mesh geometry={innerGeo} scale={[1, 1, 1.2]}>
          <meshPhysicalMaterial
            map={cfg.finish === 'hologram' ? holo : null}
            color="#FFFFFF"
            transparent
            opacity={cfg.finish === 'hologram' ? 0.35 : 0.08}
            iridescence={cfg.finish === 'hologram' ? 1 : 0}
            roughness={0.05}
            clearcoat={1}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}

/* ───────── 6. round badge ───────── */

function Badge({ cfg }: { cfg: BadgeOptions }) {
  const R = 0.45 * cfg.size;
  const H = 0.07 * cfg.size;
  const url = useResolvedUrl(cfg.main.image);
  const img = useImage(url);
  const face = useCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = cfg.background;
      ctx.fillRect(0, 0, w, h);
      if (img) drawPlaced(ctx, img, 0, 0, w, h, cfg.main);
      const bw = (cfg.border.width / 0.9) * w;
      if (bw > 0) {
        ctx.lineWidth = bw * 2;
        ctx.strokeStyle = cfg.border.color;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    },
    [img, cfg.background, cfg.border.width, cfg.border.color, cfg.main.offset[0], cfg.main.offset[1], cfg.main.scale, cfg.main.rotation],
  );
  const f = finishParams(cfg.finish);
  return (
    <group>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[R, R, H, 48, 1, true]} />
        <PlainMat color="#E4E4E8" finish="metal" side={DoubleSide} />
      </mesh>
      <mesh position={[0, 0, -H / 2]} rotation={[0, Math.PI, 0]}>
        <circleGeometry args={[R, 48]} />
        <PlainMat color="#DCDCE0" finish="metal" />
      </mesh>
      <mesh position={[0, 0, H / 2 + 0.001]}>
        <circleGeometry args={[R, 64]} />
        <meshPhysicalMaterial
          map={face}
          roughness={f.roughness}
          metalness={cfg.finish === 'metal' ? 0.5 : 0}
          clearcoat={f.clearcoat}
          clearcoatRoughness={f.clearcoatRoughness}
        />
      </mesh>
      <mesh position={[0, 0, H / 2]}>
        <torusGeometry args={[R, H * 0.18, 10, 64]} />
        <PlainMat color={cfg.border.width > 0 ? cfg.border.color : cfg.background} finish={cfg.finish} />
      </mesh>
    </group>
  );
}

/* ───────── 7. acrylic block ───────── */

function Block({ cfg }: { cfg: BlockOptions }) {
  const h = 0.9;
  const w = h * cfg.aspect;
  const scale = cfg.aspect > 1 ? 1 / cfg.aspect : 1;
  const d = Math.min(cfg.thickness * MM, 0.8);
  const m = cfg.main;
  return (
    <group scale={scale}>
      <group position={[(m.offset[0] * w) / 2, (m.offset[1] * h) / 2, 0]}>
        {m.image ? (
          <ImagePlane image={m.image} size={Math.min(w, h) * 0.9 * m.scale} rotation={m.rotation} doubleSided />
        ) : (
          <PlaceholderMark size={Math.min(w, h) * 0.6} />
        )}
      </group>
      <RoundedBox args={[w, h, d]} radius={Math.min(0.04, d / 3)} smoothness={3} renderOrder={5}>
        <AcrylicMat opacity={Math.min(0.6, 1 - cfg.opacity + 0.12)} tint="#F4FBFF" />
      </RoundedBox>
    </group>
  );
}

/* ───────── 8. polaroid ───────── */

const POL_W = 0.82;
const POL_H = 1;
const POL_T = 0.014;

function Polaroid({ cfg }: { cfg: PolaroidOptions }) {
  const fonts = useFontsReady();
  const url = useResolvedUrl(cfg.main.image);
  const resolved = useResolvedUrls(cfg.stickers.map((s) => s.image));
  const imgs = useImages([url, ...resolved]);
  const photo = imgs[0];
  const stickerImgs = imgs.slice(1);
  const TW = 512;
  const TH = Math.round((TW * POL_H) / POL_W);
  const tex = useCanvasTexture(
    TW,
    TH,
    (ctx, w, h) => {
      ctx.fillStyle = cfg.frameColor;
      ctx.fillRect(0, 0, w, h);
      const pad = w * 0.06;
      const side = w - pad * 2;
      ctx.save();
      ctx.beginPath();
      ctx.rect(pad, pad, side, side);
      ctx.clip();
      ctx.fillStyle = '#2B2622';
      ctx.fillRect(pad, pad, side, side);
      if (photo) drawPlaced(ctx, photo, pad, pad, side, side, cfg.main);
      ctx.restore();
      if (cfg.caption) {
        const family = FONT_STACKS.hand;
        const size = fitText(ctx, cfg.caption, family, 44, w - pad * 2);
        ctx.font = `400 ${size}px ${family}`;
        ctx.fillStyle = cfg.captionColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cfg.caption, w / 2, pad + side + (h - pad - side) / 2);
      }
      cfg.stickers.forEach((s, i) => {
        const im = stickerImgs[i];
        if (!im) return;
        const sw = s.scale * 0.25 * w;
        const iw = im.naturalWidth || 1;
        const ih = im.naturalHeight || 1;
        const k = sw / Math.max(iw, ih);
        ctx.save();
        ctx.translate(s.uv[0] * w, (1 - s.uv[1]) * h);
        ctx.rotate(-s.rotation);
        ctx.drawImage(im, (-iw * k) / 2, (-ih * k) / 2, iw * k, ih * k);
        ctx.restore();
      });
    },
    [photo, ...stickerImgs, fonts, cfg.frameColor, cfg.caption, cfg.captionColor, JSON.stringify(cfg.stickers), cfg.main.offset[0], cfg.main.offset[1], cfg.main.scale, cfg.main.rotation],
  );
  return (
    <group>
      <mesh>
        <boxGeometry args={[POL_W, POL_H, POL_T]} />
        <PlainMat attach="material" color={cfg.frameColor} finish="matte" />
      </mesh>
      <mesh position={[0, 0, POL_T / 2 + 0.0006]}>
        <planeGeometry args={[POL_W, POL_H]} />
        <meshStandardMaterial map={tex} roughness={0.7} />
      </mesh>
    </group>
  );
}

/* ───────── 9. acrylic charm ───────── */

function Charm({ cfg }: { cfg: CharmOptions }) {
  const margin = 0.04;
  const data = useOutline(cfg, margin);
  const borderData = useOutline(cfg, margin + cfg.border.width);
  const depth = cfg.thickness * MM;
  const k = (0.8 / Math.max(data.imageW + margin * 2, data.imageH + margin * 2)) * cfg.size * cfg.main.scale;
  const at = edgePoint(data.polygons, cfg.holePosition, 0.05);
  const border = useMemo(
    () => (cfg.border.width > 0 ? { polygons: borderData.polygons, color: cfg.border.color } : null),
    [cfg.border.width, cfg.border.color, borderData],
  );
  return (
    <group rotation={[0, 0, cfg.main.rotation]} scale={k}>
      <OutlinePiece data={data} depth={depth / k} showImage image={cfg.main.image} border={border} />
      <HookTab at={at} depth={depth / k} ringColor="#D4D4D8" ringRadius={0.05} />
    </group>
  );
}
