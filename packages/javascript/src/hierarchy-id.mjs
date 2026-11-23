import {v5 as uuidv5} from 'uuid';

const hierarchyNamespace = 'daf163e9-4aa6-428d-8532-9f61d9694715';

export function allocateHierarchyId(target, ids) {
  // Each child has at most one parent. Use the child to keep the ID stable on reparenting.
  let attempt = 0;
  let id;
  do {
    id = uuidv5(JSON.stringify([target, attempt++]), hierarchyNamespace);
  } while (ids.has(id));
  ids.add(id);
  return id;
}
