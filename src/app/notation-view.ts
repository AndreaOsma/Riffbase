/**
 * Unified notation view: score ↔ tab switching, GP/canvas surfaces, TAB→MusicXML.
 */

import {
  buildTabDataFromXml,
  buildXmlFromTab,
  buildXmlFromTabData,
  canvasInstrumentToTabInstrument,
  tryParseTabData,
  type TabInstrument,
} from "../musicxml";
import {
  renderArrangementTrackStrip,
  setTabCanvasPlayUi,
  syncLyricsToggleLabels,
  syncScoreToggleLabels,
  updateTabStudioChrome,
} from "./tab-studio-ui";
import type { TabData } from "../osmd/TabEditorCanvas";
import { isTabCanvasJson, type TabEditorCanvas } from "../osmd/TabEditorCanvas";
import { AlphaTabRenderer } from "../osmd/AlphaTabRenderer";
import { mountScorePlayerBar } from "./score-player-bar";
import { getActiveTrack } from "../osmd/tab-data";
import { readRehearsalPrefs } from "../utils/rehearsal-prefs";
import { buildTabDataFromAlphaTabScore } from "../osmd/tab-gp-import";
import { downloadExchangeTabFile, downloadMusicXmlFile } from "../osmd/tab-score-export";
import { canvasPlaybackSpeed, onCanvasPlaybackBeat, resetCanvasSpeedTrainer, stopTabSpeedTrainer } from "./tab-practice-tools";
import { writeRehearsalPrefs } from "../utils/rehearsal-prefs";
import { RS } from "./rehearsal-state";

export type TabSurface = "text" | "canvas" | "gp" | "empty";

export type ResolvedTabContent = {
  instrument: TabInstrument;
  tabRaw?: string;
  tabData?: TabData;
};

export function getActiveTabSurface(): TabSurface {
  const gpView = document.getElementById("at-gp-view") as HTMLElement | null;
  if (gpView && gpView.style.display !== "none" && RS.scoreSource === "gp") return "gp";
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  const raw = String(tabEditor?.value || "").trim();
  if (!raw) return "empty";
  if (isTabCanvasJson(raw)) return "canvas";
  return "text";
}

/** Resolve TAB content for MusicXML conversion (canvas JSON preferred over ASCII). */
export function resolveTabForConversion(
  tabEditor: HTMLTextAreaElement | null,
  tabInstrument: HTMLSelectElement | null,
): ResolvedTabContent | null {
  if (!tabEditor || !tabInstrument) return null;
  const raw = tabEditor.value.trim();
  if (!raw) return null;

  if (isTabCanvasJson(raw)) {
    const tabData = tryParseTabData(tabEditor.value) ?? tryParseTabData(raw);
    if (tabData) {
      return {
        instrument: canvasInstrumentToTabInstrument(getActiveTrack(tabData).instrument),
        tabData,
      };
    }
  }

  return {
    instrument: tabInstrument.value as TabInstrument,
    tabRaw: raw,
  };
}

/** @deprecated Use resolveTabForConversion */
export function resolveTabRawForConversion(
  tabEditor: HTMLTextAreaElement | null,
  tabInstrument: HTMLSelectElement | null,
): { instrument: TabInstrument; tabRaw: string } | null {
  const resolved = resolveTabForConversion(tabEditor, tabInstrument);
  if (!resolved) return null;
  if (resolved.tabData) {
    const canvas = RS.tabCanvasEditor as TabEditorCanvas | null;
    const ascii = canvas?.exportAscii().trim() || "";
    if (!ascii) return null;
    return { instrument: resolved.instrument, tabRaw: ascii };
  }
  if (!resolved.tabRaw) return null;
  return { instrument: resolved.instrument, tabRaw: resolved.tabRaw };
}

export function convertTabToMusicXml(
  title: string,
  resolved: ResolvedTabContent,
  lyricsRaw = "",
  tempo = RS.rehearsalBpm,
): string {
  if (resolved.tabData) {
    return buildXmlFromTabData(title, resolved.tabData, lyricsRaw, tempo);
  }
  if (!resolved.tabRaw?.trim()) throw new Error("empty tab");
  return buildXmlFromTab(title, resolved.instrument, resolved.tabRaw, lyricsRaw);
}

/** @deprecated Use convertTabToMusicXml */
export function convertTabRawToMusicXml(
  title: string,
  instrument: TabInstrument,
  tabRaw: string,
  lyricsRaw = "",
): string {
  return buildXmlFromTab(title, instrument, tabRaw, lyricsRaw);
}

/**
 * Push TAB editor (canvas or ASCII) into RS.currentScoreXml — single in-memory score document.
 */
