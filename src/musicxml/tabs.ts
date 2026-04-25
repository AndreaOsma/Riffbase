/**
 * Parses textual TAB lanes and converts between TAB and MusicXML (MVP).
 * Score→TAB: picks the most coherent staff (multipart), drums in
 * HH/SD/BD/LT/HT/FT/CR/RD convention, strings with frets up to 30, and a
 * slight preference to avoid string jumps between consecutive notes.
 */

import { midiToPitchXml, pitchToMidi } from "./pitch";
import { directChildElements, directChildText, escapeXml, parseMusicXml } from "./xml-utils";

export type TabInstrument = "guitar" | "bass" | "drums" | "keyboard";

export type TabLane = {
  name: string;
  steps: string[];
};

const GUITAR_TUNING: Record<string, number> = { E: 64, B: 59, G: 55, D: 50, A: 45, E6: 40 };
const KEYBOARD_TUNING: Record<string, number> = { C5: 72, A4: 69, F4: 65, C4: 60 };
const BASS_TUNING: Record<string, number> = { G: 43, D: 38, A: 33, E: 28 };
const GUITAR_LANE_ORDER = ["E", "B", "G", "D", "A", "E6"] as const;
const KEYBOARD_LANE_ORDER = ["C5", "A4", "F4", "C4"] as const;
const BASS_LANE_ORDER = ["G", "D", "A", "E"] as const;

/** Same order as `tabOrderForInstrument("drums")` in tab-matrix + instrument-sim. */
const DRUM_TAB_ORDER = ["HH", "SD", "BD", "LT", "HT", "FT", "CR", "RD"] as const;

/**
 * Parses free-form TAB text into normalized lane rows.
 * Accepts `|` or `:` between the lane label and the step tokens.
 */
export function normalizeTabLines(raw: string): TabLane[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const m = line.match(/^([^|:]+)[|:](.+)$/);
      if (m) {
        const name = m[1].trim().toUpperCase();
        const body = m[2].trim();
        const steps = body
          .split(/\s+/)
          .map((x) => x.trim())
          .filter(Boolean)
          .map(normalizeTabToken);
        return { name, steps };
      }
      const steps = line
        .split(/\s+/)
        .map((x) => x.trim())
        .filter(Boolean)
        .map(normalizeTabToken);
      return { name: "", steps };
    })
    .filter((lane) => lane.steps.length > 0);
}

/**
 * Normalizes common free-form TAB tokens to a compact internal representation.
 * Keeps `x/o/*` hits, numeric frets, and turns visual separators into rests.
 */
function normalizeTabToken(token: string): string {
  const t = String(token || "").trim();
  if (!t) return "-";
  if (/^[|:]+$/.test(t)) return "-";
  if (/^[-_=~.]+$/.test(t)) return "-";
  const low = t.toLowerCase();
  if (low === "r" || low === "rest") return "-";
  if (low === "x" || low === "o" || low === "*") return low;
  if (/^\d+$/.test(t)) return t;
  const fretMatch = t.match(/\d+/);
  if (fretMatch) return fretMatch[0];
  return "-";
}

function tokenToFret(token: string): number | null {
  const t = token.trim();
  if (!t || t === "-" || t === "--" || t === "x") return null;
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 30) return null;
  return n;
}

/** Map user lane labels to canonical names (LT/HT vs T1/T2, etc.). */
function canonicalizeDrumLabel(raw: string): string {
  const u = raw.trim().toUpperCase();
  const alias: Record<string, string> = {
    T1: "LT",
    T2: "HT",
    SN: "SD",
    H: "HH",
    CH: "HH",
    K: "BD",
    KD: "BD",
    R: "RD",
    C: "CR",
    MT: "HT",
  };
  return alias[u] || u;
}

