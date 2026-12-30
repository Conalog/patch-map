import {isImageTint} from './color-palette.mjs';

const kinds = new Set(['text', 'image', 'rect', 'line']);
const fields = {text: ['visible', 'alpha', 'fill'], image: ['visible', 'alpha', 'tint'],
  rect: ['visible', 'alpha', 'fill', 'border'], line: ['visible', 'alpha', 'color']};
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
function group(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).some(key => typeof key !== 'string' || !allowed.includes(key))) {
    throw new TypeError('INVALID_ZOOM_RULE');
  }
}
function string(value) { return typeof value === 'string' && value.trim().length > 0; }
function normalize(rule, index) {
  group(rule, ['target', 'minZoom', 'maxZoom', 'set']);
  group(rule.target, ['kind', 'objectId', 'elementId']);
  const {kind, objectId, elementId} = rule.target;
  if (!kinds.has(kind) || (own(rule.target, 'objectId') && !string(objectId)) ||
      (own(rule.target, 'elementId') && (!string(elementId) || kind === 'line'))) throw new TypeError('INVALID_ZOOM_RULE_TARGET');
  for (const key of ['minZoom', 'maxZoom']) {
    if (own(rule, key) && (typeof rule[key] !== 'number' || !Number.isFinite(rule[key]) || rule[key] <= 0)) throw new TypeError('INVALID_ZOOM_RULE_RANGE');
  }
  if (rule.minZoom !== undefined && rule.maxZoom !== undefined && rule.minZoom >= rule.maxZoom) throw new TypeError('INVALID_ZOOM_RULE_RANGE');
  group(rule.set, fields[kind]);
  if (!Object.keys(rule.set).length) throw new TypeError('INVALID_ZOOM_RULE_SET');
  const set = {};
  for (const [key, value] of Object.entries(rule.set)) {
    if (key === 'visible' ? typeof value !== 'boolean'
      : key === 'alpha' ? typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1
        : key === 'tint' ? !isImageTint(value)
          : key === 'border' ? false : !string(value)) throw new TypeError('INVALID_ZOOM_RULE_VALUE');
    if (key === 'border') {
      group(value, ['color']);
      if (!own(value, 'color') || !string(value.color)) throw new TypeError('INVALID_ZOOM_RULE_VALUE');
      set.borderColor = value.color;
    } else set[key] = value;
  }
  return {target: {...rule.target}, minZoom: rule.minZoom, maxZoom: rule.maxZoom, set, index,
    specificity: Number(objectId !== undefined) + Number(elementId !== undefined)};
}

export function compileZoomRules(input) {
  if (!Array.isArray(input)) throw new TypeError('INVALID_ZOOM_RULES');
  const rules = Array.from(input, normalize);
  const thresholds = [...new Set(rules.flatMap(rule => [rule.minZoom, rule.maxZoom].filter(value => value !== undefined)))].sort((a, b) => a - b);
  let currentIndex = -1, current;
  return {at(zoom) {
    let low = 0, high = thresholds.length;
    while (low < high) { const mid = (low + high) >>> 1; if (zoom >= thresholds[mid]) low = mid + 1; else high = mid; }
    if (current && currentIndex === low) return current;
    currentIndex = low;
    const active = new Set();
    const lookup = new Map();
    for (const rule of rules) {
      if ((rule.minZoom !== undefined && zoom < rule.minZoom) || (rule.maxZoom !== undefined && zoom >= rule.maxZoom)) continue;
      active.add(rule);
      const {kind, objectId, elementId} = rule.target;
      let kindMap = lookup.get(kind); if (!kindMap) lookup.set(kind, kindMap = new Map());
      let objectMap = kindMap.get(objectId); if (!objectMap) kindMap.set(objectId, objectMap = new Map());
      let entry = objectMap.get(elementId);
      if (!entry) objectMap.set(elementId, entry = {style: {}, winners: {}});
      for (const [key, value] of Object.entries(rule.set)) {
        entry.style[key] = value;
        entry.winners[key] = {value, specificity: rule.specificity, index: rule.index};
      }
    }
    return current = {rules: active, lookup};
  }};
}

export function resolveZoomStyle(band, kind, objectId, elementId) {
  const kindMap = band.lookup.get(kind);
  if (!kindMap) return undefined;
  const generic = kindMap.get(undefined);
  const specific = objectId === undefined ? undefined : kindMap.get(objectId);
  const all = generic?.get(undefined);
  const object = specific?.get(undefined);
  const element = elementId === undefined ? undefined : generic?.get(elementId);
  const both = elementId === undefined ? undefined : specific?.get(elementId);
  const first = all || object || element || both;
  if (!first) return undefined;
  if ((Number(!!all) + Number(!!object) + Number(!!element) + Number(!!both)) === 1) return first.style;

  const result = {}, winners = {};
  for (const entry of [all, object, element, both]) {
    if (!entry) continue;
    for (const [key, candidate] of Object.entries(entry.winners)) {
      const old = winners[key];
      if (!old || candidate.specificity > old.specificity || (candidate.specificity === old.specificity && candidate.index > old.index)) {
        winners[key] = candidate;
        result[key] = candidate.value;
      }
    }
  }
  return result;
}
