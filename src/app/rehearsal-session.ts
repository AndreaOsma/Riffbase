/**
 * Rehearsal session lifecycle: studio score state, save hooks, and dock audio.
 */

import WaveSurfer from "wavesurfer.js";
import { t } from "../i18n";
import { templateBlank } from "../musicxml/templates";
import { buildTabFromXml, buildXmlFromTab, type TabInstrument } from "../musicxml/tabs";
import { OsmdAdapter } from "../osmd/OsmdAdapter";
import {
  InstrumentSimEngine,
  type InstrumentSimSettings,
  type SimPreset,
} from "../utils/instrument-sim";
import { API_MEMBERS, API_SONGS } from "../config";
import { fetchJson, fetchOk } from "../utils/http";
import { readRehearsalPrefs } from "../utils/rehearsal-prefs";
import { readSessionState, writeSessionState } from "../utils/session-storage";
import { showToast } from "../utils/toast";
import { parseTabMatrix } from "../utils/tab-matrix";
import { escapeHtml } from "../utils/sanitize";
import { countMusicXmlMeasures } from "../utils/musicxml-measures";
import { openStudioTeleprompter } from "../utils/studio-teleprompter";
import { playInExternalAudioWindow } from "../utils/external-audio-window";
import { isYoutubeUrl, playYoutubeInMiniPlayer, toggleYoutubeMiniPlayerPlayback } from "../utils/youtube-player";
import { promptTextAction, promptTrackAction, setElementTextById } from "../utils/ui";
import { formatTime } from "../utils/format-time";
import { formatLyricsForTeleprompter, buildSectionRanges, buildTabForTeleprompter } from "./rehearsal-format";
import type { RehearsalPrefs } from "../types/studio";
import type { ArrangementRow, ArrangementTrackRow } from "../types/studio";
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


const API_RECORDINGS = (sid: string) => `${API_SONGS}/${sid}/recordings`;

