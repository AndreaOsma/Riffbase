/**
 * Estimate wall-clock song length (seconds) from tab-canvas beats or MusicXML + BPM.
 */

import { parseScoreAudioEvents } from "../musicxml/playback";
import { tryParseTabData } from "../musicxml/tab-canvas";
import {
  getActiveTrack,
  normalizeTabData,
  type TabBeat,
  type TabData,
  type TabDur,
} from "../osmd/tab-data";
import { countMusicXmlMeasures } from "./musicxml-measures";

const DUR_QUARTERS: Record<TabDur, number> = {
  w: 4,
  h: 2,
  q: 1,
  e: 0.5,
  s: 0.25,
  t: 0.125,
  f: 0.0625,
};

function clampBpm(bpm: number | undefined): number {
  const n = Number.isFinite(bpm ?? NaN) ? Number(bpm) : 120;
  return Math.max(40, Math.min(280, n));
}

function beatQuarters(beat: TabBeat): number {
  let q = DUR_QUARTERS[beat.dur] ?? 1;
  if (beat.dotted) q *= 1.5;
  return q;
}

function totalQuartersFromTabData(data: TabData): number {
  const tr = getActiveTrack(normalizeTabData(data));
  return tr.measures.reduce(
    (acc, measure) => acc + measure.beats.reduce((bacc, beat) => bacc + beatQuarters(beat), 0),
    0,
  );
}

function estimateFromMusicXml(xml: string, bpm: number): number | null {
  try {
    const events = parseScoreAudioEvents(xml);
    if (events.length) {
      const endSec = events.reduce((max, e) => Math.max(max, e.startSec + e.durationSec), 0);
      if (endSec > 0.05) return Math.max(1, Math.round(endSec));
    }
  } catch {
    /* fall through to measure heuristic */
  }
  const measures = countMusicXmlMeasures(xml);
  if (measures > 0) return Math.max(1, Math.round((measures * 4 * 60) / bpm));
  return null;
}

/** Returns duration in seconds, or null when notation is empty or unreadable. */
export function estimateSongDurationSeconds(opts: {
  musicXml?: string;
  tabText?: string;
  bpm?: number;
}): number | null {
  const bpm = clampBpm(opts.bpm);

  const tabRaw = String(opts.tabText || "").trim();
  if (tabRaw) {
    const data = tryParseTabData(tabRaw);
    if (data) {
      const quarters = totalQuartersFromTabData(data);
      if (quarters > 0) return Math.max(1, Math.round((quarters * 60) / bpm));
    }
  }

  const xml = String(opts.musicXml || "").trim();
  if (xml) return estimateFromMusicXml(xml, bpm);

  return null;
}

export function applySongDurationField(seconds: number | null): void {
  const input = document.getElementById("input-song-duration") as HTMLInputElement | null;
  if (!input || seconds == null || !Number.isFinite(seconds)) return;
  input.value = String(Math.max(0, Math.round(seconds)));
}
