/**
 * Tab canvas model (tab-canvas-v1) ↔ MusicXML with durations and basic techniques.
 * Preferred path when the TAB editor stores JSON beats instead of ASCII grid steps.
 */

import type { TabBeat, TabData, TabDur, TabEffect, TabMeasure, TabTrack } from "../osmd/tab-data";
import { normalizeTabData } from "../osmd/tab-data";
import { midiToPitchXml, pitchToMidi } from "./pitch";
import { directChildElements, directChildText, escapeXml, parseMusicXml } from "./xml-utils";
import { t } from "../i18n";
import { parseLyricsDocument } from "../utils/lyrics-timeline";
import type { TabInstrument } from "./tabs";

const DIVISIONS = 480;

/** Open-string MIDI per string index (high → low), aligned with TabEditorCanvas TUNING order. */
const TUNING_MIDI: Record<string, number[]> = {
  guitar: [64, 59, 55, 50, 45, 40],
  guitar7: [64, 59, 55, 50, 45, 40, 35],
  bass: [43, 38, 33, 28],
  bass5: [43, 38, 33, 28, 23],
  keyboard: [72, 69, 65, 60],
};

const DUR_QUARTERS: Record<TabDur, number> = {
  w: 4,
  h: 2,
  q: 1,
  e: 0.5,
  s: 0.25,
  t: 0.125,
  f: 0.0625,
};

const TYPE_FOR_DUR: Record<TabDur, string> = {
  w: "whole",
  h: "half",
  q: "quarter",
  e: "eighth",
  s: "16th",
  t: "32nd",
  f: "64th",
};

export function tryParseTabData(raw: string): TabData | null {
  const text = String(raw || "").trim();
  if (!text.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(text) as TabData;
    if (parsed?.format !== "tab-canvas-v1") return null;
    if (parsed.tracks?.length || Array.isArray(parsed.measures)) return normalizeTabData(parsed);
    return null;
  } catch {
    return null;
  }
}

export function canvasInstrumentToTabInstrument(inst: string): TabInstrument {
  const key = String(inst || "guitar").toLowerCase();
  if (key.startsWith("bass")) return "bass";
  if (key === "drums") return "drums";
  if (key === "keyboard") return "keyboard";
  if (key === "harmonica") return "harmonica";
  if (key === "vocal") return "vocal";
  return "guitar";
}

function tuningForInstrument(inst: string): number[] {
  return TUNING_MIDI[inst] ?? TUNING_MIDI.guitar;
}

function measureCapacityDiv(ts: [number, number], divisions = DIVISIONS): number {
  const [beats, beatType] = ts;
  return Math.max(divisions, Math.round(beats * (4 / beatType) * divisions));
}

function timeSigXml(ts: [number, number]): string {
  return `<time><beats>${ts[0]}</beats><beat-type>${ts[1]}</beat-type></time>`;
}

function resolveMeasureTs(measures: TabMeasure[], measureIndex: number): [number, number] {
  for (let i = measureIndex; i >= 0; i--) {
    const ts = measures[i]?.ts;
    if (ts) return ts;
  }
  return [4, 4];
}

function beatDurationDiv(beat: TabBeat, divisions = DIVISIONS): number {
  let quarters = DUR_QUARTERS[beat.dur] ?? 1;
  if (beat.dotted) quarters *= 1.5;
  return Math.max(1, Math.round(quarters * divisions));
}

