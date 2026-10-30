/**
 * TAB strip controls: templates, simulate/export, and chord palette wiring.
 */

import { t } from "../i18n";
import { showToast } from "../utils/toast";
import type { RehearsalPrefs } from "../types/studio";
import { buildTabDataFromXml, buildTabFromXml, type TabInstrument } from "../musicxml";
import { isTabCanvasJson, type TabEditorCanvas } from "../osmd/TabEditorCanvas";
import {
  chordShapeForInstrument,
  expandTabMatrixToStep,
  parseTabMatrix,
  serializeTabMatrix,
} from "../utils/tab-matrix";
import {
  defaultPresetForInstrument,
  exportTabSimulationWav,
  type InstrumentSimSettings,
  type SimPreset,
} from "../utils/instrument-sim";
import { readRehearsalPrefs, writeRehearsalPrefs } from "../utils/rehearsal-prefs";
import { renderTabPreviewGrid } from "../utils/tab-preview-grid";
import {
  exportCanvasTabAsWav,
  playCanvasTabViaAlphaTab,
  stopCanvasTabPlayback,
} from "./notation-view";
import { updateTabStudioChrome } from "./tab-studio-ui";
import { enrichTabSimSettings, refreshToneSimSelect } from "./tone-sim-bridge";
import { RS } from "./rehearsal-state";
import {
  resolveTabSimPreset,
  setScoreDirtyState,
  setTabStatus,
  startTabSimulation,
  stopTabSimulation,
} from "./rehearsal-session";
import { icon } from "../utils/icons";
import { escapeHtml } from "../utils/sanitize";

export type ScoreRehearsalTabControlRefs = {
  songSelect: HTMLSelectElement | null;
  tabEditor: HTMLTextAreaElement | null;
  tabInstrument: HTMLSelectElement | null;
  tabStepInput: HTMLInputElement | null;
  tabPalette: HTMLDivElement | null;
  tabChordRoot: HTMLSelectElement | null;
  tabChordQuality: HTMLSelectElement | null;
  tabSimulateBtn: HTMLButtonElement | null;
  tabSimulateCursorBtn: HTMLButtonElement | null;
  scoreSimulateBtn: HTMLButtonElement | null;
  tabExportWavBtn: HTMLButtonElement | null;
  tabPresetSelect: HTMLSelectElement | null;
  tabSwingInput: HTMLInputElement | null;
  tabHumanizeInput: HTMLInputElement | null;
  tabVolumeInput: HTMLInputElement | null;
  tabLoopStartInput: HTMLInputElement | null;
  tabLoopEndInput: HTMLInputElement | null;
  tabLoopToggleBtn: HTMLButtonElement | null;
  tabDecayInput: HTMLInputElement | null;
};

