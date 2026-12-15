import type {ElementPatch, LineStyle, PatchMapData} from './document.mjs';
import type {Bounds, Placement, Point, Structure} from './headless.mjs';
import type {ObjectAppearance, Viewer, ViewerInteraction, ViewerObject, ViewerOptions} from './index.mjs';

export type EditorOperation =
  | {type: 'move'; id: string; x: number; y: number}
  | {type: 'transform-object'; id: string; placement?: Partial<Placement>; bounds?: Partial<Bounds>}
  | {type: 'transform-grid'; id: string; placement?: Partial<Placement>; cellBounds?: Partial<Bounds>; gap?: Partial<Point>}
  | {
      type: 'set-string-members'; id: string; memberIds: readonly string[];
      /** Keeps an empty draft or a single linked panel while the string is being edited. */
      keepIncomplete?: boolean;
      /** Applied when the draft first receives links. Existing lines keep their appearance. */
      draftStyle?: LineStyle;
    };

export interface EditorChange {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export type EditorOptions = Omit<ViewerOptions, keyof PatchMapData | 'view'> & {
  /** Record gestures and edits in SDK history by default. Defaults to true. */
  history?: boolean;
  /** Allow an authored decoration to be selected while editing without changing its stored interactivity. */
  canSelectDecoration?: (object: Structure) => boolean;
  /** Admit placed noninteractive objects through the selection API, while leaving pointer picking and transforms disabled. */
  canSelectNonInteractive?: (object: Structure) => boolean;
  /** Resolve the starting position of a single move target. Group moves use their original positions. */
  resolveMoveOrigin?: (position: Point) => Point;
  /** Resolve a move's world-space displacement using the current pointer modifiers. */
  resolveMoveDelta?: (gesture: Point & {modifiers: {ctrl: boolean; meta: boolean; shift: boolean; alt: boolean}}) => Point;
  /** Pan during moves and marquees near the edge. The distance is in CSS pixels and the speed in world units per second. */
  edgePan?: {distance: number; speed: number};
  /** Show editor-owned selection frames and pointer controls. */
  transformControls?: boolean | {
    canResize?: (object: Structure) => boolean;
    canRotate?: (object: Structure) => boolean;
    keepAspectRatio?: (modifiers: {shift: boolean; meta: boolean; ctrl: boolean; alt: boolean}) => boolean;
  };
};

export interface ExportOptions {
  /** Re-encode appearance when the resulting map data is smaller. */
  compactAppearance?: boolean;
}

export type EditorAppearance =
  | (Extract<ObjectAppearance, {kind: 'elements'}> & {
      interactive: boolean;
      /** Cell visibility before the group visibility mask. Only present for cells. */
      active?: boolean;
    })
  | {kind: 'grid'; visible: boolean; interactive: boolean}
  | Exclude<ObjectAppearance, {kind: 'elements'}>;

export interface Editor extends Pick<Viewer, 'structure' | 'camera' | 'selection' | 'interaction' | 'highlight' | 'setZoomRules' | 'on' | 'ready' | 'dispose'> {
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
    get(id: string): ViewerObject | undefined;
    /** Make a grid's vacant slots available to preview updates and picking. Omit the ID to clear it. */
    setGridVacancies(gridId?: string): void;
    transform(operations: readonly (Extract<EditorOperation, {type: 'transform-object' | 'transform-grid'}>)[]): void;
    resetTransforms(ids: readonly string[]): void;
    /** Preview string links. Supply a stroke style for a draft string with no authored line. */
    setStringLinks(id: string, links?: readonly {source: string; target: string}[], draftStyle?: LineStyle): void;
    updateMany(updates: readonly {objectId: string; visible?: boolean; elements?: readonly ElementPatch[]}[]): void;
  };
  /** Apply all operations as one undo step by default. Returns false for no change. */
  transaction(operations: readonly EditorOperation[], options?: {history?: boolean}): boolean;
  /** Replace the authored layout. Disable history when the application owns undo and redo. */
  replace(mapData: PatchMapData, options?: {history?: boolean}): boolean;
  undo(): boolean;
  redo(): boolean;
  /** Return detached map data containing the last committed edit. */
  export(options?: ExportOptions): PatchMapData;
  onChange(listener: (change: EditorChange) => void): () => void;
}

export function createEditor(host: HTMLElement, mapData: PatchMapData, options?: EditorOptions): Editor;
