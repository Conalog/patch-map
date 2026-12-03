const own = (value, key) => Object.hasOwn(value, key);
const sameStyle = (left, right) =>
  left === right || (left?.token !== undefined && left.token === right?.token);

function styleFields(element) {
  return element.kind === 'image' ? ['asset', 'tint'] : ['fill'];
}

function compositionKey(elements) {
  return JSON.stringify(elements.map(element => {
    const shape = {...element};
    // Preserve field presence: a missing value cannot delete an inherited value.
    for (const field of styleFields(element)) if (own(element,field)) shape[field] = '@variant';
    if (element.kind === 'rect' && element.border && own(element.border,'color'))
      shape.border = {...element.border,color:'@variant'};
    return shape;
  }));
}

function styleOverride(base, variant) {
  const elements = [];
  for (let index = 0; index < base.length; index++) {
    const original = base[index], value = variant[index], patch = {id:value.id};
    for (const field of styleFields(value))
      if (!sameStyle(value[field], original[field])) patch[field] = value[field];
    if (value.kind === 'rect' && !sameStyle(value.border?.color, original.border?.color))
      patch.border = {color:value.border.color};
    if (Object.keys(patch).length > 1) elements.push(patch);
  }
  return elements;
}

// Conversion only: composition/layout stays authored; assets and colors become
// the existing element overrides. Runtime identity and patch logic stay intact.
export function shareVariantDefinitions(definitions, scene, hints) {
  const groups = new Map();
  for (const [name,definition] of Object.entries(definitions)) {
    if (!definition.elements) continue;
    const key = compositionKey(definition.elements);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(name);
  }
  const variants = new Map();
  for (const names of groups.values()) {
    if (names.length < 2) continue;
    const baseName = names[0], base = definitions[baseName];
    for (const name of names) {
      variants.set(name,{baseName,base,variant:definitions[name]});
      if (name === baseName) continue;
      for (const hint of hints.get(name)) hints.get(baseName).add(hint);
      delete definitions[name];hints.delete(name);
    }
  }
  for (const entry of scene) {
    const group = variants.get(entry.definition);
    if (!group) continue;
    const elements = styleOverride(group.base.elements,group.variant.elements);
    entry.definition = group.baseName;
    if (elements.length) entry.overrides = {elements};
  }
}

// Shared definitions own image layout; each scene binding owns its source.
export function liftDefinitionAssets(definitions, scene) {
  const defaults = new Map();
  for (const [name,definition] of Object.entries(definitions)) {
    const assets = [];
    for (const element of definition.elements ?? []) {
      if (element.kind !== 'image' || !own(element,'asset')) continue;
      assets.push({id:element.id,asset:element.asset});delete element.asset;
    }
    if (assets.length) defaults.set(name,assets);
  }
  for (const entry of scene) {
    const assets = defaults.get(entry.definition);
    if (!assets) continue;
    const overrides = entry.overrides ??= {};
    const elements = overrides.elements ??= [];
    const byId = new Map(elements.map(element=>[element.id,element]));
    for (const original of assets) {
      const existing = byId.get(original.id);
      if (!existing) elements.push({...original});
      else if (!own(existing,'asset')) existing.asset = original.asset;
    }
  }
}
