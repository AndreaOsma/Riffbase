/**
 * Pure editing operations on an alphaTab `Score` (no DOM) — the core of the TAB editor.
 *
 * Approach: mutate model properties, then `rebuild()` the score through alphaTab's
 * JsonConverter. The rebuild re-runs `Score.finish()`, which recomputes every derived
 * link (hammer-on/pull-off, slide and tie targets, beat chains, bar indices) from the
 * plain flags — the same way alphaTab's own Guitar Pro importers build a score. Structural
 * edits (insert / delete / duplicate bars and beats) work on the JSON tree for the same
 * reason. The cursor is plain coordinates, so it survives rebuilds and undo.
 *
 * Technique-to-model mappings (bend presets, slide / hammer / tie flags, chords,
 * repeats) are adapted from Escala (https://github.com/gallegretti/escala),
 * Copyright (c) 2022 Gabriel Allegretti, MIT License — see THIRD_PARTY_NOTICES.md.
 */

import * as alphaTab from "@coderline/alphatab";

type Score = alphaTab.model.Score;
type Beat = alphaTab.model.Beat;
type Note = alphaTab.model.Note;
type Track = alphaTab.model.Track;
type Staff = alphaTab.model.Staff;
type JsMap = Map<string, unknown>;

const { model } = alphaTab;

/** Editing position: track / bar (master bar index) / beat (voice 0) / string (1 = lowest). */
export interface Cursor {
  track: number;
  bar: number;
  beat: number;
  string: number;
}

/** Note values the editor offers, longest first (alphaTab `Duration` enum values). */
export const DURATIONS = [1, 2, 4, 8, 16, 32, 64] as const;
export type DurationValue = (typeof DURATIONS)[number];

export const MAX_FRET = 30;

// ── rebuild / snapshot ────────────────────────────────────────────────────────

export function toJs(score: Score): JsMap {
  return model.JsonConverter.scoreToJsObject(score) as JsMap;
}

export function fromJs(js: JsMap, settings?: alphaTab.Settings): Score {
  return model.JsonConverter.jsObjectToScore(js, settings);
}

/** Re-create the score so alphaTab recomputes all derived links after a mutation. */
export function rebuild(score: Score, settings?: alphaTab.Settings): Score {
  return fromJs(toJs(score), settings);
}

export function snapshot(score: Score): string {
  return model.JsonConverter.scoreToJson(score);
}

export function restore(json: string, settings?: alphaTab.Settings): Score {
  return model.JsonConverter.jsonToScore(json, settings);
}

/** Deep clone of a JSON subtree without ids, so alphaTab assigns fresh unique ones. */
function freshClone<T>(value: T): T {
  const c = structuredClone(value);
  const strip = (x: unknown): void => {
    if (x instanceof Map) {
      x.delete("id");
      for (const v of x.values()) strip(v);
    } else if (Array.isArray(x)) x.forEach(strip);
  };
  strip(c);
  return c;
}

// ── lookup ────────────────────────────────────────────────────────────────────

/** First staff of the track that shows tablature (the one the editor edits). */
export function tabStaff(track: Track | undefined): Staff | null {
  if (!track) return null;
  return track.staves.find((s) => s.isStringed && !s.isPercussion) ?? null;
}

export function stringCount(score: Score, track: number): number {
  return tabStaff(score.tracks[track])?.tuning.length ?? 0;
}

export function getBeat(score: Score, c: Cursor): Beat | null {
  const staff = tabStaff(score.tracks[c.track]);
  return staff?.bars[c.bar]?.voices[0]?.beats[c.beat] ?? null;
}

export function getNote(score: Score, c: Cursor): Note | null {
  return getBeat(score, c)?.notes.find((n) => n.string === c.string) ?? null;
}

