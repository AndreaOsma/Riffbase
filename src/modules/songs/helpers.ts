/**
 * Song list helpers: lyrics formatting, best audio URL, tab preview grid.
 */

import { formatTime } from "../../utils/format-time";
import { escapeHtml } from "../../utils/sanitize";
import { t } from "../../i18n";
import type { LyricsSection, RecordingRow } from "../../types/api";

export { renderTabPreviewGrid } from "../../utils/tab-preview-grid";
export type { TabPreviewGridOptions } from "../../utils/tab-preview-grid";

export const formatLyrics = (raw: string): string => {
  try {
    if (!raw || raw.trim() === "") return "(No lyrics)";
    let parsed: LyricsSection[];
    try {
      parsed = JSON.parse(raw);
    } catch {
      return `<div class="lyrics-plain">${escapeHtml(raw)}</div>`;
    }

    if (!Array.isArray(parsed)) return escapeHtml(raw);

    return parsed
      .flatMap((sec) => {
        const rawRepeats = sec?.repeat ?? sec?.repeats ?? sec?.times ?? 1;
        const repeats = Math.max(1, Math.min(12, Number.parseInt(String(rawRepeats), 10) || 1));

        return Array.from({ length: repeats }, (_, idx) => {
          const type = String(sec?.type || "verso").toUpperCase();
          const voice = String(sec?.voice || "all").toLowerCase();
          const repeatTag = repeats > 1 ? ` <span class="lyrics-repeat-tag">x${idx + 1}/${repeats}</span>` : "";

          return `
            <div class="lyrics-block voice-${voice}">
              <header class="lyrics-section-header">
                <span class="lyrics-type-label">${escapeHtml(type)}</span>
                <span class="lyrics-voice-badge">${escapeHtml(voice.toUpperCase())}</span>
                ${repeatTag}
              </header>
              <div class="lyrics-text-content">${escapeHtml(sec?.text || "").replace(/\n/g, "<br/>")}</div>
            </div>
          `;
        });
      })
      .join("");
  } catch {
    return `<div class="lyrics-plain">${escapeHtml(raw || "(No lyrics)")}</div>`;
  }
};

export const getBestAudioUrl = (song: {
  recordings?: RecordingRow[];
  preview_audio_url?: string | null;
}): string | null => {
  const preview = String(song.preview_audio_url || "").trim();
  if (preview) return preview;
  if (!song.recordings || !song.recordings.length) return null;
  const pref = song.recordings.find((r) => r.is_preferred && String(r.url || "").trim());
  if (pref?.url) return pref.url;
  const master = song.recordings.find(
    (r) => String(r.recording_type || "").trim().toLowerCase() === "master" && String(r.url || "").trim(),
  );
  if (master?.url) return master.url;
  const any = song.recordings.find((r) => String(r.url || "").trim());
  return any?.url || null;
};

/** Inline Original / Cover label for song list rows (matches DB values Original, Cover). */
export function songTypeListMarkup(
  songType: string | null | undefined,
  fontSize = "0.66rem",
): string {
  const norm = String(songType || "").trim().toLowerCase();
  const label =
    norm === "cover" ? t("songsTypeCover") : norm === "original" ? t("songsTypeOriginal") : "";
  if (!label) return "";
  return `<span class="song-type-list-label" style="font-size:${fontSize}; color:var(--muted); flex-shrink:0;">${escapeHtml(label)}</span>`;
}

/** Parses a "m:ss" or "mm:ss" user input into whole seconds, or null if
 * blank/unparseable — used by the quick song-create prompt. */
export function parseMmSsDuration(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const m = trimmed.match(/^(\d+):([0-5]?\d)$/);
  if (!m) return null;
  const minutes = Number(m[1]);
  const seconds = Number(m[2]);
  const total = minutes * 60 + seconds;
  return total > 0 ? total : null;
}

/** Compact m:ss label for song list rows when duration_seconds is set. */
export function songDurationListMarkup(
  durationSeconds: number | null | undefined,
  fontSize = "0.66rem",
): string {
  const n = Number(durationSeconds);
  if (!Number.isFinite(n) || n <= 0) return "";
  return `<span class="song-duration-list-label" style="font-size:${fontSize}; color:var(--muted); flex-shrink:0;">${formatTime(n)}</span>`;
}
