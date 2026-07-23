/**
 * Music helpers: transpose key labels, chord line transforms, tuning strings.
 */

const NOTES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const NOTES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

const NOTE_INDEX: Record<string, number> = {
  C: 0,
  "B#": 0,
  "C#": 1,
  Db: 1,
  D: 2,
  "D#": 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  F: 5,
  "E#": 5,
  "F#": 6,
  Gb: 6,
  G: 7,
  "G#": 8,
  Ab: 8,
  A: 9,
  "A#": 10,
  Bb: 10,
  B: 11,
  Cb: 11
};

function pickUseFlats(input: string): boolean {
  return /b/.test(input) && !/#/.test(input);
}

function transposeNote(note: string, semitones: number, forceFlats?: boolean): string {
  const idx = NOTE_INDEX[note];
  if (!Number.isFinite(idx)) return note;
  const next = (idx + semitones + 1200) % 12;
  const useFlats = forceFlats ?? pickUseFlats(note);
  return (useFlats ? NOTES_FLAT : NOTES_SHARP)[next];
}

export function transposeKeyLabel(keyLabel: string, semitones: number): string {
  const trimmed = String(keyLabel || "").trim();
  if (!trimmed || semitones === 0) return trimmed;
  return trimmed
    .split("/")
    .map((part) => part.replace(/^([A-G](?:#|b)?)/, (_m, root) => transposeNote(root, semitones)))
    .join("/");
}

function transposeChordCore(core: string, semitones: number): string {
  if (semitones === 0) return core;
  const m = core.match(/^([A-G](?:#|b)?)(.*)$/);
  if (!m) return core;
  const root = m[1];
  let suffix = m[2] || "";
  suffix = suffix.replace(/\/([A-G](?:#|b)?)/g, (_mm, bass) => `/${transposeNote(bass, semitones, pickUseFlats(root))}`);
  return `${transposeNote(root, semitones)}${suffix}`;
}

function looksLikeChord(core: string): boolean {
  return /^([A-G](?:#|b)?)(?:(?:m|maj|min|sus|dim|aug|add|M)?[0-9]*(?:\([^)]*\))?(?:\/([A-G](?:#|b)?))?)?$/.test(core);
}

function transposeInlineToken(token: string, semitones: number): string {
  if (semitones === 0) return token;
  const m = token.match(/^([\[\(\{'"`]*)(.*?)([\]\)\}',.!?:;"`]*)$/);
  if (!m) return token;
  const prefix = m[1] || "";
  const core = m[2] || "";
  const suffix = m[3] || "";
  if (!core || !looksLikeChord(core)) return token;
  return `${prefix}${transposeChordCore(core, semitones)}${suffix}`;
}

export function transposeTextChords(text: string, semitones: number): string {
  if (!text || semitones === 0) return text || "";
  return String(text)
    .split(/(\s+)/)
    .map((part) => (/\s+/.test(part) ? part : transposeInlineToken(part, semitones)))
    .join("");
}

export type ChordFingering = {
  strings: (number | 'x')[]; // 0-based frets for E,A,D,G,B,e
  fingers?: number[];
};

const CHORD_DICT: Record<string, ChordFingering> = {
  "C": { strings: ['x', 3, 2, 0, 1, 0] },
  "D": { strings: ['x', 'x', 0, 2, 3, 2] },
  "E": { strings: [0, 2, 2, 1, 0, 0] },
  "G": { strings: [3, 2, 0, 0, 0, 3] },
  "A": { strings: ['x', 0, 2, 2, 2, 0] },
  "Am": { strings: ['x', 0, 2, 2, 1, 0] },
  "Dm": { strings: ['x', 'x', 0, 2, 3, 1] },
  "Em": { strings: [0, 2, 2, 0, 0, 0] },
  "Bm": { strings: ['x', 2, 4, 4, 3, 2] },
  "F": { strings: [1, 3, 3, 2, 1, 1] },
};

export function getChordFingering(chord: string): ChordFingering | null {
  const clean = chord.replace(/[\[\]\(\)]/g, "").trim();
  return CHORD_DICT[clean] || null;
}
