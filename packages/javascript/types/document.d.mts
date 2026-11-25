import type {Bounds, CellCoordinate, Coordinate, Placement, StructureDocument} from './headless.mjs';

export interface ObjectPatch {
  elements?: readonly ElementPatch[];
  animate?: boolean;
  visible?: boolean;
  placement?: {x?: number; y?: number; angle?: number};
  bounds?: Bounds;
}

export interface ObjectUpdate extends ObjectPatch {
  objectId: string;
}

export type FrameAlignment =
  | 'center' | 'top' | 'bottom' | 'left' | 'right'
  | 'left-top' | 'right-top' | 'left-bottom' | 'right-bottom';

export interface InsetSides {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export interface Inset extends InsetSides {
  /** Left and right inset. An explicit side takes precedence. */
  x?: number;
  /** Top and bottom inset. An explicit side takes precedence. */
  y?: number;
}

export type FrameSize = number | `${number}%`;

export interface ElementFrame<Size extends FrameSize | 'auto' = FrameSize> {
  x?: number;
  y?: number;
  width?: Size;
  height?: Size;
  heightFraction?: number;
  inset?: number | Inset;
  anchor?: FrameAlignment | 'none';
}

interface ElementFields<Size extends FrameSize | 'auto' = FrameSize> {
  id: string;
  frame?: ElementFrame<Size>;
  visible?: boolean;
  orientation?: 'follow' | 'readable';
  extendHitArea?: boolean;
  alpha?: number;
}

export interface RectangleElement extends ElementFields {
  kind: 'rect';
  fill?: string;
  border?: {width?: number; color?: string};
  radius?: number;
  tint?: string | number;
}

export interface ImageElement extends ElementFields {
  kind: 'image';
  /** Registered asset name, built-in reference, or direct image URL. */
  asset: string;
}

export type TextSize = number | {min: number; max: number} | 'contain';
export type TextWrap = 'none' | 'word' | 'char';
export type TextOverflow = 'clip' | 'ellipsis';

export interface TextElement extends ElementFields<FrameSize | 'auto'> {
  kind: 'text';
  text?: string;
  fill?: string;
  font?: {size?: TextSize};
  wrap?: TextWrap;
  overflow?: TextOverflow;
  fitAlign?: FrameAlignment;
}

export interface ElementPatch {
  id: string;
  frame?: ({ [K in keyof Omit<ElementFrame<FrameSize | 'auto'>, 'inset'>]?: ElementFrame<FrameSize | 'auto'>[K] | null } & {
    inset?: number | {[K in keyof Inset]?: number | null} | null;
  }) | null;
  visible?: boolean | null;
  orientation?: 'follow' | 'readable' | null;
  extendHitArea?: boolean | null;
  alpha?: number | null;
  fill?: string | null;
  border?: {width?: number | null; color?: string | null} | null;
  radius?: number | null;
  /** Rectangle elements only. */
  tint?: string | number | null;
  asset?: string | null;
  text?: string | null;
  font?: {size?: number | 'contain' | {min?: number | null; max?: number | null} | null} | null;
  wrap?: TextWrap | null;
  overflow?: TextOverflow | null;
  fitAlign?: FrameAlignment | null;
}

export type ElementDefinition = RectangleElement | TextElement | ImageElement;

type DefinitionElement = RectangleElement | TextElement | (Omit<ImageElement, 'asset'> & {asset?: string});

export interface ObjectDefinition {
  kind?: 'object';
  /** Shared image layout may leave asset to each bound override. */
  elements: readonly DefinitionElement[];
  visible?: boolean;
  selectable?: boolean;
}

export interface LineStyle {
  color?: string;
  width?: number;
  cap?: 'butt' | 'round' | 'square';
  join?: 'round' | 'miter' | 'bevel';
  alpha?: number;
}

export interface LineDefinition extends LineStyle {
  kind: 'line';
  visible?: boolean;
}

type ElementOverride<T extends ElementDefinition = ElementDefinition> = T extends ElementDefinition
  ? Pick<T, 'id'> & Partial<Omit<T, 'id' | 'kind' | 'border' | 'font'>> & (
    T extends RectangleElement ? {border?: Partial<NonNullable<T['border']>>}
      : T extends TextElement ? {font?: {size?: number | 'contain' | {min?: number; max?: number}}}
      : object
  ) : never;

export interface ObjectOverrides extends Omit<Partial<ObjectDefinition>, 'elements' | 'kind'> {
  elements?: readonly ElementOverride[];
}

type ObjectPresentation =
  | {definition: string; elements?: never; overrides?: ObjectOverrides}
  | {elements: readonly ElementDefinition[]; definition?: never; overrides?: never};

type ObjectBinding = (ObjectPresentation | {
  definition?: never; elements?: never; overrides?: ObjectOverrides;
}) & {visible?: boolean; selectable?: boolean};

type ObjectSceneEntry = ObjectPresentation & {
  ref: string;
  visible?: boolean;
  selectable?: boolean;
  cellOverrides?: readonly (ObjectBinding & {cell: CellCoordinate})[];
};

interface GridChildrenEntry {
  ref: string;
  visible?: boolean;
  children: readonly (ObjectPresentation & {ref: string; visible?: boolean; selectable?: boolean})[];
}

type LineReference = {
  definition: string;
  overrides?: Partial<Omit<LineDefinition, 'kind'>>;
  color?: never; width?: never; cap?: never; join?: never; alpha?: never;
};

type ConnectionEntry = {ref: string; visible?: boolean} & (
  | LineReference & {kind?: never}
  | LineDefinition & {definition?: never; overrides?: never}
);

export type PolylineEntry = {
  id: string;
  kind: 'polyline';
  points: readonly Coordinate[];
  visible?: boolean;
} & (LineReference | LineStyle & {definition?: never; overrides?: never});

/** Object presentations reference structure; only coordinate polylines are standalone. */
export type SceneEntry = ObjectSceneEntry | GridChildrenEntry | ConnectionEntry | PolylineEntry;

export interface LayoutView {
  scene: readonly SceneEntry[];
}

export interface TreeView {
  direction?: 'left-to-right' | 'top-to-bottom';
  roots?: readonly string[];
  defaultNode: ObjectPresentation & {size: Bounds; visible?: boolean; selectable?: boolean};
  nodes?: readonly (ObjectBinding & {ref: string; size?: Partial<Bounds>})[];
}

export interface StoredAppearance {
  assets?: Record<string, {source: string}>;
  definitions?: Record<string, ObjectDefinition | LineDefinition>;
  layoutView?: LayoutView;
  treeView?: TreeView;
}

export interface StoredDocument extends StructureDocument {
  appearance: StoredAppearance;
}
