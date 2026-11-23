import type {
  ElementFrame, FrameAlignment, FrameSize, InputValue, InsetSides, ObjectDefinition,
  SceneEntry, StoredAppearance, StoredDocument, TextElement, TextOverflow, TextSize, TextWrap,
} from './document.mjs';
import type {Bounds, ConnectionLink, Point, StoredStructure} from './headless.mjs';

type BlueprintColor = string | number;
type BlueprintDimension = number | string | {unit: string; value: number};
type BlueprintSize = BlueprintDimension | {width?: BlueprintDimension; height?: BlueprintDimension};
type BlueprintSpacing = number | (InsetSides & Partial<Point>);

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
  links?: readonly ConnectionLink[];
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

export interface ConversionLoss {
  id: string;
  field: string;
  reason: string;
}

export interface ComponentStyle extends Pick<TextElement, 'fitAlign'> {
  font?: {size: TextSize};
  wrap?: TextWrap;
  overflow?: TextOverflow;
  bounds?: Partial<Bounds>;
  inset?: BlueprintSpacing;
  frame?: ElementFrame<FrameSize | 'auto'>;
  imageVariants?: readonly {
    source: string | BlueprintImageSource;
    tint?: BlueprintColor;
    frame?: ElementFrame;
  }[];
  losses?: readonly Omit<ConversionLoss, 'id'>[];
}

export interface ConvertOptions {
  resolveColor?: (value: unknown) => BlueprintColor;
  resolveImage?: (key: string) => string | null | undefined;
  lineColor?: BlueprintColor;
  componentStyle?: (item: BlueprintItem, component: BlueprintComponent) => ComponentStyle | null | undefined;
}

export interface ComponentBinding extends BlueprintComponent {
  id: string;
  inputKeys: Partial<Record<
    'visible' | 'fill' | 'heightFraction' | 'text' | 'fontSize' | 'wrap' | 'overflow' | 'asset' | 'tint',
    string
  >>;
  frameWidth: number;
  frameHeight: number;
  contentWidth: number;
  contentHeight: number;
  variants: Record<string, {visibleKey: string; asset: string}>;
  imageVisibleKey?: string;
  textWrap?: TextWrap;
}

export interface BlueprintTarget extends BlueprintRecord {
  parentId: string | null;
  gridIndex?: {row: number; col: number};
  display: unknown;
  componentBindings: ComponentBinding[];
}

export interface ConvertedDocument extends StoredDocument {
  structure: StoredStructure[];
  appearance: StoredAppearance & {
    assets: Record<string, {source: string}>;
    definitions: Record<string, ObjectDefinition>;
    layoutView: {scene: SceneEntry[]};
  };
}

export interface ConversionResult {
  document: ConvertedDocument;
  initialInputs: {objectIds: string[]; inputs: Record<string, InputValue>}[];
  losses: ConversionLoss[];
  targets: Map<string, BlueprintTarget>;
  resolveColor(value: unknown): string;
  /** Returns a built-in, shared asset name, or inline URL used by the converted document. */
  resolveAsset(source: BlueprintComponent['source'] | null): string | null;
  resolveImageSource(source: BlueprintComponent['source'] | null): string | null;
}

/** Validates legacy data at the import boundary. Use BlueprintInput to check authored examples. */
export function convertBlueprint(data: unknown, options?: ConvertOptions): ConversionResult;
