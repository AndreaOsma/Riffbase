/**
 * Per-measure lyrics document; UI columns live in notation-measure-overlay.
 */

import type { TabEditorCanvas } from "../osmd/TabEditorCanvas";
import {
  ensureMeasuresFilledFromSections,
  parseLyricsDocument,
  resizeMeasures,
  serializeLyricsDocument,
  type LyricsDocumentV2,
} from "../utils/lyrics-timeline";
import { RS } from "./rehearsal-state";
import { markLyricsTimelineEdited } from "./lyrics-notation-autosave";
import {
  highlightOverlayMeasures,
  refreshMeasureOverlay,
  scheduleMeasureOverlayRefresh,
  setOverlayActiveMeasure,
} from "./notation-measure-overlay";

let doc: LyricsDocumentV2 = { version: 2, measures: [], sections: [] };

function getEditor(): TabEditorCanvas | null {
  return RS.tabCanvasEditor as TabEditorCanvas | null;
}

export function getLyricsTimelineDocument(): LyricsDocumentV2 {
  return doc;
}

export function loadLyricsTimelineFromRaw(raw: string, measureCountHint?: number): void {
  doc = ensureMeasuresFilledFromSections(parseLyricsDocument(raw, measureCountHint));
}

export function syncLyricsTimelineMeasureCount(count: number): void {
  doc = resizeMeasures(doc, count);
}

export function applyLyricsDocFromOverlay(): void {
  RS.currentSongLyricsRaw = serializeLyricsDocument(doc);
  markLyricsTimelineEdited();
  void import("./rehearsal-session").then(({ rerenderLyricsPanel }) => rerenderLyricsPanel());
}

export function clearLyricsMeasureStrip(): void {
  document.getElementById("tab-preview-panel")?.classList.remove("notation-sheet--lyrics-on");
  void refreshMeasureOverlay();
}

export function highlightLyricsMeasure(measure1: number, opts?: { scroll?: boolean }): void {
  setOverlayActiveMeasure(measure1);
  highlightOverlayMeasures(measure1, opts);
}

export async function refreshLyricsMeasureStrip(): Promise<void> {
  const editor = getEditor();
  const measureCount = editor?.getMeasureCount() ?? doc.measures.length;
  if (measureCount > 0) {
    doc = ensureMeasuresFilledFromSections(resizeMeasures(doc, measureCount));
  }

  if (!RS.lyricsOverlayVisible) {
    document.getElementById("tab-preview-panel")?.classList.remove("notation-sheet--lyrics-on");
    await refreshMeasureOverlay();
    return;
  }

  document.getElementById("tab-preview-panel")?.classList.add("notation-sheet--lyrics-on");
  await refreshMeasureOverlay();
}

export function scheduleLyricsMeasureStripRefresh(): void {
  scheduleMeasureOverlayRefresh();
}
