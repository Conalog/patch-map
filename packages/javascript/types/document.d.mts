import type {Bounds, CellCoordinate, Coordinate, Placement, StructureDocument} from './headless.mjs';

export interface InputBinding {
  input: string;
}

export type BoundValue<T> = T | InputBinding;
type BoundStyle<T> = T | (InputBinding & {fallback?: T});
export type InputValue = number | string | boolean;

export interface ObjectPatch {
  inputs?: Record<string, InputValue | null>;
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

export type FrameSize = number | `${number}%`;

export interface ElementFrame<Size extends FrameSize | 'auto' = FrameSize> {
  x?: number;
  y?: number;
  width?: Size;
  height?: Size;
  heightFraction?: BoundValue<number>;
  inset?: number | InsetSides;
  anchor?: FrameAlignment | 'none';
}

interface ElementFields<Size extends FrameSize | 'auto' = FrameSize> {
  id: string;
  frame?: ElementFrame<Size>;
  visible?: BoundValue<boolean>;
  orientation?: 'follow' | 'readable';
  extendHitArea?: boolean;
  alpha?: BoundValue<number>;
}

export interface RectangleElement extends ElementFields {
  kind: 'rect';
  fill?: BoundValue<string>;
  border?: {width: number; color: string};
  radius?: number;
  tint?: string | number;
}

export interface ImageElement extends ElementFields {
  kind: 'image';
  /** Registered asset name, built-in reference, or direct image URL. */
  asset: BoundStyle<string>;
  tint?: BoundStyle<string | number>;
}

export type TextSize = number | {min: number; max: number} | 'contain';
export type TextWrap = 'none' | 'word' | 'char';
export type TextOverflow = 'clip' | 'ellipsis';

export interface TextElement extends ElementFields<FrameSize | 'auto'> {
  kind: 'text';
  text?: BoundValue<string>;
  fill?: BoundValue<string>;
  font?: {size: BoundStyle<TextSize>};
  wrap?: BoundStyle<TextWrap>;
  overflow?: BoundStyle<TextOverflow>;
  fitAlign?: FrameAlignment;
}

export type ElementDefinition = RectangleElement | TextElement | ImageElement;

export interface ObjectDefinition {
  kind?: 'object';
  elements: readonly ElementDefinition[];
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
  ? Pick<T, 'id'> & Partial<Omit<T, 'id' | 'border' | 'font'>> & (
    T extends RectangleElement ? {border?: Partial<NonNullable<T['border']>>}
      : T extends TextElement ? {font?: {size?: BoundStyle<number | 'contain' | {min?: number; max?: number}>}}
      : object
  ) : never;

export interface ObjectOverrides extends Omit<Partial<ObjectDefinition>, 'elements'> {
  elements?: readonly ElementOverride[];
}

interface ObjectBinding {
  definition?: string | ObjectDefinition;
  overrides?: ObjectOverrides;
  visible?: boolean;
  selectable?: boolean;
}

interface ObjectSceneEntry extends ObjectBinding {
  ref: string;
  definition: string | ObjectDefinition;
  cellOverrides?: readonly (ObjectBinding & {cell: CellCoordinate})[];
}

interface GridChildrenEntry {
  ref: string;
  visible?: boolean;
  children: readonly (ObjectBinding & {ref: string; definition: string | ObjectDefinition})[];
}

interface LineBinding {
  definition?: string | LineDefinition;
  overrides?: Partial<LineDefinition>;
  visible?: boolean;
}

interface ConnectionEntry extends LineBinding {
  ref: string;
  definition: string | LineDefinition;
}

export interface PolylineEntry extends LineBinding, LineStyle {
  id: string;
  kind: 'polyline';
  points: readonly Coordinate[];
}

interface DecorationBinding {
  id: string;
  placement: Placement;
  visible?: boolean;
}

export type SceneDecoration = DecorationBinding & (
  | {bounds?: Partial<Bounds>; definition: string | ObjectDefinition; overrides?: ObjectOverrides}
  | {bounds: Bounds} & (Omit<RectangleElement, 'id' | 'visible'> | Omit<ImageElement, 'id' | 'visible'>)
  | {bounds?: Partial<Bounds>} & Omit<TextElement, 'id' | 'visible'>
);

export type SceneEntry = ObjectSceneEntry | GridChildrenEntry | ConnectionEntry | PolylineEntry | SceneDecoration;

export interface LayoutView {
  scene: readonly SceneEntry[];
}

export interface TreeView {
  direction?: 'left-to-right' | 'top-to-bottom';
  roots?: readonly string[];
  defaultNode: ObjectBinding & {definition: string | ObjectDefinition; size: Bounds};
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
