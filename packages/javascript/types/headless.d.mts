import type {
  ElementDefinition, FrameAlignment, LineStyle, PointBox, PolygonDefinition, StoredAppearance,
} from './document.mjs';

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  width: number;
  height: number;
}

export type Coordinate = readonly [x: number, y: number];
export type CellCoordinate = readonly [row: number, column: number];
export type LngLat = readonly [longitude: number, latitude: number];
export interface Georeference {
  origin?: LngLat;
  /** Clockwise degrees from true north to local up. */
  bearing: number;
}

export interface Layout extends Point, Partial<Bounds> {
  angle: number;
  /** Only present for Point geometry. */
  anchor?: FrameAlignment;
}

export interface PointGeometry extends Point {
  kind: 'point';
}
export interface RectGeometry extends Point, Bounds {
  kind: 'rect';
  angle?: number;
}
export interface PathGeometry {
  kind: 'path';
  points: readonly Coordinate[];
}
export interface PolygonGeometry {
  kind: 'polygon';
  /** Closed exterior first, then closed interior rings. */
  rings: readonly (readonly Coordinate[])[];
}
export interface GridGeometry extends Point {
  angle?: number;
  cellBounds: Bounds;
  gap: Point;
}
export type Geometry = PointGeometry | RectGeometry | PathGeometry | PolygonGeometry;

interface StructureIdentity {
  id: string;
  /** Human-readable name, independent of appearance text. */
  label?: string;
}

export interface StoredEntity extends StructureIdentity {
  kind: 'entity';
  geometry: Geometry | null;
  attributes?: Record<string, unknown>;
}

export interface StoredAnnotation extends StructureIdentity {
  kind: 'annotation';
  geometry: Geometry;
  attributes?: never;
}

export type StoredGrid = StructureIdentity & {
  kind: 'grid';
  rows: number;
  columns: number;
  geometry: GridGeometry;
  attributes?: Record<string, unknown>;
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
  attributes?: Record<string, unknown>;
}

export interface StoredHierarchy extends ConnectionLink, StructureIdentity {
  kind: 'hierarchy';
}

export type StoredStructure = StoredEntity | StoredAnnotation | StoredGrid | StoredConnection | StoredHierarchy;

export interface StructureDocument {
  structure: readonly StoredStructure[];
  georeference?: Georeference | null;
  metadata?: Record<string, unknown>;
}

export type ObjectAppearance =
  | {kind: 'elements'; box?: PointBox; visible: boolean; interactive?: boolean; active?: boolean; elements: ElementDefinition<string>[]}
  | {kind: 'grid'; visible: boolean; interactive: boolean}
  | {kind: 'line'; visible: boolean; style: LineStyle<string>}
  | {kind: 'polygon'; visible: boolean; interactive: boolean; style: Omit<PolygonDefinition, 'kind' | 'visible' | 'interactive'>};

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
  readonly spatial: Spatial;
  readonly appearance: {get(id: string): ReaderAppearance | undefined};
  readonly objects: {
    get(id: string): {structure: Structure; appearance: ReaderAppearance | undefined; layout?: Layout} | undefined;
  };
}

/** Structure is admitted immediately. Keep the input immutable for the lifetime of the reader. */
export function createReader(document: StructureDocument & {appearance?: StoredAppearance}): Reader;

export interface CellStructure extends StructureIdentity {
  kind: 'cell';
  gridId: string;
  row: number;
  column: number;
  geometry: RectGeometry;
}

export type Structure = StoredStructure | CellStructure;

export interface StructureQueries {
  get(id: string): Structure | undefined;
  cellsOf(gridId: string): string[];
  connectionsOf(id: string): string[];
  serialMembersOf(connectionId: string): string[] | null | undefined;
  parentOf(id: string): string | undefined;
  childrenOf(id: string): string[];
}

export type GeographicGeometry =
  | {type: 'Point'; coordinates: [number, number]}
  | {type: 'LineString'; coordinates: [number, number][]}
  | {type: 'Polygon'; coordinates: [number, number][][]};

export interface GeographicFeature {
  type: 'Feature';
  id: string;
  geometry: GeographicGeometry;
  properties: {
    label?: string;
    attributes?: Record<string, unknown>;
    gridId?: string;
    row?: number;
    column?: number;
    appearance?: import('./document.mjs').FeatureAppearance;
  };
}

export interface GeographicCollection {
  type: 'FeatureCollection';
  features: GeographicFeature[];
  appearance?: Pick<StoredAppearance, 'assets' | 'definitions' | 'palette'>;
}

export interface Spatial {
  getGeoreference(): Georeference | null;
  /** Local physical extents in metres, independent of artwork. */
  getBounds(id: string): (Point & Bounds) | undefined;
  toLngLat(point: Point): [longitude: number, latitude: number];
  fromLngLat(position: LngLat): Point;
  /** Exports the committed source only. Requires a registered drawing. */
  toGeoJSON(options?: {includeAppearance?: boolean}): GeographicCollection;
}
