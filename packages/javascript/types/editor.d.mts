import type {StoredDocument} from './document.mjs';
import type {Viewer, ViewerOptions} from './index.mjs';

export type EditorOperation =
  | {type: 'move'; id: string; x: number; y: number}
  | {type: 'set-string-members'; id: string; memberIds: readonly string[]};

export interface EditorChange {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export type EditorOptions = Omit<ViewerOptions, keyof StoredDocument | 'view'>;

export interface ExportDocumentOptions {
  /** Re-encode appearance when the resulting v1 document is smaller. */
  compactAppearance?: boolean;
}

export interface Editor extends Pick<Viewer, 'structure' | 'camera' | 'selection' | 'interaction' | 'highlight' | 'on' | 'ready' | 'dispose'> {
  /** Apply all operations as one undo step. Returns false for no change. */
  transaction(operations: readonly EditorOperation[]): boolean;
  undo(): boolean;
  redo(): boolean;
  /** Return a detached v1 document containing the last committed edit. */
  exportDocument(options?: ExportDocumentOptions): StoredDocument;
  onChange(listener: (change: EditorChange) => void): () => void;
}

export function createEditor(host: HTMLElement, drawing: StoredDocument, options?: EditorOptions): Editor;