/** Clamp a cursor into the score (after deletes, undo or track switches). */
export function clampCursor(score: Score, c: Cursor): Cursor {
  const track = Math.max(0, Math.min(score.tracks.length - 1, c.track));
  const staff = tabStaff(score.tracks[track]);
  const bars = staff?.bars.length ?? 1;
  const bar = Math.max(0, Math.min(bars - 1, c.bar));
  const beats = staff?.bars[bar]?.voices[0]?.beats.length ?? 1;
  const beat = Math.max(0, Math.min(beats - 1, c.beat));
  const strings = Math.max(1, staff?.tuning.length ?? 6);
  return { track, bar, beat, string: Math.max(1, Math.min(strings, c.string)) };
}

/** Move by beats across bar boundaries. Returns the same cursor at the edges. */
export function stepBeat(score: Score, c: Cursor, delta: 1 | -1): Cursor {
  const staff = tabStaff(score.tracks[c.track]);
  if (!staff) return c;
  const beatsIn = (bar: number) => staff.bars[bar]?.voices[0]?.beats.length ?? 0;
  if (delta > 0) {
    if (c.beat + 1 < beatsIn(c.bar)) return { ...c, beat: c.beat + 1 };
    if (c.bar + 1 < staff.bars.length) return { ...c, bar: c.bar + 1, beat: 0 };
    return c;
  }
  if (c.beat > 0) return { ...c, beat: c.beat - 1 };
  if (c.bar > 0) return { ...c, bar: c.bar - 1, beat: Math.max(0, beatsIn(c.bar - 1) - 1) };
  return c;
}

/** Filled vs. expected duration of the bar under the cursor, in MIDI ticks. */
export function barFill(score: Score, c: Cursor): { used: number; expected: number } {
  const bar = tabStaff(score.tracks[c.track])?.bars[c.bar];
  if (!bar) return { used: 0, expected: 0 };
  const expected = bar.masterBar.calculateDuration();
  const used = bar.voices[0]?.beats.reduce((sum, b) => sum + (b.isEmpty ? 0 : b.playbackDuration), 0) ?? 0;
  return { used, expected };
}

// ── notes ─────────────────────────────────────────────────────────────────────

export function setFret(score: Score, c: Cursor, fret: number): boolean {
  const beat = getBeat(score, c);
  if (!beat || c.string < 1 || c.string > stringCount(score, c.track)) return false;
  const value = Math.max(0, Math.min(MAX_FRET, Math.round(fret)));
  beat.isEmpty = false;
  const existing = beat.notes.find((n) => n.string === c.string);
  if (existing) {
    if (existing.fret === value && !existing.isDead) return false;
    existing.fret = value;
    existing.isDead = false;
    existing.isTieDestination = false;
    return true;
  }
  const note = new model.Note();
  note.string = c.string;
  note.fret = value;
  beat.addNote(note);
  return true;
}

export function deleteNote(score: Score, c: Cursor): boolean {
  const beat = getBeat(score, c);
  const note = beat?.notes.find((n) => n.string === c.string);
  if (!beat || !note) return false;
  beat.removeNote(note);
  return true;
}

/** Rest ↔ (empty) playable beat. Turning into a rest clears the notes. */
export function toggleRest(score: Score, c: Cursor): boolean {
  const beat = getBeat(score, c);
  if (!beat) return false;
  if (beat.notes.length) {
    for (const n of [...beat.notes]) beat.removeNote(n);
    return true;
  }
  return false;
}

// ── rhythm ────────────────────────────────────────────────────────────────────

export function setDuration(score: Score, c: Cursor, duration: DurationValue): boolean {
  const beat = getBeat(score, c);
  if (!beat || beat.duration === duration) return false;
  beat.duration = duration as alphaTab.model.Duration;
  return true;
}

/** Shorter (+1) or longer (-1) note value. */
export function stepDuration(score: Score, c: Cursor, dir: 1 | -1): boolean {
  const beat = getBeat(score, c);
  if (!beat) return false;
  const idx = DURATIONS.indexOf(beat.duration as DurationValue);
  const next = DURATIONS[Math.max(0, Math.min(DURATIONS.length - 1, (idx < 0 ? 2 : idx) + dir))];
  return setDuration(score, c, next);
}

