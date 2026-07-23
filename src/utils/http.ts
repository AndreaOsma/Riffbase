/**
 * Small fetch helpers: JSON parsing, error message extraction, same-origin defaults.
 */

import { HttpError, maybeRenderMaintenanceForHttp } from "./http-errors";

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

export async function fetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const url = requestUrl(input);
  const response = await fetch(input, init);
  const text = await response.text();
  if (!response.ok) {
    failResponse(url, response.status, text);
  }
  return JSON.parse(text) as T;
}

export async function fetchText(input: RequestInfo | URL, init?: RequestInit): Promise<string> {
  const url = requestUrl(input);
  const response = await fetch(input, init);
  if (!response.ok) {
    const text = await response.text();
    failResponse(url, response.status, text);
  }
  return await response.text();
}

export async function fetchOk(input: RequestInfo | URL, init?: RequestInit): Promise<void> {
  const url = requestUrl(input);
  const response = await fetch(input, init);
  if (!response.ok) {
    const text = await response.text();
    failResponse(url, response.status, text);
  }
}

export { HttpError, maybeRenderMaintenanceForHttp } from "./http-errors";
