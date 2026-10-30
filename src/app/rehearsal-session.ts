/**
 * Rehearsal session lifecycle: studio score state, save hooks, and dock audio.
 */

import { t } from "../i18n";
import { templateBlank, type TabInstrument } from "../musicxml";
import { OsmdAdapter } from "../osmd/OsmdAdapter";
import {
  loadGpScore,
  reconcileNotationFromScoreXml,
  resetToCanvasTabView,
  syncTabEditorToMusicXml,
} from "./notation-view";
import { renderArrangementTrackStrip, syncTabInstrumentSelect } from "./tab-studio-ui";
import {
  refreshMemberModeUi,
  setMemberRehearsalMode,
  bindMemberModeControl,
} from "./rehearsal-member-mode";
import {
  InstrumentSimEngine,
  type InstrumentSimSettings,
  type SimPreset,
} from "../utils/instrument-sim";
import { getRuntimeBandName } from "./runtime-branding-state";
import { API_MEMBERS, API_SONGS } from "../config";
import { fetchJson, fetchOk } from "../utils/http";
import { readRehearsalPrefs } from "../utils/rehearsal-prefs";
import { readSessionState, writeSessionState } from "../utils/session-storage";
import { showToast } from "../utils/toast";
import { parseTabMatrix, tabOrderForInstrument } from "../utils/tab-matrix";
import { escapeHtml } from "../utils/sanitize";
import { countMusicXmlMeasures } from "../utils/musicxml-measures";
import {
  applySongDurationField,
  estimateSongDurationSeconds,
} from "../utils/song-duration-estimate";
import type { RecordingRow } from "../types/api";
import type { SongRow } from "../modules/songs/types";
import { openStudioTeleprompter } from "../utils/studio-teleprompter";
import { promptTextAction, promptTrackAction, setElementTextById } from "../utils/ui";
import { formatTime } from "../utils/format-time";
import { formatLyricsForTeleprompter, buildSectionRanges, buildTabForTeleprompter } from "./rehearsal-format";
import { refreshToneSimSelect } from "./tone-sim-bridge";
import { renderSectionTextWithChords } from "../utils/lyrics-chord-render";
import type { RehearsalPrefs, ArrangementRow, ArrangementTrackRow } from "../types/studio";
import {
  createArrangement,
  createArrangementTrack,
  getTrackMusicXml,
  getTrackTab,
  listArrangementTracks,
  listSongArrangements,
  putTrackMusicXml,
  putTrackTab,
} from "../services/arrangements";
import { RS, SCORE_ZOOM_MIN, SCORE_ZOOM_MAX } from "./rehearsal-state";
import { clampScoreZoom } from "./studio-bootstrap";
import { updateSongGpAttachUi } from "./song-gp-attach";
import { icon } from "../utils/icons";

const API_RECORDINGS = (sid: string) => `${API_SONGS}/${sid}/recordings`;

export function updateTechnicalHeader(songTitle: string, artistName: string, keyCenter: string, bpm: number): void {
  setElementTextById("notation-song-title", songTitle);
  setElementTextById("notation-song-artist", artistName || getRuntimeBandName());
  setElementTextById("notation-song-key", keyCenter ? t("scoreHeaderKey", { key: keyCenter }) : "");

  const bpmInput = document.getElementById("input-bpm-direct") as HTMLInputElement | null;
  if (bpmInput) bpmInput.value = String(bpm);
}

export function updateMeasureDisplay(measure: number | null): void {
  if (RS.displayedMeasure === measure) return;
  RS.displayedMeasure = measure;
  setElementTextById("measure-now", measure ? t("scoreMeasureNow", { n: measure }) : t("scoreMeasureDash"));
  const activeSectionIndex = measure
    ? RS.rehearsalSections.findIndex((sec) => measure >= sec.startMeasure && measure <= sec.endMeasure)
    : -1;
  const activeSection = measure
    ? RS.rehearsalSections[activeSectionIndex >= 0 ? activeSectionIndex : -1]
    : null;
  RS.teleprompterActiveSectionIndex = activeSectionIndex;
  setElementTextById("active-section", activeSection ? activeSection.label : t("scoreSectionDash"));
  RS.teleprompterController?.update({ activeSectionIndex: RS.teleprompterActiveSectionIndex });
  refreshNotationCursorUi();
}

export function syncTeleprompterActiveSectionFromTabStep(step: number): void {
  const safeStep = Math.max(0, Number.isFinite(step) ? Math.floor(step) : 0);
  const approxMeasure = Math.floor(safeStep / 4) + 1;
  const activeSectionIndex = RS.rehearsalSections.findIndex(
    (sec) => approxMeasure >= sec.startMeasure && approxMeasure <= sec.endMeasure
  );
  RS.teleprompterActiveSectionIndex = activeSectionIndex;
  RS.teleprompterController?.update({ activeSectionIndex: RS.teleprompterActiveSectionIndex });
}

export function getSelectedSongId(): string {
  const sel = document.getElementById("song-select") as HTMLSelectElement | null;
  return sel?.value || "";
}

export function getSelectedTrackId(): string {
  const sel = document.getElementById("track-select") as HTMLSelectElement | null;
  return sel?.value || "";
}

function estimateSongDurationSecondsFromNotation(xml: string, bpm: number): number | null {
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  return estimateSongDurationSeconds({
    musicXml: xml,
    tabText: tabEditor?.value,
    bpm,
  });
}

