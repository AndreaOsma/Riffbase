/**
 * TAB strip controls: templates, simulate/export, and chord palette wiring.
 */

import { t } from "../i18n";
import { showToast } from "../utils/toast";
import type { RehearsalPrefs } from "../types/studio";
import type { TabInstrument } from "../musicxml/tabs";
import { buildTabFromXml } from "../musicxml/tabs";
import {
  chordShapeForInstrument,
  expandTabMatrixToStep,
  parseTabMatrix,
  serializeTabMatrix,
  TAB_STEPS_PER_MEASURE,
} from "../utils/tab-matrix";
import {
  defaultPresetForInstrument,
  exportTabSimulationWav,
  type InstrumentSimSettings,
  type SimPreset,
} from "../utils/instrument-sim";
import { readRehearsalPrefs, writeRehearsalPrefs } from "../utils/rehearsal-prefs";
import { renderTabPreviewGrid } from "../utils/tab-preview-grid";
import { RS } from "./rehearsal-state";
import {
  refreshNotationCursorUi,
  persistScore,
  resolveTabSimPreset,
  setScoreDirtyState,
  setTabStatus,
  startTabSimulation,
  stopTabSimulation,
  syncTeleprompterActiveSectionFromTabStep,
} from "./rehearsal-session";

export type ScoreRehearsalTabControlRefs = {
  songSelect: HTMLSelectElement | null;
  tabEditor: HTMLTextAreaElement | null;
  tabInstrument: HTMLSelectElement | null;
  tabStepInput: HTMLInputElement | null;
  tabPalette: HTMLDivElement | null;
  tabChordRoot: HTMLSelectElement | null;
  tabChordQuality: HTMLSelectElement | null;
  notationSimulateBtn: HTMLButtonElement | null;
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
    tabEditor,
    tabInstrument,
    tabStepInput,
    tabPalette,
    tabChordRoot,
    tabChordQuality,
    notationSimulateBtn,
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
  const tabKeyboardVisual = document.getElementById("tab-keyboard-visual") as HTMLDivElement | null;
  const tabSectionSelect = document.getElementById("tab-section-select") as HTMLSelectElement | null;
  const TAB_PAGE_SIZE = 64;

  let tabCursorStep = 0;
  let tabPageIndex = 0;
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
    if (raw === "bass" || raw === "drums" || raw === "keyboard") return raw;
    return "guitar";
  };
  const keyboardLaneToMidi: Record<string, number> = { C5: 72, A4: 69, F4: 65, C4: 60 };
  const isBlackKey = (midi: number): boolean => [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);
  const noteName = (midi: number): string => {
    const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const idx = ((midi % 12) + 12) % 12;
    const octave = Math.floor(midi / 12) - 1;
    return `${names[idx]}${octave}`;
  };
  const renderKeyboardVisual = (active: Set<number>) => {
    if (!tabKeyboardVisual) return;
    const instrument = readTabInstrument();
    if (instrument !== "keyboard") {
      tabKeyboardVisual.style.display = "none";
      tabKeyboardVisual.innerHTML = "";
      return;
    }
    tabKeyboardVisual.style.display = "";
    const startMidi = 48;
    const total = 29; // C3..E5
    const keys = Array.from({ length: total }, (_, i) => startMidi + i).map((midi) => {
      const black = isBlackKey(midi);
      const pressed = active.has(midi);
      const cls = `tab-piano-key ${black ? "tab-piano-key--black" : "tab-piano-key--white"}${pressed ? " tab-piano-key--active" : ""}`;
      const label = noteName(midi);
      return `<div class="${cls}" data-midi="${midi}" title="MIDI ${midi}">${label}</div>`;
    }).join("");
    tabKeyboardVisual.innerHTML = `<div class="tab-piano">${keys}</div>`;
  };
  const keyboardMidisForStep = (step: number): Set<number> => {
    const active = new Set<number>();
    if (!tabEditor) return active;
    const matrix = parseTabMatrix(tabEditor.value, readTabInstrument());
    if (readTabInstrument() !== "keyboard") return active;
    matrix.order.forEach((lane) => {
      const base = keyboardLaneToMidi[lane];
      if (!Number.isFinite(base)) return;
      const tok = String((matrix.rows.get(lane) || [])[step] || "-").trim();
      if (!/^\d+$/.test(tok)) return;
      const offset = Number.parseInt(tok, 10);
      if (!Number.isFinite(offset) || offset < 0 || offset > 24) return;
      active.add(base + offset);
    });
    return active;
  };
  const syncTabPreview = () => {
    if (!tabPreviewHost || !tabEditor) return;
    const startCol = Math.max(0, tabPageIndex * TAB_PAGE_SIZE);
    const localActive = tabCursorStep >= startCol && tabCursorStep < (startCol + TAB_PAGE_SIZE)
      ? (tabCursorStep - startCol)
      : -1;
    tabPreviewHost.innerHTML = renderTabPreviewGrid(tabEditor.value, {
      maxSteps: TAB_PAGE_SIZE,
      startCol,
      activeCol: localActive >= 0 ? localActive : undefined,
      truncateHint: t("tabPreviewTruncated", { n: TAB_PAGE_SIZE }),
      editable: true,
    });
    const matrix = parseTabMatrix(tabEditor.value, readTabInstrument());
    const pageTotal = Math.max(1, Math.ceil(Math.max(1, matrix.length) / TAB_PAGE_SIZE));
    const pageBadge = document.getElementById("tab-page-inline");
    const prevBtn = document.getElementById("btn-tab-prev-page") as HTMLButtonElement | null;
    const nextBtn = document.getElementById("btn-tab-next-page") as HTMLButtonElement | null;
    tabPageIndex = Math.max(0, Math.min(pageTotal - 1, tabPageIndex));
    if (pageBadge) pageBadge.textContent = t("scorePageLabel", { current: tabPageIndex + 1, total: pageTotal });
    if (prevBtn) prevBtn.disabled = tabPageIndex <= 0;
    if (nextBtn) nextBtn.disabled = tabPageIndex >= (pageTotal - 1);
    renderKeyboardVisual(keyboardMidisForStep(tabCursorStep));
  };
  const syncTeleprompterTab = () => {
    if (!tabEditor || !tabInstrument) return;
    RS.teleprompterTab = tabEditor.value || "";
    RS.teleprompterTabTitle = `${t("scorePanelTab")} · ${tabInstrument.value.toUpperCase()}`;
    RS.teleprompterController?.update({ tabText: RS.teleprompterTab, tabTitle: RS.teleprompterTabTitle });
  };

  const syncTabCursorInput = () => {
    RS.tabCursorStep = Math.max(0, tabCursorStep);
    syncTeleprompterActiveSectionFromTabStep(RS.tabCursorStep);
    if (tabStepInput) tabStepInput.value = String(tabCursorStep + 1);
    syncTabPreview();
    refreshNotationCursorUi();
  };
  const sectionStepRange = (): { start: number; end: number; key: string } | null => {
    if (!tabSectionSelect?.value) return null;
    const idx = Number.parseInt(tabSectionSelect.value, 10);
    if (!Number.isFinite(idx) || idx < 0 || idx >= RS.rehearsalSections.length) return null;
    const sec = RS.rehearsalSections[idx];
    const start = Math.max(0, (sec.startMeasure - 1) * TAB_STEPS_PER_MEASURE);
    const end = Math.max(start, sec.endMeasure * TAB_STEPS_PER_MEASURE - 1);
    return { start, end, key: sec.label };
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
    if (options?.setCursor) {
      const matrix = parseTabMatrix(next, readTabInstrument());
      tabCursorStep = Math.min(Math.max(0, tabCursorStep), Math.max(0, matrix.length - 1));
      tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
    }
    syncTabCursorInput();
    if (options?.status) setTabStatus(options.status);
    setScoreDirtyState(true);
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
  renderChordPalette();
  tabInstrument?.addEventListener("change", () => {
    renderChordPalette();
    renderTabPresetOptions();
    if (!tabEditor) return;
    const normalized = parseTabMatrix(tabEditor.value, readTabInstrument());
    applyTabText(serializeTabMatrix(normalized), { setCursor: true, status: t("tabStatusInstrumentUpdated") });
    pushTabUndo(tabEditor.value);
    tabRedoStack.length = 0;
    syncTeleprompterTab();
    renderKeyboardVisual(keyboardMidisForStep(tabCursorStep));
  });
  tabStepInput?.addEventListener("change", () => {
    const parsed = Number.parseInt(tabStepInput.value || "", 10);
    tabCursorStep = Number.isFinite(parsed) ? Math.max(0, parsed - 1) : 0;
    tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
    syncTabCursorInput();
  });
  document.getElementById("btn-tab-step-prev")?.addEventListener("click", () => {
    tabCursorStep = Math.max(0, tabCursorStep - 1);
    tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
    syncTabCursorInput();
  });
  document.getElementById("btn-tab-step-next")?.addEventListener("click", () => {
    tabCursorStep += 1;
    tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
    syncTabCursorInput();
  });
  document.getElementById("btn-tab-prev-page")?.addEventListener("click", () => {
    tabPageIndex = Math.max(0, tabPageIndex - 1);
    syncTabPreview();
  });
  document.getElementById("btn-tab-next-page")?.addEventListener("click", () => {
    const matrix = parseTabMatrix(tabEditor?.value || "", readTabInstrument());
    const pageTotal = Math.max(1, Math.ceil(Math.max(1, matrix.length) / TAB_PAGE_SIZE));
    tabPageIndex = Math.min(pageTotal - 1, tabPageIndex + 1);
    syncTabPreview();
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
    if (RS.tabSimPlaying) stopTabSimulation(notationSimulateBtn, t("tabSimStopped"));
    tabCursorStep = 0;
    syncTabCursorInput();
    setTabStatus(t("tabStatusCursorStep1"));
  });
  document.getElementById("btn-tab-apply-section")?.addEventListener("click", () => {
    const range = sectionStepRange();
    if (!range) return;
    tabCursorStep = range.start;
    tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
    syncTabCursorInput();
    const snap = RS.tabSections[range.key];
    if (!snap?.tab_text || !tabEditor) return;
    const base = parseTabMatrix(tabEditor.value || "", readTabInstrument());
    const chunk = parseTabMatrix(snap.tab_text, readTabInstrument());
    expandTabMatrixToStep(base, range.end);
    base.order.forEach((lane) => {
      const row = base.rows.get(lane) || [];
      const secRow = chunk.rows.get(lane) || [];
      for (let i = 0; i < (range.end - range.start + 1); i += 1) {
        row[range.start + i] = secRow[i] || "-";
      }
      base.rows.set(lane, row);
    });
    tabEditor.value = serializeTabMatrix(base);
    syncTabPreview();
    setTabStatus(`${t("scoreJump")} ${range.key}`);
    setScoreDirtyState(true);
  });
  document.getElementById("btn-tab-save-section")?.addEventListener("click", async () => {
    const range = sectionStepRange();
    if (!range || !tabEditor) return;
    const matrix = parseTabMatrix(tabEditor.value, readTabInstrument());
    const clip = {
      order: [...matrix.order],
      rows: new Map<string, string[]>(),
      length: 0,
    };
    matrix.order.forEach((lane) => {
      const row = matrix.rows.get(lane) || [];
      const sec = row.slice(range.start, range.end + 1);
      clip.rows.set(lane, sec.length ? sec : ["-"]);
      clip.length = Math.max(clip.length, sec.length);
    });
    RS.tabSections[range.key] = { tab_text: serializeTabMatrix(clip), updated_at: new Date().toISOString() };
    await persistScore(true);
    setTabStatus(`${t("scoreSave")} ${range.key}`);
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
    syncTeleprompterTab();
    setScoreDirtyState(true);
  });
  tabPreviewHost?.addEventListener("click", (ev: Event) => {
    if (!tabEditor) return;
    const target = ev.target as HTMLElement | null;
    const cell = target?.closest(".tab-grid__cell") as HTMLElement | null;
    if (!cell) return;
    const lane = String(cell.dataset.lane || "").trim().toUpperCase();
    const col = Number.parseInt(String(cell.dataset.col || ""), 10);
    if (!lane || !Number.isFinite(col) || col < 0) return;
    const instrument = readTabInstrument();
    const before = tabEditor.value;
    pushTabUndo(before);
    tabRedoStack.length = 0;
    const matrix = parseTabMatrix(before, instrument);
    expandTabMatrixToStep(matrix, col);
    const row = matrix.rows.get(lane);
    if (!row) return;
    const current = String(row[col] || "-").trim().toLowerCase();
    let next = "-";
    if (instrument === "drums") {
      if (current === "-") next = "x";
      else if (current === "x") next = "o";
      else next = "-";
    } else {
      if (current === "-") next = "0";
      else if (/^\d+$/.test(current)) {
        const n = Number.parseInt(current, 10);
        next = n >= 24 ? "-" : String(n + 1);
      } else {
        next = "0";
      }
    }
    row[col] = next;
    matrix.rows.set(lane, row);
    tabEditor.value = serializeTabMatrix(matrix);
    tabCursorStep = col;
      tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
    syncTabCursorInput();
    setTabStatus(t("tabStatusInstrumentUpdated"));
    syncTeleprompterTab();
    setScoreDirtyState(true);
  });
  tabPreviewHost?.addEventListener("focusout", (ev: FocusEvent) => {
    if (!tabEditor) return;
    const target = ev.target as HTMLElement | null;
    const cell = target?.closest(".tab-grid__cell") as HTMLElement | null;
    if (!cell) return;
    const lane = String(cell.dataset.lane || "").trim().toUpperCase();
    const col = Number.parseInt(String(cell.dataset.col || ""), 10);
    if (!lane || !Number.isFinite(col) || col < 0) return;
    const instrument = readTabInstrument();
    const raw = (cell.textContent || "").trim();
    let next = "-";
    if (instrument === "drums") {
      const low = raw.toLowerCase();
      next = low === "x" || low === "o" || low === "*" ? low : "-";
    } else {
      if (/^\d{1,2}$/.test(raw)) {
        const n = Number.parseInt(raw, 10);
        next = Number.isFinite(n) && n >= 0 && n <= 24 ? String(n) : "-";
      } else if (raw === "-") {
        next = "-";
      }
    }
    const before = tabEditor.value;
    const matrix = parseTabMatrix(before, instrument);
    expandTabMatrixToStep(matrix, col);
    const row = matrix.rows.get(lane);
    if (!row) return;
    row[col] = next;
    matrix.rows.set(lane, row);
    tabEditor.value = serializeTabMatrix(matrix);
    tabCursorStep = col;
    tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
    syncTabCursorInput();
    syncTeleprompterTab();
    setScoreDirtyState(true);
  });
  tabPreviewHost?.addEventListener("keydown", (ev: KeyboardEvent) => {
    if (!tabPreviewHost) return;
    const target = ev.target as HTMLElement | null;
    const cell = target?.closest(".tab-grid__cell") as HTMLElement | null;
    if (!cell) return;
    if (ev.key !== "Tab" && ev.key !== "Enter") return;
    ev.preventDefault();

    const lane = String(cell.dataset.lane || "").trim().toUpperCase();
    const col = Number.parseInt(String(cell.dataset.col || ""), 10);
    if (!lane || !Number.isFinite(col)) return;

    const delta = ev.shiftKey ? -1 : 1;
    const nextCol = Math.max(0, col + delta);
    tabCursorStep = nextCol;
    tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
    syncTabCursorInput();

    requestAnimationFrame(() => {
      const nextCell = tabPreviewHost.querySelector(
        `.tab-grid__cell[data-lane="${lane}"][data-col="${nextCol}"]`,
      ) as HTMLElement | null;
      if (!nextCell) return;
      nextCell.focus();
      const sel = window.getSelection();
      if (!sel) return;
      const range = document.createRange();
      range.selectNodeContents(nextCell);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    });
  });
  tabEditor?.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowLeft" && ev.altKey) {
      ev.preventDefault();
      tabCursorStep = Math.max(0, tabCursorStep - 1);
      tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
      syncTabCursorInput();
    } else if (ev.key === "ArrowRight" && ev.altKey) {
      ev.preventDefault();
      tabCursorStep += 1;
      tabPageIndex = Math.floor(tabCursorStep / TAB_PAGE_SIZE);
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
    if (tabInstrument.value === "bass") {
      tabEditor.value = `G| - - - - - - - -
D| - - - - - - - -
A| 0 - 3 - 5 - 3 -
E| - - - - - - - -`;
    } else if (tabInstrument.value === "keyboard") {
      tabEditor.value = `C5| 0 - 2 - 4 - 2 -
A4| - - - - - - - -
F4| - - 0 - - - 0 -
C4| 0 - - - 0 - - -`;
    } else if (tabInstrument.value === "drums") {
      tabEditor.value = `HH| x x x x x x x x
SD| - - x - - - x -
BD| o - - - o - - -
LT| - - - o - - - -
HT| - - - - - o - -
FT| - - - - - - - o
CR| - - - - - - - -`;
    } else {
      tabEditor.value = `E| 0 - 2 - 3 - 2 -
B| - - - - - - - -
G| - - - - - - - -
D| - - - - - - - -
A| - - - - - - - -
E| - - - - - - - -`;
    }
    tabCursorStep = 0;
    tabPageIndex = 0;
    syncTabCursorInput();
    pushTabUndo(tabEditor.value);
    tabRedoStack.length = 0;
    setTabStatus(t("tabStatusTemplateLoaded"));
    setScoreDirtyState(true);
  });
  notationSimulateBtn?.addEventListener("click", () => {
    if (!tabEditor) return;
    if (RS.tabSimPlaying) {
      stopTabSimulation(notationSimulateBtn, t("tabSimStopped"));
      notationSimulateBtn.textContent = "▶";
      return;
    }
    let raw = tabEditor.value;
    let instrument = readTabInstrument();
    if (RS.notationViewMode === "score") {
      if (!RS.currentScoreXml.trim()) {
        showToast(t("toastNoScoreSim"), "error", 1800);
        return;
      }
      try {
        const out = buildTabFromXml(RS.currentScoreXml, instrument);
        raw = out.tabText;
        instrument = out.instrument;
        if (tabInstrument?.value === "keyboard") instrument = "keyboard" as TabInstrument;
        tabEditor.value = raw;
        if (tabInstrument) tabInstrument.value = instrument;
        renderTabPresetOptions();
      } catch (err) {
        showToast(String(err), "error", 2200);
        return;
      }
    }
    const started = startTabSimulation(
      raw,
      instrument,
      {
        ...readTabSimSettings(0),
        onStep: (step) => {
          tabCursorStep = step;
          syncTabCursorInput();
        }
      },
      notationSimulateBtn,
    );
    if (!started) {
      showToast(t("toastNoTabSim"), "error", 1600);
      setTabStatus(t("tabStatusNoSimData"));
      notationSimulateBtn.textContent = "▶";
      return;
    }
    notationSimulateBtn.textContent = "■";
  });
  tabExportWavBtn?.addEventListener("click", () => {
    if (!tabEditor) return;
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
