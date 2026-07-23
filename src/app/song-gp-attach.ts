/**
 * Attach / detach Guitar Pro exchange files to the current song from tab studio.
 */

import { API_SONGS } from "../config";
import { t } from "../i18n";
import { fetchOk } from "../utils/http";
import { showToast } from "../utils/toast";
import { loadGpScore, resetToCanvasTabView } from "./notation-view";
import { RS } from "./rehearsal-state";

export const SONG_GP_ACCEPT = ".gp,.gp3,.gp4,.gp5,.gpx,.gp7";
const MAX_GP_BYTES = 20 * 1024 * 1024;

export function updateSongGpAttachUi(hasGpFile: boolean): void {
  const status = document.getElementById("tab-gp-attach-status");
  const delBtn = document.getElementById("btn-tab-gp-delete") as HTMLButtonElement | null;
  if (status) status.textContent = hasGpFile ? t("songGpPresent") : t("songGpNone");
  if (delBtn) delBtn.hidden = !hasGpFile;
}

async function loadAttachedGpForSong(songId: string): Promise<void> {
  const resp = await fetch(`${API_SONGS}/${songId}/gpfile`, { credentials: "same-origin" });
  if (!resp.ok) return;
  const buf = await resp.arrayBuffer();
  RS.gpFileBytes = new Uint8Array(buf);
  await loadGpScore(RS.gpFileBytes);
}

export function registerSongGpAttachControls(resolveSongId: () => string): void {
  const uploadBtn = document.getElementById("btn-tab-gp-upload");
  const deleteBtn = document.getElementById("btn-tab-gp-delete");
  const fileInput = document.getElementById("input-tab-gp-file") as HTMLInputElement | null;

  uploadBtn?.addEventListener("click", () => {
    if (!resolveSongId()) {
      showToast(t("songChoose"), "info", 1800);
      return;
    }
    fileInput?.click();
  });

  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    const songId = resolveSongId();
    if (!songId) return;
    if (file.size > MAX_GP_BYTES) {
      showToast(t("songGpTooBig"), "error");
      return;
    }
    const orig = uploadBtn?.textContent ?? "";
    if (uploadBtn) uploadBtn.textContent = t("songGpUploading");
    try {
      const buf = await file.arrayBuffer();
      await fetchOk(`${API_SONGS}/${songId}/gpfile`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream", "X-Filename": file.name },
        body: buf,
        credentials: "same-origin",
      });
      updateSongGpAttachUi(true);
      await loadAttachedGpForSong(songId);
      showToast(t("songGpUploadOk"), "success");
    } catch {
      showToast(t("songGpUploadFail"), "error");
    } finally {
      if (uploadBtn) uploadBtn.textContent = orig || "GP";
    }
  });

  deleteBtn?.addEventListener("click", async () => {
    const songId = resolveSongId();
    if (!songId) return;
    try {
      await fetchOk(`${API_SONGS}/${songId}/gpfile`, { method: "DELETE", credentials: "same-origin" });
      resetToCanvasTabView();
      updateSongGpAttachUi(false);
      showToast(t("songGpDeleteOk"), "success");
    } catch {
      showToast(t("songGpDeleteFail"), "error");
    }
  });
}