export function toggleDot(score: Score, c: Cursor): boolean {
  const beat = getBeat(score, c);
  if (!beat) return false;
  beat.dots = beat.dots ? 0 : 1;
  return true;
}

/** Toggle a triplet (3:2) on the beat. */
export function toggleTriplet(score: Score, c: Cursor): boolean {
  const beat = getBeat(score, c);
  if (!beat) return false;
  const on = beat.tupletNumerator === 3 && beat.tupletDenominator === 2;
  beat.tupletNumerator = on ? -1 : 3;
  beat.tupletDenominator = on ? -1 : 2;
  return true;
}

// ── techniques (per note unless noted) ───────────────────────────────────────

export type NoteToggle =
  | "hammer" | "slide" | "slideIn" | "tie" | "vibrato" | "palmMute" | "letRing"
  | "dead" | "ghost" | "staccato" | "accent" | "tap";

export function hasToggle(note: Note | null, t: NoteToggle): boolean {
  if (!note) return false;
  switch (t) {
    case "hammer": return note.isHammerPullOrigin;
    case "slide": return note.slideOutType === model.SlideOutType.Legato || note.slideOutType === model.SlideOutType.Shift;
    case "slideIn": return note.slideInType !== model.SlideInType.None;
    case "tie": return note.isTieDestination;
    case "vibrato": return note.vibrato !== model.VibratoType.None;
    case "palmMute": return note.isPalmMute;
    case "letRing": return note.isLetRing;
    case "dead": return note.isDead;
    case "ghost": return note.isGhost;
    case "staccato": return note.isStaccato;
    case "accent": return note.accentuated !== model.AccentuationType.None;
    case "tap": return note.isLeftHandTapped;
  }
}

/**
 * Toggle a technique on the note under the cursor. Hammer-on/pull-off, slide and tie
 * link to the next note on the same string; alphaTab resolves that target on rebuild.
 */
export function toggleTechnique(score: Score, c: Cursor, t: NoteToggle): boolean {
  const note = getNote(score, c);
  if (!note) return false;
  const on = !hasToggle(note, t);
  switch (t) {
    case "hammer": note.isHammerPullOrigin = on; break;
    case "slide": note.slideOutType = on ? model.SlideOutType.Legato : model.SlideOutType.None; break;
    case "slideIn": note.slideInType = on ? model.SlideInType.IntoFromBelow : model.SlideInType.None; break;
    case "tie": note.isTieDestination = on; break;
    case "vibrato": note.vibrato = on ? model.VibratoType.Slight : model.VibratoType.None; break;
    case "palmMute": note.isPalmMute = on; break;
    case "letRing": note.isLetRing = on; break;
    case "dead": note.isDead = on; break;
    case "ghost": note.isGhost = on; break;
    case "staccato": note.isStaccato = on; break;
    case "accent": note.accentuated = on ? model.AccentuationType.Normal : model.AccentuationType.None; break;
    case "tap": note.isLeftHandTapped = on; break;
  }
  return true;
}

export type HarmonicKind = "none" | "natural" | "artificial" | "pinch";

export function setHarmonic(score: Score, c: Cursor, kind: HarmonicKind): boolean {
  const note = getNote(score, c);
  if (!note) return false;
  const map: Record<HarmonicKind, alphaTab.model.HarmonicType> = {
    none: model.HarmonicType.None,
    natural: model.HarmonicType.Natural,
    artificial: model.HarmonicType.Artificial,
    pinch: model.HarmonicType.Pinch,
  };
  note.harmonicType = map[kind];
  if (kind === "natural") note.harmonicValue = note.fret || 12;
  return true;
}

/** Bend presets in quarter tones: ½ = 2, full = 4, 1½ = 6. "release" bends up then back. */
export type BendPreset = "none" | "half" | "full" | "oneAndHalf" | "release" | "preBend";

