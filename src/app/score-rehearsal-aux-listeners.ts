/**
 * Extra DOM listeners for score rehearsal (shortcuts, resize, global cleanup).
 */

import { t } from "../i18n";
import { writeRehearsalPrefs } from "../utils/rehearsal-prefs";
import { RS } from "./rehearsal-state";
import {
  applyScoreZoom,
  dockWavesurferPlayPause,
  loadAudioFromUrl,
  persistScore,
  pulseBeat,
  stopAutoScroll,
  stopTuningTone,
  playTuningTone,
  updateMeasureDisplay,
} from "./rehearsal-session";
import { toggleTabCanvasMetronome } from "./tab-practice-tools";

/** Section jump/loop, auto-scroll, save, local audio, tuning, global score shortcuts. */
export function registerScoreRehearsalAuxListeners(opts: { bp: HTMLButtonElement | null }): void {
  const { bp } = opts;

  document.getElementById("btn-jump-section")?.addEventListener("click", () => {
    const sectionSelect = document.getElementById("sel-loop-section") as HTMLSelectElement | null;
    if (!sectionSelect || !sectionSelect.value) return;
    const selectedIdx = Number.parseInt(sectionSelect.value, 10);
    const section = RS.rehearsalSections[selectedIdx];
    if (!section) return;
    const m = RS.osmdAdapter?.jumpToMeasure(section.startMeasure, section.endMeasure);
    if (typeof m === "number") updateMeasureDisplay(m);
  });
  document.getElementById("btn-loop-section")?.addEventListener("click", (evt) => {
    const button = evt.currentTarget as HTMLButtonElement;
    const sectionSelect = document.getElementById("sel-loop-section") as HTMLSelectElement | null;
    if (!sectionSelect || !sectionSelect.value) {
      RS.sectionLoopEnabled = false;
      RS.activeSectionLoop = null;
      writeRehearsalPrefs({ lastLoopSectionIdx: -1 });
      button.textContent = t("scoreLoop");
      return;
    }
    const selectedIdx = Number.parseInt(sectionSelect.value, 10);
    const section = RS.rehearsalSections[selectedIdx];
    if (!section) return;
    writeRehearsalPrefs({ lastLoopSectionIdx: selectedIdx });
    RS.sectionLoopEnabled = !RS.sectionLoopEnabled;
    RS.activeSectionLoop = RS.sectionLoopEnabled ? { startMeasure: section.startMeasure, endMeasure: section.endMeasure } : null;
    button.textContent = RS.sectionLoopEnabled ? t("scoreLoopOn") : t("scoreLoop");
    if (RS.sectionLoopEnabled) {
      RS.osmdAdapter?.jumpToMeasure(section.startMeasure, section.endMeasure);
    }
  });
  document.getElementById("btn-auto-scroll")?.addEventListener("click", (evt) => {
    const button = evt.currentTarget as HTMLButtonElement;
    if (RS.autoScrollTimer !== null) {
      stopAutoScroll(button);
      return;
    }
    button.textContent = t("scoreStopScroll");
    const beatMs = 60000 / Math.max(40, RS.rehearsalBpm);
    const measureMs = Math.max(180, beatMs * 4);
    RS.autoScrollTimer = window.setInterval(() => {
      pulseBeat();
      if (!RS.osmdAdapter) return;
      if (RS.sectionLoopEnabled && RS.activeSectionLoop) {
        const current = RS.osmdAdapter.getCurrentMeasureNumber() ?? RS.activeSectionLoop.startMeasure;
        if (current >= RS.activeSectionLoop.endMeasure) {
          updateMeasureDisplay(RS.osmdAdapter.jumpToMeasure(RS.activeSectionLoop.startMeasure, RS.activeSectionLoop.endMeasure));
          return;
        }
      }
      updateMeasureDisplay(RS.osmdAdapter.nextMeasure());
    }, measureMs);
  });
  document.getElementById("btn-save-score")?.addEventListener("click", () => {
    void persistScore(false);
  });
  document.getElementById("file-audio")?.addEventListener("change", (evt: Event) => {
    const input = evt.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (RS.localAudioObjectUrl) URL.revokeObjectURL(RS.localAudioObjectUrl);
    const audioUrl = URL.createObjectURL(file);
    RS.localAudioObjectUrl = audioUrl;
    void loadAudioFromUrl(audioUrl).then(() => { if (bp) bp.disabled = false; });
  });
  document.getElementById("tune-e")?.addEventListener("click", () => playTuningTone(82.41));
  document.getElementById("tune-eb")?.addEventListener("click", () => playTuningTone(77.78));
  document.getElementById("tune-dropd")?.addEventListener("click", () => playTuningTone(73.42));
  document.getElementById("tune-stop")?.addEventListener("click", () => stopTuningTone());
  const scoreKeydown = (ev: KeyboardEvent) => {
    const target = ev.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
    if (target?.closest("#tab-canvas-view, #score-doc-view, .notation-measures-board, .tab-measure-hitlayer, #tab-canvas-editor")) return;
    if (ev.key === "[") { ev.preventDefault(); updateMeasureDisplay(RS.osmdAdapter?.previousMeasure() ?? null); }
    if (ev.key === "]") { ev.preventDefault(); updateMeasureDisplay(RS.osmdAdapter?.nextMeasure() ?? null); }
    if (ev.key === "+" || ev.key === "=") { ev.preventDefault(); RS.scoreZoom += 0.1; void applyScoreZoom(); }
    if (ev.key === "-" || ev.key === "_") { ev.preventDefault(); RS.scoreZoom -= 0.1; void applyScoreZoom(); }
    if (ev.key === "0") { ev.preventDefault(); RS.scoreZoom = 1; void applyScoreZoom(); }
    if (ev.key.toLowerCase() === "p") { ev.preventDefault(); dockWavesurferPlayPause(); }
    if (ev.key.toLowerCase() === "m") {
      ev.preventDefault();
      const btn = document.getElementById("btn-tab-canvas-metro") as HTMLButtonElement | null;
      if (btn) toggleTabCanvasMetronome(btn);
    }
  };
  document.addEventListener("keydown", scoreKeydown);
  RS.detachScoreShortcuts = () => document.removeEventListener("keydown", scoreKeydown);
}
