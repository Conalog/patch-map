import type {Bounds, CellCoordinate, Layout, StructureDocument} from './headless.mjs';

export interface ObjectPatch {
  elements?: ElementChanges;
  /** Color of a connection or path in the layout view. Null restores its authored color. */
  style?: {color: StoredColor | null};
  /** Overrides the authored animation policy for height changes in this patch. */
  animate?: boolean;
  visible?: boolean;
  layout?: Partial<Layout>;
}

export interface ObjectUpdate extends ObjectPatch {
  objectId: string;
}

/** Operations on the visual elements owned by an object. */
export interface ElementChanges {
  /** Append new inline definitions above the owner's existing elements. */
  add?: readonly ElementDefinition[];
  /** Patch existing elements by their local IDs. */
  update?: readonly ElementPatch[];
  /** Remove local element IDs. Removing an absent ID succeeds. */
  remove?: readonly string[];
  /** Reorder elements within this object after the row's other element operations. */
  move?: readonly ElementMove[];
}

/** Place an element immediately before or after another element in draw order. */
export type ElementMove = {id: string} & (
  | {before: string; after?: never}
  | {after: string; before?: never}
);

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
export type StoredColor = string | {token: string};
/** Nested color groups with opaque #RRGGBB leaves. Token references join keys with dots. */
export interface ColorPalette {
  readonly [name: string]: string | ColorPalette;
}

export interface ElementFrame<Size extends FrameSize | 'auto' = FrameSize> {
  x?: number;
  y?: number;
  width?: Size;
  height?: Size;
  inset?: number | Inset;
  anchor?: FrameAlignment | 'none';
}

interface ElementFields<Size extends FrameSize | 'auto' = FrameSize> {
  id: string;
  frame?: ElementFrame<Size>;
  visible?: boolean;
  orientation?: 'follow' | 'readable';
  /** Adds the visible element's frame to its owner's hit area. Defaults to false. */
  extendHitArea?: boolean;
  alpha?: number;
}

/** A common radius or four unscaled distances in the rectangle's local frame. */
export type RectangleRadius = number | {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
};

export interface RectangleElement<Color extends StoredColor = StoredColor> extends ElementFields {
  kind: 'rect';
  /** Displayed fraction of the authored height, from zero through one. */
  heightFraction?: number;
  /** Animate changes to heightFraction by default. Defaults to true. */
  animate?: boolean;
  fill?: Color;
  border?: {width?: number; color?: Color; align?: 'inside' | 'center'};
  radius?: RectangleRadius;
}

export interface ImageElement<Color extends StoredColor = StoredColor> extends ElementFields {
  kind: 'image';
  /** Registered asset name or direct image URL. */
  asset: string;
  /** Hex RGB, RGB integer, or a stored palette reference. Defaults to white. */
  tint?: `#${string}` | number | Extract<Color, {token: string}>;
}

export type TextSize = number | {min: number; max: number};
export type TextWeight = 300 | 400 | 500 | 600 | 700;
export type TextWrap = 'none' | 'word';
export type TextOverflow = 'clip' | 'ellipsis';

export interface TextElement<Color extends StoredColor = StoredColor> extends ElementFields<FrameSize | 'auto'> {
  kind: 'text';
  text?: string;
  fill?: Color;
  /** Defaults to 0.35 metres at weight 400. */
  font?: {size?: TextSize; weight?: TextWeight};
  /** Positive baseline-to-baseline distance in drawing units. Defaults to 1.25 times the fitted font size. */
  lineHeight?: number;
  /** Nonnegative extra space between characters in drawing units. Defaults to 0. */
  letterSpacing?: number;
  wrap?: TextWrap;
  overflow?: TextOverflow;
  align?: FrameAlignment;
}

export interface ElementPatch {
  id: string;
  frame?: ({ [K in keyof Omit<ElementFrame<FrameSize | 'auto'>, 'inset'>]?: ElementFrame<FrameSize | 'auto'>[K] | null } & {
    inset?: number | {[K in keyof Inset]?: number | null} | null;
  }) | null;
  /** Only accepted when the element ID refers to a rectangle. */
  heightFraction?: number | null;
  visible?: boolean | null;
  orientation?: 'follow' | 'readable' | null;
  extendHitArea?: boolean | null;
  alpha?: number | null;
  fill?: StoredColor | null;
  border?: {width?: number | null; color?: StoredColor | null; align?: 'inside' | 'center' | null} | null;
  radius?: RectangleRadius | null;
  /** Only accepted when the element ID refers to an image. Null restores the authored tint. */
  tint?: StoredColor | number | null;
  asset?: string | null;
  text?: string | null;
  font?: {size?: number | {min?: number | null; max?: number | null} | null; weight?: TextWeight | null} | null;
  lineHeight?: number | null;
  letterSpacing?: number | null;
  wrap?: TextWrap | null;
  overflow?: TextOverflow | null;
  align?: FrameAlignment | null;
}

