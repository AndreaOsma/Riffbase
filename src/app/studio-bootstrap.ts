/**
 * Lightweight studio helpers for main.ts — must not import score/audio heavy modules.
 */

import { RS, SCORE_ZOOM_MAX, SCORE_ZOOM_MIN } from "./rehearsal-state";

export function clampScoreZoom(next: number): number {
  return Math.min(SCORE_ZOOM_MAX, Math.max(SCORE_ZOOM_MIN, next));
}

export function ensureContextMenuUnlocked(): void {
  if (!RS.rightClickUnlocked) {
    document.addEventListener(
      "contextmenu",
      (ev) => {
        ev.stopPropagation();
      },
      true,
    );
    RS.rightClickUnlocked = true;
  }
}

export function applyPersistedScoreZoom(session: { zoom?: number }): void {
  if (typeof session.zoom === "number" && Number.isFinite(session.zoom)) {
    RS.scoreZoom = session.zoom;
  }
  RS.scoreZoom = clampScoreZoom(RS.scoreZoom);
}

export function resetStudioTransientUi(): void {
  const tuner = document.getElementById("tuner-overlay");
  if (tuner) {
    tuner.hidden = true;
    tuner.style.display = "none";
  }
}
