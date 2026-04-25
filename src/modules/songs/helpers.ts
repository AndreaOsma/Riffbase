/**
 * Song list helpers: lyrics formatting, best audio URL, tab preview grid.
 */

import { escapeHtml } from "../../utils/sanitize";

export { renderTabPreviewGrid } from "../../utils/tab-preview-grid";
export type { TabPreviewGridOptions } from "../../utils/tab-preview-grid";

/**
 * Turns structured lyrics JSON into readable HTML with section headings.
 */
export const formatLyrics = (raw: string): string => {
  try {
    if (!raw || raw.trim() === "") return "(No lyrics)";
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return escapeHtml(raw);
    return parsed
      .flatMap((sec) => {
        const rawRepeats = sec?.repeat ?? sec?.repeats ?? sec?.times ?? 1;
        const repeats = Math.max(1, Math.min(12, Number.parseInt(String(rawRepeats), 10) || 1));
        return Array.from({ length: repeats }, (_, idx) => {
          const voice = String(sec?.voice || "").trim();
          const voiceTag = voice ? ` <span class="voice-tag voice-tag-${escapeHtml(voice.toLowerCase())}">${escapeHtml(voice.toUpperCase())}</span>` : "";
          const repeatTag = repeats > 1 ? ` <span class="voice-tag">x${idx + 1}/${repeats}</span>` : "";
          return `<strong>${escapeHtml(String(sec?.type || "?").toUpperCase())}${voiceTag}${repeatTag}</strong>\n${escapeHtml(sec?.text || "")}`;
        });
      })
      .join("\n\n");
  } catch {
    return escapeHtml(raw || "(No lyrics)");
  }
};

/**
 * Picks the best recording URL: preferred flag wins, else most recent.
 */
export const getBestAudioUrl = (song: any): string | null => {
  if (!song.recordings || !song.recordings.length) return null;
  const pref = song.recordings.find((r: any) => r.is_preferred);
  if (pref) return pref.url;
  return song.recordings[0].url;
};

