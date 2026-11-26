import {shareVariantDefinitions, liftDefinitionAssets} from './conversion-definitions.mjs';
import {conversionAssetHint, registerConversionAssets} from './conversion-assets.mjs';
import {blueprintLabel} from './blueprint-label.mjs';
import {blueprintConnectionFields, blueprintLinks, isLegacySingletonString} from './blueprint-connection.mjs';
import {blueprintRectangleOpacity} from './blueprint-color.mjs';
import {readColorPalette, writeColorPalette} from './color-palette.mjs';
import {
  addConversionDecimals, compareConversionDecimals, conversionDecimalText, maxConversionDecimal, multiplyConversionDecimals,
  normalizedConversionAngle, roundConversionAngle, roundConversionNumber, roundConversionNumbers,
  roundConversionRatio,
} from './conversion-precision.mjs';
import chroma from 'chroma-js';
import {builtinImageAlias, isBuiltinImage} from './builtin-images.mjs';
import {BlueprintPercentage, blueprintFrame, blueprintRotation, normalizeBlueprintFrame} from './blueprint-frame.mjs';
import {blueprintText, blueprintTextColor} from './blueprint-text.mjs';
import {inverterWiringNodes} from './blueprint-wiring.mjs';
import {allocateHierarchyId} from './hierarchy-id.mjs';
import {isImageSource} from './image-source.mjs';
import {readPolylinePoints} from './structure.mjs';
const defaultBlueprintColors = new Map([
  ['primary.light', '#9EB3C3'],
  ['primary.base', '#0c73bf'],
  ['primary.dark', '#063559'],
  ['gray.base', '#D9D9D9'],
  ['gray.dark', '#71717A'],
  ['red.base', '#EF4444'],
  ['black', '#1A1A1A'],
  ['white', '#FFFFFF'],
]);
const defaultColorPaths = [...defaultBlueprintColors.keys()];
const pixiColorPaths = new Map([
  ['gray.light', 'primary.light'],
  ['primary.default', 'primary.base'],
  ['gray.default', 'gray.base'],
  ['primary.accent', 'red.base'],
]);
const SIDES = ['top', 'right', 'bottom', 'left'];
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const sourceKey = (source) => (typeof source === 'string' ? source : source?.src);
const order = (items) =>
  items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        (a.item.attrs?.zIndex ?? a.item.zIndex ?? 0) -
          (b.item.attrs?.zIndex ?? b.item.zIndex ?? 0) || a.index - b.index,
    )
    .map(({ item }) => item);

function fail(id, field, message) {
  throw new TypeError(`Blueprint ${id}.${field}: ${message}`);
}

function finite(value, id, field, minimum = -Infinity) {
  if (!Number.isFinite(value) || value < minimum) fail(id, field, 'invalid number');
  return value;
}

function spacing(value = 0) {
  if (typeof value === 'number') return Object.fromEntries(SIDES.map((side) => [side, value]));
  return Object.fromEntries(
    SIDES.map((side) => [
      side,
      value?.[side] ?? value?.[side === 'left' || side === 'right' ? 'x' : 'y'] ?? 0,
    ]),
  );
}

function size(value, fallback = 40) {
  if (plain(value) && !('unit' in value))
    return { width: value.width ?? fallback, height: value.height ?? fallback };
  return { width: value ?? fallback, height: value ?? fallback };
}

// Keep percentage sizes relative to the padded owner, including after a bounds update.
function dimension(value, id) {
  if (plain(value)) {
    if (value.unit === '%' && typeof value.value === 'number')
      return new BlueprintPercentage(finite(value.value, id, 'size', 0));
    value = value.unit === '%' ? `${value.value}%` : value.value;
  }
  if (typeof value === 'number') return finite(value, id, 'size', 0);
  if (typeof value === 'string' && /^\d+(?:\.\d+)?%$/.test(value)) return new BlueprintPercentage(value.slice(0, -1));
  if (typeof value === 'string' && /^\d+(?:\.\d+)?(?:px)?$/.test(value))
    return conversionDecimalText(value.replace(/px$/, ''));
  fail(id, 'size', 'unsupported dimension');
}