function bendPoints(...values: number[]): alphaTab.model.BendPoint[] {
  // Same spacing as Escala's lookup table: points evenly over alphaTab's 0–60 offset range.
  const step = 60 / (values.length - 1);
  return values.map((v, i) => new model.BendPoint(Math.round(i * step), v));
}

export function setBend(score: Score, c: Cursor, preset: BendPreset): boolean {
  const note = getNote(score, c);
  if (!note) return false;
  const points: Record<BendPreset, alphaTab.model.BendPoint[]> = {
    none: [],
    half: bendPoints(0, 2, 2),
    full: bendPoints(0, 4, 4),
    oneAndHalf: bendPoints(0, 6, 6),
    release: bendPoints(0, 4, 4, 0, 0),
    preBend: bendPoints(4, 4, 0),
  };
  note.bendPoints = null;
  note.maxBendPoint = null;
  for (const p of points[preset]) note.addBendPoint(p);
  note.bendType = preset === "none" ? model.BendType.None : model.BendType.Custom;
  return true;
}

export function bendPresetOf(note: Note | null): BendPreset {
  const pts = note?.bendPoints;
  if (!pts?.length) return "none";
  const max = Math.max(...pts.map((p) => p.value));
  if (pts[0].value > 0) return "preBend";
  if (pts[pts.length - 1].value === 0) return "release";
  return max >= 6 ? "oneAndHalf" : max >= 4 ? "full" : "half";
}

// ── beat-level ────────────────────────────────────────────────────────────────

export function setBeatText(score: Score, c: Cursor, text: string): boolean {
  const beat = getBeat(score, c);
  if (!beat) return false;
  beat.text = text.trim() || null;
  return true;
}

export type PickStroke = "none" | "up" | "down";

export function setPickStroke(score: Score, c: Cursor, stroke: PickStroke): boolean {
  const beat = getBeat(score, c);
  if (!beat) return false;
  beat.pickStroke =
    stroke === "up" ? model.PickStroke.Up : stroke === "down" ? model.PickStroke.Down : model.PickStroke.None;
  return true;
}

/**
 * Chord symbol on the beat. `frets` is high → low string (riffbase chord library order,
 * -1 = muted). Notes are only written when the beat is empty, like Escala does.
 */
export function setChord(score: Score, c: Cursor, name: string | null, frets?: readonly number[]): boolean {
  const beat = getBeat(score, c);
  const staff = tabStaff(score.tracks[c.track]);
  if (!beat || !staff) return false;
  if (!name) {
    beat.chordId = null;
    return true;
  }
  const n = staff.tuning.length;
  const chord = new model.Chord();
  chord.name = name;
  chord.strings = frets ? [...frets].slice(0, n) : [];
  chord.showDiagram = Boolean(frets);
  staff.addChord(name, chord);
  beat.chordId = name;
  if (frets && beat.notes.length === 0) {
    beat.isEmpty = false;
    frets.slice(0, n).forEach((fret, i) => {
      if (fret < 0) return;
      const note = new model.Note();
      note.string = n - i;
      note.fret = fret;
      beat.addNote(note);
    });
  }
  return true;
}

// ── structure (JSON tree) ─────────────────────────────────────────────────────

function jsStaves(js: JsMap): JsMap[] {
  return (js.get("tracks") as JsMap[]).flatMap((t) => t.get("staves") as JsMap[]);
}

function jsBeats(js: JsMap, c: Cursor): JsMap[] | null {
  const track = (js.get("tracks") as JsMap[])[c.track];
  const staves = track?.get("staves") as JsMap[] | undefined;
  const score = fromJs(js);
  const staffIdx = score.tracks[c.track]?.staves.findIndex((s) => s.isStringed && !s.isPercussion) ?? -1;
  const staff = staves?.[staffIdx];
  const bar = (staff?.get("bars") as JsMap[] | undefined)?.[c.bar];
  return ((bar?.get("voices") as JsMap[] | undefined)?.[0]?.get("beats") as JsMap[]) ?? null;
}

