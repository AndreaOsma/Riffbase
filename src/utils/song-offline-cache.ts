/**
 * Offline rehearsal bundle per song (IndexedDB).
 */

import { API_SONGS, STORAGE_PREFIX } from "../config";
import { fetchJson } from "./http";
import {
  getTrackMusicXml,
  getTrackTab,
  listArrangementTracks,
  listSongArrangements,
} from "../services/arrangements";
import type { ArrangementRow, ArrangementTrackRow } from "../types/studio";
import type { RecordingRow } from "../types/api";
import type { SongRow } from "../modules/songs/types";

const DB_NAME = `${STORAGE_PREFIX}-offline`;
const DB_VERSION = 1;
const STORE = "songs";
const MAX_RECORDING_BYTES = 15 * 1024 * 1024;

export type OfflineTrackPayload = {
  track: ArrangementTrackRow;
  musicxml: string;
  tabText: string;
  tabInstrument: string;
  tabSections: Record<string, { tab_text?: string; updated_at?: string }>;
  tabRevision: number;
  scoreRevision: number;
};

export type OfflineArrangementPayload = {
  arrangement: ArrangementRow;
  tracks: OfflineTrackPayload[];
};

export type OfflineRecordingPayload = {
  id: number;
  label: string;
  url: string;
  recording_type?: string;
  data: ArrayBuffer | null;
};

export type SongOfflineBundle = {
  songId: string;
  savedAt: string;
  song: SongRow;
  arrangements: OfflineArrangementPayload[];
  gpFile: ArrayBuffer | null;
  recordings: OfflineRecordingPayload[];
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error ?? new Error("idb open failed"));
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "songId" });
      }
    };
  });
}

function idbPut(bundle: SongOfflineBundle): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error ?? new Error("idb write failed"));
        tx.objectStore(STORE).put(bundle);
      }),
  );
}

function idbGet(songId: string): Promise<SongOfflineBundle | null> {
  return openDb().then(
    (db) =>
      new Promise<SongOfflineBundle | null>((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(String(songId));
        req.onsuccess = () => {
          db.close();
          resolve((req.result as SongOfflineBundle | undefined) ?? null);
        };
        req.onerror = () => reject(req.error ?? new Error("idb read failed"));
      }),
  );
}

export async function hasSongOfflineBundle(songId: string): Promise<boolean> {
  try {
    const row = await idbGet(songId);
    return Boolean(row?.songId);
  } catch {
    return false;
  }
}

async function fetchRecordingBlob(rec: RecordingRow): Promise<ArrayBuffer | null> {
  const url = String(rec.url || "").trim();
  if (!url || url.startsWith("data:")) return null;
  try {
    const resp = await fetch(url, { credentials: "same-origin" });
    if (!resp.ok) return null;
    const len = Number(resp.headers.get("content-length") || 0);
    if (len > MAX_RECORDING_BYTES) return null;
    const buf = await resp.arrayBuffer();
    return buf.byteLength <= MAX_RECORDING_BYTES ? buf : null;
  } catch {
    return null;
  }
}

export async function buildAndSaveSongOfflineBundle(songId: string): Promise<void> {
  const song = await fetchJson<SongRow>(`${API_SONGS}/${songId}`, { credentials: "same-origin" });
  const arrangementRows = await listSongArrangements(songId).catch(() => []);

  const arrangements: OfflineArrangementPayload[] = [];
  for (const arrangement of arrangementRows) {
    const trackRows = await listArrangementTracks(arrangement.id).catch(() => []);
    const tracks: OfflineTrackPayload[] = [];
    for (const track of trackRows) {
      const [score, tab] = await Promise.all([
        getTrackMusicXml(track.id).catch(() => ({ xml: "", revision: 0 })),
        getTrackTab(track.id).catch(() => ({
          tabText: "",
          tabInstrument: "guitar",
          revision: 0,
          sections: {},
        })),
      ]);
      tracks.push({
        track,
        musicxml: score.xml,
        tabText: tab.tabText,
        tabInstrument: tab.tabInstrument,
        tabSections: tab.sections,
        tabRevision: tab.revision,
        scoreRevision: score.revision,
      });
    }
    arrangements.push({ arrangement, tracks });
  }

  let gpFile: ArrayBuffer | null = null;
  if (song.has_gp_file) {
    try {
      const gpResp = await fetch(`${API_SONGS}/${songId}/gpfile`, { credentials: "same-origin" });
      if (gpResp.ok) gpFile = await gpResp.arrayBuffer();
    } catch {
      gpFile = null;
    }
  }

  const recordings: OfflineRecordingPayload[] = [];
  for (const rec of song.recordings || []) {
    const data = await fetchRecordingBlob(rec);
    recordings.push({
      id: Number(rec.id),
      label: String(rec.label || ""),
      url: String(rec.url || ""),
      recording_type: rec.recording_type,
      data,
    });
  }

  await idbPut({
    songId: String(songId),
    savedAt: new Date().toISOString(),
    song,
    arrangements,
    gpFile,
    recordings,
  });
}

export async function getSongOfflineBundle(songId: string): Promise<SongOfflineBundle | null> {
  try {
    return await idbGet(songId);
  } catch {
    return null;
  }
}
