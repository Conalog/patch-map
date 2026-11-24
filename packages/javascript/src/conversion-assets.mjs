import {isBuiltinImage} from './builtin-images.mjs';
import {isImageSource} from './image-source.mjs';

function camelName(value) {
  const words = String(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const name = words.map((word,index)=>index ? word[0].toUpperCase()+word.slice(1) : word).join('');
  return name && !Object.hasOwn(Object.prototype,name) ? name : 'image';
}

export function conversionAssetHint(owner, component, source) {
  const key = typeof source === 'string' ? source : source?.src;
  const role = owner.attrs?.display ?? owner.attrs?.metadata?.display;
  const suffix = owner.type === 'image' ? '' : component.type === 'icon' ? '' : 'Background';
  if (typeof key === 'string' && !isImageSource(key) && /^[\p{L}][\p{L}\p{N}_-]*$/u.test(key)) {
    return camelName(key);
  }
  const base = camelName(role === 'panelGroup' ? 'panel' : role || (owner.type === 'grid' ? 'cell' : owner.type === 'item' ? 'object' : owner.type));
  return suffix && !base.endsWith(suffix) ? base+suffix : base;
}

// Definitions and overrides use the same catalog as the legacy component bindings.
export function registerConversionAssets(appearance, references, assetBySource) {
  const stored = new Map();
  function collect(elements) {
    for (const element of elements ?? []) {
      const source = element.asset;
      if (typeof source !== 'string' || isBuiltinImage(source)) continue;
      if (!stored.has(source)) stored.set(source,[]);
      stored.get(source).push(element);
    }
  }
  for (const definition of Object.values(appearance.definitions)) collect(definition.elements);
  for (const entry of appearance.layoutView.scene) {
    collect(entry.elements);collect(entry.overrides?.elements);
    for (const cell of entry.cellOverrides ?? []) collect(cell.overrides?.elements);
  }
  const bases = new Map();
  for (const [source,elements] of stored) {
    if (elements.length === 1) {assetBySource.set(source,source);continue;}
    const hints = new Set((references.get(source) ?? []).map(record=>record.hint));
    bases.set(source,hints.size === 1 ? [...hints][0] : 'shared');
  }
  const reserved = new Set(bases.values()), used = new Set();
  for (const [source,base] of bases) {
    let name = base, suffix = 2;
    while (used.has(name) || (name !== base && reserved.has(name))) name = `${base}${suffix++}`;
    used.add(name);appearance.assets[name] = {source};assetBySource.set(source,name);
    for (const element of stored.get(source)) element.asset = name;
  }
  for (const [source,records] of references)
    for (const {binding} of records) binding.asset = assetBySource.get(source) ?? source;
}