/** Rest beat (same value as `like`) inserted after the cursor, in this track only. */
export function insertBeatAfter(score: Score, c: Cursor, settings?: alphaTab.Settings): Score {
  const js = toJs(score);
  const beats = jsBeats(js, c);
  if (!beats?.[c.beat]) return score;
  const copy = freshClone(beats[c.beat]);
  copy.set("notes", []);
  copy.set("isempty", false);
  copy.delete("chordid");
  copy.delete("text");
  beats.splice(c.beat + 1, 0, copy);
  return fromJs(js, settings);
}

/** Remove the beat; the last beat of a bar is cleared to a rest instead. */
export function deleteBeat(score: Score, c: Cursor, settings?: alphaTab.Settings): Score {
  const js = toJs(score);
  const beats = jsBeats(js, c);
  if (!beats?.[c.beat]) return score;
  if (beats.length > 1) beats.splice(c.beat, 1);
  else beats[0].set("notes", []);
  return fromJs(js, settings);
}

/** Empty bar after `bar` in every track: rests filling the time signature. */
export function insertBarAfter(score: Score, bar: number, settings?: alphaTab.Settings): Score {
  const js = toJs(score);
  const masterBars = js.get("masterbars") as JsMap[];
  const src = masterBars[bar];
  if (!src) return score;
  const mb = freshClone(src);
  mb.set("isrepeatstart", false);
  mb.set("repeatcount", 0);
  mb.set("alternateendings", 0);
  mb.delete("section");
  mb.set("tempoautomations", []);
  masterBars.splice(bar + 1, 0, mb);
  const num = Number(src.get("timesignaturenumerator") ?? 4);
  const den = Number(src.get("timesignaturedenominator") ?? 4);
  for (const staff of jsStaves(js)) {
    const bars = staff.get("bars") as JsMap[];
    const nb = freshClone(bars[bar]);
    const voices = (nb.get("voices") as JsMap[]).slice(0, 1);
    const beat = freshClone((voices[0].get("beats") as JsMap[])[0]);
    beat.set("notes", []);
    beat.set("isempty", false);
    beat.set("duration", den);
    beat.set("dots", 0);
    beat.set("tupletnumerator", -1);
    beat.set("tupletdenominator", -1);
    beat.delete("chordid");
    beat.delete("text");
    voices[0].set("beats", Array.from({ length: Math.max(1, num) }, () => freshClone(beat)));
    nb.set("voices", voices);
    bars.splice(bar + 1, 0, nb);
  }
  return fromJs(js, settings);
}

export function duplicateBar(score: Score, bar: number, settings?: alphaTab.Settings): Score {
  const js = toJs(score);
  const masterBars = js.get("masterbars") as JsMap[];
  if (!masterBars[bar]) return score;
  const mb = freshClone(masterBars[bar]);
  mb.delete("section");
  masterBars.splice(bar + 1, 0, mb);
  for (const staff of jsStaves(js)) {
    const bars = staff.get("bars") as JsMap[];
    bars.splice(bar + 1, 0, freshClone(bars[bar]));
  }
  return fromJs(js, settings);
}

/** Delete a bar from every track (the last remaining bar is kept). */
export function deleteBar(score: Score, bar: number, settings?: alphaTab.Settings): Score {
  const js = toJs(score);
  const masterBars = js.get("masterbars") as JsMap[];
  if (masterBars.length <= 1 || !masterBars[bar]) return score;
  masterBars.splice(bar, 1);
  for (const staff of jsStaves(js)) (staff.get("bars") as JsMap[]).splice(bar, 1);
  return fromJs(js, settings);
}

// ── master bar (all tracks) ───────────────────────────────────────────────────

