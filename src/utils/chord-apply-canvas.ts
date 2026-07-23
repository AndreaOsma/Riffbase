/**
 * Apply chord voicings to tab-canvas beats (guitar library + bass ASCII shapes).
 */

import type { TabBeat } from "../osmd/tab-data";
import type { TabInstrument } from "../musicxml/tabs";
import { getChord } from "./chord-library";
import { chordShapeForInstrument } from "./tab-matrix";

export type ChordVoicing = {
  name: string;
  frets: readonly number[];
};

export function buildChordName(root: string, quality: string): string {
  return `${root}${quality || ""}`;
}

/** Resolve a chord label to fret values for the active instrument. */
export function resolveChordVoicing(
  chordName: string,
  instrument: TabInstrument,
): ChordVoicing | null {
  const trimmed = chordName.trim();
  if (!trimmed || instrument === "drums") return null;

  if (instrument !== "bass" && instrument !== "drums") {
    const shape = getChord(trimmed);
    if (shape) return { name: shape.name, frets: shape.frets };
  }

  const ascii = chordShapeForInstrument(instrument === "bass" ? "bass" : "guitar", trimmed);
  if (!ascii) return null;
  const frets = ascii.map((tok) => {
    if (tok === "-" || tok === "x") return -1;
    const n = parseInt(tok, 10);
    return Number.isFinite(n) ? n : -1;
  });
  return { name: trimmed, frets };
}

export function applyVoicingToBeat(beat: TabBeat, nStr: number, frets: readonly number[]): void {
  beat.rest = false;
  for (let s = 0; s < nStr; s++) {
    const v = frets[s];
    if (v === undefined || v === null) {
      beat.notes[s] = null;
      continue;
    }
    if (v < 0) {
      beat.notes[s] = -1;
      continue;
    }
    beat.notes[s] = v;
  }
}

const GUITAR_QUICK = [
  "C", "Cm", "C7", "D", "Dm", "D7", "E", "Em", "E7", "F", "Fm", "G", "Gm", "G7",
  "A", "Am", "A7", "B", "Bm", "Bb", "Fmaj7", "Am7", "Em7", "Dsus2", "Asus4",
] as const;

const BASS_QUICK = [
  "C", "Cm", "D", "Dm", "E", "Em", "F", "Fm", "G", "Gm", "A", "Am", "B", "Bm",
] as const;

/** Chord names shown in the canvas sidebar palette. */
export function listSidebarChordNames(
  instrument: TabInstrument,
  options?: { root?: string; quality?: string; query?: string },
): string[] {
  if (instrument === "drums") return [];
  const base = instrument === "bass" ? [...BASS_QUICK] : [...GUITAR_QUICK];
  const root = (options?.root || "").trim();
  const quality = options?.quality ?? "";
  const q = (options?.query || "").trim().toLowerCase();

  let names = base.filter((name) => resolveChordVoicing(name, instrument));

  if (root) {
    const built = buildChordName(root, quality);
    if (resolveChordVoicing(built, instrument) && !names.includes(built)) {
      names = [built, ...names];
    }
    names = names.filter(
      (name) =>
        name === built ||
        name.startsWith(root) ||
        name.startsWith(`${root}#`) ||
        name.startsWith(`${root}b`),
    );
  }

  if (q) {
    names = names.filter((name) => name.toLowerCase().includes(q));
    if (names.length < 8) {
      const extra = GUITAR_QUICK.filter(
        (name) => name.toLowerCase().includes(q) && resolveChordVoicing(name, instrument),
      );
      for (const name of extra) {
        if (!names.includes(name)) names.push(name);
      }
    }
  }

  return names.slice(0, 28);
}
