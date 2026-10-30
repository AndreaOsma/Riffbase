/**
 * TuxGuitar-style TAB editor on top of alphaTab: the score alphaTab renders *is* the
 * editing surface. Click / tap a string slot or use the keyboard; every edit goes
 * through `score-ops` (pure model ops), re-renders and autosaves the track document
 * as Guitar Pro 7.
 */

import * as alphaTab from "@coderline/alphatab";
import { t, type LocaleKey } from "../../../i18n";
import type { AlphaTabRenderer } from "../../../osmd/AlphaTabRenderer";
import { escapeHtml } from "../../../utils/sanitize";
import { icon } from "../../../utils/icons";
import { EditHistory } from "./edit-history";
import * as ops from "./score-ops";
import type { BendPreset, Cursor, DurationValue, HarmonicKind, NoteToggle } from "./score-ops";

type Score = alphaTab.model.Score;

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict" | "readonly";

export interface AlphaTabEditorOptions {
  /** Persist the document; throw `revision_conflict:<n>` on 409, `forbidden` on 403. */
  save: (bytes: Uint8Array, durationSeconds: number) => Promise<void>;
  /** Reload the server copy after a conflict. */
  reload?: () => Promise<void>;
  /** Called after every applied edit (e.g. sections changed → rehearsal loops). */
  onEdited?: (score: Score) => void;
  onSaveState?: (state: SaveState) => void;
  /** After each render (e.g. refresh the player's track mixer). */
  onRendered?: () => void;
  readOnly?: boolean;
  autosaveMs?: number;
  /** Chord name → frets (high → low string) for a track with `strings` strings; null = no voicing. */
  resolveChord?: (name: string, strings: number) => readonly number[] | null;
  /** Typing an editing key while in play mode: the view switches to edit mode. */
  onAutoEdit?: () => void;
  /** Start in edit mode (default true). */
  editing?: boolean;
  /** Chord names offered in the chord field's suggestions. */
  chordSuggestions?: (strings: number) => string[];
}

const DURATION_LABEL: Record<DurationValue, string> = { 1: "1", 2: "½", 4: "¼", 8: "⅛", 16: "1/16", 32: "1/32", 64: "1/64" };
/** Technique toggles; keys follow Guitar Pro (H, S, L, V, P, I, X, O, T). */
const TOGGLES: Array<{ id: NoteToggle; label: string; keys: string[]; title: () => string }> = [
  { id: "hammer", label: "H/P", keys: ["h"], title: () => t("edHammer") },
  { id: "slide", label: "/", keys: ["s"], title: () => t("edSlide") },
  { id: "slideIn", label: "↗", keys: [], title: () => t("edSlideIn") },
  { id: "tie", label: "⌒", keys: ["l"], title: () => t("edTie") },
  { id: "vibrato", label: "~", keys: ["v"], title: () => t("edVibrato") },
  { id: "palmMute", label: "P.M.", keys: ["p", "m"], title: () => t("edPalmMute") },
  { id: "letRing", label: "L.R.", keys: ["i"], title: () => t("edLetRing") },
  { id: "dead", label: "×", keys: ["x"], title: () => t("edDead") },
  { id: "ghost", label: "( )", keys: ["o", "g"], title: () => t("edGhost") },
  { id: "staccato", label: "·", keys: [], title: () => t("edStaccato") },
  { id: "accent", label: ">", keys: [], title: () => t("edAccent") },
  { id: "tap", label: "T", keys: ["t"], title: () => t("edTap") },
];
const BENDS: BendPreset[] = ["none", "half", "full", "oneAndHalf", "release", "preBend"];
const HARMONICS: HarmonicKind[] = ["none", "natural", "artificial", "pinch"];
const COARSE = "(pointer: coarse)";

export class AlphaTabEditor {
  private score: Score;
  private cursor: Cursor = { track: 0, bar: 0, beat: 0, string: 1 };
  private readonly history = new EditHistory();
  private readonly settings = new alphaTab.Settings();
  private readonly cursorEl = document.createElement("div");
  private readonly hostWrap: HTMLElement;
  private fretBuffer = "";
  private fretTimer: number | null = null;
  private saveTimer: number | null = null;
  private saveState: SaveState = "idle";
  private clipboard: unknown[] | null = null;
  private lastPointerY: number | null = null;
  private destroyed = false;
  private readOnly: boolean;
  private editing: boolean;
  private renderSeq = 0;
  private unbind: Array<() => void> = [];

  constructor(
    private readonly toolbarHost: HTMLElement,
    private readonly renderer: AlphaTabRenderer,
    initial: Score,
    private readonly opts: AlphaTabEditorOptions,
  ) {
    this.score = initial;
    this.readOnly = Boolean(opts.readOnly);
    this.editing = !this.readOnly && opts.editing !== false;
    this.hostWrap = renderer.hostElement;
    this.hostWrap.classList.add("score-edit-surface");
    this.hostWrap.tabIndex = 0;
    this.hostWrap.setAttribute("role", "application");
    this.hostWrap.setAttribute("aria-label", t("edSurfaceLabel"));
    this.cursorEl.className = "score-edit-cursor";
    this.cursorEl.setAttribute("aria-hidden", "true");
    this.cursor = ops.clampCursor(this.score, { track: 0, bar: 0, beat: 0, string: ops.stringCount(this.score, 0) });
    this.toolbarHost.classList.add("score-editor-toolbar");
    this.renderToolbar();
    this.bindEvents();
    this.setEditing(this.editing);
    void this.render();
  }

