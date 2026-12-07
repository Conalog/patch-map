import type {StoredDocument} from './document.mjs';

export type EditorOperation =
  | {type: 'move'; id: string; x: number; y: number}
  | {type: 'set-string-members'; id: string; memberIds: readonly string[]};

export interface EditorChange {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export interface Editor {
  /** Apply all operations as one undo step. Returns false for no change. */
  transaction(operations: readonly EditorOperation[]): boolean;
  undo(): boolean;
  redo(): boolean;
  /** Return a detached document containing the current authored state. */
  exportDocument(): StoredDocument;
  onChange(listener: (change: EditorChange) => void): () => void;
}

export function createEditor(document: StoredDocument): Editor;
