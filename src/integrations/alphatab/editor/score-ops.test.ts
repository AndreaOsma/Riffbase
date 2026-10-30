import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import * as ops from "./score-ops";

const settings = new alphaTab.Settings();
const tex = (src: string) => alphaTab.importer.ScoreLoader.loadAlphaTex(src, settings);
const gp7Roundtrip = (score: alphaTab.model.Score) =>
  alphaTab.importer.ScoreLoader.loadScoreFromBytes(new alphaTab.exporter.Gp7Exporter().export(score, settings), settings);
const frets = (score: alphaTab.model.Score, bar: number, track = 0) =>
  ops.tabStaff(score.tracks[track])!.bars[bar].voices[0].beats.map((b) =>
    b.notes.map((n) => `${n.fret}@${n.string}`).join("+") || "r",
  );
const at = (bar: number, beat: number, string: number, track = 0): ops.Cursor => ({ track, bar, beat, string });

describe("notes", () => {
  it("sets, replaces and deletes frets; string 1 is the lowest", () => {
    const s = tex(`\\title T . r r r r |`);
    expect(ops.stringCount(s, 0)).toBe(6);
    expect(ops.setFret(s, at(0, 0, 1), 3)).toBe(true);
    expect(ops.setFret(s, at(0, 0, 1), 3)).toBe(false);
    ops.setFret(s, at(0, 0, 6), 12);
    expect(frets(s, 0)[0]).toBe("3@1+12@6");
    expect(ops.deleteNote(s, at(0, 0, 1))).toBe(true);
    expect(frets(ops.rebuild(s, settings), 0)[0]).toBe("12@6");
  });

  it("clamps frets and rejects strings outside the tuning", () => {
    const s = tex(`\\title T . r |`);
    expect(ops.setFret(s, at(0, 0, 7), 1)).toBe(false);
    ops.setFret(s, at(0, 0, 2), 99);
    expect(ops.getNote(s, at(0, 0, 2))!.fret).toBe(ops.MAX_FRET);
  });
});

describe("techniques survive rebuild and GP7 export", () => {
  it("links hammer, slide and tie to the next note on the string", () => {
    let s = tex(`\\title T . 3.6 5.6 7.6 7.6 |`);
    ops.toggleTechnique(s, at(0, 0, 1), "hammer");
    ops.toggleTechnique(s, at(0, 1, 1), "slide");
    ops.toggleTechnique(s, at(0, 3, 1), "tie");
    ops.toggleTechnique(s, at(0, 3, 1), "vibrato");
    ops.setBend(s, at(0, 2, 1), "full");
    s = ops.rebuild(s, settings);
    const n = (beat: number) => ops.getNote(s, at(0, beat, 1))!;
    expect(n(0).hammerPullDestination?.fret).toBe(5);
    expect(n(1).slideTarget?.fret).toBe(7);
    expect(n(3).tieOrigin).toBeTruthy();
    expect(ops.bendPresetOf(n(2))).toBe("full");
    const re = gp7Roundtrip(s);
    const r = (beat: number) => ops.getNote(re, at(0, beat, 1))!;
    expect(r(0).isHammerPullOrigin).toBe(true);
    expect(ops.hasToggle(r(1), "slide")).toBe(true);
    expect(r(3).isTieDestination).toBe(true);
    expect(ops.hasToggle(r(3), "vibrato")).toBe(true);
    expect(r(2).hasBend).toBe(true);
  });

  it("toggles off again", () => {
    const s = tex(`\\title T . 3.6 |`);
    ops.toggleTechnique(s, at(0, 0, 1), "palmMute");
    ops.toggleTechnique(s, at(0, 0, 1), "palmMute");
    expect(ops.getNote(s, at(0, 0, 1))!.isPalmMute).toBe(false);
    ops.setBend(s, at(0, 0, 1), "release");
    expect(ops.bendPresetOf(ops.getNote(s, at(0, 0, 1)))).toBe("release");
    ops.setBend(s, at(0, 0, 1), "none");
    expect(ops.getNote(s, at(0, 0, 1))!.hasBend).toBe(false);
  });
});

