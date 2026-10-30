/**
 * Shared rehearsal UI state and default teleprompter copy synced with locale.
 */

import { t } from "../i18n";
import type { OsmdAdapter } from "../integrations/osmd";
import type { AlphaTabRenderer } from "../osmd/AlphaTabRenderer";
import type { ScorePlayerBar } from "./score-player-bar";
import type { InstrumentSimEngine } from "../utils/instrument-sim";
import type { ToneAssetRow } from "../types/tone-assets";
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
  atRenderer: null as AlphaTabRenderer | null,
  atPlayerBar: null as ScorePlayerBar | null,
  /** New alphaTab TAB editor for the current track (null = classic canvas editor in use). */
  scoreDocEditor: null as import("../integrations/alphatab/editor/AlphaTabEditor").AlphaTabEditor | null,
  atCanvasRenderer: null as AlphaTabRenderer | null,
  scoreSource: "none" as "none" | "musicxml" | "gp",
  wavesurfer: undefined as import("wavesurfer.js").default | undefined,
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
  currentSongLyricsRaw: "" as string,
  currentScoreRevision: 0,
  currentTabRevision: 0,
  tabCursorStep: 0,
  tabCursorLane: "" as string,
  tabSections: {} as Record<string, { tab_text?: string; updated_at?: string }>,
  /** OSMD score strip visible above tab editor. */
  scoreOverlayVisible: false,
  /** Per-measure lyrics strip above score/tab (same measure widths). */
  lyricsOverlayVisible: false,
  /** @deprecated Prefer scoreOverlayVisible. */
  notationViewMode: "tab" as "score" | "tab",
  scoreDirty: false,
  scoreSaveInFlight: false,
  scoreAutosaveTimer: null as number | null,
  tabSimEngine: null as InstrumentSimEngine | null,
  tabSimPlaying: false,
  paintTabSimStepRuler: null as ((total: number, activeStep: number) => void) | null,
  tabCanvasEditor: null as unknown, // TabEditorCanvas instance (typed unknown to avoid circular import)
  memberModeEnabled: false,
  rightClickUnlocked: false,
  audioSpeed: 1,
  audioLoopA: null as number | null,
  audioLoopB: null as number | null,
  bpmRampActive: false,
  bpmRampTarget: 120,
  bpmRampStep: 5,
  bpmRampBarsPerStep: 2,
  bpmRampBeatCount: 0,
  transposeOffset: 0,
  activeVoiceFilter: "all" as string,
  currentSongKeyCenter: "" as string,
  /** Tone bridge assets for the loaded song (IRs / chain metadata). */
  songToneAssets: [] as ToneAssetRow[],
  /** Selected tone asset id for tab simulation (empty = built-in preset only). */
  selectedToneAssetId: "" as string,
  gpFileBytes: null as Uint8Array | null,
  /** Song's intro count-in (beats), played when playback starts. */
  songCountInBeats: 0,
};

{
  const prefs = readRehearsalPrefs();
  RS.teleprompterFontPx = prefs.teleprompterFontPx;
  RS.teleprompterScrollSpeed = prefs.teleprompterScrollSpeed;
  RS.scoreOverlayVisible = prefs.scoreOverlayVisible;
  RS.lyricsOverlayVisible = prefs.lyricsOverlayVisible;
  RS.notationViewMode = "tab";
}

/** Run after `initializeLocale()` so default teleprompter strings match the active dictionary. */
export function syncDefaultTeleprompterCopy(): void {
  RS.teleprompterTitle = t("teleNoSong");
  RS.teleprompterLyrics = t("telePickSong");
}
