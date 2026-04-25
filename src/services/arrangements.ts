import { API_ARRANGEMENTS, API_ARRANGEMENT_TRACKS, API_SONGS } from "../config";
import type { ArrangementRow, ArrangementTrackRow } from "../types/studio";
import { fetchJson, fetchOk } from "../utils/http";

export async function listSongArrangements(songId: string): Promise<ArrangementRow[]> {
  return fetchJson<ArrangementRow[]>(`${API_SONGS}/${songId}/arrangements`, { credentials: "same-origin" });
}

export async function listArrangementTracks(arrangementId: string | number): Promise<ArrangementTrackRow[]> {
  return fetchJson<ArrangementTrackRow[]>(`${API_ARRANGEMENTS}/${arrangementId}/tracks`, { credentials: "same-origin" });
}

export async function getTrackMusicXml(trackId: string | number): Promise<{ xml: string; revision: number }> {
  const res = await fetch(`${API_ARRANGEMENT_TRACKS}/${trackId}/musicxml`, { credentials: "same-origin" });
  const revision = Number.parseInt(res.headers.get("X-Revision") || "0", 10) || 0;
  if (res.status === 204) return { xml: "", revision };
  if (!res.ok) throw new Error(`track musicxml load failed (${res.status})`);
  return { xml: await res.text(), revision };
}

export async function putTrackMusicXml(trackId: string | number, xml: string, revision?: number): Promise<number> {
  const headers: Record<string, string> = {
    "Content-Type": "application/vnd.recordare.musicxml+xml",
  };
  if (Number.isFinite(revision as number)) headers["X-Client-Revision"] = String(revision);
  const res = await fetch(`${API_ARRANGEMENT_TRACKS}/${trackId}/musicxml`, {
    method: "PUT",
    credentials: "same-origin",
    headers,
    body: xml,
  });
  if (res.status === 409) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(`revision_conflict:${String(payload?.server_revision ?? "")}`);
  }
  if (!res.ok && res.status !== 204) throw new Error(`track musicxml save failed (${res.status})`);
  return Number.parseInt(res.headers.get("X-Revision") || "0", 10) || 0;
}

export async function getTrackTab(trackId: string | number): Promise<{ tabText: string; tabInstrument: string; revision: number; sections: Record<string, { tab_text?: string; updated_at?: string }> }> {
  const payload = await fetchJson<{ tab_text: string; tab_instrument: string; sections_json?: Record<string, { tab_text?: string; updated_at?: string }>; revision: number }>(
    `${API_ARRANGEMENT_TRACKS}/${trackId}/tab`,
    { credentials: "same-origin" },
  );
  return {
    tabText: payload.tab_text || "",
    tabInstrument: payload.tab_instrument || "guitar",
    sections: (payload.sections_json && typeof payload.sections_json === "object") ? payload.sections_json : {},
    revision: Number(payload.revision || 0),
  };
}

export async function putTrackTab(
  trackId: string | number,
  tabText: string,
  tabInstrument: string,
  sections?: Record<string, { tab_text?: string; updated_at?: string }>,
  revision?: number,
): Promise<number> {
  const payload = await fetchJson<{ revision: number }>(`${API_ARRANGEMENT_TRACKS}/${trackId}/tab`, {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tab_text: tabText,
      tab_instrument: tabInstrument,
      sections_json: sections || {},
      revision: Number.isFinite(revision as number) ? revision : undefined,
    }),
  });
  return Number(payload.revision || 0);
}

export async function createArrangement(songId: string, name: string): Promise<number> {
  const payload = await fetchJson<{ id: number }>(`${API_SONGS}/${songId}/arrangements`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return payload.id;
}

export async function createArrangementTrack(arrangementId: string | number, instrument: string, displayName?: string): Promise<number> {
  const payload = await fetchJson<{ id: number }>(`${API_ARRANGEMENTS}/${arrangementId}/tracks`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ instrument, display_name: displayName || null }),
  });
  return payload.id;
}

export async function patchArrangementTrack(trackId: string | number, data: Record<string, unknown>): Promise<void> {
  await fetchOk(`${API_ARRANGEMENT_TRACKS}/${trackId}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}
