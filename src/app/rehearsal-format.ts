/** Lyrics / section helpers for rehearsal UI and teleprompter. */
import { t } from "../i18n";
import { parseTabMatrix, serializeTabMatrix, TAB_STEPS_PER_MEASURE } from "../utils/tab-matrix";
import type { TabInstrument } from "../musicxml/tabs";

function readSectionRepeats(sec: unknown): number {
  if (!sec || typeof sec !== "object") return 1;
  const raw = (sec as { repeat?: unknown; repeats?: unknown; times?: unknown }).repeat
    ?? (sec as { repeat?: unknown; repeats?: unknown; times?: unknown }).repeats
    ?? (sec as { repeat?: unknown; repeats?: unknown; times?: unknown }).times;
  const parsed = Number.parseInt(String(raw ?? "1"), 10);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(12, parsed)) : 1;
}

export function formatLyricsForTeleprompter(rawLyrics: unknown): string {
  if (!rawLyrics || typeof rawLyrics !== "string") return t("songProfileNoLyricsTele");
  try {
    const parsed = JSON.parse(rawLyrics);
    if (!Array.isArray(parsed)) return rawLyrics;
    const formatted = parsed
      .flatMap((sec: { type?: string; text?: string }) => {
        const repeats = readSectionRepeats(sec);
        return Array.from({ length: repeats }, (_, idx) => {
          const label = String(sec?.type || "seccion").toUpperCase();
          const text = String(sec?.text || "").trim();
          if (!text) return "";
          const suffix = repeats > 1 ? ` · ${idx + 1}/${repeats}` : "";
          return `[${label}${suffix}]\n${text}`;
        });
      })
      .filter(Boolean)
      .join("\n\n");
    return formatted || t("songProfileNoLyricsTele");
  } catch {
    return rawLyrics || t("songProfileNoLyricsTele");
  }
}

export function buildSectionRanges(
  rawLyrics: unknown
): Array<{ label: string; startMeasure: number; endMeasure: number }> {
  if (!rawLyrics || typeof rawLyrics !== "string") return [];
  try {
    const parsed = JSON.parse(rawLyrics);
    if (!Array.isArray(parsed)) return [];
    let cursor = 1;
    return parsed.flatMap((sec: { measure?: string; voice?: string; type?: string }, idx: number) => {
      const measureCount = Math.max(1, Number.parseInt(String(sec?.measure ?? "1"), 10) || 1);
      const voiceLabel = String(sec?.voice || "").trim();
      const repeats = readSectionRepeats(sec);
      const base = `${String(sec?.type || "section").toUpperCase()}${voiceLabel ? ` · ${voiceLabel.toUpperCase()}` : ""} ${idx + 1}`;
      return Array.from({ length: repeats }, (_, repeatIdx) => {
        const label = repeats > 1 ? `${base} · ${repeatIdx + 1}/${repeats}` : base;
        const range = { label, startMeasure: cursor, endMeasure: cursor + measureCount - 1 };
        cursor += measureCount;
        return range;
      });
    });
  } catch {
    return [];
  }
}

export function buildTabForTeleprompter(
  rawLyrics: unknown,
  tabRaw: string,
  instrument: TabInstrument,
): string {
  const tabText = String(tabRaw || "").trim();
  if (!tabText) return t("scoreTabDash");
  const sections = buildSectionRanges(rawLyrics);
  if (!sections.length) return tabText;
  const matrix = parseTabMatrix(tabText, instrument);
  const chunks: string[] = [];
  sections.forEach((sec) => {
    const startIdx = Math.max(0, (sec.startMeasure - 1) * TAB_STEPS_PER_MEASURE);
    const endIdx = Math.max(startIdx, sec.endMeasure * TAB_STEPS_PER_MEASURE - 1);
    const clip = {
      order: [...matrix.order],
      rows: new Map<string, string[]>(),
      length: 0,
    };
    matrix.order.forEach((lane) => {
      const row = matrix.rows.get(lane) || [];
      const sliced = row.slice(startIdx, Math.min(row.length, endIdx + 1));
      clip.rows.set(lane, sliced.length ? sliced : ["-"]);
      clip.length = Math.max(clip.length, sliced.length);
    });
    chunks.push(`[${sec.label}]\n${serializeTabMatrix(clip)}`);
  });
  return chunks.join("\n\n");
}
