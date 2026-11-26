import type {
  ColorPalette, ElementFrame, FrameAlignment, FrameSize, Inset, ObjectDefinition, LineDefinition,
  SceneEntry, StoredAppearance, StoredDocument, TextElement, TextOverflow, TextSize, TextWrap,
} from './document.mjs';
import type {Bounds, Coordinate, StoredStructure} from './headless.mjs';

type BlueprintColor = string | number;
type BlueprintDimension = number | string | {unit: string; value: number};
type BlueprintSize = BlueprintDimension | {width?: BlueprintDimension; height?: BlueprintDimension};
type BlueprintSpacing = number | Inset;
type BlueprintEndpoint = string | {id: string};

export interface BlueprintImageSource {
  src: string;
}

export interface BlueprintAttributes {
  x?: number | null;
  y?: number | null;
  angle?: number;
  rotation?: number;
  /** Legacy input inspected for conversion diagnostics. */
  scaleX?: number;
  scaleY?: number;
  alpha?: number;
  zIndex?: number;
  display?: unknown;
  metadata?: {parent?: string; [key: string]: unknown};
  [key: string]: unknown;
}

export interface BlueprintComponent {
  id?: string;
  type: string;
  attrs?: BlueprintAttributes;
  show?: boolean;
  size?: BlueprintSize;
  placement?: FrameAlignment | 'none';
  margin?: BlueprintSpacing;
  source?: string | {src?: string; [key: string]: unknown};
  text?: unknown;
  style?: Record<string, unknown>;
  tint?: BlueprintColor;
  [key: string]: unknown;
}

interface BlueprintItem {
  id?: string;
  type?: string;
  attrs?: BlueprintAttributes;
  show?: boolean;
  label?: string;
  size?: BlueprintSize;
  padding?: BlueprintSpacing;
  components?: readonly BlueprintComponent[];
  children?: readonly BlueprintEntry[];
  item?: BlueprintItem;
  cells?: readonly (readonly unknown[])[];
  links?: readonly {source: BlueprintEndpoint; target: BlueprintEndpoint}[];
  /** Local coordinate path when type is 'polyline'. */
  points?: readonly Coordinate[];
  [key: string]: unknown;
}

export interface BlueprintRecord extends BlueprintItem {
  id: string;
  type: string;
}

type BlueprintEntry = BlueprintRecord | {props: BlueprintRecord; [key: string]: unknown};
type BlueprintChildren = {children: readonly BlueprintEntry[]};
export type BlueprintInput =
  | readonly BlueprintEntry[]
  | BlueprintChildren
  | {data: readonly BlueprintEntry[] | BlueprintChildren};

export interface ComponentStyle extends Pick<TextElement, 'fitAlign'> {
  /** Explicit ID of the element authored by this component. */
  elementId?: string;
  font?: {size: TextSize};
  wrap?: TextWrap;
  overflow?: TextOverflow;
  bounds?: Partial<Bounds>;
  inset?: BlueprintSpacing;
  frame?: ElementFrame<FrameSize | 'auto'>;
  imageVariants?: readonly {
    source: string | BlueprintImageSource;
    frame?: ElementFrame;
    elementId?: string;
  }[];
}

export interface ConvertOptions {
  /** Default colors for the token paths used in the converted document. */
  palette?: ColorPalette;
  /** Maps legacy color names to token paths in the import palette. */
  colorAliases?: Readonly<Record<string, string>>;
  resolveColor?: (value: unknown) => BlueprintColor;
  resolveImage?: (key: string) => string | null | undefined;
  lineColor?: BlueprintColor;
  componentStyle?: (item: BlueprintItem, component: BlueprintComponent, index: number) => ComponentStyle | null | undefined;
}

export interface ConvertedDocument extends StoredDocument {
  structure: StoredStructure[];
  appearance: StoredAppearance & {
    assets: Record<string, {source: string}>;
    definitions: Record<string, ObjectDefinition | LineDefinition>;
    layoutView: {scene: SceneEntry[]};
  };
}

/** Validates legacy data at the import boundary. Use BlueprintInput to check authored examples. */
export function convertBlueprint(data: unknown, options?: ConvertOptions): ConvertedDocument;
