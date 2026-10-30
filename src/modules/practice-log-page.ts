import { loadPracticeLog, deletePracticeSession, getStreakDays, getWeekTotalSeconds } from "../utils/practice-log";
import { t } from "../i18n";
import { icon } from "../utils/icons";

function pad(n: number): string { return String(n).padStart(2, "0"); }

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${pad(m)}m` : `${m}m`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function mountPracticeLogPage(cont: HTMLElement): void {
  function render() {
    const sessions = loadPracticeLog().slice().reverse();
    const streak = getStreakDays();
    const weekTotal = getWeekTotalSeconds();
    const avgDaily = sessions.length > 0
      ? Math.round(loadPracticeLog().reduce((s, x) => s + x.durationSeconds, 0) / Math.max(1, new Set(loadPracticeLog().map((x) => x.date)).size))
      : 0;

    // Build 30-day calendar
    const now = new Date();
    const sessionDates = new Set(loadPracticeLog().map((s) => s.date));
    const calCells = Array.from({ length: 30 }, (_, i) => {
      const d = new Date(now);
      d.setDate(d.getDate() - (29 - i));
      const key = d.toISOString().slice(0, 10);
      return { key, practiced: sessionDates.has(key), day: d.getDate() };
    });

    cont.innerHTML = `
      <div style="max-width:860px; margin:0 auto; padding:1rem 0;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1.2rem;">
          <h2 style="margin:0;">${t("practiceLogTitle")}</h2>
          <a href="/?view=songs" class="btn btn-ghost btn-compact">← ${t("menuSongs")}</a>
        </div>

        <!-- Stats -->
        <div style="display:flex; gap:1rem; flex-wrap:wrap; margin-bottom:1.2rem;">
          <div class="panel" style="flex:1; min-width:120px; text-align:center; padding:0.8rem;">
            <div style="font-size:1.8rem; font-weight:800; color:var(--accent);">${streak}</div>
            <div style="font-size:0.72rem; color:var(--muted); text-transform:uppercase;">${t("practiceLogStreak")} ${t("practiceLogDays")}</div>
          </div>
          <div class="panel" style="flex:1; min-width:120px; text-align:center; padding:0.8rem;">
            <div style="font-size:1.8rem; font-weight:800; color:var(--accent);">${formatDuration(weekTotal)}</div>
            <div style="font-size:0.72rem; color:var(--muted); text-transform:uppercase;">${t("practiceLogWeekTotal")}</div>
          </div>
          <div class="panel" style="flex:1; min-width:120px; text-align:center; padding:0.8rem;">
            <div style="font-size:1.8rem; font-weight:800; color:var(--accent);">${formatDuration(avgDaily)}</div>
            <div style="font-size:0.72rem; color:var(--muted); text-transform:uppercase;">${t("practiceLogAvg")}</div>
          </div>
        </div>

        <!-- 30-day calendar -->
        <div style="display:grid; grid-template-columns:repeat(10, 1fr); gap:4px; margin-bottom:1.2rem;">
          ${calCells.map((c) => `
            <div title="${c.key}" style="height:28px; border-radius:4px; background:${c.practiced ? "var(--accent)" : "var(--border)"}; display:flex; align-items:center; justify-content:center;">
              <span style="font-size:0.62rem; color:${c.practiced ? "#fff" : "var(--muted)"}; font-weight:${c.practiced ? "700" : "400"};">${c.day}</span>
            </div>`).join("")}
        </div>

        <!-- Sessions list -->
        ${sessions.length === 0
          ? `<p style="color:var(--muted); text-align:center; padding:2rem 0;">${t("practiceLogEmpty")}</p>`
          : sessions.map((s) => `
            <div class="panel" style="margin-bottom:0.6rem; padding:0.7rem 1rem;" data-session-id="${s.id}">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.4rem;">
                <div>
                  <strong>${s.date}</strong>
                  <span style="margin-left:0.6rem; font-size:0.82rem; color:var(--accent);">${formatDuration(s.durationSeconds)}</span>
                </div>
                <button class="btn btn-ghost btn-compact del-session-btn" data-id="${s.id}" style="font-size:0.7rem; color:var(--muted);" aria-label="${t("genericDelete")}">${icon("trash", { size: 16 })}</button>
              </div>
              ${s.notes ? `<div style="font-size:0.8rem; color:var(--muted); margin-top:0.3rem;">${escapeHtml(s.notes)}</div>` : ""}
            </div>`).join("")}
      </div>`;

    cont.querySelectorAll<HTMLButtonElement>(".del-session-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        deletePracticeSession(btn.dataset.id ?? "");
        render();
      });
    });
  }

  render();
}
