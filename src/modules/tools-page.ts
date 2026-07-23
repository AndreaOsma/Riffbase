/**
 * Tools hub: convert audio or MIDI to MusicXML (async jobs + background polling).
 */

import { API_SONGS, API_TRANSCRIPTION_HISTORY, API_TRANSCRIPTION_JOBS } from "../config";
import type { LocaleKey } from "../i18n/types";
import { t } from "../i18n";
import {
  getTranscriptionActiveMeta,
  getTranscriptionLastPoll,
  getTranscriptionLastPollJobId,
  resumeTranscriptionFromStorage,
  startTranscriptionBackground,
  subscribeTranscriptionBackground,
  waitForTranscriptionJobDone,
  type JobPoll,
  type TranscriptionActiveMeta,
} from "../services/transcription-background";
import { buildTabFromXml } from "../domain/musicxml";
import { fetchJson } from "../utils/http";
import { writeSessionState } from "../utils/session-storage";
import { escapeHtml } from "../utils/sanitize";

type Translate = (key: LocaleKey, replacements?: Record<string, string | number>) => string;

type SongRow = { id: number; title: string };

type HistoryRow = {
  id: number;
  external_id: string;
  created_at: string;
  finished_at: string;
  filename: string;
  status: string;
  song_id: number | null;
  saved_to_song: number;
  error_message: string | null;
  meta: { source?: string; note_events?: number; parts?: number; midi_instruments?: number; http_code?: number };
  song_title: string | null;
};

const STAGE_I18N: Partial<Record<string, LocaleKey>> = {
  upload: "toolsStageUpload",
  queued: "toolsStageQueued",
  read: "toolsStageRead",
  validate: "toolsStageValidate",
  decode_midi: "toolsStageDecodeMidi",
  load_model: "toolsStageLoadModel",
  prepare: "toolsStagePrepare",
  predict: "toolsStagePredict",
  write_midi: "toolsStageWriteMidi",
  musicxml_convert: "toolsStageMusicxmlConvert",
  finalize: "toolsStageFinalize",
  save_song: "toolsStageSaveSong",
  done: "toolsStageDone",
  error: "toolsStageError",
};

function postMultipartWithUploadProgress(
  url: string,
  fd: FormData,
  onUploadProgress: (pct: number | null) => void,
): Promise<{ ok: boolean; status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.responseType = "text";
    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable && e.total > 0) {
        onUploadProgress(Math.round((100 * e.loaded) / e.total));
      } else {
        onUploadProgress(null);
      }
    });
    xhr.addEventListener("load", () => {
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        text: typeof xhr.response === "string" ? xhr.response : "",
      });
    });
    xhr.addEventListener("error", () => reject(new Error(t("toolsErrorNetwork"))));
    xhr.addEventListener("abort", () => reject(new Error(t("toolsErrorAborted"))));
    xhr.send(fd);
  });
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  const u = URL.createObjectURL(blob);
  a.href = u;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(u);
}

function baseFilename(name: string): string {
  const base = name.replace(/[/\\]/g, "").replace(/\.[^.]+$/, "");
  return base.trim() || t("toolsDefaultFileBase");
}

