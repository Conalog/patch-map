// Local monitor workload. Values, state meanings and icons are supplied by the host.
import {prepareBenchmarkScene} from './benchmark-scene.mjs';

const warning = '<path d="M12 2 23 22H1z" fill="#ffb900"/><path stroke="#241b00" stroke-width="2" d="M12 8v7m0 2v2"/>';
const wifi = '<g fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"><path d="M2 8q10-9 20 0M5 12q7-6 14 0M8 16q4-3 8 0"/></g><circle cx="12" cy="19" r="1.8" fill="#fff"/>';
const icon = path => ({source: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${path}</svg>`)});

export function panelStateValues(index, tick) {
  // Shift the cohort each time so a selected cell crosses every state.
  const phase = (index + tick) % 10;
  const missing = phase === 2;
  const offline = phase === 3;
  const measured = !missing && !offline;
  const numberMode = tick > 0 && tick % 4 === 0;
  const watts = phase === 1 ? 0 : 1 + (137 * index + 83 * tick + 401) % 997;
  const chart = measured && !numberMode;
  return {
    level: chart ? Math.max(.08, watts / 1000) : null,
    barVisible: chart,
    valueText: measured && numberMode ? `${watts}\nW` : null,
    surfaceColor: missing ? '#444444' : offline ? '#999999' : numberMode ? '#0c73bf' : '#ffffff',
    solid: !chart,
    warning: missing,
    wifi: offline,
  };
}

export function panelStateUpdates(panelIds, tick, variant = 'states') {
  return panelIds.map((objectId,index) => {
    const v=panelStateValues(index,tick);
    return {objectId,elements:{update: [{id:'bar',visible:v.barVisible,frame:{heightFraction:v.level}},
      {id:'value',text:v.valueText ?? ''}, ...(variant==='states' ? [
        {id:'status-fill',visible:v.solid,fill:v.surfaceColor},{id:'warning',visible:v.warning},{id:'wifi',visible:v.wifi},
      ] : [{id:'body',fill:v.surfaceColor}])]}};
  });
}

export function preparePanelStates(fixture, variant) {
  if (!['baseline', 'states'].includes(variant)) throw new Error('Unknown panel state variant');
  const {document} = fixture;
  const {panelIds} = prepareBenchmarkScene(fixture, 'bar');
  const {appearance, structure} = document;
  const gridIds = new Set(structure.filter(row => row.kind === 'grid').map(grid => grid.id));
  const entries = appearance.layoutView.scene.filter(entry => gridIds.has(entry.ref));
  const definition = entry => entry.definition ? appearance.definitions[entry.definition] : entry;
  const first = entries.length ? definition(entries[0]) : undefined;
  const barIndex = first?.elements?.findIndex(element => element.id === 'bar') ?? -1;
  // This fixture's panel definitions differ only by authored element IDs.
  const shape = def => JSON.stringify(def.elements.map(({id, ...fields}) => fields));
  const originalShape = barIndex < 0 ? undefined : shape(first);
  if (barIndex < 0 || first.elements.length !== 2 || first.elements.some(element => element.kind !== 'rect') ||
      entries.some(entry => {
        if (entry.children || entry.cellOverrides || entry.overrides) return true;
        const panel = definition(entry);
        return panel?.elements?.[barIndex]?.id !== 'bar' || shape(panel) !== originalShape;
      })) {
    throw new Error('Expected common Kuchinashi body and bar');
  }
  const elements = structuredClone(first.elements);
  const bar = elements[barIndex];
  const body = elements[1 - barIndex];
  body.id = 'body';
  const status = variant === 'states';
  if (status) {
    const frame = structuredClone(bar.frame ?? {});
    delete frame.heightFraction;
    elements.push({id: 'status-fill', kind: 'rect', orientation: bar.orientation, radius: bar.radius,
      frame, visible:false, fill:'#ffffff'});
    Object.assign(appearance.assets, {'monitor-warning': icon(warning), 'monitor-wifi': icon(wifi)});
    for (const name of ['warning', 'wifi']) {
      elements.push({id: name, kind: 'image', asset: `monitor-${name}`, orientation: 'readable',
        visible:false, frame: {width: 20, height: 20, anchor: 'center'}});
    }
  } else {
    body.fill = '#ffffff';
  }
  elements.push({id: 'value', kind: 'text', text: '', fill: '#ffffff', font: {size:{min:6,max:48}},
    orientation: 'readable', frame: {inset: 4}});
  appearance.definitions['monitor-panel'] = {elements};
  for (const entry of entries) {
    delete entry.elements;
    entry.definition = 'monitor-panel';
  }
  const initialById = new Map(fixture.initial.map(update => [update.objectId, update]));
  for (const update of panelStateUpdates(panelIds, 0, variant)) initialById.set(update.objectId, update);
  return {panelIds, initial: [...initialById.values()]};
}
