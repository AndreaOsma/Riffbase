/**
 * Measure-aligned lyrics document (v2) synced with tab/score measure count.
 */

import type { LyricsSection } from "../types/api";

export type LyricsDocumentV2 = {
  version: 2;
  measures: string[];
  sections: LyricsSection[];
};

const DEFAULT_MEASURE_COUNT = 16;

export function parseLyricsSections(raw: unknown): LyricsSection[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed as LyricsSection[];
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as LyricsDocumentV2).sections)) {
      return (parsed as LyricsDocumentV2).sections;
    }
  } catch {
    /* ignore */
  }
  return [];
}

export function isLyricsDocumentV2(raw: unknown): raw is LyricsDocumentV2 {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Boolean(
      parsed &&
        typeof parsed === "object" &&
        (parsed as LyricsDocumentV2).version === 2 &&
        Array.isArray((parsed as LyricsDocumentV2).measures),
    );
  } catch {
    return false;
  }
}

function splitSectionLines(text: string, measureCount: number): string[] {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd());
  while (lines.length < measureCount) lines.push("");
  return lines.slice(0, measureCount);
}

/** Build measure lines from legacy section array (startMeasure / measureCount). */
export function migrateSectionsToMeasures(
  sections: LyricsSection[],
  totalMeasures = DEFAULT_MEASURE_COUNT,
): string[] {
  const measures = Array.from({ length: Math.max(totalMeasures, DEFAULT_MEASURE_COUNT) }, () => "");
  if (!sections.length) return measures;

  let cursor = 1;
  for (const sec of sections) {
    const count = Math.max(1, Number(sec.measureCount ?? 4));
    const start = Math.max(1, Number(sec.startMeasure ?? cursor));
    const lines = splitSectionLines(String(sec.text || ""), count);
    for (let i = 0; i < count; i += 1) {
      const mi = start - 1 + i;
      if (mi >= 0 && mi < measures.length) {
        measures[mi] = lines[i] || "";
      }
    }
    cursor = start + count;
  }
  return measures;
}

export function normalizeSectionsTiming(sections: LyricsSection[]): LyricsSection[] {
  if (!sections.length) return [];
  let cursor = 1;
  return sections.map((sec) => {
    const count = Math.max(1, Number(sec.measureCount ?? 4));
    const start = Math.max(1, Number(sec.startMeasure ?? cursor));
    const next: LyricsSection = {
      ...sec,
      startMeasure: start,
      measureCount: count,
    };
    cursor = start + count;
    return next;
  });
}

export function parseLyricsDocument(raw: unknown, measureCountHint?: number): LyricsDocumentV2 {
  const hint = Math.max(measureCountHint ?? 0, DEFAULT_MEASURE_COUNT);
  if (typeof raw === "string" && isLyricsDocumentV2(raw)) {
    try {
      const doc = JSON.parse(raw) as LyricsDocumentV2;
      const sections = normalizeSectionsTiming(doc.sections || []);
      const want = Math.max(hint, sections.reduce((m, s) => {
        const end = (s.startMeasure ?? 1) + Math.max(1, s.measureCount ?? 1) - 1;
        return Math.max(m, end);
      }, 0), doc.measures?.length ?? 0);
      let measures = Array.from({ length: want }, (_, i) => String(doc.measures?.[i] ?? ""));
      const migrated = migrateSectionsToMeasures(sections, want);
      const hasMeasureText = measures.some((line) => String(line).trim());
      if (!hasMeasureText && sections.length) {
        measures = migrated;
      } else {
        measures = measures.map((line, i) => {
          const cur = String(line || "").trim();
          return cur || migrated[i] || "";
        });
      }
      return { version: 2, measures, sections };
    } catch {
      /* fall through */
    }
  }

  const sections = normalizeSectionsTiming(parseLyricsSections(raw));
  const measures = migrateSectionsToMeasures(sections, hint);
  return { version: 2, measures, sections };
}

export function serializeLyricsDocument(doc: LyricsDocumentV2): string {
  return JSON.stringify({
    version: 2,
    measures: doc.measures,
    sections: normalizeSectionsTiming(doc.sections),
  });
}