function contentSpan(size, start, end) {
  return maxConversionDecimal(0, addConversionDecimals(addConversionDecimals(size ?? 0, -start), -end));
}

function pixels(size, available) {
  if (!(size instanceof BlueprintPercentage)) return size;
  return multiplyConversionDecimals(multiplyConversionDecimals(available,.01),size.value);
}

function cssColor(value) {
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffff)
    return `#${value.toString(16).padStart(6, '0')}`;
  if (typeof value !== 'string' || !chroma.valid(value))
    throw new TypeError(`Invalid blueprint color: ${value}`);
  return value;
}

const isWhite = color => chroma(color).rgb(false).every(channel => channel === 255);

function compositeColor(fill, tint) {
  const a = chroma(fill).rgb(),
    b = chroma(tint).rgb();
  return chroma(a.map((channel, index) => (channel * b[index]) / 255)).hex();
}

function rotationAxes(angle) {
  switch (angle) {
    case 0: return [1, 0];
    case 90: return [0, 1];
    case -90: return [0, -1];
    case 180: case -180: return [-1, 0];
    default: {
      const radians = angle * Math.PI / 180;
      return [Math.cos(radians), Math.sin(radians)];
    }
  }
}

function composePlacement(parent, attrs = {}) {
  const [cosine, sine] = rotationAxes(normalizedConversionAngle(parent.angle));
  const x = attrs.x ?? 0, y = attrs.y ?? 0;
  return {
    x: addConversionDecimals(parent.x, x * cosine - y * sine),
    y: addConversionDecimals(parent.y, x * sine + y * cosine),
    angle: addConversionDecimals(parent.angle, Number(blueprintRotation(attrs))),
  };
}

function placement({x, y, angle: rotation}, id) {
  const angle = roundConversionAngle(rotation);
  const roundedX = roundConversionNumber(x), roundedY = roundConversionNumber(y);
  if (![roundedX, roundedY, angle].every(Number.isFinite)) fail(id, 'attrs', 'invalid transform');
  return { x: roundedX, y: roundedY, ...(angle !== 0 ? {angle} : {}) };
}

// Only complete authored elements pass here. Partial overrides must retain even
// default-valued fields because they can replace a non-default inherited value.
function omitElementDefaults(element) {
  if (element.visible === true) delete element.visible;
  if (element.alpha === 1) delete element.alpha;
  if (element.orientation === 'follow') delete element.orientation;
  if (element.radius === 0) delete element.radius;
  if (element.wrap === 'none') delete element.wrap;
  if (element.overflow === 'clip') delete element.overflow;
  if (element.fitAlign === 'center') delete element.fitAlign;
  const frame = element.frame;
  if (!frame) return;
  if (frame.x === 0) delete frame.x;
  if (frame.y === 0) delete frame.y;
  if (frame.anchor === 'center') delete frame.anchor;
  if (frame.inset === 0 || (plain(frame.inset) && Object.values(frame.inset).every(value => value === 0))) delete frame.inset;
  // Dimensions and heightFraction are authored geometry, not display defaults.
  if (!Object.keys(frame).length) delete element.frame;
}

