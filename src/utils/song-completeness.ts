/**
 * Shared song production checklist rules (song profile + tasks list).
 */

import type { LocaleKey } from "../i18n/types";

type LyricsSection = { text?: string };

export type SongCompletenessRow = {
  id: number;
  title: string;
  lyrics?: string | null;
  lyrics_finalized?: number | boolean | null;
  primary_image?: string | null;
  album_cover?: string | null;
  has_score?: number | boolean | null;
  has_master?: number | boolean | null;
};

export type SongCompletenessTask = {
  songId: number;
  songTitle: string;
  taskLabel: string;
  type: "lyrics" | "art" | "score" | "master";
};

function parseLyricsSections(rawLyrics: unknown): LyricsSection[] {
  if (Array.isArray(rawLyrics)) return rawLyrics;
  const asString = String(rawLyrics || "").trim();
  if (!asString) return [];
  try {
    const parsed = JSON.parse(asString);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function hasMeaningfulLyrics(rawLyrics: unknown): boolean {
  const parsed = parseLyricsSections(rawLyrics);
  if (parsed.length > 0) {
    return parsed.some((sec) => String(sec?.text || "").trim().length > 0);
  }
  return String(rawLyrics || "").trim().length > 10;
}

/** True only when the user explicitly checked "Letra finalizada" on the song profile. */
export function isLyricsFinalized(song: SongCompletenessRow): boolean {
  return Number(song.lyrics_finalized || 0) === 1;
}

export function isLyricsComplete(song: SongCompletenessRow): boolean {
  return isLyricsFinalized(song);
}

export function hasArtwork(song: SongCompletenessRow): boolean {
  return Boolean(String(song.primary_image || "").trim() || String(song.album_cover || "").trim());
}

export function hasScoreAsset(song: SongCompletenessRow): boolean {
  return Number(song.has_score || 0) === 1;
}

export function hasMasterAsset(song: SongCompletenessRow): boolean {
  return Number(song.has_master || 0) === 1;
}

export function buildSongCompletenessTasks(
  song: SongCompletenessRow,
  labels: Record<SongCompletenessTask["type"], string>,
): SongCompletenessTask[] {
  const tasks: SongCompletenessTask[] = [];
  if (!isLyricsComplete(song)) {
    tasks.push({
      songId: song.id,
      songTitle: song.title,
      taskLabel: labels.lyrics,
      type: "lyrics",
    });
  }
  if (!hasArtwork(song)) {
    tasks.push({
      songId: song.id,
      songTitle: song.title,
      taskLabel: labels.art,
      type: "art",
    });
  }
  if (!hasScoreAsset(song)) {
    tasks.push({
      songId: song.id,
      songTitle: song.title,
      taskLabel: labels.score,
      type: "score",
    });
  }
  if (!hasMasterAsset(song)) {
    tasks.push({
      songId: song.id,
      songTitle: song.title,
      taskLabel: labels.master,
      type: "master",
    });
  }
  return tasks;
}

export const SONG_TASK_LABEL_KEYS: Record<SongCompletenessTask["type"], LocaleKey> = {
  lyrics: "taskMissingLyrics",
  art: "taskMissingArt",
  score: "taskMissingScore",
  master: "taskMissingMaster",
};
