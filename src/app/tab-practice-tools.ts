/**
 * Tab canvas practice: metronome + speed trainer synced with AlphaTab playback.
 */

import { refreshRehearsalControls, startMetronome, stopMetronome, updateRampUI } from "./rehearsal-session";
import { RS } from "./rehearsal-state";

let canvasRampBeatCount = 0;

export function resetCanvasSpeedTrainer(): void {
  canvasRampBeatCount = 0;
}

export function onCanvasPlaybackBeat(beatIndex: number): void {
  if (!RS.bpmRampActive || !RS.atCanvasRenderer) return;
  if (beatIndex !== 0) return;
  canvasRampBeatCount += 1;
  const beatsPerStep = RS.bpmRampBarsPerStep * 4;
  if (canvasRampBeatCount < beatsPerStep) {
    updateRampUI();
    return;
  }
  canvasRampBeatCount = 0;
  const next = RS.rehearsalBpm + RS.bpmRampStep;
  if (next >= RS.bpmRampTarget) {
    RS.rehearsalBpm = RS.bpmRampTarget;
    RS.bpmRampActive = false;
  } else {
    RS.rehearsalBpm = next;
  }
  refreshRehearsalControls();
  updateRampUI();
  RS.atCanvasRenderer.setPlaybackSpeed(RS.audioSpeed || 1);
}

export function toggleTabCanvasMetronome(button: HTMLButtonElement): void {
  if (RS.metronomeTimer !== null) {
    stopMetronome(button);
    button.textContent = "🥁";
    return;
  }
  button.textContent = "⏹";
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
  canvasRampBeatCount = 0;
  updateRampUI();
  const metro = document.getElementById("btn-tab-canvas-metro") as HTMLButtonElement | null;
  if (metro && RS.metronomeTimer === null) toggleTabCanvasMetronome(metro);
}

export function stopTabSpeedTrainer(): void {
  RS.bpmRampActive = false;
  canvasRampBeatCount = 0;
  updateRampUI();
}
