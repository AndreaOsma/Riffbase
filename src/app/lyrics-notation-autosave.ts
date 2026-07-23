/**
 * Autosave measure-aligned lyrics (v2 JSON in song.lyrics).
 */

import { API_SONGS } from "../config";
import { fetchOk } from "../utils/http";
import { getSelectedSongId } from "./rehearsal-session";
import { RS } from "./rehearsal-state";
import { getLyricsTimelineDocument } from "./lyrics-measure-strip";
import { serializeLyricsDocument } from "../utils/lyrics-timeline";

let dirty = false;
let timer: number | null = null;

export function markLyricsTimelineEdited(): void {
  dirty = true;
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = null;
    void flushLyricsTimeline();
  }, 800);
}

export async function flushLyricsTimeline(force = false): Promise<void> {
  if (!dirty && !force) return;
  const sid = getSelectedSongId();
  if (!sid) return;
  dirty = false;
  const payload = serializeLyricsDocument(getLyricsTimelineDocument());
  try {
    await fetchOk(`${API_SONGS}/${sid}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ lyrics: payload }),
    });
    RS.currentSongLyricsRaw = payload;
  } catch {
    dirty = true;
  }
}
