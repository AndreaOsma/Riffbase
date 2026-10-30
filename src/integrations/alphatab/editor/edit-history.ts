/**
 * Undo / redo as score snapshots (alphaTab JSON) plus the cursor at that moment.
 * Snapshots are immutable strings, so restoring never shares objects with the live score.
 */

import type { Cursor } from "./score-ops";

interface Entry {
  json: string;
  cursor: Cursor;
}

export class EditHistory {
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];

  constructor(private readonly limit = 100) {}

  /** Record the state *before* an edit. */
  push(json: string, cursor: Cursor): void {
    this.undoStack.push({ json, cursor: { ...cursor } });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Swap the current state for the previous one; returns the state to show. */
  undo(currentJson: string, cursor: Cursor): Entry | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push({ json: currentJson, cursor: { ...cursor } });
    return prev;
  }

  redo(currentJson: string, cursor: Cursor): Entry | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push({ json: currentJson, cursor: { ...cursor } });
    return next;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
