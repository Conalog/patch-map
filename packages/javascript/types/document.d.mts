import type {Bounds, CellCoordinate, Placement, StructureDocument} from './headless.mjs';

export interface ObjectPatch {
  elements?: readonly ElementPatch[];
  /** Overrides the authored animation policy for height changes in this patch. */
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

export interface RectangleElement<Color extends StoredColor = StoredColor> extends ElementFields {
  kind: 'rect';
  /** Animate changes to frame.heightFraction by default. Defaults to true. */
  animate?: boolean;
  fill?: Color;
  border?: {width?: number; color?: Color};
  radius?: number;
  tint?: string | number;
}

export interface ImageElement<Color extends StoredColor = StoredColor> extends ElementFields {
  kind: 'image';
  /** Animate changes to frame.heightFraction by default. Defaults to true. */
  animate?: boolean;
  /** Registered asset name or direct image URL. */
  asset: string;
  /** Hex RGB, RGB integer, or a stored palette reference. Defaults to white. */
  tint?: `#${string}` | number | Extract<Color, {token: string}>;
}

export type TextSize = number | {min: number; max: number} | 'contain';
export type TextWrap = 'none' | 'word' | 'char';
export type TextOverflow = 'clip' | 'ellipsis';

export interface TextElement<Color extends StoredColor = StoredColor> extends ElementFields<FrameSize | 'auto'> {
  kind: 'text';
  text?: string;
  fill?: Color;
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
  /** Rectangles and images. Use null to restore the authored tint. */
  tint?: string | number | null;
  asset?: string | null;
  text?: string | null;
  font?: {size?: number | 'contain' | {min?: number | null; max?: number | null} | null} | null;
  wrap?: TextWrap | null;
  overflow?: TextOverflow | null;
  fitAlign?: FrameAlignment | null;
}

export type ElementDefinition<Color extends StoredColor = StoredColor> =
  RectangleElement<Color> | TextElement<Color> | ImageElement<Color>;

type DefinitionElement = RectangleElement | TextElement | (Omit<ImageElement, 'asset'> & {asset?: string});

export interface ObjectDefinition {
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
  children: readonly (ObjectPresentation & {ref: string; visible?: boolean; interactive?: boolean})[];
}

type LineReference = {
  definition: string;
  overrides?: Partial<Omit<LineDefinition, 'kind'>>;
  color?: never; width?: never; cap?: never; join?: never; alpha?: never;
};

/** Line presentation for a structural connection or polyline. */
type LineSceneEntry = {ref: string; visible?: boolean} & (
  | LineReference & {kind?: never}
  | LineDefinition & {definition?: never; overrides?: never}
);

export type SceneEntry = ObjectSceneEntry | GridChildrenEntry | LineSceneEntry;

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
  definitions?: Record<string, ObjectDefinition | LineDefinition>;
  layoutView?: LayoutView;
  treeView?: TreeView;
}

export interface StoredDocument extends StructureDocument {
  appearance: StoredAppearance;
}
