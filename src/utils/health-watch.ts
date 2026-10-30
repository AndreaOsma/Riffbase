/**
 * Proactive backend-down detection: periodically pings /health so the
 * maintenance trap appears as soon as the backend actually goes away,
 * not only the next time the user happens to trigger a request that fails.
 */

import { isMaintenancePageActive } from "../app/maintenance-page";
import { renderMaintenanceForNetworkFailure } from "./http-errors";

const POLL_INTERVAL_MS = 20_000;
const PING_TIMEOUT_MS = 6_000;

let timer: number | null = null;

async function ping(): Promise<void> {
  if (isMaintenancePageActive()) return; // already showing the trap — no point piling on
  if (document.visibilityState !== "visible") return; // don't burn battery on a backgrounded tab
  const ctrl = new AbortController();
  const abortTimer = window.setTimeout(() => ctrl.abort(), PING_TIMEOUT_MS);
  try {
    const res = await fetch("/health", { credentials: "include", signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) renderMaintenanceForNetworkFailure();
  } catch {
    renderMaintenanceForNetworkFailure();
  } finally {
    window.clearTimeout(abortTimer);
  }
}

export function startHealthWatch(): void {
  if (timer != null) return; // already running
  timer = window.setInterval(() => void ping(), POLL_INTERVAL_MS);
  // Also check right away when the tab becomes visible again — covers the
  // common case of the backend going down while the laptop was asleep/the
  // tab was backgrounded, where the interval above was paused.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void ping();
  });
}
