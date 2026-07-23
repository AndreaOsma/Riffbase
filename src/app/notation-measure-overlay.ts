/**
 * Per-measure columns: section label → lyrics → score → tab (same width / row breaks).
 */

import { t } from "../i18n";
import type { TabEditorCanvas } from "../osmd/TabEditorCanvas";
import { renderOsmdMeasureCell, scoreMeasureStripCap } from "../osmd/score-measure-render";
import { ensureMeasuresFilledFromSections, sectionAtMeasure } from "../utils/lyrics-timeline";
import { sectionTypeLabel } from "../utils/section-type-label";
import { showToast } from "../utils/toast";
import { RS } from "./rehearsal-state";

let rebuildGeneration = 0;
let lyricsActiveMeasure = 1;
let scoreActiveMeasure = 1;

function getEditor(): TabEditorCanvas | null {
  return RS.tabCanvasEditor as TabEditorCanvas | null;
}

function getBoard(): HTMLElement | null {
  return document.getElementById("notation-measures-board");
}

export function setOverlayActiveMeasure(measure1: number): void {
  lyricsActiveMeasure = Math.max(1, measure1);
  scoreActiveMeasure = lyricsActiveMeasure;
  highlightOverlayMeasures(measure1);
  getEditor()?.focusActiveMeasureCanvas();
}