/** Fill empty measure lines from section texts (all sections visible at once). */
export function ensureMeasuresFilledFromSections(doc: LyricsDocumentV2): LyricsDocumentV2 {
  if (!doc.sections.length) return doc;
  const end = doc.sections.reduce((m, s) => {
    const start = Math.max(1, Number(s.startMeasure ?? 1));
    const count = Math.max(1, Number(s.measureCount ?? 1));
    return Math.max(m, start + count - 1);
  }, doc.measures.length);
  const want = Math.max(doc.measures.length, end);
  const migrated = migrateSectionsToMeasures(doc.sections, want);
  const measures = Array.from({ length: want }, (_, i) => {
    const cur = String(doc.measures[i] ?? "").trim();
    return cur || migrated[i] || "";
  });
  return { version: 2, measures, sections: doc.sections };
}

/** Section label for a 1-based measure index. */
export function sectionAtMeasure(
  doc: LyricsDocumentV2,
  measure1: number,
): { section: LyricsSection; index: number } | null {
  for (let i = 0; i < doc.sections.length; i += 1) {
    const sec = doc.sections[i];
    const start = Math.max(1, Number(sec.startMeasure ?? 1));
    const end = start + Math.max(1, Number(sec.measureCount ?? 1)) - 1;
    if (measure1 >= start && measure1 <= end) return { section: sec, index: i };
  }
  return null;
}

export function resizeMeasures(doc: LyricsDocumentV2, wantCount: number): LyricsDocumentV2 {
  const want = Math.max(1, wantCount);
  const measures = Array.from({ length: want }, (_, i) => doc.measures[i] ?? "");
  return { ...doc, measures };
}

export function updateSectionTiming(
  doc: LyricsDocumentV2,
  sectionIndex: number,
  startMeasure: number,
  measureCount: number,
): LyricsDocumentV2 {
  const sections = doc.sections.map((s, i) =>
    i === sectionIndex
      ? { ...s, startMeasure: Math.max(1, startMeasure), measureCount: Math.max(1, measureCount) }
      : s,
  );
  return { version: 2, measures: [...doc.measures], sections: normalizeSectionsTiming(sections) };
}

export function measuresToLegacySections(doc: LyricsDocumentV2): LyricsSection[] {
  return normalizeSectionsTiming(doc.sections).map((sec) => {
    const start = Math.max(1, Number(sec.startMeasure ?? 1));
    const count = Math.max(1, Number(sec.measureCount ?? 1));
    const lines: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const line = doc.measures[start - 1 + i] ?? "";
      lines.push(line);
    }
    return {
      ...sec,
      text: lines.join("\n").replace(/\n+$/, ""),
      startMeasure: start,
      measureCount: count,
    };
  });
}

/** Song profile editor: v2 measure docs, legacy arrays, and plain-text lyrics. */
export function loadProfileLyricsSections(rawLyrics: unknown): LyricsSection[] {
  if (Array.isArray(rawLyrics)) return rawLyrics as LyricsSection[];
  const asString = String(rawLyrics ?? "").trim();
  if (!asString) return [];

  if (isLyricsDocumentV2(asString)) {
    const doc = ensureMeasuresFilledFromSections(parseLyricsDocument(asString));
    const fromSections = measuresToLegacySections(doc);
    if (fromSections.some((sec) => String(sec.text || "").trim())) {
      return fromSections;
    }
    const measureText = doc.measures.map((line) => String(line || "").trim()).filter(Boolean).join("\n");
    if (measureText) {
      return [{
        type: "verse",
        voice: "all",
        repeats: 1,
        text: measureText,
        startMeasure: 1,
        measureCount: Math.max(1, doc.measures.length),
      }];
    }
  }

  const fromJson = parseLyricsSections(asString);
  if (fromJson.some((sec) => String(sec.text || "").trim())) {
    return fromJson;
  }
  if (fromJson.length) return fromJson;

  try {
    JSON.parse(asString);
    return [];
  } catch {
    return [{ type: "verse", voice: "all", repeats: 1, text: asString }];
  }
}
