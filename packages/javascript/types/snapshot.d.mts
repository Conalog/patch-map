import type {StoredDocument} from './document.mjs';

export type {StoredDocument};

/** Validate and detach a complete authored PatchMap v1 document for persistence. */
export function snapshotDocument(document: StoredDocument): StoredDocument;
