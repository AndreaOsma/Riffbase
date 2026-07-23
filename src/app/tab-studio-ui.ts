/**
 * Tab studio chrome — arrangement tracks (song sheet), transport, status.
 */

import { t } from "../i18n";
import { isTabCanvasJson } from "../osmd/TabEditorCanvas";
import type { TabEditorCanvas } from "../osmd/TabEditorCanvas";
import { TAB_DUR_TOOLTIPS, type TabDur } from "../osmd/tab-data";
import { RS } from "./rehearsal-state";

export function syncScoreToggleLabels(visible: boolean): void {
  const label = visible ? t("tabStudioHideScore") : t("tabStudioShowScore");
  for (const id of ["btn-tab-toggle-score"]) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    btn.setAttribute("title", label);
    btn.setAttribute("aria-label", label);
    const text = btn.querySelector(".tab-tg-tool-text");
    if (text) text.textContent = t("menuScores");
  }
}

export function syncLyricsToggleLabels(visible: boolean): void {
  const label = visible ? t("tabStudioHideLyrics") : t("tabStudioShowLyrics");
  for (const id of ["btn-tab-toggle-lyrics"]) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    btn.setAttribute("title", label);
    btn.setAttribute("aria-label", label);
    const text = btn.querySelector(".tab-tg-tool-text");
    if (text) text.textContent = t("menuLyrics");
  }
}

export function updateTabStudioChrome(): void {
  const root = document.getElementById("tab-canvas-view");
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  const isCanvas = Boolean(
    RS.tabCanvasEditor || (tabEditor && isTabCanvasJson(tabEditor.value)),
  );
  root?.classList.toggle("tab-studio--canvas", isCanvas);
  const grid = document.getElementById("tab-preview-grid");
  if (grid) grid.style.display = isCanvas ? "none" : "";
}

export function setTabCanvasPlayUi(playing: boolean): void {
  const btn = document.getElementById("btn-tab-canvas-play") as HTMLButtonElement | null;
  if (!btn) return;
  const icon = btn.querySelector(".tab-tg-tool-icon");
  const text = btn.querySelector(".tab-tg-tool-text");
  if (icon) icon.textContent = playing ? "■" : "▶";
  else btn.textContent = playing ? "■" : "▶";
  const label = playing ? t("tabStudioStop") : t("tabStudioListen");
  if (text) text.textContent = label;
  btn.setAttribute("aria-pressed", playing ? "true" : "false");
  btn.setAttribute("aria-label", label);
  btn.classList.toggle("is-playing", playing);
  btn.title = label;
}

export function setActiveTabDuration(dur: TabDur): void {
  document.querySelectorAll<HTMLButtonElement>(".tab-tg-dur-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.dur === dur);
  });
}

function syncToolbarStatus(st: ReturnType<TabEditorCanvas["getEditorStatus"]>): void {
  const status = document.getElementById("tab-status");
  if (!status) return;
  const durName = TAB_DUR_TOOLTIPS[st.duration] ?? st.duration;
  const parts = [
    t("tabStudioStatMeasure", { n: st.measure }),
    t("tabStudioStatBeat", { n: st.beat }),
  ];
  if (st.stringLabel) parts.push(t("tabStudioStatString", { s: st.stringLabel }));
  if (st.rest) parts.push(t("tabStudioStatRest", { dur: durName }));
  else parts.push(durName);
  status.textContent = parts.join(" · ");
}