  // ── public API (also used by rehearsal tools) ──────────────────────────────

  getScore(): Score {
    return this.score;
  }

  getCursor(): Cursor {
    return { ...this.cursor };
  }

  getMeasureCount(): number {
    return this.score.masterBars.length;
  }

  /** 1-based measure, as the rehearsal transport expects. */
  goToMeasure(measure1: number, beat1 = 1): void {
    this.cursor = ops.clampCursor(this.score, { ...this.cursor, bar: measure1 - 1, beat: beat1 - 1 });
    this.updateCursor(true);
  }

  getEditorStatus(): { measure: number; beat: number; string: number } {
    return { measure: this.cursor.bar + 1, beat: this.cursor.beat + 1, string: this.cursor.string };
  }

  /** Chord symbol + voicing (high → low frets) on the beat under the cursor. */
  insertChord(name: string, frets?: readonly number[]): boolean {
    return this.edit((s) => ops.setChord(s, this.cursor, name, frets));
  }

  /** Play mode hides the editing toolbar and cursor; clicks on the score only move playback. */
  setEditing(on: boolean): void {
    this.editing = on && !this.readOnly;
    this.toolbarHost.hidden = !this.editing;
    this.hostWrap.classList.toggle("score-edit-surface", this.editing);
    if (this.editing) this.updateCursor(false);
    else this.cursorEl.remove();
  }

  get isEditing(): boolean {
    return this.editing;
  }

  setReadOnly(on: boolean): void {
    this.readOnly = on;
    this.toolbarHost.classList.toggle("is-readonly", on);
    this.setSaveState(on ? "readonly" : "idle");
    this.renderToolbar();
  }

  /** Replace the whole document (import / restore). Records an undo step. */
  replaceScore(score: Score, opts: { markDirty?: boolean } = {}): void {
    this.history.push(ops.snapshot(this.score), this.cursor);
    this.score = score;
    this.cursor = ops.clampCursor(score, this.cursor);
    if (opts.markDirty !== false) this.markDirty();
    void this.render();
    this.refreshToolbar();
  }

  /** Load a fresh server copy without an undo step and without saving. */
  resetScore(score: Score): void {
    this.history.clear();
    this.score = score;
    this.cursor = ops.clampCursor(score, this.cursor);
    this.setSaveState("idle");
    void this.render();
    this.refreshToolbar();
  }

  exportGp7(): Uint8Array {
    return new alphaTab.exporter.Gp7Exporter().export(this.score, this.settings);
  }

