import {projectTree, visitTreeRefs} from './tree-view.mjs';
import {allowed, array, check, record, resolveBindings} from './layout-bindings.mjs';
export {storedAppearanceKey, validateElementContext, overrideDefinition, sameStoredAppearance,
  createDefinitionOverride, requiresImageAsset, normalizeStoredLine, normalizeStoredElement} from './layout-bindings.mjs';

export function compileStoredAppearance(input, graph, selectedView, paletteOverrides, layoutIndex) {
  check(['treeView','layoutView'].includes(selectedView) && record(input?.[selectedView]), 'UNKNOWN_VIEW');
  const layoutScene = [];
  const {gridAppearance, appearance, assets, colors, registered, missingAssets, binding, requireAssets, used, cellStyleFields} =
    resolveBindings(input, graph, paletteOverrides, layoutIndex, layoutScene);
  const exists = ref => graph.objects.has(ref) || graph.grids.has(ref) || graph.relations.has(ref);
  const structural = ref => exists(ref) || graph.polylines.has(ref) || graph.hierarchies.has(ref);
  let nextId = 0;
  function allocateId() {
    let name;
    do { name = '@view/' + nextId++; } while (structural(name) || used.has(name));
    used.add(name);
    return name;
  }
  let projection;
  if (appearance.treeView !== undefined) {
    const tree = appearance.treeView;
    allowed(tree, ['direction','roots','nodes','defaultNode'], 'INVALID_TREE_VIEW');
    check(['left-to-right','top-to-bottom'].includes(tree.direction ?? 'left-to-right'), 'INVALID_TREE_DIRECTION');
    allowed(tree.defaultNode, ['definition','elements','size','overrides','interactive','visible'], 'INVALID_DEFAULT_NODE');
    function nodeSize(size) {
      check(record(size) && ['width','height'].every(k=>Number.isFinite(size[k]) && size[k]>0), 'INVALID_TREE_SIZE');
      return size;
    }
    const base = {binding:binding(tree.defaultNode, 'appearance.treeView.defaultNode'), size:nodeSize(tree.defaultNode.size)};
    const roots = new Set();
    for (const ref of array(tree.roots ?? [], 'INVALID_TREE_ROOTS')) {
      check(exists(ref) && !graph.parents.has(ref) && !roots.has(ref), 'INVALID_TREE_ROOT');
      roots.add(ref);
    }
    const styles = new Map();
    let incomplete = missingAssets.has(base.binding.definition);
    for (const node of array(tree.nodes ?? [], 'INVALID_TREE_NODES')) {
      allowed(node, ['ref','size',...cellStyleFields], 'INVALID_TREE_NODE');
      check(exists(node.ref) && !styles.has(node.ref), 'INVALID_TREE_NODE_REF');
      if (node.size !== undefined) allowed(node.size,['width','height'],'INVALID_TREE_SIZE');
      const style = binding(node, `appearance.treeView.nodes[${node.ref}]`, registered[base.binding.definition]);
      const def = registered[style.definition];
      for (const key of ['visible','interactive']) {
        const specific = node.overrides?.[key] ?? (node.definition !== undefined ? def[key] : undefined);
        style[key] = node[key] ?? specific ?? base.binding[key];
      }
      styles.set(node.ref,{binding:style,size:nodeSize({...base.size,...node.size})});
      incomplete ||= missingAssets.has(style.definition);
    }
    const nodeStyle = ref => {
      const style = styles.get(ref) ?? base;
      requireAssets(style.binding);
      return style;
    };
    if (selectedView === 'treeView') projection = projectTree(graph, tree, nodeStyle, allocateId);
    else if (incomplete) visitTreeRefs(graph, tree, nodeStyle);
  }
  if (!projection) {
    projection = {objects:graph.objects, scene:layoutScene, gridAppearance};
  }
  return {...projection, colors, appearance:{assets,definitions:registered,scene:projection.scene}};
}
