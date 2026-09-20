import * as Y from 'yjs';

/**
 * Undo / redo in a collaborative document.
 *
 * The important property: undo must be *local*. If User A draws a circle and
 * User B presses Ctrl+Z, B must undo their own last action — not A's circle.
 * Yjs's `UndoManager` supports this through origin tracking: we tag every local
 * transaction with a per-client origin object and scope the manager to it, so
 * remote updates never enter this client's undo stack.
 *
 * `captureTimeout` groups rapid successive edits (dragging, typing) into one
 * undo step, which is what a user expects — otherwise a single drag would take
 * fifty presses to undo.
 */

export interface UndoManagerOptions {
  /** Grouping window in ms. 0 disables grouping. */
  captureTimeout?: number;
  /** Extra origins to treat as local (e.g. a tool-specific origin). */
  additionalOrigins?: unknown[];
  /** Maximum stack depth; older entries are discarded. */
  maxStackSize?: number;
}

export interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
  undoDepth: number;
  redoDepth: number;
}

export class CanvasHistory {
  /**
   * Identity object used as the transaction origin for every local edit.
   * An object (not a string) so it can never collide with another client's
   * origin after a round trip.
   */
  readonly localOrigin: { local: true; id: string };

  private readonly manager: Y.UndoManager;
  private readonly listeners = new Set<(state: UndoState) => void>();
  private readonly maxStackSize: number;

  constructor(
    doc: Y.Doc,
    scope: (Y.AbstractType<unknown> | Y.Map<unknown> | Y.Array<unknown> | Y.Text)[],
    options: UndoManagerOptions = {},
  ) {
    this.localOrigin = { local: true, id: Math.random().toString(36).slice(2) };
    this.maxStackSize = options.maxStackSize ?? 200;

    this.manager = new Y.UndoManager(scope, {
      trackedOrigins: new Set<unknown>([this.localOrigin, 'local', ...(options.additionalOrigins ?? [])]),
      captureTimeout: options.captureTimeout ?? 400,
      doc,
    });

    const notify = () => {
      this.trimStacks();
      this.emit();
    };

    this.manager.on('stack-item-added', notify);
    this.manager.on('stack-item-popped', notify);
    this.manager.on('stack-cleared', notify);
  }

  /**
   * Runs `fn` inside a transaction tagged as local, so it becomes undoable.
   * Nested calls collapse into one undo step, which is what makes a multi-object
   * operation ("delete selection") a single press to reverse.
   */
  transact<T>(doc: Y.Doc, fn: () => T): T {
    return doc.transact(fn, this.localOrigin);
  }

  /** Starts a new undo group even if the capture window is still open. */
  breakGroup(): void {
    this.manager.stopCapturing();
  }

  undo(): boolean {
    if (!this.manager.canUndo()) return false;
    this.manager.undo();
    return true;
  }

  redo(): boolean {
    if (!this.manager.canRedo()) return false;
    this.manager.redo();
    return true;
  }

  state(): UndoState {
    return {
      canUndo: this.manager.canUndo(),
      canRedo: this.manager.canRedo(),
      undoDepth: this.manager.undoStack.length,
      redoDepth: this.manager.redoStack.length,
    };
  }

  subscribe(listener: (state: UndoState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state());
    return () => this.listeners.delete(listener);
  }

  clear(): void {
    this.manager.clear();
  }

  destroy(): void {
    this.listeners.clear();
    this.manager.destroy();
  }

  private trimStacks(): void {
    // Long sessions can accumulate a large stack; each entry retains deleted
    // CRDT structs, so an unbounded stack is a slow memory leak.
    if (this.manager.undoStack.length > this.maxStackSize) {
      this.manager.undoStack.splice(0, this.manager.undoStack.length - this.maxStackSize);
    }
    if (this.manager.redoStack.length > this.maxStackSize) {
      this.manager.redoStack.splice(0, this.manager.redoStack.length - this.maxStackSize);
    }
  }

  private emit(): void {
    const state = this.state();
    for (const listener of this.listeners) listener(state);
  }
}

/** Creates a history manager scoped to a canvas document's object map. */
export function createCanvasHistory(doc: Y.Doc, options?: UndoManagerOptions): CanvasHistory {
  return new CanvasHistory(doc, [doc.getMap('objects')], options);
}
