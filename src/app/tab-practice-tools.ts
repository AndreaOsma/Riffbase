/**
 * Tab canvas practice: metronome + speed trainer synced with AlphaTab playback.
 */

import { refreshRehearsalControls, startMetronome, stopMetronome, updateRampUI } from "./rehearsal-session";
import { RS } from "./rehearsal-state";
import { icon } from "../utils/icons";

let canvasRampBarCount = 0;
let lastRampMeasure = -1;
/** BPM written into the AlphaTex at load; speed factor = current BPM / this. */
let canvasBaseBpm = 120;

export function resetCanvasSpeedTrainer(baseBpm = RS.rehearsalBpm): void {
  canvasRampBarCount = 0;
  lastRampMeasure = -1;
  canvasBaseBpm = Math.max(1, baseBpm);
}

/** Playback speed that makes the loaded tab sound at `RS.rehearsalBpm`, scaled by the audio speed. */
export function canvasPlaybackSpeed(): number {
  return (RS.rehearsalBpm / canvasBaseBpm) * (RS.audioSpeed || 1);
}

/** Called on every playback position update; ramps tempo once per completed group of bars. */
export function onCanvasPlaybackBeat(measureIndex: number): void {
  if (!RS.bpmRampActive || !RS.atCanvasRenderer) return;
  if (measureIndex === lastRampMeasure) return;
  const first = lastRampMeasure < 0;
  lastRampMeasure = measureIndex;
  if (first) return;
  canvasRampBarCount += 1;
  if (canvasRampBarCount < RS.bpmRampBarsPerStep) {
    updateRampUI();
    return;
  }
  canvasRampBarCount = 0;
  const next = RS.rehearsalBpm + RS.bpmRampStep;
  if (next >= RS.bpmRampTarget) {
    RS.rehearsalBpm = RS.bpmRampTarget;
    RS.bpmRampActive = false;
  } else {
    RS.rehearsalBpm = next;
  }
  refreshRehearsalControls();
  updateRampUI();
  RS.atCanvasRenderer.setPlaybackSpeed(canvasPlaybackSpeed());
}

export function toggleTabCanvasMetronome(button: HTMLButtonElement): void {
  if (RS.metronomeTimer !== null) {
    stopMetronome(button);
    button.innerHTML = icon("metronome");
    return;
  }
  button.innerHTML = icon("stop");
  startMetronome(button);
}

export function startTabSpeedTrainer(): void {
  const targetInput = document.getElementById("tab-bpm-ramp-target") as HTMLInputElement | null;
  const stepInput = document.getElementById("tab-bpm-ramp-step") as HTMLInputElement | null;
  const barsInput = document.getElementById("tab-bpm-ramp-bars") as HTMLInputElement | null;
  const target = parseInt(targetInput?.value ?? "140", 10);
  const step = parseInt(stepInput?.value ?? "5", 10);
  const bars = parseInt(barsInput?.value ?? "2", 10);
  if (!target || target <= RS.rehearsalBpm) return;
  RS.bpmRampTarget = target;
  RS.bpmRampStep = Math.max(1, step);
  RS.bpmRampBarsPerStep = Math.max(1, bars);
  RS.bpmRampActive = true;
  canvasRampBarCount = 0;
  lastRampMeasure = -1;
  updateRampUI();
  const metro = document.getElementById("btn-tab-canvas-metro") as HTMLButtonElement | null;
  if (metro && RS.metronomeTimer === null) toggleTabCanvasMetronome(metro);
}

export function stopTabSpeedTrainer(): void {
  RS.bpmRampActive = false;
  canvasRampBarCount = 0;
  lastRampMeasure = -1;
  updateRampUI();
}
