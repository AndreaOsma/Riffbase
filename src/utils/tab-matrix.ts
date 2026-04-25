/**
 * Fretboard/string matrix utilities used by TAB simulation.
 */

import type { TabInstrument } from "../musicxml/tabs";

export const TAB_STEPS_PER_MEASURE = 16;
export const TAB_MIN_STEPS = 16;
export const TAB_GUITAR_ORDER = ["E", "B", "G", "D", "A", "E6"] as const;
export const TAB_BASS_ORDER = ["G", "D", "A", "E"] as const;
export const TAB_KEYBOARD_ORDER = ["C5", "A4", "F4", "C4"] as const;

export type TabMatrix = {
  order: string[];
  rows: Map<string, string[]>;
  length: number;
};

const GUITAR_CHORD_SHAPES: Record<string, readonly string[]> = {
  C: ["0", "1", "0", "2", "3", "x"],
  Cm: ["3", "4", "5", "5", "3", "x"],
  D: ["2", "3", "2", "0", "x", "x"],
  Dm: ["1", "3", "2", "0", "x", "x"],
  E: ["0", "0", "1", "2", "2", "0"],
  Em: ["0", "0", "0", "2", "2", "0"],
  F: ["1", "1", "2", "3", "3", "1"],
  G: ["3", "0", "0", "0", "2", "3"],
  A: ["0", "2", "2", "2", "0", "x"],
  Am: ["0", "1", "2", "2", "0", "x"],
  B: ["2", "4", "4", "4", "2", "x"],
  Bm: ["2", "3", "4", "4", "2", "x"],
  C7: ["0", "1", "3", "2", "3", "x"],
  D7: ["2", "1", "2", "0", "x", "x"],
  E7: ["0", "0", "1", "0", "2", "0"],
  A7: ["0", "2", "0", "2", "0", "x"],
  G7: ["1", "0", "0", "0", "2", "3"],
};

const BASS_CHORD_SHAPES: Record<string, readonly string[]> = {
  C: ["-", "-", "3", "-"],
  D: ["-", "-", "5", "-"],
  E: ["-", "-", "-", "0"],
  F: ["-", "-", "-", "1"],
  G: ["-", "-", "-", "3"],
  A: ["-", "-", "0", "-"],
  B: ["-", "-", "2", "-"],
  Cm: ["-", "-", "3", "-"],
  Dm: ["-", "-", "5", "-"],
  Em: ["-", "-", "-", "0"],
  Fm: ["-", "-", "-", "1"],
  Gm: ["-", "-", "-", "3"],
  Am: ["-", "-", "0", "-"],
  Bm: ["-", "-", "2", "-"],
};

export function tabOrderForInstrument(instrument: TabInstrument): string[] {
  if (instrument === "bass") return [...TAB_BASS_ORDER];
  if (instrument === "drums") return ["HH", "SD", "BD", "LT", "HT", "FT", "CR", "RD"];
  if (instrument === "keyboard") return [...TAB_KEYBOARD_ORDER];
  return [...TAB_GUITAR_ORDER];
}

export function tabDisplayLabel(key: string): string {
  return key === "E6" ? "E" : key;
}

export function parseTabMatrix(raw: string, instrument: TabInstrument): TabMatrix {
  const order = tabOrderForInstrument(instrument);
  const rows = new Map<string, string[]>();
  const counters = new Map<string, number>();
  const lines = String(raw || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  lines.forEach((line) => {
    const m = line.match(/^([^|:]+)[|:](.*)$/);
    const name = (m?.[1] || "").trim().toUpperCase();
    if (!name) return;
    const key =
      name === "E" && instrument === "guitar" ? ((counters.get("E") || 0) > 0 ? "E6" : "E") : name;
    counters.set(name, (counters.get(name) || 0) + 1);
    if (!order.includes(key)) return;
    const tokens = String(m?.[2] || "")
      .trim()
      .split(/\s+/)
      .map((tkn) => tkn.trim())
      .filter(Boolean);
    rows.set(key, tokens);
  });
  const maxLen = Math.max(TAB_MIN_STEPS, ...order.map((lane) => (rows.get(lane) || []).length));
  order.forEach((lane) => {
    const existing = rows.get(lane) || [];
    while (existing.length < maxLen) existing.push("-");
    rows.set(lane, existing);
  });
  return { order, rows, length: maxLen };
}

export function serializeTabMatrix(matrix: TabMatrix): string {
  return matrix.order
    .map((lane) => `${tabDisplayLabel(lane)}| ${(matrix.rows.get(lane) || []).join(" ")}`)
    .join("\n");
}

export function expandTabMatrixToStep(matrix: TabMatrix, step: number): void {
  const wanted = Math.max(matrix.length, step + 1);
  if (wanted <= matrix.length) return;
  const nextLen = Math.max(wanted, Math.ceil(wanted / TAB_STEPS_PER_MEASURE) * TAB_STEPS_PER_MEASURE);
  matrix.order.forEach((lane) => {
    const row = matrix.rows.get(lane) || [];
    while (row.length < nextLen) row.push("-");
    matrix.rows.set(lane, row);
  });
  matrix.length = nextLen;
}

export function chordShapeForInstrument(instrument: TabInstrument, chord: string): readonly string[] | null {
  if (instrument === "bass") return BASS_CHORD_SHAPES[chord] || null;
  if (instrument === "drums") return null;
  return GUITAR_CHORD_SHAPES[chord] || null;
}
