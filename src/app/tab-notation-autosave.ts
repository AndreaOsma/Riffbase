/**
 * Debounced in-memory MusicXML sync + score autosave (like lyrics debounce).
 */

import { syncTabEditorToMusicXml } from "./notation-view";
import { setScoreDirtyState } from "./rehearsal-session";
import { RS } from "./rehearsal-state";
import { writeSessionState } from "../utils/session-storage";

let memorySyncTimer: number | null = null;

/** Tab canvas changed: mark dirty, sync to RS.currentScoreXml, optional score strip. */
export function markTabNotationEdited(): void {
  setScoreDirtyState(true);
  persistTabDraftLocal();

  if (memorySyncTimer !== null) window.clearTimeout(memorySyncTimer);
  memorySyncTimer = window.setTimeout(() => {
    memorySyncTimer = null;
    syncTabEditorToMusicXml();
    if (RS.scoreOverlayVisible) {
      void import("./score-measure-strip").then(({ scheduleScoreMeasureStripRefresh }) =>
        scheduleScoreMeasureStripRefresh(),
      );
    }
    if (RS.lyricsOverlayVisible) {
      void import("./lyrics-measure-strip").then(({ scheduleLyricsMeasureStripRefresh }) =>
        scheduleLyricsMeasureStripRefresh(),
      );
    }
  }, 450);
}

export function flushTabNotationMemorySync(): void {
  if (memorySyncTimer !== null) {
    window.clearTimeout(memorySyncTimer);
    memorySyncTimer = null;
  }
  syncTabEditorToMusicXml();
}

export function persistTabDraftLocal(): void {
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  if (!tabEditor?.value.trim() || !RS.currentTrackId) return;
  writeSessionState({
    tabDraftTrackId: RS.currentTrackId,
    tabDraftText: tabEditor.value,
  });
}
