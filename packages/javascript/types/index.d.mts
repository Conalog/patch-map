import type {Coordinate, Point, Structure, StructureQueries} from './headless.mjs';
import type {ElementDefinition, InputValue, LineStyle, ObjectPatch, ObjectUpdate, StoredDocument} from './document.mjs';

export type * from './document.mjs';
export type {
  Bounds, CellCoordinate, Coordinate, Placement, Point, StoredStructure,
  Structure, StructureDocument, StructureQueries,
} from './headless.mjs';

export type Backend = 'auto' | 'webgl2' | 'webgpu';
export type View = 'layoutView' | 'treeView';

export interface ViewerOptions {
  document: StoredDocument;
  view?: View;
  camera?: CameraOptions & {initial?: CameraPose};
  interaction?: InteractionOptions;
  backend?: Backend;
  pixelRatio?: number;
  animationMs?: number;
  ariaLabel?: string;
  selectionOutlineColor?: string;
}

export function createViewer(host: HTMLElement, options: ViewerOptions): Viewer;

export interface Viewer {
  readonly objects: ViewerObjects;
  readonly assets: ViewerAssets;
  readonly structure: StructureQueries;
  readonly camera: ViewerCamera;
  readonly selection: ViewerSelection;
  readonly interaction: ViewerInteraction;
  readonly highlight: ViewerHighlight;
  readonly ready: Promise<void>;
  on<E extends keyof ViewerEvents>(type: E, listener: (event: ViewerEvents[E]) => void): () => void;
  dispose(): void;
}

export type ViewerAssetStatus = 'loading' | 'ready' | 'failed';

export interface ViewerAssets {
  get(id: string): ViewerAssetStatus | undefined;
  retry(id: string): boolean;
}

export type ObjectAppearance =
  | {kind: 'elements'; visible: boolean; elements: ElementDefinition[]}
  | {kind: 'line'; visible: boolean; style: LineStyle}
  | {kind: 'polyline'; visible: boolean; style: LineStyle; points: [number, number][]};

export interface ViewerObject {
  structure: Structure | undefined;
  appearance: ObjectAppearance | undefined;
  inputs: Record<string, InputValue | undefined> | undefined;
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
  wheel?: {activationModifier?: 'none' | 'control'};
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
  normalizeOnComplete?: boolean;
}

export interface RotationHandle {
  cancel(): boolean;
  readonly finished: Promise<{status: 'completed' | 'cancelled' | 'failed'; angle: number}>;
}

export interface ViewerCamera {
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

interface OperationContext extends Omit<PointSelectionContext, 'objectId'> {
  objectId: string | null;
  drag: DragMode;
}

export interface InteractionOptions {
  drag?: DragMode;
  operation?: SelectionOperation;
  partialIntersection?: boolean;
  paintRadius?: number;
  clearOnBlankClick?: 'single' | 'double' | 'never';
  deselectOnTargetDoubleClick?: boolean;
  pinOnContextMenu?: boolean;
  hoverDuringPress?: boolean;
  wheelZoom?: boolean;
  isSelectable?: ((id: string) => boolean) | null;
  resolveOperation?: ((context: OperationContext) => SelectionOperation | null | undefined) | null;
  resolvePointSelection?: ((context: PointSelectionContext) => readonly string[] | undefined) | null;
}

export interface ViewerInteraction {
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
  readonly screen: Readonly<Point>;
  readonly world: Readonly<Point>;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly modifiers: Modifiers;
}

export interface ViewerEvents {
  click: Readonly<{objectId: string | null}>;
  assetchange: Readonly<{id: string; status: ViewerAssetStatus}>;
  selectionchange: Readonly<{
    selected: readonly string[];
    added: readonly string[];
    removed: readonly string[];
    source: 'api' | 'pointer';
    gesture: 'point' | 'box' | 'paint' | null;
  }>;
  objectschange: Readonly<{revision: number; ids: readonly string[]}>;
  gesture: PointerSample & Readonly<{
    gesture: 'box' | 'paint';
    phase: 'start' | 'update' | 'end' | 'cancel';
    ids: readonly string[];
    operation: SelectionOperation;
  }>;
  hover: PointerSample & Readonly<{phase: 'hover' | 'move' | 'leave'}>;
  tooltip: PointerSample & Readonly<{phase: 'show' | 'move' | 'hide' | 'pin'; pinned: boolean}>;
  camerasettled: {camera: CameraPose; screenBounds: [left: number, top: number, right: number, bottom: number]};
  error: Error;
}
