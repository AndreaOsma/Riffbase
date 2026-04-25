/**
 * Lyrics and duration formatting helpers for setlist performance overlays.
 */

import { transposeTextChords } from "../../utils/music";

export function formatDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatLyricsForPerformance(raw: string, semitones: number): string {
  if (!raw) return "No lyrics";
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return transposeTextChords(raw, semitones);
    return parsed.map((sec: any) => {
      const type = String(sec?.type || "?").toUpperCase();
      const voice = String(sec?.voice || "").trim();
      const text = transposeTextChords(String(sec?.text || ""), semitones);
      return `[${type}${voice ? ` · ${voice.toUpperCase()}` : ""}]\n${text}`;
    }).join("\n\n");
  } catch {
    return transposeTextChords(raw, semitones);
  }
}
