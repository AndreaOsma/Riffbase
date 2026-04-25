/**
 * Transport toolbar for score rehearsal: metronome, scroll, tuning, dock.
 */

import { RS } from "./rehearsal-state";
import {
  applyScoreZoom,
  goToNotationCursorPosition,
  openTeleprompter,
  refreshNotationCursorUi,
  refreshScorePageUi,
  refreshRehearsalControls,
  startMetronome,
  stopMetronome,
  updateMeasureDisplay,
} from "./rehearsal-session";

/** Zoom, measure navigation, live mode, click / BPM, teleprompter. */
export function registerScoreRehearsalTransportListeners(): void {
  const hp = () => RS.wavesurfer?.playPause();
  document.getElementById("btn-play")?.addEventListener("click", hp);
  document.getElementById("btn-prev-measure")?.addEventListener("click", () =>
    updateMeasureDisplay(RS.osmdAdapter?.previousMeasure() ?? null)
  );
  document.getElementById("btn-next-measure")?.addEventListener("click", () =>
    updateMeasureDisplay(RS.osmdAdapter?.nextMeasure() ?? null)
  );
  document.getElementById("btn-prev-page")?.addEventListener("click", () => {
    RS.osmdAdapter?.previousPage();
    refreshScorePageUi();
  });
  document.getElementById("btn-next-page")?.addEventListener("click", () => {
    RS.osmdAdapter?.nextPage();
    refreshScorePageUi();
  });
  document.getElementById("btn-zoom-in-inline")?.addEventListener("click", () => {
    RS.scoreZoom += 0.1;
    void applyScoreZoom();
  });
  document.getElementById("btn-zoom-out-inline")?.addEventListener("click", () => {
    RS.scoreZoom -= 0.1;
    void applyScoreZoom();
  });
  document.getElementById("btn-zoom-reset")?.addEventListener("click", () => {
    RS.scoreZoom = 1;
    void applyScoreZoom();
  });
  document.getElementById("btn-live-mode")?.addEventListener("click", () => {
    RS.liveModeEnabled = !RS.liveModeEnabled;
    document.body.classList.toggle("live-mode", RS.liveModeEnabled);
  });
  document.getElementById("btn-click-track")?.addEventListener("click", (evt) => {
    startMetronome(evt.currentTarget as HTMLButtonElement);
  });
  document.getElementById("btn-bpm-half")?.addEventListener("click", () => {
    RS.rehearsalBpm = Math.max(40, Math.round(RS.rehearsalBpm / 2));
    refreshRehearsalControls();
    if (RS.metronomeTimer !== null) {
      const btn = document.getElementById("btn-click-track") as HTMLButtonElement | null;
      if (btn) {
        stopMetronome(btn);
        startMetronome(btn);
      }
    }
  });
  document.getElementById("btn-bpm-double")?.addEventListener("click", () => {
    RS.rehearsalBpm = Math.min(280, Math.round(RS.rehearsalBpm * 2));
    refreshRehearsalControls();
    if (RS.metronomeTimer !== null) {
      const btn = document.getElementById("btn-click-track") as HTMLButtonElement | null;
      if (btn) {
        stopMetronome(btn);
        startMetronome(btn);
      }
    }
  });
  document.getElementById("btn-teleprompter")?.addEventListener("click", openTeleprompter);
  const btnViewScore = document.getElementById("btn-view-score") as HTMLButtonElement | null;
  const btnViewTab = document.getElementById("btn-view-tab") as HTMLButtonElement | null;
  const scorePanel = document.getElementById("score-view-panel") as HTMLElement | null;
  const tabPanel = document.getElementById("tab-view-panel") as HTMLElement | null;
  const notationCursorRange = document.getElementById("notation-cursor-range") as HTMLInputElement | null;
  const applyMode = (mode: "score" | "tab") => {
    RS.notationViewMode = mode;
    if (scorePanel) scorePanel.style.display = mode === "score" ? "" : "none";
    if (tabPanel) tabPanel.style.display = mode === "tab" ? "" : "none";
    if (btnViewScore) btnViewScore.className = mode === "score" ? "btn btn-primary btn-compact" : "btn btn-ghost btn-compact";
    if (btnViewTab) btnViewTab.className = mode === "tab" ? "btn btn-primary btn-compact" : "btn btn-ghost btn-compact";
    if (mode === "score") refreshScorePageUi();
    refreshNotationCursorUi();
  };
  notationCursorRange?.addEventListener("input", () => {
    const target = Number.parseInt(notationCursorRange.value || "1", 10) || 1;
    goToNotationCursorPosition(target);
  });
  btnViewScore?.addEventListener("click", () => {
    applyMode("score");
  });
  btnViewTab?.addEventListener("click", () => {
    applyMode("tab");
  });
  applyMode("score");
}
