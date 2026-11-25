const validId = value => typeof value === 'string' && value.length > 0 && !value.includes(':');

function uniqueNodes(items, report) {
  const byId = new Map();
  const duplicates = new Set();
  for (const item of items) {
    if (!validId(item?.id)) {
      report?.('invalid wiring node ID omitted');
      continue;
    }
    if (byId.has(item.id)) duplicates.add(item.id);
    else byId.set(item.id, item);
  }
  for (const id of duplicates) {
    byId.delete(id);
    report?.(`duplicate wiring node ID omitted: ${id}`);
  }
  return byId.values();
}

export function inverterWiringNodes(inverterId, inverterType, wiring, report) {
  if (wiring == null) return [];
  const switches = wiring.dcSwitches;
  if (!Array.isArray(switches)) {
    report?.('invalid DC switch list omitted');
    return [];
  }
  if (!switches.length) return [];
  if (inverterType !== 'string' || !validId(inverterId)) {
    report?.('wiring requires a string inverter with an unscoped ID');
    return [];
  }
  const nodes = [];
  for (const dcSwitch of uniqueNodes(switches, report)) {
    const dcPath = `${inverterId}:${dcSwitch.id}`;
    const label = typeof dcSwitch.name === 'string' ? dcSwitch.name : dcSwitch.id;
    nodes.push({id: dcSwitch.id, path: dcPath, parent: inverterId, label,
      attributes: {display: 'dcSwitch'}});
    if (!Array.isArray(dcSwitch.mppts)) {
      report?.(`invalid MPPT list omitted: ${dcSwitch.id}`);
      continue;
    }
    for (const mppt of uniqueNodes(dcSwitch.mppts, report)) {
      const label = typeof mppt.name === 'string' ? mppt.name : mppt.id;
      nodes.push({id: mppt.id, path: `${dcPath}:${mppt.id}`, parent: dcPath, label,
        attributes: {display: 'mppt'}});
    }
  }
  return nodes;
}