describe("rhythm", () => {
  it("steps durations, dots and triplets", () => {
    const s = tex(`\\title T . :4 3.6 |`);
    ops.stepDuration(s, at(0, 0, 1), 1);
    expect(ops.getBeat(s, at(0, 0, 1))!.duration).toBe(8);
    ops.toggleDot(s, at(0, 0, 1));
    ops.toggleTriplet(s, at(0, 0, 1));
    const b = ops.getBeat(ops.rebuild(s, settings), at(0, 0, 1))!;
    expect(b.dots).toBe(1);
    expect(b.tupletNumerator).toBe(3);
  });

  it("reports bar fill", () => {
    const s = tex(`\\title T . :4 3.6 3.6 3.6 |`);
    const fill = ops.barFill(s, at(0, 0, 1));
    expect(fill.used).toBeLessThan(fill.expected);
  });
});

describe("structure", () => {
  it("inserts and deletes beats mid-bar", () => {
    let s = tex(`\\title T . 1.1 2.1 3.1 4.1 |`);
    s = ops.insertBeatAfter(s, at(0, 1, 1), settings);
    expect(frets(s, 0)).toEqual(["1@6", "2@6", "r", "3@6", "4@6"]);
    s = ops.deleteBeat(s, at(0, 0, 1), settings);
    expect(frets(s, 0)).toEqual(["2@6", "r", "3@6", "4@6"]);
  });

  it("inserts, duplicates and deletes bars in every track and exports cleanly", () => {
    let s = tex(`\\title T . \\track "A" 1.1 2.1 3.1 4.1 | 5.1 6.1 7.1 8.1 | \\track "B" 9.2 9.2 9.2 9.2 | 8.2 8.2 8.2 8.2 |`);
    s = ops.insertBarAfter(s, 0, settings);
    expect(s.masterBars.length).toBe(3);
    expect(frets(s, 1)).toEqual(["r", "r", "r", "r"]);
    expect(frets(s, 1, 1)).toEqual(["r", "r", "r", "r"]);
    s = ops.duplicateBar(s, 2, settings);
    expect(frets(s, 3)).toEqual(frets(s, 2));
    s = ops.deleteBar(s, 0, settings);
    expect(s.masterBars.length).toBe(3);
    expect(frets(s, 0)).toEqual(["r", "r", "r", "r"]);
    const re = gp7Roundtrip(s);
    expect(re.masterBars.length).toBe(3);
    expect(frets(re, 2, 1)).toEqual(["8@5", "8@5", "8@5", "8@5"]);
  });

  it("never deletes the last bar", () => {
    const s = tex(`\\title T . 1.1 |`);
    expect(ops.deleteBar(s, 0, settings).masterBars.length).toBe(1);
  });

  it("fills a new bar with rests matching the time signature", () => {
    let s = tex(`\\title T . \\ts 6 8 :8 1.1 1.1 1.1 1.1 1.1 1.1 |`);
    s = ops.insertBarAfter(s, 0, settings);
    expect(frets(s, 1).length).toBe(6);
    expect(ops.getBeat(s, at(1, 0, 1))!.duration).toBe(8);
  });
});

describe("master bar", () => {
  it("time signature, tempo, repeats and sections", () => {
    let s = tex(`\\title T \\tempo 90 . 1.1 | 1.1 | 1.1 | 1.1 |`);
    ops.setTimeSignature(s, 1, 3, 4);
    ops.setTempo(s, 2, 140);
    ops.toggleRepeatStart(s, 1);
    ops.setRepeatCount(s, 2, 2);
    ops.setSection(s, 0, "Intro");
    ops.setSection(s, 2, "Chorus");
    s = gp7Roundtrip(ops.rebuild(s, settings));
    expect(s.masterBars[1].timeSignatureNumerator).toBe(3);
    expect(s.masterBars[2].tempoAutomations[0]?.value).toBe(140);
    expect(s.masterBars[1].isRepeatStart).toBe(true);
    expect(s.masterBars[2].repeatCount).toBe(2);
    expect(ops.listSections(s)).toEqual([
      { label: "Intro", startMeasure: 1, endMeasure: 2 },
      { label: "Chorus", startMeasure: 3, endMeasure: 4 },
    ]);
  });
});

