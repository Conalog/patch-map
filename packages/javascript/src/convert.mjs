import chroma from 'chroma-js';
import {builtinImageAlias, isBuiltinImage} from './builtin-images.mjs';
import {blueprintFrame, blueprintRotation, hasBlueprintScale} from './blueprint-frame.mjs';
import {blueprintText, blueprintTextColor} from './blueprint-text.mjs';
import {inverterWiringNodes} from './blueprint-wiring.mjs';
import {isImageSource} from './image-source.mjs';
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
  if (plain(value)) value = value.unit === '%' ? `${value.value}%` : value.value;
  if (typeof value === 'number') return finite(value, id, 'size', 0);
  if (typeof value === 'string' && /^\d+(?:\.\d+)?%$/.test(value)) return value;
  if (typeof value === 'string' && /^\d+(?:\.\d+)?(?:px)?$/.test(value))
    return Number.parseFloat(value);
  fail(id, 'size', 'unsupported dimension');
}

function pixels(size, available) {
  return typeof size === 'number' ? size : Number.parseFloat(size) * available / 100;
}

// Host frame overrides cross the storage boundary. Keep only current v1 fields.
function overrideFrame(base, override) {
  if (!override) return base;
  const frame = {...base, ...override};
  const stored = {};
  for (const key of ['x', 'y', 'anchor', 'width', 'height', 'inset', 'heightFraction']) {
    if (frame[key] !== undefined) stored[key] = frame[key];
  }
  if (plain(stored.inset)) {
    const inset = stored.inset;
    stored.inset = Object.fromEntries(SIDES.filter(side => inset[side] !== undefined)
      .map(side => [side, inset[side]]));
  }
  if (plain(stored.heightFraction)) stored.heightFraction = {input: stored.heightFraction.input};
  return stored;
}

function cssColor(value) {
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffff)
    return `#${value.toString(16).padStart(6, '0')}`;
  if (typeof value !== 'string' || !chroma.valid(value))
    throw new TypeError(`Invalid blueprint color: ${value}`);
  return value;
}

function compositeColor(fill, tint) {
  const a = chroma(fill).rgb(),
    b = chroma(tint).rgb();
  return chroma(a.map((channel, index) => (channel * b[index]) / 255)).hex();
}

function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function matrix(attrs = {}) {
  const angle = blueprintRotation(attrs) * Math.PI / 180;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  return [cosine, sine, -sine, cosine, attrs.x ?? 0, attrs.y ?? 0];
}

function placement(transform, id) {
  if (!transform.every(Number.isFinite)) fail(id, 'attrs', 'invalid transform');
  const [a, b, , , x, y] = transform;
  return { x, y, angle: (Math.atan2(b, a) * 180) / Math.PI };
}

