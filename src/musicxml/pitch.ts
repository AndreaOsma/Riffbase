/**
 * Pure conversions between pitch notation and MIDI.
 *
 * No DOM or OSMD dependencies — easy to unit-test in isolation.
 */

export type PitchName = {
  step: string;
  alter: number;
  octave: number;
};

const STEP_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const SEMITONE_TO_STEP: ReadonlyArray<{ step: string; alter: number }> = [
  { step: "C", alter: 0 },
  { step: "C", alter: 1 },
  { step: "D", alter: 0 },
  { step: "D", alter: 1 },
  { step: "E", alter: 0 },
  { step: "F", alter: 0 },
  { step: "F", alter: 1 },
  { step: "G", alter: 0 },
  { step: "G", alter: 1 },
  { step: "A", alter: 0 },
  { step: "A", alter: 1 },
  { step: "B", alter: 0 },
];

/**
 * Converts MusicXML `step` + `alter` + `octave` to a MIDI note number.
 * Example: `pitchToMidi("C", 0, 4) === 60`.
 */
export function pitchToMidi(step: string, alter: number, octave: number): number {
  const base = STEP_TO_SEMITONE[(step || "C").toUpperCase()] ?? 0;
  return (octave + 1) * 12 + base + alter;
}

/**
 * Converts a MIDI number to MusicXML `step` + `alter` + `octave`.
 * Clamps to audible range [12, 119] to avoid wild octaves.
 */
export function midiToPitch(midi: number): PitchName {
  const safe = Math.max(12, Math.min(119, Math.round(midi)));
  const octave = Math.floor(safe / 12) - 1;
  const pc = ((safe % 12) + 12) % 12;
  const rev = SEMITONE_TO_STEP[pc];
  return { step: rev.step, alter: rev.alter, octave };
}

/**
 * Frequency in Hz for a MIDI note (A4 = MIDI 69 = 440 Hz).
 */
export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Serializes a MIDI note as a MusicXML `<pitch>…</pitch>` fragment.
 */
export function midiToPitchXml(midi: number): string {
  const p = midiToPitch(midi);
  const alterXml = p.alter ? `<alter>${p.alter}</alter>` : "";
  return `<pitch><step>${p.step}</step>${alterXml}<octave>${p.octave}</octave></pitch>`;
}
