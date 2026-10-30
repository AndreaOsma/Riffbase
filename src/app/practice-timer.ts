import { t } from "../i18n";
import { savePracticeSession } from "../utils/practice-log";
import { icon } from "../utils/icons";

let startedAt: Date | null = null;
let elapsedSeconds = 0;
let paused = false;
let timerInterval: number | null = null;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function updateDisplay(): void {
  const el = document.getElementById("practice-timer-display");
  if (el) el.innerHTML = `${icon("timer", { size: 14 })} ${formatDuration(elapsedSeconds)}`;
}

export function mountPracticeTimer(): void {
  startedAt = new Date();
  elapsedSeconds = 0;
  paused = false;

  timerInterval = window.setInterval(() => {
    if (!paused) {
      elapsedSeconds++;
      updateDisplay();
    }
  }, 1000);

  // Click on timer display to pause/resume
  const display = document.getElementById("practice-timer-display");
  display?.addEventListener("click", () => {
    paused = !paused;
    if (display) display.style.opacity = paused ? "0.45" : "1";
  });

  // End session button
  document.getElementById("btn-end-session")?.addEventListener("click", () => showEndSessionDialog());
}

function showEndSessionDialog(): void {
  if (timerInterval !== null) {
    window.clearInterval(timerInterval);
    timerInterval = null;
    paused = true;
  }

  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:9999;display:flex;align-items:center;justify-content:center;";

  const songSelect = document.getElementById("song-select") as HTMLSelectElement | null;
  const currentSongId = songSelect?.value || "";
  const currentSongName = songSelect?.options[songSelect.selectedIndex]?.text || "";

  overlay.innerHTML = `
    <div style="background:var(--surface,#1a1a2e);border:1px solid var(--border);border-radius:12px;padding:1.5rem;max-width:420px;width:90%;box-shadow:0 8px 32px rgba(0,0,0,0.6);">
      <h2 style="margin:0 0 1rem; font-size:1.1rem;">${t("practiceTimerSaveTitle")}</h2>
      <p style="font-size:0.9rem;color:var(--muted);margin:0 0 1rem;">
        ${t("practiceTimerLabel")}: <strong>${formatDuration(elapsedSeconds)}</strong>
        ${currentSongName ? ` · ${currentSongName}` : ""}
      </p>
      <textarea id="end-session-notes" placeholder="${t("practiceTimerNotes")}" style="width:100%;min-height:80px;background:rgba(0,0,0,0.3);border:1px solid var(--border);border-radius:8px;color:white;padding:0.6rem;font-family:inherit;font-size:0.9rem;resize:vertical;box-sizing:border-box;"></textarea>
      <div style="display:flex;gap:0.6rem;margin-top:1rem;justify-content:flex-end;">
        <button id="end-session-discard" class="btn btn-ghost btn-compact">${t("practiceTimerDiscard")}</button>
        <button id="end-session-save" class="btn btn-primary btn-compact">${t("practiceTimerSave")}</button>
      </div>
    </div>`;

  document.body.appendChild(overlay);

  overlay.querySelector("#end-session-save")?.addEventListener("click", () => {
    const notes = (overlay.querySelector("#end-session-notes") as HTMLTextAreaElement).value.trim();
    savePracticeSession({
      date: new Date().toISOString().slice(0, 10),
      startedAt: startedAt?.toISOString() ?? new Date().toISOString(),
      durationSeconds: elapsedSeconds,
      songIds: currentSongId ? [currentSongId] : [],
      notes,
    });
    document.body.removeChild(overlay);
    resetTimer();
  });

  overlay.querySelector("#end-session-discard")?.addEventListener("click", () => {
    document.body.removeChild(overlay);
    resetTimer();
  });
}

function resetTimer(): void {
  startedAt = new Date();
  elapsedSeconds = 0;
  paused = false;
  const display = document.getElementById("practice-timer-display");
  if (display) display.style.opacity = "1";
  updateDisplay();
  timerInterval = window.setInterval(() => {
    if (!paused) {
      elapsedSeconds++;
      updateDisplay();
    }
  }, 1000);
}