/** TAB editor, chord palette, conversion, simulation, WAV export. */
export function registerScoreRehearsalTabControls(refs: ScoreRehearsalTabControlRefs): void {
  const {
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
  } = refs;

  const tabPreviewHost = document.getElementById("tab-preview-grid");
  const TAB_PREVIEW_MAX = 240;

  let tabCursorStep = 0;
  const tabUndoStack: string[] = [];
  const tabRedoStack: string[] = [];
  let tabLoopEnabled = false;
  const tabPrefs = readRehearsalPrefs();
  RS.paintTabSimStepRuler = (total: number, activeStep: number) => {
    const wrap = document.getElementById("tab-active-ruler-wrap");
    const ruler = document.getElementById("tab-active-ruler");
    if (!wrap || !ruler || total < 1) return;
    wrap.hidden = false;
    const w = Math.min(56, total);
    const off = Math.max(0, Math.min(activeStep - Math.floor(w / 2), total - w));
    ruler.replaceChildren();
    ruler.style.display = "grid";
    ruler.style.gap = "3px";
    ruler.style.gridTemplateColumns = `repeat(${w}, minmax(3px, 1fr))`;
    for (let i = 0; i < w; i += 1) {
      const idx = off + i;
      const cell = document.createElement("span");
      cell.className = `tab-active-ruler__cell${idx === activeStep ? " tab-active-ruler__cell--active" : ""}`;
      cell.title = t("scoreRulerStep", { n: idx + 1 });
      ruler.appendChild(cell);
    }
  };
  const readTabInstrument = (): TabInstrument => {
    const raw = String(tabInstrument?.value || "guitar");
    if (raw === "bass" || raw === "drums") return raw;
    return "guitar";
  };
  const syncTabPreview = () => {
    if (!tabPreviewHost || !tabEditor) return;
    if (isTabCanvasJson(tabEditor.value) || RS.tabCanvasEditor) return;
    tabPreviewHost.innerHTML = renderTabPreviewGrid(tabEditor.value, {
      maxSteps: TAB_PREVIEW_MAX,
      activeCol: tabCursorStep,
      truncateHint: t("tabPreviewTruncated", { n: TAB_PREVIEW_MAX }),
    });
  };

  const syncTabCursorInput = () => {
    if (tabStepInput) tabStepInput.value = String(tabCursorStep + 1);
    syncTabPreview();
  };
  const readTabSimSettings = (startStepRaw?: number): InstrumentSimSettings => {
    const matrix = parseTabMatrix(tabEditor?.value || "", readTabInstrument());
    const startFromCursor = Number.isFinite(startStepRaw as number) ? Math.max(0, Number(startStepRaw)) : tabCursorStep;
    const maxStep = Math.max(0, matrix.length - 1);
    const start = Math.min(startFromCursor, maxStep);
    const loopStart = Math.max(0, (Number.parseInt(tabLoopStartInput?.value || "1", 10) || 1) - 1);
    const loopEnd = Math.max(loopStart, (Number.parseInt(tabLoopEndInput?.value || String(loopStart + 1), 10) || loopStart + 1) - 1);
    const swing = Math.max(0, Math.min(0.45, (Number.parseInt(tabSwingInput?.value || "0", 10) || 0) / 100));
    const humanize = Math.max(0, Math.min(0.45, (Number.parseInt(tabHumanizeInput?.value || "8", 10) || 0) / 100));
    const volume = Math.max(0.2, Math.min(2, (Number.parseInt(tabVolumeInput?.value || "100", 10) || 100) / 100));
    const preset = (tabPresetSelect?.value || defaultPresetForInstrument(readTabInstrument())) as SimPreset;
    const decayScale = Math.max(0.45, Math.min(1.5, (Number.parseInt(tabDecayInput?.value || "100", 10) || 100) / 100));
    return {
      bpm: RS.rehearsalBpm,
      swing,
      humanize,
      volume,
      decayScale,
      preset,
      startStep: tabLoopEnabled ? Math.min(loopStart, maxStep) : start,
      endStep: tabLoopEnabled ? Math.min(loopEnd, maxStep) : maxStep,
      loop: tabLoopEnabled
    };
  };
  const renderTabPresetOptions = () => {
    if (!tabPresetSelect) return;
    const instrument = readTabInstrument();
    const options = instrument === "bass"
      ? (["finger", "pick"] as const)
      : instrument === "drums"
        ? (["tight", "room"] as const)
        : (["clean", "crunch", "muted"] as const);
    const selected = tabPresetSelect.value || defaultPresetForInstrument(instrument);
    tabPresetSelect.innerHTML = options.map((opt) => `<option value="${opt}">${opt.toUpperCase()}</option>`).join("");
    const canUseSelected = (options as readonly string[]).includes(selected);
    tabPresetSelect.value = canUseSelected ? selected : defaultPresetForInstrument(instrument);
  };
  const pushTabUndo = (snapshot: string) => {
    if (tabUndoStack.length && tabUndoStack[tabUndoStack.length - 1] === snapshot) return;
    tabUndoStack.push(snapshot);
    if (tabUndoStack.length > 120) tabUndoStack.shift();
  };
  const applyTabText = (next: string, options?: { setCursor?: boolean; status?: string }) => {
    if (!tabEditor) return;
    tabEditor.value = next;
    (RS.tabCanvasEditor as any)?.loadFromTextarea();
    if (options?.setCursor) {
      const matrix = parseTabMatrix(next, readTabInstrument());
      tabCursorStep = Math.min(Math.max(0, tabCursorStep), Math.max(0, matrix.length - 1));
    }
    syncTabCursorInput();
    if (options?.status) setTabStatus(options.status);
  };
  const renderChordPalette = () => {
    if (!tabPalette || !tabInstrument) return;
    const instrument = readTabInstrument();
    const chords = instrument === "bass"
      ? ["C", "D", "E", "F", "G", "A", "B", "Cm", "Dm", "Em", "Fm", "Gm", "Am", "Bm"]
      : instrument === "drums"
        ? []
        : ["C", "Cm", "D", "Dm", "E", "Em", "F", "G", "A", "Am", "B", "Bm", "C7", "D7", "E7", "G7", "A7"];
    if (!chords.length) {
      tabPalette.innerHTML = `<span class="label-muted" style="margin:0;">${t("scorePaletteDrums")}</span>`;
      return;
    }
    tabPalette.innerHTML = chords.map((name) => `<button class="btn btn-ghost btn-compact tab-chord-btn" data-chord="${name}">${name}</button>`).join("");
    tabPalette.querySelectorAll(".tab-chord-btn").forEach((btn) => btn.addEventListener("click", () => {
      const chord = (btn as HTMLButtonElement).dataset.chord || "";
      if (!tabEditor || !chord) return;
      const canvas = RS.tabCanvasEditor as TabEditorCanvas | null;
      if (canvas && isTabCanvasJson(tabEditor.value)) {
        if (canvas.insertChord(chord)) {
          setTabStatus(t("tabChordInserted", { chord }));
        } else {
          showToast(t("toastChordNoVoicing", { chord }), "error", 1800);
        }
        return;
      }
      const shape = chordShapeForInstrument(instrument, chord);
      if (!shape) {
        showToast(t("toastChordNoVoicing", { chord }), "error", 1800);
        return;
      }
      const before = tabEditor.value;
      pushTabUndo(before);
      tabRedoStack.length = 0;
      const matrix = parseTabMatrix(before, instrument);
      expandTabMatrixToStep(matrix, tabCursorStep);
      matrix.order.forEach((lane, idx) => {
        const row = matrix.rows.get(lane) || [];
        row[tabCursorStep] = shape[idx] || "-";
        matrix.rows.set(lane, row);
      });
      tabCursorStep += 1;
      applyTabText(serializeTabMatrix(matrix), { setCursor: true, status: t("tabChordInserted", { chord }) });
    }));
  };
  if (tabEditor) pushTabUndo(tabEditor.value);
  syncTabCursorInput();
  if (tabSwingInput) tabSwingInput.value = String(Math.round(tabPrefs.tabSimSwing * 100));
  if (tabHumanizeInput) tabHumanizeInput.value = String(Math.round(tabPrefs.tabSimHumanize * 100));
  if (tabVolumeInput) tabVolumeInput.value = String(Math.round(tabPrefs.tabSimVolume * 100));
  if (tabDecayInput) tabDecayInput.value = String(Math.round(tabPrefs.tabSimDecayScale * 100));
  if (tabLoopStartInput) tabLoopStartInput.value = "1";
  if (tabLoopEndInput) tabLoopEndInput.value = "16";
  if (tabPresetSelect) {
    tabPresetSelect.value = resolveTabSimPreset(readTabInstrument(), tabPrefs);
  }
  renderTabPresetOptions();
  refreshToneSimSelect(readTabInstrument());
  document.getElementById("tab-sim-tone-asset")?.addEventListener("change", () => {
    RS.selectedToneAssetId = (document.getElementById("tab-sim-tone-asset") as HTMLSelectElement)?.value || "";
  });
  renderChordPalette();
  tabInstrument?.addEventListener("change", () => {
    renderChordPalette();
    renderTabPresetOptions();
    refreshToneSimSelect(readTabInstrument());
    if (!tabEditor) return;
    if (isTabCanvasJson(tabEditor.value)) return; // canvas editor handles instrument change itself
    const normalized = parseTabMatrix(tabEditor.value, readTabInstrument());
    applyTabText(serializeTabMatrix(normalized), { setCursor: true, status: t("tabStatusInstrumentUpdated") });
    pushTabUndo(tabEditor.value);
    tabRedoStack.length = 0;
  });
  tabStepInput?.addEventListener("change", () => {
    const parsed = Number.parseInt(tabStepInput.value || "", 10);
    tabCursorStep = Number.isFinite(parsed) ? Math.max(0, parsed - 1) : 0;
    syncTabCursorInput();
  });
  document.getElementById("btn-tab-step-prev")?.addEventListener("click", () => {
    tabCursorStep = Math.max(0, tabCursorStep - 1);
    syncTabCursorInput();
  });
  document.getElementById("btn-tab-step-next")?.addEventListener("click", () => {
    tabCursorStep += 1;
    syncTabCursorInput();
  });
  document.getElementById("btn-tab-clear-step")?.addEventListener("click", () => {
    if (!tabEditor) return;
    const before = tabEditor.value;
    pushTabUndo(before);
    tabRedoStack.length = 0;
    const matrix = parseTabMatrix(before, readTabInstrument());
    expandTabMatrixToStep(matrix, tabCursorStep);
    matrix.order.forEach((lane) => {
      const row = matrix.rows.get(lane) || [];
      row[tabCursorStep] = "-";
      matrix.rows.set(lane, row);
    });
    applyTabText(serializeTabMatrix(matrix), { setCursor: true, status: t("tabStatusStepCleared") });
  });
  document.getElementById("btn-tab-undo")?.addEventListener("click", () => {
    if (!tabEditor || tabUndoStack.length <= 1) return;
    const current = tabUndoStack.pop();
    if (current !== undefined) tabRedoStack.push(current);
    const prev = tabUndoStack[tabUndoStack.length - 1];
    if (prev !== undefined) applyTabText(prev, { setCursor: true, status: t("tabStatusUndo") });
  });
  document.getElementById("btn-tab-redo")?.addEventListener("click", () => {
    if (!tabEditor || !tabRedoStack.length) return;
    const next = tabRedoStack.pop();
    if (next === undefined) return;
    pushTabUndo(next);
    applyTabText(next, { setCursor: true, status: t("tabStatusRedo") });
  });
  tabPresetSelect?.addEventListener("change", () => {
    const instrument = readTabInstrument();
    const value = (tabPresetSelect.value || defaultPresetForInstrument(instrument)) as SimPreset;
    if (instrument === "bass") {
      writeRehearsalPrefs({ tabSimPresetBass: value as RehearsalPrefs["tabSimPresetBass"] });
    } else if (instrument === "drums") {
      writeRehearsalPrefs({ tabSimPresetDrums: value as RehearsalPrefs["tabSimPresetDrums"] });
    } else {
      writeRehearsalPrefs({ tabSimPresetGuitar: value as RehearsalPrefs["tabSimPresetGuitar"] });
    }
  });
  tabSwingInput?.addEventListener("input", () => {
    writeRehearsalPrefs({ tabSimSwing: Math.max(0, Math.min(0.45, (Number.parseInt(tabSwingInput.value || "0", 10) || 0) / 100)) });
  });
  tabHumanizeInput?.addEventListener("input", () => {
    writeRehearsalPrefs({ tabSimHumanize: Math.max(0, Math.min(0.45, (Number.parseInt(tabHumanizeInput.value || "0", 10) || 0) / 100)) });
  });
  tabVolumeInput?.addEventListener("input", () => {
    writeRehearsalPrefs({ tabSimVolume: Math.max(0.2, Math.min(2, (Number.parseInt(tabVolumeInput.value || "100", 10) || 100) / 100)) });
  });
  tabDecayInput?.addEventListener("input", () => {
    writeRehearsalPrefs({ tabSimDecayScale: Math.max(0.45, Math.min(1.5, (Number.parseInt(tabDecayInput.value || "100", 10) || 100) / 100)) });
  });
  tabLoopToggleBtn?.addEventListener("click", () => {
    tabLoopEnabled = !tabLoopEnabled;
    tabLoopToggleBtn.textContent = tabLoopEnabled ? t("tabLoopToggleOn") : t("tabLoopToggleOff");
  });
  document.getElementById("btn-tab-reset-cursor")?.addEventListener("click", () => {
    if (RS.tabSimPlaying) stopTabSimulation(tabSimulateBtn || tabSimulateCursorBtn, t("tabSimStopped"));
    tabCursorStep = 0;
    syncTabCursorInput();
    setTabStatus(t("tabStatusCursorStep1"));
  });
  document.getElementById("btn-tab-insert-custom-chord")?.addEventListener("click", () => {
    const root = String(tabChordRoot?.value || "").trim();
    const quality = String(tabChordQuality?.value || "").trim();
    const chord = `${root}${quality}`;
    const synthetic = tabPalette?.querySelector(`[data-chord="${chord}"]`) as HTMLButtonElement | null;
    if (synthetic) {
      synthetic.click();
      return;
    }
    showToast(t("toastChordNotInPalette", { chord }), "error", 2200);
  });
  tabEditor?.addEventListener("input", () => {
    pushTabUndo(tabEditor.value);
    tabRedoStack.length = 0;
    syncTabPreview();
  });
  tabEditor?.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowLeft" && ev.altKey) {
      ev.preventDefault();
      tabCursorStep = Math.max(0, tabCursorStep - 1);
      syncTabCursorInput();
    } else if (ev.key === "ArrowRight" && ev.altKey) {
      ev.preventDefault();
      tabCursorStep += 1;
      syncTabCursorInput();
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z") {
      ev.preventDefault();
      (document.getElementById("btn-tab-undo") as HTMLButtonElement | null)?.click();
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "y") {
      ev.preventDefault();
      (document.getElementById("btn-tab-redo") as HTMLButtonElement | null)?.click();
    }
  });
  document.getElementById("btn-tab-template")?.addEventListener("click", () => {
    if (!tabEditor || !tabInstrument) return;
    const useCanvas = Boolean(RS.tabCanvasEditor) || isTabCanvasJson(tabEditor.value);
    let template = "";
    if (tabInstrument.value === "bass") {
      template = `G| - - - - - - - -
D| - - - - - - - -
A| 0 - 3 - 5 - 3 -
E| - - - - - - - -`;
    } else if (tabInstrument.value === "drums") {
      template = `HH| x x x x x x x x
SD| - - x - - - x -
BD| o - - - o - - -
LT| - - - o - - - -
HT| - - - - - o - -
FT| - - - - - - - o
CR| - - - - - - - -`;
    } else {
      template = `E| 0 - 2 - 3 - 2 -
B| - - - - - - - -
G| - - - - - - - -
D| - - - - - - - -
A| - - - - - - - -
E| - - - - - - - -`;
    }
    tabEditor.value = template;
    if (useCanvas) {
      const inst = tabInstrument.value === "bass" ? "bass" : "guitar";
      (RS.tabCanvasEditor as TabEditorCanvas | null)?.setInstrument(inst);
      (RS.tabCanvasEditor as TabEditorCanvas | null)?.loadFromTextarea();
    }
    tabCursorStep = 0;
    syncTabCursorInput();
    pushTabUndo(tabEditor.value);
    tabRedoStack.length = 0;
    setTabStatus(t("tabStatusTemplateLoaded"));
  });
  const playCanvasOrLegacySim = async (btn: HTMLButtonElement | null, fromCursor = false): Promise<void> => {
    if (!tabEditor) return;
    if (isTabCanvasJson(tabEditor.value)) {
      if (RS.tabSimPlaying) {
        stopCanvasTabPlayback();
        RS.tabSimPlaying = false;
        if (btn) btn.innerHTML = `${icon("play", { size: 16 })} ${escapeHtml(t("scoreTabPlay"))}`;
        setTabStatus(t("tabSimStopped"));
        return;
      }
      setTabStatus(t("scoreTabPlay"));
      showToast(t("scoreTabPlay"), "info", 1200);
      const ok = await playCanvasTabViaAlphaTab();
      if (!ok) {
        showToast(t("toastNoTabSim"), "error", 1600);
        setTabStatus(t("tabStatusNoSimData"));
        return;
      }
      RS.tabSimPlaying = true;
      if (btn) btn.innerHTML = `${icon("stop", { size: 16 })} ${escapeHtml(t("tabSimStopSimulator"))}`;
      return;
    }
    if (RS.tabSimPlaying) {
      stopTabSimulation(btn, t("tabSimStopped"));
      return;
    }
    const instrument = readTabInstrument();
    const settings = await enrichTabSimSettings(
      {
        ...readTabSimSettings(fromCursor ? tabCursorStep : 0),
        onStep: (step) => {
          tabCursorStep = step;
          syncTabCursorInput();
        },
      },
      instrument,
    );
    const started = await startTabSimulation(tabEditor.value, instrument, settings, btn);
    if (!started) {
      showToast(t("toastNoTabSim"), "error", 1600);
      setTabStatus(t("tabStatusNoSimData"));
    }
  };

  tabSimulateBtn?.addEventListener("click", () => {
    if (!tabEditor) return;
    void playCanvasOrLegacySim(tabSimulateBtn, false);
  });
  tabSimulateCursorBtn?.addEventListener("click", () => {
    if (!tabEditor) return;
    void playCanvasOrLegacySim(tabSimulateBtn || tabSimulateCursorBtn, true);
  });
  scoreSimulateBtn?.addEventListener("click", async () => {
    if (!RS.currentScoreXml.trim()) {
      showToast(t("toastNoScoreSim"), "error", 1800);
      return;
    }
    if (!tabEditor) return;
    try {
      const pref = readTabInstrument();
      if (RS.tabCanvasEditor || isTabCanvasJson(tabEditor.value)) {
        const { instrument, data } = buildTabDataFromXml(RS.currentScoreXml, pref);
        tabEditor.value = JSON.stringify(data);
        if (tabInstrument) tabInstrument.value = instrument.startsWith("bass") ? "bass" : "guitar";
        (RS.tabCanvasEditor as TabEditorCanvas | null)?.setInstrument(instrument);
        (RS.tabCanvasEditor as TabEditorCanvas | null)?.loadFromTextarea();
        void playCanvasOrLegacySim(tabSimulateBtn || scoreSimulateBtn, false);
        return;
      }
      const out = buildTabFromXml(RS.currentScoreXml, pref);
      tabEditor.value = out.tabText;
      if (tabInstrument) tabInstrument.value = out.instrument;
      renderTabPresetOptions();
      refreshToneSimSelect(out.instrument);
      const scoreSettings = await enrichTabSimSettings(
        {
          ...readTabSimSettings(0),
          onStep: (step) => {
            tabCursorStep = step;
            syncTabCursorInput();
          },
        },
        out.instrument,
      );
      const started = await startTabSimulation(
        out.tabText,
        out.instrument,
        scoreSettings,
        tabSimulateBtn || scoreSimulateBtn,
      );
      if (!started) showToast(t("toastScoreSimFail"), "error", 1800);
    } catch (err) {
      showToast(String(err), "error", 2200);
    }
  });
  tabExportWavBtn?.addEventListener("click", () => {
    if (!tabEditor) return;
    if (isTabCanvasJson(tabEditor.value)) {
      showToast(t("toastWavGenerating"), "info", 1200);
      void exportCanvasTabAsWav(`tab_${Date.now()}`).then((ok) =>
        showToast(ok ? t("toastWavExported") : t("toastNoTabExport"), ok ? "success" : "error", 1600),
      );
      return;
    }
    const raw = tabEditor.value;
    const inst = readTabInstrument();
    const settings = readTabSimSettings(tabCursorStep);
    showToast(t("toastWavGenerating"), "info", 1200);
    window.setTimeout(() => {
      const matrix = parseTabMatrix(raw, inst);
      if (!matrix.length) {
        showToast(t("toastNoTabExport"), "error", 1800);
        return;
      }
      const wav = exportTabSimulationWav(matrix, inst, settings);
      const wavBytes = new Uint8Array(wav.byteLength);
      wavBytes.set(wav);
      const blob = new Blob([wavBytes], { type: "audio/wav" });
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = `tab_sim_${Date.now()}.wav`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
      showToast(t("toastWavExported"), "success", 1400);
    }, 0);
  });
}
