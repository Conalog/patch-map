import type {
  ElementChanges,
  SceneEntry,
  TreeView,
  StoredAppearance,
  ColorPalette,
  ElementPatch,
  LineStyle,
  PatchMapData,
} from './document.mjs';
import type {Bounds, Placement, Point, Structure, StoredStructure, CellCoordinate} from './headless.mjs';
import type {Viewer, ViewerInteraction, ViewerObject, ViewerOptions} from './index.mjs';

export type EditorOperation =
  | {type: 'move'; id: string; x: number; y: number}
  | {type: 'transform-object'; id: string; placement?: Partial<Placement>; bounds?: Partial<Bounds>}
  | {
      type: 'transform-grid';
      id: string;
      placement?: Partial<Placement>;
      cellBounds?: Partial<Bounds>;
      gap?: Partial<Point>;
    }
  | {
      type: 'set-string-members';
      id: string;
      memberIds: readonly string[];
      /** Keeps an empty draft or a single linked panel while the string is being edited. */
      keepIncomplete?: boolean;
      /** Applied when the draft first receives links. Existing lines keep their appearance. */
      draftStyle?: LineStyle;
    };

type Reset<T> = {[K in keyof T]?: T[K] | null};
export interface AuthoredPatch {
  label?: string | null;
  attributes?: Record<string, unknown> | null;
  placement?: Partial<Placement>;
  bounds?: Reset<Bounds> | null;
  cellBounds?: Partial<Bounds>;
  gap?: Reset<Point> | null;
  visible?: boolean | null;
  interactive?: boolean | null;
  style?: Reset<LineStyle>;
  elements?: ElementChanges;
  animate?: never;
}
export type ObjectEdit = {objectId: string} & AuthoredPatch;
export interface EditorObjects {
  get(id: string): {structure: Structure; appearance: EditorAppearance | undefined} | undefined;
  update(id: string, patch: AuthoredPatch): boolean;
  updateMany(ids: readonly string[], patch: AuthoredPatch): boolean;
  updateMany(rows: readonly ObjectEdit[]): boolean;
}
export type EditorRecords = {
  row: StoredStructure;
  layer: SceneEntry;
  treeNode: NonNullable<TreeView['nodes']>[number];
  asset: NonNullable<StoredAppearance['assets']>[string];
  definition: NonNullable<StoredAppearance['definitions']>[string];
  palette: ColorPalette[string];
  metadata: unknown;
};
type Ordered = 'row' | 'layer' | 'treeNode';
type Mode = 'insert' | 'set';
type Keyed = {
  [K in keyof EditorRecords]:
    | ({type: Mode; at: K; key: string; value: EditorRecords[K]} & (K extends Ordered ? {before?: string} : {}))
    | {type: 'remove'; at: K; key: string};
}[keyof EditorRecords];
export type Edit =
  | EditorOperation
  | Keyed
  | {type: 'update'; id: string; patch: AuthoredPatch}
  | {type: 'move-before'; at: Ordered; key: string; before?: string}
  | {type: 'set-cells'; gridId: string; cells: readonly CellCoordinate[]; occupied: boolean}
  | {type: 'set-cell'; gridId: string; cell: CellCoordinate; occupied: boolean}
  | {type: 'set-tree'; options: Omit<TreeView, 'nodes'> | null}
  | {type: 'set-empty'; at: Exclude<keyof EditorRecords, 'row' | 'layer'>; present: boolean};

declare const brand: unique symbol;
export type StateId = {readonly [brand]: 'state'};
type Delta = {[K in keyof EditorRecords]: {at: K; key: string}}[keyof EditorRecords];
interface CommitDetails {
  readonly geometryOnly: boolean;
  /** An ordered collection changed membership or order. */
  readonly orderChanged: boolean;
  readonly stateId: StateId;
  origin: 'gesture' | 'api' | 'undo' | 'redo';
  affectedIds: readonly string[];
  records: readonly (Delta | {at: 'treeOptions' | 'containers'})[];
}
/** Synchronous private host-state mutation; no SDK reentry or observable publication. */
export interface HistoryCommand {
  execute(): undefined;
  undo(): undefined;
}
export interface TransactionOptions {
  /** Selection restored by Undo. Does not change the live selection before commit. */
  selectionBefore?: readonly string[];
  selectionAfter?: readonly string[];
  /** Groups consecutive compatible transactions; omit to create a separate step. */
  historyId?: string;
}
export interface CommandTransaction extends TransactionOptions {
  commands: readonly [HistoryCommand, ...HistoryCommand[]];
  /** When present, commands run only if these edits change the document. */
  edits?: readonly Edit[];
}
export interface HistoryChange {
  readonly origin: 'gesture' | 'api' | 'undo' | 'redo';
  readonly merged: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}