export function syncTabEditorToMusicXml(): boolean {
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
  const resolved = resolveTabForConversion(tabEditor, tabInstrument);
  if (!resolved) return false;
  const title =
    (document.getElementById("song-select") as HTMLSelectElement | null)?.selectedOptions?.[0]
      ?.textContent || "Partitura";
  try {
    RS.currentScoreXml = convertTabToMusicXml(title, resolved, RS.currentSongLyricsRaw);
    RS.scoreSource = "musicxml";
    return true;
  } catch (err) {
    console.warn("XML sync failed", err);
    return false;
  }
}

/**
 * Derive canvas TAB from RS.currentScoreXml (same music, tab notation).
 */
export function syncScoreXmlToTabEditor(force = false): boolean {
  if (!RS.currentScoreXml.trim() || RS.scoreSource === "gp") return false;
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
  if (!tabEditor) return false;
  try {
    const pref = tabInstrument?.value as TabInstrument | undefined;
    const { instrument, data } = buildTabDataFromXml(RS.currentScoreXml, pref);
    const nextJson = JSON.stringify(data);
    if (!force && tabEditor.value.trim() === nextJson) return true;
    tabEditor.value = nextJson;
    if (tabInstrument) tabInstrument.value = instrument.startsWith("bass") ? "bass" : "guitar";
    const canvas = RS.tabCanvasEditor as TabEditorCanvas | null;
    canvas?.setInstrument(instrument);
    canvas?.loadFromTextarea();
    updateTabStudioChrome();
    renderArrangementTrackStrip();
    return true;
  } catch (err) {
    console.warn("score→tab sync failed", err);
    return false;
  }
}

/** After track load: MusicXML is canonical; tab canvas mirrors it. */
export function reconcileNotationFromScoreXml(): void {
  if (!RS.currentScoreXml.trim()) return;
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  if (tabEditor?.value.trim()) return;
  syncScoreXmlToTabEditor(true);
  if (RS.scoreOverlayVisible) {
    void import("./score-measure-strip").then(({ scheduleScoreMeasureStripRefresh }) =>
      scheduleScoreMeasureStripRefresh(),
    );
  }
  if (RS.lyricsOverlayVisible) {
    void import("./lyrics-measure-strip").then(({ scheduleLyricsMeasureStripRefresh }) =>
      scheduleLyricsMeasureStripRefresh(),
    );
  }
}

/** Play canvas TAB via AlphaTab (SoundFont) with GP-style cursor follow and optional loop. */
export async function playCanvasTabViaAlphaTab(): Promise<boolean> {
  const editor = RS.tabCanvasEditor as TabEditorCanvas | null;
  if (!editor) return false;
  syncTabEditorToMusicXml();
  const tex = editor.getAlphaTex(RS.rehearsalBpm);
  if (!tex.trim()) return false;

  const atCanvasCont = document.getElementById("at-canvas-container");
  if (!atCanvasCont) return false;

  if (!RS.atCanvasRenderer) {
    RS.atCanvasRenderer = new AlphaTabRenderer(atCanvasCont);
  }
  const renderer = RS.atCanvasRenderer;
  resetCanvasSpeedTrainer(RS.rehearsalBpm);
  renderer.onPlaybackBeat = (m, b) => {
    editor.setPlaybackPosition(m, b);
    onCanvasPlaybackBeat(m);
  };
  renderer.onPlaybackStopped = () => {
    editor.clearPlaybackPosition();
    setTabCanvasPlayUi(false);
    RS.tabSimPlaying = false;
  };

  await renderer.loadAlphaTex(tex);
  renderer.clearPlaybackRange();
  const loopRange = editor.getSelectionMeasureRange();
  if (loopRange) {
    const applyLoop = () => renderer.trySetPlaybackRange(loopRange.start, loopRange.end);
    if (!applyLoop()) renderer.whenMidiReady(applyLoop);
  }
  renderer.setPlaybackSpeed(canvasPlaybackSpeed());
  renderer.setCountIn(RS.songCountInBeats > 0 || readRehearsalPrefs().playerCountIn);
  renderer.play();
  return true;
}

export function stopCanvasTabPlayback(): void {
  stopTabSpeedTrainer();
  RS.atCanvasRenderer?.stop();
  (RS.tabCanvasEditor as TabEditorCanvas | null)?.clearPlaybackPosition();
  setTabCanvasPlayUi(false);
  RS.tabSimPlaying = false;
}

function updateScoreOverlayToggleUi(visible: boolean): void {
  for (const id of ["btn-tab-toggle-score"]) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    btn.setAttribute("aria-pressed", visible ? "true" : "false");
    btn.classList.toggle("btn-primary", visible);
    btn.classList.toggle("btn-ghost", !visible);
    btn.classList.toggle("is-active", visible);
    btn.classList.toggle("tab-tg-tool--active", visible);
    btn.classList.toggle("is-active", visible);
  }
}

