/**
 * Tab canvas document model (tab-canvas-v1): multi-track, effects, normalization.
 */

export type TabDur = "w" | "h" | "q" | "e" | "s" | "t" | "f";

/** Toolbar labels (denominator): avoids SMuFL glyphs that fail in UI fonts. */
export const TAB_DUR_LABEL: Record<TabDur, string> = {
  w: "1",
  h: "2",
  q: "4",
  e: "8",
  s: "16",
  t: "32",
  f: "64",
};

export const TAB_DUR_TOOLTIPS: Record<TabDur, string> = {
  w: "Redonda",
  h: "Blanca",
  q: "Negra",
  e: "Corchea",
  s: "Semicorchea",
  t: "Fusa",
  f: "Semifusa",
};

const ALPHATEX_DURATION: Record<TabDur, string> = { w: "1", h: "2", q: "4", e: "8", s: "16", t: "32", f: "64" };

/** AlphaTex beat duration token (colon prefix added by exporter). alphaTex only accepts numbers. */
export function alphaTexDurationToken(dur: TabDur): string {
  return ALPHATEX_DURATION[dur] ?? "4";
}

export type TabTimeSig = [number, number];

export interface TabBeat {
  dur: TabDur;
  notes: (number | null)[];
  rest: boolean;
  dotted?: boolean;
  /** Chord symbol shown above the beat (TuxGuitar-style). */
  chord?: string;
  effects?: (TabEffect[] | null)[];
  beatEffects?: TabEffect[];
}

export interface TabMeasure {
  beats: TabBeat[];
  ts?: TabTimeSig;
}

export type TabEffect =
  | "h"
  | "p"
  | "s/"
  | "s\\"
  | "~"
  | "pm"
  | "T"
  | "b"
  | { b: number }
  | { nh: true }
  | { ah: true }
  | { ph: true };

export interface TabTrack {
  id: string;
  name: string;
  instrument: string;
  measures: TabMeasure[];
  muted?: boolean;
}

export interface TabData {
  format: "tab-canvas-v1";
  /** Legacy single-track fields (migrated to tracks[] on load). */
  instrument?: string;
  measures?: TabMeasure[];
  tracks?: TabTrack[];
  activeTrack?: number;
}

const TUNING_STRINGS: Record<string, number> = {
  guitar: 6,
  bass: 4,
  guitar7: 7,
  bass5: 5,
  keyboard: 8,
  drums: 8,
  harmonica: 1,
  vocal: 1,
};

export function stringCountForInstrument(inst: string): number {
  return TUNING_STRINGS[inst] ?? 6;
}

export function normalizeTabData(raw: TabData): TabData {
  if (raw.tracks?.length) {
    return {
      format: "tab-canvas-v1",
      tracks: raw.tracks,
      activeTrack: Math.min(raw.activeTrack ?? 0, raw.tracks.length - 1),
    };
  }
  const inst = raw.instrument || "guitar";
  const nStr = stringCountForInstrument(inst);
  const measures = raw.measures?.length
    ? raw.measures
    : [{ beats: [{ dur: "q" as TabDur, notes: Array(nStr).fill(null), rest: false }] }];
  return {
    format: "tab-canvas-v1",
    tracks: [
      {
        id: "t1",
        name: inst.startsWith("bass") ? "Bass" : "Guitar",
        instrument: inst,
        measures,
      },
    ],
    activeTrack: 0,
  };
}

export function getActiveTrackIndex(data: TabData): number {
  const norm = normalizeTabData(data);
  return norm.activeTrack ?? 0;
}

export function getActiveTrack(data: TabData): TabTrack {
  const norm = normalizeTabData(data);
  const idx = norm.activeTrack ?? 0;
  return norm.tracks![idx];
}

export function migrateLegacyEffects(effects: unknown[] | null | undefined): (TabEffect[] | null)[] | undefined {
  if (!effects) return undefined;
  return effects.map((cell) => {
    if (!cell || !Array.isArray(cell)) return null;
    return cell.map((fx) => {
      if (typeof fx === "string") return fx as TabEffect;
      if (fx && typeof fx === "object") return fx as TabEffect;
      return "b";
    });
  });
}