export function clampScoreZoom(next: number): number {
  return Math.min(SCORE_ZOOM_MAX, Math.max(SCORE_ZOOM_MIN, next));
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

export function setMemberRehearsalMode(enabled: boolean): void {
  RS.memberModeEnabled = Boolean(enabled);
}

function estimateSongDurationSecondsFromNotation(xml: string, bpm: number): number | null {
  const measures = Math.max(0, countMusicXmlMeasures(xml));
  if (!measures) return null;
  const safeBpm = Math.max(40, Number.isFinite(bpm) ? bpm : 120);
  const seconds = Math.round((measures * 4 * 60) / safeBpm);
  return Math.max(1, seconds);
}

export async function loadScoreXml(xml: string): Promise<void> {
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

export function setScoreDirtyState(next: boolean): void {
  RS.scoreDirty = next;
  if (!RS.scoreDirty && RS.scoreAutosaveTimer !== null) {
    window.clearTimeout(RS.scoreAutosaveTimer);
    RS.scoreAutosaveTimer = null;
  }
  if (RS.scoreDirty && RS.scoreAutosaveTimer === null && !RS.scoreSaveInFlight) {
    RS.scoreAutosaveTimer = window.setTimeout(() => {
      RS.scoreAutosaveTimer = null;
      void persistScore(true);
    }, 1200);
  }
  const saveBtn = document.getElementById("btn-save-score") as HTMLButtonElement | null;
  if (!saveBtn) return;
  if (RS.scoreSaveInFlight) {
    saveBtn.textContent = t("scoreSaveSaving");
    saveBtn.disabled = true;
    return;
  }
  saveBtn.disabled = false;
  saveBtn.textContent = RS.scoreDirty ? t("scoreSaveDirty") : t("scoreSavePlain");
}

export async function persistScore(silent = false): Promise<boolean> {
  const sid = getSelectedSongId();
  if (!sid) {
    if (!silent) showToast(t("toastSelectSongSave"), "error", 2600);
    return false;
  }
  if (RS.scoreSaveInFlight) return false;
  if (!RS.currentScoreXml.trim()) {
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
  try {
    const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
    const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
    if (tabEditor && tabInstrument) {
      if (RS.notationViewMode === "tab") {
        const tabRaw = tabEditor.value.trim();
        if (tabRaw) {
          const title = (document.getElementById("song-select") as HTMLSelectElement | null)?.selectedOptions?.[0]?.textContent || "Partitura";
          RS.currentScoreXml = buildXmlFromTab(title, tabInstrument.value as TabInstrument, tabRaw);
        }
      } else if (RS.currentScoreXml.trim()) {
        const out = buildTabFromXml(RS.currentScoreXml, tabInstrument.value as TabInstrument);
        tabEditor.value = out.tabText;
        tabInstrument.value = out.instrument;
      }
    }
    const trackId = getSelectedTrackId();
    if (trackId) {
      RS.currentScoreRevision = await putTrackMusicXml(trackId, RS.currentScoreXml, RS.currentScoreRevision);
      if (tabEditor && tabInstrument) {
        RS.currentTabRevision = await putTrackTab(
          trackId,
          tabEditor.value || "",
          tabInstrument.value || "guitar",
          RS.tabSections,
          RS.currentTabRevision,
        );
      }
    } else {
      await fetchOk(`${API_SONGS}/${sid}/musicxml`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/vnd.recordare.musicxml+xml" },
        body: RS.currentScoreXml,
      });
    }
    const durationSeconds = estimateSongDurationSecondsFromNotation(RS.currentScoreXml, RS.rehearsalBpm);
    await fetchOk(`${API_SONGS}/${sid}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duration_seconds: durationSeconds }),
    });
    setScoreDirtyState(false);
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
  if (RS.osmdAdapter) await RS.osmdAdapter.applyZoom(RS.scoreZoom);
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
  if (RS.notationViewMode === "tab") {
    const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
    const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
    const instrument = (tabInstrument?.value || "guitar") as TabInstrument;
    const steps = Math.max(1, parseTabMatrix(tabEditor?.value || "", instrument).length);
    const current = Math.max(1, Math.min(steps, Number(RS.tabCursorStep || 0) + 1));
    range.min = "1";
    range.max = String(steps);
    range.value = String(current);
    label.textContent = t("scoreCursorStep", { current, total: steps });
    return;
  }
  const totalFromXml = Math.max(0, countMusicXmlMeasures(RS.currentScoreXml));
  const total = Math.max(1, totalFromXml || RS.rehearsalTotalMeasures || 1);
  const current = Math.max(1, Math.min(total, RS.osmdAdapter?.getCurrentMeasureNumber() || RS.displayedMeasure || 1));
  range.min = "1";
  range.max = String(total);
  range.value = String(current);
  label.textContent = t("scoreCursorMeasure", { current, total });
}

export function goToNotationCursorPosition(nextPos: number): void {
  const target = Math.max(1, Math.round(nextPos || 1));
  if (RS.notationViewMode === "tab") {
    const tabStepInput = document.getElementById("tab-step-input") as HTMLInputElement | null;
    if (!tabStepInput) return;
    tabStepInput.value = String(target);
    tabStepInput.dispatchEvent(new Event("change"));
    refreshNotationCursorUi();
    return;
  }
  const totalFromXml = Math.max(0, countMusicXmlMeasures(RS.currentScoreXml));
  const total = Math.max(1, totalFromXml || RS.rehearsalTotalMeasures || 1);
  const jumped = RS.osmdAdapter?.jumpToMeasure(target, total) ?? target;
  updateMeasureDisplay(jumped);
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
  const scoreWaveform = document.getElementById("waveform");
  const waveformHost = scoreWaveform || ensurePersistentWaveformHost();
  if (RS.wavesurfer) { RS.wavesurfer.destroy(); }
  RS.wavesurfer = WaveSurfer.create({ container: waveformHost, height: 100, waveColor: "rgba(139, 90, 158, 0.65)", progressColor: "rgba(212, 114, 168, 0.95)", url, normalize: true });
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

export function pulseBeat(): void {
  const pulse = document.getElementById("visual-pulse");
  if (!pulse) return;
  pulse.style.opacity = "0.2";
  window.setTimeout(() => { pulse.style.opacity = "0"; }, 120);
}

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
  return prefs.tabSimPresetGuitar;
}

export function stopTabSimulation(button?: HTMLButtonElement | null, status?: string): void {
  const resolved = status ?? t("scoreTabReady");
  RS.tabSimEngine?.stop(resolved);
  RS.tabSimPlaying = false;
  if (button) button.textContent = button.id === "btn-notation-simulate" ? "▶" : t("scoreTabSimulate");
  setElementTextById("tab-play-step", t("scoreTabStepDash"));
  setTabStatus(resolved);
  const wrap = document.getElementById("tab-active-ruler-wrap");
  if (wrap) {
    wrap.hidden = true;
    document.getElementById("tab-active-ruler")?.replaceChildren();
  }
}

export function startTabSimulation(
  raw: string,
  instrument: TabInstrument,
  settings: InstrumentSimSettings,
  button?: HTMLButtonElement | null
): boolean {
  const matrix = parseTabMatrix(raw, instrument);
  if (!matrix.length) return false;
  if (!RS.audioContext) RS.audioContext = new AudioContext();
  if (!RS.tabSimEngine) RS.tabSimEngine = new InstrumentSimEngine(() => {
    if (!RS.audioContext) RS.audioContext = new AudioContext();
    return RS.audioContext;
  });
  RS.tabSimPlaying = true;
  if (button) button.textContent = button.id === "btn-notation-simulate" ? "■" : t("tabSimStopSimulator");
  const started = RS.tabSimEngine.start(matrix, instrument, {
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
      if (!playing && button) button.textContent = button.id === "btn-notation-simulate" ? "▶" : t("scoreTabSimulate");
      setTabStatus(message);
    }
  });
  if (!started) {
    RS.tabSimPlaying = false;
    if (button) button.textContent = button.id === "btn-notation-simulate" ? "▶" : t("scoreTabSimulate");
    setTabStatus(t("tabStatusNoSimData"));
    return false;
  }
  return true;
}

export function startMetronome(button: HTMLButtonElement): void {
  if (RS.metronomeTimer !== null) {
    stopMetronome(button);
    return;
  }
  button.textContent = t("scoreClickOn");
  setElementTextById("metronome-status", t("scoreClickOn"));
  RS.metronomeCountInRemaining = 4;
  setElementTextById("metronome-count", t("metronomeCountIn", { n: RS.metronomeCountInRemaining }));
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
  }, beatMs);
}

export function closeTeleprompter(): void {
  RS.teleprompterController?.close();
  RS.teleprompterController = null;
}

export function openTeleprompter(): void {
  void openStudioTeleprompter({
    title: RS.teleprompterTitle,
    content: RS.teleprompterLyrics,
    trackId: RS.currentTrackId || undefined,
    fallbackScoreXml: RS.currentScoreXml,
    fallbackTabText: RS.teleprompterTab,
    fallbackTabTitle: RS.teleprompterTabTitle || undefined,
    initialActiveSectionIndex: RS.teleprompterActiveSectionIndex,
    initialShowScore: true,
    initialShowTab: true,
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
        { credentials: "same-origin" },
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
        ? currentTracks.filter((tr) => preferredInstruments.includes(String(tr.instrument || "").trim().toLowerCase()))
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
      tabEditor.value = tabPayload.tabText || "";
      tabInstrument.value = (tabPayload.tabInstrument || "guitar");
      tabInstrument.dispatchEvent(new Event("change"));
        RS.teleprompterTab = buildTabForTeleprompter(RS.teleprompterLyrics, tabEditor.value, tabInstrument.value as TabInstrument);
        RS.teleprompterTabTitle = `${t("scorePanelTab")} · ${tabInstrument.value.toUpperCase()}`;
        RS.teleprompterController?.update({ tabText: RS.teleprompterTab, tabTitle: RS.teleprompterTabTitle });
      setScoreDirtyState(false);
    }
    RS.tabCursorStep = 0;
    refreshNotationCursorUi();
    refreshNotationSectionSelector();
    applyPendingBassTabForSong(sid);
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
  let songs: any[] = [];
  try { songs = await fetchJson<any[]>(API_SONGS, { credentials: "same-origin" }); } catch { }
  sel.innerHTML = `<option value="">${songs.length ? t("songChoose") : t("songEmpty")}</option>`;
  songs.forEach(s => { const o = document.createElement("option"); o.value = String(s.id); o.textContent = s.title; sel.appendChild(o); });
  sel.addEventListener("change", async () => {
    const sid = sel.value; if (!sid) return;
    errEl.textContent = t("scoreLoadingErr");
    if (btnPlay) btnPlay.disabled = true;
    stopAutoScroll(document.getElementById("btn-auto-scroll") as HTMLButtonElement | null);
    stopMetronome(document.getElementById("btn-click-track") as HTMLButtonElement | null);
    RS.sectionLoopEnabled = false;
    RS.activeSectionLoop = null;
    const loopBtn = document.getElementById("btn-loop-section");
    if (loopBtn) loopBtn.textContent = t("scoreLoop");
    try {
      await syncArrangementContext(sid, preferred?.arrangementId || undefined, preferred?.trackId || undefined);
      setTabStatus(t("tabStatusLoaded"));
      errEl.textContent = "";
      try {
        const song = await fetchJson<any>(`${API_SONGS}/${sid}`, { credentials: "same-origin" });
        RS.rehearsalBpm = Math.max(40, Number.parseInt(String(song?.bpm ?? "120"), 10) || 120);
        RS.rehearsalSections = buildSectionRanges(song?.lyrics);
        RS.rehearsalTotalMeasures = RS.rehearsalSections.length ? RS.rehearsalSections[RS.rehearsalSections.length - 1].endMeasure : 0;
        RS.teleprompterTitle = String(song?.title || sel.selectedOptions[0]?.textContent || t("teleNoSong"));
        RS.teleprompterLyrics = formatLyricsForTeleprompter(song?.lyrics);
        if (tabEditor && tabInstrument) {
          RS.teleprompterTab = buildTabForTeleprompter(song?.lyrics, tabEditor.value, tabInstrument.value as TabInstrument);
          RS.teleprompterTabTitle = `${t("scorePanelTab")} · ${tabInstrument.value.toUpperCase()}`;
        }
      RS.teleprompterController?.update({ title: RS.teleprompterTitle, content: RS.teleprompterLyrics, tabText: RS.teleprompterTab, tabTitle: RS.teleprompterTabTitle, activeSectionIndex: RS.teleprompterActiveSectionIndex });
      } catch {
        RS.rehearsalBpm = 120;
        RS.rehearsalSections = [];
        RS.rehearsalTotalMeasures = 0;
        RS.teleprompterTitle = String(sel.selectedOptions[0]?.textContent || t("teleNoSong"));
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
      const r_rec = await fetch(API_RECORDINGS(sid), { credentials: "same-origin" });
      if (r_rec.ok) {
        const recs = await r_rec.json(); const pref = recs.find((rx: any) => rx.is_preferred) || recs[0];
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
    RS.currentArrangementId = arrangementSelect.value;
    await syncTrackContext(sid);
    writeSessionState({ arrangementId: RS.currentArrangementId } as any);
  });
  trackSelect?.addEventListener("change", async () => {
    const sid = sel.value;
    if (!sid) return;
    await syncTrackContext(sid, trackSelect.value);
    writeSessionState({ trackId: RS.currentTrackId } as any);
  });
  const memberModeBtn = document.getElementById("btn-member-mode") as HTMLButtonElement | null;
  const refreshMemberModeUi = () => {
    if (!memberModeBtn) return;
    memberModeBtn.classList.toggle("btn-primary", RS.memberModeEnabled);
    memberModeBtn.classList.toggle("btn-ghost", !RS.memberModeEnabled);
    memberModeBtn.textContent = RS.memberModeEnabled ? "Modo ensayo: ON" : "Modo ensayo";
    if (btnArrangementNew) btnArrangementNew.disabled = RS.memberModeEnabled;
    if (btnTrackNew) btnTrackNew.disabled = RS.memberModeEnabled;
  };
  memberModeBtn?.addEventListener("click", async () => {
    setMemberRehearsalMode(!RS.memberModeEnabled);
    writeSessionState({ memberModeEnabled: RS.memberModeEnabled } as any);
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
  stopAutoScroll();
  stopMetronome();
  stopTuningTone();
  stopTabSimulation();
  RS.paintTabSimStepRuler = null;
  closeTeleprompter();
  RS.detachScoreShortcuts?.();
  RS.detachScoreShortcuts = null;
}

export function applyPersistedScoreZoom(session: { zoom?: number }): void {
  if (typeof session.zoom === "number" && Number.isFinite(session.zoom)) {
    RS.scoreZoom = session.zoom;
  }
  RS.scoreZoom = clampScoreZoom(RS.scoreZoom);
}

export function playGlobalAudioInDock(url: string, label: string): void {
  if (!url) return;
  if (isYoutubeUrl(url)) {
    const started = playYoutubeInMiniPlayer(url, label);
    if (!started) return;
    const dock = document.querySelector(".transport-dock") as HTMLElement;
    if (dock) dock.style.display = "flex";
    setElementTextById("dock-song", label);
    setElementTextById("dock-rec", t("dockPlaying", { label }));
    setElementTextById("dock-time", "YouTube");
    return;
  }
  const startedExternal = playInExternalAudioWindow(url, label);
  if (startedExternal) {
    if (RS.wavesurfer) {
      RS.wavesurfer.destroy();
      RS.wavesurfer = undefined;
    }
    const dock = document.querySelector(".transport-dock") as HTMLElement;
    if (dock) dock.style.display = "flex";
    setElementTextById("dock-song", label);
    setElementTextById("dock-rec", t("dockPlaying", { label }));
    setElementTextById("dock-time", "External");
    return;
  }
  void loadAudioFromUrl(url);
  const dock = document.querySelector(".transport-dock") as HTMLElement;
  if (dock) dock.style.display = "flex";
  setElementTextById("dock-song", label);
  setElementTextById("dock-rec", t("dockPlaying", { label }));
  RS.wavesurfer?.once("ready", () => RS.wavesurfer?.play());
}

export function dockWavesurferPlayPause(): void {
  if (toggleYoutubeMiniPlayerPlayback()) return;
  RS.wavesurfer?.playPause();
}

export async function bumpScoreZoomAndApply(delta: number): Promise<void> {
  RS.scoreZoom = clampScoreZoom(RS.scoreZoom + delta);
  await applyScoreZoom();
}

