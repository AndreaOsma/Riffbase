/**
 * Typed read/write helpers for Studio sessionStorage keys.
 */

import { STORAGE_PREFIX } from "../config";
import type { StudioSessionState } from "../types/studio";

export function readSessionState(): StudioSessionState {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}-session`);
    return raw ? (JSON.parse(raw) as StudioSessionState) : {};
  } catch {
    return {};
  }
}

export function writeSessionState(state: StudioSessionState): void {
  const current = readSessionState();
  localStorage.setItem(`${STORAGE_PREFIX}-session`, JSON.stringify({ ...current, ...state }));
}
