/**
 * Shared rehearsal UI state and default teleprompter copy synced with locale.
 */

import WaveSurfer from "wavesurfer.js";
import { t } from "../i18n";
import type { OsmdAdapter } from "../osmd/OsmdAdapter";
import type { InstrumentSimEngine } from "../utils/instrument-sim";
import { readRehearsalPrefs } from "../utils/rehearsal-prefs";

export const SCORE_ZOOM_MIN = 0.45;
export const SCORE_ZOOM_MAX = 2.4;

export type TeleprompterController = {
  update: (next: { title?: string; content?: string; scoreXml?: string; tabText?: string; tabTitle?: string; activeSectionIndex?: number }) => void;
  close: () => void;
};

/** Mutable rehearsal / score session (shared by rehearsal-session and mount-score-rehearsal). */
export const RS = {
  osmdAdapter: null as OsmdAdapter | null,
  wavesurfer: undefined as WaveSurfer | undefined,
  scoreZoom: 1,
  liveModeEnabled: false,
  autoScrollTimer: null as number | null,
  rehearsalBpm: 120,
  rehearsalSections: [] as Array<{ label: string; startMeasure: number; endMeasure: number }>,
  rehearsalTotalMeasures: 0,
  sectionLoopEnabled: false,
  activeSectionLoop: null as { startMeasure: number; endMeasure: number } | null,
  audioContext: null as AudioContext | null,
  tuningOscillator: null as OscillatorNode | null,
  tuningGain: null as GainNode | null,
  teleprompterController: null as TeleprompterController | null,
  teleprompterFontPx: 56,
  teleprompterScrollSpeed: 2,
  teleprompterTitle: "",
  teleprompterLyrics: "",
  teleprompterTab: "",
  teleprompterTabTitle: "",
  teleprompterActiveSectionIndex: -1,
  localAudioObjectUrl: null as string | null,
  displayedMeasure: null as number | null,
  lastScoreSyncTs: 0,
  detachScoreShortcuts: null as (() => void) | null,
  metronomeTimer: null as number | null,
  metronomeBeat: 0,
  metronomeCountInRemaining: 0,
  currentScoreXml: "",
  currentArrangementId: "",
  currentTrackId: "",
  currentScoreRevision: 0,
  currentTabRevision: 0,
  tabCursorStep: 0,
  tabSections: {} as Record<string, { tab_text?: string; updated_at?: string }>,
  notationViewMode: "score" as "score" | "tab",
  scoreDirty: false,
  scoreSaveInFlight: false,
  scoreAutosaveTimer: null as number | null,
  tabSimEngine: null as InstrumentSimEngine | null,
  tabSimPlaying: false,
  paintTabSimStepRuler: null as ((total: number, activeStep: number) => void) | null,
  memberModeEnabled: false,
  rightClickUnlocked: false,
};

{
  const prefs = readRehearsalPrefs();
  RS.teleprompterFontPx = prefs.teleprompterFontPx;
  RS.teleprompterScrollSpeed = prefs.teleprompterScrollSpeed;
}

/** Run after `initializeLocale()` so default teleprompter strings match the active dictionary. */
export function syncDefaultTeleprompterCopy(): void {
  RS.teleprompterTitle = t("teleNoSong");
  RS.teleprompterLyrics = t("telePickSong");
}
