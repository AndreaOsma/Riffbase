/**
 * Small fetch helpers: JSON parsing, error message extraction, same-origin defaults.
 */

function messageFromErrorBody(text: string, status: number): string {
  const empty = `HTTP ${status}`;
  const trimmed = text.trim();
  if (!trimmed) {
    return empty;
  }
  try {
    const j = JSON.parse(trimmed) as { message?: unknown; error?: unknown; description?: unknown };
    if (j.message != null && String(j.message) !== "") {
      return String(j.message);
    }
    if (j.description != null && String(j.description) !== "") {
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

export async function fetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const response = await fetch(input, init);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(messageFromErrorBody(text, response.status));
  }
  return JSON.parse(text) as T;
}

export async function fetchText(input: RequestInfo | URL, init?: RequestInit): Promise<string> {
  const response = await fetch(input, init);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  return await response.text();
}

export async function fetchOk(input: RequestInfo | URL, init?: RequestInit): Promise<void> {
  const response = await fetch(input, init);
  if (!response.ok) {
    const text = await response.text();
    throw new Error(messageFromErrorBody(text, response.status));
  }
}
