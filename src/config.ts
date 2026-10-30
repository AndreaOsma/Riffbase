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

export const STORAGE_PREFIX = (ENV.VITE_STORAGE_PREFIX || "riffbase").trim();
export const API_BASE = trimSlash(ensureLeadingSlash(ENV.VITE_API_BASE || "/api"));
export const API_SONGS = `${API_BASE}/songs`;
export const API_ALBUMS = `${API_BASE}/albums`;
export const API_EVENTS = `${API_BASE}/events`;
export const API_SETLISTS = `${API_BASE}/setlists`;
export const API_SESSIONS = `${API_BASE}/sessions`;
export const API_MEMBERS = `${API_BASE}/members`;
export const API_INVITE_CODE = `${API_BASE}/invite-code`;
export const API_JOIN_REQUESTS = `${API_BASE}/join-requests`;
export const API_JOIN = `${API_BASE}/join`;
export const API_FEEDBACK = `${API_BASE}/feedback`;
export const API_SETTINGS = `${API_BASE}/settings`;
export const API_INSTAGRAM_STATUS = `${API_BASE}/integrations/instagram/status`;
export const API_INSTAGRAM_CONNECT = `${API_BASE}/integrations/instagram/connect`;
export const API_INSTAGRAM_DISCONNECT = `${API_BASE}/integrations/instagram/disconnect`;
export const API_INSTAGRAM_SYNC = `${API_BASE}/integrations/instagram/sync`;
export const API_INSTAGRAM_PUBLISH = `${API_BASE}/integrations/instagram/publish`;
export const API_SOCIALS_FEED = `${API_BASE}/socials/feed`;
export const API_RUNTIME_FEATURES = `${API_BASE}/runtime/features`;
export const API_ARRANGEMENTS = `${API_BASE}/arrangements`;
export const API_ARRANGEMENT_TRACKS = `${API_BASE}/arrangement-tracks`;
export const API_VIDEOCLIPS = `${API_BASE}/videoclips`;
export const API_GEAR = `${API_BASE}/gear`;
export const API_PLACES = `${API_BASE}/places`;
/** Standalone audio/MIDI → MusicJSON (no existing song). */
export const API_TRANSCRIPTION_FROM_FILE = `${API_BASE}/transcription/from-file`;
/** Async transcription with pollable ``percent`` / ``stage`` (preferred for UI). */
export const API_TRANSCRIPTION_JOBS = `${API_BASE}/transcription/jobs`;
/** Completed transcription rows (list + ``…/history/:id/musicxml``). */
export const API_TRANSCRIPTION_HISTORY = `${API_BASE}/transcription/history`;
export const API_AUTH_ME = `${API_BASE}/auth/me`;
export const API_AUTH_LOGIN = `${API_BASE}/auth/login`;
export const API_AUTH_LOGOUT = `${API_BASE}/auth/logout`;
export const API_AUTH_SETUP = `${API_BASE}/auth/setup`;
export const API_AUTH_FORGOT_PASSWORD = `${API_BASE}/auth/forgot-password`;
export const API_AUTH_RESET_PASSWORD = `${API_BASE}/auth/reset-password`;
export const API_AUTH_CHANGE_PASSWORD = `${API_BASE}/auth/change-password`;
export const API_AUTH_CHANGE_EMAIL = `${API_BASE}/auth/change-email`;
export const API_AUTH_SSO_LINK = `${API_BASE}/auth/sso-link`;
export const API_AUTH_SSO = `${API_BASE}/auth/sso`;
export const API_MEMBER_ME = `${API_MEMBERS}/me`;
export const APP_RUNTIME = (ENV.VITE_APP_RUNTIME || "selfhosted").trim().toLowerCase();
/** Build-time visual skin id for data-band-skin. Empty by default — theme comes from Ajustes. */
export const BAND_SKIN = String(ENV.VITE_BAND_SKIN || "").trim();
export const SAAS_PORTAL_ENABLED = APP_RUNTIME === "saas" && parseBool(ENV.VITE_SAAS_PORTAL_ENABLED, false);
export const SAAS_CONTROL_PLANE = APP_RUNTIME === "saas" && parseBool(ENV.VITE_SAAS_CONTROL_PLANE, false);
export const MULTITENANCY_ENABLED = APP_RUNTIME === "saas" && parseBool(ENV.VITE_MULTITENANCY_ENABLED, false);
export const API_ORG_MINE = `${API_BASE}/org/mine`;
export const API_ORG = `${API_BASE}/org`;
export const API_GOOGLE_DRIVE_STATUS = `${API_BASE}/integrations/google-drive/status`;
export const API_GOOGLE_DRIVE_CONNECT = `${API_BASE}/integrations/google-drive/connect`;
export const API_GOOGLE_DRIVE_LINK = `${API_BASE}/integrations/google-drive/link-recording`;
export const API_GOOGLE_DRIVE_PLAY = `${API_BASE}/integrations/google-drive/play`;
export const BAND_NAME = (ENV.VITE_BAND_NAME || "BAND").trim() || "BAND";
export const INSTAGRAM_HANDLE = String(ENV.VITE_INSTAGRAM_HANDLE || "instagram").trim().replace(/^@+/, "") || "instagram";
export const INSTAGRAM_PROFILE_URL = `https://www.instagram.com/${encodeURIComponent(INSTAGRAM_HANDLE)}/`;
export const INSTAGRAM_EMBED_URL = String(ENV.VITE_INSTAGRAM_EMBED_URL || INSTAGRAM_PROFILE_URL).trim();

/**
 * Product creator for the global footer © line. Fixed in source (not VITE_*, not settings).
 * @see modules.constants.RIFFBASE_CREATOR_ATTRIBUTION (server templates)
 */
export const RIFFBASE_CREATOR_COPYRIGHT_NAME = "Andrea Osma Rafael" as const;

/** App semver from package.json (injected at Vite build time). */
export const APP_VERSION = __RIFFBASE_APP_VERSION__;

/** First calendar year this product shipped (footer range starts here). */
export const PROJECT_COPYRIGHT_START_YEAR = 2026;

/** e.g. `2026` while still in 2026; `2026 - 2027` from 2027 onward. */
export function formatCopyrightYearRange(
  startYear: number = PROJECT_COPYRIGHT_START_YEAR,
  now: Date = new Date(),
): string {
  const current = now.getFullYear();
  return current <= startYear ? String(startYear) : `${startYear} - ${current}`;
}

export function getAppCopyrightLine(): string {
  return `© ${formatCopyrightYearRange()} ${RIFFBASE_CREATOR_COPYRIGHT_NAME}. Todos los derechos reservados. · v${APP_VERSION}`;
}

export function getAppFooterCopyrightHtml(): string {
  const years = formatCopyrightYearRange();
  const name = RIFFBASE_CREATOR_COPYRIGHT_NAME;
  return `© ${years} <a href="https://andreaosma.com" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline;text-underline-offset:2px;">${name}</a>. Todos los derechos reservados. <span class="app-footer__version">v${APP_VERSION}</span>`;
}
