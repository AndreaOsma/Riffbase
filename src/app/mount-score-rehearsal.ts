/**
 * Mounts the score rehearsal view: wires OSMD, panels, and session listeners.
 */

import { t } from "../i18n";
import { readSessionState } from "../utils/session-storage";
import { buildScoreRehearsalMarkup } from "./score-rehearsal-markup";
import { registerScoreSetlistPanel } from "./score-rehearsal-setlist";
import { registerScoreRehearsalTransportListeners } from "./score-rehearsal-transport-toolbar";
import { registerScoreRehearsalTabControls } from "./score-rehearsal-tab-controls";
import { registerScoreRehearsalAuxListeners } from "./score-rehearsal-aux-listeners";
import {
  initSongLinkage,
  refreshRehearsalControls,
  setScoreDirtyState,
  setTabStatus,
  updateMeasureDisplay,
} from "./rehearsal-session";
import {
  activateCanvasTabView,
  playCanvasTabViaAlphaTab,
  stopCanvasTabPlayback,
  bindLyricsOverlayToggles,
  bindScoreOverlayToggles,
  setLyricsOverlayVisible,
  setScoreOverlayVisible,
  syncTabEditorToMusicXml,
} from "./notation-view";
import {
  startTabSpeedTrainer,
  stopTabSpeedTrainer,
  toggleTabCanvasMetronome,
} from "./tab-practice-tools";
import {
  focusTabCanvas,
  renderArrangementTrackStrip,
  setActiveTabDuration,
  setTabCanvasPlayUi,
  syncLyricsToggleLabels,
  syncScoreToggleLabels,
  updateTabEditorStatus,
  updateTabStudioChrome,
} from "./tab-studio-ui";
import {
  initMobileScorePerformMode,
  refreshMemberModeUi,
} from "./rehearsal-member-mode";
import { TabEditorCanvas } from "../osmd/TabEditorCanvas";
import type { TabDur } from "../osmd/tab-data";
import { RS } from "./rehearsal-state";
import { registerTunerPanel } from "./score-rehearsal-tuner";
import { mountPracticeTimer } from "./practice-timer";
import { registerRecorderPanel } from "./score-rehearsal-recorder";
import { registerChordPanel } from "./chord-panel";
import { registerScalePanel } from "./scale-panel";
import { registerSongGpAttachControls, updateSongGpAttachUi } from "./song-gp-attach";
import { icon } from "../utils/icons";
export type ScoreRehearsalParams = {
  APP_TITLE: string;
  ROUTE_INDEX: string;
  sidParam: string | null;
  scoreSetlistParam: string | null;
  scoreEventParam: string | null;
  scoreIdx: number;
  arrangementParam: string | null;
  trackParam: string | null;
};

