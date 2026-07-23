/**
 * Parses MusicXML timing into note events and drives Web Audio score playback.
 */

import { midiToHz } from "./pitch";
import { directChildElements, directChildText, parseMusicXml } from "./xml-utils";
import { t } from "../i18n";

export type ScoreAudioEvent = {
  startSec: number;
  durationSec: number;
  midi: number;
};

function notePitchToMidi(noteEl: Element): number | null {
  const pitchEl = directChildElements(noteEl, "pitch")[0];
  if (!pitchEl) return null;
  const step = directChildText(pitchEl, "step").toUpperCase();
  const octaveRaw = Number(directChildText(pitchEl, "octave"));
  const alterRaw = Number(directChildText(pitchEl, "alter") || "0");
  if (!Number.isFinite(octaveRaw)) return null;
  const stepMap: Record<string, number> = {
    C: 0,
    D: 2,
    E: 4,
    F: 5,
    G: 7,
    A: 9,
    B: 11,
  };
  const base = stepMap[step];
  if (base == null) return null;
  return (octaveRaw + 1) * 12 + base + (Number.isFinite(alterRaw) ? alterRaw : 0);
}

/**
 * Parses MusicXML into a time-ordered list of playable note events.
 * Handles `<backup>`, `<forward>`, `<chord>`, and tempo via `<sound tempo="…">`.
 */
export function parseScoreAudioEvents(xml: string): ScoreAudioEvent[] {
  const doc = parseMusicXml(xml);
  const parts = Array.from(doc.getElementsByTagName("part"));
  const events: ScoreAudioEvent[] = [];

  parts.forEach((part) => {
    let divisions = 1;
    let tempo = 120;
    let secPerDivision = 60 / tempo / divisions;
    let currentSec = 0;
    let lastNoteStartSec = 0;

    const measures = Array.from(part.getElementsByTagName("measure"));
    measures.forEach((measure) => {
      Array.from(measure.children).forEach((el) => {
        const tag = el.tagName.toLowerCase();
        if (tag === "attributes") {
          const divTxt = directChildText(el, "divisions");
          const d = Number(divTxt);
          if (Number.isFinite(d) && d > 0) {
            divisions = d;
            secPerDivision = 60 / tempo / divisions;
          }
          return;
        }
        if (tag === "sound") {
          const t = Number(el.getAttribute("tempo") || "");
          if (Number.isFinite(t) && t > 0) {
            tempo = t;
            secPerDivision = 60 / tempo / divisions;
          }
          return;
        }
        if (tag === "backup" || tag === "forward") {
          const d = Number(directChildText(el, "duration") || "0");
          if (!Number.isFinite(d) || d <= 0) return;
          const delta = d * secPerDivision;
          currentSec += tag === "backup" ? -delta : delta;
          if (currentSec < 0) currentSec = 0;
          return;
        }
        if (tag !== "note") return;

        const isGrace = directChildElements(el, "grace").length > 0;
        const isRest = directChildElements(el, "rest").length > 0;
        const isChord = directChildElements(el, "chord").length > 0;
        const durDiv = Math.max(0, Number(directChildText(el, "duration") || "0"));
        const durSec = Math.max(0.06, durDiv * secPerDivision);
        const startSec = isChord ? lastNoteStartSec : currentSec;

        if (!isRest && !isGrace) {
          const midi = notePitchToMidi(el);
          if (midi != null) events.push({ startSec, durationSec: durSec, midi });
        }
        if (!isChord) {
          lastNoteStartSec = startSec;
          currentSec += durSec;
        }
      });
    });
  });

  return events.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);
}

/**
 * Minimal Web Audio playback for a score. Owns the `AudioContext`, active
 * oscillators, end timer, and exposes safe `play` / `stop` / cleanup.
 */
export class ScorePlaybackController {
  private ctx: AudioContext | null = null;
  private activeNodes: OscillatorNode[] = [];
  private endTimer: number | null = null;

  /**
   * Plays a full score. Stops any playback that was already running.
   */
  async play(xml: string): Promise<void> {
    this.stop();
    const events = parseScoreAudioEvents(xml);
    if (!events.length) throw new Error(t("musicxmlNoPlayableNotes"));

    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") await this.ctx.resume();

    const ctx = this.ctx;
    const master = ctx.createGain();
    master.gain.value = 0.12;
    master.connect(ctx.destination);

    const now = ctx.currentTime + 0.04;
    let lastEnd = now;

    events.forEach((ev) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = midiToHz(ev.midi);

      const start = now + Math.max(0, ev.startSec);
      const end = start + Math.max(0.06, ev.durationSec * 0.95);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(end + 0.02);
      this.activeNodes.push(osc);
      if (end > lastEnd) lastEnd = end;
    });

    this.endTimer = window.setTimeout(() => {
      this.stop();
    }, Math.ceil((lastEnd - now) * 1000) + 120);
  }

  /**
   * Stops playback and disconnects active oscillators.
   */
  stop(): void {
    if (this.endTimer != null) {
      window.clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    this.activeNodes.forEach((o) => {
      try {
        o.stop();
      } catch {
        /* already stopped */
      }
      try {
        o.disconnect();
      } catch {
        /* already disconnected */
      }
    });
    this.activeNodes = [];
  }
}
