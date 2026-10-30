/**
 * Keys and helpers for persisted rehearsal preferences in localStorage.
 */

import { STORAGE_PREFIX } from "../config";
import type { RehearsalPrefs } from "../types/studio";

function parseGuitarPreset(v: unknown): RehearsalPrefs["tabSimPresetGuitar"] {
  const s = String(v || "");
  return s === "clean" || s === "crunch" || s === "muted" ? s : "clean";
}
function parseBassPreset(v: unknown): RehearsalPrefs["tabSimPresetBass"] {
  const s = String(v || "");
  return s === "finger" || s === "pick" ? s : "finger";
}
function parseDrumsPreset(v: unknown): RehearsalPrefs["tabSimPresetDrums"] {
  const s = String(v || "");
  return s === "tight" || s === "room" ? s : "tight";
}

function parsePlayerView(v: unknown): RehearsalPrefs["playerView"] {
  return v === "tab" || v === "score" ? v : "both";
}

export function readRehearsalPrefs(): RehearsalPrefs {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}-rehearsal-prefs`);
    const parsed: Record<string, unknown> = raw ? JSON.parse(raw) : {};
    return {
      teleprompterFontPx: Math.min(112, Math.max(32, Number(parsed.teleprompterFontPx) || 56)),
      teleprompterScrollSpeed: Math.min(8, Math.max(1, Number(parsed.teleprompterScrollSpeed) || 2)),
      lastLoopSectionIdx: Math.max(-1, Number(parsed.lastLoopSectionIdx ?? -1)),
      tabSimSwing: Math.min(0.45, Math.max(0, Number(parsed.tabSimSwing) || 0)),
      tabSimHumanize: Math.min(0.45, Math.max(0, Number(parsed.tabSimHumanize) || 0.08)),
      tabSimVolume: Math.min(2, Math.max(0.2, Number(parsed.tabSimVolume) || 1)),
      tabSimPresetGuitar: parseGuitarPreset(parsed.tabSimPresetGuitar),
      tabSimPresetBass: parseBassPreset(parsed.tabSimPresetBass),
      tabSimPresetDrums: parseDrumsPreset(parsed.tabSimPresetDrums),
      tabSimDecayScale: Math.min(1.5, Math.max(0.45, Number(parsed.tabSimDecayScale) || 1)),
      scoreOverlayVisible:
        parsed.scoreOverlayVisible === true || parsed.notationViewMode === "score",
      lyricsOverlayVisible: parsed.lyricsOverlayVisible === true,
      notationViewMode: parsed.notationViewMode === "score" ? "score" : "tab",
      playerDetailed: parsed.playerDetailed === true,
      playerView: parsePlayerView(parsed.playerView),
      playerLayout: parsed.playerLayout === "page" || parsed.playerLayout === "horizontal" ? parsed.playerLayout : null,
      playerMetronome: parsed.playerMetronome === true,
      playerCountIn: parsed.playerCountIn === true,
      playerScale: Math.min(1.6, Math.max(0.5, Number(parsed.playerScale) || 0.9)),
    };
  } catch {
    return {
      teleprompterFontPx: 56,
      teleprompterScrollSpeed: 2,
      lastLoopSectionIdx: -1,
      tabSimSwing: 0,
      tabSimHumanize: 0.08,
      tabSimVolume: 1,
      tabSimPresetGuitar: "clean",
      tabSimPresetBass: "finger",
      tabSimPresetDrums: "tight",
      tabSimDecayScale: 1,
      scoreOverlayVisible: false,
      lyricsOverlayVisible: false,
      notationViewMode: "tab",
      playerDetailed: false,
      playerView: "both",
      playerLayout: null,
      playerMetronome: false,
      playerCountIn: false,
      playerScale: 0.9,
    };
  }
}

export function writeRehearsalPrefs(patch: Partial<RehearsalPrefs>): void {
  const current = readRehearsalPrefs();
  try {
    localStorage.setItem(`${STORAGE_PREFIX}-rehearsal-prefs`, JSON.stringify({ ...current, ...patch }));
  } catch {
    /* storage unavailable (private mode) — prefs stay in memory only */
  }
}
