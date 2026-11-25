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
  schemaVersion: 1;
  structure: readonly StoredStructure[];
  metadata?: Record<string, unknown>;
}

/** The structure reader ignores appearance when given a complete document. */
export function createStructure(document: StructureDocument & {appearance?: unknown}): StructureQueries;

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