/** Convert a legacy PatchMap blueprint once, before creating a v1 viewer. */
export function convertBlueprint(data, options = {}) {
  const root = Array.isArray(data) ? data : (data?.children ?? data?.data?.children ?? data?.data);
  if (!Array.isArray(root)) throw new TypeError('Expected legacy blueprint children');
  const document = {
    schemaVersion: 1,
    structure: [],
    appearance: { assets: {}, definitions: {}, layoutView: { scene: [] } },
  };
  const { appearance } = document;
  const targets = new Map(), losses = [];
  const ids = new Set(),
    objectIds = new Set(),
    relationRecords = [],
    sceneById = new Map();
  const assetBySource = new Map();
  const imageReferences = new Map();
  const sharedDefinitions = new Map();
  const storedImages = new Set();
  const inputGroups = new Map();
  const inverterWiring = new Map();
  const resolveColor = (value) => cssColor(options.resolveColor ? options.resolveColor(value) : value);
  const loss = (id, field, reason) => losses.push({ id, field, reason });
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
  function storeDefinition(elements) {
    // Conversion writes element and frame fields in a fixed order.
    const signature = JSON.stringify(elements);
    if (sharedDefinitions.has(signature)) return sharedDefinitions.get(signature);
    const name = `d${sharedDefinitions.size + 1}`;
    sharedDefinitions.set(signature, name);
    appearance.definitions[name] = { elements };
    for (const element of elements) {
      if (element.kind === 'image') storedImages.add(element);
    }
    return name;
  }
  function initialInputIds(inputs) {
    const keys = Object.keys(inputs).sort();
    if (!keys.length) return;
    const signedZeros = keys.filter(key => Object.is(inputs[key], -0));
    const signature = JSON.stringify(inputs, keys) + (signedZeros.length ? JSON.stringify(signedZeros) : '');
    if (!inputGroups.has(signature)) inputGroups.set(signature, { objectIds: [], inputs });
    return inputGroups.get(signature).objectIds;
  }
  function components(item, id, bounds, alpha) {
    const inputs = {},
      bindings = [],
      elements = [],
      seen = new Set();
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
      const inputKeys = {};
      const inputKey = (field, suffix = field) =>
        inputKeys[field] ??= role + suffix.charAt(0).toUpperCase() + suffix.slice(1);
      const bind = (field, value, suffix) => {
        const key = inputKey(field, suffix);
        inputs[key] = value;
        return { input: key };
      };
      const margin = spacing(component.margin);
      const style = options.componentStyle?.(item, component) ?? {};
      const componentBounds = style.bounds ?? bounds;
      const inset = spacing(style.inset ?? (component.type === 'background' ? 0 : padding));
      const contentWidth = Math.max(0, (componentBounds.width ?? 0) - inset.left - inset.right);
      const contentHeight = Math.max(0, (componentBounds.height ?? 0) - inset.top - inset.bottom);
      const sized = component.type === 'bar' || component.type === 'icon';
      const requested = size(sized ? component.size : undefined, '100%');
      const width = dimension(requested.width, id);
      const height = dimension(requested.height, id);
      const frameWidth = pixels(width, contentWidth);
      const authoredHeight = pixels(height, contentHeight);
      const bar = component.type === 'bar';
      // Runtime bar inputs are fractions of this maximum. Keep a fixed authored bar
      // fixed on resize, and let a percentage-based maximum track the owner's height.
      const maxHeight = !bar ? height : typeof height === 'number'
        ? Math.max(contentHeight, height) : `${Math.max(100, Number.parseFloat(height))}%`;
      const frameHeight = pixels(maxHeight, contentHeight);
      const frame = overrideFrame(blueprintFrame(
        component.type, component.placement, inset, margin, component.attrs,
        naturalSize ? undefined : {width, height: maxHeight}, style.inset === undefined ? 0 : inset,
      ), style.frame);
      const binding = {
        ...component,
        id: componentId,
        type: component.type,
        inputKeys,
        frameWidth,
        frameHeight,
        contentWidth,
        contentHeight,
        variants: {},
      };
      bindings.push(binding);
      const base = {
        frame,
        ...(item.contentOrientation === 'follow-item' || component.type === 'background'
          ? {}
          : { orientation: 'readable' }),
      };
      const componentAlpha = finite(alpha * (component.attrs?.alpha ?? 1), id, 'alpha', 0);
      if (componentAlpha > 1) fail(id, 'alpha', 'expected alpha at most 1');
      if (blueprintRotation(component.attrs) !== 0 || hasBlueprintScale(component.attrs))
        loss(
          id,
          `components.${componentId}.attrs`,
          'component rotation or scale omitted',
        );
      let imageIndex = 0;
      const addImage = (source, variant) => {
        const asset = imageUrl(source);
        const dynamic = component.type === 'icon' && !variant;
        if (!asset && (!dynamic || sourceKey(source) != null)) {
          loss(id, `components.${componentId}.source`, 'unresolved image asset');
          if (!dynamic) return;
        }
        const key = sourceKey(source);
        imageIndex++;
        const visibleKey = dynamic ? inputKey('visible') : `${role}Image${imageIndex}Visible`;
        inputs[visibleKey] = Boolean(asset) && !variant && component.show !== false;
        const variantBinding = asset ? { visibleKey, asset } : null;
        if (variantBinding) binding.variants[key] = variantBinding;
        if (dynamic) binding.imageVisibleKey = visibleKey;
        const tint = resolveColor(variant?.tint ?? component.tint ?? 0xffffff);
        const element = {
          id: `e${elements.length + 1}`,
          ...base,
          kind: 'image',
          asset: dynamic ? {input: inputKey('asset'), ...(asset ? {fallback: asset} : {})} : asset,
          ...(componentAlpha !== 1 ? {alpha: componentAlpha} : {}),
          frame: overrideFrame(frame, variant?.frame),
          visible: { input: visibleKey },
          tint: component.type === 'icon' ? {input: inputKey('tint'), fallback: tint} : tint,
        };
        elements.push(element);
        if (variantBinding && !isBuiltinImage(asset)) {
          if (!imageReferences.has(asset)) imageReferences.set(asset, []);
          imageReferences.get(asset).push({ element, variantBinding });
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
        const text = blueprintText(textStyle, style, naturalSize);
        const textAlpha = componentAlpha * text.alpha;
        const fitAlign = style.fitAlign ?? (standaloneText ? 'left-top' :
          frame.anchor === 'none' ? 'left-top' : frame.anchor);
        const policy = text.policy;
        if (!standaloneText) binding.textWrap = policy.wrap;
        elements.push({
          id: `e${elements.length + 1}`,
          ...base,
          kind: 'text',
          visible: bind('visible', component.show !== false),
          text: bind('text', String(component.text ?? ''), ''),
          fill: bind('fill', resolveColor(blueprintTextColor(component, standaloneText))),
          ...(textAlpha !== 1 ? {alpha: textAlpha} : {}),
          ...policy,
          ...(!standaloneText ? {
            font: {size: {input: inputKey('fontSize'), fallback: policy.font.size}},
            wrap: {input: inputKey('wrap'), fallback: policy.wrap},
            overflow: {input: inputKey('overflow'), fallback: policy.overflow},
          } : {}),
          ...(style.fitAlign !== undefined || (fitAlign && fitAlign !== 'center') ? {fitAlign} : {}),
        });
        for (const entry of text.losses) loss(id,`components.${componentId}.style.${entry.field}`,entry.reason);
        if (component.split) loss(id,`components.${componentId}.split`,'Alpha fixed-character split is not represented by the v1 wrap policy');
      } else if (['bar', 'background'].includes(component.type)) {
        const fill = resolveColor(
          source.fill ?? (component.type === 'bar' ? 'white' : 'transparent'),
        );
        const tint = resolveColor(component.tint ?? 0xffffff);
        const fillAlpha = chroma(fill).alpha();
        const rectAlpha = componentAlpha * fillAlpha;
        const element = {
          id: `e${elements.length + 1}`,
          ...base,
          kind: 'rect',
          visible: bind('visible', component.show !== false),
          ...(rectAlpha !== 1 ? {alpha: rectAlpha} : {}),
          fill: bind('fill', compositeColor(fill, tint)),
          radius: typeof source.radius === 'number' ? source.radius : 0,
        };
        if (plain(source.radius))
          loss(
            id,
            `components.${componentId}.source.radius`,
            'per-corner radii are not represented by v1',
          );
        if (fillAlpha !== 1 && source.borderWidth > 0)
          loss(
            id,
            `components.${componentId}.source.fill`,
            'transparent fill also fades the v1 border',
          );
        if (source.borderWidth > 0)
          element.border = {
            width: source.borderWidth,
            color: resolveColor(source.borderColor ?? 'black'),
          };
        if (component.type === 'bar') {
          // Percentage fractions remain defined even when the owner starts with an empty content box.
          element.frame.heightFraction = bind(
            'heightFraction',
            typeof height === 'string' ? Number.parseFloat(height) / Number.parseFloat(maxHeight)
              : frameHeight ? authoredHeight / frameHeight : 0,
            'height',
          );
        }
        elements.push(element);
      } else {
        loss(id, `components.${componentId}.type`, 'unsupported component');
      }
      for (const variant of style.imageVariants ?? []) {
        if (!Object.hasOwn(binding.variants, sourceKey(variant.source))) addImage(variant.source, variant);
      }
      for (const entry of style.losses ?? [])
        loss(id, `components.${componentId}.${entry.field}`, entry.reason);

    }
    return { elements, inputs, bindings };
  }
  function visit(
    items,
    parentMatrix = [1, 0, 0, 1, 0, 0],
    parentId = null,
    visible = true,
    alpha = 1,
  ) {
    for (const original of order(items)) {
      const item = original.props ? { ...original, ...original.props } : original;
      const id = item.id;
      reserve(id);
      if (hasBlueprintScale(item.attrs)) loss(id, 'attrs', 'placement scale omitted');
      const transform = multiply(parentMatrix, matrix(item.attrs));
      const shown = visible && item.show !== false;
      const ownerAlpha = alpha * (item.attrs?.alpha ?? 1);
      const target = { ...item, display: item.attrs?.display, parentId, componentBindings: [] };
      targets.set(id, target);
      if (['group', 'layer', 'canvas'].includes(item.type)) {
        visit(item.children ?? [], transform, id, shown, ownerAlpha);
        continue;
      }
      if (item.type === 'relations') {
        relationRecords.push({ item, shown, alpha: ownerAlpha });
        continue;
      }
      const grid = item.type === 'grid';
      if (!grid && !['item', 'rect', 'text', 'image'].includes(item.type)) {
        loss(id, 'type', 'unsupported authored shape');
        continue;
      }
      let template = grid ? (item.item ?? {}) : item;
      if (grid && hasBlueprintScale(template.attrs)) loss(id, 'item.attrs', 'placement scale omitted');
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
      const converted = components(template, id, bounds ?? {}, ownerAlpha);
      target.componentBindings = converted.bindings;
      const definition = storeDefinition(converted.elements);
      const initialIds = initialInputIds(converted.inputs);
      const { metadata, ...attrs } = item.attrs ?? {};
      for (const key of ['x', 'y', 'angle', 'rotation', 'scaleX', 'scaleY', 'zIndex', 'alpha'])
        delete attrs[key];
      if (item.label !== undefined) attrs.label = item.label;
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
        placement:
          item.attrs?.x === null && item.attrs?.y === null ? null : placement(transform, id),
        attributes,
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
            filledCells.push([r, c]);
            if (!value) hidden.push({ cell: [r, c], visible: false });
            const cell = {
              ...template,
              id: cellId,
              type: 'item',
              label: String(value),
              parentId: id,
              gridIndex: { row: r, col: c },
              display: template.attrs?.display,
              attrs: { ...template.attrs, gridIndex: { row: r, col: c } },
              componentBindings: converted.bindings,
            };
            targets.set(cellId, cell);
            initialIds?.push(cellId);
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
          visible: shown,
          ...(hidden.length ? { cellOverrides: hidden } : {}),
        });
      } else if (naturalText && row.placement !== null) {
        if (typeof item.attrs?.metadata?.parent === 'string') {
          loss(id, 'attrs.metadata.parent', 'Text decorations do not participate in v1 structure hierarchies');
        }
        sceneById.set(id, {id, placement:row.placement, definition, visible:shown});
        initialIds?.push(id);
      } else {
        objectIds.add(id);
        document.structure.push(bounds === undefined ? row : { ...row, bounds });
        sceneById.set(id, {
          ref: id,
          definition,
          visible: shown,
          selectable: item.type === 'item',
        });
        initialIds?.push(id);
      }
      target.size = bounds;
    }
  }
  visit(root);
  const connections = new Set();
  for (const { item, shown, alpha: ownerAlpha } of relationRecords) {
    const links = (item.links ?? []).filter(
      (link) =>
        objectIds.has(link.source) && objectIds.has(link.target) && link.source !== link.target,
    ).map(({source, target}) => ({source, target}));
    if (!links.length) {
      loss(item.id, 'links', 'empty, singleton, or unresolved relation omitted');
      continue;
    }
    if (links.length !== item.links.length)
      loss(item.id, 'links', 'unresolved or self-connected endpoints omitted');
    document.structure.push({ kind: 'connection', id: item.id, links });
    connections.add(item.id);
    const style = item.style ?? {};
    sceneById.set(item.id, {
      ref: item.id,
      visible: shown,
      definition: {
        kind: 'line',
        color: resolveColor(style.color ?? options.lineColor ?? '#9EB3C3'),
        width: style.width ?? 1,
        cap: style.cap ?? 'butt',
        join: style.join ?? 'miter',
        alpha: ownerAlpha * (style.opacity ?? style.alpha ?? 1),
      },
    });
  }
  const logicalParents = new Map();
  const logicalIdsByPath = new Map();
  const mpptIdsByPath = new Map();
  const wiringNodes = [];
  for (const [inverterId, {type, wiring}] of inverterWiring) {
    if (!objectIds.has(inverterId)) continue;
    const report = reason => loss(inverterId, 'attrs.metadata.wiring', reason);
    for (const node of inverterWiringNodes(inverterId, type, wiring, report))
      wiringNodes.push({ ...node, inverterId });
  }
  const originalWiringIds = new Set(wiringNodes.map(({id}) => id));
  const nextSuffix = new Map();
  for (const {id: originalId, path, parent, attributes, inverterId} of wiringNodes) {
    let id = originalId;
    if (ids.has(id)) {
      let suffix = nextSuffix.get(originalId) ?? 2;
      do { id = `${originalId}~${suffix++}`; } while (ids.has(id) || originalWiringIds.has(id));
      nextSuffix.set(originalId, suffix);
      loss(inverterId, 'attrs.metadata.wiring', `colliding wiring node ID remapped: ${originalId} → ${id}`);
    }
    reserve(id);
    objectIds.add(id);
    logicalParents.set(id, logicalIdsByPath.get(parent) ?? parent);
    logicalIdsByPath.set(path, id);
    if (attributes.display === 'mppt') mpptIdsByPath.set(path, id);
    document.structure.push({kind: 'object', id, placement: null, attributes});
  }
  for (const id of [...objectIds, ...connections]) {
    const target = targets.get(id);
    const storedParent = logicalParents.get(id);
    const parentRef = storedParent ?? target?.attrs?.metadata?.parent;
    if (typeof parentRef !== 'string' || !parentRef) continue;
    const scopedStringParent = target?.display === 'string' && parentRef.includes(':');
    const parentFromPath = (scopedStringParent ? mpptIdsByPath : logicalIdsByPath).get(parentRef);
    const parent = storedParent ?? parentFromPath ??
      (!scopedStringParent && !logicalParents.has(parentRef) ? parentRef : undefined);
    if (parent === undefined || (!objectIds.has(parent) && !connections.has(parent))) {
      loss(id, 'attrs.metadata.parent', 'unresolved hierarchy parent omitted');
      continue;
    }
    let hierarchyId = `${id}:parent`;
    while (ids.has(hierarchyId)) hierarchyId += ':parent';
    ids.add(hierarchyId);
    document.structure.push({ kind: 'hierarchy', id: hierarchyId, source: parent, target: id });
  }
  // Map insertion preserves the recursively authored layer order, including relations.
  appearance.layoutView.scene = [...targets.keys()].flatMap((id) =>
    sceneById.has(id) ? [sceneById.get(id)] : [],
  );
  let sharedAssetCount = 0;
  // Count image references in the serialized definitions after sharing.
  for (const [source, references] of imageReferences) {
    const count = references.reduce((total, {element}) => total + Number(storedImages.has(element)), 0);
    if (count === 1) {
      assetBySource.set(source, source);
      continue;
    }
    const name = `asset-${++sharedAssetCount}`;
    appearance.assets[name] = { source };
    assetBySource.set(source, name);
    for (const {element, variantBinding} of references) {
      if (typeof element.asset === 'string') element.asset = name;
      else element.asset.fallback = name;
      variantBinding.asset = name;
    }
  }
  imageReferences.clear();
  storedImages.clear();
  sharedDefinitions.clear();
  const initialInputs = [...inputGroups.values()].filter(({objectIds}) => objectIds.length > 0);
  return { document, initialInputs, losses, targets, resolveColor,
    resolveAsset(source) {
      const url = imageUrl(source);
      return isBuiltinImage(url) ? url : assetBySource.get(url) ?? null;
    },
    resolveImageSource: imageUrl };
}
