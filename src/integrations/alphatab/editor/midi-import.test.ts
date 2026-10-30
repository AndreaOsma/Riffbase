import * as alphaTab from "@coderline/alphatab";
import { Midi } from "@tonejs/midi";
import { describe, expect, it } from "vitest";
import { assignStrings, isMidiBytes, midiToScore } from "./midi-import";
import { stringCount, tabStaff } from "./score-ops";

const settings = new alphaTab.Settings();
const realPitches = (s: alphaTab.model.Score, track = 0) =>
  tabStaff(s.tracks[track])!.bars.flatMap((b) => b.voices[0].beats.flatMap((bt) => bt.notes.map((n) => n.realValue)));

function makeMidi(build: (m: Midi) => void): Uint8Array {
  const m = new Midi();
  m.header.setTempo(90);
  build(m);
  return m.toArray();
}

describe("midi import", () => {
  it("detects MIDI bytes", () => {
    expect(isMidiBytes(makeMidi((m) => m.addTrack().addNote({ midi: 60, ticks: 0, durationTicks: 480 })))).toBe(true);
    expect(isMidiBytes(new TextEncoder().encode("<?xml"))).toBe(false);
  });

  it("turns a melody into guitar TAB with tempo, rhythm and exact pitches", () => {
    const ppq = 480;
    const bytes = makeMidi((m) => {
      const t = m.addTrack();
      t.name = "Lead";
      [64, 67, 69, 71, 72, 71, 69, 67].forEach((midi, i) => t.addNote({ midi, ticks: i * (ppq / 2), durationTicks: ppq / 2 }));
      t.addNote({ midi: 64, ticks: 4 * ppq, durationTicks: 4 * ppq });
    });
    const s = midiToScore(bytes, "Song", settings);
    expect(s.title).toBe("Song");
    expect(s.tempo).toBe(90);
    expect(s.masterBars.length).toBe(2);
    expect(stringCount(s, 0)).toBe(6);
    expect(s.tracks[0].name).toBe("Lead");
    expect(realPitches(s)).toEqual([64, 67, 69, 71, 72, 71, 69, 67, 64]);
    const beats = tabStaff(s.tracks[0])!.bars[0].voices[0].beats;
    expect(beats.every((b) => b.duration === 8)).toBe(true);
    expect(tabStaff(s.tracks[0])!.bars[1].voices[0].beats[0].duration).toBe(1);
  });

  it("puts chords on distinct strings and detects bass tracks", () => {
    const bytes = makeMidi((m) => {
      const g = m.addTrack();
      [48, 52, 55, 60, 64].forEach((midi) => g.addNote({ midi, ticks: 0, durationTicks: 1920 }));
      const b = m.addTrack();
      b.instrument.number = 33;
      [28, 33, 38, 43].forEach((midi, i) => b.addNote({ midi, ticks: i * 480, durationTicks: 480 }));
    });
    const s = midiToScore(bytes, "", settings);
    expect(s.tracks.length).toBe(2);
    const chord = tabStaff(s.tracks[0])!.bars[0].voices[0].beats[0].notes;
    expect(new Set(chord.map((n) => n.string)).size).toBe(5);
    expect(chord.map((n) => n.realValue).sort()).toEqual([48, 52, 55, 60, 64]);
    expect(stringCount(s, 1)).toBe(4);
    expect(realPitches(s, 1)).toEqual([28, 33, 38, 43]);
  });

  it("keeps 3/4, leading rests and skips drums", () => {
    const bytes = makeMidi((m) => {
      m.header.timeSignatures.push({ ticks: 0, timeSignature: [3, 4], measures: 0 });
      const t = m.addTrack();
      t.addNote({ midi: 62, ticks: 480, durationTicks: 480 });
      const d = m.addTrack();
      d.channel = 9;
      d.addNote({ midi: 36, ticks: 0, durationTicks: 120 });
    });
    const s = midiToScore(bytes, "", settings);
    expect(s.tracks.length).toBe(1);
    expect(s.masterBars[0].timeSignatureNumerator).toBe(3);
    const beats = tabStaff(s.tracks[0])!.bars[0].voices[0].beats;
    expect(beats[0].isRest).toBe(true);
    expect(beats[1].notes[0].realValue).toBe(62);
  });

  it("round-trips alphaTab's own MIDI export", () => {
    const src = alphaTab.importer.ScoreLoader.loadAlphaTex(`\\title T \\tempo 110 . :4 3.6 5.5 (0.1 1.2) :8 2.3 3.3 | :2 7.4 :4 r 5.4 |`, settings);
    const midi = new alphaTab.midi.MidiFile();
    new alphaTab.midi.MidiFileGenerator(src, settings, new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true)).generate();
    const s = midiToScore(midi.toBinary(), "", settings);
    expect(s.tempo).toBe(110);
    expect(realPitches(s).sort()).toEqual(realPitches(src).sort());
  });

  it("assigns strings near the hand position and folds out-of-range pitches", () => {
    const guitar = [64, 59, 55, 50, 45, 40];
    expect(assignStrings([40], guitar, 5).tokens).toEqual(["0.6"]);
    expect(assignStrings([28], guitar, 5).tokens).toEqual(["0.6"]);
    expect(assignStrings([69], guitar, 5).tokens[0]).toBe("5.1");
  });
});
