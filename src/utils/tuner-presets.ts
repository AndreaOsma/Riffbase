/** Guitar / bass tuning presets for instrument mode. */

export type TunerInstrument = "guitar" | "bass";

export interface TuningString {
  /** Display label e.g. E, A, D */
  note: string;
  /** Scientific pitch class + octave e.g. E2 */
  label: string;
  /** MIDI note number (12-TET, A4 = 69) */
  midi: number;
}

export interface TuningPreset {
  id: string;
  instrument: TunerInstrument;
  /** i18n catalog key */
  labelKey: string;
  strings: TuningString[];
}

const S = (note: string, midi: number): TuningString => ({
  note,
  label: `${note}${midiToOctaveLabel(midi)}`,
  midi,
});

function midiToOctaveLabel(midi: number): string {
  return String(Math.floor(midi / 12) - 1);
}

export const GUITAR_TUNING_PRESETS: TuningPreset[] = [
  {
    id: "gtr-standard",
    instrument: "guitar",
    labelKey: "tunerPresetGtrStandard",
    strings: [S("E", 40), S("A", 45), S("D", 50), S("G", 55), S("B", 59), S("E", 64)],
  },
  {
    id: "gtr-drop-d",
    instrument: "guitar",
    labelKey: "tunerPresetGtrDropD",
    strings: [S("D", 38), S("A", 45), S("D", 50), S("G", 55), S("B", 59), S("E", 64)],
  },
  {
    id: "gtr-dadgad",
    instrument: "guitar",
    labelKey: "tunerPresetGtrDadgad",
    strings: [S("D", 38), S("A", 45), S("D", 50), S("G", 55), S("A", 57), S("D", 62)],
  },
  {
    id: "gtr-open-g",
    instrument: "guitar",
    labelKey: "tunerPresetGtrOpenG",
    strings: [S("D", 38), S("G", 43), S("D", 50), S("G", 55), S("B", 59), S("D", 62)],
  },
  {
    id: "gtr-open-d",
    instrument: "guitar",
    labelKey: "tunerPresetGtrOpenD",
    strings: [S("D", 38), S("A", 45), S("D", 50), S("F#", 54), S("A", 57), S("D", 62)],
  },
  {
    id: "gtr-half-down",
    instrument: "guitar",
    labelKey: "tunerPresetGtrHalfDown",
    strings: [S("Eb", 39), S("Ab", 44), S("Db", 49), S("Gb", 54), S("Bb", 58), S("Eb", 63)],
  },
  {
    id: "gtr-full-down",
    instrument: "guitar",
    labelKey: "tunerPresetGtrFullDown",
    strings: [S("D", 38), S("G", 43), S("C", 48), S("F", 53), S("A", 57), S("D", 62)],
  },
];

export const BASS_TUNING_PRESETS: TuningPreset[] = [
  {
    id: "bas-standard-4",
    instrument: "bass",
    labelKey: "tunerPresetBasStandard4",
    strings: [S("E", 28), S("A", 33), S("D", 38), S("G", 43)],
  },
  {
    id: "bas-standard-5",
    instrument: "bass",
    labelKey: "tunerPresetBasStandard5",
    strings: [S("B", 23), S("E", 28), S("A", 33), S("D", 38), S("G", 43)],
  },
  {
    id: "bas-drop-d",
    instrument: "bass",
    labelKey: "tunerPresetBasDropD",
    strings: [S("D", 26), S("A", 33), S("D", 38), S("G", 43)],
  },
  {
    id: "bas-half-down",
    instrument: "bass",
    labelKey: "tunerPresetBasHalfDown",
    strings: [S("Eb", 27), S("Ab", 32), S("Db", 37), S("Gb", 42)],
  },
];

export const ALL_TUNING_PRESETS: TuningPreset[] = [...GUITAR_TUNING_PRESETS, ...BASS_TUNING_PRESETS];

export function presetsForInstrument(instrument: TunerInstrument): TuningPreset[] {
  return instrument === "bass" ? BASS_TUNING_PRESETS : GUITAR_TUNING_PRESETS;
}

export function getPresetById(id: string): TuningPreset | undefined {
  return ALL_TUNING_PRESETS.find((p) => p.id === id);
}

export function defaultPresetForInstrument(instrument: TunerInstrument): TuningPreset {
  return presetsForInstrument(instrument)[0];
}
