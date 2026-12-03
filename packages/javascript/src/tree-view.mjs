// Tree geometry belongs to this view. Structural placement and bounds stay in the graph.
function compareIds(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function treeRoots(graph, view) {
  const roots = new Set(view.roots ?? []);
  for (const parent of graph.children.keys()) if (!graph.parents.has(parent)) roots.add(parent);
  return roots;
}

function visitChildren(graph, ref, visit) {
  const members = graph.relations.get(ref)?.serialMembers ?? [];
  const explicit = new Set(graph.children.get(ref) ?? []);
  for (const child of members) visit(child, !explicit.delete(child));
  for (const child of [...explicit].sort(compareIds)) visit(child, false);
}

// Admission can check the tree's represented refs without allocating projected boxes or edges.
export function visitTreeRefs(graph, view, visit) {
  const branches = [...treeRoots(graph, view)];
  const visited = new Set();
  function once(ref) {
    if (visited.has(ref)) return;
    visited.add(ref);
    visit(ref);
  }
  for (let index = 0; index < branches.length; index++) {
    const ref = branches[index];
    once(ref);
    visitChildren(graph, ref, (child, leaf) => {
      if (leaf) once(child);
      else branches.push(child);
    });
  }
}

export function projectTree(graph, view, nodeStyle, allocateId) {
  const horizontal = (view.direction ?? 'left-to-right') === 'left-to-right';

  const layers = [];
  const nodes = [];
  const byRef = new Map();
  function place(ref, depth, leaf) {
    const style = nodeStyle(ref);
    const siblings = byRef.get(ref);
    const id = siblings ? allocateId() : ref;
    if (siblings) siblings.push(id);
    else byRef.set(ref, [id]);
    const node = {id, ref, depth, leaf, style, children: [], offset: 0};
    nodes.push(node);
    layers[depth] = Math.max(layers[depth] ?? 0, horizontal ? style.size.width : style.size.height);
    return node;
  }
  const rootNodes = [...treeRoots(graph, view)].sort(compareIds).map(ref => place(ref, 0, false));
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.leaf) continue;
    visitChildren(graph, node.ref, (ref, leaf) => node.children.push(place(ref, node.depth + 1, leaf)));
  }

  const siblingGap = 16;
  const layerGap = 48;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    const {width, height} = node.style.size;
    node.childSpan = node.children.reduce((total, child) => total + child.span + siblingGap, -siblingGap);
    node.span = Math.max(horizontal ? height : width, node.childSpan);
  }
  let across = 0;
  for (const root of rootNodes) { root.offset = across; across += root.span + siblingGap; }
  let along = 0;
  const starts = layers.map(length => { const start = along; along += length + layerGap; return start; });
  const objects = new Map();
  const edges = [];
  for (const node of nodes) {
    const {width, height} = node.style.size;
    const side = node.offset + (node.span - (horizontal ? height : width)) / 2;
    const x = horizontal ? starts[node.depth] : side;
    const y = horizontal ? side : starts[node.depth];
    objects.set(node.id, {id: node.id, x, y, width, height, angle: 0});
    let offset = node.offset + (node.span - node.childSpan) / 2;
    for (const child of node.children) {
      child.offset = offset;
      offset += child.span + siblingGap;
      edges.push([node.id, child.id]);
    }
  }
  const scene = edges.map(([from, to]) => {
    const a = objects.get(from), b = objects.get(to);
    const points = horizontal
      ? [[a.x + a.width, a.y + a.height / 2], [b.x, b.y + b.height / 2]]
      : [[a.x + a.width / 2, a.y + a.height], [b.x + b.width / 2, b.y]];
    return {id: allocateId(), kind: 'polyline', points, width: 1, color: '#76899a'};
  });
  const aliases = new Map();
  const duplicates = new Map();
  for (const node of nodes) {
    scene.push({objectId: node.id, ...node.style.binding});
    if (node.id !== node.ref) aliases.set(node.id, node.ref);
  }
  for (const [ref, ids] of byRef) if (ids.length > 1) duplicates.set(ref, ids);
  return {objects, scene, aliases, duplicates};
}
