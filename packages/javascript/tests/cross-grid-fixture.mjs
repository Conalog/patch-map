// Compute expectations from stored links independently of the SDK reader.
export function crossGridCase({structure}) {
  const grids = new Set(structure.filter(row => row.kind === 'grid').map(row => row.id));
  const parents = new Map(structure.filter(row => row.kind === 'hierarchy').map(row => [row.target, row.source]));
  for (const {kind, id, links} of structure) {
    if (kind !== 'connection' || !parents.has(id) || !links.length) continue;
    if (links.some((link, i) => i && link.source !== links[i - 1].target)) continue;
    const members = [links[0].source, ...links.map(link => link.target)];
    const owners = members.map(ref => ref.match(/^(.+)\.\d+\.\d+$/)?.[1]);
    if (new Set(owners).size > 1 && owners.every(owner => grids.has(owner))) {
      return {connection: id, cell: members[0], members, parent: parents.get(id)};
    }
  }
  throw new Error('Expected a parented path spanning multiple grids');
}
