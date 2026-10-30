/**
 * Interactive guitar/bass tablature editor on <canvas>.
 *
 * Features: click cursor, fret input, arrow navigation, durations, articulations
 * (hammer-on, pull-off, bend, slide, vibrato, palm mute), selection + clipboard,
 * internal undo/redo, canvas zoom, measure duplicate, beat insert/delete.
 *
 * Data stored in backing <textarea> as JSON (tab-canvas-v1) for save pipeline.
 * Legacy ASCII imported automatically on first load.
 */

// ── base geometry (multiplied by zoom at render time) ─────────────────────────
const BASE_LEFT   = 34;
const BASE_PAD_T  = 30;
const BASE_PAD_B  = 18;
/** Vertical distance between adjacent string lines (affects hit test + gutter). */
const BASE_GAP    = 28;
const BASE_BW     = 48;
const BASE_MBAR   = 6;
/** Cursor stays visible (no interval blink — avoids full-canvas flicker). */
const CURSOR_ALWAYS_ON = true;

// ── types ─────────────────────────────────────────────────────────────────────
export type {
  TabData,
  TabDur,
  TabBeat,
  TabEffect,
  TabTrack,
  TabTimeSig,
  TabMeasure,
} from "./tab-data";
import {
  effectDisplaySuffix,
  getActiveTrack,
  migrateLegacyEffects,
  normalizeTabData,
  TAB_DUR_LABEL,
  toMultiTrackAlphaTex,
  type TabData,
  type TabBeat,
  type TabDur,
  type TabEffect,
  type TabMeasure,
  type TabTimeSig,
  type TabTrack,
} from "./tab-data";
import { readTabCanvasPalette, type TabCanvasPalette } from "./tab-canvas-theme";
import type { TabInstrument } from "../musicxml/tabs";
import { applyVoicingToBeat, resolveChordVoicing } from "../utils/chord-apply-canvas";

// ── tunings ──────────────────────────────────────────────────────────────────
const TUNING: Record<string, string[]> = {
  guitar: ["e", "B", "G", "D", "A", "E"],
  bass: ["G", "D", "A", "E"],
  guitar7: ["e", "B", "G", "D", "A", "E", "B"],
  bass5: ["G", "D", "A", "E", "B"],
  keyboard: ["8", "7", "6", "5", "4", "3", "2", "1"],
  drums: ["HH", "SD", "BD", "LT", "HT", "FT", "CR", "RD"],
  harmonica: ["H"],
  vocal: ["V"],
};

// ── helpers ───────────────────────────────────────────────────────────────────
function emptyBeat(dur: TabDur, nStr: number): TabBeat {
  return { dur, notes: Array(nStr).fill(null), rest: false };
}

function emptyMeasure(nStr: number, beats = 4): TabMeasure {
  return { beats: Array.from({ length: beats }, () => emptyBeat("q", nStr)) };
}

function cloneData(d: TabData): TabData {
  return JSON.parse(JSON.stringify(d)) as TabData;
}

// ── ASCII legacy importer ─────────────────────────────────────────────────────
export function importAscii(text: string, nStr: number): TabData {
  const lines = text.split(/\r?\n/).filter((l) => l.includes("|"));
  const rows = lines.map((l) => {
    const [, body] = l.split("|", 2);
    return (body || "").trim().split(/\s+/).filter(Boolean);
  });
  if (!rows.length) return { format: "tab-canvas-v1", instrument: "guitar", measures: [] };
  const steps = Math.max(...rows.map((r) => r.length));
  const beats: TabBeat[] = [];
  for (let s = 0; s < steps; s++) {
    const b = emptyBeat("q", nStr);
    for (let str = 0; str < Math.min(rows.length, nStr); str++) {
      const tok = rows[str]?.[s];
      if (!tok || tok === "-") continue;
      if (/^\d+$/.test(tok)) b.notes[str] = parseInt(tok, 10);
      else if (tok.toLowerCase() === "x") b.notes[str] = -1;
    }
    beats.push(b);
  }
  const measures: TabMeasure[] = [];
  for (let i = 0; i < beats.length; i += 4) measures.push({ beats: beats.slice(i, i + 4) });
  if (!measures.length) measures.push(emptyMeasure(nStr));
  return { format: "tab-canvas-v1", instrument: "guitar", measures };
}

/** Flatten canvas tab data to legacy ASCII for MusicXML conversion. */
export function exportTabDataToAscii(data: TabData): string {
  const tr = getActiveTrack(normalizeTabData(data));
  const strings = TUNING[tr.instrument] ?? TUNING.guitar;
  const nStr = strings.length;
  const allBeats = tr.measures.flatMap((m) => m.beats);
  if (!allBeats.length) return "";
  const rows: string[][] = Array.from({ length: nStr }, () => []);
  for (const beat of allBeats) {
    for (let str = 0; str < nStr; str++) {
      const n = beat.notes[str];
      if (n === null || n === undefined) rows[str].push("-");
      else if (n === -1) rows[str].push("x");
      else rows[str].push(String(n));
    }
  }
  return strings.map((label, i) => `${label}| ${rows[i].join(" - ")}`).join("\n");
}

