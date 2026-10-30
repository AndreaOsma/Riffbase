/**
 * Transport toolbar for score rehearsal: metronome, scroll, tuning, dock.
 */

import { RS } from "./rehearsal-state";
import {
  applyScoreZoom,
  clearLoop,
  openTeleprompter,
  playCountIn,
  refreshRehearsalControls,
  setLoopA,
  setLoopB,
  setPlaybackSpeed,
  startMetronome,
  stopMetronome,
  updateMeasureDisplay,
  updateRampUI,
} from "./rehearsal-session";
import type { TabEditorCanvas } from "../osmd/TabEditorCanvas";
import { bindScoreOverlayToggles, refreshAlphaTabControls } from "./notation-view";

function stepCanvasMeasure(delta: number): void {
  const doc = RS.scoreDocEditor;
  if (doc) {
    const next = Math.max(1, Math.min(doc.getMeasureCount(), doc.getEditorStatus().measure + delta));
    doc.goToMeasure(next);
    updateMeasureDisplay(next);
    return;
  }
  const editor = RS.tabCanvasEditor as TabEditorCanvas | null;
  if (!editor) {
    updateMeasureDisplay(
      delta < 0 ? RS.osmdAdapter?.previousMeasure() ?? null : RS.osmdAdapter?.nextMeasure() ?? null,
    );
    return;
  }
  const st = editor.getEditorStatus();
  const total = editor.getMeasureCount();
  const next = Math.max(1, Math.min(total, st.measure + delta));
  editor.goToMeasure(next);
  updateMeasureDisplay(next);
}

function updateSpeedUI(speed: number): void {
  const pct = Math.round(speed * 100);
  const display = document.getElementById("ws-speed-display");
  if (display) display.textContent = `${pct}%`;
  const slider = document.getElementById("ws-speed-slider") as HTMLInputElement | null;
  if (slider) slider.value = String(pct);
  document.querySelectorAll<HTMLButtonElement>(".ws-speed-btn").forEach((b) => {
    const btnSpeed = parseFloat(b.dataset.speed ?? "1");
    b.classList.toggle("btn-primary", Math.abs(btnSpeed - speed) < 0.01);
    b.classList.toggle("btn-ghost", Math.abs(btnSpeed - speed) >= 0.01);
  });
}

/** Zoom, measure navigation, live mode, click / BPM, teleprompter. */
export function registerScoreRehearsalTransportListeners(): void {
  const hp = () => {
    const ws = RS.wavesurfer;
    if (!ws) return;
    if (ws.isPlaying() || RS.songCountInBeats <= 0) {
      void ws.playPause();
      return;
    }
    playCountIn(RS.rehearsalBpm, RS.songCountInBeats, () => void ws.play());
  };
  document.getElementById("btn-play")?.addEventListener("click", hp);
  bindScoreOverlayToggles();
  document.getElementById("btn-prev-measure")?.addEventListener("click", () => stepCanvasMeasure(-1));
  document.getElementById("btn-next-measure")?.addEventListener("click", () => stepCanvasMeasure(1));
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
  document.getElementById("btn-teleprompter")?.addEventListener("click", () => openTeleprompter());
  document.getElementById("btn-bpm-half")?.addEventListener("click", () => {
    RS.rehearsalBpm = Math.max(40, Math.round(RS.rehearsalBpm / 2));
    refreshRehearsalControls();
    if (RS.metronomeTimer !== null) {
      const btn = document.getElementById("btn-tab-canvas-metro") as HTMLButtonElement | null;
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
      const btn = document.getElementById("btn-tab-canvas-metro") as HTMLButtonElement | null;
      if (btn) {
        stopMetronome(btn);
        startMetronome(btn);
      }
    }
  });

  // --- Backing track: speed presets ---
  document.querySelectorAll<HTMLButtonElement>(".ws-speed-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const speed = parseFloat(btn.dataset.speed ?? "1");
      if (!isNaN(speed)) {
        RS.audioSpeed = speed;
        setPlaybackSpeed(speed);
        updateSpeedUI(speed);
      }
    });
  });

  // --- Backing track: speed slider ---
  const wsSlider = document.getElementById("ws-speed-slider") as HTMLInputElement | null;
  wsSlider?.addEventListener("input", () => {
    const speed = parseFloat(wsSlider.value) / 100;
    RS.audioSpeed = speed;
    setPlaybackSpeed(speed);
    updateSpeedUI(speed);
  });

  // --- Backing track: A-B loop ---
  document.getElementById("dock-loop-a")?.addEventListener("click", () => setLoopA());
  document.getElementById("dock-loop-b")?.addEventListener("click", () => setLoopB());
  document.getElementById("btn-loop-clear")?.addEventListener("click", () => clearLoop());

  // --- BPM Ramp toggle ---
  document.getElementById("btn-bpm-ramp-toggle")?.addEventListener("click", () => {
    const panel = document.getElementById("bpm-ramp-panel");
    if (panel) panel.style.display = panel.style.display === "none" ? "" : "none";
  });

  // --- BPM Ramp start/stop ---
  document.getElementById("btn-bpm-ramp-start")?.addEventListener("click", () => {
    const targetInput = document.getElementById("bpm-ramp-target") as HTMLInputElement | null;
    const stepInput = document.getElementById("bpm-ramp-step") as HTMLInputElement | null;
    const barsInput = document.getElementById("bpm-ramp-bars") as HTMLInputElement | null;
    const target = parseInt(targetInput?.value ?? "120", 10);
    const step = parseInt(stepInput?.value ?? "5", 10);
    const bars = parseInt(barsInput?.value ?? "2", 10);
    if (!target || target <= RS.rehearsalBpm) return;
    RS.bpmRampTarget = target;
    RS.bpmRampStep = Math.max(1, step);
    RS.bpmRampBarsPerStep = Math.max(1, bars);
    RS.bpmRampBeatCount = 0;
    RS.bpmRampActive = true;
    document.getElementById("btn-bpm-ramp-start")!.style.display = "none";
    const stopRampBtn = document.getElementById("btn-bpm-ramp-stop");
    if (stopRampBtn) stopRampBtn.style.display = "";
    updateRampUI();
    // Start metronome if not running
    const clickBtn = document.getElementById("btn-tab-canvas-metro") as HTMLButtonElement | null;
    if (clickBtn && RS.metronomeTimer === null) startMetronome(clickBtn);
  });

  document.getElementById("btn-bpm-ramp-stop")?.addEventListener("click", () => {
    RS.bpmRampActive = false;
    document.getElementById("btn-bpm-ramp-stop")!.style.display = "none";
    const startRampBtn = document.getElementById("btn-bpm-ramp-start");
    if (startRampBtn) startRampBtn.style.display = "";
    updateRampUI();
  });

  // Refresh track list whenever the GP view becomes visible
  new MutationObserver(() => {
    const gpView = document.getElementById("at-gp-view");
    if (gpView && gpView.style.display !== "none") refreshAlphaTabControls();
  }).observe(document.getElementById("at-gp-view") ?? document.body, {
    attributes: true, attributeFilter: ["style"],
  });
}