/** Convert a legacy PatchMap blueprint once, before creating a v1 viewer. */
export function convertBlueprint(data, options = {}) {
  const root = Array.isArray(data) ? data : (data?.children ?? data?.data?.children ?? data?.data);
  if (!Array.isArray(root)) throw new TypeError('Expected legacy blueprint children');
  const colors = new Map(defaultBlueprintColors);
  for (const [path, value] of readColorPalette(options.palette, 'options.palette')) {
    if (pixiColorPaths.has(path) ||
        defaultColorPaths.some(name => name.startsWith(path + '.') || path.startsWith(name + '.')))
      throw new TypeError(`INVALID_PALETTE_KEY:options.palette.${path}`);
    colors.set(path, value);
  }
  const document = {
    schemaVersion: 1,
    structure: [],
    appearance: { assets: {}, definitions: {}, layoutView: { scene: [] }, palette: writeColorPalette(colors) },
  };
  const { appearance } = document;
  const authoredOrder = [], authoredParents = new Map(), cellIds = new Set();
  const ids = new Set(),
    objectIds = new Set(),
    relationRecords = [],
    sceneById = new Map();
  const imageReferences = new Map();
  const sharedDefinitions = new Map();
  const definitionHints = new Map();
  const inverterWiring = new Map();
  function colorToken(value) {
    return pixiColorPaths.get(value) ?? value;
  }
  function resolveColor(value, token = colorToken(value)) {
    return cssColor(colors.get(token) ?? (options.resolveColor ? options.resolveColor(value) : value));
  }
  function storedColor(value, token = colorToken(value)) {
    return colors.has(token) ? {token} : resolveColor(value, token);
  }
  function imageUrl(source) {
    const key = sourceKey(source);
    if (typeof key !== 'string') return null;
    const url = options.resolveImage?.(key) ?? builtinImageAlias(key) ?? key;
    return isBuiltinImage(url) || isImageSource(url) ? url : null;
  }
  function reserve(id) {
    if (typeof id !== 'string' || !id || ids.has(id)) fail(id, 'id', 'duplicate or invalid ID');
    ids.add(id);
  }
  function lineAppearance(item, shown, ownerAlpha) {
    const style = item.style ?? {};
    const lineAlpha = roundConversionNumber(multiplyConversionDecimals(ownerAlpha, Number(style.opacity ?? style.alpha ?? 1)));
    return {
      ref: item.id,
      ...(shown ? {} : {visible: false}),
      definition: {
        kind: 'line',
        color: storedColor(style.color ?? options.lineColor ?? 'primary.light'),
        width: style.width ?? 1,
        cap: style.cap ?? 'butt',
        join: style.join ?? 'miter',
        ...(lineAlpha !== 1 ? {alpha: lineAlpha} : {}),
      },
    };
  }
  function storeDefinition(elements, hint) {
    for (const element of elements) {
      Object.assign(element, roundConversionNumbers(element));
      omitElementDefaults(element);
      const fontSize = element.font?.size;
      if (element.kind === 'text' && (typeof fontSize === 'number' ? fontSize <= 0 :
        plain(fontSize) && Object.values(fontSize).some(value => value <= 0)))
        fail(element.id, 'font.size', 'font size rounds to zero at two decimal places');
    }
    // Conversion writes element and frame fields in a fixed order.
    const signature = JSON.stringify(elements);
    if (sharedDefinitions.has(signature)) {
      const name = sharedDefinitions.get(signature);
      definitionHints.get(name).add(hint);
      return name;
    }
    const name = `d${sharedDefinitions.size + 1}`;
    sharedDefinitions.set(signature, name);
    definitionHints.set(name, new Set([hint]));
    appearance.definitions[name] = { elements };
    return name;
  }
  function components(item, id, bounds, alpha, owner) {
    const elements = [],
      seen = new Set();
    const emittedIds = new Set();
    let explicitElements;
    const authored = item.components ?? [];
    const roleCounts = new Map();
    const padding = spacing(item.padding);
    const standaloneText = item.type === 'text';
    const naturalSize = standaloneText && item.size === undefined;
    for (const [index, component] of order(authored).entries()) {
      let componentId = component.id ?? component.type;
      if (seen.has(componentId))
        componentId = component.id ? componentId : `${component.type}:${index}`;
      if (seen.has(componentId)) fail(id, 'components', 'duplicate component ID');
      seen.add(componentId);
      const count = (roleCounts.get(component.type) ?? 0) + 1;
      roleCounts.set(component.type, count);
      const role = count === 1 ? component.type : `${component.type}${count}`;
      const margin = spacing(component.margin);
      const style = options.componentStyle?.(item, component, index) ?? {};
      const elementId = style.elementId ?? (item.type === 'image' ? 'image' : item.type === 'rect' ? 'rect' : role);
      const componentBounds = style.bounds ?? bounds;
      const inset = spacing(style.inset ?? (component.type === 'background' ? 0 : padding));
      const contentHeight = contentSpan(componentBounds.height,inset.top,inset.bottom);
      const sized = component.type === 'bar' || component.type === 'icon';
      const requested = size(sized ? component.size : undefined, '100%');
      const width = dimension(requested.width, id);
      const height = dimension(requested.height, id);
      const bar = component.type === 'bar';
      // Runtime bar inputs are fractions of this maximum. Keep a fixed authored bar
      // fixed on resize, and let a percentage-based maximum track the owner's height.
      let maxHeight = height;
      if (bar) maxHeight = height instanceof BlueprintPercentage
        ? new BlueprintPercentage(maxConversionDecimal(100,height.value))
        : maxConversionDecimal(contentHeight,height);
      const frame = normalizeBlueprintFrame(blueprintFrame(
        component.type, component.placement, inset, margin, component.attrs,
        naturalSize ? undefined : {width, height: maxHeight}, style.inset === undefined ? 0 : inset,
      ), style.frame);
      const imageSources = new Set();
      function addElement(element, explicitId) {
        if (explicitId !== undefined) {
          if (typeof explicitId !== 'string' || !explicitId || emittedIds.has(explicitId))
            fail(id, 'components', 'invalid or duplicate explicit element ID');
          emittedIds.add(explicitId);
          (explicitElements ??= new Set()).add(element);
        }
        elements.push(element);
      }
      const base = {
        frame,
        ...(item.contentOrientation === 'follow-item' || component.type === 'background'
          ? {}
          : { orientation: 'readable' }),
      };
      const componentAlpha = multiplyConversionDecimals(alpha,Number(component.attrs?.alpha ?? 1));
      if (!(compareConversionDecimals(componentAlpha,0) >= 0)) fail(id, 'alpha', 'invalid number');
      if (compareConversionDecimals(componentAlpha,1) > 0) fail(id, 'alpha', 'expected alpha at most 1');
      let imageIndex = 0;
      const addImage = (source, variant) => {
        const asset = imageUrl(source);
        const dynamic = component.type === 'icon' && !variant;
        if (!asset && !dynamic) return;
        if (asset) imageSources.add(sourceKey(source));
        imageIndex++;
        const visible = Boolean(asset) && !variant && component.show !== false;
        const imageAlpha = roundConversionNumber(componentAlpha);
        const explicitId = variant ? variant.elementId : style.elementId;
        addElement({
          id: explicitId ?? (variant ? `${elementId}-image${imageIndex}` : elementId),
          ...base,
          kind: 'image',
          asset: asset ?? 'builtin:object',
          ...(imageAlpha !== 1 ? {alpha: imageAlpha} : {}),
          frame: variant?.frame ? normalizeBlueprintFrame(frame, variant.frame) : frame,
          visible,
        }, explicitId);
        if (asset && !isBuiltinImage(asset)) {
          const hint = conversionAssetHint(owner,component,source);
          if (!imageReferences.has(asset)) imageReferences.set(asset, new Set());
          imageReferences.get(asset).add(hint);
        }
      };
      const source = component.source ?? {};
      if (
        component.type === 'icon' ||
        (component.type === 'background' && (typeof source === 'string' || source.src))
      ) {
        addImage(source);
      } else if (component.type === 'text') {
        const textStyle = component.style ?? {};
        const text = blueprintText(textStyle, style, naturalSize, false);
        const textAlpha = roundConversionNumber(multiplyConversionDecimals(componentAlpha,text.alpha));
        const fitAlign = style.fitAlign ?? (standaloneText ? 'left-top' :
          frame.anchor === 'none' ? 'left-top' : frame.anchor);
        const policy = text.policy;
        addElement({
          id: elementId,
          ...base,
          kind: 'text',
          visible: component.show !== false,
          text: String(component.text ?? ''),
          fill: storedColor(blueprintTextColor(component, standaloneText)),
          ...(textAlpha !== 1 ? {alpha: textAlpha} : {}),
          ...policy,
          ...(!standaloneText ? {
            font: {size: policy.font.size},
            wrap: policy.wrap,
            overflow: policy.overflow,
          } : {}),
          ...(style.fitAlign !== undefined || (fitAlign && fitAlign !== 'center') ? {fitAlign} : {}),
        }, style.elementId);
      } else if (['bar', 'background'].includes(component.type)) {
        const rawFill = source.fill ?? (component.type === 'bar' ? 'white' : 'transparent');
        const rawTint = component.tint ?? 0xffffff;
        const fillToken = colorToken(rawFill), tintToken = colorToken(rawTint);
        const fill = resolveColor(rawFill, fillToken);
        const tint = resolveColor(rawTint, tintToken);
        const {alpha:rectAlpha,translucent} = blueprintRectangleOpacity(componentAlpha,fill);
        const themedFill = colors.has(fillToken), themedTint = colors.has(tintToken);
        let color;
        if (!translucent) {
          // A white Pixi mask can still be neutral when it names the palette's white.
          if (themedTint && (!themedFill || fillToken === 'white') && isWhite(fill))
            color = {token:tintToken};
          else if (themedFill && (!themedTint || tintToken === 'white') && isWhite(tint))
            color = {token:fillToken};
        }
        const element = {
          id: elementId,
          ...base,
          kind: 'rect',
          visible: component.show !== false,
          ...(rectAlpha !== 1 ? {alpha: rectAlpha} : {}),
          fill: color ?? compositeColor(fill, tint),
          radius: typeof source.radius === 'number' ? source.radius : 0,
        };
        if (source.borderWidth > 0)
          element.border = {
            width: source.borderWidth,
            color: storedColor(source.borderColor ?? 'black'),
          };
        if (component.type === 'bar') {
          // Percentage fractions remain defined even when the owner starts with an empty content box.
          element.frame.heightFraction = height instanceof BlueprintPercentage
            ? roundConversionRatio(height.value,maxHeight.value)
            : roundConversionRatio(pixels(height,contentHeight),pixels(maxHeight,contentHeight));
        }
        addElement(element, style.elementId);
      }
      for (const variant of style.imageVariants ?? []) {
        if (variant.elementId !== undefined || !imageSources.has(sourceKey(variant.source))) addImage(variant.source, variant);
      }
    }
    for (const element of elements) {
      if (explicitElements?.has(element)) continue;
      const base = element.id;
      for (let suffix = 2; emittedIds.has(element.id); suffix++) element.id = `${base}-${suffix}`;
      emittedIds.add(element.id);
    }
    return elements;
  }
  function recordParent(id, attrs) {
    const parent = attrs?.metadata?.parent;
    if (typeof parent === 'string' && parent) authoredParents.set(id, {parent, display:attrs.display});
  }
  function visit(
    items,
    parentPlacement = {x: 0, y: 0, angle: 0},
    visible = true,
    alpha = 1,
  ) {
    for (const original of order(items)) {
      const item = original.props ? { ...original, ...original.props } : original;
      const id = item.id;
      reserve(id);
      authoredOrder.push(id);
      const transform = composePlacement(parentPlacement, item.attrs);
      const shown = visible && item.show !== false;
      const ownerAlpha = multiplyConversionDecimals(alpha,Number(item.attrs?.alpha ?? 1));
      if (['group', 'layer', 'canvas'].includes(item.type)) {
        visit(item.children ?? [], transform, shown, ownerAlpha);
        continue;
      }
      if (item.type === 'relations') {
        const {attributes, parent} = blueprintConnectionFields(item.attrs);
        relationRecords.push({item, shown, alpha: ownerAlpha, attributes, parent});
        continue;
      }
      if (item.type === 'polyline') {
        const [cosine, sine] = rotationAxes(normalizedConversionAngle(transform.angle));
        const points = readPolylinePoints(item.points).map(([x, y]) => {
          const worldX = roundConversionNumber(addConversionDecimals(transform.x, x * cosine - y * sine));
          const worldY = roundConversionNumber(addConversionDecimals(transform.y, x * sine + y * cosine));
          return [finite(worldX, id, 'points'), finite(worldY, id, 'points')];
        });
        document.structure.push({kind:'polyline', id, ...blueprintLabel(item), points});
        sceneById.set(id, lineAppearance(item, shown, ownerAlpha));
        continue;
      }
      const grid = item.type === 'grid';
      if (!grid && !['item', 'rect', 'text', 'image'].includes(item.type)) continue;
      recordParent(id, item.attrs);
      let template = grid ? (item.item ?? {}) : item;
      const naturalText = item.type === 'text' && item.size === undefined;
      const requestedBounds = size(template.size);
      const bounds = naturalText ? undefined : {
        width: finite(requestedBounds.width, id, 'size.width', Number.MIN_VALUE),
        height: finite(requestedBounds.height, id, 'size.height', Number.MIN_VALUE),
      };
      if (item.type !== 'item' && !grid)
        template = {
          ...item,
          padding: 0,
          contentOrientation: 'follow-item',
          components: [
            {
              ...item,
              // The owner placement already carries this primitive's transform and alpha.
              attrs: {},
              id: 'content',
              type: item.type === 'rect' ? 'background' : item.type === 'image' ? 'icon' : 'text',
              source:
                item.type === 'rect'
                  ? {
                      ...item,
                      type: 'rect',
                      borderWidth: item.stroke?.width ?? 0,
                      borderColor: item.stroke?.color ?? 'black',
                    }
                  : item.source,
              // Alpha primitives read style.fill and top-level overflow, unlike
              // item text components, which read tint and style.overflow.
              ...(item.type === 'text'
                ? {tint:undefined,style:{...item.style,overflow:item.overflow}} : {}),
            },
          ],
        };
      const componentOwnerAlpha = grid
        ? multiplyConversionDecimals(ownerAlpha, Number(template.attrs?.alpha ?? 1))
        : ownerAlpha;
      const elements = components(template, id, bounds ?? {}, componentOwnerAlpha, item);
      const display = item.attrs?.display ?? item.attrs?.metadata?.display;
      const hint = display === 'panelGroup' ? 'panel' : display || (grid ? 'cell' : item.type === 'item' ? 'object' : item.type);
      const definition = storeDefinition(elements, String(hint));
      const { metadata, ...attrs } = item.attrs ?? {};
      for (const key of ['x', 'y', 'angle', 'rotation', 'scaleX', 'scaleY', 'zIndex', 'alpha'])
        delete attrs[key];
      const metadataAttrs = plain(metadata) ? { ...metadata } : {};
      if ((attrs.display ?? metadataAttrs.display) === 'panelGroup') {
        delete metadataAttrs.size;
        if (plain(metadataAttrs.spec)) {
          const spec = { ...metadataAttrs.spec };
          delete spec.model;
          metadataAttrs.spec = spec;
        }
      }
      const attributes = { ...metadataAttrs, ...attrs };
      delete attributes.label;
      if (item.type === 'rect' || item.type === 'text') attributes.display = item.type;
      if (attributes.display === 'inverter') {
        inverterWiring.set(id, {type: attributes.inverterType, wiring: attributes.wiring});
        delete attributes.strings;
        delete attributes.wiring;
        delete attributes.model;
        if (plain(attributes.spec) && Object.hasOwn(attributes.spec, 'model')) {
          const spec = { ...attributes.spec };
          delete spec.model;
          if (Object.keys(spec).length) attributes.spec = spec;
          else delete attributes.spec;
        }
      }
      const row = {
        id,
        kind: grid ? 'grid' : 'object',
        ...blueprintLabel(item),
        placement:
          item.attrs?.x === null && item.attrs?.y === null ? null : placement(transform, id),
        ...(Object.keys(attributes).length ? {attributes} : {}),
      };
      if (grid) {
        if (
          !Array.isArray(item.cells) ||
          !item.cells.length ||
          item.cells.some((row) => !Array.isArray(row))
        )
          fail(id, 'cells', 'nonempty rows required');
        const columns = Math.max(...item.cells.map((row) => row.length));
        if (!columns) fail(id, 'cells', 'positive column count required');
        const filledCells = [],
          emptyCells = [],
          hidden = [];
        for (let r = 0; r < item.cells.length; r++)
          for (let c = 0; c < columns; c++) {
            const value = item.cells[r][c];
            if (c >= item.cells[r].length || (!value && item.inactiveCellStrategy !== 'hide')) {
              emptyCells.push([r, c]);
              continue;
            }
            const cellId = `${id}.${r}.${c}`;
            reserve(cellId);
            objectIds.add(cellId);
            cellIds.add(cellId);
            filledCells.push([r, c]);
            if (!value) hidden.push({ cell: [r, c], visible: false });
            recordParent(cellId, template.attrs);
          }
        const gap =
          typeof item.gap === 'number'
            ? { x: item.gap, y: item.gap }
            : { x: item.gap?.x ?? 0, y: item.gap?.y ?? 0 };
        Object.assign(row, {
          rows: item.cells.length,
          columns,
          cellBounds: bounds,
          gap,
          ...(emptyCells.length
            ? filledCells.length < emptyCells.length
              ? { filledCells }
              : { emptyCells }
            : {}),
        });
        document.structure.push(row);
        sceneById.set(id, {
          ref: id,
          definition,
          ...(shown ? {} : {visible: false}),
          ...(hidden.length ? { cellOverrides: hidden } : {}),
        });
      } else {
        objectIds.add(id);
        document.structure.push(bounds === undefined ? row : { ...row, bounds });
        sceneById.set(id, {
          ref: id,
          definition,
          ...(shown ? {} : {visible: false}),
          ...(item.type === 'item' ? {} : {selectable: false}),
        });
      }
    }
  }
  visit(root);
  const connections = new Map();
  for (const {item, shown, alpha: ownerAlpha, attributes, parent} of relationRecords) {
    const authoredLinks = blueprintLinks(item.links ?? []);
    if (isLegacySingletonString(authoredLinks, attributes, id => cellIds.has(id))) continue;
    const links = authoredLinks.filter(link => objectIds.has(link.source) && objectIds.has(link.target));
    if (!links.length) continue;
    document.structure.push({kind:'connection', id:item.id, ...blueprintLabel(item), links,
      ...(Object.keys(attributes).length ? {attributes} : {})});
    connections.set(item.id, {display: attributes.display, parent});
    sceneById.set(item.id, lineAppearance(item, shown, ownerAlpha));
  }
  const logicalParents = new Map();
  const logicalIdsByPath = new Map();
  const mpptIdsByPath = new Map();
  const wiringNodes = [];
  for (const [inverterId, {type, wiring}] of inverterWiring) {
    if (!objectIds.has(inverterId)) continue;
    for (const node of inverterWiringNodes(inverterId, type, wiring))
      wiringNodes.push({ ...node, inverterId });
  }
  const originalWiringIds = new Set(wiringNodes.map(({id}) => id));
  const nextSuffix = new Map();
  for (const {id: originalId, path, parent, label, attributes, inverterId} of wiringNodes) {
    let id = originalId;
    if (ids.has(id)) {
      let suffix = nextSuffix.get(originalId) ?? 2;
      do { id = `${originalId}~${suffix++}`; } while (ids.has(id) || originalWiringIds.has(id));
      nextSuffix.set(originalId, suffix);
    }
    reserve(id);
    objectIds.add(id);
    logicalParents.set(id, logicalIdsByPath.get(parent) ?? parent);
    logicalIdsByPath.set(path, id);
    if (attributes.display === 'mppt') mpptIdsByPath.set(path, id);
    document.structure.push({kind: 'object', id, label, placement: null, attributes});
  }
  for (const id of [...objectIds, ...connections.keys()]) {
    const owner = connections.get(id) ?? authoredParents.get(id);
    const storedParent = logicalParents.get(id);
    const parentRef = storedParent ?? owner?.parent;
    if (typeof parentRef !== 'string' || !parentRef) continue;
    const display = owner?.display;
    const parentFromPath = (display === 'string' ? mpptIdsByPath : logicalIdsByPath).get(parentRef);
    const physicalParent = connections.has(parentRef) || (objectIds.has(parentRef) && !logicalParents.has(parentRef));
    const parent = storedParent ?? parentFromPath ?? (physicalParent ? parentRef : undefined);
    if (parent === undefined) continue;
    const hierarchyId = allocateHierarchyId(id, ids);
    document.structure.push({ kind: 'hierarchy', id: hierarchyId, source: parent, target: id });
  }
  // Map insertion preserves the recursively authored layer order, including relations.
  appearance.layoutView.scene = authoredOrder.flatMap((id) =>
    sceneById.has(id) ? [sceneById.get(id)] : [],
  );
  shareVariantDefinitions(appearance.definitions,appearance.layoutView.scene,definitionHints);
  const lineGroups = new Map();
  for (const entry of appearance.layoutView.scene) {
    if (entry.definition?.kind !== 'line') continue;
    entry.definition = roundConversionNumbers(entry.definition);
    if (entry.definition.alpha === 1) delete entry.definition.alpha;
    const {color, ...base} = entry.definition;
    const signature = JSON.stringify(base);
    let group = lineGroups.get(signature);
    if (!group) lineGroups.set(signature, group = {base, entries: [], colors: new Set()});
    group.entries.push(entry);
    group.colors.add(JSON.stringify(color));
  }
  let lineDefinitionCount = 0;
  for (const {base, entries, colors} of lineGroups.values()) {
    if (entries.length < 2) continue;
    const name = `line${++lineDefinitionCount}`;
    if (colors.size === 1) base.color = entries[0].definition.color;
    appearance.definitions[name] = base;
    for (const entry of entries) {
      const {color} = entry.definition;
      entry.definition = name;
      if (colors.size > 1) entry.overrides = {color};
    }
  }
  // A grid's template is shared by its occupied cells, even with one scene row.
  const gridUses = new Map(document.structure.filter(row => row.kind === 'grid').map(row =>
    [row.id, row.filledCells?.length ?? row.rows * row.columns - (row.emptyCells?.length ?? 0)]));
  const definitionUses = new Map();
  for (const entry of appearance.layoutView.scene) {
    if (typeof entry.definition !== 'string') continue;
    const uses = Math.max(1, gridUses.get(entry.ref) ?? 1);
    definitionUses.set(entry.definition, (definitionUses.get(entry.definition) ?? 0) + uses);
  }
  for (const entry of appearance.layoutView.scene) {
    const name = entry.definition;
    if (definitionUses.get(name) !== 1) continue;
    Object.assign(entry, appearance.definitions[name]);
    delete entry.definition;
    delete appearance.definitions[name];
  }
  for (const entry of appearance.layoutView.scene) {
    if (entry.definition?.kind !== 'line') continue;
    Object.assign(entry, entry.definition);
    delete entry.definition;
  }
  // Name serialized shared object definitions from their owners' roles. Exact
  // element sharing remains intact when multiple roles happen to look alike.
  const entries = Object.entries(appearance.definitions);
  const bases = new Map();
  for (const [name] of entries) {
    if (!definitionHints.has(name)) continue;
    const hints = [...definitionHints.get(name)];
    const equipment = new Set(['edge','inverter','combiner','ess','device']);
    let base = hints.length === 1 ? hints[0] : hints.every(hint=>equipment.has(hint)) ? 'equipment' : 'object';
    base = base.replace(/[^\p{L}\p{N}_-]+/gu,'-').replace(/^-+|-+$/g,'') || 'object';
    if (Object.hasOwn(Object.prototype,base)) base = 'object';
    bases.set(name,base);
  }
  const reservedNames = new Set([...bases.values(), ...entries.filter(([name])=>!bases.has(name)).map(([name])=>name)]);
  const usedNames = new Set(entries.filter(([name])=>!bases.has(name)).map(([name])=>name));
  const renamed = new Map();
  for (const [name,base] of bases) {
    let next = base, suffix = 2;
    while (usedNames.has(next) || (next !== base && reservedNames.has(next))) next = `${base}${suffix++}`;
    usedNames.add(next);renamed.set(name,next);
  }
  appearance.definitions = Object.fromEntries(entries.map(([name,value])=>[renamed.get(name) ?? name,value]));
  for (const entry of appearance.layoutView.scene)
    if (typeof entry.definition === 'string' && renamed.has(entry.definition)) entry.definition = renamed.get(entry.definition);
  liftDefinitionAssets(appearance.definitions,appearance.layoutView.scene);
  registerConversionAssets(appearance,imageReferences);
  imageReferences.clear();
  sharedDefinitions.clear();
  definitionHints.clear();
  const roundedDocument = roundConversionNumbers(document);
  for (const row of roundedDocument.structure) {
    if (row.placement?.angle === 0) delete row.placement.angle;
    for (const bounds of [row.bounds, row.cellBounds])
      if (bounds && Object.values(bounds).some(value => value <= 0))
        fail(row.id, 'size', 'size rounds to zero at two decimal places');
  }
  return roundedDocument;
}
