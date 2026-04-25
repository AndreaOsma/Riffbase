/**
 * Build-time and runtime constants: API bases, routes, band label, and environment flags.
 */

const ENV = import.meta.env;

function trimSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function ensureLeadingSlash(value: string): string {
  if (!value) return "/";
  return value.startsWith("/") ? value : `/${value}`;
}

function parseBool(value: unknown, fallback = false): boolean {
  if (typeof value !== "string") return fallback;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

export const STORAGE_PREFIX = (ENV.VITE_STORAGE_PREFIX || "music-studio").trim();
export const API_BASE = trimSlash(ensureLeadingSlash(ENV.VITE_API_BASE || "/api"));
export const API_SONGS = `${API_BASE}/songs`;
export const API_ALBUMS = `${API_BASE}/albums`;
export const API_EVENTS = `${API_BASE}/events`;
export const API_SETLISTS = `${API_BASE}/setlists`;
export const API_SESSIONS = `${API_BASE}/sessions`;
export const API_MEMBERS = `${API_BASE}/members`;
export const API_SETTINGS = `${API_BASE}/settings`;
export const API_RUNTIME_FEATURES = `${API_BASE}/runtime/features`;
export const API_ARRANGEMENTS = `${API_BASE}/arrangements`;
export const API_ARRANGEMENT_TRACKS = `${API_BASE}/arrangement-tracks`;
export const API_VIDEOCLIPS = `${API_BASE}/videoclips`;
/** Standalone audio/MIDI → MusicJSON (no existing song). */
export const API_TRANSCRIPTION_FROM_FILE = `${API_BASE}/transcription/from-file`;
/** Async transcription with pollable ``percent`` / ``stage`` (preferred for UI). */
export const API_TRANSCRIPTION_JOBS = `${API_BASE}/transcription/jobs`;
/** Completed transcription rows (list + ``…/history/:id/musicxml``). */
export const API_TRANSCRIPTION_HISTORY = `${API_BASE}/transcription/history`;
export const APP_RUNTIME = (ENV.VITE_APP_RUNTIME || "selfhosted").trim().toLowerCase();
export const BILLING_ENABLED = APP_RUNTIME === "saas" && parseBool(ENV.VITE_BILLING_ENABLED, false);
export const SAAS_PORTAL_ENABLED = APP_RUNTIME === "saas" && parseBool(ENV.VITE_SAAS_PORTAL_ENABLED, false);
export const MULTITENANCY_ENABLED = APP_RUNTIME === "saas" && parseBool(ENV.VITE_MULTITENANCY_ENABLED, false);
export const BAND_NAME = (ENV.VITE_BAND_NAME || "BAND").trim() || "BAND";
export const INSTAGRAM_HANDLE = String(ENV.VITE_INSTAGRAM_HANDLE || "instagram").trim().replace(/^@+/, "") || "instagram";
export const INSTAGRAM_PROFILE_URL = `https://www.instagram.com/${encodeURIComponent(INSTAGRAM_HANDLE)}/`;
export const INSTAGRAM_EMBED_URL = String(ENV.VITE_INSTAGRAM_EMBED_URL || INSTAGRAM_PROFILE_URL).trim();

/**
 * Product creator for the global footer © line. Fixed in source (not VITE_*, not settings).
 * @see modules.constants.STUDIO_CREATOR_ATTRIBUTION (server templates)
 */
export const STUDIO_CREATOR_COPYRIGHT_NAME = "Andrea Osma Rafael" as const;

export function getAppCopyrightLine(): string {
  return `© ${new Date().getFullYear()} ${STUDIO_CREATOR_COPYRIGHT_NAME}. Todos los derechos reservados.`;
}