/** Live position in toolbar + footer (no tutorial copy). */
export function updateTabEditorStatus(editor?: TabEditorCanvas | null): void {
  const ed = editor ?? (RS.tabCanvasEditor as TabEditorCanvas | null);
  if (!ed) return;
  const st = ed.getEditorStatus();
  const measureEl = document.getElementById("tab-tg-stat-measure");
  const beatEl = document.getElementById("tab-tg-stat-beat");
  const stringEl = document.getElementById("tab-tg-stat-string");
  const durEl = document.getElementById("tab-tg-stat-duration");
  const zoomEl = document.getElementById("tab-tg-zoom-label");
  if (measureEl) measureEl.textContent = t("tabStudioStatMeasure", { n: st.measure });
  if (beatEl) beatEl.textContent = t("tabStudioStatBeat", { n: st.beat });
  if (stringEl) {
    stringEl.textContent = st.stringLabel
      ? t("tabStudioStatString", { s: st.stringLabel })
      : "—";
  }
  const durName = TAB_DUR_TOOLTIPS[st.duration] ?? st.duration;
  if (durEl) {
    if (st.rest) durEl.textContent = t("tabStudioStatRest", { dur: durName });
    else durEl.textContent = st.dotted ? `${durName} (${t("tabStudioStatDotted")})` : durName;
  }
  if (zoomEl) zoomEl.textContent = `${st.zoomPct}%`;
  document.getElementById("btn-tab-dotted")?.classList.toggle("is-active", st.dotted);
  document.getElementById("btn-tab-rest")?.classList.toggle("is-active", st.rest);
  setActiveTabDuration(ed.getDuration());
  syncToolbarStatus(st);
  if (RS.scoreOverlayVisible) syncScoreMeasureFromTab(st.measure);
  if (RS.lyricsOverlayVisible) syncLyricsMeasureFromTab(st.measure);
}

/** Highlight the score cell for the active tab measure (unified sheet). */
export function syncScoreMeasureFromTab(measure1: number): void {
  if (!RS.scoreOverlayVisible) return;
  void import("./score-measure-strip").then(({ highlightScoreMeasure }) =>
    highlightScoreMeasure(measure1),
  );
}

export function syncLyricsMeasureFromTab(measure1: number): void {
  if (!RS.lyricsOverlayVisible) return;
  void import("./lyrics-measure-strip").then(({ highlightLyricsMeasure }) =>
    highlightLyricsMeasure(measure1),
  );
}

/** Chips synced with #track-select (arrangement / song sheet). */
export function renderArrangementTrackStrip(): void {
  const trackSelect = document.getElementById("track-select") as HTMLSelectElement | null;
  const strip = document.getElementById("tab-arrangement-tracks");
  if (!strip || !trackSelect) return;

  strip.innerHTML = "";
  const options = Array.from(trackSelect.options).filter((o) => o.value);
  if (!options.length) {
    const empty = document.createElement("span");
    empty.className = "tab-tg-arr-empty";
    empty.textContent = t("scoreTrackNewBtn");
    strip.appendChild(empty);
    return;
  }

  options.forEach((opt, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `tab-tg-arr-chip ${opt.value === trackSelect.value ? "is-active" : ""}`;
    const label = (opt.textContent || `Track ${i + 1}`).trim();
    btn.textContent = label.length > 22 ? `${label.slice(0, 20)}…` : label;
    btn.title = label;
    btn.setAttribute("aria-pressed", opt.value === trackSelect.value ? "true" : "false");
    btn.addEventListener("click", () => {
      if (trackSelect.value === opt.value) return;
      trackSelect.value = opt.value;
      trackSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    strip.appendChild(btn);
  });
}

export function syncTabInstrumentSelect(): void {
  const sel = document.getElementById("tab-instrument") as HTMLSelectElement | null;
  const trackSelect = document.getElementById("track-select") as HTMLSelectElement | null;
  if (!sel || !trackSelect?.selectedOptions[0]) return;
  const text = trackSelect.selectedOptions[0].textContent || "";
  const instMatch = text.match(/\b(guitar|bass|drums|keyboard|harmonica|vocal|other)\b/i);
  const inst = instMatch?.[1]?.toLowerCase() || "";
  const known = ["guitar", "bass", "drums", "keyboard", "harmonica", "vocal"];
  if (inst && known.includes(inst)) {
    sel.value = inst === "other" ? "guitar" : inst;
  }
}

export function focusTabCanvas(): void {
  const editor = RS.tabCanvasEditor as TabEditorCanvas | null;
  if (editor) {
    editor.focusActiveMeasureCanvas();
    return;
  }
  document.querySelector<HTMLCanvasElement>("canvas.tab-measure-canvas")?.focus({ preventScroll: true });
}

/** @deprecated Canvas-internal track table removed; use renderArrangementTrackStrip. */
export function renderTabTrackTable(_editor?: unknown): void {
  renderArrangementTrackStrip();
}

/** @deprecated */
export function renderTabTrackStrip(_editor?: unknown): void {
  renderArrangementTrackStrip();
}
