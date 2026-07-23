/**
 * Import AlphaTab Score → tab-canvas-v1 (multi-track).
 */

import type * as alphaTab from "@coderline/alphatab";
import {
  normalizeTabData,
  type TabBeat,
  type TabData,
  type TabDur,
  type TabEffect,
  type TabMeasure,
  type TabTrack,
} from "./tab-data";

const DUR_MAP: Array<{ min: number; dur: TabDur; dotted?: boolean }> = [
  { min: 3.5, dur: "w" },
  { min: 2.5, dur: "h" },
  { min: 1.25, dur: "q" },
  { min: 0.6, dur: "e" },
  { min: 0.3, dur: "s" },
  { min: 0.15, dur: "t" },
  { min: 0, dur: "f" },
];

function durationToTabDur(quarters: number): { dur: TabDur; dotted?: boolean } {
  for (const c of DUR_MAP) {
    if (quarters >= c.min) return { dur: c.dur, dotted: c.dotted };
  }
  return { dur: "s" };
}

function noteEffects(note: alphaTab.Note): TabEffect[] {
  const out: TabEffect[] = [];
  const beat = note.beat as alphaTab.Beat & {
    hammerPullOrigin?: { hammerPullType?: number };
    brushType?: number;
  };
  if (note.isHarmonic) {
    const ht = note.harmonicType as number;
    if (ht === 4) out.push({ nh: true });
    else if (ht === 2) out.push({ ah: true });
    else out.push({ ph: true });
  }
  if (note.isLeftHandTapped) out.push("T");
  if (note.hasBend && note.maxBendPoint) {
    const alter = Math.max(1, Math.round((note.maxBendPoint.value ?? 2) / 25));
    out.push({ b: alter });
  } else if (note.bendType && note.bendType !== 0) {
    out.push({ b: 2 });
  }
  if (beat?.hammerPullOrigin) {
    const t = beat.hammerPullOrigin.hammerPullType;
    if (t === 0) out.push("h");
    if (t === 1) out.push("p");
  }
  return out;
}

function trackInstrument(track: alphaTab.Track): string {
  const name = String((track as { name?: string }).name || "").toLowerCase();
  if (/bass|bajo/.test(name)) return "bass";
  if (/drum|bater/.test(name)) return "drums";
  if (/key|piano|tecl/.test(name)) return "keyboard";
  return "guitar";
}

function buildMeasuresFromTrack(track: alphaTab.Track): TabMeasure[] {
  const staff = track.staves?.[0];
  if (!staff) return [];
  const nStr = staff.tuning?.length ?? 6;
  const bars = staff.bars ?? [];
  const out: TabMeasure[] = [];

  for (const bar of bars) {
    const voices = bar.voices ?? [];
    const voice = voices.find((v) => v.beats?.length) ?? voices[0];
    if (!voice?.beats?.length) {
      out.push({ beats: [{ dur: "q", notes: Array(nStr).fill(null), rest: true }] });
      continue;
    }
    const beats: TabBeat[] = [];
    for (const beat of voice.beats) {
      if (beat.isEmpty) continue;
      const quarters = beat.playbackDuration ?? beat.displayDuration ?? 1;
      const { dur, dotted } = durationToTabDur(quarters);
      const tabBeat: TabBeat = {
        dur,
        dotted,
        notes: Array(nStr).fill(null),
        rest: beat.isRest,
        effects: Array(nStr).fill(null),
      };
      if (beat.isRest) {
        beats.push(tabBeat);
        continue;
      }
      for (const note of beat.notes ?? []) {
        if (!note.isStringed) continue;
        const sIdx = Math.max(0, Math.min(nStr - 1, (note.string ?? 1) - 1));
        tabBeat.notes[sIdx] = note.fret >= 0 ? note.fret : -1;
        const fx = noteEffects(note);
        if (fx.length) tabBeat.effects![sIdx] = fx;
      }
      beats.push(tabBeat);
    }
    if (!beats.length) beats.push({ dur: "q", notes: Array(nStr).fill(null), rest: true });
    out.push({ beats });
  }
  return out.length ? out : [{ beats: [{ dur: "q", notes: Array(nStr).fill(null), rest: false }] }];
}

export function buildTabDataFromAlphaTabScore(score: alphaTab.Score): TabData {
  const tracks: TabTrack[] = (score.tracks as alphaTab.Track[]).map((tr, i) => ({
    id: `t${i + 1}`,
    name: String((tr as { name?: string }).name || `Track ${i + 1}`),
    instrument: trackInstrument(tr),
    measures: buildMeasuresFromTrack(tr),
  }));
  return normalizeTabData({
    format: "tab-canvas-v1",
    tracks: tracks.length ? tracks : undefined,
    instrument: "guitar",
    measures: [{ beats: [{ dur: "q", notes: Array(6).fill(null), rest: false }] }],
  });
}
