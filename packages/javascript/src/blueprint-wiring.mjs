const validId = value => typeof value === 'string' && value.length > 0 && !value.includes(':');

function uniqueNodes(items) {
  const byId = new Map();
  const duplicates = new Set();
  for (const item of items) {
    if (!validId(item?.id)) continue;
    if (byId.has(item.id)) duplicates.add(item.id);
    else byId.set(item.id, item);
  }
  for (const id of duplicates) byId.delete(id);
  return byId.values();
}

export function inverterWiringNodes(inverterId, inverterType, wiring) {
  const switches = wiring?.dcSwitches;
  if (!Array.isArray(switches) || !switches.length || inverterType !== 'string' || !validId(inverterId)) return [];
  const nodes = [];
  for (const dcSwitch of uniqueNodes(switches)) {
    const dcPath = `${inverterId}:${dcSwitch.id}`;
    const label = typeof dcSwitch.name === 'string' ? dcSwitch.name : dcSwitch.id;
    nodes.push({id: dcSwitch.id, path: dcPath, parent: inverterId, label,
      attributes: {display: 'dcSwitch'}});
    if (!Array.isArray(dcSwitch.mppts)) continue;
    for (const mppt of uniqueNodes(dcSwitch.mppts)) {
      const label = typeof mppt.name === 'string' ? mppt.name : mppt.id;
      nodes.push({id: mppt.id, path: `${dcPath}:${mppt.id}`, parent: dcPath, label,
        attributes: {display: 'mppt'}});
    }
  }
  return nodes;
}
