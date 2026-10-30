import { API_ARRANGEMENTS, API_ARRANGEMENT_TRACKS, API_SONGS } from "../config";
import type { ArrangementRow, ArrangementTrackRow } from "../types/studio";
import { fetchJson, fetchOk } from "../utils/http";

export async function listSongArrangements(songId: string): Promise<ArrangementRow[]> {
  return fetchJson<ArrangementRow[]>(`${API_SONGS}/${songId}/arrangements`, { credentials: "include" });
}

export async function listArrangementTracks(arrangementId: string | number): Promise<ArrangementTrackRow[]> {
  return fetchJson<ArrangementTrackRow[]>(`${API_ARRANGEMENTS}/${arrangementId}/tracks`, { credentials: "include" });
}

export async function getTrackMusicXml(trackId: string | number): Promise<{ xml: string; revision: number }> {
  const res = await fetch(`${API_ARRANGEMENT_TRACKS}/${trackId}/musicxml`, { credentials: "include" });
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
    credentials: "include",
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
    { credentials: "include" },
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
    credentials: "include",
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
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return payload.id;
}

export async function createArrangementTrack(arrangementId: string | number, instrument: string, displayName?: string): Promise<number> {
  const payload = await fetchJson<{ id: number }>(`${API_ARRANGEMENTS}/${arrangementId}/tracks`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ instrument, display_name: displayName || null }),
  });
  return payload.id;
}

export async function patchArrangementTrack(trackId: string | number, data: Record<string, unknown>): Promise<void> {
  await fetchOk(`${API_ARRANGEMENT_TRACKS}/${trackId}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/** One saved version of a track's score document. */
export interface TrackDocVersion {
  id: number;
  revision: number;
  size_bytes: number;
  author: string | null;
  label: string | null;
  created_at: string;
}

function revisionConflict(payload: { server_revision?: unknown }): Error {
  return new Error(`revision_conflict:${String(payload?.server_revision ?? "")}`);
}

/** Guitar Pro 7 bytes of the track's editable score (null = no document yet). */
export async function getTrackDoc(trackId: string | number): Promise<{ bytes: Uint8Array | null; revision: number }> {
  const res = await fetch(`${API_ARRANGEMENT_TRACKS}/${trackId}/doc`, { credentials: "include" });
  const revision = Number.parseInt(res.headers.get("X-Revision") || "0", 10) || 0;
  if (res.status === 204) return { bytes: null, revision };
  if (!res.ok) throw new Error(`track doc load failed (${res.status})`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), revision };
}

export async function putTrackDoc(
  trackId: string | number,
  bytes: Uint8Array,
  opts: { revision?: number; label?: string; durationSeconds?: number } = {},
): Promise<number> {
  const headers: Record<string, string> = { "Content-Type": "application/octet-stream" };
  if (Number.isFinite(opts.revision as number)) headers["X-Client-Revision"] = String(opts.revision);
  if (opts.label?.trim()) headers["X-Version-Label"] = encodeURIComponent(opts.label.trim()).slice(0, 360);
  if (opts.durationSeconds && opts.durationSeconds > 0) headers["X-Duration-Seconds"] = String(Math.round(opts.durationSeconds));
  const res = await fetch(`${API_ARRANGEMENT_TRACKS}/${trackId}/doc`, {
    method: "PUT",
    credentials: "include",
    headers,
    body: new Blob([bytes], { type: "application/octet-stream" }),
  });
  if (res.status === 409) throw revisionConflict(await res.json().catch(() => ({})));
  if (!res.ok && res.status !== 204) throw new Error(`track doc save failed (${res.status})`);
  return Number.parseInt(res.headers.get("X-Revision") || "0", 10) || 0;
}

export async function listTrackDocHistory(trackId: string | number): Promise<TrackDocVersion[]> {
  return fetchJson<TrackDocVersion[]>(`${API_ARRANGEMENT_TRACKS}/${trackId}/doc/history`, { credentials: "include" });
}

export async function getTrackDocVersion(trackId: string | number, versionId: number): Promise<Uint8Array> {
  const res = await fetch(`${API_ARRANGEMENT_TRACKS}/${trackId}/doc/history/${versionId}`, { credentials: "include" });
  if (!res.ok) throw new Error(`track doc version load failed (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function labelTrackDocVersion(trackId: string | number, versionId: number, label: string | null): Promise<void> {
  await fetchOk(`${API_ARRANGEMENT_TRACKS}/${trackId}/doc/history/${versionId}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label }),
  });
}

/** Restore saves the old version as a new revision; returns that revision. */
export async function restoreTrackDocVersion(trackId: string | number, versionId: number, revision?: number): Promise<number> {
  const res = await fetch(`${API_ARRANGEMENT_TRACKS}/${trackId}/doc/history/${versionId}/restore`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: Number.isFinite(revision as number) ? revision : undefined }),
  });
  const payload = await res.json().catch(() => ({}));
  if (res.status === 409) throw revisionConflict(payload);
  if (!res.ok) throw new Error(`track doc restore failed (${res.status})`);
  return Number(payload.revision || 0);
}
