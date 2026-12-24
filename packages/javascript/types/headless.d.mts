import type {ElementDefinition, LineStyle, StoredAppearance} from './document.mjs';

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  width: number;
  height: number;
}

export interface Placement extends Point {
  angle?: number;
}

export type Coordinate = readonly [x: number, y: number];
export type CellCoordinate = readonly [row: number, column: number];

interface StructureIdentity {
  id: string;
  /** Human-readable name, independent of appearance text. */
  label?: string;
}

interface ObjectFields extends StructureIdentity {
  kind: 'object';
  attributes?: Record<string, unknown>;
}

export type StoredObject = ObjectFields & (
  | {placement: Placement; bounds?: Partial<Bounds>}
  | {placement: null; bounds?: Partial<Bounds>}
);

interface GridFields extends StructureIdentity {
  kind: 'grid';
  rows: number;
  columns: number;
  cellBounds: Bounds;
  attributes?: Record<string, unknown>;
}

export type StoredGrid = GridFields & {
  placement: Placement;
  gap?: Partial<Point>;
} & (
  | {emptyCells?: readonly CellCoordinate[]; filledCells?: never}
  | {filledCells?: readonly CellCoordinate[]; emptyCells?: never}
);

export interface ConnectionLink {
  source: string;
  target: string;
}

export interface StoredConnection extends StructureIdentity {
  kind: 'connection';
  links: readonly ConnectionLink[];
  /** Service data, such as display: 'string' for a string circuit. */
  attributes?: Record<string, unknown>;
}

export interface StoredHierarchy extends ConnectionLink, StructureIdentity {
  kind: 'hierarchy';
}

export interface StoredPolyline extends StructureIdentity {
  kind: 'polyline';
  points: readonly Coordinate[];
}

export type StoredStructure = StoredObject | StoredGrid | StoredConnection | StoredHierarchy | StoredPolyline;

export interface StructureDocument {
  structure: readonly StoredStructure[];
  metadata?: Record<string, unknown>;
}

export type ObjectAppearance =
  | {kind: 'elements'; visible: boolean; interactive?: boolean; active?: boolean; elements: ElementDefinition<string>[]}
  | {kind: 'grid'; visible: boolean; interactive: boolean}
  | {kind: 'line'; visible: boolean; style: LineStyle<string>}
  | {kind: 'polyline'; visible: boolean; style: LineStyle<string>};

export type ReaderAppearance =
  | (Extract<ObjectAppearance, {kind: 'elements'}> & {
      interactive: boolean;
      /** Cell visibility before the group visibility mask. Only present for cells. */
      active?: boolean;
    })
  | Exclude<ObjectAppearance, {kind: 'elements'}>;

export interface Reader {
  readonly fragments: import('./fragment.mjs').Fragments;
  readonly structure: StructureQueries;
  readonly appearance: {get(id: string): ReaderAppearance | undefined};
  readonly objects: {
    get(id: string): {structure: Structure; appearance: ReaderAppearance | undefined} | undefined;
  };
}

/** Structure is admitted immediately. Keep the input immutable for the lifetime of the reader. */
export function createReader(document: StructureDocument & {appearance?: StoredAppearance}): Reader;

export type ResolvedPlacement = Placement & {angle: number};

export type ObjectStructure = ObjectFields & (
  | {placement: ResolvedPlacement; bounds?: Partial<Bounds>}
  | {placement: null; bounds?: Partial<Bounds>}
);

export interface CellStructure extends StructureIdentity {
  kind: 'cell';
  gridId: string;
  row: number;
  column: number;
  placement: ResolvedPlacement;
  bounds: Bounds;
}

export interface GridStructure extends GridFields {
  placement: ResolvedPlacement;
  gap: Point;
}

export interface ConnectionStructure extends StoredConnection {
  links: ConnectionLink[];
}

export type Structure = ObjectStructure | CellStructure | GridStructure | ConnectionStructure | StoredHierarchy | StoredPolyline;

export interface StructureQueries {
  get(id: string): Structure | undefined;
  cellsOf(gridId: string): string[];
  connectionsOf(id: string): string[];
  serialMembersOf(connectionId: string): string[] | null | undefined;
  parentOf(id: string): string | undefined;
  childrenOf(id: string): string[];
}
