export const sharingKey = 'patchMapEditor';

export function readSnapshotDefinitionSharing(document) {
  if (!Object.hasOwn(document.metadata ?? {}, sharingKey)) return;
  const sharing = document.metadata?.[sharingKey];
  if (sharing?.version !== 1 || !Array.isArray(sharing.linkedDefinitions) || !Array.isArray(sharing.storageDefinitions) ||
      Object.keys(sharing).length !== 3) return;
  const names = [...sharing.linkedDefinitions, ...sharing.storageDefinitions];
  const definitions = document.appearance.definitions ?? {};
  if (new Set(names).size !== names.length || names.some(name =>
    typeof name !== 'string' || !Object.hasOwn(definitions, name))) return;
  return {
    version: 1,
    linkedDefinitions: [...sharing.linkedDefinitions],
    storageDefinitions: [...sharing.storageDefinitions],
  };
}