/** Tablatura siempre visible; partitura por compás encima (misma anchura que cada compás de tab). */
export function setScoreOverlayVisible(visible: boolean): void {
  RS.scoreOverlayVisible = visible;
  RS.notationViewMode = "tab";
  writeRehearsalPrefs({ scoreOverlayVisible: visible, notationViewMode: "tab" });

  document.body.classList.add("notation-tab-active");
  document.body.classList.toggle("notation-score-overlay-visible", visible);

  const sheet = document.getElementById("tab-preview-panel");
  const tabPanel = document.getElementById("tab-view-panel");

  tabPanel?.style.removeProperty("display");
  tabPanel?.removeAttribute("aria-hidden");
  sheet?.classList.toggle("notation-sheet--score-on", visible);

  if (visible) {
    syncTabEditorToMusicXml();
    void import("./tab-notation-autosave").then(({ flushTabNotationMemorySync }) =>
      flushTabNotationMemorySync(),
    );
    void import("./score-measure-strip").then(({ refreshScoreMeasureStrip, highlightScoreMeasure }) => {
      void refreshScoreMeasureStrip().then(() => {
        const ed = RS.tabCanvasEditor as TabEditorCanvas | null;
        if (ed) highlightScoreMeasure(ed.getEditorStatus().measure);
      });
    });
  } else {
    void import("./score-measure-strip").then(({ clearScoreMeasureStrip }) => clearScoreMeasureStrip());
    renderArrangementTrackStrip();
    if (RS.atRenderer && RS.gpFileBytes) activateGpTabView();
    else activateCanvasTabView();
  }

  updateScoreOverlayToggleUi(visible);
  syncScoreToggleLabels(visible);
  void import("./rehearsal-session").then(({ refreshNotationCursorUi }) => refreshNotationCursorUi());
}

export function toggleScoreOverlay(): void {
  setScoreOverlayVisible(!RS.scoreOverlayVisible);
}

/** @deprecated Use setScoreOverlayVisible / toggleScoreOverlay. */
export function switchNotationView(mode: "score" | "tab"): void {
  setScoreOverlayVisible(mode === "score");
}

let scoreOverlayToggleBound = false;
export function bindScoreOverlayToggles(): void {
  if (scoreOverlayToggleBound) return;
  scoreOverlayToggleBound = true;
  const onToggle = () => toggleScoreOverlay();
  document.getElementById("btn-tab-toggle-score")?.addEventListener("click", onToggle);
}

function updateLyricsOverlayToggleUi(visible: boolean): void {
  for (const id of ["btn-tab-toggle-lyrics"]) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    btn.setAttribute("aria-pressed", visible ? "true" : "false");
    btn.classList.toggle("btn-primary", visible);
    btn.classList.toggle("btn-ghost", !visible);
    btn.classList.toggle("is-active", visible);
    btn.classList.toggle("tab-tg-tool--active", visible);
  }
}

export function setLyricsOverlayVisible(visible: boolean): void {
  RS.lyricsOverlayVisible = visible;
  writeRehearsalPrefs({ lyricsOverlayVisible: visible });
  document.body.classList.toggle("notation-lyrics-overlay-visible", visible);
  const sheet = document.getElementById("tab-preview-panel");
  sheet?.classList.toggle("notation-sheet--lyrics-on", visible);

  if (visible) {
    const editor = RS.tabCanvasEditor as TabEditorCanvas | null;
    void import("./lyrics-measure-strip").then(
      ({ loadLyricsTimelineFromRaw, refreshLyricsMeasureStrip, highlightLyricsMeasure }) => {
        loadLyricsTimelineFromRaw(RS.currentSongLyricsRaw, editor?.getMeasureCount());
        void refreshLyricsMeasureStrip().then(() => {
          if (editor) highlightLyricsMeasure(editor.getEditorStatus().measure);
        });
      },
    );
  } else {
    void import("./lyrics-measure-strip").then(({ clearLyricsMeasureStrip }) => clearLyricsMeasureStrip());
  }

  updateLyricsOverlayToggleUi(visible);
  syncLyricsToggleLabels(visible);
}

export function toggleLyricsOverlay(): void {
  setLyricsOverlayVisible(!RS.lyricsOverlayVisible);
}

let lyricsOverlayToggleBound = false;
export function bindLyricsOverlayToggles(): void {
  if (lyricsOverlayToggleBound) return;
  lyricsOverlayToggleBound = true;
  document.getElementById("btn-tab-toggle-lyrics")?.addEventListener("click", () => toggleLyricsOverlay());
}

export function resetToCanvasTabView(): void {
  activateCanvasTabView(true);
  RS.gpFileBytes = null;
  RS.scoreSource = "none";
}

/** Exchange playback panel (optional); canvas editor stays visible above it. */
export function activateGpTabView(): void {
  const canvasView = document.getElementById("tab-canvas-view");
  const gpView = document.getElementById("at-gp-view");
  if (canvasView) canvasView.style.display = "flex";
  if (gpView) gpView.style.display = "";
  RS.scoreSource = "gp";
}

