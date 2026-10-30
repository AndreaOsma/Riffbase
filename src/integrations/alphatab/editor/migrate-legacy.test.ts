import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { migrateLegacyTab } from "./migrate-legacy";
import { stringCount, tabStaff } from "./score-ops";

const settings = new alphaTab.Settings();
const n6 = (vals: Record<number, number | -1>) => Array.from({ length: 6 }, (_, i) => (i in vals ? vals[i] : null));

describe("migrateLegacyTab", () => {
  it("keeps tracks, bass tuning, time signatures, dots, effects and chords", () => {
    const data = {
      format: "tab-canvas-v1",
      activeTrack: 0,
      tracks: [
        {
          id: "t1", name: "Guitar", instrument: "guitar",
          measures: [
            { ts: [3, 4], beats: [
              { dur: "q", rest: false, dotted: true, chord: "Em", notes: n6({ 5: 0, 4: 2 }), effects: [null, null, null, null, ["h"], null] },
              { dur: "e", rest: false, notes: n6({ 4: 4 }), beatEffects: ["pm"], effects: [null, null, null, null, ["b"], null] },
              { dur: "q", rest: true, notes: n6({}) },
            ] },
          ],
        },
        {
          id: "t2", name: "Bass", instrument: "bass",
          measures: [{ beats: [{ dur: "h", rest: false, notes: [null, null, null, 0] }, { dur: "q", rest: false, notes: [-1, null, null, null] }] }],
        },
      ],
    };
    const score = migrateLegacyTab(JSON.stringify(data), "guitar", { title: "Song", tempo: 96 }, settings)!;
    expect(score.tracks.map((t) => t.name)).toEqual(["Guitar", "Bass"]);
    expect(score.tempo).toBe(96);
    expect(stringCount(score, 1)).toBe(4);
    expect(score.tracks[1].playbackInfo.program).toBe(33);
    expect(score.masterBars[0].timeSignatureNumerator).toBe(3);
    const beats = tabStaff(score.tracks[0])!.bars[0].voices[0].beats;
    expect(beats[0].dots).toBe(1);
    expect(beats[0].chord?.name).toBe("Em");
    // canvas string index 5 = low E = model string 1
    const lowE = beats[0].notes.find((n) => n.string === 1)!;
    expect(lowE.fret).toBe(0);
    expect(beats[0].notes.find((n) => n.string === 2)!.isHammerPullOrigin).toBe(true);
    expect(beats[1].notes[0].isPalmMute).toBe(true);
    expect(beats[1].notes[0].hasBend).toBe(true);
    expect(beats[2].isRest).toBe(true);
    const bassBeats = tabStaff(score.tracks[1])!.bars[0].voices[0].beats;
    expect(bassBeats[0].notes[0].string).toBe(1);
    expect(bassBeats[1].notes[0].isDead).toBe(true);
  });

  it("accepts pretty-printed JSON", () => {
    const data = { format: "tab-canvas-v1", tracks: [{ id: "a", name: "G", instrument: "guitar", measures: [{ beats: [{ dur: "q", rest: false, notes: n6({ 5: 3 }) }] }] }] };
    expect(migrateLegacyTab(JSON.stringify(data, null, 2), "guitar", {}, settings)).not.toBeNull();
  });

  it("migrates legacy ASCII lanes", () => {
    // riffbase's legacy lanes: space-separated tokens per string, high e first.
    const ascii = ["e| - - - -", "B| - - - -", "G| - - - -", "D| - 2 - -", "A| - 2 - -", "E| 0 - x -"].join("\n");
    const score = migrateLegacyTab(ascii, "guitar", {}, settings);
    expect(score).not.toBeNull();
    const notes = tabStaff(score!.tracks[0])!.bars.flatMap((b) => b.voices[0].beats.flatMap((bt) => bt.notes));
    expect(notes.some((n) => n.string === 1 && n.fret === 0)).toBe(true);
    expect(notes.some((n) => n.string === 3 && n.fret === 2)).toBe(true);
    expect(notes.some((n) => n.string === 1 && n.isDead)).toBe(true);
  });

  it("returns null for empty, non-stringed or note-less input", () => {
    expect(migrateLegacyTab("", "guitar")).toBeNull();
    expect(migrateLegacyTab("HH|x-x-|", "drums")).toBeNull();
    const empty = { format: "tab-canvas-v1", tracks: [{ id: "a", name: "G", instrument: "guitar", measures: [{ beats: [{ dur: "q", rest: false, notes: n6({}) }] }] }] };
    expect(migrateLegacyTab(JSON.stringify(empty), "guitar")).toBeNull();
  });
});