export function highlightOverlayMeasures(measure1: number, opts?: { scroll?: boolean }): void {
  const board = getBoard();
  if (!board) return;
  board.querySelectorAll<HTMLElement>(".notation-measure-column").forEach((col) => {
    const n = Number(col.dataset.measure || "0");
    const on = n === measure1;
    col.classList.toggle("is-active", on);
    if (on && opts?.scroll) {
      col.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });
}

export function clearMeasureOverlay(): void {
  rebuildGeneration += 1;
  const board = getBoard();
  if (board) {
    board.innerHTML = "";
    board.setAttribute("hidden", "");
    board.setAttribute("aria-hidden", "true");
  }
  document.getElementById("tab-preview-panel")?.classList.remove("notation-sheet--lyrics-on");
  document.getElementById("tab-preview-panel")?.classList.remove("notation-sheet--score-on");
}

export async function refreshMeasureOverlay(): Promise<void> {
  const board = getBoard();
  const sheet = document.getElementById("tab-preview-panel");
  const editor = getEditor();
  if (!board || !editor) return;

  const positions = editor.getMeasurePositions();
  const layoutRows = editor.getLayoutRows();
  const measureCount = editor.getMeasureCount();
  if (!positions.length || !layoutRows.length || !measureCount) {
    clearMeasureOverlay();
    return;
  }

  const showLyrics = RS.lyricsOverlayVisible;
  const showScore = RS.scoreOverlayVisible && RS.currentScoreXml.trim().length > 0;
  const tabH = editor.measureCanvasHeight();
  const gutter = Math.round(editor.getLayoutGutter());

  if (showLyrics) sheet?.classList.add("notation-sheet--lyrics-on");
  else sheet?.classList.remove("notation-sheet--lyrics-on");
  if (showScore) sheet?.classList.add("notation-sheet--score-on");
  else sheet?.classList.remove("notation-sheet--score-on");

  const lyricsApi = showLyrics ? await import("./lyrics-measure-strip") : null;
  if (lyricsApi) {
    lyricsApi.syncLyricsTimelineMeasureCount(measureCount);
  }

  let doc = lyricsApi?.getLyricsTimelineDocument() ?? { version: 2 as const, measures: [], sections: [] };
  if (showLyrics) {
    doc = ensureMeasuresFilledFromSections(doc);
  }

  const xml = RS.currentScoreXml.trim();
  const zoom = RS.scoreZoom || 1;
  const cap = scoreMeasureStripCap();
  if (showScore && measureCount > cap) {
    showToast(t("tabStudioScoreStripCap", { n: cap }), "info", 4000);
  }

  const gen = ++rebuildGeneration;
  board.innerHTML = "";
  board.removeAttribute("hidden");
  board.setAttribute("aria-hidden", "false");
  board.style.setProperty("--notation-score-gutter", `${gutter}px`);

  for (let rowIdx = 0; rowIdx < layoutRows.length; rowIdx += 1) {
    if (gen !== rebuildGeneration) return;
    const row = layoutRows[rowIdx];

    const rowEl = document.createElement("div");
    rowEl.className = "notation-sync-row";
    rowEl.dataset.tabRow = String(rowIdx);

    const gutterEl = document.createElement("div");
    gutterEl.className = "notation-sync-gutter";
    gutterEl.style.width = `${gutter}px`;
    gutterEl.style.flexBasis = `${gutter}px`;
    rowEl.appendChild(gutterEl);

    for (let m = row.measureStart; m < row.measureEnd; m += 1) {
      const pos = positions[m];
      if (!pos) continue;
      const measure1 = m + 1;
      const w = Math.round(pos.width);

      const col = document.createElement("div");
      col.className = "notation-measure-column";
      col.dataset.measure = String(measure1);
      col.style.width = `${w}px`;
      col.style.flexBasis = `${w}px`;
      if (measure1 === lyricsActiveMeasure || measure1 === scoreActiveMeasure) {
        col.classList.add("is-active");
      }

      const hit = sectionAtMeasure(doc, measure1);
      const isSectionStart =
        hit && Math.max(1, Number(hit.section.startMeasure ?? 1)) === measure1;
      if (isSectionStart) col.classList.add("is-section-start");

      const typeBadge = document.createElement("span");
      typeBadge.className = "notation-measure-type-badge";
      if (hit) {
        typeBadge.textContent = sectionTypeLabel(String(hit.section.type || ""));
        const voice = hit.section.voice ? ` · ${hit.section.voice}` : "";
        if (voice) typeBadge.textContent += voice;
      } else {
        typeBadge.textContent = "—";
        typeBadge.classList.add("is-empty");
      }
      col.appendChild(typeBadge);

      if (showLyrics) {
        const lyricsSlot = document.createElement("div");
        lyricsSlot.className = "notation-slot-lyrics";
        const field = document.createElement("textarea");
        field.className = "notation-lyrics-measure-input";
        field.rows = 2;
        field.value = doc.measures[m] ?? "";
        field.placeholder = String(measure1);
        field.setAttribute("aria-label", t("lyricsStripMeasureLabel", { n: measure1 }));
        field.addEventListener("input", () => {
          doc.measures[m] = field.value;
          void import("./lyrics-measure-strip").then(({ applyLyricsDocFromOverlay }) =>
            applyLyricsDocFromOverlay(),
          );
        });
        field.addEventListener("focus", () => {
          lyricsActiveMeasure = measure1;
          setOverlayActiveMeasure(measure1);
          editor.goToMeasure(measure1, 1);
        });
        lyricsSlot.appendChild(field);
        col.appendChild(lyricsSlot);
      }

      if (showScore && measure1 <= cap) {
        const scoreSlot = document.createElement("div");
        scoreSlot.className = "notation-slot-score notation-score-measure-cell";
        col.appendChild(scoreSlot);
        try {
          await renderOsmdMeasureCell(scoreSlot, xml, measure1, zoom);
        } catch {
          scoreSlot.textContent = "—";
        }
      }

      const tabSlot = document.createElement("div");
      tabSlot.className = "notation-slot-tab";
      tabSlot.style.minHeight = `${tabH}px`;
      const tabCanvas = document.createElement("canvas");
      tabCanvas.className = "tab-measure-canvas";
      tabCanvas.dataset.measure = String(measure1);
      tabCanvas.setAttribute("role", "application");
      tabCanvas.setAttribute("aria-label", `${t("tabStudioEditorAria")} · ${measure1}`);
      tabSlot.appendChild(tabCanvas);
      col.appendChild(tabSlot);

      rowEl.appendChild(col);
    }

    board.appendChild(rowEl);
  }

  editor.setMeasureBoard(board);
  editor.render();
  highlightOverlayMeasures(lyricsActiveMeasure);
}

export function scheduleMeasureOverlayRefresh(): void {
  window.setTimeout(() => {
    void refreshMeasureOverlay();
  }, 80);
}
