/**
 * Convert the previous editor's format (tab-canvas-v1 JSON, or legacy ASCII lanes)
 * into an alphaTab Score — keeping tuning, string count, time signatures, durations,
 * techniques and chord names, which the old AlphaTex bridge dropped.
 */

import * as alphaTab from "@coderline/alphatab";
import {
  alphaTexDurationToken,
  alphaTexFxFromEffects,
  normalizeTabData,
  type TabData,
  type TabEffect,
  type TabTrack,
} from "../../../osmd/tab-data";
import { importAscii, isTabCanvasJson } from "../../../osmd/TabEditorCanvas";
import { midiToTexPitch, TUNING_PRESETS } from "./score-ops";

/** Instruments the TAB editor handles (stringed). */
const STRINGED: Record<string, { tuning: number[]; program: number }> = {
  guitar: { tuning: TUNING_PRESETS[0].midi, program: 25 },
  guitar7: { tuning: TUNING_PRESETS.find((p) => p.id === "7-string")!.midi, program: 30 },
  bass: { tuning: TUNING_PRESETS.find((p) => p.id === "Bass")!.midi, program: 33 },
  bass5: { tuning: TUNING_PRESETS.find((p) => p.id === "Bass 5")!.midi, program: 33 },
};

export function isStringedInstrument(instrument: string | null | undefined): boolean {
  return Boolean(STRINGED[String(instrument || "").toLowerCase()]);
}

export function defaultTuningFor(instrument: string | null | undefined): { tuning: number[]; program: number } {
  return STRINGED[String(instrument || "").toLowerCase()] ?? STRINGED.guitar;
}

const q = (s: string) => s.replace(/["\\]/g, "'");

function trackTex(track: TabTrack, first: boolean): string {
  const inst = STRINGED[track.instrument] ?? STRINGED.guitar;
  const n = inst.tuning.length;
  const parts: string[] = [
    `\\track "${q(track.name || "Track")}"`,
    `\\tuning ${inst.tuning.map(midiToTexPitch).join(" ")}`,
    `\\instrument ${inst.program}`,
    ".",
  ];
  let lastTs = "";
  const bars = track.measures.map((m, mi) => {
    const tokens: string[] = [];
    // Time signatures live on master bars shared by all tracks: only the first track sets them.
    const ts = first && m.ts ? `${m.ts[0]} ${m.ts[1]}` : "";
    if (ts && ts !== lastTs && !(mi === 0 && ts === "4 4")) {
      tokens.push(`\\ts ${ts}`);
      lastTs = ts;
    }
    for (const beat of m.beats) {
      const dur = `:${alphaTexDurationToken(beat.dur)}`;
      const beatFx: string[] = [];
      if (beat.dotted) beatFx.push("d");
      if (beat.chord?.trim()) beatFx.push(`ch "${q(beat.chord.trim())}"`);
      const fxSuffix = beatFx.length ? `{${beatFx.join(" ")}}` : "";
      const notes: string[] = [];
      if (!beat.rest) {
        beat.notes.slice(0, n).forEach((fret, i) => {
          if (fret === null || fret === undefined) return;
          // Legacy "b(n)" = n semitones; alphaTex bends are points in quarter tones.
          const fx = alphaTexFxFromEffects(((beat.effects?.[i] ?? []) as TabEffect[]) || []).map((f) => {
            const m = /^b\((\d+)\)$/.exec(f);
            return m ? `b (0 ${Number(m[1]) * 2} ${Number(m[1]) * 2})` : f;
          });
          if (beat.beatEffects?.includes("pm")) fx.push("pm");
          const body = fret === -1 ? "x" : String(fret);
          notes.push(`${body}.${i + 1}${fx.length ? `{${fx.join(" ")}}` : ""}`);
        });
      }
      const content = notes.length === 0 ? "r" : notes.length === 1 ? notes[0] : `(${notes.join(" ")})`;
      tokens.push(`${dur} ${content}${fxSuffix}`);
    }
    return tokens.join(" ");
  });
  return `${parts.join(" ")} ${bars.join(" | ")} |`;
}

/** tab-canvas-v1 → AlphaTex (multi-track). Exported for tests. */
export function tabDataToAlphaTex(data: TabData, opts: { title?: string; tempo?: number } = {}): string {
  const norm = normalizeTabData(data);
  const tracks = (norm.tracks ?? []).filter((tr) => isStringedInstrument(tr.instrument));
  const header = `\\title "${q(opts.title || "")}" \\tempo ${Math.round(opts.tempo || 120)} .`;
  return `${header} ${tracks.map((tr, i) => trackTex(tr, i === 0)).join(" ")}`;
}

/** tab-canvas-v1 JSON regardless of whitespace / key order (isTabCanvasJson is prefix-only). */
function parseCanvasJson(raw: string): TabData | null {
  if (isTabCanvasJson(raw) || raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as TabData;
      return parsed?.format === "tab-canvas-v1" ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Legacy `tab_text` → Score, or null when there is nothing stringed to migrate
 * (empty text, or only keyboard / drum / vocal lanes).
 */
export function migrateLegacyTab(
  tabText: string,
  instrument: string,
  opts: { title?: string; tempo?: number } = {},
  settings = new alphaTab.Settings(),
): alphaTab.model.Score | null {
  const raw = (tabText || "").trim();
  if (!raw) return null;
  let data: TabData;
  const json = parseCanvasJson(raw);
  if (json) {
    data = normalizeTabData(json);
  } else if (raw.startsWith("{")) {
    return null;
  } else {
    if (!isStringedInstrument(instrument)) return null;
    const n = defaultTuningFor(instrument).tuning.length;
    data = normalizeTabData({ ...importAscii(raw, n), instrument });
    for (const tr of data.tracks ?? []) tr.instrument = instrument;
  }
  if (!(data.tracks ?? []).some((tr) => isStringedInstrument(tr.instrument))) return null;
  const hasNotes = (data.tracks ?? []).some((tr) =>
    tr.measures.some((m) => m.beats.some((b) => !b.rest && b.notes.some((n) => n !== null && n !== undefined))));
  if (!hasNotes) return null;
  return alphaTab.importer.ScoreLoader.loadAlphaTex(tabDataToAlphaTex(data, opts), settings);
}
