/**
 * Member / perform mode: hide edit chrome on mobile during rehearsal.
 */

import { t } from "../i18n";
import { isTouchViewport } from "./mobile-chrome";
import { writeSessionState } from "../utils/session-storage";
import { RS } from "./rehearsal-state";

export function setMemberRehearsalMode(enabled: boolean): void {
  RS.memberModeEnabled = Boolean(enabled);
  applyScoreWorkspaceChrome();
}

export function applyScoreWorkspaceChrome(): void {
  const perform = RS.memberModeEnabled;
  document.body.classList.toggle("score-perform-mode", perform);
  document.body.classList.toggle("score-edit-mode", !perform);
}

export function refreshMemberModeUi(): void {
  const memberModeBtn = document.getElementById("btn-member-mode") as HTMLButtonElement | null;
  const btnArrangementNew = document.getElementById("btn-arrangement-new") as HTMLButtonElement | null;
  const btnTrackNew = document.getElementById("btn-track-new") as HTMLButtonElement | null;

  if (memberModeBtn) {
    memberModeBtn.classList.toggle("btn-primary", RS.memberModeEnabled);
    memberModeBtn.classList.toggle("btn-ghost", !RS.memberModeEnabled);
    memberModeBtn.textContent = RS.memberModeEnabled ? t("scorePerformModeOn") : t("scorePerformModeOff");
    memberModeBtn.title = RS.memberModeEnabled ? t("scorePerformModeHint") : t("scoreEditModeHint");
  }
  if (btnArrangementNew) btnArrangementNew.disabled = RS.memberModeEnabled;
  if (btnTrackNew) btnTrackNew.disabled = RS.memberModeEnabled;
  applyScoreWorkspaceChrome();
}

export function bindMemberModeControl(onToggle: () => void | Promise<void>): void {
  document.getElementById("btn-member-mode")?.addEventListener("click", () => {
    void onToggle();
  });
}

/** Default to perform mode on touch devices (less edit chrome in rehearsal). */
export function initMobileScorePerformMode(): void {
  if (!isTouchViewport()) return;
  if (RS.memberModeEnabled) return;
  setMemberRehearsalMode(true);
  writeSessionState({ memberModeEnabled: true } as Parameters<typeof writeSessionState>[0]);
  refreshMemberModeUi();
}