export function setTimeSignature(score: Score, bar: number, num: number, den: number): boolean {
  const mb = score.masterBars[bar];
  if (!mb || num < 1 || num > 32 || ![1, 2, 4, 8, 16, 32].includes(den)) return false;
  mb.timeSignatureNumerator = num;
  mb.timeSignatureDenominator = den;
  mb.timeSignatureCommon = false;
  return true;
}

/** Key signature as number of sharps (+) / flats (−), applied to this bar in every staff. */
export function setKeySignature(score: Score, bar: number, accidentals: number): boolean {
  const k = Math.max(-7, Math.min(7, Math.round(accidentals)));
  let changed = false;
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      const b = staff.bars[bar];
      if (b) {
        b.keySignature = k as alphaTab.model.KeySignature;
        changed = true;
      }
    }
  }
  return changed;
}

/** Tempo change at the start of `bar` (bar 0's automation is the score tempo). */
export function setTempo(score: Score, bar: number, bpm: number): boolean {
  const mb = score.masterBars[bar];
  if (!mb) return false;
  const value = Math.max(20, Math.min(400, Math.round(bpm)));
  const existing = mb.tempoAutomations.find((a) => a.ratioPosition === 0);
  if (existing) existing.value = value;
  else mb.tempoAutomations.push(model.Automation.buildTempoAutomation(false, 0, value, 0));
  return true;
}

export function toggleRepeatStart(score: Score, bar: number): boolean {
  const mb = score.masterBars[bar];
  if (!mb) return false;
  mb.isRepeatStart = !mb.isRepeatStart;
  return true;
}

/** Repeat close on this bar: 0 = none, n = play n times in total. */
export function setRepeatCount(score: Score, bar: number, count: number): boolean {
  const mb = score.masterBars[bar];
  if (!mb) return false;
  mb.repeatCount = Math.max(0, Math.min(16, Math.round(count)));
  return true;
}

/** Rehearsal section marker ("Intro", "Chorus"…) shown above the bar; empty removes it. */
export function setSection(score: Score, bar: number, text: string): boolean {
  const mb = score.masterBars[bar];
  if (!mb) return false;
  const label = text.trim().slice(0, 60);
  if (!label) {
    mb.section = null;
    return true;
  }
  const section = new model.Section();
  section.text = label;
  section.marker = "";
  mb.section = section;
  return true;
}

/** Sections as 1-based bar ranges, for rehearsal loops. */
export function listSections(score: Score): Array<{ label: string; startMeasure: number; endMeasure: number }> {
  const marks = score.masterBars
    .map((mb, i) => ({ i, text: mb.section?.text?.trim() || "" }))
    .filter((m) => m.text);
  return marks.map((m, k) => ({
    label: m.text,
    startMeasure: m.i + 1,
    endMeasure: (marks[k + 1]?.i ?? score.masterBars.length) ,
  }));
}

// ── tracks ────────────────────────────────────────────────────────────────────

export interface TuningPreset {
  id: string;
  /** MIDI note per string, highest string first (alphaTab order). */
  midi: number[];
  kind: "guitar" | "bass";
}

export const TUNING_PRESETS: TuningPreset[] = [
  { id: "Standard", midi: [64, 59, 55, 50, 45, 40], kind: "guitar" },
  { id: "Drop D", midi: [64, 59, 55, 50, 45, 38], kind: "guitar" },
  { id: "Eb", midi: [63, 58, 54, 49, 44, 39], kind: "guitar" },
  { id: "D", midi: [62, 57, 53, 48, 43, 38], kind: "guitar" },
  { id: "Drop C", midi: [62, 57, 53, 48, 43, 36], kind: "guitar" },
  { id: "DADGAD", midi: [62, 57, 55, 50, 45, 38], kind: "guitar" },
  { id: "Open G", midi: [62, 59, 55, 50, 43, 38], kind: "guitar" },
  { id: "Open D", midi: [62, 57, 54, 50, 45, 38], kind: "guitar" },
  { id: "7-string", midi: [64, 59, 55, 50, 45, 40, 35], kind: "guitar" },
  { id: "Bass", midi: [43, 38, 33, 28], kind: "bass" },
  { id: "Bass Drop D", midi: [43, 38, 33, 26], kind: "bass" },
  { id: "Bass 5", midi: [43, 38, 33, 28, 23], kind: "bass" },
];