/** PATCH songs.duration_seconds from current rehearsal notation + BPM. */
export async function syncSongDurationFromNotation(sid: string): Promise<number | null> {
  const seconds = estimateSongDurationSecondsFromNotation(RS.currentScoreXml, RS.rehearsalBpm);
  if (seconds == null) return null;
  await fetchOk(`${API_SONGS}/${sid}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ duration_seconds: seconds }),
  });
  applySongDurationField(seconds);
  return seconds;
}

export async function loadScoreXml(xml: string): Promise<void> {
  RS.scoreSource = "musicxml";
  RS.currentScoreXml = xml;
  const el = document.getElementById("osmd-container")!;
  if (!RS.osmdAdapter) RS.osmdAdapter = new OsmdAdapter(el);
  await RS.osmdAdapter.load(xml, RS.scoreZoom);
  updateMeasureDisplay(RS.osmdAdapter.getCurrentMeasureNumber());
  RS.teleprompterController?.update({ scoreXml: xml });
  const bars = countMusicXmlMeasures(xml);
  if (bars >= 120) {
    showToast(t("scoreLongScoreHint", { n: bars }), "info", 4500);
  }
  refreshScorePageUi();
  refreshNotationCursorUi();
}

export function setTabStatus(message: string): void {
  const blocked = new Set<string>([
    t("tabStatusTabToScore"),
    t("tabStatusScoreToTab"),
    t("toastTabToScoreOk"),
    t("toastScoreToTabOk"),
  ]);
  if (blocked.has(message)) return;
  setElementTextById("tab-status", message);
}

/** If a transcription saved bass TAB for this song id, fill the TAB editor and clear the session hint. */
export function applyPendingBassTabForSong(sid: string): void {
  const sess = readSessionState();
  if (!sess.pendingTabBassText || String(sess.pendingTabBassForSongId || "") !== String(sid)) return;
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
  if (!tabEditor || !tabInstrument) return;
  tabInstrument.value = "bass";
  tabEditor.value = sess.pendingTabBassText;
  tabInstrument.dispatchEvent(new Event("change"));
  setTabStatus(t("scoreBassTabFromConversion"));
  writeSessionState({ pendingTabBassForSongId: undefined, pendingTabBassText: undefined });
}

function updateRehearsalAutosaveStatus(): void {
  const el = document.getElementById("rehearsal-autosave-status");
  if (!el) return;
  if (RS.scoreSaveInFlight) {
    el.textContent = t("tabStatusSaving");
    return;
  }
  el.textContent = RS.scoreDirty ? t("rehearsalAutosavePending") : t("rehearsalAutosaveSaved");
}

export function setScoreDirtyState(next: boolean): void {
  RS.scoreDirty = next;
  if (RS.scoreAutosaveTimer !== null) {
    window.clearTimeout(RS.scoreAutosaveTimer);
    RS.scoreAutosaveTimer = null;
  }
  if (RS.scoreDirty && !RS.scoreSaveInFlight) {
    RS.scoreAutosaveTimer = window.setTimeout(() => {
      RS.scoreAutosaveTimer = null;
      void persistScore(true);
    }, 800);
  }
  const saveBtn = document.getElementById("btn-save-score") as HTMLButtonElement | null;
  if (saveBtn) {
    if (RS.scoreSaveInFlight) {
      saveBtn.textContent = t("scoreSaveSaving");
      saveBtn.disabled = true;
    } else {
      saveBtn.disabled = false;
      saveBtn.textContent = RS.scoreDirty ? t("scoreSaveDirty") : t("scoreSavePlain");
    }
  }
  updateRehearsalAutosaveStatus();
}

export async function persistScore(silent = false): Promise<boolean> {
  const sid = getSelectedSongId();
  if (!sid) {
    if (!silent) showToast(t("toastSelectSongSave"), "error", 2600);
    return false;
  }
  if (RS.scoreSaveInFlight) return false;
  
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  if (!RS.currentScoreXml.trim() && !tabEditor?.value.trim()) {
    if (!silent) showToast(t("toastNoScoreSave"), "error", 2600);
    return false;
  }

  if (!RS.scoreDirty && silent) return true;
  if (RS.scoreAutosaveTimer !== null) {
    window.clearTimeout(RS.scoreAutosaveTimer);
    RS.scoreAutosaveTimer = null;
  }
  RS.scoreSaveInFlight = true;
  setScoreDirtyState(RS.scoreDirty);
  if (!silent) setTabStatus(t("tabStatusSaving") || "Guardando...");
  try {
    const { flushTabNotationMemorySync } = await import("./tab-notation-autosave");
    flushTabNotationMemorySync();
    const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
    const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
    const trackId = getSelectedTrackId();
    if (trackId) {
      RS.currentScoreRevision = await putTrackMusicXml(trackId, RS.currentScoreXml, RS.currentScoreRevision);
      if (tabEditor && tabInstrument) {
        const nextRev = await putTrackTab(
          trackId,
          tabEditor.value || "",
          tabInstrument.value || "guitar",
          RS.tabSections,
          RS.currentTabRevision,
        );
        RS.currentTabRevision = nextRev;
      }
    } else {
      // Fallback for song-level (legacy)
      await fetchOk(`${API_SONGS}/${sid}/musicxml`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/vnd.recordare.musicxml+xml" },
        body: RS.currentScoreXml,
      });
    }
    await syncSongDurationFromNotation(sid);
    
    RS.scoreDirty = false;
    setScoreDirtyState(false);
    if (!silent) setTabStatus(t("tabStatusSaved") || "Guardado");
    writeSessionState({ tabDraftTrackId: undefined, tabDraftText: undefined });

    // If we were in TAB mode and synced to Score, we should re-render OSMD 
    // so that when the user switches back, it's already updated.
    if (RS.osmdAdapter) {
       void RS.osmdAdapter.loadScore(RS.currentScoreXml).then(() => RS.osmdAdapter?.render());
    }

    if (!silent) showToast(t("toastScoreSaved"), "success", 2200);
    return true;
  } catch (err) {
    if (!silent) showToast(t("toastScoreSaveErr", { msg: String(err) }), "error", 3200);
    else showToast(t("toastScoreAutosaveErr"), "error", 2400);
    return false;
  } finally {
    RS.scoreSaveInFlight = false;
    setScoreDirtyState(RS.scoreDirty);
  }
}

export async function applyScoreZoom(): Promise<void> {
  RS.scoreZoom = clampScoreZoom(RS.scoreZoom);
  if (RS.scoreOverlayVisible) {
    void import("./score-measure-strip").then(({ refreshScoreMeasureStrip }) =>
      refreshScoreMeasureStrip(),
    );
  } else if (RS.osmdAdapter) {
    await RS.osmdAdapter.applyZoom(RS.scoreZoom);
  }
  setElementTextById("dock-zoom", `${Math.round(RS.scoreZoom * 100)}%`);
  setElementTextById("score-zoom-inline", `${Math.round(RS.scoreZoom * 100)}%`);
  refreshScorePageUi();
  writeSessionState({ zoom: RS.scoreZoom });
}

export function refreshScorePageUi(): void {
  const prevBtn = document.getElementById("btn-prev-page") as HTMLButtonElement | null;
  const nextBtn = document.getElementById("btn-next-page") as HTMLButtonElement | null;
  const badge = document.getElementById("score-page-inline") as HTMLElement | null;
  const state = RS.osmdAdapter?.getPageState();
  const enabled = Boolean(state?.enabled);
  if (prevBtn) prevBtn.style.display = enabled ? "" : "none";
  if (nextBtn) nextBtn.style.display = enabled ? "" : "none";
  if (badge) {
    badge.style.display = enabled ? "" : "none";
    badge.textContent = enabled && state
      ? t("scorePageLabel", { current: state.current, total: state.total })
      : t("scorePageDash");
  }
  if (prevBtn) prevBtn.disabled = !enabled || !state || state.current <= 1;
  if (nextBtn) nextBtn.disabled = !enabled || !state || state.current >= state.total;
}

export function refreshNotationCursorUi(): void {
  const range = document.getElementById("notation-cursor-range") as HTMLInputElement | null;
  const label = document.getElementById("notation-cursor-label") as HTMLElement | null;
  if (!range || !label) return;
  const editor = RS.tabCanvasEditor as import("../osmd/TabEditorCanvas").TabEditorCanvas | null;
  if (editor) {
    const st = editor.getEditorStatus();
    const total = Math.max(1, editor.getMeasureCount());
    const current = Math.max(1, Math.min(total, st.measure));
    range.min = "1";
    range.max = String(total);
    range.value = String(current);
    label.textContent = t("scoreCursorMeasure", { current, total });
    return;
  }
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
  const instrument = (tabInstrument?.value || "guitar") as TabInstrument;
  const steps = Math.max(1, parseTabMatrix(tabEditor?.value || "", instrument).length);
  const current = Math.max(1, Math.min(steps, Number(RS.tabCursorStep || 0) + 1));
  range.min = "1";
  range.max = String(steps);
  range.value = String(current);
  label.textContent = t("scoreCursorStep", { current, total: steps });
}

export function goToNotationCursorPosition(nextPos: number): void {
  const target = Math.max(1, Math.round(nextPos || 1));
  const editor = RS.tabCanvasEditor as import("../osmd/TabEditorCanvas").TabEditorCanvas | null;
  if (editor) {
    const total = Math.max(1, editor.getMeasureCount());
    const safe = Math.max(1, Math.min(total, target));
    editor.goToMeasure(safe);
    updateMeasureDisplay(safe);
    if (RS.scoreOverlayVisible) {
      void import("./score-measure-strip").then(({ highlightScoreMeasure }) =>
        highlightScoreMeasure(safe, { scroll: true }),
      );
    }
    if (RS.lyricsOverlayVisible) {
      void import("./lyrics-measure-strip").then(({ highlightLyricsMeasure }) =>
        highlightLyricsMeasure(safe, { scroll: true }),
      );
    }
    refreshNotationCursorUi();
    return;
  }
  const tabStepInput = document.getElementById("tab-step-input") as HTMLInputElement | null;
  if (!tabStepInput) return;
  tabStepInput.value = String(target);
  tabStepInput.dispatchEvent(new Event("change"));
  refreshNotationCursorUi();
}

function ensurePersistentWaveformHost(): HTMLElement {
  const existing = document.getElementById("persistent-waveform-host");
  if (existing) return existing;
  const host = document.createElement("div");
  host.id = "persistent-waveform-host";
  host.style.display = "none";
  document.body.appendChild(host);
  return host;
}

export async function loadAudioFromUrl(url: string): Promise<void> {
  const backingControls = document.getElementById("backing-controls");
  const scoreWaveform = document.getElementById("waveform");
  const waveformHost = scoreWaveform || ensurePersistentWaveformHost();
  if (backingControls) backingControls.style.display = "";
  if (RS.wavesurfer) { RS.wavesurfer.destroy(); }
  const { default: WaveSurfer } = await import("wavesurfer.js");
  RS.wavesurfer = WaveSurfer.create({ container: waveformHost, height: 100, waveColor: "rgba(139, 90, 158, 0.65)", progressColor: "rgba(212, 114, 168, 0.95)", url, normalize: true });
  RS.wavesurfer.once("ready", () => {
    if (RS.audioSpeed !== 1) RS.wavesurfer!.setPlaybackRate(RS.audioSpeed, true);
  });
  RS.wavesurfer.on("timeupdate", () => {
    const t_now = RS.wavesurfer!.getCurrentTime(), d = RS.wavesurfer!.getDuration();
    setElementTextById("transport-time", `${formatTime(t_now)} / ${formatTime(d)}`); setElementTextById("dock-time", formatTime(t_now));
    if (RS.osmdAdapter && d > 0 && performance.now() - RS.lastScoreSyncTs > 120) {
      RS.lastScoreSyncTs = performance.now();
      const m = RS.osmdAdapter.seekByProgress(t_now / d);
      updateMeasureDisplay(m);
    }
    if (RS.sectionLoopEnabled && RS.activeSectionLoop && RS.rehearsalTotalMeasures > 0 && d > 0) {
      const startProgress = Math.max(0, (RS.activeSectionLoop.startMeasure - 1) / RS.rehearsalTotalMeasures);
      const endProgress = Math.min(1, RS.activeSectionLoop.endMeasure / RS.rehearsalTotalMeasures);
      if ((t_now / d) >= Math.max(startProgress, endProgress - 0.002)) {
        RS.wavesurfer!.setTime(startProgress * d);
      }
    }
  });
}

export function stopAutoScroll(button?: HTMLButtonElement | null): void {
  if (RS.autoScrollTimer !== null) {
    window.clearInterval(RS.autoScrollTimer);
    RS.autoScrollTimer = null;
  }
  if (button) button.textContent = t("scoreAutoScroll");
}

/** @deprecated Screen flash removed — was distracting during editing. */
export function pulseBeat(): void {}

export function stopMetronome(button?: HTMLButtonElement | null): void {
  if (RS.metronomeTimer !== null) {
    window.clearInterval(RS.metronomeTimer);
    RS.metronomeTimer = null;
  }
  RS.metronomeBeat = 0;
  RS.metronomeCountInRemaining = 0;
  setElementTextById("metronome-status", t("scoreClickOff"));
  setElementTextById("metronome-count", t("scoreMetronomeCountDash"));
  if (button) button.textContent = t("scoreClick");
}

export function stopTuningTone(): void {
  if (RS.tuningOscillator) {
    try { RS.tuningOscillator.stop(); } catch { }
    RS.tuningOscillator.disconnect();
    RS.tuningOscillator = null;
  }
  if (RS.tuningGain) {
    RS.tuningGain.disconnect();
    RS.tuningGain = null;
  }
}

export function playTuningTone(frequency: number): void {
  if (!Number.isFinite(frequency) || frequency <= 0) return;
  if (!RS.audioContext) RS.audioContext = new AudioContext();
  stopTuningTone();
  const osc = RS.audioContext.createOscillator();
  const gain = RS.audioContext.createGain();
  osc.type = "sine";
  osc.frequency.value = frequency;
  gain.gain.value = 0.08;
  osc.connect(gain);
  gain.connect(RS.audioContext.destination);
  osc.start();
  RS.tuningOscillator = osc;
  RS.tuningGain = gain;
}

export function triggerMetronomeClick(accent: boolean): void {
  if (!RS.audioContext) RS.audioContext = new AudioContext();
  const osc = RS.audioContext.createOscillator();
  const gain = RS.audioContext.createGain();
  osc.type = "square";
  osc.frequency.value = accent ? 1300 : 900;
  gain.gain.value = accent ? 0.12 : 0.07;
  osc.connect(gain);
  gain.connect(RS.audioContext.destination);
  osc.start();
  osc.stop(RS.audioContext.currentTime + 0.05);
}

export function resolveTabSimPreset(instrument: TabInstrument, prefs: RehearsalPrefs): SimPreset {
  if (instrument === "bass") return prefs.tabSimPresetBass;
  if (instrument === "drums") return prefs.tabSimPresetDrums;
  if (instrument === "harmonica") return "clean";
  return prefs.tabSimPresetGuitar;
}

/** Botón de simular: el de la partitura lleva icono + «Reproducir»; el resto, solo texto. */
function setSimButton(button: HTMLButtonElement, playing: boolean): void {
  if (button.id === "btn-notation-simulate") button.innerHTML = `${icon(playing ? "stop" : "play", { size: 16 })} ${escapeHtml(playing ? t("tabSimStopSimulator") : t("scoreTabPlay"))}`;
  else button.textContent = playing ? t("tabSimStopSimulator") : t("scoreTabSimulate");
}

export function stopTabSimulation(button?: HTMLButtonElement | null, status?: string): void {
  const resolved = status ?? t("scoreTabReady");
  RS.tabSimEngine?.stop(resolved);
  RS.tabSimPlaying = false;
  if (button) setSimButton(button, false);
  setElementTextById("tab-play-step", t("scoreTabStepDash"));
  setTabStatus(resolved);
  const wrap = document.getElementById("tab-active-ruler-wrap");
  if (wrap) {
    wrap.hidden = true;
    document.getElementById("tab-active-ruler")?.replaceChildren();
  }
}

export async function startTabSimulation(
  raw: string,
  instrument: TabInstrument,
  settings: InstrumentSimSettings,
  button?: HTMLButtonElement | null
): Promise<boolean> {
  const matrix = parseTabMatrix(raw, instrument);
  if (!matrix.length) return false;
  if (!RS.audioContext) RS.audioContext = new AudioContext();
  if (!RS.tabSimEngine) RS.tabSimEngine = new InstrumentSimEngine(() => {
    if (!RS.audioContext) RS.audioContext = new AudioContext();
    return RS.audioContext;
  });
  RS.tabSimPlaying = true;
  if (button) setSimButton(button, true);
  const started = await RS.tabSimEngine.start(matrix, instrument, {
    ...settings,
    onStep: (step) => {
      settings.onStep?.(step);
      const loopTag = settings.loop
        ? t("tabSimLoopSuffix", { start: settings.startStep + 1, end: settings.endStep + 1 })
        : "";
      setElementTextById("tab-play-step", `${step + 1}/${matrix.length}${loopTag}`);
      RS.paintTabSimStepRuler?.(matrix.length, step);
    },
    onState: (playing, message) => {
      RS.tabSimPlaying = playing;
      if (!playing && button) setSimButton(button, false);
      
      let localized = message;
      if (message === "Loading...") localized = t("tabSimLoading");
      else if (message === "Finished") localized = t("tabSimFinished");
      else if (message === "Ready") localized = t("scoreTabReady");
      else if (message.startsWith("Simulating")) {
         const loop = message.includes("L");
         localized = t("tabSimPlayingMsg") + (loop ? ` (${message.split(" · ")[1]})` : "");
      }
      
      setTabStatus(localized);
    }
  });
  if (!started) {
    RS.tabSimPlaying = false;
    if (button) setSimButton(button, false);
    setTabStatus(t("tabStatusNoSimData"));
    return false;
  }
  return true;
}

export function startMetronome(button: HTMLButtonElement, skipCountIn = false): void {
  if (RS.metronomeTimer !== null) {
    stopMetronome(button);
    return;
  }
  button.textContent = t("scoreClickOn");
  setElementTextById("metronome-status", t("scoreClickOn"));
  if (skipCountIn) {
    RS.metronomeCountInRemaining = 0;
  } else {
    RS.metronomeCountInRemaining = 4;
    setElementTextById("metronome-count", t("metronomeCountIn", { n: RS.metronomeCountInRemaining }));
  }
  const beatMs = 60000 / Math.max(40, RS.rehearsalBpm);
  RS.metronomeBeat = 0;
  RS.metronomeTimer = window.setInterval(() => {
    const isDownbeat = RS.metronomeBeat % 4 === 0;
    triggerMetronomeClick(isDownbeat);
    pulseBeat();
    RS.metronomeBeat += 1;
    if (RS.metronomeCountInRemaining > 0) {
      RS.metronomeCountInRemaining -= 1;
      setElementTextById(
        "metronome-count",
        RS.metronomeCountInRemaining > 0
          ? t("metronomeCountIn", { n: RS.metronomeCountInRemaining })
          : t("metronomeCountReady")
      );
    }
    // BPM ramp: advance after every N bars (N*4 beats), ignoring count-in
    if (RS.bpmRampActive && RS.metronomeCountInRemaining === 0) {
      RS.bpmRampBeatCount += 1;
      const beatsPerStep = RS.bpmRampBarsPerStep * 4;
      if (RS.bpmRampBeatCount >= beatsPerStep) {
        RS.bpmRampBeatCount = 0;
        const newBpm = RS.rehearsalBpm + RS.bpmRampStep;
        if (newBpm >= RS.bpmRampTarget) {
          RS.rehearsalBpm = RS.bpmRampTarget;
          RS.bpmRampActive = false;
          refreshRehearsalControls();
          updateRampUI();
          // Restart metronome at target BPM
          stopMetronome(button);
          startMetronome(button, true);
        } else {
          RS.rehearsalBpm = newBpm;
          refreshRehearsalControls();
          updateRampUI();
          stopMetronome(button);
          startMetronome(button, true);
        }
      } else {
        updateRampUI();
      }
    }
  }, beatMs);
}

export function updateRampUI(): void {
  const progressEl = document.getElementById("bpm-ramp-progress");
  if (!progressEl) return;
  if (!RS.bpmRampActive) {
    progressEl.style.display = "none";
    return;
  }
  progressEl.style.display = "";
  const clampedPct = Math.max(0, Math.min(100, (RS.rehearsalBpm / RS.bpmRampTarget) * 100));
  const fill = progressEl.querySelector<HTMLElement>(".ramp-fill");
  if (fill) fill.style.width = `${clampedPct}%`;
  const label = progressEl.querySelector<HTMLElement>(".ramp-label");
  if (label) label.textContent = `${RS.rehearsalBpm} → ${RS.bpmRampTarget} BPM`;
}

/** Sync teleprompter copy after lyrics timeline edits (no separate lyrics panel). */
export function rerenderLyricsPanel(): void {
  RS.teleprompterLyrics = formatLyricsForTeleprompter(RS.currentSongLyricsRaw);
  RS.teleprompterController?.update({ content: RS.teleprompterLyrics });
}

function loadTransposePrefs(songId: string): void {
  try {
    const stored = localStorage.getItem(`riffbase:transpose:${songId}`);
    RS.transposeOffset = stored !== null ? Number(stored) : 0;
  } catch {
    RS.transposeOffset = 0;
  }
}

function saveTransposePrefs(songId: string): void {
  try {
    localStorage.setItem(`riffbase:transpose:${songId}`, String(RS.transposeOffset));
  } catch { /* ignore */ }
}

export function closeTeleprompter(): void {
  RS.teleprompterController?.close();
  RS.teleprompterController = null;
}

export function openTeleprompter(): void {
  const introCountIn = (document.getElementById("input-song-intro-count") as HTMLInputElement | null)?.value;
  void openStudioTeleprompter({
    title: RS.teleprompterTitle,
    content: RS.teleprompterLyrics,
    songId: getSelectedSongId(),
    arrangementId: RS.currentArrangementId,
    trackId: RS.currentTrackId || undefined,
    initialCountIn: Number.parseInt(introCountIn || "0", 10) || 0,
    bpm: RS.rehearsalBpm,
    sections: RS.rehearsalSections,
    fallbackScoreXml: RS.currentScoreXml,
    fallbackTabText: RS.teleprompterTab,
    fallbackTabTitle: RS.teleprompterTabTitle || undefined,
    initialActiveSectionIndex: RS.teleprompterActiveSectionIndex,
    initialShowScore: true,
    initialShowTab: true,
    transpose: {
      enabled: true,
      initialSemitones: RS.transposeOffset,
      minSemitones: -12,
      maxSemitones: 12,
      onChangeContent: (semitones: number) => {
        RS.transposeOffset = semitones;
        saveTransposePrefs(getSelectedSongId());
        rerenderLyricsPanel();
        return formatLyricsForTeleprompter(RS.currentSongLyricsRaw);
      },
    },
    renderSectionText: (text: string, semitones: number) =>
      renderSectionTextWithChords(text, semitones),
    onClose: () => {
      RS.teleprompterController = null;
    },
  }).then((controller) => {
    RS.teleprompterController = controller;
    RS.teleprompterFontPx = readRehearsalPrefs().teleprompterFontPx;
    RS.teleprompterScrollSpeed = readRehearsalPrefs().teleprompterScrollSpeed;
  });
}

export function refreshRehearsalControls(): void {
  const bpmBadge = document.getElementById("bpm-badge");
  if (bpmBadge) bpmBadge.textContent = `${RS.rehearsalBpm} BPM`;
  const bpmInput = document.getElementById("input-bpm-direct") as HTMLInputElement | null;
  if (bpmInput) bpmInput.value = String(RS.rehearsalBpm);

  const sectionSelect = document.getElementById("sel-loop-section") as HTMLSelectElement | null;
  if (!sectionSelect) return;
  sectionSelect.innerHTML = `<option value="">${t("scoreSectionFull")}</option>${RS.rehearsalSections.map((sec, idx) => `<option value="${idx}">${escapeHtml(sec.label)} · M${sec.startMeasure}-${sec.endMeasure}</option>`).join("")}`;
}

export function refreshNotationSectionSelector(): void {
  const secSel = document.getElementById("tab-section-select") as HTMLSelectElement | null;
  if (!secSel) return;
  secSel.innerHTML = `<option value="">${t("scoreSectionFull")}</option>${RS.rehearsalSections.map((sec, idx) => `<option value="${idx}">${escapeHtml(sec.label)} · M${sec.startMeasure}-${sec.endMeasure}</option>`).join("")}`;
}

export async function initSongLinkage(
  errEl: HTMLElement,
  btnPlay: HTMLButtonElement | null,
  preferred?: { arrangementId?: string | null; trackId?: string | null },
): Promise<void> {
  const sel = document.getElementById("song-select") as HTMLSelectElement; if (!sel) return;
  const arrangementSelect = document.getElementById("arrangement-select") as HTMLSelectElement | null;
  const trackSelect = document.getElementById("track-select") as HTMLSelectElement | null;
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
  const btnArrangementNew = document.getElementById("btn-arrangement-new") as HTMLButtonElement | null;
  const btnTrackNew = document.getElementById("btn-track-new") as HTMLButtonElement | null;
  let currentArrangements: ArrangementRow[] = [];
  let currentTracks: ArrangementTrackRow[] = [];
  let preferredMemberInstruments: string[] | null = null;

  const readCurrentIdentity = (): { email: string; name: string } => {
    try {
      const match = document.cookie.match(/(?:^|; )CF_Authorization=([^;]*)/);
      if (!match) return { email: "", name: "" };
      const token = decodeURIComponent(match[1]);
      const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      return {
        email: String(payload?.email || "").trim().toLowerCase(),
        name: String(payload?.name || "").trim().toLowerCase(),
      };
    } catch {
      return { email: "", name: "" };
    }
  };

  const loadPreferredMemberInstruments = async (): Promise<string[]> => {
    if (preferredMemberInstruments) return preferredMemberInstruments;
    const me = readCurrentIdentity();
    if (!me.email && !me.name) {
      preferredMemberInstruments = [];
      return preferredMemberInstruments;
    }
    try {
      const members = await fetchJson<Array<{ email?: string; name?: string; instruments?: string[]; instrument?: string; active?: number }>>(
        API_MEMBERS,
        { credentials: "include" },
      );
      const row = (members || []).find((m) => {
        if (Number(m?.active || 1) === 0) return false;
        const email = String(m?.email || "").trim().toLowerCase();
        const name = String(m?.name || "").trim().toLowerCase();
        return (me.email && email === me.email) || (me.name && name && name === me.name);
      });
      const fromArray = Array.isArray(row?.instruments) ? row?.instruments : [];
      const merged = [...fromArray, String(row?.instrument || "")];
      preferredMemberInstruments = merged
        .map((v) => String(v || "").trim().toLowerCase())
        .filter((v, idx, arr) => v && arr.indexOf(v) === idx);
      return preferredMemberInstruments;
    } catch {
      preferredMemberInstruments = [];
      return preferredMemberInstruments;
    }
  };

  const syncTrackContext = async (sid: string, forceTrackId?: string) => {
    if (!arrangementSelect || !trackSelect) return;
    const aid = arrangementSelect.value;
    if (!aid) return;
    currentTracks = await listArrangementTracks(aid);
    const preferredInstruments = await loadPreferredMemberInstruments();
    const visibleTracks =
      RS.memberModeEnabled && preferredInstruments.length
        ? currentTracks.filter((tr) => preferredInstruments.includes(String(tr.instrument || "").trim().toLowerCase()) || ["keyboard", "harmonica"].includes(String(tr.instrument).toLowerCase()))
        : currentTracks;
    const tracksForUi = visibleTracks.length ? visibleTracks : currentTracks;
    trackSelect.innerHTML = tracksForUi.map((tr) => {
      const name = tr.display_name || `${tr.instrument} ${tr.slot_index}`;
      return `<option value="${tr.id}">${escapeHtml(name)} · ${escapeHtml(String(tr.instrument))}</option>`;
    }).join("");
    const preferredTrack = !forceTrackId && preferredInstruments.length
      ? tracksForUi.find((tr) => preferredInstruments.includes(String(tr.instrument || "").trim().toLowerCase()))
      : null;
    const pickedTrack = forceTrackId && tracksForUi.some((tr) => String(tr.id) === forceTrackId)
      ? forceTrackId
      : (preferredTrack ? String(preferredTrack.id) : (tracksForUi[0] ? String(tracksForUi[0].id) : ""));
    trackSelect.value = pickedTrack;
    RS.currentTrackId = pickedTrack;
    if (!pickedTrack) return;

    // Load attached tab exchange file if available (non-blocking)
    const song = await fetchJson<SongRow>(`${API_SONGS}/${sid}`, { credentials: "include" }).catch(() => null);
    if (song?.lyrics?.trim()) RS.currentSongLyricsRaw = song.lyrics;
    if (song?.has_gp_file) {
      try {
        const gpResp = await fetch(`${API_SONGS}/${sid}/gpfile`, { credentials: "include" });
        if (gpResp.ok) {
          const buf = await gpResp.arrayBuffer();
          RS.gpFileBytes = new Uint8Array(buf);
          void loadGpScore(RS.gpFileBytes);
        }
      } catch {
        resetToCanvasTabView();
      }
    } else {
      resetToCanvasTabView();
    }

    const xmlPayload = await getTrackMusicXml(pickedTrack);
    const tabPayload = await getTrackTab(pickedTrack);
    RS.currentScoreRevision = xmlPayload.revision;
    RS.currentTabRevision = tabPayload.revision;
    RS.tabSections = tabPayload.sections || {};
    if (!xmlPayload.xml.trim()) {
      await loadScoreXml(templateBlank(sel.selectedOptions[0]?.textContent || ""));
      setScoreDirtyState(true);
    } else {
      await loadScoreXml(xmlPayload.xml);
      setScoreDirtyState(false);
    }
    if (tabEditor && tabInstrument) {
      const session = readSessionState();
      const draftForTrack =
        session.tabDraftTrackId === pickedTrack && session.tabDraftText?.trim()
          ? session.tabDraftText
          : "";
      const serverTab = tabPayload.tabText?.trim() || "";
      tabEditor.value = serverTab || draftForTrack || "";
      const inst = (tabPayload.tabInstrument || "guitar") as TabInstrument;
      tabInstrument.value = inst;
      (RS.tabCanvasEditor as any)?.setInstrument(inst);
      (RS.tabCanvasEditor as any)?.loadFromTextarea();
      if (tabEditor.value.trim()) {
        const { flushTabNotationMemorySync } = await import("./tab-notation-autosave");
        flushTabNotationMemorySync();
      } else if (xmlPayload.xml.trim()) {
        reconcileNotationFromScoreXml();
      }

      const lyricsRaw = song?.lyrics?.trim() || RS.currentSongLyricsRaw || "[]";
      if (lyricsRaw.trim() && lyricsRaw !== "[]") {
        const { applyTabFromSongLyrics } = await import("../utils/lyrics-tab-sync");
        const applied = applyTabFromSongLyrics({
          tabEditor,
          lyricsRaw,
          instrument: inst,
          tabCanvas: RS.tabCanvasEditor as import("../osmd/TabEditorCanvas").TabEditorCanvas | null,
        });
        if (applied) {
          const { markTabNotationEdited, flushTabNotationMemorySync } = await import("./tab-notation-autosave");
          markTabNotationEdited();
          flushTabNotationMemorySync();
          syncTabEditorToMusicXml();
        }
      }

      RS.teleprompterTab = buildTabForTeleprompter(RS.currentSongLyricsRaw, tabEditor.value);
      RS.teleprompterTabTitle = `${t("scorePanelTab")} · ${inst.toUpperCase()}`;
      RS.teleprompterController?.update({ tabText: RS.teleprompterTab, tabTitle: RS.teleprompterTabTitle });
      setScoreDirtyState(false);
    }
    RS.tabCursorStep = 0;
    const instrument = (tabInstrument?.value || "guitar") as TabInstrument;
    const lanes = tabOrderForInstrument(instrument);
    RS.tabCursorLane = lanes[0] || "";
    refreshNotationCursorUi();    refreshNotationSectionSelector();
    applyPendingBassTabForSong(sid);
    renderArrangementTrackStrip();
    syncTabInstrumentSelect();
    await mountTrackScoreDoc(pickedTrack, song);
  };

  /** New alphaTab editor for guitar / bass tracks; the classic canvas stays for other instruments. */
  const mountTrackScoreDoc = async (trackId: string, song: SongRow | null) => {
    const { bindLegacyNote, isScoreDocEnabled, mountScoreDocForTrack } = await import("./score-doc-view");
    const row = currentTracks.find((tr) => String(tr.id) === trackId);
    const tabInst = String(tabInstrument?.value || "");
    const instrument = tabInst && tabInst !== "guitar" ? tabInst : String(row?.instrument || tabInst || "guitar");
    const ok = await mountScoreDocForTrack({
      trackId,
      instrument,
      tabText: tabEditor?.value || "",
      songTitle: String(song?.title || ""),
      bpm: Number(song?.bpm) || RS.rehearsalBpm,
      gpBytes: RS.gpFileBytes,
      sections: buildSectionRanges(song?.lyrics),
    });
    const note = document.getElementById("score-doc-legacy-note");
    if (note) note.hidden = ok || isScoreDocEnabled() || !["guitar", "bass", "guitar7", "bass5"].includes(instrument);
    if (note && !note.hidden) bindLegacyNote();
  };

  const syncArrangementContext = async (sid: string, forceArrangementId?: string, forceTrackId?: string) => {
    if (!arrangementSelect) return;
    currentArrangements = await listSongArrangements(sid);
    arrangementSelect.innerHTML = currentArrangements.map((arr) => `<option value="${arr.id}">${escapeHtml(arr.name)}${arr.is_default ? " · default" : ""}</option>`).join("");
    const pickedArrangement = forceArrangementId && currentArrangements.some((a) => String(a.id) === forceArrangementId)
      ? forceArrangementId
      : String((currentArrangements.find((a) => Number(a.is_default) === 1) || currentArrangements[0] || { id: "" }).id || "");
    arrangementSelect.value = pickedArrangement;
    RS.currentArrangementId = pickedArrangement;
    await syncTrackContext(sid, forceTrackId);
  };
  let songs: SongRow[] = [];
  try { songs = await fetchJson<SongRow[]>(API_SONGS, { credentials: "include" }); } catch { }
  sel.innerHTML = `<option value="">${songs.length ? t("songChoose") : t("songEmpty")}</option>`;
  songs.forEach(s => { const o = document.createElement("option"); o.value = String(s.id); o.textContent = s.title; sel.appendChild(o); });
  sel.addEventListener("change", async () => {
    const sid = sel.value; if (!sid) { writeSessionState({ songId: undefined } as any); updateSongGpAttachUi(false); return; }
    if (RS.scoreDirty) await persistScore(true);
    errEl.textContent = t("scoreLoadingErr");
    if (btnPlay) btnPlay.disabled = true;
    stopAutoScroll(document.getElementById("btn-auto-scroll") as HTMLButtonElement | null);
    stopMetronome(document.getElementById("btn-tab-canvas-metro") as HTMLButtonElement | null);
    RS.sectionLoopEnabled = false;
    RS.activeSectionLoop = null;
    const loopBtn = document.getElementById("btn-loop-section");
    if (loopBtn) loopBtn.textContent = t("scoreLoop");
    try {
      await syncArrangementContext(sid, preferred?.arrangementId || undefined, preferred?.trackId || undefined);
      setTabStatus(t("tabStatusLoaded"));
      errEl.textContent = "";
      try {
        const song = await fetchJson<SongRow>(`${API_SONGS}/${sid}`, { credentials: "include" });
        RS.currentSongLyricsRaw = song?.lyrics || "[]";
        if (tabEditor && tabInstrument && RS.currentSongLyricsRaw.trim() && RS.currentSongLyricsRaw !== "[]") {
          const inst = (tabInstrument.value || "guitar") as TabInstrument;
          const { applyTabFromSongLyrics } = await import("../utils/lyrics-tab-sync");
          const applied = applyTabFromSongLyrics({
            tabEditor,
            lyricsRaw: RS.currentSongLyricsRaw,
            instrument: inst,
            tabCanvas: RS.tabCanvasEditor as import("../osmd/TabEditorCanvas").TabEditorCanvas | null,
          });
          if (applied) {
            const { markTabNotationEdited, flushTabNotationMemorySync } = await import("./tab-notation-autosave");
            markTabNotationEdited();
            flushTabNotationMemorySync();
            syncTabEditorToMusicXml();
          }
        }
        if (RS.lyricsOverlayVisible) {
          const editor = RS.tabCanvasEditor as import("../osmd/TabEditorCanvas").TabEditorCanvas | null;
          void import("./lyrics-measure-strip").then(
            ({ loadLyricsTimelineFromRaw, refreshLyricsMeasureStrip }) => {
              loadLyricsTimelineFromRaw(RS.currentSongLyricsRaw, editor?.getMeasureCount());
              void refreshLyricsMeasureStrip();
            },
          );
        }
        RS.currentSongKeyCenter = song?.key_center || "";
        RS.songToneAssets = Array.isArray(song?.tone_assets) ? song.tone_assets : [];
        updateSongGpAttachUi(Boolean(song?.has_gp_file));
        RS.selectedToneAssetId = "";
        refreshToneSimSelect(tabInstrument?.value as TabInstrument | undefined);
        RS.rehearsalBpm = Math.max(40, Number.parseInt(String(song?.bpm ?? "120"), 10) || 120);
        // Count-in is played when the user presses play, not when the song is selected.
        RS.songCountInBeats = Math.max(0, Math.min(16, Number(song?.intro_count_in ?? 0) || 0));

        updateTechnicalHeader(song?.title || "...", song?.artist || "", song?.key_center || "", RS.rehearsalBpm);

        // Load per-song transpose preference
        loadTransposePrefs(sid);

        RS.rehearsalSections = buildSectionRanges(song?.lyrics);
        RS.rehearsalTotalMeasures = RS.rehearsalSections.length ? RS.rehearsalSections[RS.rehearsalSections.length - 1].endMeasure : 0;
        RS.teleprompterTitle = String(song?.title || sel.selectedOptions[0]?.textContent || t("teleNoSong"));
        RS.teleprompterLyrics = formatLyricsForTeleprompter(song?.lyrics);

        rerenderLyricsPanel();

        if (tabEditor && tabInstrument) {
          RS.teleprompterTab = buildTabForTeleprompter(song?.lyrics, tabEditor.value);
          RS.teleprompterTabTitle = `${t("scorePanelTab")} · ${tabInstrument.value.toUpperCase()}`;
        }
      RS.teleprompterController?.update({ title: RS.teleprompterTitle, content: RS.teleprompterLyrics, tabText: RS.teleprompterTab, tabTitle: RS.teleprompterTabTitle, activeSectionIndex: RS.teleprompterActiveSectionIndex });
      } catch {
        RS.rehearsalBpm = 120;
        updateTechnicalHeader(String(sel.selectedOptions[0]?.textContent || "..."), "", "", 120);
        RS.rehearsalSections = [];
        RS.rehearsalTotalMeasures = 0;
        RS.teleprompterTitle = String(sel.selectedOptions[0]?.textContent || t("teleNoSong"));
        RS.currentSongLyricsRaw = "[]";
        RS.currentSongKeyCenter = "";
        updateSongGpAttachUi(false);
        RS.transposeOffset = 0;
        RS.teleprompterLyrics = t("teleLyricsError");
        RS.teleprompterController?.update({ title: RS.teleprompterTitle, content: RS.teleprompterLyrics, tabText: RS.teleprompterTab, tabTitle: RS.teleprompterTabTitle, activeSectionIndex: RS.teleprompterActiveSectionIndex });
      }
      refreshRehearsalControls();
      refreshNotationSectionSelector();
      const prefs = readRehearsalPrefs();
      const sectionSelect = document.getElementById("sel-loop-section") as HTMLSelectElement | null;
      if (sectionSelect && RS.rehearsalSections.length && prefs.lastLoopSectionIdx >= 0 && prefs.lastLoopSectionIdx < RS.rehearsalSections.length) {
        sectionSelect.value = String(prefs.lastLoopSectionIdx);
      }
      const r_rec = await fetch(API_RECORDINGS(sid), { credentials: "include" });
      if (r_rec.ok) {
        const recs: RecordingRow[] = await r_rec.json(); const pref = recs.find((rx) => rx.is_preferred) || recs[0];
        if (pref) { loadAudioFromUrl(pref.url); if (btnPlay) btnPlay.disabled = false; (document.getElementById("dock-play") as any).disabled = false; }
      }
      updateMeasureDisplay(RS.osmdAdapter?.getCurrentMeasureNumber() ?? null);
      setElementTextById("dock-song", sel.selectedOptions[0].textContent || "...");
      writeSessionState({ songId: sid, arrangementId: RS.currentArrangementId, trackId: RS.currentTrackId } as any);
    } catch (e) { errEl.textContent = t("scoreLoadError", { msg: String(e) }); }
  });

  arrangementSelect?.addEventListener("change", async () => {
    const sid = sel.value;
    if (!sid) return;
    if (RS.scoreDirty) await persistScore(true);
    RS.currentArrangementId = arrangementSelect.value;
    await syncTrackContext(sid);
    writeSessionState({ arrangementId: RS.currentArrangementId } as any);
  });
  trackSelect?.addEventListener("change", async () => {
    const sid = sel.value;
    if (!sid) return;
    if (RS.scoreDirty) await persistScore(true);
    await syncTrackContext(sid, trackSelect.value);
    writeSessionState({ trackId: RS.currentTrackId } as any);
  });
  bindMemberModeControl(async () => {
    setMemberRehearsalMode(!RS.memberModeEnabled);
    writeSessionState({ memberModeEnabled: RS.memberModeEnabled } as Parameters<typeof writeSessionState>[0]);
    refreshMemberModeUi();
    const sid = sel.value;
    if (!sid) return;
    await syncTrackContext(sid);
  });
  refreshMemberModeUi();
  btnArrangementNew?.addEventListener("click", async () => {
    const sid = sel.value;
    if (!sid) return;
    const name = await promptTextAction({
      title: t("songArrModalNameTitle"),
      message: t("songArrModalNameMsg"),
      placeholder: t("songArrModalNamePlaceholder"),
      defaultValue: `Arrangement ${currentArrangements.length + 1}`,
      confirmText: t("commonAccept"),
      cancelText: t("commonCancel"),
    });
    if (!name) return;
    const aid = await createArrangement(sid, name);
    await syncArrangementContext(sid, String(aid));
  });
  btnTrackNew?.addEventListener("click", async () => {
    const sid = sel.value;
    const aid = arrangementSelect?.value || "";
    if (!sid || !aid) return;
    const trackDraft = await promptTrackAction({
      title: t("songTrackModalInstrumentTitle"),
      message: t("songTrackModalInstrumentMsg"),
      defaultInstrument: "guitar",
      instruments: [
        { value: "guitar", label: t("songTrackInstrumentGuitar") },
        { value: "bass", label: t("songTrackInstrumentBass") },
        { value: "drums", label: t("songTrackInstrumentDrums") },
        { value: "keyboard", label: t("songTrackInstrumentKeyboard") },
        { value: "harmonica", label: "Armónica" },
        { value: "other", label: t("songTrackInstrumentOther") },
      ],
      labelPlaceholder: t("songTrackModalNamePlaceholder"),
      defaultLabel: `guitar ${currentTracks.filter((t) => t.instrument === "guitar").length + 1}`,
      confirmText: t("commonAccept"),
      cancelText: t("commonCancel"),
    });
    if (!trackDraft) return;
    const instrument = trackDraft.instrument;
    const instrumentCount = currentTracks.filter((t) => t.instrument === instrument).length + 1;
    const label = (trackDraft.label || `${instrument} ${instrumentCount}`) || undefined;
    const tid = await createArrangementTrack(aid, instrument, label);
    await syncTrackContext(sid, String(tid));
  });

  const bpmInputDirect = document.getElementById("input-bpm-direct") as HTMLInputElement | null;
  bpmInputDirect?.addEventListener("change", async () => {
    const val = Number.parseInt(bpmInputDirect.value, 10);
    if (!Number.isFinite(val) || val < 40 || val > 280) {
       bpmInputDirect.value = String(RS.rehearsalBpm);
       return;
    }
    RS.rehearsalBpm = val;
    refreshRehearsalControls();
    
    const sid = getSelectedSongId();
    if (sid) {
       await fetchOk(`${API_SONGS}/${sid}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bpm: RS.rehearsalBpm }),
          credentials: "include"
       });
       await syncSongDurationFromNotation(sid);
    }
  });
}

