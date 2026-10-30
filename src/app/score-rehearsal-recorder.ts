import { AudioRecorder } from "../utils/audio-recorder";
import { t } from "../i18n";
import { getSelectedSongId } from "./rehearsal-session";
import { icon } from "../utils/icons";

interface Take {
  index: number;
  blob: Blob;
  objectUrl: string;
}

const API_SONGS = "/api/songs";

let recorder: AudioRecorder | null = null;
let takes: Take[] = [];
let recTimer: number | null = null;
let recSeconds = 0;

export function registerRecorderPanel(): void {
  const recBtn = document.getElementById("btn-rec") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("btn-rec-stop") as HTMLButtonElement | null;
  const takesPanel = document.getElementById("rec-takes-panel");
  if (!recBtn) return;

  recBtn.addEventListener("click", () => startRecording(recBtn, stopBtn, takesPanel));
  stopBtn?.addEventListener("click", () => stopRecording(recBtn, stopBtn, takesPanel));

  // Disable rec when no song selected
  document.getElementById("song-select")?.addEventListener("change", () => {
    const sid = getSelectedSongId();
    if (recBtn) {
      recBtn.disabled = !sid;
      recBtn.title = sid ? t("recBtn") : t("recNoSong");
    }
  });

  // Initial state
  const sid = getSelectedSongId();
  recBtn.disabled = !sid;
  if (!sid) recBtn.title = t("recNoSong");
}

async function startRecording(
  recBtn: HTMLButtonElement,
  stopBtn: HTMLButtonElement | null,
  _takesPanel: HTMLElement | null
): Promise<void> {
  try {
    recorder = new AudioRecorder();
    await recorder.start();
  } catch (err) {
    console.warn("Recorder start error:", err);
    return;
  }
  recSeconds = 0;
  recBtn.style.display = "none";
  if (stopBtn) stopBtn.style.display = "";
  recTimer = window.setInterval(() => {
    recSeconds++;
    const el = document.getElementById("rec-elapsed");
    if (el) el.textContent = formatRecTime(recSeconds);
    // Pulse animation
    if (stopBtn) stopBtn.style.opacity = recSeconds % 2 === 0 ? "1" : "0.5";
  }, 1000);
}

async function stopRecording(
  recBtn: HTMLButtonElement,
  stopBtn: HTMLButtonElement | null,
  takesPanel: HTMLElement | null
): Promise<void> {
  if (recTimer !== null) { window.clearInterval(recTimer); recTimer = null; }
  if (stopBtn) { stopBtn.style.display = "none"; stopBtn.style.opacity = "1"; }
  recBtn.style.display = "";

  if (!recorder) return;
  let blob: Blob;
  try {
    blob = await recorder.stop();
  } catch {
    return;
  } finally {
    recorder = null;
  }

  const take: Take = {
    index: takes.length + 1,
    blob,
    objectUrl: URL.createObjectURL(blob),
  };
  takes.push(take);
  renderTakes(takesPanel);
}

function renderTakes(panel: HTMLElement | null): void {
  if (!panel) return;
  panel.style.display = takes.length > 0 ? "" : "none";
  panel.innerHTML = takes.map((take) => `
    <div class="rec-take-row" data-take="${take.index}" style="display:flex; align-items:center; gap:0.5rem; padding:0.3rem 0; border-bottom:1px solid var(--border);">
      <span style="font-size:0.75rem; color:var(--muted); min-width:52px;">Take ${take.index}</span>
      <audio src="${take.objectUrl}" controls style="height:28px; flex:1; min-width:120px;"></audio>
      <button class="btn btn-ghost btn-compact rec-save-btn" data-idx="${take.index}" style="font-size:0.72rem;">${icon("save", { size: 14 })} ${t("recTakeSave")}</button>
      <button class="btn btn-ghost btn-compact rec-del-btn" data-idx="${take.index}" style="font-size:0.72rem; color:var(--error, #f44336);" aria-label="${t("genericDelete")}">${icon("trash", { size: 16 })}</button>
    </div>
  `).join("");

  panel.querySelectorAll<HTMLButtonElement>(".rec-save-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.idx ?? "0", 10);
      saveTake(idx, btn);
    });
  });

  panel.querySelectorAll<HTMLButtonElement>(".rec-del-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.idx ?? "0", 10);
      const take = takes.find((t) => t.index === idx);
      if (take) URL.revokeObjectURL(take.objectUrl);
      takes = takes.filter((t) => t.index !== idx);
      renderTakes(panel);
    });
  });
}

async function saveTake(idx: number, btn: HTMLButtonElement): Promise<void> {
  const take = takes.find((t) => t.index === idx);
  if (!take) return;
  const sid = getSelectedSongId();
  if (!sid) return;

  btn.disabled = true;
  btn.textContent = "…";

  try {
    const form = new FormData();
    form.append("file", take.blob, `take-${idx}.webm`);
    form.append("label", `Take ${idx}`);
    form.append("recording_type", "rehearsal");

    const res = await fetch(`${API_SONGS}/${sid}/recordings`, {
      method: "POST",
      body: form,
      credentials: "include",
    });

    if (res.ok) {
      btn.innerHTML = `${icon("check", { size: 14 })} ${t("recTakeSave")}`;
      btn.style.color = "var(--success, #4caf50)";
    } else {
      btn.innerHTML = `${icon("alert", { size: 14 })} ${t("recTakeSave")}`;
      btn.style.color = "var(--error, #f44336)";
      btn.disabled = false;
    }
  } catch {
    btn.innerHTML = `${icon("alert", { size: 14 })} ${t("recTakeSave")}`;
    btn.disabled = false;
  }
}

function formatRecTime(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}
