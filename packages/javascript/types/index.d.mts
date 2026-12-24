import type {Bounds, Coordinate, ObjectAppearance, Point, Structure, StructureQueries} from './headless.mjs';
import type {ColorPalette, ObjectPatch, ObjectUpdate, StoredColor, PatchMapData} from './document.mjs';

export type * from './document.mjs';
export {createEditor} from './editor.mjs';
export type {AuthoredPatch, Edit, EditorObjects, EditorRecords, HistoryCommand, HistoryChange, TransactionOptions, CommandTransaction, ObjectEdit, StateId, Editor, EditorAppearance, EditorChange, EditorOperation, EditorOptions, ExportOptions} from './editor.mjs';
export type {
  Bounds, CellCoordinate, Coordinate, ObjectAppearance, Placement, Point, StoredPolyline, StoredStructure,
  Structure, StructureDocument, StructureQueries,
} from './headless.mjs';

export type Backend = 'auto' | 'webgl2' | 'webgpu';
export type View = 'layoutView' | 'treeView';

type ZoomTarget<K extends string> = {kind: K; objectId?: string; elementId?: string};
type ZoomRange = {minZoom?: number; maxZoom?: number};
type ZoomCommon = {visible?: boolean; alpha?: number};
/** Runtime layout presentation policy. Lower zoom bounds are inclusive and upper bounds exclusive. */
export type ZoomRule = ZoomRange & (
  | {target: ZoomTarget<'text'>; set: ZoomCommon & {fill?: string}}
  | {target: ZoomTarget<'image'>; set: ZoomCommon & {tint?: string | number}}
  | {target: ZoomTarget<'rect'>; set: ZoomCommon & {fill?: string; border?: {color: string}}}
  | {target: {kind: 'line'; objectId?: string}; set: ZoomCommon & {color?: string}}
);

export interface ViewerOptions extends PatchMapData {
  /** Overrides the defaults of declared tokens for this viewer. */
  palette?: ColorPalette;
  view?: View;
  /** Layout-only zoom presentation rules; an explicit list replaces the legacy text cutoff. */
  zoomRules?: readonly ZoomRule[];
  camera?: CameraOptions & {initial?: CameraPose};
  interaction?: InteractionOptions;
  backend?: Backend;
  pixelRatio?: number;
  ariaLabel?: string;
  /** Admit placed noninteractive objects through the selection API, while leaving pointer picking and transforms disabled. */
  canSelectNonInteractive?: (object: Structure) => boolean;
  /** Use visible element bounds for picking and selection of a placed layout object. */
  useAppearanceForHit?: (object: Structure) => boolean;
  selectionOutlineColor?: StoredColor;
}

export function createViewer(host: HTMLElement, options: ViewerOptions): Viewer;

export interface Viewer {
  readonly objects: ViewerObjects;
  readonly appearance: {get(id: string): ObjectAppearance | undefined};
  readonly structure: StructureQueries;
  readonly camera: ViewerCamera;
  readonly selection: ViewerSelection;
  readonly interaction: ViewerInteraction;
  readonly highlight: ViewerHighlight;
  readonly ready: Promise<void>;
  /** Replace this layout view’s entire zoom policy. */
  setZoomRules(rules: readonly ZoomRule[]): void;
  on<E extends keyof ViewerEvents>(type: E, listener: (event: ViewerEvents[E]) => void): () => void;
  dispose(): void;
}

export interface ViewerObject {
  structure: Structure;
  appearance: ObjectAppearance | undefined;
}

export interface ViewerObjects {
  get(id: string): ViewerObject | undefined;
  update(id: string, patch: ObjectPatch): void;
  updateMany(ids: readonly string[], patch: ObjectPatch): void;
  updateMany(updates: readonly ObjectUpdate[]): void;
}

interface AnimationOptions {
  animate?: boolean;
}

export interface CameraOptions extends AnimationOptions {
  zoomLimits?: readonly [min: number, max: number];
  wheel?: {
    activationModifier?: 'none' | 'control';
    /** Positive logarithmic zoom change per pixel of vertical wheel input. Defaults to 0.001. */
    sensitivity?: number;
    /** Positive pixel multiplier for non-pixel wheel deltas. Defaults to 1. */
    lineHeight?: number;
  };
}

export interface CameraPose {
  center: Coordinate;
  zoom: number;
  rotation: number;
}

export interface CameraTarget {
  id: string;
  kind: 'object' | 'cell' | 'grid' | 'connection' | 'decoration';
  visible: boolean;
}

export interface CameraTargetOptions extends AnimationOptions {
  padding?: number | Coordinate;
  filter?: (target: CameraTarget) => boolean;
}

export type CameraTargetResult =
  | {status: 'empty'; changed: false}
  | {status: 'applied'; changed: boolean};

export interface RotationOptions extends AnimationOptions {
  path?: 'raw' | 'clockwise' | 'counterclockwise' | 'shortest';
  durationMs?: number;
}

export interface RotationHandle {
  cancel(): boolean;
  readonly finished: Promise<{status: 'completed' | 'cancelled' | 'failed'; angle: number}>;
}

export interface ViewerCamera {
  /** Convert viewport-relative CSS coordinates using the last submitted frame. */
  toWorld(position: Coordinate): Coordinate | undefined;
  /** Convert world coordinates to viewport-relative CSS coordinates. */
  toScreen(position: Coordinate): Coordinate | undefined;
  getState(): CameraPose | undefined;
  setState(pose: CameraPose, options?: AnimationOptions): boolean;
  configure(options: CameraOptions): void;
  focus(targets?: string | readonly string[], options?: CameraTargetOptions): CameraTargetResult;
  fit(targets?: string | readonly string[], options?: CameraTargetOptions): CameraTargetResult;
  panBy(delta: Coordinate, options?: AnimationOptions): boolean;
  zoomBy(factor: number, options?: AnimationOptions & {anchor?: Coordinate}): boolean;
  rotateBy(degrees: number, options?: AnimationOptions): number;
  rotateTo(degrees: number, options?: RotationOptions): RotationHandle;
}

