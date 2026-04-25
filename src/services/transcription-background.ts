/**
 * Polls transcription jobs independently of the current SPA view.
 * Persists the active job in sessionStorage so a full reload can resume polling
 * until the server result is pruned.
 */

import { API_TRANSCRIPTION_JOBS } from "../config";
import { t } from "../i18n";
import { showToast } from "../utils/toast";

const STORAGE_ACTIVE = "studio-transcription-active";

export type JobPoll = {
  id?: string;
  status: string;
  percent: number;
  stage: string;
  error?: string;
  ok?: boolean;
  code?: number;
  musicxml?: string;
  meta?: { source?: string; note_events?: number; parts?: number; midi_instruments?: number };
  saved?: boolean;
};

export type TranscriptionActiveMeta = {
  jobId: string;
  fileBase: string;
  assignSong: boolean;
  songId: number | null;
  startedAt: number;
};

let lastPoll: JobPoll | null = null;
let lastPollJobId: string | null = null;
let activeMeta: TranscriptionActiveMeta | null = null;
let abortCtl: AbortController | null = null;
const subscribers = new Set<() => void>();

function notify(): void {
  for (const cb of [...subscribers]) {
    try {
      cb();
    } catch {
      /* ignore */
    }
  }
}

export function subscribeTranscriptionBackground(cb: () => void): () => void {
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}

export function getTranscriptionLastPoll(): JobPoll | null {
  return lastPoll;
}

export function getTranscriptionLastPollJobId(): string | null {
  return lastPollJobId;
}

export function getTranscriptionActiveMeta(): TranscriptionActiveMeta | null {
  return activeMeta ?? readStoredActive();
}

function readStoredActive(): TranscriptionActiveMeta | null {
  try {
    const r = sessionStorage.getItem(STORAGE_ACTIVE);
    if (!r) return null;
    return JSON.parse(r) as TranscriptionActiveMeta;
  } catch {
    return null;
  }
}

function writeStoredActive(m: TranscriptionActiveMeta | null): void {
  if (!m) sessionStorage.removeItem(STORAGE_ACTIVE);
  else sessionStorage.setItem(STORAGE_ACTIVE, JSON.stringify(m));
}

function isTranscriptionView(): boolean {
  return new URLSearchParams(window.location.search).get("view") === "tools";
}

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

async function fetchJob(jobId: string, signal: AbortSignal): Promise<JobPoll> {
  const res = await fetch(`${API_TRANSCRIPTION_JOBS}/${encodeURIComponent(jobId)}`, {
    credentials: "same-origin",
    signal,
  });
  if (res.status === 404) throw new Error(t("toolsTxJobLost"));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<JobPoll>;
}

async function runLoop(meta: TranscriptionActiveMeta, signal: AbortSignal): Promise<void> {
  try {
    while (!signal.aborted) {
      const j = await fetchJob(meta.jobId, signal);
      lastPoll = j;
      lastPollJobId = meta.jobId;
      notify();

      if (j.status === "done" || j.status === "error") {
        writeStoredActive(null);
        activeMeta = null;
        const onTools = isTranscriptionView();
        if (j.status === "error") {
          const err = String(j.error || "Error");
          if (!onTools) {
            showToast(err, "error", 7200, {
              label: t("toolsTxOpenTools"),
              onClick: () => {
                window.location.href = "/?view=tools";
              },
            });
          }
        } else if (!onTools) {
          showToast(t("toolsTxReadyBackground"), "success", 10000, {
            label: t("toolsTxOpenTools"),
            onClick: () => {
              window.location.href = "/?view=tools";
            },
          });
        }
        lastPoll = null;
        lastPollJobId = null;
        return;
      }
      await sleep(1000, signal);
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") return;
    writeStoredActive(null);
    activeMeta = null;
    lastPoll = {
      status: "error",
      percent: 0,
      stage: "error",
      error: String(e),
    };
    lastPollJobId = meta.jobId;
    notify();
  }
}

/**
 * Starts (or replaces) background polling. Persists meta until the job finishes.
 */
export function startTranscriptionBackground(meta: TranscriptionActiveMeta): void {
  abortCtl?.abort();
  abortCtl = new AbortController();
  const signal = abortCtl.signal;
  lastPoll = null;
  lastPollJobId = null;
  writeStoredActive(meta);
  activeMeta = meta;
  void runLoop(meta, signal);
}

/** Resume polling from sessionStorage (e.g. after full page load). */
export function resumeTranscriptionFromStorage(): void {
  const m = readStoredActive();
  if (!m?.jobId) return;
  if (abortCtl && activeMeta?.jobId === m.jobId) return;
  startTranscriptionBackground(m);
}

export function waitForTranscriptionJobDone(jobId: string): Promise<JobPoll> {
  return new Promise((resolve) => {
    const tryResolve = () => {
      const j = getTranscriptionLastPoll();
      if (!j || (j.status !== "done" && j.status !== "error")) return;
      if (getTranscriptionLastPollJobId() !== jobId) return;
      unsub();
      resolve(j);
    };
    const unsub = subscribeTranscriptionBackground(tryResolve);
    tryResolve();
  });
}