export function bendAlterFromEffects(effects: TabEffect[]): number {
  for (const fx of effects) {
    if (fx === "b") return 2;
    if (typeof fx === "object" && "b" in fx) return Math.max(1, Math.min(12, fx.b));
  }
  return 0;
}

export function effectDisplaySuffix(effects: TabEffect[]): string {
  let s = "";
  if (effects.includes("h")) s += "ʰ";
  if (effects.includes("p")) s += "ᵖ";
  if (effects.includes("T")) s += "Ⓣ";
  const bend = bendAlterFromEffects(effects);
  if (bend) s += `↑${bend}`;
  else if (effects.includes("b")) s += "↑";
  if (effects.some((fx) => typeof fx === "object" && "nh" in fx)) s += "◊";
  if (effects.some((fx) => typeof fx === "object" && "ah" in fx)) s += "◇";
  if (effects.some((fx) => typeof fx === "object" && "ph" in fx)) s += "⊗";
  if (effects.includes("~")) s += "〜";
  if (effects.includes("s/")) s += "/";
  if (effects.includes("s\\")) s += "\\";
  return s;
}

export function alphaTexFxFromEffects(effects: TabEffect[]): string[] {
  const atFx: string[] = [];
  if (effects.includes("h")) atFx.push("h");
  if (effects.includes("p")) atFx.push("p");
  const bend = bendAlterFromEffects(effects);
  if (bend) atFx.push(`b(${bend})`);
  if (effects.includes("~")) atFx.push("v");
  if (effects.includes("s/") || effects.includes("s\\")) atFx.push("ss");
  if (effects.includes("T")) atFx.push("lht");
  if (effects.some((fx) => typeof fx === "object" && ("nh" in fx || "ah" in fx || "ph" in fx))) atFx.push("ah");
  return atFx;
}

export function toAlphaTexForTrack(track: TabTrack, tempo: number, includeHeader: boolean): string {
  const lines: string[] = [];
  if (includeHeader) lines.push(`\\title "${track.name}"`, `\\tempo ${tempo}`, ".");
  for (const measure of track.measures) {
    const parts: string[] = [];
    for (const beat of measure.beats) {
      const dot = beat.dotted ? "." : "";
      const dur = `:${alphaTexDurationToken(beat.dur)}${dot}`;
      if (beat.rest) {
        parts.push(`${dur} r`);
        continue;
      }
      const hasPm = beat.beatEffects?.includes("pm");
      const active: string[] = [];
      for (let i = 0; i < beat.notes.length; i++) {
        const n = beat.notes[i];
        if (n === null) continue;
        const fret = n === -1 ? "x" : String(n);
        const effs = (beat.effects?.[i] ?? []) as TabEffect[];
        const atFx = alphaTexFxFromEffects(effs);
        if (hasPm) atFx.push("pm");
        const fxStr = atFx.length ? `{${atFx.join(" ")}}` : "";
        active.push(`${fret}.${i + 1}${fxStr}`);
      }
      if (!active.length) {
        parts.push(`${dur} r`);
        continue;
      }
      const chord = active.length === 1 ? active[0] : `(${active.join(" ")})`;
      parts.push(`${dur} ${chord}`);
    }
    lines.push(`${parts.join(" ")} |`);
  }
  return lines.join("\n");
}

export function toMultiTrackAlphaTex(data: TabData, tempo = 120): string {
  const norm = normalizeTabData(data);
  const tracks = norm.tracks ?? [];
  if (!tracks.length) return "";
  const lines: string[] = [`\\title "Tab"`, `\\tempo ${tempo}`];
  tracks.forEach((tr, i) => {
    lines.push(i === 0 ? "." : `\\track "${tr.name.replace(/"/g, "'")}"`);
    lines.push(
      ...toAlphaTexForTrack(tr, tempo, false)
        .split("\n")
        .filter((l) => l.trim()),
    );
  });
  return lines.join("\n");
}