export interface EditorChange extends CommitDetails {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export type EditorOptions = Omit<ViewerOptions, keyof PatchMapData | 'view'> & {
  /** Opt in to recording native pointer selection. A string groups consecutive selections. */
  pointerSelectionHistory?: (gesture: 'point' | 'box' | 'paint') => boolean | string;
  /** Allow an authored decoration to be selected while editing without changing its stored interactivity. */
  canSelectDecoration?: (object: Structure) => boolean;
  /** Admit placed noninteractive objects through the selection API, while leaving pointer picking and transforms disabled. */
  canSelectNonInteractive?: (object: Structure) => boolean;
  /** Resolve the starting position of a single move target. Group moves use their original positions. */
  resolveMoveOrigin?: (position: Point) => Point;
  /** Resolve a move's world-space displacement using the current pointer modifiers. */
  resolveMoveDelta?: (
    gesture: Point & {modifiers: {ctrl: boolean; meta: boolean; shift: boolean; alt: boolean}},
  ) => Point;
  /** Pan during moves and marquees near the edge. The distance is in CSS pixels and the speed in world units per second. */
  edgePan?: {distance: number; speed: number};
  /** Show editor-owned selection frames and pointer controls. */
  transformControls?:
    | boolean
    | {
        canResize?: (object: Structure) => boolean;
        canRotate?: (object: Structure) => boolean;
        keepAspectRatio?: (modifiers: {shift: boolean; meta: boolean; ctrl: boolean; alt: boolean}) => boolean;
      };
};

export interface ExportOptions {
  /** Re-encode appearance when the resulting map data is smaller. */
  compactAppearance?: boolean;
}

export type EditorAppearance = import('./headless.mjs').ReaderAppearance;

export interface Editor extends Pick<
  Viewer,
  'structure' | 'camera' | 'selection' | 'interaction' | 'highlight' | 'setZoomRules' | 'on' | 'ready' | 'dispose'
> {
  /** Detached, resolved layout values at the latest commit, excluding runtime overrides. */
  readonly appearance: {
    get(id: string): EditorAppearance | undefined;
  };
  readonly interaction: ViewerInteraction & {
    /** Resolve a selection frame or eligible canvas object at viewport-relative CSS coordinates. */
    getTargetAt(position: {clientX: number; clientY: number}): string | null;
  };
  /** Available when the editor is created with transformControls enabled. */
  readonly transformControls?: {
    /** Return the world-axis envelope of an object's displayed selection outline. */
    getBounds(id: string): (Point & Bounds) | undefined;
    setEnabled(enabled: boolean): void;
    /** Draw only individual selection outlines in element-only mode. */
    setBoundsMode(mode: 'all' | 'elementOnly'): void;
  };
  /** Temporary presentation overrides that never enter exported data or undo history. */
  readonly preview: {
    /** Create a temporary presentation layer, restored on dispose using current authored values. */
    create(): {
      updateMany(updates: readonly {objectId: string; visible?: boolean; elements?: readonly ElementPatch[]}[]): void;
      /** Reveal empty and authored-hidden grid cells with the requested opacity (default 0.3). */
      setGridVacancies(gridId: string, options?: {opacity?: number}): void;
      dispose(): void;
    };
    get(id: string): ViewerObject | undefined;
    /** Make a grid's vacant slots available to preview updates and picking. Omit the ID to clear it. */
    setGridVacancies(gridId?: string): void;
    transform(operations: readonly Extract<EditorOperation, {type: 'transform-object' | 'transform-grid'}>[]): void;
    resetTransforms(ids: readonly string[]): void;
    /** Preview string links. Supply a stroke style for a draft string with no authored line. */
    setStringLinks(id: string, links?: readonly {source: string; target: string}[], draftStyle?: LineStyle): void;
    updateMany(updates: readonly {objectId: string; visible?: boolean; elements?: readonly ElementPatch[]}[]): void;
  };
  readonly objects: EditorObjects;
  readonly fragments: import('./fragment.mjs').Fragments;
  readonly records: {
    get<K extends keyof EditorRecords>(at: K, key: string): EditorRecords[K] | undefined;
    keys(at: keyof EditorRecords): Iterable<string>;
    treeOptions(): Omit<TreeView, 'nodes'> | undefined;
    hasContainer(at: keyof EditorRecords): boolean;
  };
  readonly stateId: StateId;
  transaction(operations: readonly Edit[], options?: TransactionOptions): boolean;
  transaction(transaction: CommandTransaction): boolean;
  undo(): boolean;
  redo(): boolean;
  /** Return detached map data containing the last committed edit. */
  export(options?: ExportOptions): PatchMapData;
  onChange(listener: (change: EditorChange) => void): () => void;
  /** Publish committed host state here. Also fires for command-only and selection-only history. */
  onHistoryChange(listener: (change: HistoryChange) => void): () => void;
}

export function createEditor(host: HTMLElement, mapData: PatchMapData, options?: EditorOptions): Editor;