function techniqueXml(stringEffects: TabEffect[], beatEffects: TabEffect[] = []): string {
  const tags: string[] = [];
  for (const fx of stringEffects) {
    if (fx === "h") tags.push('<hammer-on type="start"/>');
    if (fx === "p") tags.push('<pull-off type="start"/>');
    if (fx === "b") tags.push("<bend><bend-alter>2</bend-alter></bend>");
    if (typeof fx === "object" && "b" in fx) tags.push(`<bend><bend-alter>${fx.b}</bend-alter></bend>`);
    if (fx === "s/") tags.push('<slide type="start" line-type="solid"/>');
    if (fx === "s\\") tags.push('<slide type="stop" line-type="solid"/>');
    if (fx === "~") tags.push("<vibrato/>");
    if (fx === "T") tags.push('<tap/>');
    if (typeof fx === "object" && "nh" in fx) tags.push("<harmonic><natural/></harmonic>");
    if (typeof fx === "object" && "ah" in fx) tags.push("<harmonic><artificial/></harmonic>");
    if (typeof fx === "object" && "ph" in fx) tags.push("<harmonic><artificial/></harmonic>");
  }
  if (beatEffects.includes("pm")) tags.push("<palm-mute/>");
  if (!tags.length) return "";
  return `<notations><technical>${tags.join("")}</technical></notations>`;
}

function noteTypeXml(dur: TabDur, dotted: boolean): string {
  const base = TYPE_FOR_DUR[dur] ?? "quarter";
  if (dotted) return `<type>${base}</type><dot/>`;
  return `<type>${base}</type>`;
}

