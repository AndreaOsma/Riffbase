/**
 * Videoclips page: upload local videos or link YouTube as external-hosted viewer.
 */

import { API_VIDEOCLIPS } from "../config";
import { t } from "../i18n";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";

type VideoClip = {
  id: number;
  title: string;
  url: string;
  source_type: "upload" | "youtube";
  created_at: string;
};

function youtubeEmbedFromUrl(raw: string): string | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  const m = text.match(/(?:v=|\/)([A-Za-z0-9_-]{11})(?:[?&].*)?$/);
  if (!m) return null;
  return `https://www.youtube.com/embed/${m[1]}`;
}

export const renderVideoclips = async (container: HTMLElement, showToast: Function) => {
  container.innerHTML = `
    <section class="panel">
      <h1 style="margin-top:0;">${t("videoclipsTitle")}</h1>
      <p style="color:var(--muted); margin-top:0;">${t("videoclipsSubtitle")}</p>
      <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-bottom:0.8rem;">
        <input id="videoclip-title" type="text" placeholder="${t("videoclipsTitlePh")}" style="min-width:220px;" />
        <input id="videoclip-file" type="file" accept="video/*" />
        <button id="videoclip-upload-btn" class="btn btn-primary" type="button">${t("videoclipsUploadBtn")}</button>
      </div>
      <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-bottom:1.2rem;">
        <input id="videoclip-youtube-url" type="url" placeholder="${t("videoclipsYoutubePh")}" style="min-width:320px; flex:1;" />
        <button id="videoclip-youtube-btn" class="btn btn-ghost" type="button">${t("videoclipsYoutubeBtn")}</button>
      </div>
      <div id="videoclips-list" class="stack" style="gap:0.9rem;">${t("dashLoading")}</div>
    </section>
  `;

  const listEl = document.getElementById("videoclips-list") as HTMLElement | null;
  const renderList = async () => {
    if (!listEl) return;
    let rows: VideoClip[] = [];
    try {
      rows = await fetchJson<VideoClip[]>(API_VIDEOCLIPS, { credentials: "same-origin" });
    } catch {
      listEl.innerHTML = `<p style="margin:0; color:var(--muted);">${t("videoclipsLoadFail")}</p>`;
      return;
    }
    if (!rows.length) {
      listEl.innerHTML = `<p style="margin:0; color:var(--muted);">${t("videoclipsEmpty")}</p>`;
      return;
    }
    listEl.innerHTML = rows.map((row) => {
      const ytEmbed = row.source_type === "youtube" ? youtubeEmbedFromUrl(row.url) : null;
      const player = ytEmbed
        ? `<iframe src="${escapeHtml(ytEmbed)}" title="${escapeHtml(row.title)}" loading="lazy" allowfullscreen style="width:100%; min-height:320px; border:0; border-radius:10px;"></iframe>`
        : `<video controls preload="metadata" style="width:100%; max-height:420px; border-radius:10px; background:#000;"><source src="${escapeHtml(row.url)}" /></video>`;
      return `
        <article class="panel" style="padding:0.85rem;">
          <div style="display:flex; justify-content:space-between; gap:0.6rem; align-items:center; margin-bottom:0.5rem;">
            <strong>${escapeHtml(row.title)}</strong>
            <button class="btn btn-ghost btn-compact videoclip-del" data-id="${row.id}" type="button">${t("songsDeleteBtn")}</button>
          </div>
          ${player}
        </article>
      `;
    }).join("");
    listEl.querySelectorAll(".videoclip-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number.parseInt((btn as HTMLElement).getAttribute("data-id") || "", 10);
        if (!id) return;
        await fetchOk(`${API_VIDEOCLIPS}/${id}`, { method: "DELETE", credentials: "same-origin" });
        showToast(t("videoclipsDeleted"), "success", 1200);
        await renderList();
      });
    });
  };

  document.getElementById("videoclip-upload-btn")?.addEventListener("click", async () => {
    const titleInput = document.getElementById("videoclip-title") as HTMLInputElement | null;
    const fileInput = document.getElementById("videoclip-file") as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) {
      showToast(t("videoclipsPickFile"), "info", 1400);
      return;
    }
    const formData = new FormData();
    formData.append("file", file, file.name || "video.mp4");
    formData.append("title", String(titleInput?.value || "").trim() || "Video");
    formData.append("source_type", "upload");
    await fetchOk(API_VIDEOCLIPS, { method: "POST", body: formData, credentials: "same-origin" });
    if (fileInput) fileInput.value = "";
    showToast(t("videoclipsUploaded"), "success", 1400);
    await renderList();
  });

  document.getElementById("videoclip-youtube-btn")?.addEventListener("click", async () => {
    const titleInput = document.getElementById("videoclip-title") as HTMLInputElement | null;
    const ytInput = document.getElementById("videoclip-youtube-url") as HTMLInputElement | null;
    const url = String(ytInput?.value || "").trim();
    if (!url) {
      showToast(t("videoclipsYoutubeMissing"), "info", 1400);
      return;
    }
    await fetchOk(API_VIDEOCLIPS, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: String(titleInput?.value || "").trim() || "YouTube", url, source_type: "youtube" }),
      credentials: "same-origin",
    });
    if (ytInput) ytInput.value = "";
    showToast(t("videoclipsYoutubeLinked"), "success", 1400);
    await renderList();
  });

  await renderList();
};