/** General MIDI programs offered for stringed tracks. */
export const PROGRAMS: Array<{ program: number; id: string }> = [
  { program: 24, id: "Nylon" },
  { program: 25, id: "Steel" },
  { program: 26, id: "Jazz" },
  { program: 27, id: "Clean" },
  { program: 28, id: "Muted" },
  { program: 29, id: "Overdrive" },
  { program: 30, id: "Distortion" },
  { program: 33, id: "Bass (finger)" },
  { program: 34, id: "Bass (pick)" },
  { program: 35, id: "Fretless" },
];

export function tuningPresetOf(staff: Staff | null): string {
  const t = staff?.tuning.join(",");
  return TUNING_PRESETS.find((p) => p.midi.join(",") === t)?.id ?? "";
}

/** Change tuning (and string count). Notes on strings that no longer exist are dropped. */
export function setTuning(score: Score, track: number, midi: number[]): boolean {
  const staff = tabStaff(score.tracks[track]);
  if (!staff || !midi.length || midi.length > 10) return false;
  staff.stringTuning = new model.Tuning("", [...midi], false);
  for (const bar of staff.bars) {
    for (const voice of bar.voices) {
      for (const beat of voice.beats) {
        for (const n of [...beat.notes]) if (n.string > midi.length) beat.removeNote(n);
      }
    }
  }
  return true;
}

export function setCapo(score: Score, track: number, capo: number): boolean {
  const staff = tabStaff(score.tracks[track]);
  if (!staff) return false;
  staff.capo = Math.max(0, Math.min(24, Math.round(capo)));
  return true;
}

export function setTrackName(score: Score, track: number, name: string): boolean {
  const tr = score.tracks[track];
  const clean = name.trim().slice(0, 60);
  if (!tr || !clean) return false;
  tr.name = clean;
  tr.shortName = clean.slice(0, 10);
  return true;
}

export function setProgram(score: Score, track: number, program: number): boolean {
  const tr = score.tracks[track];
  if (!tr) return false;
  tr.playbackInfo.program = Math.max(0, Math.min(127, Math.round(program)));
  return true;
}

/** Next MIDI channel pair not used by other tracks (channel 9 is percussion). */
function freeChannels(score: Score): [number, number] {
  const used = new Set(score.tracks.flatMap((t) => [t.playbackInfo.primaryChannel, t.playbackInfo.secondaryChannel]));
  const free = Array.from({ length: 16 }, (_, i) => i).filter((ch) => ch !== 9 && !used.has(ch));
  return [free[0] ?? 0, free[1] ?? free[0] ?? 1];
}

/** New stringed track with one rest bar per existing bar. */
export function addTrack(
  score: Score,
  opts: { name: string; tuning: number[]; program: number },
  settings?: alphaTab.Settings,
): Score {
  const track = new model.Track();
  track.name = opts.name.trim().slice(0, 60) || "Track";
  track.shortName = track.name.slice(0, 10);
  const [primary, secondary] = freeChannels(score);
  track.playbackInfo.program = opts.program;
  track.playbackInfo.primaryChannel = primary;
  track.playbackInfo.secondaryChannel = secondary;
  track.ensureStaveCount(1);
  const staff = track.staves[0];
  staff.stringTuning = new model.Tuning("", [...opts.tuning], false);
  staff.showTablature = true;
  staff.showStandardNotation = true;
  for (const mb of score.masterBars) {
    const bar = new model.Bar();
    const voice = new model.Voice();
    const beat = new model.Beat();
    beat.duration = model.Duration.Whole;
    beat.isEmpty = false;
    // Fill with rests matching the time signature so the bar is editable slot by slot.
    const n = Math.max(1, mb.timeSignatureNumerator);
    beat.duration = mb.timeSignatureDenominator as alphaTab.model.Duration;
    voice.addBeat(beat);
    for (let i = 1; i < n; i++) {
      const b = new model.Beat();
      b.duration = beat.duration;
      b.isEmpty = false;
      voice.addBeat(b);
    }
    bar.addVoice(voice);
    staff.addBar(bar);
  }
  score.addTrack(track);
  return rebuild(score, settings);
}

