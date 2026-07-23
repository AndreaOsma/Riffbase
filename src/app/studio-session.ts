/**
 * Unified Studio Session API: Aggregates state and rehearsal controls.
 */

export * from "./rehearsal-state";
export * from "../utils/rehearsal-prefs";
export * from "./rehearsal-format";
export * from "./rehearsal-session";
export * from "./mount-score-rehearsal";
export * from "./score-rehearsal-markup";
export * from "./score-rehearsal-aux-listeners";
export * from "./score-rehearsal-tab-controls";
export * from "./score-rehearsal-transport-toolbar";
export * from "./score-rehearsal-setlist";

// Re-export specific logic from rehearsal-session to ensure they are the ones used by main.ts
import { 
  playGlobalAudioInDock, 
  dockWavesurferPlayPause, 
  seekGlobalAudio, 
  toggleMetronome,
  setLoopA,
  setLoopB,
  clearLoop,
  setPlaybackSpeed
} from "./rehearsal-session";

export {
  playGlobalAudioInDock,
  dockWavesurferPlayPause,
  seekGlobalAudio,
  toggleMetronome,
  setLoopA,
  setLoopB,
  clearLoop,
  setPlaybackSpeed
};

/**
 * Resets transient UI state when navigating away from rehearsal views.
 */
export function resetStudioTransientUi(): void {
  const tuner = document.getElementById("tuner-overlay");
  if (tuner) tuner.style.display = "none";
}
