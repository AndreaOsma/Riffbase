/**
 * Per-measure score cells aligned above tab (via notation-measure-overlay).
 */

import {
  clearMeasureOverlay,
  highlightOverlayMeasures,
  refreshMeasureOverlay,
  scheduleMeasureOverlayRefresh,
  setOverlayActiveMeasure,
} from "./notation-measure-overlay";
import { RS } from "./rehearsal-state";

let activeMeasure = 1;

export function scheduleScoreMeasureStripRefresh(): void {
  if (!RS.scoreOverlayVisible) return;
  scheduleMeasureOverlayRefresh();
}

export function clearScoreMeasureStrip(): void {
  document.getElementById("notation-score-measures-row")?.setAttribute("hidden", "");
  document.getElementById("tab-preview-panel")?.classList.remove("notation-sheet--score-on");
  void refreshMeasureOverlay();
}

export function highlightScoreMeasure(measure1: number, opts?: { scroll?: boolean }): void {
  activeMeasure = Math.max(1, measure1);
  setOverlayActiveMeasure(measure1);
  highlightOverlayMeasures(measure1, opts);
}

export async function refreshScoreMeasureStrip(): Promise<void> {
  if (!RS.scoreOverlayVisible || !RS.currentScoreXml.trim()) {
    document.getElementById("tab-preview-panel")?.classList.remove("notation-sheet--score-on");
    await refreshMeasureOverlay();
    return;
  }
  await refreshMeasureOverlay();
  highlightScoreMeasure(activeMeasure);
}