export function removeTrack(score: Score, track: number, settings?: alphaTab.Settings): Score {
  if (score.tracks.length <= 1 || !score.tracks[track]) return score;
  const js = toJs(score);
  (js.get("tracks") as JsMap[]).splice(track, 1);
  return fromJs(js, settings);
}

// ── new documents ─────────────────────────────────────────────────────────────

/** Blank one-track score: `bars` empty bars of 4/4 at `tempo`. */
export function blankScore(
  opts: { title?: string; tempo?: number; bars?: number; tuning?: number[]; trackName?: string; program?: number } = {},
  settings?: alphaTab.Settings,
): Score {
  const tuning = opts.tuning ?? TUNING_PRESETS[0].midi;
  const strings = tuning.map((m) => midiToTexPitch(m)).join(" ");
  const rest = Array.from({ length: Math.max(1, opts.bars ?? 4) }, () => "r r r r").join(" | ");
  const title = (opts.title || "").replace(/"/g, "'");
  const name = (opts.trackName || "Guitar").replace(/"/g, "'");
  const tex = `\\title "${title}" \\tempo ${Math.round(opts.tempo ?? 120)} . \\track "${name}" \\tuning ${strings} \\instrument ${opts.program ?? 25} . :4 ${rest} |`;
  return alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings ?? new alphaTab.Settings());
}

const PITCH_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** MIDI 64 → "E4" (alphaTex scientific pitch, octave -1 offset). */
export function midiToTexPitch(midi: number): string {
  return `${PITCH_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/** String label for the tuning column: "E", "A", "D#"… */
export function midiToName(midi: number): string {
  return PITCH_NAMES[((midi % 12) + 12) % 12];
}

// ── clipboard / misc ──────────────────────────────────────────────────────────

/** Copy of one bar's voices (this track only), for pasting over another bar. */
export function copyBar(score: Score, c: Cursor): unknown[] | null {
  const js = toJs(score);
  const track = (js.get("tracks") as JsMap[])[c.track];
  const staffIdx = score.tracks[c.track]?.staves.findIndex((s) => s.isStringed && !s.isPercussion) ?? -1;
  const bar = ((track?.get("staves") as JsMap[] | undefined)?.[staffIdx]?.get("bars") as JsMap[] | undefined)?.[c.bar];
  return bar ? structuredClone(bar.get("voices") as unknown[]) : null;
}

export function pasteBar(score: Score, c: Cursor, voices: unknown[], settings?: alphaTab.Settings): Score {
  const js = toJs(score);
  const track = (js.get("tracks") as JsMap[])[c.track];
  const staffIdx = score.tracks[c.track]?.staves.findIndex((s) => s.isStringed && !s.isPercussion) ?? -1;
  const bar = ((track?.get("staves") as JsMap[] | undefined)?.[staffIdx]?.get("bars") as JsMap[] | undefined)?.[c.bar];
  if (!bar) return score;
  bar.set("voices", freshClone(voices));
  return fromJs(js, settings);
}

/** Approximate length in seconds (written tempo changes, no repeats). */
export function estimateDurationSeconds(score: Score): number {
  let tempo = score.tempo || 120;
  let seconds = 0;
  for (const mb of score.masterBars) {
    const change = mb.tempoAutomations.find((a) => a.ratioPosition === 0);
    if (change) tempo = change.value || tempo;
    seconds += (mb.calculateDuration() / 960) * (60 / tempo);
  }
  return Math.round(seconds);
}
