import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { scoreToMusicXml } from "./musicxml-export";
import * as ops from "./score-ops";

const settings = new alphaTab.Settings();
const tex = (src: string) => alphaTab.importer.ScoreLoader.loadAlphaTex(src, settings);
const reimport = (xml: string) => alphaTab.importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml), settings);
const tabOf = (s: alphaTab.model.Score, bar: number, track = 0) =>
  ops.tabStaff(s.tracks[track])!.bars[bar].voices[0].beats.map((b) => b.notes.map((n) => `${n.fret}@${n.string}`).sort().join("+") || "r");

describe("scoreToMusicXml", () => {
  it("round-trips frets, strings, tuning, rhythm and bars through alphaTab's importer", () => {
    let s = tex(`\\title "Riff & Co" \\tempo 100 . \\track "Gtr" \\tuning E4 B3 G3 D3 A2 D2 . :8 0.6 3.6 :4 5.5 (0.1 0.2 0.3) | :2 r :4 7.4 7.4 |`);
    ops.setSection(s, 0, "Intro");
    s = ops.rebuild(s, settings);
    const xml = scoreToMusicXml(s);
    expect(xml).toContain("<work-title>Riff &amp; Co</work-title>");
    expect(xml).toContain("<rehearsal>Intro</rehearsal>");
    expect(xml).toContain("<per-minute>100</per-minute>");
    const re = reimport(xml);
    expect(re.masterBars.length).toBe(2);
    expect(ops.tuningPresetOf(ops.tabStaff(re.tracks[0]))).toBe("Drop D");
    expect(tabOf(re, 0)).toEqual(tabOf(s, 0));
    expect(tabOf(re, 1)).toEqual(tabOf(s, 1));
    expect(re.tracks[0].staves[0].bars[0].voices[0].beats[0].duration).toBe(8);
  });

  it("exports techniques, chords, repeats and multiple tracks", () => {
    let s = tex(`\\title T . \\track "G" 3.6 5.6 7.6 7.6 | 5.5 5.5 5.5 5.5 | \\track "B" \\tuning G2 D2 A1 E1 . 0.4 0.4 0.4 0.4 | 3.3 3.3 3.3 3.3 |`);
    const c = (bar: number, beat: number, string = 1) => ({ track: 0, bar, beat, string });
    ops.toggleTechnique(s, c(0, 0), "hammer");
    ops.toggleTechnique(s, c(0, 1), "slide");
    ops.toggleTechnique(s, c(0, 3), "tie");
    ops.setBend(s, c(1, 0, 2), "full");
    ops.toggleTechnique(s, c(1, 1, 2), "dead");
    ops.toggleTechnique(s, c(1, 2, 2), "palmMute");
    ops.setChord(s, c(0, 0), "Am7");
    ops.toggleRepeatStart(s, 0);
    ops.setRepeatCount(s, 1, 2);
    s = ops.rebuild(s, settings);
    const xml = scoreToMusicXml(s);
    for (const frag of ['<hammer-on type="start">H</hammer-on>', '<slide type="start"', '<tie type="stop"/>',
      "<bend-alter>2</bend-alter>", "<notehead>x</notehead>", "P.M.", '<kind text="m7">minor-seventh</kind>',
      '<repeat direction="forward"/>', '<repeat direction="backward" times="2"/>', '<score-part id="P2">']) {
      expect(xml).toContain(frag);
    }
    const re = reimport(xml);
    expect(re.tracks.length).toBe(2);
    expect(ops.stringCount(re, 1)).toBe(4);
    expect(re.masterBars[0].isRepeatStart).toBe(true);
    expect(re.masterBars[1].repeatCount).toBe(2);
    const n = (bar: number, beat: number, string = 1) => ops.getNote(re, c(bar, beat, string))!;
    // alphaTab's own MusicXML importer drops <hammer-on> and x noteheads (both checked in the XML above).
    expect(n(0, 3).isTieDestination).toBe(true);
    expect(n(1, 0, 2).hasBend).toBe(true);
  });

  it("is well-formed XML", () => {
    const xml = scoreToMusicXml(tex(`\\title "<x>" . 1.1 |`));
    expect(xml.startsWith("<?xml")).toBe(true);
    expect(xml).not.toContain("<x>");
  });
});