// ── main class ────────────────────────────────────────────────────────────────
export class TabEditorCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private textarea: HTMLTextAreaElement;

  private data: TabData;
  private strings: string[];
  private nStr: number;

  // cursor
  private cm = 0;
  private cb = 0;
  private cs = 0;
  private dur: TabDur = "q";
  private pending = "";
  private pendingTimer: number | null = null;

  private blinkOn = CURSOR_ALWAYS_ON;
  private scrollRaf: number | null = null;

  // undo / redo (JSON snapshots)
  private undoStack: string[] = [];
  private redoStack: string[] = [];

  // selection
  private selAnchor: { m: number; b: number } | null = null;
  private selTip:    { m: number; b: number } | null = null;
  private clipboard: TabBeat[] | null = null;

  // zoom
  private zoom = 1.0;

  /** Beat highlighted during SoundFont playback (GP-style follow). */
  private playback: { m: number; b: number } | null = null;

  /** Click-drag selection (TuxGuitar-style minimum drag distance). */
  private pointerDown: { x: number; y: number; m: number; b: number } | null = null;
  private dragSelectActive = false;

  private destroyed = false;
  private onChangeCb?: () => void;
  private onStatusCb?: () => void;
  private onTracksChangeCb?: () => void;
  private lastStatusKey = "";
  private palette: TabCanvasPalette = readTabCanvasPalette();
  private themeObserver: MutationObserver | null = null;

  /** Wrapped row layout (responsive width, no infinite horizontal scroll). */
  private measurePositions: { x: number; y: number; width: number; row: number }[] = [];
  private layoutRows: { measureStart: number; measureEnd: number; y: number; width: number }[] = [];
  private layoutAvailW = 800;
  private layoutH = 200;
  private lastLayoutKey = "";
  private resizeObserver: ResizeObserver | null = null;
  private measureBoardEl: HTMLElement | null = null;
  private boardEventsBound = false;
  private interactionCanvas: HTMLCanvasElement | null = null;

  private get track(): TabTrack {
    return getActiveTrack(this.data);
  }

  private get measures(): TabMeasure[] {
    return this.track.measures;
  }

  // ── scaled geometry ──────────────────────────────────────────────────────
  private get L()  { return BASE_LEFT  * this.zoom; }
  private get PT() { return BASE_PAD_T * this.zoom; }
  // PB used inline in render() as BASE_PAD_B * this.zoom
  private get G()  { return BASE_GAP   * this.zoom; }
  private get BW() { return BASE_BW    * this.zoom; }
  private get MP() { return BASE_MBAR  * this.zoom; }

  private fnt(px: number, bold = false): string {
    return `${bold ? "bold " : ""}${Math.max(6, Math.round(px * this.zoom))}px ui-monospace, monospace`;
  }

  // ── constructor ──────────────────────────────────────────────────────────
  constructor(canvas: HTMLCanvasElement, textarea: HTMLTextAreaElement, instrument = "guitar") {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    this.textarea = textarea;
    this.strings = TUNING[instrument] ?? TUNING.guitar;
    this.nStr = this.strings.length;
    this.data = { format: "tab-canvas-v1", instrument, measures: [emptyMeasure(this.nStr)] };

    // The hidden export buffer is aria-hidden: it must not be focusable (axe aria-hidden-focus).
    this.canvas.setAttribute("tabindex", this.canvas.getAttribute("aria-hidden") === "true" ? "-1" : "0");
    this.canvas.style.outline = "none";
    this.canvas.style.display = "block";

    this.bindEvents();
    const panel = this.scrollHost();
    panel?.addEventListener("scroll", () => {
      if (this.scrollRaf !== null) return;
      this.scrollRaf = window.requestAnimationFrame(() => {
        this.scrollRaf = null;
        this.render();
      });
    }, { passive: true });
    this.bindThemeRefresh();
    this.bindLayoutResize();
    this.loadFromTextarea();
  }

  private bindLayoutResize(): void {
    const host = this.scrollHost();
    if (!host || typeof ResizeObserver === "undefined") return;
    this.resizeObserver = new ResizeObserver(() => {
      this.render();
      this.emitLayoutIfChanged();
    });
    this.resizeObserver.observe(host);
  }

  /** Re-read CSS tokens after day/night switch. */
  refreshTheme(): void {
    this.palette = readTabCanvasPalette(this.canvas.parentElement);
    this.render();
  }

  private bindThemeRefresh(): void {
    const onTheme = () => this.refreshTheme();
    window.addEventListener("studio-appearance-changed", onTheme);
    this.themeObserver = new MutationObserver(onTheme);
    this.themeObserver.observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
  }

  // ── public API ───────────────────────────────────────────────────────────

  onTracksChange(cb: () => void): void {
    this.onTracksChangeCb = cb;
  }

  getTrackCount(): number {
    return normalizeTabData(this.data).tracks?.length ?? 1;
  }

  getActiveTrackIndex(): number {
    return normalizeTabData(this.data).activeTrack ?? 0;
  }

  switchTrack(index: number): void {
    const norm = normalizeTabData(this.data);
    const idx = Math.max(0, Math.min(index, (norm.tracks?.length ?? 1) - 1));
    this.data = { ...norm, activeTrack: idx };
    const tr = getActiveTrack(this.data);
    this.strings = TUNING[tr.instrument] ?? TUNING.guitar;
    this.nStr = this.strings.length;
    this.cm = 0;
    this.cb = 0;
    this.cs = 0;
    this.cancelSelection();
    this.ensureAllBeatsSized();
    this.render();
    this.onTracksChangeCb?.();
  }

  addTrack(instrument = "bass"): void {
    this.pushUndo();
    const norm = normalizeTabData(this.data);
    const nStr = (TUNING[instrument] ?? TUNING.guitar).length;
    const id = `t${(norm.tracks?.length ?? 0) + 1}`;
    const measures = this.measures.length
      ? JSON.parse(JSON.stringify(this.measures)) as TabMeasure[]
      : [emptyMeasure(nStr)];
    norm.tracks = [...(norm.tracks ?? []), { id, name: instrument.startsWith("bass") ? "Bass" : "Track", instrument, measures }];
    this.data = { ...norm, activeTrack: norm.tracks.length - 1 };
    this.switchTrack(this.data.activeTrack ?? 0);
    this.saveToTextarea();
    this.onTracksChangeCb?.();
  }

  removeActiveTrack(): void {
    const norm = normalizeTabData(this.data);
    if ((norm.tracks?.length ?? 0) <= 1) return;
    this.pushUndo();
    const idx = norm.activeTrack ?? 0;
    norm.tracks = norm.tracks!.filter((_, i) => i !== idx);
    this.data = { ...norm, activeTrack: Math.min(idx, norm.tracks.length - 1) };
    this.switchTrack(this.data.activeTrack ?? 0);
    this.saveToTextarea();
    this.onTracksChangeCb?.();
  }

  setInstrument(inst: string): void {
    this.strings = TUNING[inst] ?? TUNING.guitar;
    this.nStr = this.strings.length;
    this.track.instrument = inst;
    this.ensureAllBeatsSized();
    this.cs = Math.min(this.cs, this.nStr - 1);
    this.render();
  }

  setDuration(dur: TabDur): void {
    this.dur = dur;
    this.render();
  }

  getDuration(): TabDur {
    return this.dur;
  }

  toggleDottedBeat(): void {
    this.toggleDotted();
  }

  insertBeatAtCursor(): void {
    this.insertBeat();
  }

  deleteBeatAtCursor(): void {
    this.deleteBeat();
  }

  toggleRestBeat(): void {
    this.commitPending();
    this.pushUndo();
    const beat = this.currentBeat();
    beat.dur = this.dur;
    beat.rest = !beat.rest;
    if (beat.rest) {
      beat.notes = Array(this.nStr).fill(null);
      delete beat.effects;
      delete beat.beatEffects;
    }
    this.saveToTextarea();
    this.advanceBeat();
    this.render();
  }

  /** True when every beat is empty or rest (nothing to hear yet). */
  isBlankScore(): boolean {
    for (const m of this.measures) {
      for (const b of m.beats) {
        if (b.rest) continue;
        if (b.notes.some((n) => n !== null && n !== undefined)) return false;
      }
    }
    return true;
  }

  getMeasureCount(): number {
    return this.measures.length;
  }

  /** Pixel layout for score strip alignment (gutter = string-label column). */
  getMeasureLayout(): { gutter: number; widths: number[]; totalWidth: number } {
    this.recomputeLayout();
    const gutter = this.L;
    const widths = this.measures.map(
      (meas, i) => this.measurePositions[i]?.width ?? 2 * this.MP + meas.beats.length * this.BW,
    );
    return { gutter, widths, totalWidth: this.layoutAvailW };
  }

  /** Per-measure canvas coordinates (same x/width as tab staff; y = staff top). */
  getMeasurePositions(): ReadonlyArray<{ x: number; y: number; width: number; row: number }> {
    this.recomputeLayout();
    return this.measurePositions;
  }

  getCanvasLayoutSize(): { width: number; height: number } {
    this.recomputeLayout();
    return { width: this.layoutAvailW, height: this.finishLayoutHeight() };
  }

  getLayoutRows(): ReadonlyArray<{ measureStart: number; measureEnd: number; y: number; width: number }> {
    this.recomputeLayout();
    return this.layoutRows;
  }

  getLayoutGutter(): number {
    return this.L;
  }

  getStringLabels(): string[] {
    return [...this.strings];
  }

  measureCanvasHeight(): number {
    return Math.round(this.rowHeaderSpace() + (this.nStr - 1) * this.G + BASE_PAD_B * this.zoom);
  }

  setMeasureBoard(board: HTMLElement | null): void {
    this.measureBoardEl = board;
    if (board && !this.boardEventsBound) {
      board.addEventListener("mousedown", this._onBoardMouseDown);
      board.addEventListener("touchstart", this._onBoardTouchStart, { passive: false });
      board.addEventListener("wheel", this._onWheel, { passive: false });
      board.addEventListener("keydown", this._onKey, true);
      this.boardEventsBound = true;
    }
  }

  focusActiveMeasureCanvas(): void {
    const board = this.measureBoardEl;
    const measure1 = this.cm + 1;
    board?.querySelectorAll<HTMLElement>(".tab-measure-hitlayer").forEach((el) => {
      el.tabIndex = Number(el.dataset.measure || "0") === measure1 ? 0 : -1;
    });
    board?.querySelectorAll<HTMLCanvasElement>("canvas.tab-measure-canvas").forEach((el) => {
      el.tabIndex = -1;
    });
    const target =
      board?.querySelector<HTMLElement>(`.tab-measure-hitlayer[data-measure="${measure1}"]`) ??
      board?.querySelector<HTMLCanvasElement>(`.tab-measure-canvas[data-measure="${measure1}"]`) ??
      this.canvas;
    // Never put the aria-hidden export buffer in the Tab order (axe aria-hidden-focus).
    if (target === this.canvas && this.canvas.getAttribute("aria-hidden") === "true") return;
    target.tabIndex = 0;
    target.focus({ preventScroll: true });
  }

  /** Full layout raster for PNG export (hidden buffer canvas). */
  renderCompositeForExport(): void {
    this.renderCompositeToHiddenCanvas();
  }

  goToMeasure(measure1: number, beat1 = 1): void {
    const m = Math.max(0, Math.min(this.measures.length - 1, Math.round(measure1) - 1));
    const beatCount = this.measures[m]?.beats.length ?? 1;
    const b = Math.max(0, Math.min(beatCount - 1, Math.round(beat1) - 1));
    this.cm = m;
    this.cb = b;
    this.render();
  }

  getEditorStatus(): {
    measure: number;
    beat: number;
    stringLabel: string;
    duration: TabDur;
    dotted: boolean;
    rest: boolean;
    zoomPct: number;
  } {
    const beat = this.currentBeat();
    return {
      measure: this.cm + 1,
      beat: this.cb + 1,
      stringLabel: this.strings[this.cs] ?? "",
      duration: beat.dur ?? this.dur,
      dotted: Boolean(beat.dotted),
      rest: Boolean(beat.rest),
      zoomPct: Math.round(this.zoom * 100),
    };
  }

  applyArticulation(effect: TabEffect): void {
    this.commitPending();
    this.toggleEffect(effect);
  }

  /** Insert chord name + voicing at the cursor beat (TuxGuitar-style). */
  insertChord(chordName: string): boolean {
    const voicing = resolveChordVoicing(chordName, this.readTabInstrument());
    if (!voicing) return false;
    this.commitPending();
    this.pushUndo();
    const beat = this.currentBeat();
    beat.chord = voicing.name;
    applyVoicingToBeat(beat, this.nStr, voicing.frets);
    this.saveToTextarea();
    this.render();
    this.onChangeCb?.();
    return true;
  }

  private readTabInstrument(): TabInstrument {
    const inst = String(this.track.instrument || "guitar");
    if (inst === "bass" || inst === "drums") return inst;
    return "guitar";
  }

  setZoom(z: number): void {
    this.zoom = Math.max(0.5, Math.min(2.0, z));
    this.render();
  }

  getZoom(): number { return this.zoom; }

  /** 1-indexed measure range for loop playback when a selection exists. */
  getSelectionMeasureRange(): { start: number; end: number } | null {
    const r = this.getSelectionRange();
    if (!r) return null;
    return { start: r.m1 + 1, end: r.m2 + 1 };
  }

  setPlaybackPosition(m: number, b: number): void {
    this.playback = { m, b };
    this.scrollToBeat(m, b);
    this.render();
  }

  clearPlaybackPosition(): void {
    if (!this.playback) return;
    this.playback = null;
    this.render();
  }

  resolveMeasureTimeSig(m: number): TabTimeSig {
    for (let i = m; i >= 0; i--) {
      const ts = this.measures[i]?.ts;
      if (ts) return ts;
    }
    return [4, 4];
  }

  private visibleMeasureRange(): { mStart: number; mEnd: number } {
    const total = this.measures.length;
    if (total <= 48) return { mStart: 0, mEnd: Math.max(0, total - 1) };
    const panel = this.scrollHost();
    const sl = panel?.scrollLeft ?? 0;
    const st = panel?.scrollTop ?? 0;
    const vw = panel?.clientWidth ?? 800;
    const vh = panel?.clientHeight ?? 600;
    const margin = 100;
    let mStart = total - 1;
    let mEnd = 0;
    let any = false;
    for (let m = 0; m < total; m++) {
      const p = this.measurePositions[m];
      if (!p) continue;
      const bottom = p.y + this.rowHeaderSpace() + (this.nStr - 1) * this.G + this.G;
      if (
        p.x + p.width >= sl - margin &&
        p.x <= sl + vw + margin &&
        bottom >= st - margin &&
        p.y <= st + vh + margin
      ) {
        any = true;
        if (m < mStart) mStart = m;
        if (m > mEnd) mEnd = m;
      }
    }
    if (!any) return { mStart: 0, mEnd: Math.max(0, total - 1) };
    return { mStart: Math.max(0, mStart - 1), mEnd: Math.min(total - 1, mEnd + 1) };
  }

  private measurePixelWidth(m: number): number {
    return 2 * this.MP + (this.measures[m]?.beats.length ?? 0) * this.BW;
  }

  private rowHeaderSpace(): number {
    return Math.round(28 * this.zoom);
  }

  private rowStaffHeight(): number {
    return (this.nStr - 1) * this.G + BASE_PAD_B * this.zoom;
  }

  private rowRowGap(): number {
    return Math.round(14 * this.zoom);
  }

  private rowBlockHeight(): number {
    return this.rowHeaderSpace() + this.rowStaffHeight() + this.rowRowGap();
  }

  private layoutHostWidth(): number {
    const host = this.scrollHost();
    return Math.max(280, (host?.clientWidth ?? 800) - 8);
  }

  private recomputeLayout(): void {
    const availW = this.layoutHostWidth();
    const positions: { x: number; y: number; width: number; row: number }[] = [];
    const rows: { measureStart: number; measureEnd: number; y: number; width: number }[] = [];
    const topPad = this.PT;
    let m = 0;
    while (m < this.measures.length) {
      const rowIndex = rows.length;
      const y = topPad + rowIndex * this.rowBlockHeight();
      let x = this.L;
      const start = m;
      while (m < this.measures.length) {
        const mW = this.measurePixelWidth(m);
        if (m > start && x + mW > availW) break;
        positions[m] = { x, y, width: mW, row: rowIndex };
        x += mW;
        m += 1;
      }
      rows.push({ measureStart: start, measureEnd: m, y, width: x });
    }
    this.measurePositions = positions;
    this.layoutRows = rows;
    this.layoutAvailW = availW;
  }

  private finishLayoutHeight(): number {
    if (!this.layoutRows.length) return this.PT + this.rowStaffHeight() + BASE_PAD_B * this.zoom;
    const last = this.layoutRows[this.layoutRows.length - 1];
    return last.y + this.rowHeaderSpace() + this.rowStaffHeight() + BASE_PAD_B * this.zoom;
  }

  private emitLayoutIfChanged(): void {
    const key = `${this.layoutAvailW}|${this.layoutRows.length}|${this.measures.length}|${this.zoom}`;
    if (key === this.lastLayoutKey) return;
    this.lastLayoutKey = key;
    this.canvas.dispatchEvent(new CustomEvent("tab-canvas-layout", { bubbles: true }));
  }

  setMeasureTimeSig(ts: TabTimeSig): void {
    this.pushUndo();
    this.measures[this.cm].ts = ts;
    this.saveToTextarea();
    this.render();
  }

  loadFromTextarea(): void {
    const raw = this.textarea.value.trim();
    if (!raw) {
      this.data = normalizeTabData({
        format: "tab-canvas-v1",
        instrument: this.track.instrument,
        measures: [emptyMeasure(this.nStr)],
      });
      this.ensureUndoBaseline();
      this.render();
      return;
    }
    if (raw.startsWith("{")) {
      try {
        const parsed = JSON.parse(raw) as TabData;
        if (parsed.format === "tab-canvas-v1") {
          this.data = normalizeTabData(parsed);
          for (const tr of this.data.tracks ?? []) {
            for (const m of tr.measures) {
              for (const b of m.beats) {
                b.effects = migrateLegacyEffects(b.effects);
              }
            }
          }
          const tr = getActiveTrack(this.data);
          this.strings = TUNING[tr.instrument] ?? TUNING.guitar;
          this.nStr = this.strings.length;
          if (!this.measures.length) this.measures.push(emptyMeasure(this.nStr));
          this.cm = Math.min(this.cm, this.measures.length - 1);
          this.cb = Math.min(this.cb, this.measures[this.cm].beats.length - 1);
          this.cs = Math.min(this.cs, this.nStr - 1);
          this.ensureAllBeatsSized();
          this.ensureUndoBaseline();
          this.render();
          this.onTracksChangeCb?.();
          return;
        }
      } catch { /* fall through */ }
    }
    const asciiData = importAscii(raw, this.nStr);
    this.data = normalizeTabData(asciiData);
    this.saveToTextarea();
    this.ensureUndoBaseline();
    this.render();
  }

  onChange(cb: () => void): void { this.onChangeCb = cb; }

  onStatusChange(cb: () => void): void { this.onStatusCb = cb; }
  getData(): TabData { return normalizeTabData(this.data); }
  getAlphaTex(tempo = 120): string { return toMultiTrackAlphaTex(this.data, tempo); }
  exportAscii(): string { return exportTabDataToAscii(this.data); }

  addMeasure(): void {
    this.pushUndo();
    this.measures.push(emptyMeasure(this.nStr));
    this.saveToTextarea(); this.render();
  }

  deleteMeasure(): void {
    if (this.measures.length <= 1) return;
    this.pushUndo();
    this.measures.splice(this.cm, 1);
    this.cm = Math.min(this.cm, this.measures.length - 1);
    this.cb = 0;
    this.saveToTextarea(); this.render();
  }

  duplicateMeasure(): void {
    this.pushUndo();
    const clone = JSON.parse(JSON.stringify(this.measures[this.cm])) as TabMeasure;
    this.measures.splice(this.cm + 1, 0, clone);
    this.cm++;
    this.cb = 0;
    this.saveToTextarea(); this.render();
  }

  clearAll(): void {
    this.pushUndo();
    this.measures = [emptyMeasure(this.nStr)];
    this.cm = 0; this.cb = 0; this.cs = 0;
    this.saveToTextarea(); this.render();
  }

  destroy(): void {
    this.destroyed = true;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.themeObserver?.disconnect();
    this.themeObserver = null;
    if (this.scrollRaf !== null) {
      window.cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = null;
    }
    if (this.pendingTimer !== null) { clearTimeout(this.pendingTimer); this.pendingTimer = null; }
    this.endPointerTracking();
    this.canvas.removeEventListener("keydown", this._onKey);
    this.canvas.removeEventListener("mousedown", this._onMouseDown);
    this.canvas.removeEventListener("touchstart", this._onTouchStart);
    this.canvas.removeEventListener("wheel", this._onWheel);
  }

  // ── private: undo/redo ───────────────────────────────────────────────────

  private pushUndo(): void {
    const snap = JSON.stringify(this.data);
    if (this.undoStack.length && this.undoStack[this.undoStack.length - 1] === snap) return;
    this.undoStack.push(snap);
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack = [];
  }

  private undo(): void {
    if (this.undoStack.length < 2) return; // keep initial snapshot
    const current = this.undoStack.pop()!;
    this.redoStack.push(current);
    const prev = this.undoStack[this.undoStack.length - 1];
    this.data = normalizeTabData(JSON.parse(prev) as TabData);
    const tr = getActiveTrack(this.data);
    this.strings = TUNING[tr.instrument] ?? TUNING.guitar;
    this.nStr = this.strings.length;
    this.cm = Math.min(this.cm, this.measures.length - 1);
    this.cb = Math.min(this.cb, this.measures[this.cm].beats.length - 1);
    this.cs = Math.min(this.cs, this.nStr - 1);
    this.ensureAllBeatsSized();
    this.saveToTextarea(); this.render();
  }

  private redo(): void {
    if (!this.redoStack.length) return;
    const next = this.redoStack.pop()!;
    this.undoStack.push(next);
    this.data = normalizeTabData(JSON.parse(next) as TabData);
    const tr = getActiveTrack(this.data);
    this.strings = TUNING[tr.instrument] ?? TUNING.guitar;
    this.nStr = this.strings.length;
    this.cm = Math.min(this.cm, this.measures.length - 1);
    this.cb = Math.min(this.cb, this.measures[this.cm].beats.length - 1);
    this.cs = Math.min(this.cs, this.nStr - 1);
    this.ensureAllBeatsSized();
    this.saveToTextarea(); this.render();
  }

  // ── private: helpers ─────────────────────────────────────────────────────

  private saveToTextarea(): void {
    this.data = normalizeTabData(this.data);
    this.textarea.value = JSON.stringify(this.data);
    this.textarea.dispatchEvent(new Event("input", { bubbles: true }));
    this.onChangeCb?.();
  }

  private ensureBeatArrays(beat: TabBeat): void {
    while (beat.notes.length < this.nStr) beat.notes.push(null);
    if (beat.notes.length > this.nStr) beat.notes.length = this.nStr;
    if (beat.effects) {
      while (beat.effects.length < this.nStr) beat.effects.push(null);
      if (beat.effects.length > this.nStr) beat.effects.length = this.nStr;
    }
  }

  private ensureAllBeatsSized(): void {
    for (const measure of this.measures) {
      for (const beat of measure.beats) this.ensureBeatArrays(beat);
    }
  }

  private currentBeat(): TabBeat {
    const m = this.measures[this.cm];
    const beat = m.beats[this.cb] ?? m.beats[0];
    this.ensureBeatArrays(beat);
    return beat;
  }

  /** Staff top Y for a canvas Y (wrapped row). */
  private staffTopForCanvasY(ry: number): number {
    let bestTop = this.measurePositions[this.cm]?.y ?? this.PT;
    let bestDist = Infinity;
    for (const row of this.layoutRows) {
      const mid = row.y + ((this.nStr - 1) * this.G) / 2;
      const d = Math.abs(ry - mid);
      if (d < bestDist) {
        bestDist = d;
        bestTop = row.y;
      }
    }
    return bestTop;
  }

  /** Map Y within a staff to string index using fixed-height bands (0 = top / high string). */
  private stringIndexFromStaffY(ry: number, staffTop: number): number {
    if (this.nStr <= 1) return 0;
    const lastIndex = this.nStr - 1;
    const rel = ry - staffTop;
    if (rel <= this.G * 0.35) return 0;
    const staffSpan = lastIndex * this.G;
    if (rel >= staffSpan - this.G * 0.35) return lastIndex;
    const idx = Math.round(rel / this.G);
    return Math.max(0, Math.min(lastIndex, idx));
  }

  /** Nearest string index for canvas Y within a measure staff (0 = top / high string). */
  private resolveStringAtY(ry: number, staffTopY?: number): number {
    if (this.nStr <= 0) return 0;
    const staffTop = staffTopY ?? this.staffTopForCanvasY(ry);
    return this.stringIndexFromStaffY(ry, staffTop);
  }

  /** Beat index from local X inside a measure canvas (after MP margin). */
  private beatFromMeasureLocalX(m: number, rx: number): number {
    const beats = this.measures[m]?.beats ?? [];
    if (!beats.length) return 0;
    for (let b = 0; b < beats.length; b += 1) {
      const bx = this.MP + b * this.BW;
      if (rx >= bx && rx < bx + this.BW) return b;
    }
    const rel = rx - this.MP;
    return Math.max(0, Math.min(beats.length - 1, Math.floor(rel / this.BW)));
  }

  private noteAtString(beat: TabBeat, stringIndex: number): number | null {
    const n = beat.notes[stringIndex];
    return n === undefined ? null : n;
  }

  private advanceBeat(): void {
    const m = this.measures[this.cm];
    if (this.cb < m.beats.length - 1) { this.cb++; }
    else if (this.cm < this.measures.length - 1) { this.cm++; this.cb = 0; }
    else {
      this.measures.push(emptyMeasure(this.nStr));
      this.cm++; this.cb = 0;
    }
  }

  private moveCursor(dir: "left" | "right" | "up" | "down", extend = false): void {
    this.commitPending(false);
    const moveBeatPos = (deltaB: number) => {
      const oldM = this.cm, oldB = this.cb;
      if (deltaB < 0) {
        if (this.cb > 0) { this.cb--; }
        else if (this.cm > 0) { this.cm--; this.cb = this.measures[this.cm].beats.length - 1; }
      } else {
        const m = this.measures[this.cm];
        if (this.cb < m.beats.length - 1) { this.cb++; }
        else if (this.cm < this.measures.length - 1) { this.cm++; this.cb = 0; }
      }
      return (oldM !== this.cm || oldB !== this.cb);
    };

    if (dir === "left" || dir === "right") {
      if (extend) {
        if (!this.selAnchor) this.selAnchor = { m: this.cm, b: this.cb };
        moveBeatPos(dir === "left" ? -1 : 1);
        this.selTip = { m: this.cm, b: this.cb };
      } else {
        this.cancelSelection();
        moveBeatPos(dir === "left" ? -1 : 1);
      }
    } else if (dir === "up") {
      if (this.cs > 0) this.cs--;
    } else if (dir === "down") {
      if (this.cs < this.nStr - 1) this.cs++;
    }
    this.render();
  }

  private ensureUndoBaseline(): void {
    if (!this.undoStack.length) {
      this.undoStack.push(JSON.stringify(this.data));
    }
  }

  /** Commit typed fret when leaving beat/string (TuxGuitar-style; no auto-advance by default). */
  private commitPendingIfNeeded(nextM: number, nextB: number, nextS: number): void {
    if (!this.pending) return;
    if (nextM !== this.cm || nextB !== this.cb || nextS !== this.cs) {
      this.commitPending(false);
    }
  }

  /**
   * Apply pending fret digits. When advance is false, caret stays on the edited beat (TG-like).
   */
  private commitPending(advance = false): void {
    if (this.pendingTimer !== null) { clearTimeout(this.pendingTimer); this.pendingTimer = null; }
    if (!this.pending) return;
    const fret = parseInt(this.pending, 10);
    this.pending = "";
    if (!isNaN(fret) && fret >= 0 && fret <= 24) {
      this.pushUndo();
      const beat = this.currentBeat();
      beat.dur = this.dur;
      beat.notes[this.cs] = fret;
      beat.rest = false;
      this.saveToTextarea();
      if (advance) this.advanceBeat();
    }
    this.render();
  }

  /** Map pointer position to canvas bitmap coordinates (handles CSS scaling). */
  private clientToCanvas(clientX: number, clientY: number): { x: number; y: number } {
    const canvas = this.interactionCanvas ?? this.canvas;
    return this.clientToCanvasOn(canvas, clientX, clientY);
  }

  private clientToCanvasOn(
    canvas: HTMLCanvasElement,
    clientX: number,
    clientY: number,
  ): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  private syncCanvasCssSize(bitmapW: number, bitmapH: number): void {
    this.canvas.style.width = `${bitmapW}px`;
    this.canvas.style.height = `${bitmapH}px`;
  }

  private minDragDistanceX(): number {
    return Math.max(8, this.BW / 3);
  }

  // ── articulation helpers ─────────────────────────────────────────────────

  private toggleEffect(effect: TabEffect): void {
    const beat = this.currentBeat();
    if (effect === "pm") {
      this.pushUndo();
      const hasPm = beat.beatEffects?.includes("pm");
      if (hasPm) beat.beatEffects = (beat.beatEffects ?? []).filter((e) => e !== "pm");
      else beat.beatEffects = [...(beat.beatEffects ?? []), "pm"];
      if (!beat.beatEffects.length) delete beat.beatEffects;
    } else if (effect === "T") {
      if (this.noteAtString(beat, this.cs) === null) return;
      this.pushUndo();
      if (!beat.effects) beat.effects = Array(this.nStr).fill(null);
      const arr = (beat.effects[this.cs] ?? []) as TabEffect[];
      beat.effects[this.cs] = arr.includes("T") ? null : ["T"];
      this.saveToTextarea();
      this.render();
      return;
    } else if (effect === "b") {
      if (this.noteAtString(beat, this.cs) === null) return;
      this.pushUndo();
      if (!beat.effects) beat.effects = Array(this.nStr).fill(null);
      const arr = [...((beat.effects[this.cs] ?? []) as TabEffect[])];
      const bendIdx = arr.findIndex((fx) => fx === "b" || (typeof fx === "object" && "b" in fx));
      if (bendIdx < 0) arr.push({ b: 2 });
      else {
        const cur = arr[bendIdx];
        const alter = cur === "b" ? 2 : typeof cur === "object" && "b" in cur ? cur.b : 2;
        if (alter >= 4) arr.splice(bendIdx, 1);
        else arr[bendIdx] = { b: alter + 1 };
      }
      beat.effects[this.cs] = arr.length ? arr : null;
      this.saveToTextarea();
      this.render();
      return;
    } else if (typeof effect === "object") {
      if (this.noteAtString(beat, this.cs) === null) return;
      this.pushUndo();
      if (!beat.effects) beat.effects = Array(this.nStr).fill(null);
      const arr = [...((beat.effects[this.cs] ?? []) as TabEffect[])];
      const key = "nh" in effect ? "nh" : "ah" in effect ? "ah" : "ph";
      const has = arr.some((fx) => typeof fx === "object" && key in fx);
      const filtered = arr.filter((fx) => !(typeof fx === "object" && (key in fx)));
      if (!has) filtered.push(effect);
      beat.effects[this.cs] = filtered.length ? filtered : null;
      this.saveToTextarea();
      this.render();
      return;
    } else {
      if (this.noteAtString(beat, this.cs) === null) return;
      this.pushUndo();
      if (!beat.effects) beat.effects = Array(this.nStr).fill(null);
      while (beat.effects.length < this.nStr) beat.effects.push(null);
      const arr = beat.effects[this.cs] ? [...beat.effects[this.cs]!] : [];
      const idx = arr.indexOf(effect);
      if (idx >= 0) arr.splice(idx, 1); else arr.push(effect);
      beat.effects[this.cs] = arr.length ? arr : null;
      if (beat.effects.every(e => !e || e.length === 0)) delete beat.effects;
    }
    this.saveToTextarea(); this.render();
  }

  private toggleDotted(): void {
    this.pushUndo();
    const beat = this.currentBeat();
    beat.dotted = !beat.dotted;
    if (!beat.dotted) delete beat.dotted;
    this.saveToTextarea(); this.render();
  }

  // ── beat insert / delete ─────────────────────────────────────────────────

  private insertBeat(): void {
    this.pushUndo();
    const m = this.measures[this.cm];
    m.beats.splice(this.cb, 0, emptyBeat(this.dur, this.nStr));
    this.saveToTextarea(); this.render();
  }

  private deleteBeat(): void {
    const m = this.measures[this.cm];
    if (m.beats.length <= 1) return;
    this.pushUndo();
    m.beats.splice(this.cb, 1);
    this.cb = Math.min(this.cb, m.beats.length - 1);
    this.saveToTextarea(); this.render();
  }

  // ── selection helpers ────────────────────────────────────────────────────

  private cancelSelection(): void {
    this.selAnchor = null;
    this.selTip = null;
  }

  private getSelectionRange(): { m1: number; b1: number; m2: number; b2: number } | null {
    if (!this.selAnchor || !this.selTip) return null;
    const a = this.selAnchor, t = this.selTip;
    const aBeat = a.m * 10000 + a.b;
    const tBeat = t.m * 10000 + t.b;
    if (aBeat <= tBeat) return { m1: a.m, b1: a.b, m2: t.m, b2: t.b };
    return { m1: t.m, b1: t.b, m2: a.m, b2: a.b };
  }

  private isInSelection(m: number, b: number): boolean {
    const r = this.getSelectionRange();
    if (!r) return false;
    const pos = m * 10000 + b;
    return pos >= r.m1 * 10000 + r.b1 && pos <= r.m2 * 10000 + r.b2;
  }

  private collectSelectedBeats(): TabBeat[] {
    const r = this.getSelectionRange();
    if (!r) return [cloneData(this.data).measures[this.cm].beats[this.cb]];
    const out: TabBeat[] = [];
    for (let m = r.m1; m <= r.m2; m++) {
      const beats = this.measures[m]?.beats ?? [];
      const bStart = m === r.m1 ? r.b1 : 0;
      const bEnd   = m === r.m2 ? r.b2 : beats.length - 1;
      for (let b = bStart; b <= bEnd; b++) {
        if (beats[b]) out.push(JSON.parse(JSON.stringify(beats[b])) as TabBeat);
      }
    }
    return out;
  }

  private copySelection(): void {
    this.clipboard = this.collectSelectedBeats();
  }

  private cutSelection(): void {
    this.copySelection();
    const r = this.getSelectionRange();
    if (!r) return;
    this.pushUndo();
    for (let m = r.m1; m <= r.m2; m++) {
      const beats = this.measures[m]?.beats ?? [];
      const bStart = m === r.m1 ? r.b1 : 0;
      const bEnd   = m === r.m2 ? r.b2 : beats.length - 1;
      for (let b = bStart; b <= bEnd; b++) {
        if (beats[b]) {
          beats[b] = emptyBeat(beats[b].dur, this.nStr);
          beats[b].rest = true;
        }
      }
    }
    this.cancelSelection();
    this.saveToTextarea(); this.render();
  }

  private paste(): void {
    if (!this.clipboard?.length) return;
    this.pushUndo();
    let cm = this.cm, cb = this.cb;
    for (const beat of this.clipboard) {
      const m = this.measures[cm];
      if (!m) break;
      m.beats[cb] = JSON.parse(JSON.stringify(beat)) as TabBeat;
      // Advance
      if (cb < m.beats.length - 1) { cb++; }
      else if (cm < this.measures.length - 1) { cm++; cb = 0; }
      else break;
    }
    this.cancelSelection();
    this.saveToTextarea(); this.render();
  }

  private selectAll(): void {
    this.selAnchor = { m: 0, b: 0 };
    const lastM = this.measures.length - 1;
    this.selTip = { m: lastM, b: this.measures[lastM].beats.length - 1 };
    this.render();
  }

  // ── scroll to cursor ─────────────────────────────────────────────────────

  private getCursorX(): number {
    return this.beatCenterX(this.cm, this.cb);
  }

  private beatCenterX(m: number, b: number): number {
    const pos = this.measurePositions[m];
    const beats = this.measures[m]?.beats ?? [];
    const safeB = Math.min(Math.max(0, b), Math.max(0, beats.length - 1));
    const x0 = pos?.x ?? this.L;
    return x0 + this.MP + safeB * this.BW + this.BW / 2;
  }

  private beatCenterY(m: number): number {
    const pos = this.measurePositions[m];
    const pt = pos?.y ?? this.PT;
    return pt + ((this.nStr - 1) * this.G) / 2;
  }

  private scrollHost(): HTMLElement | null {
    return (
      (this.canvas.closest(".notation-sheet-scroll") as HTMLElement | null) ??
      this.canvas.parentElement
    );
  }

  private scrollToBeat(m: number, b: number): void {
    const panel = this.scrollHost();
    if (!panel) return;
    const col = this.measureBoardEl?.querySelector<HTMLElement>(
      `.notation-measure-column[data-measure="${m + 1}"]`,
    );
    if (col) {
      col.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    const cx = this.beatCenterX(m, b);
    const cy = this.beatCenterY(m);
    const margin = 80;
    if (cx < panel.scrollLeft + margin) {
      panel.scrollLeft = Math.max(0, cx - margin);
    } else if (cx > panel.scrollLeft + panel.clientWidth - margin) {
      panel.scrollLeft = cx - panel.clientWidth + margin;
    }
    if (cy < panel.scrollTop + margin) {
      panel.scrollTop = Math.max(0, cy - margin);
    } else if (cy > panel.scrollTop + panel.clientHeight - margin) {
      panel.scrollTop = cy - panel.clientHeight + margin;
    }
  }

  private scrollToCursor(): void {
    if (this.playback) {
      this.scrollToBeat(this.playback.m, this.playback.b);
      return;
    }
    this.scrollToBeat(this.cm, this.cb);
  }

  // ── events ────────────────────────────────────────────────────────────────

  private _onKey = (e: KeyboardEvent) => this.handleKey(e);
  private _onMouseDown = (e: MouseEvent) => this.handlePointerDown(e.clientX, e.clientY, e.shiftKey, e.button);
  private _onHitLayerMouseDown = (e: MouseEvent) => {
    this.handleHitLayerPointer(
      e.clientX,
      e.clientY,
      e.currentTarget as HTMLElement,
      e.shiftKey,
      e.button,
      (e.target as HTMLElement).closest(".tab-string-lane") as HTMLElement | null,
    );
  };
  private _onHitLayerTouchStart = (e: TouchEvent) => {
    const t = e.changedTouches[0];
    if (!t) return;
    e.preventDefault();
    this.handleHitLayerPointer(
      t.clientX,
      t.clientY,
      e.currentTarget as HTMLElement,
      false,
      0,
      (e.target as HTMLElement).closest(".tab-string-lane") as HTMLElement | null,
    );
  };
  private _onBoardMouseDown = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest(".tab-measure-hitlayer")) return;
    const label = (e.target as HTMLElement).closest(".notation-string-label");
    if (label?.parentElement?.classList.contains("notation-sync-gutter")) {
      const gutter = label.parentElement;
      const labels = [...gutter.querySelectorAll<HTMLElement>(".notation-string-label")];
      const s = labels.indexOf(label as HTMLElement);
      if (s >= 0 && s < this.nStr) {
        e.preventDefault();
        this.commitPending(false);
        this.cs = s;
        this.render();
        this.focusActiveMeasureCanvas();
        return;
      }
    }
    const canvas = (e.target as HTMLElement).closest("canvas.tab-measure-canvas") as HTMLCanvasElement | null;
    if (!canvas) return;
    this.interactionCanvas = canvas;
    this.handlePointerDown(e.clientX, e.clientY, e.shiftKey, e.button);
  };
  private _onTouchStart = (e: TouchEvent) => {
    const t = e.changedTouches[0];
    if (!t) return;
    e.preventDefault();
    this.handlePointerDown(t.clientX, t.clientY, false, 0);
  };
  private _onBoardTouchStart = (e: TouchEvent) => {
    if ((e.target as HTMLElement).closest(".tab-measure-hitlayer")) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const canvas = (e.target as HTMLElement).closest("canvas.tab-measure-canvas") as HTMLCanvasElement | null;
    if (!canvas) return;
    e.preventDefault();
    this.interactionCanvas = canvas;
    this.handlePointerDown(t.clientX, t.clientY, false, 0);
  };
  private _onDocMouseMove = (e: MouseEvent) => this.handlePointerMove(e.clientX, e.clientY);
  private _onDocMouseUp = () => this.endPointerTracking();
  private _onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    this.zoom = Math.max(0.5, Math.min(2.0, this.zoom + delta));
    this.render();
  };

  private bindEvents(): void {
    this.canvas.addEventListener("keydown", this._onKey);
    this.canvas.addEventListener("mousedown", this._onMouseDown);
    this.canvas.addEventListener("touchstart", this._onTouchStart, { passive: false });
    this.canvas.addEventListener("wheel", this._onWheel, { passive: false });
  }

  private beginPointerTracking(): void {
    document.addEventListener("mousemove", this._onDocMouseMove);
    document.addEventListener("mouseup", this._onDocMouseUp);
  }

  private endPointerTracking(): void {
    document.removeEventListener("mousemove", this._onDocMouseMove);
    document.removeEventListener("mouseup", this._onDocMouseUp);
    this.pointerDown = null;
    this.dragSelectActive = false;
    this.interactionCanvas = null;
  }

  private handleKey(e: KeyboardEvent): void {
    if (this.destroyed) return;
    const ctrl = e.ctrlKey || e.metaKey;

    // Undo / redo
    if (ctrl && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); this.undo(); return; }
    if (ctrl && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) { e.preventDefault(); this.redo(); return; }

    // Clipboard
    if (ctrl && e.key.toLowerCase() === "a") { e.preventDefault(); this.selectAll(); return; }
    if (ctrl && e.key.toLowerCase() === "c") { e.preventDefault(); this.copySelection(); return; }
    if (ctrl && e.key.toLowerCase() === "x") { e.preventDefault(); this.cutSelection(); return; }
    if (ctrl && e.key.toLowerCase() === "v") { e.preventDefault(); this.paste(); return; }

    // Beat insert/delete
    if (ctrl && e.key === "]") { e.preventDefault(); this.insertBeat(); return; }
    if (ctrl && e.key === "[") { e.preventDefault(); this.deleteBeat(); return; }

    // Duplicate measure
    if (ctrl && e.key.toLowerCase() === "d") { e.preventDefault(); this.duplicateMeasure(); return; }

    // Zoom
    if (ctrl && (e.key === "=" || e.key === "+")) { e.preventDefault(); this.zoom = Math.min(2.0, this.zoom + 0.15); this.render(); return; }
    if (ctrl && e.key === "-") { e.preventDefault(); this.zoom = Math.max(0.5, this.zoom - 0.15); this.render(); return; }

    // Escape
    if (e.key === "Escape") { e.preventDefault(); this.cancelSelection(); this.render(); return; }

    // Duration shortcuts (Alt+1–7) — digits without modifier enter frets.
    if (e.altKey && !ctrl && !e.shiftKey) {
      if (e.key === "1") { e.preventDefault(); this.setDuration("w"); return; }
      if (e.key === "2") { e.preventDefault(); this.setDuration("h"); return; }
      if (e.key === "3") { e.preventDefault(); this.setDuration("q"); return; }
      if (e.key === "4") { e.preventDefault(); this.setDuration("e"); return; }
      if (e.key === "5") { e.preventDefault(); this.setDuration("s"); return; }
      if (e.key === "6") { e.preventDefault(); this.setDuration("t"); return; }
      if (e.key === "7") { e.preventDefault(); this.setDuration("f"); return; }
    }

    // Arrow navigation
    if (e.key === "ArrowLeft")  { e.preventDefault(); this.moveCursor("left",  e.shiftKey); return; }
    if (e.key === "ArrowRight") { e.preventDefault(); this.moveCursor("right", e.shiftKey); return; }
    if (e.key === "ArrowUp")    { e.preventDefault(); this.moveCursor("up"); return; }
    if (e.key === "ArrowDown")  { e.preventDefault(); this.moveCursor("down"); return; }

    if (!ctrl && !e.altKey) {
      // Articulations (only if no pending digit)
      if (!this.pending) {
        if (e.key === "h") { e.preventDefault(); this.commitPending(); this.toggleEffect("h"); return; }
        if (e.key === "p") { e.preventDefault(); this.commitPending(); this.toggleEffect("p"); return; }
        if (e.key === "b") { e.preventDefault(); this.commitPending(); this.toggleEffect("b"); return; }
        if (e.key === "t") { e.preventDefault(); this.commitPending(); this.toggleEffect("T"); return; }
        if (e.key === "n") { e.preventDefault(); this.commitPending(); this.toggleEffect({ nh: true }); return; }
        if (e.key === "a") { e.preventDefault(); this.commitPending(); this.toggleEffect({ ah: true }); return; }
        if (e.key === "y") { e.preventDefault(); this.commitPending(); this.toggleEffect({ ph: true }); return; }
        if (e.key === "/") { e.preventDefault(); this.commitPending(); this.toggleEffect("s/"); return; }
        if (e.key === ";") { e.preventDefault(); this.commitPending(); this.toggleEffect("s\\"); return; }
        if (e.key === "v") { e.preventDefault(); this.commitPending(); this.toggleEffect("~"); return; }
        if (e.key === "M" && e.shiftKey) { e.preventDefault(); this.commitPending(); this.toggleEffect("pm"); return; }
        if (e.key === "d" && !e.shiftKey) { e.preventDefault(); this.commitPending(); this.toggleDotted(); return; }
      }

      if (e.key === "r") {
        e.preventDefault();
        this.toggleRestBeat();
        return;
      }

      // Delete / Backspace
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        if (this.pending) { this.pending = this.pending.slice(0, -1); this.render(); return; }
        this.pushUndo();
        const beat = this.currentBeat();
        beat.notes[this.cs] = null;
        if (beat.effects) { beat.effects[this.cs] = null; if (beat.effects.every(x => !x)) delete beat.effects; }
        beat.rest = false;
        this.saveToTextarea(); this.render();
        return;
      }

      // Advance beat (TuxGuitar: Space/Tab move forward; Enter commits and moves)
      if (e.key === "Enter") {
        e.preventDefault();
        if (this.pending) this.commitPending(true);
        else { this.advanceBeat(); this.render(); }
        return;
      }
      if (e.key === " " || e.key === "Tab") {
        e.preventDefault();
        if (this.pending) this.commitPending(false);
        this.advanceBeat();
        this.render();
        return;
      }

      // Digit input
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        const next = this.pending + e.key;
        const n = parseInt(next, 10);
        if (n > 24) {
          this.commitPending(false);
          this.pending = e.key;
        } else {
          this.pending = next;
        }
        if (this.pendingTimer !== null) clearTimeout(this.pendingTimer);
        if (this.pending.length >= 2) {
          this.commitPending(false);
        } else {
          this.pendingTimer = window.setTimeout(() => this.commitPending(false), 700);
        }
        this.render();
        return;
      }
    }
  }

  private handleHitLayerPointer(
    clientX: number,
    clientY: number,
    hitLayer: HTMLElement,
    extend: boolean,
    button: number,
    laneEl: HTMLElement | null,
  ): void {
    if (button !== 0) return;
    const canvas = hitLayer.previousElementSibling;
    if (!(canvas instanceof HTMLCanvasElement) || !canvas.classList.contains("tab-measure-canvas")) return;
    const m = Number(hitLayer.dataset.measure || "1") - 1;
    if (m < 0 || m >= this.measures.length) return;
    this.interactionCanvas = canvas;
    const { x, y } = this.clientToCanvasOn(canvas, clientX, clientY);
    const staffTop = this.rowHeaderSpace();
    const cs = laneEl
      ? Math.max(0, Math.min(this.nStr - 1, Number(laneEl.dataset.string || "0")))
      : this.stringIndexFromStaffY(y, staffTop);
    const hit = { m, b: this.beatFromMeasureLocalX(m, x), s: cs };
    this.commitPendingIfNeeded(hit.m, hit.b, hit.s);
    this.applyHit(hit, extend);
    this.focusActiveMeasureCanvas();
    this.pointerDown = { x, y, m: hit.m, b: hit.b };
    this.dragSelectActive = false;
    this.beginPointerTracking();
  }

  private handlePointerDown(clientX: number, clientY: number, extend: boolean, button: number): void {
    if (button !== 0) return;
    const { x, y } = this.clientToCanvas(clientX, clientY);
    const hit = this.hitTestAt(x, y, false);
    if (!hit) {
      this.render();
      return;
    }
    this.commitPendingIfNeeded(hit.m, hit.b, hit.s);
    this.applyHit(hit, extend);
    this.focusActiveMeasureCanvas();
    this.pointerDown = { x, y, m: hit.m, b: hit.b };
    this.dragSelectActive = false;
    this.beginPointerTracking();
  }

  private handlePointerMove(clientX: number, clientY: number): void {
    if (!this.pointerDown) return;
    const canvas = this.interactionCanvas ?? this.canvas;
    const { x, y } = this.clientToCanvasOn(canvas, clientX, clientY);
    if (!this.dragSelectActive) {
      if (Math.abs(x - this.pointerDown.x) < this.minDragDistanceX()) return;
      this.dragSelectActive = true;
      this.selAnchor = { m: this.pointerDown.m, b: this.pointerDown.b };
    }
    const hit = this.hitTestAt(x, y, true);
    if (hit) this.applyHit(hit, true);
  }

  private applyHit(hit: { m: number; b: number; s: number }, extend: boolean): void {
    this.cs = hit.s;
    if (extend) {
      if (!this.selAnchor) this.selAnchor = { m: this.cm, b: this.cb };
      this.cm = hit.m;
      this.cb = hit.b;
      this.selTip = { m: hit.m, b: hit.b };
    } else {
      this.cancelSelection();
      this.cm = hit.m;
      this.cb = hit.b;
    }
    this.render();
    this.focusActiveMeasureCanvas();
  }

  private hitTestMeasureLocal(
    m: number,
    rx: number,
    ry: number,
    dragExtend: boolean,
  ): { m: number; b: number; s: number } | null {
    const staffTop = this.rowHeaderSpace();
    const beats = this.measures[m]?.beats ?? [];
    const canvasH = this.interactionCanvas?.height ?? this.measureCanvasHeight();
    if (ry < staffTop - this.G * 1.5 || ry > canvasH + this.G * 0.5) {
      if (dragExtend && beats.length) {
        return { m, b: beats.length - 1, s: this.stringIndexFromStaffY(ry, staffTop) };
      }
      return null;
    }
    const cs = this.stringIndexFromStaffY(ry, staffTop);
    return { m, b: this.beatFromMeasureLocalX(m, rx), s: cs };
  }

  /** Resolve string + beat at canvas coordinates. */
  private hitTestAt(rx: number, ry: number, dragExtend: boolean): { m: number; b: number; s: number } | null {
    if (this.interactionCanvas?.classList.contains("tab-measure-canvas")) {
      const m = Number(this.interactionCanvas.dataset.measure || "1") - 1;
      if (m >= 0 && m < this.measures.length) {
        return this.hitTestMeasureLocal(m, rx, ry, dragExtend);
      }
    }

    if (rx < this.L) {
      const staffTop = this.staffTopForCanvasY(ry);
      const cs = this.resolveStringAtY(ry, staffTop);
      return { m: this.cm, b: this.cb, s: cs };
    }

    for (let m = 0; m < this.measures.length; m++) {
      const pos = this.measurePositions[m];
      if (!pos) continue;
      const beats = this.measures[m].beats;
      const mW = pos.width;
      const staffTop = pos.y;
      const staffBottom = staffTop + this.rowStaffHeight() + this.G * 0.5;
      if (ry < staffTop - this.rowHeaderSpace() || ry > staffBottom) continue;
      if (rx >= pos.x && rx < pos.x + mW) {
        const cs = this.resolveStringAtY(ry, staffTop);
        for (let b = 0; b < beats.length; b++) {
          const bx = pos.x + this.MP + b * this.BW;
          if (rx >= bx && rx < bx + this.BW) {
            return { m, b, s: cs };
          }
        }
        const rel = rx - pos.x - this.MP;
        const b = Math.max(0, Math.min(beats.length - 1, Math.floor(rel / this.BW)));
        return { m, b, s: cs };
      }
    }
    if (dragExtend && this.measures.length) {
      const lastM = this.measures.length - 1;
      const lastB = this.measures[lastM].beats.length - 1;
      const staffTop = this.measurePositions[lastM]?.y ?? this.PT;
      return { m: lastM, b: lastB, s: this.resolveStringAtY(ry, staffTop) };
    }
    return null;
  }

  // ── rendering ─────────────────────────────────────────────────────────────

  private emitStatusIfChanged(): void {
    const beat = this.currentBeat();
    const key = `${this.cm}:${this.cb}:${this.cs}:${this.dur}:${beat.dotted}:${beat.rest}:${this.zoom}`;
    if (key === this.lastStatusKey) return;
    this.lastStatusKey = key;
    this.onStatusCb?.();
  }

  private drawPaperBackground(W: number, H: number): void {
    const root = this.canvas.parentElement ?? document.body;
    const paper = getComputedStyle(root).getPropertyValue("--tab-tg-paper-bg").trim() || "#1c1c22";
    this.ctx.fillStyle = paper;
    this.ctx.fillRect(0, 0, W, H);
    const line = this.palette.stringLine;
    this.ctx.strokeStyle = line;
    this.ctx.globalAlpha = 0.35;
    this.ctx.lineWidth = 1;
    const step = Math.max(8, Math.round(6 * this.zoom));
    for (let y = step; y < H; y += step) {
      this.ctx.beginPath();
      this.ctx.moveTo(0, y);
      this.ctx.lineTo(W, y);
      this.ctx.stroke();
    }
    this.ctx.globalAlpha = 1;
  }

  render(): void {
    if (this.destroyed) return;
    this.recomputeLayout();
    const board =
      this.measureBoardEl ??
      (document.getElementById("notation-measures-board") as HTMLElement | null);
    if (board?.querySelector("canvas.tab-measure-canvas")) {
      this.renderMeasureBoard(board);
      this.renderCompositeToHiddenCanvas();
      this.scrollToCursor();
      this.emitStatusIfChanged();
      this.emitLayoutIfChanged();
      return;
    }
    this.renderCompositeToHiddenCanvas();
  }

  private syncGutterStringAlignment(board: HTMLElement): void {
    const row = board.querySelector(".notation-sync-row");
    const tabSlot = row?.querySelector(".notation-slot-tab") as HTMLElement | null;
    if (!row || !tabSlot) return;
    const staffTop = this.rowHeaderSpace();
    const offset = tabSlot.offsetTop + staffTop - this.G / 2;
    board.style.setProperty("--notation-measure-tab-offset", `${Math.max(0, Math.round(offset))}px`);
  }

  private ensureMeasureHitLayer(
    canvas: HTMLCanvasElement,
    m: number,
    W: number,
    H: number,
  ): HTMLElement {
    let hitLayer = canvas.nextElementSibling as HTMLElement | null;
    if (!hitLayer?.classList.contains("tab-measure-hitlayer")) {
      hitLayer = document.createElement("div");
      hitLayer.className = "tab-measure-hitlayer";
      hitLayer.setAttribute("role", "application");
      hitLayer.addEventListener("mousedown", this._onHitLayerMouseDown);
      hitLayer.addEventListener("touchstart", this._onHitLayerTouchStart, { passive: false });
      hitLayer.addEventListener("keydown", this._onKey);
      canvas.after(hitLayer);
    }
    hitLayer.dataset.measure = String(m + 1);
    hitLayer.style.width = `${W}px`;
    hitLayer.style.height = `${H}px`;
    hitLayer.tabIndex = m === this.cm ? 0 : -1;
    const staffTop = this.rowHeaderSpace();
    hitLayer.innerHTML = "";
    for (let s = 0; s < this.nStr; s += 1) {
      const lane = document.createElement("div");
      lane.className = "tab-string-lane";
      lane.dataset.string = String(s);
      lane.style.top = `${staffTop + s * this.G - this.G / 2}px`;
      lane.style.height = `${this.G}px`;
      hitLayer.appendChild(lane);
    }
    return hitLayer;
  }

  private renderMeasureBoard(board: HTMLElement): void {
    const pal = this.palette;
    const tabH = this.measureCanvasHeight();
    const canvases = board.querySelectorAll<HTMLCanvasElement>("canvas.tab-measure-canvas");
    canvases.forEach((canvas) => {
      const m = Number(canvas.dataset.measure || "1") - 1;
      if (m < 0 || m >= this.measures.length) return;
      const pos = this.measurePositions[m];
      if (!pos) return;
      const W = Math.round(pos.width);
      const H = tabH;
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      canvas.tabIndex = -1;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      this.drawPaperBackgroundOn(ctx, W, H);
      this.drawOneMeasure(ctx, pal, m, 0, this.rowHeaderSpace(), W);
      this.ensureMeasureHitLayer(canvas, m, W, H);
    });

    this.syncGutterStringAlignment(board);

    board.querySelectorAll<HTMLElement>(".notation-sync-row").forEach((rowEl) => {
      const rowIdx = Number(rowEl.dataset.tabRow || "0");
      const row = this.layoutRows[rowIdx];
      if (!row) return;
      const gutter = rowEl.querySelector(".notation-sync-gutter");
      if (!gutter) return;
      const gPx = `${this.G}px`;
      gutter.innerHTML = this.strings
        .map(
          (label, s) =>
            `<span class="notation-string-label${s === this.cs ? " is-active" : ""}" data-string="${s}" style="height:${gPx};line-height:${gPx}">${label}</span>`,
        )
        .join("");
    });
  }

  private drawPaperBackgroundOn(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    const root = this.canvas.parentElement ?? document.body;
    const paper = getComputedStyle(root).getPropertyValue("--tab-tg-paper-bg").trim() || "#1c1c22";
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, W, H);
  }

  private drawOneMeasure(
    ctx: CanvasRenderingContext2D,
    pal: TabCanvasPalette,
    m: number,
    x: number,
    PT: number,
    mW: number,
  ): void {
    const { G, BW, MP } = { G: this.G, BW: this.BW, MP: this.MP };
    const beats = this.measures[m].beats;
    const rowTop = PT - Math.round(8 * this.zoom);
    const rowH = (this.nStr - 1) * G + Math.round(16 * this.zoom);
    const isActiveMeasure = m === this.cm;
    ctx.fillStyle = isActiveMeasure ? pal.measureActive : m % 2 === 1 ? pal.measureAlt : pal.measureBg;
    if (ctx.fillStyle !== "transparent") ctx.fillRect(x, rowTop, mW, rowH);

    const rowStart = this.layoutRows[this.measurePositions[m]?.row ?? 0]?.measureStart ?? 0;
    ctx.strokeStyle = pal.measureBar;
    ctx.lineWidth = m === rowStart ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.moveTo(x, PT);
    ctx.lineTo(x, PT + (this.nStr - 1) * G);
    ctx.stroke();
    if (m > rowStart) {
      ctx.strokeStyle = pal.measureBarEnd;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - 3, PT);
      ctx.lineTo(x - 3, PT + (this.nStr - 1) * G);
      ctx.stroke();
    }

    ctx.font = this.fnt(8);
    ctx.textAlign = "left";
    ctx.fillStyle = pal.measureNum;
    ctx.fillText(String(m + 1), x + 2, PT - Math.round(14 * this.zoom));

    const bx0 = x + MP;
    ctx.strokeStyle = pal.stringLine;
    ctx.lineWidth = 1;
    for (let s = 0; s < this.nStr; s += 1) {
      const sy = PT + s * G;
      ctx.beginPath();
      ctx.moveTo(x, sy);
      ctx.lineTo(x + mW, sy);
      ctx.stroke();
    }

    for (let b = 0; b < beats.length; b += 1) {
      const beat = beats[b];
      const bx = bx0 + b * BW;
      const isCursor = this.cm === m && this.cb === b;
      const isPlayback = this.playback?.m === m && this.playback?.b === b;
      const inSel = this.isInSelection(m, b);
      if (isPlayback) {
        ctx.fillStyle = pal.playback;
        ctx.fillRect(bx, PT - Math.round(6 * this.zoom), BW, (this.nStr - 1) * G + Math.round(12 * this.zoom));
      }
      if (inSel) {
        ctx.fillStyle = pal.selection;
        ctx.fillRect(bx, PT - Math.round(6 * this.zoom), BW, (this.nStr - 1) * G + Math.round(12 * this.zoom));
      }
      if (isCursor && this.blinkOn) {
        const caretTop = PT - Math.round(6 * this.zoom);
        const caretH = (this.nStr - 1) * G + Math.round(12 * this.zoom);
        ctx.fillStyle = pal.cursorCol;
        ctx.fillRect(bx, caretTop, BW, caretH);
        const sy = PT + this.cs * G;
        ctx.fillStyle = pal.cursorRow;
        ctx.fillRect(bx, sy - G / 2 + 2, BW, G - 4);
        ctx.strokeStyle = pal.cursorBorder;
        ctx.lineWidth = Math.max(1.5, 1.5 * this.zoom);
        ctx.strokeRect(bx + 0.5, caretTop + 0.5, BW - 1, caretH - 1);
      }
      if (beat.chord) {
        ctx.font = this.fnt(9, true);
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillStyle = pal.chordLabel;
        ctx.fillText(beat.chord, bx + BW / 2, PT - Math.round(22 * this.zoom));
      }
      const durGlyph = beat.rest ? "R" : TAB_DUR_LABEL[beat.dur] ?? beat.dur.toUpperCase();
      ctx.font = this.fnt(8);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = isCursor ? pal.durActive : pal.dur;
      ctx.fillText((durGlyph + (beat.dotted ? "·" : "")), bx + BW / 2, PT - Math.round(9 * this.zoom));
      if (beat.rest) {
        ctx.font = this.fnt(11, true);
        ctx.fillStyle = isCursor ? pal.durActive : pal.rest;
        ctx.fillText("—", bx + BW / 2, PT + ((this.nStr - 1) * G) / 2);
        continue;
      }
      for (let s = 0; s < this.nStr; s += 1) {
        const sy = PT + s * G;
        const note = this.noteAtString(beat, s);
        if (note !== null) {
          const label = note === -1 ? "x" : String(note);
          const halfW = Math.round((label.length > 1 ? 11 : 8) * this.zoom);
          ctx.fillStyle = pal.fretMask;
          ctx.fillRect(bx + BW / 2 - halfW, sy - Math.round(8 * this.zoom), halfW * 2, Math.round(16 * this.zoom));
          ctx.font = this.fnt(label.length > 1 ? 11 : 12, true);
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = isCursor && this.cs === s ? pal.fretActive : pal.fret;
          ctx.fillText(label, bx + BW / 2, sy);
        }
        if (isCursor && this.cs === s && this.pending) {
          ctx.fillStyle = pal.pending;
          ctx.font = this.fnt(12, true);
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(`${this.pending}_`, bx + BW / 2, sy);
        }
      }
    }
    ctx.strokeStyle = pal.measureBar;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + mW, PT);
    ctx.lineTo(x + mW, PT + (this.nStr - 1) * G);
    ctx.stroke();
  }

  private renderCompositeToHiddenCanvas(): void {
    if (this.destroyed) return;
    const ctx = this.ctx;
    const pal = this.palette;
    const { L, G, BW, MP } = { L: this.L, G: this.G, BW: this.BW, MP: this.MP };

    const W = this.layoutAvailW;
    const H = this.finishLayoutHeight();
    this.layoutH = H;
    if (this.canvas.width !== W) this.canvas.width = W;
    if (this.canvas.height !== H) this.canvas.height = H;
    this.syncCanvasCssSize(W, H);

    this.drawPaperBackground(W, H);

    const { mStart, mEnd } = this.visibleMeasureRange();

    // String name gutter per wrapped row
    for (const row of this.layoutRows) {
      const rowTop = row.y - Math.round(8 * this.zoom);
      const rowH = (this.nStr - 1) * G + Math.round(16 * this.zoom);
      ctx.fillStyle = pal.stringGutter;
      ctx.fillRect(0, rowTop, L - 2, rowH);
    }

    // ── measures (virtualized window, wrapped rows) ───────────────────────
    for (let m = mStart; m <= mEnd; m++) {
      const pos = this.measurePositions[m];
      if (!pos) continue;
      const PT = pos.y;
      const x = pos.x;
      const beats = this.measures[m].beats;
      const mW = pos.width;
      const rowTop = PT - Math.round(8 * this.zoom);
      const rowH = (this.nStr - 1) * G + Math.round(16 * this.zoom);

      const isActiveMeasure = m === this.cm;
      ctx.fillStyle = isActiveMeasure
        ? pal.measureActive
        : m % 2 === 1
          ? pal.measureAlt
          : pal.measureBg;
      if (ctx.fillStyle !== "transparent") {
        ctx.fillRect(x, rowTop, mW, rowH);
      }

      const rowStart = this.layoutRows[pos.row]?.measureStart ?? 0;
      ctx.strokeStyle = pal.measureBar;
      ctx.lineWidth = m === rowStart ? 2.5 : 1.5;
      ctx.beginPath(); ctx.moveTo(x, PT); ctx.lineTo(x, PT + (this.nStr - 1) * G); ctx.stroke();
      if (m > rowStart) {
        ctx.strokeStyle = pal.measureBarEnd;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x - 3, PT); ctx.lineTo(x - 3, PT + (this.nStr - 1) * G); ctx.stroke();
      }

      const ts = this.resolveMeasureTimeSig(m);
      const tsChanged = m === 0 || this.measures[m]?.ts != null;
      ctx.font = this.fnt(8);
      ctx.textAlign = "left";
      ctx.fillStyle = pal.measureNum;
      ctx.fillText(String(m + 1), x + 2, PT - Math.round(14 * this.zoom));
      if (tsChanged) {
        ctx.font = this.fnt(7, true);
        ctx.fillStyle = pal.timeSig;
        ctx.fillText(`${ts[0]}/${ts[1]}`, x + 2, PT + (this.nStr - 1) * G + Math.round(10 * this.zoom));
      }

      const bx0 = x + MP;

      // String lines
      ctx.strokeStyle = pal.stringLine;
      ctx.lineWidth = 1;
      for (let s = 0; s < this.nStr; s++) {
        const sy = PT + s * G;
        ctx.beginPath(); ctx.moveTo(x, sy); ctx.lineTo(x + mW, sy); ctx.stroke();
      }

      // Beats
      for (let b = 0; b < beats.length; b++) {
        const beat = beats[b];
        const bx = bx0 + b * BW;
        const isCursor = this.cm === m && this.cb === b;
        const isPlayback = this.playback?.m === m && this.playback?.b === b;
        const inSel = this.isInSelection(m, b);

        // Playback follow highlight (GP-style)
        if (isPlayback) {
          ctx.fillStyle = pal.playback;
          ctx.fillRect(bx, PT - Math.round(6 * this.zoom), BW, (this.nStr - 1) * G + Math.round(12 * this.zoom));
        }

        // Selection overlay
        if (inSel) {
          ctx.fillStyle = pal.selection;
          ctx.fillRect(bx, PT - Math.round(6 * this.zoom), BW, (this.nStr - 1) * G + Math.round(12 * this.zoom));
        }

        // Cursor column highlight (TuxGuitar-style caret column + string row)
        if (isCursor && this.blinkOn) {
          const caretTop = PT - Math.round(6 * this.zoom);
          const caretH = (this.nStr - 1) * G + Math.round(12 * this.zoom);
          ctx.fillStyle = pal.cursorCol;
          ctx.fillRect(bx, caretTop, BW, caretH);
          const sy = PT + this.cs * G;
          ctx.fillStyle = pal.cursorRow;
          ctx.fillRect(bx, sy - G / 2 + 2, BW, G - 4);
          ctx.strokeStyle = pal.cursorBorder;
          ctx.lineWidth = Math.max(1.5, 1.5 * this.zoom);
          ctx.strokeRect(bx + 0.5, caretTop + 0.5, BW - 1, caretH - 1);
        }

        // Chord symbol (above beat)
        if (beat.chord) {
          ctx.font = this.fnt(9, true);
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillStyle = pal.chordLabel;
          ctx.fillText(beat.chord, bx + BW / 2, PT - Math.round(22 * this.zoom));
        }

        // Palm mute indicator
        if (beat.beatEffects?.includes("pm")) {
          ctx.font = this.fnt(7, true);
          ctx.textAlign = "center";
          ctx.fillStyle = pal.palmMute;
          const pmY = beat.chord ? PT - Math.round(32 * this.zoom) : PT - Math.round(20 * this.zoom);
          ctx.fillText("PM", bx + BW / 2, pmY);
        }

        // Duration glyph
        const dotted = beat.dotted ? "·" : "";
        const durGlyph = beat.rest
          ? "R"
          : TAB_DUR_LABEL[beat.dur] ?? beat.dur.toUpperCase();
        ctx.font = this.fnt(8);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = isCursor ? pal.durActive : pal.dur;
        ctx.fillText(durGlyph + dotted, bx + BW / 2, PT - Math.round(9 * this.zoom));

        if (beat.rest) {
          ctx.font = this.fnt(11, true);
          ctx.textAlign = "center";
          ctx.fillStyle = isCursor ? pal.durActive : pal.rest;
          ctx.fillText("—", bx + BW / 2, PT + ((this.nStr - 1) * G) / 2);
          continue;
        }

        // Notes per string
        for (let s = 0; s < this.nStr; s++) {
          const sy = PT + s * G;
          const note = this.noteAtString(beat, s);
          const effs = beat.effects?.[s] ?? [];

          if (note !== null) {
            const label = note === -1 ? "x" : String(note);
            const isWide = label.length > 1;
            const halfW = Math.round((isWide ? 11 : 8) * this.zoom);

            // Erase line under fret
            ctx.fillStyle = pal.fretMask;
            ctx.fillRect(bx + BW / 2 - halfW, sy - Math.round(8 * this.zoom), halfW * 2, Math.round(16 * this.zoom));

            // Fret number
            ctx.font = this.fnt(isWide ? 11 : 12, true);
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            const isActive = isCursor && this.cs === s;
            ctx.fillStyle = isActive ? pal.fretActive : pal.fret;
            ctx.fillText(label, bx + BW / 2, sy);

            // Articulation indicators (after fret number)
            if (effs.length) {
              ctx.font = this.fnt(8);
              ctx.textBaseline = "top";
              const aStr = effectDisplaySuffix(effs as TabEffect[]);
              if (aStr) {
                ctx.fillStyle = pal.artic;
                ctx.fillText(aStr, bx + BW / 2 + halfW, sy - Math.round(8 * this.zoom));
              }
            }
          }

          // Pending fret at cursor string
          if (isCursor && this.cs === s && this.pending) {
            ctx.fillStyle = pal.fretMask;
            ctx.fillRect(bx + BW / 2 - Math.round(11 * this.zoom), sy - Math.round(8 * this.zoom), Math.round(22 * this.zoom), Math.round(16 * this.zoom));
            ctx.font = this.fnt(12, true);
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillStyle = pal.pending;
            ctx.fillText(this.pending + "_", bx + BW / 2, sy);
          }
        }
      }
    }

    // ── string labels (per wrapped row) ───────────────────────────────────
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const row of this.layoutRows) {
      const rowPt = row.y;
      for (let s = 0; s < this.nStr; s++) {
        const y = rowPt + s * G;
        ctx.font = this.fnt(11, true);
        ctx.fillStyle = this.cs === s ? pal.stringLabelActive : pal.stringLabel;
        ctx.fillText(this.strings[s], L - 6, y);
      }
    }

    // Final bar at end of each row
    for (const row of this.layoutRows) {
      const xEnd = row.width;
      const rowPt = row.y;
      ctx.strokeStyle = pal.measureBar;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(xEnd, rowPt); ctx.lineTo(xEnd, rowPt + (this.nStr - 1) * G); ctx.stroke();
      ctx.strokeStyle = pal.measureBarEnd;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(xEnd + 4, rowPt); ctx.lineTo(xEnd + 4, rowPt + (this.nStr - 1) * G); ctx.stroke();
    }

    this.scrollToCursor();
    this.emitStatusIfChanged();
    this.emitLayoutIfChanged();
    this.syncSheetInnerWidth();
  }

  private syncSheetInnerWidth(): void {
    const inner = this.canvas.closest(".notation-sheet-inner") as HTMLElement | null;
    if (!inner) return;
    inner.style.minWidth = "";
    inner.style.width = "100%";
    inner.style.maxWidth = "100%";
  }
}

// ── serialization helpers ──────────────────────────────────────────────────
export function isTabCanvasJson(text: string): boolean {
  return text.trimStart().startsWith('{"format":"tab-canvas-v1"');
}
