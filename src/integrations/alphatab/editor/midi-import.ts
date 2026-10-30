/**
 * Standard MIDI file → alphaTab Score with tablature. alphaTab cannot read MIDI, so the
 * file is parsed with @tonejs/midi (MIT) and turned into tab here:
 *
 * - one TAB track per melodic MIDI track (channel 10 / drums are skipped);
 * - onsets quantised to a 16th-note grid, split into bars by the first time signature;
 * - gaps written as the closest note values (dotted values allowed), leading gaps as rests;
 * - each chord's notes placed on distinct strings, preferring frets close to the previous
 *   hand position; notes outside the instrument's range are moved by octaves.
 */

import * as alphaTab from "@coderline/alphatab";
import { Midi } from "@tonejs/midi";
import { midiToTexPitch, TUNING_PRESETS } from "./score-ops";

const GUITAR = TUNING_PRESETS[0].midi;
const BASS = TUNING_PRESETS.find((p) => p.id === "Bass")!.midi;
const MAX_FRET = 22;
/** Grid units per note value (1 unit = a 16th). */
const VALUES: Array<{ units: number; tex: string }> = [
  { units: 16, tex: ":1" }, { units: 12, tex: ":2{d}" }, { units: 8, tex: ":2" }, { units: 6, tex: ":4{d}" },
  { units: 4, tex: ":4" }, { units: 3, tex: ":8{d}" }, { units: 2, tex: ":8" }, { units: 1, tex: ":16" },
];

export function isMidiBytes(bytes: Uint8Array): boolean {
  return bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64; // "MThd"
}

/** Split a length in grid units into note values (largest first). */
function splitUnits(units: number): string[] {
  const out: string[] = [];
  let left = units;
  while (left > 0) {
    const v = VALUES.find((x) => x.units <= left)!;
    out.push(v.tex);
    left -= v.units;
  }
  return out;
}

/**
 * Place chord pitches on strings. `tuning` is highest string first (alphaTab order);
 * returns alphaTex "fret.string" tokens (alphaTex string 1 = highest).
 */
export function assignStrings(pitches: number[], tuning: number[], handPos: number): { tokens: string[]; pos: number } {
  const low = tuning[tuning.length - 1];
  const high = tuning[0] + MAX_FRET;
  const fit = (p: number) => {
    let x = p;
    while (x < low) x += 12;
    while (x > high) x -= 12;
    return x;
  };
  const notes = [...new Set(pitches.map(fit))].sort((a, b) => b - a).slice(0, tuning.length);
  const used = new Set<number>();
  const tokens: string[] = [];
  const frets: number[] = [];
  for (const p of notes) {
    let best: { s: number; fret: number; cost: number } | null = null;
    tuning.forEach((open, i) => {
      if (used.has(i)) return;
      const fret = p - open;
      if (fret < 0 || fret > MAX_FRET) return;
      // Open strings are cheap; otherwise stay near the hand position.
      const cost = fret === 0 ? 1 : Math.abs(fret - handPos) + fret * 0.05;
      if (!best || cost < best.cost) best = { s: i, fret, cost };
    });
    const pick = best as { s: number; fret: number; cost: number } | null;
    if (!pick) continue;
    used.add(pick.s);
    tokens.push(`${pick.fret}.${pick.s + 1}`);
    if (pick.fret > 0) frets.push(pick.fret);
  }
  const pos = frets.length ? Math.round(frets.reduce((a, b) => a + b, 0) / frets.length) : handPos;
  return { tokens, pos };
}

const q = (s: string) => s.replace(/["\\]/g, "'");

/** MIDI bytes → AlphaTex (exported for tests). */
export function midiToAlphaTex(bytes: Uint8Array, title = ""): string {
  const midi = new Midi(bytes);
  const ppq = midi.header.ppq || 480;
  const grid = ppq / 4;
  const ts = midi.header.timeSignatures[0]?.timeSignature ?? [4, 4];
  const [num, den] = [Math.max(1, ts[0] || 4), [1, 2, 4, 8, 16].includes(ts[1]) ? ts[1] : 4];
  const barUnits = Math.max(1, Math.round((16 * num) / den));
  const bpm = Math.round(midi.header.tempos[0]?.bpm ?? 120);

  const tracks = midi.tracks.filter((t) => t.notes.length && t.channel !== 9 && !t.instrument.percussion);
  if (!tracks.length) throw new Error("midi_no_melodic_tracks");
  const lastUnit = Math.max(...tracks.flatMap((t) => t.notes.map((n) => Math.round((n.ticks + n.durationTicks) / grid))));
  const bars = Math.max(1, Math.ceil(lastUnit / barUnits));

  const texTracks = tracks.map((t, ti) => {
    const pitches = t.notes.map((n) => n.midi);
    const isBass = t.instrument.family === "bass" || (Math.max(...pitches) < 60 && Math.min(...pitches) < 40);
    const tuning = isBass ? BASS : GUITAR;
    const program = isBass ? 33 : t.instrument.family === "guitar" ? t.instrument.number : 25;
    const name = q(t.name?.trim() || t.instrument.name || (isBass ? "Bass" : `Track ${ti + 1}`));
    // Onsets on the grid → pitches starting there.
    const onsets = new Map<number, number[]>();
    for (const n of t.notes) {
      const u = Math.round(n.ticks / grid);
      onsets.set(u, [...(onsets.get(u) ?? []), n.midi]);
    }
    const starts = [...onsets.keys()].sort((a, b) => a - b);
    let handPos = isBass ? 3 : 5;
    const barTex: string[] = [];
    for (let b = 0; b < bars; b++) {
      const from = b * barUnits;
      const to = from + barUnits;
      const inBar = starts.filter((u) => u >= from && u < to);
      const tokens: string[] = [];
      let cursor = from;
      if (!inBar.length) tokens.push(...splitUnits(barUnits).map((d) => `${d} r`));
      inBar.forEach((u, i) => {
        if (u > cursor) tokens.push(...splitUnits(u - cursor).map((d) => `${d} r`));
        const end = inBar[i + 1] ?? to;
        const { tokens: notes, pos } = assignStrings(onsets.get(u)!, tuning, handPos);
        handPos = pos;
        const [first, ...rest] = splitUnits(end - u);
        const head = notes.length === 0 ? "r" : notes.length === 1 ? notes[0] : `(${notes.join(" ")})`;
        tokens.push(`${first} ${head}`);
        tokens.push(...rest.map((d) => `${d} r`));
        cursor = end;
      });
      const tsPrefix = ti === 0 && b === 0 && !(num === 4 && den === 4) ? `\\ts ${num} ${den} ` : "";
      barTex.push(tsPrefix + tokens.join(" ").replace(/:(\d+)\{d\} (\S+|\([^)]*\))/g, ":$1 $2{d}"));
    }
    return `\\track "${name}" \\tuning ${tuning.map(midiToTexPitch).join(" ")} \\instrument ${program} . ${barTex.join(" | ")} |`;
  });
  return `\\title "${q(title || midi.name || "")}" \\tempo ${bpm} . ${texTracks.join(" ")}`;
}

export function midiToScore(bytes: Uint8Array, title = "", settings = new alphaTab.Settings()): alphaTab.model.Score {
  return alphaTab.importer.ScoreLoader.loadAlphaTex(midiToAlphaTex(bytes, title), settings);
}