export function mountScoreRehearsalView(cont: HTMLElement, params: ScoreRehearsalParams): void {
  const { sidParam, scoreSetlistParam, scoreEventParam, scoreIdx } = params;
  const session = readSessionState();

  cont.innerHTML = buildScoreRehearsalMarkup();
  const bp = document.getElementById("btn-play") as HTMLButtonElement, es = document.getElementById("err-score")!;
  const hasScoreContext = Boolean(scoreSetlistParam);
  const contextPanel = document.getElementById("score-context-panel") as HTMLDivElement | null;
  const contextTitleEl = document.getElementById("score-context-title");
  const contextSubEl = document.getElementById("score-context-sub");
  const contextSetlistLink = document.getElementById("lnk-score-open-setlist") as HTMLAnchorElement | null;
  const contextEventLink = document.getElementById("lnk-score-open-event") as HTMLAnchorElement | null;
  const btnScorePrevSong = document.getElementById("btn-score-prev-song") as HTMLButtonElement | null;
  const btnScoreNextSong = document.getElementById("btn-score-next-song") as HTMLButtonElement | null;
  // Without a song, show an empty state instead of an empty classic editor.
  const syncNoSongState = () => {
    const s = document.getElementById("song-select") as HTMLSelectElement | null;
    document.getElementById("tab-view-panel")?.classList.toggle("no-song", !s?.value);
  };
  document.getElementById("song-select")?.addEventListener("change", syncNoSongState);
  initSongLinkage(es, bp).then(() => {
    const preferredSong = sidParam || session.songId;
    if (preferredSong) {
      const s = document.getElementById("song-select") as HTMLSelectElement;
      s.value = preferredSong;
      s.dispatchEvent(new Event("change"));
    }
    syncNoSongState();
  });
  registerScoreRehearsalTransportListeners();
  bindScoreOverlayToggles();
  setScoreOverlayVisible(RS.scoreOverlayVisible);
  syncScoreToggleLabels(RS.scoreOverlayVisible);
  bindLyricsOverlayToggles();
  setLyricsOverlayVisible(RS.lyricsOverlayVisible);
  syncLyricsToggleLabels(RS.lyricsOverlayVisible);
  activateCanvasTabView();
  initMobileScorePerformMode();
  refreshMemberModeUi();
  refreshRehearsalControls();
  updateMeasureDisplay(null);
  setScoreDirtyState(false);
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
  const tabStepInput = document.getElementById("tab-step-input") as HTMLInputElement | null;
  const tabPalette = document.getElementById("tab-chord-palette") as HTMLDivElement | null;
  const tabChordRoot = document.getElementById("tab-chord-root") as HTMLSelectElement | null;
  const tabChordQuality = document.getElementById("tab-chord-quality") as HTMLSelectElement | null;
  const tabSimulateBtn = document.getElementById("btn-tab-simulate") as HTMLButtonElement | null;
  const tabSimulateCursorBtn = document.getElementById("btn-tab-simulate-cursor") as HTMLButtonElement | null;
  const scoreSimulateBtn = document.getElementById("btn-score-simulate") as HTMLButtonElement | null;
  const tabExportWavBtn = document.getElementById("btn-tab-export-wav") as HTMLButtonElement | null;
  const tabPresetSelect = document.getElementById("tab-sim-preset") as HTMLSelectElement | null;
  const tabSwingInput = document.getElementById("tab-sim-swing") as HTMLInputElement | null;
  const tabHumanizeInput = document.getElementById("tab-sim-humanize") as HTMLInputElement | null;
  const tabVolumeInput = document.getElementById("tab-sim-volume") as HTMLInputElement | null;
  const tabLoopStartInput = document.getElementById("tab-loop-start") as HTMLInputElement | null;
  const tabLoopEndInput = document.getElementById("tab-loop-end") as HTMLInputElement | null;
  const tabLoopToggleBtn = document.getElementById("btn-tab-loop-toggle") as HTMLButtonElement | null;
  const tabDecayInput = document.getElementById("tab-sim-decay") as HTMLInputElement | null;
  const songSelect = document.getElementById("song-select") as HTMLSelectElement | null;
  registerSongGpAttachControls(() => String(songSelect?.value || "").trim());
  registerScoreSetlistPanel({
    hasScoreContext,
    scoreSetlistParam,
    scoreEventParam,
    scoreIdx,
    sidParam,
    contextPanel,
    contextTitleEl,
    contextSubEl,
    contextSetlistLink,
    contextEventLink,
    btnScorePrevSong,
    btnScoreNextSong,
    songSelect,
  });
  registerScoreRehearsalTabControls({
    songSelect,
    tabEditor,
    tabInstrument,
    tabStepInput,
    tabPalette,
    tabChordRoot,
    tabChordQuality,
    tabSimulateBtn,
    tabSimulateCursorBtn,
    scoreSimulateBtn,
    tabExportWavBtn,
    tabPresetSelect,
    tabSwingInput,
    tabHumanizeInput,
    tabVolumeInput,
    tabLoopStartInput,
    tabLoopEndInput,
    tabLoopToggleBtn,
    tabDecayInput,
  });
  registerScoreRehearsalAuxListeners({ bp });

  // Chord panel
  registerChordPanel();

  // Scale panel
  registerScalePanel();

  // Tuner panel
  registerTunerPanel();

  // Practice timer
  mountPracticeTimer();

  // Recorder panel
  registerRecorderPanel();

  // Focused practice mode toggle
  document.getElementById("btn-practice-mode")?.addEventListener("click", () => {
    const active = document.body.classList.toggle("practice-mode");
    const btn = document.getElementById("btn-practice-mode") as HTMLButtonElement | null;
    if (btn) {
      btn.title = active ? "Exit practice mode" : "Practice mode";
      btn.setAttribute("aria-label", btn.title);
      btn.innerHTML = icon(active ? "exitFullscreen" : "fullscreen");
    }
  });

  // Canvas tab editor
  const tabCanvas = document.getElementById("tab-canvas-editor") as HTMLCanvasElement | null;
  if (tabCanvas && tabEditor) {
    const editor = new TabEditorCanvas(tabCanvas, tabEditor, tabInstrument?.value ?? "guitar");
    RS.tabCanvasEditor = editor;

    editor.onChange(() => {
      updateTabStudioChrome();
      updateTabEditorStatus(editor);
      void import("./tab-notation-autosave").then(({ markTabNotationEdited }) => markTabNotationEdited());
      if (RS.lyricsOverlayVisible) {
        void import("./lyrics-measure-strip").then(({ scheduleLyricsMeasureStripRefresh }) =>
          scheduleLyricsMeasureStripRefresh(),
        );
      }
    });
    editor.onStatusChange(() => updateTabEditorStatus(editor));
    tabCanvas.addEventListener("tab-canvas-layout", () => {
      void import("./notation-measure-overlay").then(({ scheduleMeasureOverlayRefresh }) =>
        scheduleMeasureOverlayRefresh(),
      );
    });
    void import("./notation-measure-overlay").then(({ refreshMeasureOverlay }) => refreshMeasureOverlay());
    renderArrangementTrackStrip();
    setActiveTabDuration("q");
    updateTabStudioChrome();
    focusTabCanvas();
    updateTabEditorStatus(editor);

    document.querySelectorAll<HTMLButtonElement>(".tab-fx-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.closest("details")?.removeAttribute("open");
        const fx = btn.dataset.fx;
        if (fx === "h") editor.applyArticulation("h");
        else if (fx === "p") editor.applyArticulation("p");
        else if (fx === "b") editor.applyArticulation("b");
        else if (fx === "nh") editor.applyArticulation({ nh: true });
        else if (fx === "ah") editor.applyArticulation({ ah: true });
        else if (fx === "ph") editor.applyArticulation({ ph: true });
        else if (fx === "T") editor.applyArticulation("T");
      });
    });

    document.getElementById("btn-tab-arr-track-new")?.addEventListener("click", () => {
      document.getElementById("btn-track-new")?.click();
    });

    document.getElementById("btn-tab-canvas-metro")?.addEventListener("click", () => {
      const btn = document.getElementById("btn-tab-canvas-metro") as HTMLButtonElement;
      toggleTabCanvasMetronome(btn);
    });
    document.getElementById("btn-tab-speed-start")?.addEventListener("click", () => {
      startTabSpeedTrainer();
    });

    document.getElementById("btn-tab-export-exchange")?.addEventListener("click", async () => {
      const songName =
        (document.getElementById("song-select") as HTMLSelectElement | null)?.selectedOptions?.[0]
          ?.textContent || "tab";
      const { exportCanvasTabAsExchange } = await import("./notation-view");
      await exportCanvasTabAsExchange(songName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    });

    document.getElementById("btn-tab-export-musicxml")?.addEventListener("click", async () => {
      const songName =
        (document.getElementById("song-select") as HTMLSelectElement | null)?.selectedOptions?.[0]
          ?.textContent || "tab";
      const { exportCanvasTabAsMusicXml } = await import("./notation-view");
      exportCanvasTabAsMusicXml(songName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    });

    document.getElementById("btn-tab-import-score")?.addEventListener("click", () => {
      void import("./tab-score-import").then(({ openTabScoreImportPicker }) => {
        openTabScoreImportPicker(() => {
          renderArrangementTrackStrip();
          updateTabStudioChrome();
          focusTabCanvas();
        });
      });
    });

    document.querySelectorAll<HTMLButtonElement>(".tab-tg-dur-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = btn.dataset.dur as TabDur;
        if (!d) return;
        editor.setDuration(d);
        setActiveTabDuration(d);
      });
    });

    const tsSelect = document.getElementById("tab-ts-select") as HTMLSelectElement | null;
    tsSelect?.addEventListener("change", () => {
      const raw = tsSelect.value || "4/4";
      const [num, den] = raw.split("/").map((v) => parseInt(v, 10));
      if (num > 0 && den > 0) editor.setMeasureTimeSig([num, den]);
    });

    document.getElementById("btn-tab-dotted")?.addEventListener("click", () => {
      editor.toggleDottedBeat();
      updateTabEditorStatus(editor);
    });
    document.getElementById("btn-tab-rest")?.addEventListener("click", () => {
      editor.toggleRestBeat();
      updateTabEditorStatus(editor);
    });

    document.getElementById("btn-tab-add-measure")?.addEventListener("click", () => editor.addMeasure());
    document.getElementById("btn-tab-del-measure")?.addEventListener("click", () => editor.deleteMeasure());
    document.getElementById("btn-tab-dup-measure")?.addEventListener("click", () => editor.duplicateMeasure());
    document.getElementById("btn-tab-insert-beat")?.addEventListener("click", () => editor.insertBeatAtCursor());
    document.getElementById("btn-tab-delete-beat")?.addEventListener("click", () => editor.deleteBeatAtCursor());

    void import("./tab-studio-chord-sidebar").then(({ mountTabChordSidebar }) => {
      mountTabChordSidebar(editor, tabInstrument);
    });

    // Zoom buttons
    document.getElementById("btn-tab-canvas-zoom-in")?.addEventListener("click", () => {
      editor.setZoom(Math.min(2.0, editor.getZoom() + 0.15));
      updateTabEditorStatus(editor);
    });
    document.getElementById("btn-tab-canvas-zoom-out")?.addEventListener("click", () => {
      editor.setZoom(Math.max(0.5, editor.getZoom() - 0.15));
      updateTabEditorStatus(editor);
    });

    tabInstrument?.addEventListener("change", () => {
      editor.setInstrument(tabInstrument.value);
      void import("./tab-notation-autosave").then(({ markTabNotationEdited }) => markTabNotationEdited());
    });

    // PNG export
    document.getElementById("btn-tab-canvas-export-png")?.addEventListener("click", () => {
      editor.renderCompositeForExport();
      const offscreen = document.createElement("canvas");
      offscreen.width = tabCanvas.width;
      offscreen.height = tabCanvas.height;
      const ctx = offscreen.getContext("2d")!;
      const paper = getComputedStyle(tabCanvas.parentElement ?? document.body)
        .getPropertyValue("--tab-tg-paper-bg")
        .trim() || "#fffef8";
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, offscreen.width, offscreen.height);
      ctx.drawImage(tabCanvas, 0, 0);
      const link = document.createElement("a");
      const songName = (document.getElementById("song-select") as HTMLSelectElement | null)?.options?.[
        (document.getElementById("song-select") as HTMLSelectElement | null)?.selectedIndex ?? 0
      ]?.text ?? "tab";
      link.download = `tab-${songName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
      link.href = offscreen.toDataURL("image/png");
      link.click();
    });
  }

  // Canvas tab playback via AlphaTab
  const playBtn = document.getElementById("btn-tab-canvas-play") as HTMLButtonElement | null;
  const atCanvasCont = document.getElementById("at-canvas-container");
  if (playBtn && atCanvasCont) {
    playBtn.addEventListener("click", async () => {
      if (RS.tabSimPlaying) {
        stopCanvasTabPlayback();
        return;
      }
      playBtn.disabled = true;
      const ok = await playCanvasTabViaAlphaTab();
      playBtn.disabled = false;
      if (!ok) return;
      setTabCanvasPlayUi(true);
    });
  }

  window.addEventListener("studio-appearance-changed", () => {
    (RS.tabCanvasEditor as TabEditorCanvas | null)?.refreshTheme();
    if (RS.scoreOverlayVisible && RS.currentScoreXml.trim()) {
      void import("./score-measure-strip").then(({ refreshScoreMeasureStrip }) =>
        refreshScoreMeasureStrip(),
      );
    }
    if (RS.lyricsOverlayVisible) {
      void import("./lyrics-measure-strip").then(({ refreshLyricsMeasureStrip }) =>
        refreshLyricsMeasureStrip(),
      );
    } else if (RS.currentScoreXml.trim() && RS.scoreSource === "musicxml") {
      void import("./rehearsal-session").then(({ loadScoreXml }) => loadScoreXml(RS.currentScoreXml));
    }
  });
}