describe("tracks", () => {
  it("adds a bass track with its own channels and changes tuning", () => {
    let s = tex(`\\title T . 3.6 | 5.6 |`);
    s = ops.addTrack(s, { name: "Bass", tuning: [43, 38, 33, 28], program: 33 }, settings);
    expect(s.tracks.length).toBe(2);
    expect(ops.stringCount(s, 1)).toBe(4);
    expect(s.tracks[1].playbackInfo.primaryChannel).not.toBe(s.tracks[0].playbackInfo.primaryChannel);
    expect(ops.tabStaff(s.tracks[1])!.bars.length).toBe(2);
    ops.setFret(s, at(1, 0, 4, 1), 2);
    ops.setTuning(s, 0, ops.TUNING_PRESETS.find((p) => p.id === "Drop D")!.midi);
    ops.setCapo(s, 0, 2);
    const re = gp7Roundtrip(ops.rebuild(s, settings));
    expect(ops.tuningPresetOf(ops.tabStaff(re.tracks[0]))).toBe("Drop D");
    expect(ops.tabStaff(re.tracks[0])!.capo).toBe(2);
    expect(frets(re, 1, 1)[0]).toBe("2@4");
  });

  it("drops notes on removed strings when tuning shrinks", () => {
    const s = tex(`\\title T . (1.1 3.6) |`);
    ops.setTuning(s, 0, [43, 38, 33, 28]);
    expect(frets(s, 0)[0]).toBe("3@1");
  });

  it("removes a track but never the last one", () => {
    let s = ops.addTrack(tex(`\\title T . 1.1 |`), { name: "B", tuning: [43, 38, 33, 28], program: 33 }, settings);
    s = ops.removeTrack(s, 0, settings);
    expect(s.tracks.map((t) => t.name)).toEqual(["B"]);
    expect(ops.removeTrack(s, 0, settings).tracks.length).toBe(1);
  });
});

describe("chords, cursor, blank score, undo snapshots", () => {
  it("writes a chord voicing (high → low) only into an empty beat", () => {
    const s = tex(`\\title T . r |`);
    ops.setChord(s, at(0, 0, 1), "C", [0, 1, 0, 2, 3, -1]);
    const re = gp7Roundtrip(ops.rebuild(s, settings));
    const b = ops.getBeat(re, at(0, 0, 1))!;
    expect(b.chord?.name).toBe("C");
    expect(b.notes.map((n) => `${n.fret}@${n.string}`).sort()).toEqual(["0@4", "0@6", "1@5", "2@3", "3@2"].sort());
  });

  it("steps and clamps the cursor across bars", () => {
    const s = tex(`\\title T . 1.1 2.1 | 3.1 |`);
    expect(ops.stepBeat(s, at(0, 1, 1), 1)).toEqual(at(1, 0, 1));
    expect(ops.stepBeat(s, at(1, 0, 1), -1)).toEqual(at(0, 1, 1));
    expect(ops.stepBeat(s, at(1, 0, 1), 1)).toEqual(at(1, 0, 1));
    expect(ops.clampCursor(s, { track: 5, bar: 9, beat: 9, string: 9 })).toEqual(at(1, 0, 6));
  });

  it("creates a blank score in any tuning", () => {
    const s = ops.blankScore({ title: "New", tempo: 100, bars: 3, tuning: [43, 38, 33, 28], trackName: "Bass", program: 33 }, settings);
    expect(s.masterBars.length).toBe(3);
    expect(s.tempo).toBe(100);
    expect(ops.stringCount(s, 0)).toBe(4);
    expect(s.tracks[0].playbackInfo.program).toBe(33);
  });

  it("snapshot / restore gives an identical score", () => {
    const s = tex(`\\title T . 3.6{h} 5.6 | (0.1 2.2).2 |`);
    const json = ops.snapshot(s);
    ops.setFret(s, at(0, 0, 1), 9);
    const back = ops.restore(json, settings);
    expect(frets(back, 0)[0]).toBe("3@1");
    expect(ops.snapshot(back)).toBe(json);
  });
});

describe("clipboard and duration", () => {
  it("copies a bar over another one in the same track", () => {
    let s = tex(`\\title T . 1.1 2.1 3.1 4.1 | r |`);
    const voices = ops.copyBar(s, at(0, 0, 1))!;
    s = ops.pasteBar(s, at(1, 0, 1), voices, settings);
    expect(frets(s, 1)).toEqual(frets(s, 0));
    expect(gp7Roundtrip(s).masterBars.length).toBe(2);
  });

  it("estimates duration from bars and tempo changes", () => {
    const s = tex(`\\title T \\tempo 60 . 1.1 1.1 1.1 1.1 | 1.1 1.1 1.1 1.1 |`);
    expect(ops.estimateDurationSeconds(s)).toBe(8);
    ops.setTempo(s, 1, 120);
    expect(ops.estimateDurationSeconds(s)).toBe(6);
  });
});

describe("tempo on the first bar", () => {
  it("changes the score tempo", () => {
    const s = tex(`\\title T \\tempo 90 . 1.1 |`);
    ops.setTempo(s, 0, 150);
    expect(gp7Roundtrip(ops.rebuild(s, settings)).tempo).toBe(150);
  });
});