export function ensureContextMenuUnlocked(): void {
  if (!RS.rightClickUnlocked) {
    document.addEventListener(
      "contextmenu",
      (ev) => {
        ev.stopPropagation();
      },
      true
    );
    RS.rightClickUnlocked = true;
  }
}

export function resetStudioTransientUi(): void {
  // We no longer stop metronome or recording here to allow persistence
  stopAutoScroll();
  stopTabSimulation();
  RS.paintTabSimStepRuler = null;
  closeTeleprompter();
  RS.detachScoreShortcuts?.();
  RS.detachScoreShortcuts = null;
}


export async function bumpScoreZoomAndApply(delta: number): Promise<void> {
  RS.scoreZoom = clampScoreZoom(RS.scoreZoom + delta);
  await applyScoreZoom();
}

/** Clicks `beats` times at `bpm`, then calls `then` on the downbeat after the last click. */
export function playCountIn(bpm: number, beats: number, then?: () => void): void {
  if (beats <= 0 || bpm <= 0) {
    then?.();
    return;
  }
  if (!RS.audioContext) RS.audioContext = new AudioContext();
  const ctx = RS.audioContext;
  const ms = (60 / bpm) * 1000;
  let fired = 0;
  const fireClick = () => {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.setValueAtTime(fired === 0 ? 1200 : 900, ctx.currentTime);
    env.gain.setValueAtTime(0.15, ctx.currentTime);
    env.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
    osc.connect(env);
    env.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.05);
    fired += 1;
    if (fired < beats) setTimeout(fireClick, ms);
    else if (then) setTimeout(then, ms);
  };
  fireClick();
}

export {
  setMemberRehearsalMode,
  refreshMemberModeUi,
  applyScoreWorkspaceChrome,
  initMobileScorePerformMode,
} from "./rehearsal-member-mode";

export {
  resetToCanvasTabView,
  activateGpTabView,
  activateCanvasTabView,
  switchToGpTabView,
  refreshAlphaTabControls,
  loadGpScore,
  setScoreOverlayVisible,
  switchNotationView,
  toggleScoreOverlay,
  syncTabEditorToMusicXml,
  resolveTabRawForConversion,
  convertTabRawToMusicXml,
  getActiveTabSurface,
} from "./notation-view";

export {
  playGlobalAudioInDock,
  jumpToRehearsalMark,
  syncDockPlayIcon,
  seekGlobalAudio,
  dockWavesurferPlayPause,
  toggleMetronome,
  setPlaybackSpeed,
  setLoopA,
  setLoopB,
  clearLoop,
} from "./rehearsal-dock-audio";
