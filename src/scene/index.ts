/** Public API of the 3D scene module. The app imports only from here. */

// canvas
export { SceneCanvas, isWebGLAvailable, usePrefersReducedMotion } from './SceneCanvas';
export type { SceneCanvasProps, SceneHandle } from './SceneCanvas';

// ready-made views (canvas included)
export { GoodsView, MachineView, CabinetView, RoomView } from './views';
export type { GoodsViewProps, MachineViewProps, MachineViewListing, CabinetViewProps, CabinetViewItem, RoomViewProps, GoodsLikeView, ViewImageResolver } from './views';
export { exportGoodsPng } from './exportGoods';
export type { GoodsExportOptions } from './exportGoods';

// models
export { GoodsModel, MM } from './goods/GoodsModel';
export type { GoodsModelProps } from './goods/GoodsModel';
export { MachineModel } from './machine/MachineModel';
export type { MachineModelProps, MachineListing, MachineDrop } from './machine/MachineModel';
export { CabinetModel } from './cabinet/CabinetModel';
export type { CabinetModelProps, CabinetItem } from './cabinet/CabinetModel';
export { RoomModel, ROOM_SIZE, ROOM_HEIGHT } from './room/RoomModel';
export type { RoomModelProps } from './room/RoomModel';
export { Coin, CoinInsert, COIN_RADIUS } from './misc/Coin';
export { Editable } from './core/Editable';
export type { TransformMode } from './core/Editable';

// layout helpers
export { MACHINE_W, MACHINE_H, MACHINE_D, ITEM_SCALE, machineLayout, surfaceFrame, upsertDisplayItem, autoDisplayTransforms } from './machine/layout';
export { cabinetDims, cabinetBounds, suggestPlacement, CABINET_ITEM_SIZE } from './cabinet/layout';

// images / errors
export { makeImageResolver } from './core/context';
export type { ImageResolver, SceneError, SceneErrorCode } from './core/context';

// config restore / serialization
export {
  restoreMachineConfig,
  restoreGoodsConfig,
  restoreCabinetConfig,
  restoreRoomConfig,
  restoreRoomObjects,
  serializeConfig,
  parseConfig,
  ROOM_HALF,
} from './core/restore';

// transforms & views
export {
  transformFromObject,
  applyTransform,
  clampTransform,
  nudgeTransform,
  floorTransform,
  pointToFaceUv,
  viewPosition,
  VIEW_PRESETS,
} from './core/transform';
export type { ViewPreset, Bounds, NudgeKind, FaceFrame } from './core/transform';

// patterns & outlines
export { PATTERN_IDS, drawPattern } from './core/patterns';
export { extractOutline } from './core/outline';
export type { OutlinePolygon, OutlineOptions } from './core/outline';

// export
export { exportTransparentPng } from './core/exportPng';
export type { ExportOptions } from './core/exportPng';
