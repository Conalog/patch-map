import type {PatchMapData} from './document.mjs';
export interface FragmentMappings {
  structureIds?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  definitions?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  assets?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  /** Map palette root names; nested token paths remain intact. */
  palette?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  /** Allocate fresh dictionary names for conflicts in the destination. */
  createId?: () => string;
}

export interface Fragments {
  capture(ids: Iterable<string>): PatchMapData;
  remap(fragment: PatchMapData, mappings?: FragmentMappings): PatchMapData;
}
