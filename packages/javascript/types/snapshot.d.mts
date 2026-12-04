import type {StoredDocument} from './document.mjs';

export type {StoredDocument};

export interface SnapshotDefinitionSharing {
  readonly version: 1;
  readonly linkedDefinitions: readonly string[];
  readonly storageDefinitions: readonly string[];
}

/** Reads recognized sharing metadata. Unlisted definitions have unknown intent. */
export function readSnapshotDefinitionSharing(document: StoredDocument): SnapshotDefinitionSharing | undefined;

export interface SnapshotOptions {
  /** Re-encode eligible appearances when the resulting document is smaller. */
  compactAppearance?: boolean;
}

/** Validate and detach a complete authored PatchMap v1 document for persistence. */
export function snapshotDocument(document: StoredDocument, options?: SnapshotOptions): StoredDocument;
