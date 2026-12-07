import type {StoredDocument} from './document.mjs';

export type EditorOperation =
  | {type: 'move'; id: string; x: number; y: number}
  | {type: 'set-string-members'; id: string; memberIds: readonly string[]};

export interface Editor {
  /** Apply all operations as one undo step. Returns false for no change. */
  transaction(operations: readonly EditorOperation[]): boolean;
  undo(): boolean;
  redo(): boolean;
  /** Return a detached document containing the current authored state. */
  exportDocument(): StoredDocument;
}

export function createEditor(document: StoredDocument): Editor;
