/**
 * Small fetch helpers: JSON parsing, error message extraction, same-origin defaults.
 */

import { HttpError, maybeRenderMaintenanceForHttp, renderMaintenanceForNetworkFailure } from "./http-errors";

type ErrorBody = {
  error?: unknown;
  message?: unknown;
  description?: unknown;
  user_message?: unknown;
};

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function messageFromErrorBody(text: string, status: number): string {
  const empty = `HTTP ${status}`;
  const trimmed = text.trim();
  if (!trimmed) {
    return empty;
  }
  try {
    const j = JSON.parse(trimmed) as ErrorBody;
    if (j.user_message != null && String(j.user_message).trim() !== "") {
      return String(j.user_message);
    }
    if (j.message != null && String(j.message).trim() !== "") {
      return String(j.message);
    }
    if (j.description != null && String(j.description).trim() !== "") {
      return String(j.description);
    }
    if (j.error != null) {
      return String(j.error);
    }
  } catch {
    /* not JSON (e.g. HTML error from proxy) */
  }
  if (trimmed.length < 240 && !trimmed.startsWith("<!")) {
    return trimmed;
  }
  return empty;
}

function failResponse(url: string, status: number, text: string): never {
  const message = messageFromErrorBody(text, status);
  maybeRenderMaintenanceForHttp(status, url, message);
  throw new HttpError(message, status, url);
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * A hung connection (server not responding, network stall) otherwise awaits
 * forever — no default browser timeout kicks in. During SPA boot that meant
 * blowing past index.html's 20s watchdog and showing its raw, untranslated
 * fallback instead of the app's own (nicer, retryable) boot-error screen.
 * Doesn't override a caller-supplied `signal` — none of the current call
 * sites pass one, and honoring it if they do is simpler than composing two.
 */
async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  // "include" is a strict superset of "same-origin" (sends the session cookie always,
  // not only when the request happens to be same-origin) — a no-op for the Docker/
  // desktop deployments, where the request already is same-origin, and required for
  // the embedded native builds, where the WKWebView origin (capacitor://localhost)
  // differs from the local backend's (http://127.0.0.1:<port>). Callers can still
  // override via init.credentials if a specific call ever needs "omit".
  const withCredentials = { credentials: "include" as const, ...init };
  try {
    if (withCredentials.signal) return await fetch(input, withCredentials);
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(input, { ...withCredentials, signal: ctrl.signal });
    } finally {
      window.clearTimeout(timer);
    }
  } catch (err) {
    // fetch() itself threw — DNS failure, connection refused, TLS error, or
    // our own timeout abort above: no HTTP response came back at all, so
    // there's no status code for maybeRenderMaintenanceForHttp to check.
    // The whole site is unreachable, not just this one request.
    renderMaintenanceForNetworkFailure();
    throw err;
  }
}

export async function fetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const url = requestUrl(input);
  const response = await fetchWithTimeout(input, init, DEFAULT_TIMEOUT_MS);
  const text = await response.text();
  if (!response.ok) {
    failResponse(url, response.status, text);
  }
  return JSON.parse(text) as T;
}

export async function fetchText(input: RequestInfo | URL, init?: RequestInit): Promise<string> {
  const url = requestUrl(input);
  const response = await fetchWithTimeout(input, init, DEFAULT_TIMEOUT_MS);
  if (!response.ok) {
    const text = await response.text();
    failResponse(url, response.status, text);
  }
  return await response.text();
}

export async function fetchOk(input: RequestInfo | URL, init?: RequestInit): Promise<void> {
  const url = requestUrl(input);
  const response = await fetchWithTimeout(input, init, DEFAULT_TIMEOUT_MS);
  if (!response.ok) {
    const text = await response.text();
    failResponse(url, response.status, text);
  }
}

export { HttpError, maybeRenderMaintenanceForHttp } from "./http-errors";