function divToTabDur(div: number, divisions: number): { dur: TabDur; dotted: boolean } {
  const q = div / divisions;
  const candidates: Array<{ dur: TabDur; units: number; dotted: boolean }> = [];
  (Object.keys(DUR_QUARTERS) as TabDur[]).forEach((dur) => {
    const units = DUR_QUARTERS[dur];
    candidates.push({ dur, units, dotted: false });
    candidates.push({ dur, units: units * 1.5, dotted: true });
  });
  let best = candidates[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const d = Math.abs(q - c.units);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return { dur: best.dur, dotted: best.dotted };
}

function parseEffectsFromNote(noteEl: Element): TabEffect[] {
  const out: TabEffect[] = [];
  for (const notations of directChildElements(noteEl, "notations")) {
    for (const tech of directChildElements(notations, "technical")) {
      if (directChildElements(tech, "hammer-on").length) out.push("h");
      if (directChildElements(tech, "pull-off").length) out.push("p");
      if (directChildElements(tech, "tap").length) out.push("T");
      for (const bend of directChildElements(tech, "bend")) {
        const alter = Number(directChildText(bend, "bend-alter") || "2");
        out.push({ b: Number.isFinite(alter) ? alter : 2 });
      }
      if (directChildElements(tech, "vibrato").length) out.push("~");
      if (directChildElements(tech, "palm-mute").length) out.push("pm");
      for (const slide of directChildElements(tech, "slide")) {
        const type = (slide.getAttribute("type") || "start").toLowerCase();
        out.push(type === "stop" ? "s\\" : "s/");
      }
      for (const harm of directChildElements(tech, "harmonic")) {
        if (directChildElements(harm, "natural").length) out.push({ nh: true });
        else if (directChildElements(harm, "artificial").length) out.push({ ah: true });
        else out.push({ nh: true });
      }
    }
  }
  return out;
}

function pickLaneForMidi(
  midi: number,
  tuning: number[],
  prevString: number | null,
): { stringIdx: number; fret: number } | null {
  let best: { stringIdx: number; fret: number; penalty: number } | null = null;
  tuning.forEach((open, idx) => {
    const fret = midi - open;
    if (fret < 0 || fret > 30) return;
    let penalty = fret > 17 ? fret - 17 : 0;
    if (prevString !== null) penalty += Math.abs(idx - prevString) * 0.5;
    if (!best || penalty < best.penalty) best = { stringIdx: idx, fret, penalty };
  });
  return best ? { stringIdx: best.stringIdx, fret: best.fret } : null;
}

function selectBestPart(doc: Document, inst: TabInstrument): Element | null {
  const parts = Array.from(doc.documentElement?.children || []).filter(
    (c) => c.tagName.toLowerCase() === "part",
  );
  if (!parts.length) return null;
  const names = new Map<string, string>();
  doc.querySelectorAll("part-list > score-part").forEach((sp) => {
    const id = sp.getAttribute("id") || "";
    names.set(id, (sp.querySelector("part-name")?.textContent || "").trim());
  });
  let best: Element | null = parts[0];
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const p of parts) {
    const id = p.getAttribute("id") || "";
    const name = (names.get(id) || "").toLowerCase();
    let score = 0;
    const measures = directChildElements(p, "measure").slice(0, 4);
    for (const m of measures) {
      for (const n of directChildElements(m, "note")) {
        if (directChildElements(n, "pitch").length) score += 2;
        if (directChildElements(n, "unpitched").length) score += 4;
      }
    }
    if (inst === "bass" && /bass|bajo/.test(name)) score += 80;
    if (inst === "guitar" && /guitar|guitarra/.test(name)) score += 80;
    if (inst === "drums" && /drum|bater|perc/.test(name)) score += 80;
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

function buildPartMeasuresXml(
  track: TabTrack,
  sectionMap: Map<number, string>,
  tempo: number,
): string {
  const tuning = tuningForInstrument(track.instrument);
  const nStr = tuning.length;
  const measures: string[] = [];
  const isBass = track.instrument.startsWith("bass");
  const clef = isBass
    ? "<clef><sign>F</sign><line>4</line></clef>"
    : "<clef><sign>G</sign><line>2</line></clef>";

  track.measures.forEach((measure, mi) => {
    const measureNum = mi + 1;
    const ts = resolveMeasureTs(track.measures, mi);
    const capacity = measureCapacityDiv(ts);
    let notesXml = "";
    let usedDiv = 0;

    const rehearsalMark = sectionMap.has(measureNum)
      ? `<direction placement="above"><direction-type><rehearsal font-weight="bold">${escapeXml(sectionMap.get(measureNum)!)}</rehearsal></direction-type></direction>`
      : "";

    for (const beat of measure.beats) {
      const durDiv = beatDurationDiv(beat);
      usedDiv += durDiv;
      const typeXml = noteTypeXml(beat.dur, Boolean(beat.dotted));

      if (beat.chord) {
        notesXml += `<direction placement="above"><direction-type><words>${escapeXml(beat.chord)}</words></direction-type></direction>`;
      }

      if (beat.rest) {
        notesXml += `<note><rest/><duration>${durDiv}</duration><voice>1</voice>${typeXml}</note>`;
        continue;
      }

      const active: Array<{ stringIdx: number; fret: number; fx: TabEffect[] }> = [];
      for (let s = 0; s < nStr; s++) {
        const n = beat.notes[s];
        if (n === null || n === undefined) continue;
        active.push({
          stringIdx: s,
          fret: n === -1 ? 0 : n,
          fx: (beat.effects?.[s] ?? []) as TabEffect[],
        });
      }

      if (!active.length) {
        notesXml += `<note><rest/><duration>${durDiv}</duration><voice>1</voice>${typeXml}</note>`;
        continue;
      }

      active.forEach((hit, idx) => {
        const open = tuning[hit.stringIdx] ?? 40;
        const midi = hit.fret >= 0 ? open + hit.fret : open;
        const head =
          hit.fret < 0 || active.some((h) => h.fret < 0)
            ? '<notehead>x</notehead>'
            : "";
        const tech = techniqueXml(hit.fx, beat.beatEffects ?? []);
        notesXml += `<note>${idx > 0 ? "<chord/>" : ""}${midiToPitchXml(midi)}<duration>${durDiv}</duration><voice>1</voice>${typeXml}${head}${tech}</note>`;
      });
    }

    if (usedDiv < capacity) {
      const restDiv = capacity - usedDiv;
      notesXml += `<note><rest/><duration>${restDiv}</duration><voice>1</voice><type>quarter</type></note>`;
    }

    const attrs =
      mi === 0
        ? `<attributes><divisions>${DIVISIONS}</divisions><key><fifths>0</fifths></key>${timeSigXml(ts)}${clef}</attributes><direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempo}</per-minute></metronome></direction-type><sound tempo="${tempo}"/></direction>`
        : measure.ts
          ? `<attributes>${timeSigXml(ts)}</attributes>`
          : "";
    measures.push(`<measure number="${measureNum}">${attrs}${rehearsalMark}${notesXml}</measure>`);
  });

  if (!measures.length) {
    measures.push(
      `<measure number="1"><attributes><divisions>${DIVISIONS}</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>${clef}</attributes><note><rest/><duration>${4 * DIVISIONS}</duration><voice>1</voice><type>whole</type></note></measure>`,
    );
  }
  return measures.join("");
}

/**
 * Builds MusicXML from tab-canvas-v1 data, preserving beat durations and articulations.
 */
export function buildXmlFromTabData(
  title: string,
  data: TabData,
  rawLyrics = "",
  tempo = 120,
): string {
  const norm = normalizeTabData(data);
  const tracks = norm.tracks ?? [];

  const sectionMap = new Map<number, string>();
  const lyricsDoc = parseLyricsDocument(rawLyrics);
  for (const sec of lyricsDoc.sections) {
    const start = Math.max(1, Number(sec.startMeasure ?? 1));
    sectionMap.set(start, String(sec.type || "sec").toUpperCase());
  }

  const partList = tracks
    .map((tr, i) => {
      const pid = `P${i + 1}`;
      const name = escapeXml(tr.name || `Track ${i + 1}`);
      return `<score-part id="${pid}"><part-name>${name}</part-name></score-part>`;
    })
    .join("");

  const parts = tracks
    .map((tr, i) => {
      const pid = `P${i + 1}`;
      const body = buildPartMeasuresXml(tr, sectionMap, tempo);
      return `<part id="${pid}">${body}</part>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>${escapeXml(title)}</work-title></work>
  <part-list>${partList}</part-list>
  ${parts}
</score-partwise>`;
}

type XmlBeatEvent = {
  startDiv: number;
  durationDiv: number;
  notes: Array<{ midi: number; effects: TabEffect[]; beatEffects: TabEffect[]; isRest: boolean }>;
};

/**
 * Converts MusicXML to tab-canvas-v1 (beat-based), preserving durations where possible.
 */
function partToTrack(partEl: Element, partName: string, tabInst: TabInstrument): TabTrack {
  const canvasInst =
    tabInst === "bass" ? "bass" : tabInst === "keyboard" ? "keyboard" : "guitar";
  const tuning = tuningForInstrument(canvasInst);
  const nStr = tuning.length;

  const outMeasures: TabMeasure[] = [];
  let divisions = DIVISIONS;
  let prevString: number | null = null;

  const xmlMeasures = directChildElements(partEl, "measure");
  for (const measureEl of xmlMeasures) {
    const events: XmlBeatEvent[] = [];
    let posDiv = 0;
    let lastStart = 0;
    let current: XmlBeatEvent | null = null;
    let measureTs: [number, number] | undefined;

    for (const child of Array.from(measureEl.children)) {
      const tag = child.tagName.toLowerCase();
      if (tag === "attributes") {
        const d = Number(directChildText(child, "divisions"));
        if (Number.isFinite(d) && d > 0) divisions = d;
        const timeEl = directChildElements(child, "time")[0];
        if (timeEl) {
          const beats = Number(directChildText(timeEl, "beats"));
          const beatType = Number(directChildText(timeEl, "beat-type"));
          if (beats > 0 && beatType > 0) measureTs = [beats, beatType];
        }
        continue;
      }
      if (tag === "backup" || tag === "forward") {
        const d = Number(directChildText(child, "duration") || "0");
        posDiv += tag === "backup" ? -d : d;
        continue;
      }
      if (tag !== "note") continue;

      const isChord = directChildElements(child, "chord").length > 0;
      const isRest = directChildElements(child, "rest").length > 0;
      const durDiv = Math.max(1, Number(directChildText(child, "duration") || "0"));
      const fx = parseEffectsFromNote(child);
      const beatFx = fx.includes("pm") ? (["pm"] as TabEffect[]) : [];

      if (!isChord) {
        lastStart = posDiv;
        current = {
          startDiv: posDiv,
          durationDiv: durDiv,
          notes: [],
        };
        events.push(current);
      } else if (!current) {
        current = { startDiv: posDiv, durationDiv: durDiv, notes: [] };
        events.push(current);
      }

      if (isRest) {
        current!.notes.push({ midi: 0, effects: [], beatEffects: beatFx, isRest: true });
      } else {
        const pitch = directChildElements(child, "pitch")[0];
        if (pitch) {
          const midi = pitchToMidi(
            directChildText(pitch, "step"),
            Number.parseInt(directChildText(pitch, "alter"), 10) || 0,
            Number.parseInt(directChildText(pitch, "octave"), 10) || 4,
          );
          current!.notes.push({ midi, effects: fx.filter((f) => f !== "pm"), beatEffects: beatFx, isRest: false });
        }
      }

      if (!isChord) posDiv += durDiv;
    }

    const beats: TabBeat[] = events.length
      ? events.map((ev) => {
          const { dur, dotted } = divToTabDur(ev.durationDiv, divisions);
          const beat: TabBeat = {
            dur,
            dotted: dotted || undefined,
            notes: Array(nStr).fill(null),
            rest: ev.notes.every((n) => n.isRest),
            effects: Array(nStr).fill(null),
          };
          if (beat.rest) return beat;

          for (const n of ev.notes) {
            if (n.isRest) continue;
            const hit = pickLaneForMidi(n.midi, tuning, prevString);
            if (!hit) continue;
            beat.notes[hit.stringIdx] = hit.fret;
            if (n.effects.length) beat.effects![hit.stringIdx] = n.effects;
            if (n.beatEffects.length) beat.beatEffects = n.beatEffects;
            prevString = hit.stringIdx;
          }
          return beat;
        })
      : [emptyBeat("q", nStr)];

    outMeasures.push(measureTs ? { beats, ts: measureTs } : { beats });
  }

  if (!outMeasures.length) outMeasures.push({ beats: [emptyBeat("q", nStr)] });

  return {
    id: `t-${partName.replace(/\s+/g, "-").toLowerCase()}`,
    name: partName || "Track",
    instrument: /bass|bajo/i.test(partName) ? "bass" : canvasInst,
    measures: outMeasures,
  };
}

export function buildTabDataFromXml(
  xml: string,
  preferredInstrument?: TabInstrument,
): { instrument: string; data: TabData } {
  const doc = parseMusicXml(xml);
  const tabInst = preferredInstrument ?? "guitar";
  const parts = Array.from(doc.documentElement?.children || []).filter(
    (c) => c.tagName.toLowerCase() === "part",
  );
  const names = new Map<string, string>();
  doc.querySelectorAll("part-list > score-part").forEach((sp) => {
    const id = sp.getAttribute("id") || "";
    names.set(id, (sp.querySelector("part-name")?.textContent || "").trim());
  });

  if (!parts.length) throw new Error(t("musicxmlInvalid"));

  const tracks: TabTrack[] = parts.map((partEl, i) => {
    const id = partEl.getAttribute("id") || `P${i + 1}`;
    const partName = names.get(id) || `Track ${i + 1}`;
    return partToTrack(partEl, partName, tabInst);
  });

  const primary = tracks[0];
  const data = normalizeTabData({
    format: "tab-canvas-v1",
    tracks,
    activeTrack: 0,
  });

  return { instrument: primary.instrument, data };
}

function emptyBeat(dur: TabDur, nStr: number): TabBeat {
  return { dur, notes: Array(nStr).fill(null), rest: false };
}
