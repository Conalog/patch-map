import type {PatchMapData} from './document.mjs';
import type {Editor} from './editor.mjs';
import type {StoredStructure} from './headless.mjs';

export interface FragmentMappings {
  structureIds?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  definitions?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  assets?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  /** Map palette root names; nested token paths remain intact. */
  palette?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
}
/** Capture selected records, endpoint/grid dependencies, and referenced appearance dictionaries. */
export function captureEditorFragment(
  records: Editor['records'], ids: Iterable<string>, authoredRows?: Iterable<StoredStructure>,
): PatchMapData;
/** Clone and rewrite only schema references. Attributes, metadata and local element IDs remain unchanged. */
export function remapEditorFragment(fragment: PatchMapData, mappings?: FragmentMappings): PatchMapData;