export function activateCanvasTabView(hideGpPlayback = true): void {
  const canvasView = document.getElementById("tab-canvas-view");
  const gpView = document.getElementById("at-gp-view");
  if (canvasView) canvasView.style.display = "flex";
  if (hideGpPlayback && gpView) gpView.style.display = "none";
}

export function switchToGpTabView(): void {
  if (RS.atRenderer) {
    activateGpTabView();
    return;
  }
  if (RS.gpFileBytes) {
    void loadGpScore(RS.gpFileBytes);
  }
}

export function refreshAlphaTabControls(): void {
  RS.atPlayerBar?.refreshTracks();
}

/** Renderer + player bar for the exchange-file view; rebuilt if the view was remounted. */
function ensureGpRenderer(): AlphaTabRenderer {
  const el = document.getElementById("at-container")!;
  if (RS.atRenderer && RS.atRenderer.hostElement !== el) {
    RS.atPlayerBar?.destroy();
    RS.atPlayerBar = null;
    RS.atRenderer.destroy();
    RS.atRenderer = null;
  }
  if (!RS.atRenderer) RS.atRenderer = new AlphaTabRenderer(el);
  const barHost = document.getElementById("at-player-bar");
  if (barHost && !RS.atPlayerBar) {
    RS.atPlayerBar = mountScorePlayerBar(barHost, RS.atRenderer, { filename: () => RS.teleprompterTitle });
  }
  return RS.atRenderer;
}

export async function loadGpScore(bytes: Uint8Array): Promise<void> {
  activateGpTabView();
  const renderer = ensureGpRenderer();
  renderer.onScoreLoaded = () => refreshAlphaTabControls();
  await renderer.loadGp(bytes);
  RS.gpFileBytes = bytes;
  refreshAlphaTabControls();
}

/** Import proprietary tab exchange binary (.gp, .gpx, …) into canvas editor. */
export async function importExchangeBytesToCanvasTab(bytes: Uint8Array): Promise<boolean> {
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  if (!tabEditor) return false;
  const host = document.getElementById("at-canvas-container");
  if (!host) return false;
  const loader = new AlphaTabRenderer(host);
  await loader.loadGp(bytes);
  const score = loader.getScore();
  loader.destroy();
  if (!score) return false;
  const data = buildTabDataFromAlphaTabScore(score);
  tabEditor.value = JSON.stringify(data);
  (RS.tabCanvasEditor as TabEditorCanvas | null)?.loadFromTextarea();
  syncTabEditorToMusicXml();
  activateCanvasTabView();
  setScoreOverlayVisible(false);
  return true;
}


/** Export canvas tab as exchange binary (compatible with common tab editors). */
export async function exportCanvasTabAsExchange(filename = "riffbase-tab"): Promise<boolean> {
  const editor = RS.tabCanvasEditor as TabEditorCanvas | null;
  if (!editor) return false;
  const tex = editor.getAlphaTex(RS.rehearsalBpm);
  if (!tex.trim()) return false;
  const host = document.getElementById("at-canvas-container");
  if (!host) return false;
  if (!RS.atCanvasRenderer) RS.atCanvasRenderer = new AlphaTabRenderer(host);
  await RS.atCanvasRenderer.loadAlphaTex(tex);
  const bytes = RS.atCanvasRenderer.exportGp7();
  if (!bytes?.length) return false;
  downloadExchangeTabFile(bytes, filename);
  return true;
}

/** Render the canvas tab offline with the soundfont and download it as WAV. */
export async function exportCanvasTabAsWav(filename = "riffbase-tab"): Promise<boolean> {
  const editor = RS.tabCanvasEditor as TabEditorCanvas | null;
  if (!editor) return false;
  const tex = editor.getAlphaTex(RS.rehearsalBpm);
  if (!tex.trim()) return false;
  const host = document.getElementById("at-canvas-container");
  if (!host) return false;
  if (!RS.atCanvasRenderer) RS.atCanvasRenderer = new AlphaTabRenderer(host);
  await RS.atCanvasRenderer.loadAlphaTex(tex);
  await new Promise<void>((resolve) => RS.atCanvasRenderer!.whenMidiReady(resolve));
  const blob = await RS.atCanvasRenderer.exportWav().catch(() => null);
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${filename}.wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** Export canvas tab as MusicXML. */
export function exportCanvasTabAsMusicXml(filename = "riffbase-tab"): boolean {
  if (!syncTabEditorToMusicXml() && !RS.currentScoreXml.trim()) return false;
  const xml = RS.currentScoreXml.trim();
  if (!xml) return false;
  downloadMusicXmlFile(xml, filename);
  return true;
}