export function mountToolsPage(cont: HTMLElement, showToast: (msg: string, variant?: "success" | "error" | "info", duration?: number) => void): void {
  const tr: Translate = t;
  cont.innerHTML = `
    <div class="detail-topbar">
      <nav class="breadcrumb">
        <a href="/">${escapeHtml(tr("toolsBreadcrumbHome"))}</a>
        <span>/</span>
        <span>${escapeHtml(tr("toolsPageTitle"))}</span>
      </nav>
      <h1 style="margin:0.2rem 0 0;">${escapeHtml(tr("toolsPageTitle"))}</h1>
    </div>
    <p class="page-subtitle">${escapeHtml(tr("toolsIntro"))}</p>

    <div class="panel stack" style="gap:1.25rem; max-width:42rem;">
      <div>
        <h2 style="margin:0 0 0.5rem;">${escapeHtml(tr("toolsAudioToScoreTitle"))}</h2>
        <p style="margin:0; color:var(--muted); font-size:0.88rem;">${escapeHtml(tr("toolsAudioToScoreDesc"))}</p>
      </div>
      <fieldset class="tools-mode-row" style="margin:0; padding:0; border:none;">
        <legend class="label-muted" style="margin-bottom:0.35rem;">${escapeHtml(tr("toolsModeLegend"))}</legend>
        <label>
          <input type="radio" name="tools-mode" id="tools-mode-file" value="file" checked />
          <span>${escapeHtml(tr("toolsModeFileOnly"))}</span>
        </label>
        <label>
          <input type="radio" name="tools-mode" id="tools-mode-song" value="song" />
          <span>${escapeHtml(tr("toolsModeAssignSong"))}</span>
        </label>
      </fieldset>
      <div id="tools-row-song" class="stack" style="gap:0.65rem; display:none;">
        <div class="stack" style="gap:0.5rem;">
          <label class="label-muted" for="tools-song">${escapeHtml(tr("toolsSelectSong"))}</label>
          <select id="tools-song" style="width:100%; max-width:100%;"></select>
        </div>
        <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; font-size:0.88rem;">
          <input type="checkbox" id="tools-apply" checked />
          <span>${escapeHtml(tr("toolsApplyToSong"))}</span>
        </label>
      </div>
      <div class="stack" style="gap:0.5rem;">
        <label class="label-muted" for="tools-file">${escapeHtml(tr("toolsPickFile"))}</label>
        <input id="tools-file" type="file" accept=".wav,.mp3,.flac,.ogg,.m4a,.aac,.webm,.mid,.midi,audio/*" />
      </div>
      <div id="tools-progress-wrap" class="tools-progress-wrap" aria-live="polite" aria-busy="false">
        <div class="tools-progress-head">
          <span class="tools-progress-spinner" role="presentation" aria-hidden="true"></span>
          <div id="tools-progress-status" class="tools-progress-status"></div>
        </div>
        <div class="tools-progress-track">
          <div id="tools-progress-fill" class="tools-progress-fill"></div>
        </div>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:center;">
        <button type="button" class="btn btn-primary" id="tools-run">${escapeHtml(tr("toolsRun"))}</button>
        <button type="button" class="btn btn-ghost btn-compact" id="tools-download-xml" style="display:none;">${escapeHtml(tr("toolsDownloadXml"))}</button>
        <button type="button" class="btn btn-ghost btn-compact" id="tools-copy-xml" style="display:none;">${escapeHtml(tr("toolsCopyXml"))}</button>
        <a class="btn btn-ghost btn-compact" id="tools-open-editor" href="#" style="display:none;">${escapeHtml(tr("toolsOpenEditor"))}</a>
      </div>
      <div id="tools-meta" class="label-muted" style="font-size:0.8rem; display:none;"></div>
      <div class="tools-history-wrap stack" style="gap:0.5rem;">
        <h2 style="margin:0;">${escapeHtml(tr("toolsHistoryTitle"))}</h2>
        <p class="label-muted" style="margin:0; font-size:0.88rem;">${escapeHtml(tr("toolsHistorySubtitle"))}</p>
        <div class="tools-history-scroll">
          <table class="tools-history-table">
            <thead>
              <tr>
                <th>${escapeHtml(tr("toolsHistoryColWhen"))}</th>
                <th>${escapeHtml(tr("toolsHistoryColFile"))}</th>
                <th>${escapeHtml(tr("toolsHistoryColSource"))}</th>
                <th>${escapeHtml(tr("toolsHistoryColSong"))}</th>
                <th>${escapeHtml(tr("toolsHistoryColStatus"))}</th>
                <th>${escapeHtml(tr("toolsHistoryColActions"))}</th>
              </tr>
            </thead>
            <tbody id="tools-history-body"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const modeFile = cont.querySelector("#tools-mode-file") as HTMLInputElement;
  const modeSong = cont.querySelector("#tools-mode-song") as HTMLInputElement;
  const rowSong = cont.querySelector("#tools-row-song") as HTMLDivElement;
  const sel = cont.querySelector("#tools-song") as HTMLSelectElement;
  const fileIn = cont.querySelector("#tools-file") as HTMLInputElement;
  const applyCb = cont.querySelector("#tools-apply") as HTMLInputElement;
  const runBtn = cont.querySelector("#tools-run") as HTMLButtonElement;
  const dlBtn = cont.querySelector("#tools-download-xml") as HTMLButtonElement;
  const copyBtn = cont.querySelector("#tools-copy-xml") as HTMLButtonElement;
  const openEd = cont.querySelector("#tools-open-editor") as HTMLAnchorElement;
  const metaEl = cont.querySelector("#tools-meta") as HTMLDivElement;
  const progWrap = cont.querySelector("#tools-progress-wrap") as HTMLDivElement;
  const progStatus = cont.querySelector("#tools-progress-status") as HTMLDivElement;
  const progFill = cont.querySelector("#tools-progress-fill") as HTMLDivElement;
  const historyBody = cont.querySelector("#tools-history-body") as HTMLTableSectionElement;

  let lastXml: string | null = null;
  let lastDownloadBase = "transcription";

  let operationStartedAt = Date.now();
  let uploadPct: number | null = 0;
  let lastServerJob: JobPoll | null = null;
  let repaintTimer: number | null = null;
  let waitingOnJobId: string | null = null;

  function stageLabel(stage: string): string {
    const k = STAGE_I18N[stage];
    return k ? tr(k) : stage;
  }

  function stopRepaintTimer(): void {
    if (repaintTimer !== null) {
      clearInterval(repaintTimer);
      repaintTimer = null;
    }
  }

  function repaintProgress(): void {
    if (!progWrap.classList.contains("is-active")) return;
    const base = getTranscriptionActiveMeta()?.startedAt ?? operationStartedAt;
    const seconds = Math.max(0, Math.floor((performance.now() - base) / 1000));
    let bar: number;
    if (!lastServerJob) {
      if (uploadPct === null) {
        bar = 4;
        progFill.classList.add("tools-progress-fill--busy");
        progFill.style.width = "35%";
      } else {
        progFill.classList.remove("tools-progress-fill--busy");
        bar = Math.min(12, Math.round((uploadPct / 100) * 12));
        progFill.style.width = `${bar}%`;
      }
      progStatus.textContent = tr("toolsJobStatus", {
        seconds,
        percent: String(bar),
        stage: stageLabel("upload"),
      });
      return;
    }
    progFill.classList.remove("tools-progress-fill--busy");
    bar = Math.min(100, Math.round(12 + lastServerJob.percent * 0.88));
    progFill.style.width = `${bar}%`;
    progStatus.textContent = tr("toolsJobStatus", {
      seconds,
      percent: String(bar),
      stage: stageLabel(lastServerJob.stage),
    });
  }

  function setProgressVisible(active: boolean): void {
    progWrap.classList.toggle("is-active", active);
    progWrap.setAttribute("aria-busy", active ? "true" : "false");
    if (!active) {
      stopRepaintTimer();
      progFill.style.width = "0%";
      progFill.classList.remove("tools-progress-fill--busy");
      progStatus.textContent = "";
      lastServerJob = null;
      uploadPct = 0;
    } else {
      stopRepaintTimer();
      repaintTimer = window.setInterval(repaintProgress, 280) as unknown as number;
      repaintProgress();
    }
  }

  function formatHistoryWhen(iso: string): string {
    const s = (iso || "").trim();
    if (s.length >= 16) return s.slice(0, 16).replace("T", " ");
    return s || "—";
  }

  function historySourceLabel(meta: HistoryRow["meta"]): string {
    const src = meta?.source;
    if (src === "midi") return tr("toolsSourceMidi");
    if (src === "audio") return tr("toolsSourceAudio");
    return t("toolsMetaUnknown");
  }

  async function loadHistory(): Promise<void> {
    if (!historyBody) return;
    historyBody.innerHTML = `<tr><td colspan="6" class="label-muted">${escapeHtml(tr("toolsHistoryLoading"))}</td></tr>`;
    try {
      const rows = await fetchJson<HistoryRow[]>(`${API_TRANSCRIPTION_HISTORY}?limit=50`, { credentials: "same-origin" });
      if (!rows.length) {
        historyBody.innerHTML = `<tr><td colspan="6" class="label-muted">${escapeHtml(tr("toolsHistoryEmpty"))}</td></tr>`;
        return;
      }
      const parts: string[] = [];
      for (const r of rows) {
        const fn = escapeHtml(r.filename || t("toolsMetaUnknown"));
        const when = escapeHtml(formatHistoryWhen(r.finished_at || r.created_at));
        const src = escapeHtml(historySourceLabel(r.meta));
        const st = r.status === "done" ? tr("toolsStatusDone") : tr("toolsStatusError");
        const stHtml = escapeHtml(st);
        let songCell = t("toolsMetaUnknown");
        if (r.song_title) {
          songCell = escapeHtml(r.song_title);
        } else if (r.song_id != null) {
          songCell = `#${r.song_id}`;
        }
        const savedTag =
          r.status === "done" && r.saved_to_song
            ? ` <span class="label-muted" style="font-size:0.78rem;">(${escapeHtml(tr("toolsHistorySavedTag"))})</span>`
            : "";
        const errHint = r.error_message ? escapeHtml(r.error_message.slice(0, 120)) : "";
        const errTitle = escapeHtml(r.error_message || "");
        const statusInner =
          r.status === "error" && errHint
            ? `${stHtml}<div class="label-muted" style="font-size:0.78rem;margin-top:0.2rem;" title="${errTitle}">${errHint}${(r.error_message?.length || 0) > 120 ? "…" : ""}</div>`
            : `${stHtml}${savedTag}`;
        const dlUrl = `${API_TRANSCRIPTION_HISTORY}/${r.id}/musicxml`;
        const baseName = baseFilename(r.filename || t("toolsDefaultScoreBase"));
        const actions: string[] = [];
        if (r.status === "done") {
          actions.push(
            `<a class="btn btn-ghost btn-compact" href="${dlUrl}" download="${escapeHtml(`${baseName}.musicxml`)}" target="_blank" rel="noopener">${escapeHtml(tr("toolsHistoryDownload"))}</a>`,
          );
        }
        if (r.song_id != null) {
          actions.push(
            `<a class="btn btn-ghost btn-compact" href="/?song=${encodeURIComponent(String(r.song_id))}">${escapeHtml(tr("toolsHistoryOpenSong"))}</a>`,
          );
        }
        parts.push(
          `<tr><td>${when}</td><td>${fn}</td><td>${src}</td><td>${songCell}</td><td>${statusInner}</td><td class="tools-history-actions">${actions.join("")}</td></tr>`,
        );
      }
      historyBody.innerHTML = parts.join("");
    } catch {
      historyBody.innerHTML = `<tr><td colspan="6" class="label-muted">${escapeHtml(tr("toolsHistoryLoadFail"))}</td></tr>`;
    }
  }

  function applySuccessUi(final: JobPoll, meta: TranscriptionActiveMeta): void {
    lastXml = typeof final.musicxml === "string" ? final.musicxml : null;
    lastDownloadBase = meta.fileBase || lastDownloadBase;

    if (meta.assignSong && meta.songId != null) {
      openEd.href = `/?song=${meta.songId}`;
      openEd.style.display = "inline-flex";
      showToast(final.saved ? tr("toolsSuccessSaved") : tr("toolsSuccess"), "success", 3200);
      if (final.saved && lastXml) {
        try {
          const { tabText } = buildTabFromXml(lastXml, "bass");
          writeSessionState({
            pendingTabBassForSongId: String(meta.songId),
            pendingTabBassText: tabText,
          });
          showToast(tr("toolsBassTabStudioHint"), "info", 5200);
        } catch {
          /* bass TAB may fail for unusual MusicXML */
        }
      }
    } else {
      showToast(tr("toolsSuccess"), "success", 3200);
    }

    if (lastXml) {
      dlBtn.style.display = "inline-flex";
      copyBtn.style.display = "inline-flex";
    }

    const m = final.meta;
    if (m) {
      const parts: string[] = [];
      if (m.source === "midi") {
        parts.push(`${tr("toolsMetaSource")}: ${tr("toolsMetaMidiLabel")}`);
        if (typeof m.parts === "number") parts.push(`${tr("toolsMetaMidiTracks")}: ${m.parts}`);
      } else {
        parts.push(`${tr("toolsMetaSource")}: ${tr("toolsMetaAudioLabel")}`);
        if (typeof m.note_events === "number") parts.push(`${tr("toolsMetaNotes")}: ${m.note_events}`);
        if (typeof m.midi_instruments === "number") parts.push(`${tr("toolsMetaMidiLabel")}: ${m.midi_instruments}`);
      }
      metaEl.textContent = parts.join(" · ");
      metaEl.style.display = "block";
    }
  }

  function handleTerminalFromPoll(final: JobPoll, meta: TranscriptionActiveMeta): void {
    try {
      if (final.status === "error") {
        const err = String(final.error || tr("toolsErrorGeneric"));
        if (final.code === 503) {
          showToast(`${tr("toolsUnavailable")} ${err}`, "error", 5200);
        } else {
          showToast(err, "error", 4800);
        }
        return;
      }
      applySuccessUi(final, meta);
    } finally {
      void loadHistory();
    }
  }

  function syncModeUi(): void {
    const song = modeSong.checked;
    rowSong.style.display = song ? "grid" : "none";
    dlBtn.style.display = "none";
    copyBtn.style.display = "none";
    openEd.style.display = "none";
    metaEl.style.display = "none";
    lastXml = null;
  }

  modeFile.addEventListener("change", syncModeUi);
  modeSong.addEventListener("change", syncModeUi);

  subscribeTranscriptionBackground(() => {
    if (!waitingOnJobId || getTranscriptionLastPollJobId() !== waitingOnJobId) return;
    lastServerJob = getTranscriptionLastPoll();
    if (progWrap.classList.contains("is-active")) repaintProgress();
  });

  fetchJson<SongRow[]>(API_SONGS, { credentials: "same-origin" })
    .then((rows) => {
      sel.innerHTML = `<option value="">${escapeHtml(tr("songChoose"))}</option>`;
      for (const r of rows) {
        const o = document.createElement("option");
        o.value = String(r.id);
        o.textContent = r.title || `#${r.id}`;
        sel.appendChild(o);
      }
    })
    .catch(() => {
      sel.innerHTML = `<option value="">${escapeHtml(tr("songEmpty"))}</option>`;
    });

  syncModeUi();
  void loadHistory();

  dlBtn.addEventListener("click", () => {
    if (!lastXml) return;
    downloadText(`${lastDownloadBase}.musicxml`, lastXml, "application/vnd.recordare.musicxml+xml");
  });

  copyBtn.addEventListener("click", async () => {
    if (!lastXml) return;
    try {
      await navigator.clipboard.writeText(lastXml);
      showToast(tr("toolsSuccess"), "success", 2200);
    } catch {
      showToast(tr("toolsCopyFail"), "error", 3200);
    }
  });

  resumeTranscriptionFromStorage();
  const resumeMeta = getTranscriptionActiveMeta();
  if (resumeMeta?.jobId) {
    waitingOnJobId = resumeMeta.jobId;
    lastDownloadBase = resumeMeta.fileBase || lastDownloadBase;
    operationStartedAt = resumeMeta.startedAt;
    const rj = getTranscriptionLastPoll();
    if (rj && (rj.status === "done" || rj.status === "error")) {
      handleTerminalFromPoll(rj, resumeMeta);
      waitingOnJobId = null;
      setProgressVisible(false);
    } else {
      runBtn.disabled = true;
      setProgressVisible(true);
      uploadPct = 100;
      lastServerJob = rj ?? { status: "running", percent: 0, stage: "queued" };
      repaintProgress();
      void waitForTranscriptionJobDone(resumeMeta.jobId)
        .then((final) => {
          handleTerminalFromPoll(final, resumeMeta);
        })
        .finally(() => {
          waitingOnJobId = null;
          runBtn.disabled = false;
          setProgressVisible(false);
        });
    }
  }

  runBtn.addEventListener("click", async () => {
    const file = fileIn.files?.[0];
    if (!file) {
      showToast(tr("toolsErrorNoFile"), "error", 2800);
      return;
    }
    const assignSong = modeSong.checked;
    const sid = Number.parseInt(sel.value, 10);
    if (assignSong) {
      if (!Number.isFinite(sid) || sid <= 0) {
        showToast(tr("toolsErrorNoSong"), "error", 2800);
        return;
      }
    }

    lastXml = null;
    lastDownloadBase = baseFilename(file.name);
    dlBtn.style.display = "none";
    copyBtn.style.display = "none";
    openEd.style.display = "none";
    metaEl.style.display = "none";

    runBtn.disabled = true;
    operationStartedAt = Date.now();
    setProgressVisible(true);
    uploadPct = 0;
    lastServerJob = null;
    repaintProgress();

    const fd = new FormData();
    fd.append("file", file, file.name);
    if (assignSong) {
      fd.append("song_id", String(sid));
      if (applyCb.checked) fd.append("apply", "1");
    }

    try {
      const res = await postMultipartWithUploadProgress(API_TRANSCRIPTION_JOBS, fd, (pct) => {
        uploadPct = pct;
        repaintProgress();
      });

      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const j = JSON.parse(res.text) as { message?: string; description?: string };
          msg = String(j.message || j.description || msg);
        } catch {
          if (res.text.length < 200) msg = res.text;
        }
        if (res.status === 429) {
          showToast(tr("toolsTooManyJobs"), "error", 4800);
        } else if (res.status === 503) {
          showToast(`${tr("toolsUnavailable")} ${msg}`, "error", 5200);
        } else {
          showToast(msg, "error", 4200);
        }
        return;
      }

      const created = JSON.parse(res.text) as { id?: string };
      const jobId = typeof created.id === "string" ? created.id : "";
      if (!jobId) {
        showToast(tr("toolsInvalidJobResponse"), "error", 3200);
        return;
      }

      const meta: TranscriptionActiveMeta = {
        jobId,
        fileBase: lastDownloadBase,
        assignSong,
        songId: assignSong ? sid : null,
        startedAt: operationStartedAt,
      };
      waitingOnJobId = jobId;
      uploadPct = 100;
      lastServerJob = { status: "running", percent: 0, stage: "queued" };
      repaintProgress();
      startTranscriptionBackground(meta);

      const final = await waitForTranscriptionJobDone(jobId);
      handleTerminalFromPoll(final, meta);
    } catch (e) {
      showToast(String(e), "error", 4000);
    } finally {
      waitingOnJobId = null;
      setProgressVisible(false);
      runBtn.disabled = false;
    }
  });
}