export type ElementDefinition<Color extends StoredColor = StoredColor> =
  RectangleElement<Color> | TextElement<Color> | ImageElement<Color>;

type DefinitionElement = RectangleElement | TextElement | (Omit<ImageElement, 'asset'> & {asset?: string});

export interface PointBox extends Partial<Bounds> {
  angle?: number;
  anchor?: FrameAlignment;
}

export interface ObjectDefinition {
  box?: PointBox;
  kind?: 'object';
  /** Shared image layout may leave asset to each bound override. */
  elements: readonly DefinitionElement[];
  visible?: boolean;
  interactive?: boolean;
}

export interface LineStyle<Color extends StoredColor = StoredColor> {
  color?: Color;
  width?: number;
  cap?: 'butt' | 'round' | 'square';
  join?: 'round' | 'miter' | 'bevel';
  alpha?: number;
}

export type PolygonDefinition = {
  kind: 'polygon';
  alpha?: number;
  visible?: boolean;
  interactive?: boolean;
} & (
  | {fill: StoredColor; border?: {width: number; color: StoredColor}}
  | {fill?: StoredColor; border: {width: number; color: StoredColor}}
);

export interface LineDefinition extends LineStyle {
  kind: 'line';
  visible?: boolean;
}

type ElementOverride<T extends ElementDefinition = ElementDefinition> = T extends ElementDefinition
  ? Pick<T, 'id'> & Partial<Omit<T, 'id' | 'kind' | 'border' | 'font'>> & (
    T extends RectangleElement ? {border?: Partial<NonNullable<T['border']>>}
      : T extends TextElement ? {font?: {size?: number | {min?: number; max?: number}; weight?: TextWeight}}
      : object
  ) : never;

export interface ObjectOverrides extends Omit<Partial<ObjectDefinition>, 'elements' | 'kind'> {
  elements?: readonly ElementOverride[];
}

type ObjectPresentation =
  | {definition: string; elements?: never; overrides?: ObjectOverrides; box?: never}
  | {elements: readonly ElementDefinition[]; box?: PointBox; definition?: never; overrides?: never};

type ObjectBinding = (ObjectPresentation | {
  definition?: never; elements?: never; overrides?: ObjectOverrides;
}) & {visible?: boolean; interactive?: boolean};

type ObjectSceneEntry = ObjectPresentation & {
  ref: string;
  visible?: boolean;
  interactive?: boolean;
  cellOverrides?: readonly (ObjectBinding & {cell: CellCoordinate})[];
};

interface GridChildrenEntry {
  ref: string;
  visible?: boolean;
  interactive?: boolean;
  children: readonly (ObjectPresentation & {ref: string; visible?: boolean; interactive?: boolean})[];
}

type LineReference = {
  definition: string;
  overrides?: Partial<Omit<LineDefinition, 'kind'>>;
  color?: never; width?: never; cap?: never; join?: never; alpha?: never;
};

/** Line presentation for a structural connection or path. */
type LineSceneEntry = {ref: string; visible?: boolean; interactive?: boolean; box?: never; elements?: never} & (
  | LineReference & {kind?: never}
  | LineDefinition & {definition?: never; overrides?: never}
);

type PolygonSceneEntry = {ref: string; visible?: boolean; interactive?: boolean; elements?: never; box?: never} & (
  | PolygonDefinition & {definition?: never; overrides?: never}
  | {kind?: never; definition: string; overrides?: Partial<Omit<PolygonDefinition, 'kind'>>}
);

export type SceneEntry = ObjectSceneEntry | GridChildrenEntry | LineSceneEntry | PolygonSceneEntry;

type Detached<T> = T extends unknown ? Omit<T, 'ref' | 'cellOverrides'> : never;
export type FeatureAppearance = Detached<ObjectSceneEntry | LineSceneEntry | PolygonSceneEntry>;

export interface LayoutView {
  scene: readonly SceneEntry[];
}

export interface TreeView {
  direction?: 'left-to-right' | 'top-to-bottom';
  roots?: readonly string[];
  defaultNode: ObjectPresentation & {size: Bounds; visible?: boolean; interactive?: boolean};
  nodes?: readonly (ObjectBinding & {ref: string; size?: Partial<Bounds>})[];
}

export interface StoredAppearance {
  palette?: ColorPalette;
  assets?: Record<string, {source: string}>;
  definitions?: Record<string, ObjectDefinition | LineDefinition | PolygonDefinition>;
  layoutView?: LayoutView;
  treeView?: TreeView;
}

export interface PatchMapData extends StructureDocument {
  appearance: StoredAppearance;
}
