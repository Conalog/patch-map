const inverterInset = {top: 20, bottom: 4, x: 4};
const inverterBounds = {width: 60, height: 70};
const statusImages = ['loading', 'warning', 'wifi', 'device', 'cloudAlert'];
const standaloneTypes = new Set(['rect', 'image', 'text']);

function statusVariants(inverter) {
  const size = inverter ? 28 : 20;
  return statusImages.map(source => ({
    source,
    frame: {
      width: size, height: size,
      ...(inverter && ['warning', 'wifi', 'cloudAlert'].includes(source) ? {inset: inverterInset} : {}),
    },
  }));
}
const equipmentIcons = statusVariants(false);
const inverterIcons = statusVariants(true);

export function blueprintComponentLayout(item, component) {
  const inverter = item.attrs?.display === 'inverter';
  if (component.type === 'icon' && !standaloneTypes.has(item.type)) {
    return {imageVariants: inverter ? inverterIcons : equipmentIcons};
  }
  if (!inverter) return undefined;

  if (component.type === 'bar' || (component.type === 'text' && component.id === 'inverter-value-text')) {
    return {bounds: inverterBounds, inset: inverterInset};
  }
  if (component.type === 'text' && component.id === 'label') {
    return {
      frame: {width: 52, height: 18, inset: 0, anchor: 'top', x: 0, y: 2},
      textStyle: {...component.style, autoFont: undefined, fontSize: 9, overflow: 'ellipsis'},
    };
  }
  if (component.type === 'background') return {imageVariants: [{source: 'inverterFrame'}]};
}