  /** Save now (flush a pending autosave). */
  async flush(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.saveState === "dirty") await this.save();
  }

  get isDirty(): boolean {
    return this.saveState === "dirty" || this.saveState === "saving";
  }

  destroy(): void {
    this.destroyed = true;
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    if (this.fretTimer !== null) window.clearTimeout(this.fretTimer);
    this.unbind.forEach((fn) => fn());
    this.unbind = [];
    this.cursorEl.remove();
    this.toolbarHost.innerHTML = "";
    this.hostWrap.classList.remove("score-edit-surface");
  }

  // ── editing pipeline ───────────────────────────────────────────────────────

  /**
   * Apply an edit. `fn` either mutates the score in place (return true when something
   * changed) or returns a new Score (structural ops). The score is rebuilt so alphaTab
   * recomputes links, then re-rendered and scheduled for autosave.
   */
  private edit(fn: (s: Score) => boolean | Score, moveTo?: (s: Score) => Cursor): boolean {
    if (this.readOnly) return false;
    const before = ops.snapshot(this.score);
    const result = fn(this.score);
    if (result === false) return false;
    const next = result === true ? ops.rebuild(this.score, this.settings) : result;
    if (result !== true && next === this.score) return false;
    this.history.push(before, this.cursor);
    this.score = next;
    this.cursor = ops.clampCursor(this.score, moveTo ? moveTo(this.score) : this.cursor);
    this.markDirty();
    void this.render();
    this.refreshToolbar();
    this.opts.onEdited?.(this.score);
    return true;
  }

  private undo(): void {
    if (this.readOnly) return;
    const prev = this.history.undo(ops.snapshot(this.score), this.cursor);
    if (!prev) return;
    this.applyHistory(prev.json, prev.cursor);
  }

  private redo(): void {
    if (this.readOnly) return;
    const next = this.history.redo(ops.snapshot(this.score), this.cursor);
    if (!next) return;
    this.applyHistory(next.json, next.cursor);
  }

  private applyHistory(json: string, cursor: Cursor): void {
    this.score = ops.restore(json, this.settings);
    this.cursor = ops.clampCursor(this.score, cursor);
    this.markDirty();
    void this.render();
    this.refreshToolbar();
    this.opts.onEdited?.(this.score);
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSeq;
    const rendering = this.renderer.showScore(this.score, [this.cursor.track]);
    const api = this.renderer.alphaTabApi;
    if (api) this.bindApi(api);
    await rendering;
    if (seq !== this.renderSeq || this.destroyed) return;
    this.updateCursor(false);
    this.opts.onRendered?.();
  }

  // ── autosave ───────────────────────────────────────────────────────────────

  private markDirty(): void {
    this.setSaveState("dirty");
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, this.opts.autosaveMs ?? 1200);
  }

  private async save(): Promise<void> {
    if (this.readOnly || this.saveState === "conflict") return;
    this.setSaveState("saving");
    try {
      await this.opts.save(this.exportGp7(), ops.estimateDurationSeconds(this.score));
      if (this.saveState === "saving") this.setSaveState("saved");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith("revision_conflict")) this.setSaveState("conflict");
      else if (msg === "forbidden") this.setReadOnly(true);
      else this.setSaveState("error");
    }
  }

  private setSaveState(state: SaveState): void {
    this.saveState = state;
    this.opts.onSaveState?.(state);
    const el = this.toolbarHost.querySelector<HTMLElement>("[data-el='save']");
    if (!el) return;
    const label: Record<SaveState, string> = {
      idle: "",
      dirty: t("edUnsaved"),
      saving: t("edSaving"),
      saved: t("edSaved"),
      error: t("edSaveError"),
      conflict: t("edConflict"),
      readonly: t("edReadOnly"),
    };
    el.textContent = label[state];
    el.dataset.state = state;
    const conflict = this.toolbarHost.querySelector<HTMLElement>("[data-el='conflict']");
    if (conflict) conflict.hidden = state !== "conflict";
    const retry = this.toolbarHost.querySelector<HTMLElement>("[data-act='retry']");
    if (retry) retry.hidden = state !== "error";
  }

  // ── cursor ─────────────────────────────────────────────────────────────────

  /** TAB-staff bounds of the beat under the cursor (last BeatBounds = tablature). */
  private tabBeatBounds(beat: alphaTab.model.Beat | null): alphaTab.rendering.BeatBounds | null {
    const lookup = this.renderer.alphaTabApi?.boundsLookup;
    if (!beat || !lookup) return null;
    const all = lookup.findBeats(beat);
    return all?.length ? all[all.length - 1] : null;
  }

  private stringY(bb: alphaTab.rendering.BeatBounds, string: number): number {
    const n = ops.stringCount(this.score, this.cursor.track);
    const bar = bb.barBounds.visualBounds;
    return n <= 1 ? bar.y + bar.h / 2 : bar.y + (bar.h * (n - string)) / (n - 1);
  }

  private updateCursor(scroll: boolean): void {
    if (!this.editing) {
      this.cursorEl.remove();
      this.refreshStatus();
      return;
    }
    const beat = ops.getBeat(this.score, this.cursor);
    const bb = this.tabBeatBounds(beat);
    if (!bb) {
      this.cursorEl.remove();
      this.refreshStatus();
      return;
    }
    if (this.cursorEl.parentElement !== this.hostWrap) this.hostWrap.appendChild(this.cursorEl);
    const y = this.stringY(bb, this.cursor.string);
    const x = bb.onNotesX || bb.visualBounds.x + bb.visualBounds.w / 2;
    const scale = this.renderer.scale || 1;
    const size = Math.max(14, 16 * scale);
    Object.assign(this.cursorEl.style, {
      left: `${x - size / 2}px`,
      top: `${y - size / 2}px`,
      width: `${size}px`,
      height: `${size}px`,
    });
    const col = this.cursorEl.querySelector<HTMLElement>(".score-edit-cursor-col") ?? document.createElement("span");
    col.className = "score-edit-cursor-col";
    const barB = bb.barBounds.visualBounds;
    Object.assign(col.style, { top: `${barB.y - y + size / 2 - 6}px`, height: `${barB.h + 12}px` });
    if (!col.parentElement) this.cursorEl.appendChild(col);
    if (scroll) this.cursorEl.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    this.refreshStatus();
  }

  private move(next: Cursor, scroll = true): void {
    this.commitFretBuffer();
    this.cursor = ops.clampCursor(this.score, next);
    this.updateCursor(scroll);
    this.refreshToolbar();
  }

  // ── input ──────────────────────────────────────────────────────────────────

  private bindEvents(): void {
    const api = this.renderer.alphaTabApi;
    this.unbind.push(() => this.unbindApi?.());
    const onPointer = (e: PointerEvent) => {
      const rect = this.hostWrap.getBoundingClientRect();
      this.lastPointerY = e.clientY - rect.top;
    };
    this.hostWrap.addEventListener("pointerdown", onPointer, true);
    this.unbind.push(() => this.hostWrap.removeEventListener("pointerdown", onPointer, true));

    if (api) this.bindApi(api);

    const onKey = (e: KeyboardEvent) => this.onKey(e);
    this.hostWrap.addEventListener("keydown", onKey);
    this.unbind.push(() => this.hostWrap.removeEventListener("keydown", onKey));
    // Typing should work wherever focus is in the page (toolbar button, body…), not only
    // after clicking the score: forward editor keys unless the user is in a text field.
    const onDocKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || this.readOnly || !this.hostWrap.isConnected || this.hostWrap.offsetParent === null) return;
      if (e.key === "?") return;
      const target = e.target as HTMLElement | null;
      if (target && this.hostWrap.contains(target)) return;
      if (target?.closest("input, textarea, select, [contenteditable='true'], dialog, [role='dialog']")) return;
      if (e.key === " " || e.key === "Escape" || e.key === "Tab") return;
      this.onKey(e);
    };
    document.addEventListener("keydown", onDocKey);
    this.unbind.push(() => document.removeEventListener("keydown", onDocKey));

    const onClick = (e: Event) => this.onToolbarClick(e);
    const onChange = (e: Event) => this.onToolbarChange(e);
    this.toolbarHost.addEventListener("click", onClick);
    this.toolbarHost.addEventListener("change", onChange);
    this.unbind.push(() => {
      this.toolbarHost.removeEventListener("click", onClick);
      this.toolbarHost.removeEventListener("change", onChange);
    });

    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (this.isDirty) {
        void this.flush();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    this.unbind.push(() => window.removeEventListener("beforeunload", beforeUnload));
  }

  private boundApi: alphaTab.AlphaTabApi | null = null;
  private unbindApi: (() => void) | null = null;

  /**
   * Subscribe to the alphaTab API's click / render events. The API only exists after the
   * first render (and is recreated if the renderer re-inits), so this runs after renders.
   */
  private bindApi(api: alphaTab.AlphaTabApi): void {
    if (this.boundApi === api) return;
    this.unbindApi?.();
    const onBeat = (beat: alphaTab.model.Beat) => this.selectBeat(beat);
    const onRendered = () => this.updateCursor(false);
    api.beatMouseDown.on(onBeat);
    api.postRenderFinished.on(onRendered);
    this.boundApi = api;
    this.unbindApi = () => {
      api.beatMouseDown.off(onBeat);
      api.postRenderFinished.off(onRendered);
      this.boundApi = null;
      this.unbindApi = null;
    };
  }

  private selectBeat(beat: alphaTab.model.Beat): void {
    if (!this.editing) return;
    const bar = beat.voice.bar;
    const staff = bar.staff;
    if (!staff.isStringed) return;
    let string = this.cursor.string;
    const bb = this.tabBeatBounds(beat);
    if (bb && this.lastPointerY !== null) {
      const n = staff.tuning.length;
      const box = bb.barBounds.visualBounds;
      const rel = (this.lastPointerY - box.y) / Math.max(1, box.h);
      string = Math.round(n - rel * (n - 1));
    }
    this.move({ track: staff.track.index, bar: bar.index, beat: beat.index, string }, false);
    this.hostWrap.focus({ preventScroll: true });
  }

  private commitFretBuffer(): void {
    if (this.fretTimer !== null) {
      window.clearTimeout(this.fretTimer);
      this.fretTimer = null;
    }
    this.fretBuffer = "";
  }

  /** Digits: "1" then "2" within 700 ms → fret 12 (TuxGuitar behaviour). */
  private typeDigit(d: string): void {
    const candidate = this.fretBuffer + d;
    const value = Number(candidate);
    this.fretBuffer = value <= ops.MAX_FRET && candidate.length <= 2 ? candidate : d;
    this.edit((s) => ops.setFret(s, this.cursor, Number(this.fretBuffer)));
    if (this.fretTimer !== null) window.clearTimeout(this.fretTimer);
    this.fretTimer = window.setTimeout(() => {
      this.fretBuffer = "";
      this.fretTimer = null;
    }, 700);
  }

  /** Keys that only make sense while editing (digits, arrows, techniques…). */
  private static isEditKey(e: KeyboardEvent): boolean {
    if (e.metaKey || e.ctrlKey) return ["z", "y", "c", "v"].includes(e.key.toLowerCase());
    return /^[0-9]$/.test(e.key) || ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Delete", "Backspace", "Insert"].includes(e.key);
  }

  private onKey(e: KeyboardEvent): void {
    if (this.readOnly) return;
    if (!this.editing) {
      if (!AlphaTabEditor.isEditKey(e) || !this.opts.onAutoEdit) return;
      this.opts.onAutoEdit();
      if (!this.editing) return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const c = this.cursor;
    const n = ops.stringCount(this.score, c.track);
    let handled = true;
    if (mod && e.key.toLowerCase() === "z") e.shiftKey ? this.redo() : this.undo();
    else if (mod && e.key.toLowerCase() === "y") this.redo();
    else if (mod && e.key.toLowerCase() === "c") this.clipboard = ops.copyBar(this.score, c);
    else if (mod && e.key.toLowerCase() === "v") {
      const clip = this.clipboard;
      if (clip) this.edit((s) => ops.pasteBar(s, c, clip, this.settings));
    } else if (mod && e.key === "ArrowRight") this.move({ ...c, bar: c.bar + 1, beat: 0 });
    else if (mod && e.key === "ArrowLeft") this.move({ ...c, bar: c.bar - 1, beat: 0 });
    else if (mod) handled = false;
    else if (/^[0-9]$/.test(e.key) && !e.altKey) this.typeDigit(e.key);
    else if (e.altKey && /^Digit[1-7]$/.test(e.code)) this.setDuration(ops.DURATIONS[Number(e.code.slice(5)) - 1]);
    else if (e.key === "ArrowRight") this.move(ops.stepBeat(this.score, c, 1));
    else if (e.key === "ArrowLeft") this.move(ops.stepBeat(this.score, c, -1));
    else if (e.key === "ArrowUp") this.move({ ...c, string: Math.min(n, c.string + 1) });
    else if (e.key === "ArrowDown") this.move({ ...c, string: Math.max(1, c.string - 1) });
    else if (e.key === "Home") this.move({ ...c, beat: 0 });
    else if (e.key === "Delete" || e.key === "Backspace") {
      if (!this.edit((s) => ops.deleteNote(s, c)) && e.shiftKey) this.edit((s) => ops.deleteBeat(s, c, this.settings));
    } else if (e.key === "Insert" || (e.key === "Enter" && e.shiftKey)) {
      this.edit((s) => ops.insertBeatAfter(s, c, this.settings), () => ops.stepBeat(this.score, c, 1));
    } else if (e.key === "Enter") {
      const next = ops.stepBeat(this.score, c, 1);
      if (next.bar === c.bar && next.beat === c.beat) {
        this.edit((s) => ops.insertBarAfter(s, c.bar, this.settings), () => ({ ...c, bar: c.bar + 1, beat: 0 }));
      } else this.move(next);
    } else if (e.key === "+" || e.key === "=") this.edit((s) => ops.stepDuration(s, c, 1));
    else if (e.key === "-") this.edit((s) => ops.stepDuration(s, c, -1));
    else if (e.key === ".") this.edit((s) => ops.toggleDot(s, c));
    else if (e.key === "/") this.edit((s) => ops.toggleTriplet(s, c));
    else if (e.key.toLowerCase() === "r") this.edit((s) => ops.toggleRest(s, c));
    else if (e.key.toLowerCase() === "b") this.edit((s) => ops.setBend(s, c, BENDS[(BENDS.indexOf(ops.bendPresetOf(ops.getNote(s, c))) + 1) % BENDS.length]));
    else if (e.key.toLowerCase() === "n") this.edit((s) => ops.setHarmonic(s, c, ops.getNote(s, c)?.harmonicType ? "none" : "natural"));
    else {
      const toggle = TOGGLES.find((tg) => tg.keys.includes(e.key.toLowerCase()));
      if (toggle) this.edit((s) => ops.toggleTechnique(s, c, toggle.id));
      else handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private setDuration(d: DurationValue | undefined): void {
    if (d) this.edit((s) => ops.setDuration(s, this.cursor, d));
  }

  // ── toolbar ────────────────────────────────────────────────────────────────

  private renderToolbar(): void {
    const ro = this.readOnly ? "disabled" : "";
    const btn = (act: string, label: string, title: string, extra = "") =>
      `<button type="button" class="btn btn-ghost se-btn" data-act="${act}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" ${ro} ${extra}>${label}</button>`;
    const durations = ops.DURATIONS.slice(0, 6)
      .map((d) => `<button type="button" class="btn btn-ghost se-btn se-dur" data-dur="${d}" aria-pressed="false" title="${escapeHtml(t("edDurationN", { n: d }))}" aria-label="${escapeHtml(t("edDurationN", { n: d }))}" ${ro}>${DURATION_LABEL[d]}</button>`)
      .join("");
    const toggles = TOGGLES.map((tg) =>
      `<button type="button" class="btn btn-ghost se-btn" data-toggle="${tg.id}" aria-pressed="false" title="${escapeHtml(tg.title() + (tg.keys[0] ? ` (${tg.keys[0].toUpperCase()})` : ""))}" aria-label="${escapeHtml(tg.title())}" ${ro}>${escapeHtml(tg.label)}</button>`,
    ).join("");
    const bendOpts = BENDS.map((b) => `<option value="${b}">${escapeHtml(t(`edBend_${b}` as LocaleKey))}</option>`).join("");
    const harmOpts = HARMONICS.map((h) => `<option value="${h}">${escapeHtml(t(`edHarm_${h}` as LocaleKey))}</option>`).join("");
    const tuningOpts = `<option value="">—</option>` + ops.TUNING_PRESETS.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.id)} (${p.midi.map(ops.midiToName).reverse().join(" ")})</option>`).join("");
    const programOpts = ops.PROGRAMS.map((p) => `<option value="${p.program}">${escapeHtml(p.id)}</option>`).join("");
    const repeatOpts = [0, 2, 3, 4].map((n) => `<option value="${n}">${n ? `×${n}` : "—"}</option>`).join("");
    const keyOpts = Array.from({ length: 15 }, (_, i) => i - 7)
      .map((k) => `<option value="${k}">${k === 0 ? "C / Am" : k > 0 ? `${k}♯` : `${-k}♭`}</option>`)
      .join("");
    this.toolbarHost.innerHTML = `
      <div class="se-row se-row--main" role="toolbar" aria-label="${escapeHtml(t("edToolbarLabel"))}">
        ${btn("undo", icon("undo"), t("edUndo"))}${btn("redo", icon("redo"), t("edRedo"))}
        <span class="se-sep" aria-hidden="true"></span>
        <div class="se-group" role="group" aria-label="${escapeHtml(t("edDuration"))}">${durations}
          ${btn("dot", "♪.", t("edDot"))}${btn("triplet", "3", t("edTriplet"))}</div>
        <span class="se-sep" aria-hidden="true"></span>
        ${btn("rest", "𝄽", t("edRest"))}${btn("delete-note", "⌫", t("edDelete"))}
        ${btn("fretpad", "#", t("edFretPad"), 'aria-pressed="false"')}
        <span class="se-status" data-el="status" aria-live="polite"></span>
        <span class="se-save" data-el="save" role="status"></span>
        <button type="button" class="btn btn-ghost se-btn" data-act="retry" hidden>${escapeHtml(t("edRetry"))}</button>
      </div>
      <div class="se-conflict" data-el="conflict" role="alert" hidden>
        ${escapeHtml(t("edConflictLong"))}
        <button type="button" class="btn btn-primary btn-compact" data-act="reload">${escapeHtml(t("edReload"))}</button>
        <button type="button" class="btn btn-ghost btn-compact" data-act="overwrite">${escapeHtml(t("edOverwrite"))}</button>
      </div>
      <details class="se-more" data-el="tech" ${window.matchMedia("(max-width: 720px)").matches ? "" : "open"}>
        <summary>${escapeHtml(t("edTechniques"))}</summary>
        <div class="se-row">${toggles}
          <label class="se-field">${escapeHtml(t("edBend"))} <select data-field="bend" ${ro}>${bendOpts}</select></label>
          <label class="se-field">${escapeHtml(t("edHarmonic"))} <select data-field="harmonic" ${ro}>${harmOpts}</select></label>
          <label class="se-field">${escapeHtml(t("edChord"))} <input type="text" data-field="chord" maxlength="16" list="se-chord-list" placeholder="Am, G7…" ${ro} /></label>
          <datalist id="se-chord-list"></datalist>
          <label class="se-field">${escapeHtml(t("edText"))} <input type="text" data-field="text" maxlength="40" ${ro} /></label>
        </div>
      </details>
      <details class="se-more" data-el="bar">
        <summary>${escapeHtml(t("edBar"))}</summary>
        <div class="se-row">
          ${btn("add-bar", "+ " + escapeHtml(t("edAddBar")), t("edAddBar"))}
          ${btn("dup-bar", "⧉ " + escapeHtml(t("edDupBar")), t("edDupBar"))}
          ${btn("del-bar", "− " + escapeHtml(t("edDelBar")), t("edDelBar"))}
          ${btn("add-beat", "+ " + escapeHtml(t("edAddBeat")), t("edAddBeat") + " (Insert)")}
          ${btn("del-beat", "− " + escapeHtml(t("edDelBeat")), t("edDelBeat"))}
          <label class="se-field">${escapeHtml(t("edTimeSig"))}
            <input type="number" data-field="ts-num" min="1" max="32" ${ro} /> /
            <select data-field="ts-den" ${ro}>${[2, 4, 8, 16].map((d) => `<option value="${d}">${d}</option>`).join("")}</select></label>
          <label class="se-field">${escapeHtml(t("edTempo"))} <input type="number" data-field="tempo" min="20" max="400" ${ro} /></label>
          <label class="se-field">${escapeHtml(t("edKey"))} <select data-field="key" ${ro}>${keyOpts}</select></label>
          ${btn("repeat-start", "𝄆", t("edRepeatStart"), 'aria-pressed="false"')}
          <label class="se-field">${escapeHtml(t("edRepeatCount"))} <select data-field="repeat" ${ro}>${repeatOpts}</select></label>
          <label class="se-field">${escapeHtml(t("edSection"))} <input type="text" data-field="section" maxlength="60" placeholder="${escapeHtml(t("edSectionPh"))}" ${ro} /></label>
        </div>
      </details>
      <details class="se-more" data-el="track">
        <summary>${escapeHtml(t("edTrack"))}</summary>
        <div class="se-row">
          <label class="se-field">${escapeHtml(t("edTrackSel"))} <select data-field="track"></select></label>
          <label class="se-field">${escapeHtml(t("edTrackName"))} <input type="text" data-field="track-name" maxlength="60" ${ro} /></label>
          <label class="se-field">${escapeHtml(t("edTuning"))} <select data-field="tuning" ${ro}>${tuningOpts}</select></label>
          <label class="se-field">${escapeHtml(t("edCapo"))} <input type="number" data-field="capo" min="0" max="24" ${ro} /></label>
          <label class="se-field">${escapeHtml(t("edInstrument"))} <select data-field="program" ${ro}>${programOpts}</select></label>
          ${btn("add-track", "+ " + escapeHtml(t("edAddTrack")), t("edAddTrack"))}
          ${btn("remove-track", "− " + escapeHtml(t("edRemoveTrack")), t("edRemoveTrack"))}
        </div>
      </details>
      <p class="se-hint">${escapeHtml(t("edHint"))}</p>
      <div class="se-fretpad" data-el="fretpad" hidden role="group" aria-label="${escapeHtml(t("edFretPad"))}">
        ${Array.from({ length: 25 }, (_, i) => `<button type="button" class="btn btn-ghost se-fret" data-fret="${i}" ${ro}>${i}</button>`).join("")}
        <button type="button" class="btn btn-ghost se-fret" data-toggle="dead" ${ro}>×</button>
        <button type="button" class="btn btn-ghost se-fret" data-act="delete-note" ${ro}>⌫</button>
        <button type="button" class="btn btn-ghost se-fret" data-act="nav-left" aria-label="←">←</button>
        <button type="button" class="btn btn-ghost se-fret" data-act="nav-up" aria-label="↑">↑</button>
        <button type="button" class="btn btn-ghost se-fret" data-act="nav-down" aria-label="↓">↓</button>
        <button type="button" class="btn btn-ghost se-fret" data-act="nav-right" aria-label="→">→</button>
      </div>`;
    if (window.matchMedia(COARSE).matches && !this.readOnly) this.toggleFretPad(true);
    this.setSaveState(this.readOnly ? "readonly" : this.saveState);
    this.refreshToolbar();
  }

  private toggleFretPad(force?: boolean): void {
    const pad = this.toolbarHost.querySelector<HTMLElement>("[data-el='fretpad']");
    if (!pad) return;
    pad.hidden = force === undefined ? !pad.hidden : !force;
    this.toolbarHost.querySelector("[data-act='fretpad']")?.setAttribute("aria-pressed", String(!pad.hidden));
  }

  private refreshStatus(): void {
    const el = this.toolbarHost.querySelector<HTMLElement>("[data-el='status']");
    if (!el) return;
    const staff = ops.tabStaff(this.score.tracks[this.cursor.track]);
    const n = staff?.tuning.length ?? 0;
    const midi = staff?.tuning[n - this.cursor.string];
    const fill = ops.barFill(this.score, this.cursor);
    const fillMsg = fill.used > fill.expected ? ` · ${t("edBarOver")}` : fill.used < fill.expected ? ` · ${t("edBarUnder")}` : "";
    el.textContent = t("edStatus", {
      bar: this.cursor.bar + 1,
      beat: this.cursor.beat + 1,
      string: `${this.cursor.string}${midi !== undefined ? ` (${ops.midiToName(midi)})` : ""}`,
    }) + fillMsg;
    el.dataset.fill = fill.used > fill.expected ? "over" : fill.used < fill.expected ? "under" : "ok";
  }

  /** Reflect the cursor's beat / note / bar / track in the controls. */
  private refreshToolbar(): void {
    const q = <T extends HTMLElement>(sel: string) => this.toolbarHost.querySelector<T>(sel);
    const beat = ops.getBeat(this.score, this.cursor);
    const note = ops.getNote(this.score, this.cursor);
    const mb = this.score.masterBars[this.cursor.bar];
    const staff = ops.tabStaff(this.score.tracks[this.cursor.track]);
    this.toolbarHost.querySelectorAll<HTMLButtonElement>("[data-dur]").forEach((b) =>
      b.setAttribute("aria-pressed", String(Number(b.dataset.dur) === beat?.duration)));
    q("[data-act='dot']")?.setAttribute("aria-pressed", String(Boolean(beat?.dots)));
    q("[data-act='triplet']")?.setAttribute("aria-pressed", String(beat?.tupletNumerator === 3));
    this.toolbarHost.querySelectorAll<HTMLButtonElement>("[data-toggle]").forEach((b) =>
      b.setAttribute("aria-pressed", String(ops.hasToggle(note, b.dataset.toggle as NoteToggle))));
    const set = (sel: string, value: string) => {
      const el = q<HTMLInputElement | HTMLSelectElement>(sel);
      if (el && document.activeElement !== el) el.value = value;
    };
    set("[data-field='bend']", ops.bendPresetOf(note));
    set("[data-field='harmonic']", ({ 0: "none", 1: "natural", 2: "artificial", 3: "pinch" } as Record<number, string>)[note?.harmonicType ?? 0] ?? "none");
    set("[data-field='text']", beat?.text ?? "");
    set("[data-field='chord']", beat?.chord?.name ?? "");
    const list = q<HTMLDataListElement>("#se-chord-list");
    const strings = ops.stringCount(this.score, this.cursor.track);
    if (list && list.dataset.strings !== String(strings) && this.opts.chordSuggestions) {
      list.dataset.strings = String(strings);
      list.innerHTML = this.opts.chordSuggestions(strings).map((n) => `<option value="${escapeHtml(n)}"></option>`).join("");
    }
    set("[data-field='ts-num']", String(mb?.timeSignatureNumerator ?? 4));
    set("[data-field='ts-den']", String(mb?.timeSignatureDenominator ?? 4));
    const tempoAuto = mb?.tempoAutomations.find((a) => a.ratioPosition === 0);
    set("[data-field='tempo']", String(Math.round(tempoAuto?.value ?? (this.cursor.bar === 0 ? this.score.tempo : 0)) || ""));
    set("[data-field='key']", String(staff?.bars[this.cursor.bar]?.keySignature ?? 0));
    q("[data-act='repeat-start']")?.setAttribute("aria-pressed", String(Boolean(mb?.isRepeatStart)));
    set("[data-field='repeat']", String(mb?.repeatCount ?? 0));
    set("[data-field='section']", mb?.section?.text ?? "");
    const trackSel = q<HTMLSelectElement>("[data-field='track']");
    if (trackSel) {
      trackSel.innerHTML = this.score.tracks
        .map((tr, i) => `<option value="${i}" ${ops.tabStaff(tr) ? "" : "disabled"}>${escapeHtml(tr.name || `Track ${i + 1}`)}</option>`)
        .join("");
      trackSel.value = String(this.cursor.track);
    }
    set("[data-field='track-name']", this.score.tracks[this.cursor.track]?.name ?? "");
    set("[data-field='tuning']", ops.tuningPresetOf(staff));
    set("[data-field='capo']", String(staff?.capo ?? 0));
    set("[data-field='program']", String(this.score.tracks[this.cursor.track]?.playbackInfo.program ?? 25));
    const undo = q<HTMLButtonElement>("[data-act='undo']");
    const redo = q<HTMLButtonElement>("[data-act='redo']");
    if (undo) undo.disabled = this.readOnly || !this.history.canUndo;
    if (redo) redo.disabled = this.readOnly || !this.history.canRedo;
    const removeTrack = q<HTMLButtonElement>("[data-act='remove-track']");
    if (removeTrack) removeTrack.disabled = this.readOnly || this.score.tracks.length <= 1;
    this.refreshStatus();
  }

  private onToolbarClick(e: Event): void {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!target || !this.toolbarHost.contains(target) || target.disabled) return;
    const c = this.cursor;
    if (target.dataset.dur) this.setDuration(Number(target.dataset.dur) as DurationValue);
    else if (target.dataset.fret !== undefined) {
      this.commitFretBuffer();
      this.edit((s) => ops.setFret(s, c, Number(target.dataset.fret)));
    } else if (target.dataset.toggle) {
      this.edit((s) => ops.toggleTechnique(s, c, target.dataset.toggle as NoteToggle));
    } else {
      switch (target.dataset.act) {
        case "undo": this.undo(); break;
        case "redo": this.redo(); break;
        case "dot": this.edit((s) => ops.toggleDot(s, c)); break;
        case "triplet": this.edit((s) => ops.toggleTriplet(s, c)); break;
        case "rest": this.edit((s) => ops.toggleRest(s, c)); break;
        case "delete-note": this.edit((s) => ops.deleteNote(s, c)); break;
        case "fretpad": this.toggleFretPad(); return;
        case "nav-left": this.move(ops.stepBeat(this.score, c, -1)); return;
        case "nav-right": this.move(ops.stepBeat(this.score, c, 1)); return;
        case "nav-up": this.move({ ...c, string: c.string + 1 }); return;
        case "nav-down": this.move({ ...c, string: c.string - 1 }); return;
        case "add-bar": this.edit((s) => ops.insertBarAfter(s, c.bar, this.settings), () => ({ ...c, bar: c.bar + 1, beat: 0 })); break;
        case "dup-bar": this.edit((s) => ops.duplicateBar(s, c.bar, this.settings), () => ({ ...c, bar: c.bar + 1 })); break;
        case "del-bar": this.edit((s) => ops.deleteBar(s, c.bar, this.settings)); break;
        case "add-beat": this.edit((s) => ops.insertBeatAfter(s, c, this.settings), () => ops.stepBeat(this.score, c, 1)); break;
        case "del-beat": this.edit((s) => ops.deleteBeat(s, c, this.settings)); break;
        case "repeat-start": this.edit((s) => ops.toggleRepeatStart(s, c.bar)); break;
        case "add-track": {
          const preset = ops.TUNING_PRESETS.find((p) => p.id === "Bass")!;
          this.edit(
            (s) => ops.addTrack(s, { name: t("edNewTrackName"), tuning: preset.midi, program: 33 }, this.settings),
            (s) => ({ track: s.tracks.length - 1, bar: c.bar, beat: 0, string: preset.midi.length }),
          );
          break;
        }
        case "remove-track":
          if (window.confirm(t("edRemoveTrackConfirm", { name: this.score.tracks[c.track]?.name ?? "" }))) {
            this.edit((s) => ops.removeTrack(s, c.track, this.settings), () => ({ ...c, track: Math.max(0, c.track - 1) }));
          }
          break;
        case "retry": void this.save(); return;
        case "reload": void this.opts.reload?.(); return;
        case "overwrite":
          this.setSaveState("dirty");
          void this.save();
          return;
        default: return;
      }
    }
    // Keep keyboard flow: return focus to the score after a toolbar click.
    if (!target.closest(".se-fretpad")) this.hostWrap.focus({ preventScroll: true });
  }

  private onToolbarChange(e: Event): void {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const c = this.cursor;
    const v = el.value;
    switch (el.dataset.field) {
      case "bend": this.edit((s) => ops.setBend(s, c, v as BendPreset)); break;
      case "harmonic": this.edit((s) => ops.setHarmonic(s, c, v as HarmonicKind)); break;
      case "text": this.edit((s) => ops.setBeatText(s, c, v)); break;
      case "chord": {
        const name = v.trim();
        const frets = name ? this.opts.resolveChord?.(name, ops.stringCount(this.score, c.track)) ?? undefined : undefined;
        this.edit((s) => ops.setChord(s, c, name || null, frets ?? undefined));
        break;
      }
      case "ts-num":
      case "ts-den": {
        const num = Number(this.toolbarHost.querySelector<HTMLInputElement>("[data-field='ts-num']")?.value);
        const den = Number(this.toolbarHost.querySelector<HTMLSelectElement>("[data-field='ts-den']")?.value);
        this.edit((s) => ops.setTimeSignature(s, c.bar, num, den));
        break;
      }
      case "tempo": if (Number(v) > 0) this.edit((s) => ops.setTempo(s, c.bar, Number(v))); break;
      case "key": this.edit((s) => ops.setKeySignature(s, c.bar, Number(v))); break;
      case "repeat": this.edit((s) => ops.setRepeatCount(s, c.bar, Number(v))); break;
      case "section": this.edit((s) => ops.setSection(s, c.bar, v)); break;
      case "track": {
        const track = Number(v);
        this.cursor = ops.clampCursor(this.score, { ...c, track, string: ops.stringCount(this.score, track) });
        void this.render();
        this.refreshToolbar();
        break;
      }
      case "track-name": this.edit((s) => ops.setTrackName(s, c.track, v)); break;
      case "tuning": {
        const preset = ops.TUNING_PRESETS.find((p) => p.id === v);
        if (preset) this.edit((s) => ops.setTuning(s, c.track, preset.midi));
        break;
      }
      case "capo": this.edit((s) => ops.setCapo(s, c.track, Number(v))); break;
      case "program": this.edit((s) => ops.setProgram(s, c.track, Number(v))); break;
      default: break;
    }
  }
}