export type SelectionOperation = 'replace' | 'add' | 'remove' | 'toggle';
export type DragMode = 'pan' | 'box' | 'paint';

export interface ViewerSelection {
  /** World-axis envelope of the displayed layout selection outline, when available. */
  getBounds(id: string): (Point & Bounds) | undefined;
  canSelect(id: string): boolean;
  get(): string[];
  set(ids: readonly string[]): boolean;
  add(ids: readonly string[]): boolean;
  remove(ids: readonly string[]): boolean;
  toggle(ids: readonly string[]): boolean;
  clear(): boolean;
}

export interface Modifiers {
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
}

interface PointSelectionContext {
  objectId: string;
  selected: string[];
  operation: SelectionOperation;
  modifiers: Modifiers;
}

interface GestureContext extends Omit<PointSelectionContext, 'objectId' | 'selected'> {
  objectId: string | null;
  selected: readonly string[];
  drag: DragMode;
}

interface GestureDecision {
  drag?: DragMode;
  operation?: SelectionOperation;
  clearOnBlankClick?: 'single' | 'double' | 'never';
}

export interface InteractionOptions {
  /** Change this key to break click pairs and suppress pending point clicks from the old context. */
  clickContext?: string;
  drag?: DragMode;
  operation?: SelectionOperation;
  partialIntersection?: boolean;
  paintRadius?: number;
  /** Shows the paint trail during a drag. Defaults to true. */
  showPaintPath?: boolean;
  clearOnBlankClick?: 'single' | 'double' | 'never';
  deselectOnTargetDoubleClick?: boolean;
  pinOnContextMenu?: boolean;
  hoverDuringPress?: boolean;
  wheelZoom?: boolean;
  /** Whether a primary pan gesture over an editor object may move it. Defaults to true. */
  moveObjects?: boolean;
  /** In layout views, include visible connections as pointer targets. */
  pickConnections?: boolean;
  /** Maps a canvas hit to a logical selection ID. Return null to ignore the hit. */
  resolveSelectionTarget?: ((id: string) => string | null) | null;
  /** Maps box candidates to selectable IDs before the SDK applies the selection operation. */
  resolveBoxSelectionTargets?: ((ids: readonly string[]) => readonly string[]) | null;
  /** Filters pointer selection candidates. Hover and tooltip still see an excluded hit. */
  isSelectable?: ((id: string) => boolean) | null;
  /** Rejects a point hit and continues looking behind it for the requested purpose. */
  filterHitCandidate?: ((id: string, purpose: 'selection' | 'tooltip') => boolean) | null;
  /** Chooses the drag mode and default selection operation once on primary press. */
  resolveGesture?: ((context: GestureContext) => GestureDecision | null | undefined) | null;
  /** Returns the entire selection for a confirmed object click, or uses the press operation if undefined. */
  resolvePointSelection?: ((context: PointSelectionContext) => readonly string[] | undefined) | null;
}

export interface ViewerInteraction {
  /** Resolve a selection frame or eligible canvas object at viewport-relative CSS coordinates. */
  getTargetAt(position: {clientX: number; clientY: number}): string | null;
  configure(options: InteractionOptions): void;
  cancelGesture(): boolean;
}

export interface ViewerHighlight {
  set(ids: readonly [], options?: {dimMultiplier: number}): void;
  set(ids: readonly string[], options: {dimMultiplier: number}): void;
  clear(): void;
}

interface PointerSample {
  readonly objectId: string | null;
  /** Canvas-local CSS pixels. */
  readonly screen: Readonly<Point>;
  readonly world: Readonly<Point>;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly modifiers: Modifiers;
}

export interface ViewerEvents {
  /** A confirmed click reports the pointer hit, even if the selection filter rejects it. No hit reports null. */
  click: Readonly<{objectId: string | null; clickCount: 1 | 2}>;
  selectionchange: Readonly<{
    selected: readonly string[];
    added: readonly string[];
    removed: readonly string[];
    /** How the SDK committed the change. Host calls to selection methods use 'api'. */
    source: 'api' | 'pointer';
    gesture: 'point' | 'box' | 'paint' | null;
  }>;
  /** Accepted runtime revision. The ID list can be empty and rendering can follow. */
  objectschange: Readonly<{revision: number; ids: readonly string[]}>;
  gesture: PointerSample & Readonly<{
    phase: 'start' | 'update' | 'end' | 'cancel';
    ids: readonly string[];
    operation: SelectionOperation;
  } & ({gesture: 'box'; selected: readonly string[]} | {gesture: 'paint'})>;
  hover: PointerSample & Readonly<{phase: 'hover' | 'move' | 'leave'}>;
  tooltip: PointerSample & Readonly<{phase: 'show' | 'move' | 'hide' | 'pin'; pinned: boolean}>;
  camerasettled: {
    camera: CameraPose;
    /** Axis-aligned rectangle enclosing the visible area in world coordinates. */
    worldBounds: [left: number, top: number, right: number, bottom: number];
  };
  error: Error;
  listenererror: Readonly<{event: Exclude<keyof ViewerEvents, 'listenererror'>; error: unknown}>;
}
export * from './fragment.mjs';
