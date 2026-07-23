/**
 * Build / extend tab-canvas JSON from measure-aligned lyrics (structure + [Chord] markers).
 */

import type { TabBeat, TabData, TabDur, TabMeasure } from "../osmd/tab-data";
import { getActiveTrack, normalizeTabData, stringCountForInstrument } from "../osmd/tab-data";
import type { TabEditorCanvas } from "../osmd/TabEditorCanvas";
import type { TabInstrument } from "../musicxml/tabs";
import { applyVoicingToBeat, resolveChordVoicing } from "./chord-apply-canvas";
import { parseLyricsDocument, type LyricsDocumentV2 } from "./lyrics-timeline";

function emptyBeat(dur: TabDur, nStr: number): TabBeat {
  return { dur, notes: Array(nStr).fill(null), rest: true };
}

function emptyMeasure(nStr: number, beats = 4): TabMeasure {
  return { beats: Array.from({ length: beats }, () => emptyBeat("q", nStr)) };
}

export function chordsInLyricLine(line: string): string[] {
  const out: string[] = [];
  const re = /\[([^\]]+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const c = m[1].trim();
    if (c) out.push(c);
  }
  return out;
}

export function requiredMeasureCountFromLyrics(doc: LyricsDocumentV2): number {
  const lastContent = doc.measures.reduce((m, line, i) => (String(line).trim() ? i + 1 : m), 0);
  const fromSections = doc.sections.reduce((m, s) => {
    const start = Math.max(1, Number(s.startMeasure ?? 1));
    const count = Math.max(1, Number(s.measureCount ?? 4));
    return Math.max(m, start + count - 1);
  }, 0);
  const sectionText = doc.sections.some((s) => String(s.text || "").trim());
  if (!lastContent && !fromSections && !sectionText) return 0;
  return Math.max(1, lastContent, fromSections);
}

function lyricsHasContent(doc: LyricsDocumentV2): boolean {
  return requiredMeasureCountFromLyrics(doc) > 0;
}

function isTabDataBlank(tr: { measures: TabMeasure[] }): boolean {
  for (const m of tr.measures) {
    for (const b of m.beats) {
      if (b.chord?.trim()) return false;
      if (!b.rest && b.notes?.some((n) => n !== null && n !== undefined)) return false;
    }
  }
  return true;
}

function beatIsEmpty(b: TabBeat): boolean {
  if (b.chord?.trim()) return false;
  return b.rest || !b.notes?.some((n) => n !== null && n !== undefined);
}

function fillMeasureFromLyricLine(
  measure: TabMeasure,
  line: string,
  nStr: number,
  inst: TabInstrument,
): void {
  const chords = chordsInLyricLine(line);
  for (const beat of measure.beats) {
    beat.rest = true;
    beat.notes = Array(nStr).fill(null);
    beat.chord = undefined;
  }
  if (inst === "drums") return;

  for (let i = 0; i < chords.length && i < measure.beats.length; i += 1) {
    const beat = measure.beats[i];
    beat.rest = false;
    const voicing = resolveChordVoicing(chords[i], inst);
    if (voicing) {
      applyVoicingToBeat(beat, nStr, voicing.frets);
      beat.chord = voicing.name;
    } else {
      beat.chord = chords[i];
    }
  }
}

/** Align tab-canvas document structure and chord voicings with lyrics. */
export function tabDataAlignedToLyrics(
  existing: TabData,
  lyricsRaw: string,
  instrument: TabInstrument,
  opts?: { beatsPerMeasure?: number },
): { data: TabData; changed: boolean } {
  const doc = parseLyricsDocument(lyricsRaw);
  if (!lyricsHasContent(doc)) return { data: existing, changed: false };

  const need = requiredMeasureCountFromLyrics(doc);
  const norm = normalizeTabData(existing);
  const tr = getActiveTrack(norm);
  tr.instrument = instrument;
  const nStr = stringCountForInstrument(instrument);
  const beatsPerMeasure = opts?.beatsPerMeasure ?? 4;
  const blank = isTabDataBlank(tr);

  if (blank) {
    const measures: TabMeasure[] = [];
    for (let mi = 0; mi < need; mi += 1) {
      const m = emptyMeasure(nStr, beatsPerMeasure);
      fillMeasureFromLyricLine(m, doc.measures[mi] ?? "", nStr, instrument);
      measures.push(m);
    }
    tr.measures = measures;
    return { data: norm, changed: true };
  }

  let changed = false;

  for (let mi = 0; mi < Math.min(tr.measures.length, need); mi += 1) {
    const line = doc.measures[mi] ?? "";
    if (!chordsInLyricLine(line).length) continue;
    const m = tr.measures[mi];
    if (m.beats.every(beatIsEmpty)) {
      fillMeasureFromLyricLine(m, line, nStr, instrument);
      changed = true;
    }
  }

  for (let mi = tr.measures.length; mi < need; mi += 1) {
    const m = emptyMeasure(nStr, beatsPerMeasure);
    fillMeasureFromLyricLine(m, doc.measures[mi] ?? "", nStr, instrument);
    tr.measures.push(m);
    changed = true;
  }

  return { data: norm, changed };
}

export type ApplyTabFromLyricsOpts = {
  tabEditor: HTMLTextAreaElement;
  lyricsRaw: string;
  instrument: TabInstrument;
  tabCanvas?: TabEditorCanvas | null;
};

/** Push lyrics-aligned tab JSON into the editor + canvas. Returns true if content changed. */
export function applyTabFromSongLyrics(opts: ApplyTabFromLyricsOpts): boolean {
  const raw = opts.tabEditor.value.trim();
  if (raw && !raw.startsWith("{")) return false;

  let existing: TabData;
  if (raw.startsWith("{")) {
    try {
      existing = normalizeTabData(JSON.parse(raw) as TabData);
    } catch {
      existing = normalizeTabData({
        format: "tab-canvas-v1",
        instrument: opts.instrument,
        measures: [emptyMeasure(stringCountForInstrument(opts.instrument))],
      });
    }
  } else {
    existing = normalizeTabData({
      format: "tab-canvas-v1",
      instrument: opts.instrument,
      measures: [emptyMeasure(stringCountForInstrument(opts.instrument))],
    });
  }

  const { data, changed } = tabDataAlignedToLyrics(existing, opts.lyricsRaw, opts.instrument);
  if (!changed) return false;

  const nextJson = JSON.stringify(data);
  if (opts.tabEditor.value.trim() === nextJson) return false;

  opts.tabEditor.value = nextJson;
  opts.tabCanvas?.setInstrument(opts.instrument);
  opts.tabCanvas?.loadFromTextarea();
  return true;
}
