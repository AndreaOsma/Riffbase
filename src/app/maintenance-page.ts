/**
 * Full-screen maintenance / unavailable / not-found views (502, deploy, unknown route).
 */

import { t } from "../i18n";
import { escapeHtml } from "../utils/sanitize";
import { icon } from "../utils/icons";

export type MaintenanceKind = "unavailable" | "not-found";

let maintenanceActive = false;

export function isMaintenancePageActive(): boolean {
  return maintenanceActive;
}

export function renderMaintenancePage(
  container: HTMLElement,
  kind: MaintenanceKind,
  options?: { status?: number; detail?: string },
): void {
  maintenanceActive = true;
  container.dataset.bootFail = "1";
  container.classList.remove("boot-pending");

  const isUnavailable = kind === "unavailable";
  const status = options?.status;
  const detail = String(options?.detail || "").trim();

  const glyph = icon(isUnavailable ? "tools" : "compass", { size: 40 });
  const title = isUnavailable ? t("maintenanceUnavailableTitle") : t("maintenanceNotFoundTitle");
  const body = isUnavailable ? t("maintenanceUnavailableBody") : t("maintenanceNotFoundBody");
  const hint = isUnavailable ? t("maintenanceUnavailableHint") : t("maintenanceNotFoundHint");
  const statusLine =
    status && isUnavailable
      ? t("maintenanceStatusLine", { code: String(status) })
      : "";

  container.innerHTML = `
    <div class="maintenance-page" role="main">
      <div class="maintenance-card panel">
        <div class="maintenance-card__icon" aria-hidden="true">${glyph}</div>
        <p class="maintenance-card__eyebrow">${escapeHtml(t("maintenanceEyebrow"))}</p>
        <h1 class="maintenance-card__title">${escapeHtml(title)}</h1>
        <p class="maintenance-card__body">${escapeHtml(body)}</p>
        ${statusLine ? `<p class="maintenance-card__status">${escapeHtml(statusLine)}</p>` : ""}
        ${detail && !detail.startsWith("<") ? `<p class="maintenance-card__detail">${escapeHtml(detail.slice(0, 280))}</p>` : ""}
        <p class="maintenance-card__hint">${escapeHtml(hint)}</p>
        <div class="maintenance-card__actions">
          <button type="button" class="btn btn-primary" id="maintenance-btn-retry">${escapeHtml(t("maintenanceRetryBtn"))}</button>
          <button type="button" class="btn btn-ghost" id="maintenance-btn-home">${escapeHtml(t("maintenanceHomeBtn"))}</button>
        </div>
      </div>
      <p class="maintenance-footer">${escapeHtml(t("maintenanceFooter"))}</p>
    </div>
  `;

  document.getElementById("maintenance-btn-retry")?.addEventListener("click", () => {
    window.location.reload();
  });
  document.getElementById("maintenance-btn-home")?.addEventListener("click", () => {
    const base = (import.meta as { env?: { VITE_ROUTE_INDEX?: string } }).env?.VITE_ROUTE_INDEX || "/";
    window.location.href = base;
  });
}

export function clearMaintenancePageState(container: HTMLElement | null): void {
  maintenanceActive = false;
  if (container) delete container.dataset.bootFail;
}