function mapDrumLane(name: string): { step: string; octave: number; notehead?: string } | null {
  const n = name.toUpperCase();
  if (n === "HH" || n === "H" || n === "CH") return { step: "G", octave: 5, notehead: "x" };
  if (n === "OH") return { step: "A", octave: 5, notehead: "x" };
  if (n === "SD" || n === "SN") return { step: "C", octave: 5 };
  if (n === "BD" || n === "K" || n === "KD") return { step: "F", octave: 4 };
  if (n === "LT" || n === "T1") return { step: "D", octave: 5 };
  if (n === "HT" || n === "T2" || n === "MT") return { step: "B", octave: 4 };
  if (n === "FT") return { step: "A", octave: 4 };
  if (n === "RD" || n === "R") return { step: "F", octave: 5, notehead: "x" };
  if (n === "CR" || n === "CY") return { step: "A", octave: 5, notehead: "x" };
  return null;
}

function buildStringTabXml(
  title: string,
  instrument: "guitar" | "bass" | "keyboard",
  lanes: TabLane[],
): string {
  const tuning = instrument === "guitar" ? GUITAR_TUNING : instrument === "bass" ? BASS_TUNING : KEYBOARD_TUNING;
  const laneOrder = instrument === "guitar" ? GUITAR_LANE_ORDER : instrument === "bass" ? BASS_LANE_ORDER : KEYBOARD_LANE_ORDER;

  const laneMap = new Map<string, number>();
  lanes.forEach((lane) => {
    const key =
      lane.name === "E" && instrument === "guitar" && laneMap.has("E") ? "E6" : lane.name;
    if (!laneMap.has(key) && key) laneMap.set(key, lanes.indexOf(lane));
  });
  const usedKeys = laneOrder.filter((k) => laneMap.has(k));
  if (!usedKeys.length) throw new Error("Invalid tab: missing string lanes.");

  const stepCount = Math.max(...usedKeys.map((k) => lanes[laneMap.get(k)!].steps.length));
  const totalSteps = Math.max(16, stepCount);
  const divisions = 4;
  const beatsPerMeasure = 4;
  const stepsPerMeasure = 16;
  const measures: string[] = [];

  for (let m = 0; m < Math.ceil(totalSteps / stepsPerMeasure); m++) {
    const start = m * stepsPerMeasure;
    const end = Math.min(totalSteps, start + stepsPerMeasure);
    let notesXml = "";
    for (let i = start; i < end; i++) {
      const chordNotes: string[] = [];
      usedKeys.forEach((k) => {
        const lane = lanes[laneMap.get(k)!];
        const tok = lane.steps[i] || "-";
        const fret = tokenToFret(tok);
        if (fret === null) return;
        const midi = (tuning as Record<string, number>)[k] + fret;
        chordNotes.push(midiToPitchXml(midi));
      });
      if (!chordNotes.length) {
        notesXml += `<note><rest/><duration>1</duration><voice>1</voice><type>16th</type></note>`;
        continue;
      }
      chordNotes.forEach((pitchXml, idx) => {
        notesXml += `<note>${idx > 0 ? "<chord/>" : ""}${pitchXml}<duration>1</duration><voice>1</voice><type>16th</type></note>`;
      });
    }
    const attrs =
      m === 0
        ? `<attributes><divisions>${divisions}</divisions><key><fifths>0</fifths></key><time><beats>${beatsPerMeasure}</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`
        : "";
    measures.push(`<measure number="${m + 1}">${attrs}${notesXml}</measure>`);
  }

  const partName = instrument === "guitar" ? "Guitarra" : instrument === "bass" ? "Bajo" : "Teclado";
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>${escapeXml(title)}</work-title></work>
  <part-list>
    <score-part id="P1"><part-name>${partName}</part-name></score-part>
  </part-list>
  <part id="P1">
    ${measures.join("")}
  </part>
</score-partwise>`;
}

function buildDrumTabXml(title: string, lanes: TabLane[]): string {
  const laneMap = new Map<string, TabLane>();
  lanes.forEach((lane) => {
    if (!lane.name) return;
    const key = canonicalizeDrumLabel(lane.name);
    if (!mapDrumLane(key)) return;
    const prev = laneMap.get(key);
    if (!prev || lane.steps.length > prev.steps.length) {
      laneMap.set(key, { name: key, steps: lane.steps });
    }
  });
  const used = [...laneMap.entries()];
  if (!used.length) throw new Error("Invalid drum tab: use lanes like HH|, SD|, BD|, LT|, HT|.");

  const stepCount = Math.max(...used.map(([, lane]) => lane.steps.length));
  const totalSteps = Math.max(16, stepCount);
  const stepsPerMeasure = 16;
  const measures: string[] = [];

  for (let m = 0; m < Math.ceil(totalSteps / stepsPerMeasure); m++) {
    const start = m * stepsPerMeasure;
    const end = Math.min(totalSteps, start + stepsPerMeasure);
    let notesXml = "";
    for (let i = start; i < end; i++) {
      const hits: string[] = [];
      used.forEach(([name, lane]) => {
        const tok = (lane.steps[i] || "-").toLowerCase();
        if (!(tok === "x" || tok === "o" || tok === "*")) return;
        const spec = mapDrumLane(name);
        if (!spec) return;
        const head = spec.notehead ? `<notehead>${spec.notehead}</notehead>` : "";
        hits.push(
          `<note><unpitched><display-step>${spec.step}</display-step><display-octave>${spec.octave}</display-octave></unpitched><duration>1</duration><voice>1</voice><type>16th</type>${head}</note>`,
        );
      });
      if (!hits.length) {
        notesXml += `<note><rest/><duration>1</duration><voice>1</voice><type>16th</type></note>`;
      } else {
        hits.forEach((xml, idx) => {
          notesXml += idx === 0 ? xml : xml.replace("<unpitched>", "<chord/><unpitched>");
        });
      }
    }
    const attrs =
      m === 0
        ? "<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>percussion</sign><line>2</line></clef></attributes>"
        : "";
    measures.push(`<measure number="${m + 1}">${attrs}${notesXml}</measure>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>${escapeXml(title)}</work-title></work>
  <part-list>
    <score-part id="P1"><part-name>Drums</part-name></score-part>
  </part-list>
  <part id="P1">
    ${measures.join("")}
  </part>
</score-partwise>`;
}

/**
 * Entry point: builds MusicXML from textual TAB lanes.
 */
export function buildXmlFromTab(
  title: string,
  instrument: TabInstrument,
  raw: string,
): string {
  const lanes = normalizeTabLines(raw);
  if (!lanes.length) throw new Error("Write tablature before generating.");
  if (instrument === "drums") return buildDrumTabXml(title, lanes);
  return buildStringTabXml(title, instrument, lanes);
}

function listPartElements(doc: Document): Element[] {
  const root = doc.documentElement;
  if (!root) return [];
  return Array.from(root.children).filter((c) => c.tagName.toLowerCase() === "part");
}

function scorePartNamesById(doc: Document): Map<string, string> {
  const map = new Map<string, string>();
  doc.querySelectorAll("part-list > score-part").forEach((sp) => {
    const id = sp.getAttribute("id") || "";
    const name = (sp.querySelector("part-name")?.textContent || "").trim();
    if (id) map.set(id, name);
  });
  return map;
}

function collectClefSignsInMeasures(measures: Element[]): Set<string> {
  const signs = new Set<string>();
  for (const measure of measures) {
    for (const attrs of directChildElements(measure, "attributes")) {
      for (const clef of directChildElements(attrs, "clef")) {
        const s = (directChildText(clef, "sign") || "").toLowerCase();
        if (s) signs.add(s);
      }
    }
  }
  return signs;
}

function scorePartFit(partEl: Element, partName: string, inst: TabInstrument): number {
  const name = partName.toLowerCase();
  const measures = directChildElements(partEl, "measure").slice(0, 6);
  const clefs = collectClefSignsInMeasures(measures);
  let unpitchedHits = 0;
  let pitchHits = 0;
  for (const m of measures) {
    for (const note of directChildElements(m, "note")) {
      if (directChildElements(note, "rest").length) continue;
      if (directChildElements(note, "unpitched").length) unpitchedHits += 1;
      else if (directChildElements(note, "pitch").length) pitchHits += 1;
    }
  }

  if (inst === "drums") {
    let s = unpitchedHits * 4;
    if (clefs.has("percussion")) s += 90;
    if (/drum|bater|perc|kit|battery/.test(name)) s += 120;
    if (/bass|bajo|guitar|piano|vocal|voz|sax|tromp|trumpet|violin|flute/.test(name)) s -= 40;
    return s;
  }
  if (inst === "bass") {
    let s = pitchHits * 2;
    if (clefs.has("f")) s += 85;
    if (/bajo|bass|fretless|contrabajo|double bass|contrabbasso/.test(name)) s += 130;
    if (/\bguitar\b/.test(name) && !/bass|bajo/.test(name)) s -= 70;
    if (/drum|bater|perc|kit/.test(name)) s -= 100;
    return s;
  }
  let s = pitchHits * 2;
  if (clefs.has("g") || clefs.has("treble")) s += 60;
  if (clefs.has("f") && !/bajo|bass/.test(name)) s += 10;
  if (/guitar|guitarra|gitarre|gitar|chitarra/.test(name)) s += 120;
  if (/bajo|bass|fretless/.test(name)) s -= 80;
  if (/drum|bater|perc|kit|piano|keyboard|teclado|organ|vocal|voz|choir|coro|string|violin|viola|cello|flute|sax/.test(name)) s -= 45;
  return s;
}

function selectBestPartEl(doc: Document, inst: TabInstrument): Element | null {
  const parts = listPartElements(doc);
  const names = scorePartNamesById(doc);
  if (!parts.length) return null;
  let best: Element | null = parts[0];
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const p of parts) {
    const id = p.getAttribute("id") || "";
    const sc = scorePartFit(p, names.get(id) || "", inst);
    if (sc > bestScore) {
      bestScore = sc;
      best = p;
    }
  }
  return best;
}

function inferDefaultInstrument(doc: Document): TabInstrument {
  const parts = listPartElements(doc);
  const names = scorePartNamesById(doc);
  if (!parts.length) return "guitar";
  let dMax = 0;
  let bMax = 0;
  let gMax = 0;
  for (const p of parts) {
    const id = p.getAttribute("id") || "";
    const n = names.get(id) || "";
    dMax = Math.max(dMax, scorePartFit(p, n, "drums"));
    bMax = Math.max(bMax, scorePartFit(p, n, "bass"));
    gMax = Math.max(gMax, scorePartFit(p, n, "guitar"));
  }
  if (dMax >= 50 && dMax >= bMax && dMax >= gMax) return "drums";
  if (bMax >= 55 && bMax >= gMax - 8) return "bass";
  return "guitar";
}

function pickLaneForMidi(
  midi: number,
  laneOrder: readonly string[],
  tuning: Record<string, number>,
  prevLane: string | null,
  opts: { preferredMaxFret: number; hardMaxFret: number; preferLowerOctave: boolean },
  blockedLanes?: Set<string>,
): { lane: string; fret: number } | null {
  const shifts = [0, -12, 12, -24, 24];
  const candidates: { lane: string; fret: number; shiftAbs: number; overPreferred: number }[] = [];
  for (const shift of shifts) {
    const shiftedMidi = midi + shift;
    for (const lane of laneOrder) {
      if (blockedLanes?.has(lane)) continue;
      const base = tuning[lane];
      const fret = shiftedMidi - base;
      if (fret < 0 || fret > opts.hardMaxFret) continue;
      candidates.push({
        lane,
        fret,
        shiftAbs: Math.abs(shift),
        overPreferred: Math.max(0, fret - opts.preferredMaxFret),
      });
    }
  }

  const pickFromPool = (
    pool: { lane: string; fret: number; shiftAbs: number; overPreferred: number }[],
  ): { lane: string; fret: number } | null => {
    if (!pool.length) return null;
    const minPenalty = Math.min(
      ...pool.map((c) => c.overPreferred * 100 + c.shiftAbs),
    );
    const tier = pool.filter((c) => (c.overPreferred * 100 + c.shiftAbs) <= minPenalty + 1);
    const stablePrev = prevLane && laneOrder.includes(prevLane) ? prevLane : null;
    if (stablePrev) {
      const pi = laneOrder.indexOf(stablePrev);
      tier.sort((a, b) => {
        const ad = Math.abs(laneOrder.indexOf(a.lane) - pi);
        const bd = Math.abs(laneOrder.indexOf(b.lane) - pi);
        if (ad !== bd) return ad - bd;
        if (a.overPreferred !== b.overPreferred) return a.overPreferred - b.overPreferred;
        if (a.shiftAbs !== b.shiftAbs) return a.shiftAbs - b.shiftAbs;
        if (a.fret !== b.fret) return a.fret - b.fret;
        return laneOrder.indexOf(a.lane) - laneOrder.indexOf(b.lane);
      });
      return tier[0] ?? null;
    }
    tier.sort(
      (a, b) =>
        a.overPreferred - b.overPreferred
        || a.shiftAbs - b.shiftAbs
        || a.fret - b.fret
        || laneOrder.indexOf(a.lane) - laneOrder.indexOf(b.lane),
    );
    return tier[0] ?? null;
  };

  const picked = pickFromPool(candidates);
  if (picked) return picked;

  let fallback: { lane: string; fret: number; distance: number } | null = null;
  for (const lane of laneOrder) {
    if (blockedLanes?.has(lane)) continue;
    const base = tuning[lane];
    const raw = midi - base - (opts.preferLowerOctave ? 12 : 0);
    const fret = Math.min(opts.hardMaxFret, Math.max(0, raw));
    const distance = Math.abs(raw - fret);
    if (!fallback || distance < fallback.distance) fallback = { lane, fret, distance };
  }
  return fallback ? { lane: fallback.lane, fret: fallback.fret } : null;
}

function candidatePositionsForMidi(
  midi: number,
  laneOrder: readonly string[],
  tuning: Record<string, number>,
  opts: { preferredMaxFret: number; hardMaxFret: number },
): Array<{ lane: string; fret: number; shiftAbs: number; overPreferred: number }> {
  const shifts = [0, -12, 12, -24, 24];
  const out: Array<{ lane: string; fret: number; shiftAbs: number; overPreferred: number }> = [];
  for (const shift of shifts) {
    const shiftedMidi = midi + shift;
    for (const lane of laneOrder) {
      const fret = shiftedMidi - tuning[lane];
      if (fret < 0 || fret > opts.hardMaxFret) continue;
      out.push({
        lane,
        fret,
        shiftAbs: Math.abs(shift),
        overPreferred: Math.max(0, fret - opts.preferredMaxFret),
      });
    }
  }
  out.sort((a, b) =>
    a.overPreferred - b.overPreferred
    || a.shiftAbs - b.shiftAbs
    || a.fret - b.fret
    || laneOrder.indexOf(a.lane) - laneOrder.indexOf(b.lane));
  return out;
}

function choosePlayableChordVoicing(
  midis: number[],
  laneOrder: readonly string[],
  tuning: Record<string, number>,
  opts: { preferredMaxFret: number; hardMaxFret: number },
): Array<{ lane: string; fret: number }> {
  const notes = midis.slice(0, laneOrder.length);
  if (!notes.length) return [];
  const perNote = notes.map((m) => candidatePositionsForMidi(m, laneOrder, tuning, opts).slice(0, 8));
  let bestScore = Number.POSITIVE_INFINITY;
  let best: Array<{ lane: string; fret: number }> = [];
  const used = new Set<string>();

  const dfs = (
    idx: number,
    acc: Array<{ lane: string; fret: number }>,
    minFret: number,
    maxFret: number,
    basePenalty: number,
  ): void => {
    if (idx >= perNote.length) {
      const span = Math.max(0, maxFret - minFret);
      const center = (minFret + maxFret) / 2;
      const score = basePenalty + span * 4 + center * 0.7;
      if (score < bestScore) {
        bestScore = score;
        best = acc.slice();
      }
      return;
    }
    for (const cand of perNote[idx]) {
      if (used.has(cand.lane)) continue;
      const nextMin = acc.length ? Math.min(minFret, cand.fret) : cand.fret;
      const nextMax = acc.length ? Math.max(maxFret, cand.fret) : cand.fret;
      const nextSpan = nextMax - nextMin;
      // Prune impossible grips early (bass stricter than guitar).
      const isBassLayout = laneOrder.length <= 4;
      if (nextSpan > (isBassLayout ? 4 : 6)) continue;
      const nextPenalty = basePenalty + cand.overPreferred * 12 + cand.shiftAbs * 0.5;
      if (nextPenalty >= bestScore) continue;
      used.add(cand.lane);
      acc.push({ lane: cand.lane, fret: cand.fret });
      dfs(idx + 1, acc, nextMin, nextMax, nextPenalty);
      acc.pop();
      used.delete(cand.lane);
    }
  };

  dfs(0, [], 0, 0, 0);
  return best;
}

type PendingPitch = { midi: number; isChord: boolean };

function selectBassPitchGroup(pending: PendingPitch[]): PendingPitch[] {
  if (pending.length <= 1) return pending;
  // For bass, keep musically usable voicings:
  // - prioritize lowest note (anchor)
  // - allow at most one close upper tone (<= 7 semitones) as a double-stop
  const sorted = [...pending].sort((a, b) => a.midi - b.midi);
  const root = sorted[0];
  const upper = sorted.find((n) => n !== root && n.midi - root.midi <= 7);
  return upper ? [root, upper] : [root];
}

function createLaneState(names: readonly string[]): Map<string, string[]> {
  const lanes = new Map<string, string[]>();
  names.forEach((name) => lanes.set(name, []));
  return lanes;
}

function pushEmptyStep(lanes: Map<string, string[]>): number {
  lanes.forEach((steps) => steps.push("-"));
  return (lanes.values().next().value as string[]).length - 1;
}

function parseDrumLineName(step: string, octave: number, notehead: string): string {
  const nh = notehead.toLowerCase();
  if (step === "G" && octave >= 5 && nh === "x") return "HH";
  if (step === "F" && octave >= 5 && nh === "x") return "RD";
  if (step === "A" && octave >= 5 && nh === "x") return "CR";
  if (step === "C" && octave >= 5) return "SD";
  if (step === "F" && octave <= 4) return "BD";
  if (step === "D" && octave >= 5) return "LT";
  if (step === "B" && octave <= 4) return "HT";
  if (step === "A" && octave <= 4) return "FT";
  return "HH";
}

/**
 * Converts MusicXML to textual TAB (MVP) for guitar, bass, or drums.
 * One TAB step per articulated slice (acordes comparten columna).
 */
export function buildTabFromXml(
  xml: string,
  preferredInstrument?: TabInstrument,
): { instrument: TabInstrument; tabText: string } {
  const doc = parseMusicXml(xml);
  const instrument = preferredInstrument ?? inferDefaultInstrument(doc);
  const partEl = selectBestPartEl(doc, instrument);
  const measures = partEl ? directChildElements(partEl, "measure") : [];

  if (instrument === "drums") {
    const lanes = createLaneState(DRUM_TAB_ORDER);
    measures.forEach((measure) => {
      let currentStep = -1;
      directChildElements(measure, "note").forEach((noteEl) => {
        const isChord = directChildElements(noteEl, "chord").length > 0;
        if (!isChord || currentStep < 0) currentStep = pushEmptyStep(lanes);
        const isRest = directChildElements(noteEl, "rest").length > 0;
        if (isRest) return;
        const unpitched = directChildElements(noteEl, "unpitched")[0];
        if (!unpitched) return;
        const st = directChildText(unpitched, "display-step") || "G";
        const octave = Number.parseInt(directChildText(unpitched, "display-octave"), 10) || 5;
        const notehead = directChildText(noteEl, "notehead").toLowerCase();
        const laneName = parseDrumLineName(st.toUpperCase(), octave, notehead);
        const lane = lanes.get(laneName);
        if (lane) lane[currentStep] = "x";
      });
    });
    const tabText = DRUM_TAB_ORDER.map((name) => `${name}| ${(lanes.get(name) || []).join(" ")}`).join("\n");
    return { instrument, tabText };
  }

  const laneOrder = instrument === "guitar" ? GUITAR_LANE_ORDER : BASS_LANE_ORDER;
  const tuning = instrument === "guitar" ? GUITAR_TUNING : BASS_TUNING;
  const laneOpts =
    instrument === "bass"
      ? { preferredMaxFret: 8, hardMaxFret: 14, preferLowerOctave: true }
      : { preferredMaxFret: 14, hardMaxFret: 20, preferLowerOctave: false };
  const lanes = createLaneState(laneOrder);
  let prevLane: string | null = null;
  const flushPitchGroup = (pending: PendingPitch[], currentStep: number): void => {
    if (!pending.length) return;
    const normalizedPending =
      instrument === "bass" ? selectBassPitchGroup(pending) : pending;
    if (normalizedPending.length > 1) {
      const voicing = choosePlayableChordVoicing(
        normalizedPending.map((n) => n.midi),
        laneOrder,
        tuning,
        laneOpts,
      );
      if (voicing.length) {
        for (const target of voicing) {
          const lane = lanes.get(target.lane);
          if (!lane) continue;
          lane[currentStep] = String(target.fret);
        }
        return;
      }
    }
    const usedLanes = new Set<string>();
    for (const pendingNote of normalizedPending) {
      const target = pickLaneForMidi(pendingNote.midi, laneOrder, tuning, prevLane, laneOpts, usedLanes);
      if (!target) continue;
      const lane = lanes.get(target.lane);
      if (!lane) continue;
      lane[currentStep] = String(target.fret);
      usedLanes.add(target.lane);
      if (!pendingNote.isChord) prevLane = target.lane;
    }
  };
  measures.forEach((measure) => {
    let currentStep = -1;
    let pendingPitches: PendingPitch[] = [];
    directChildElements(measure, "note").forEach((noteEl) => {
      const isChord = directChildElements(noteEl, "chord").length > 0;
      if (!isChord || currentStep < 0) {
        if (currentStep >= 0) flushPitchGroup(pendingPitches, currentStep);
        pendingPitches = [];
        currentStep = pushEmptyStep(lanes);
      }
      const isRest = directChildElements(noteEl, "rest").length > 0;
      if (isRest) return;
      const pitch = directChildElements(noteEl, "pitch")[0];
      if (!pitch) return;
      const step = directChildText(pitch, "step") || "C";
      const alter = Number.parseInt(directChildText(pitch, "alter"), 10) || 0;
      const octave = Number.parseInt(directChildText(pitch, "octave"), 10) || 4;
      const midi = pitchToMidi(step, alter, octave);
      pendingPitches.push({ midi, isChord });
    });
    if (currentStep >= 0) flushPitchGroup(pendingPitches, currentStep);
  });

  const tabText = [...laneOrder]
    .map((name) => `${name}| ${(lanes.get(name) || []).join(" ")}`)
    .join("\n");
  return { instrument, tabText };
}
