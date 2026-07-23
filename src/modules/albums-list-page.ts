/**
 * Album index: search grid, empty states, and inline create flow.
 */

import { API_ALBUMS } from "../config";
import { fetchJson } from "../utils/http";
import { showToast } from "../utils/toast";
import { escapeHtml } from "../utils/sanitize";
import { bindListShortcuts } from "../utils/ui";
import { listResultsCount, t } from "../i18n";
import type { AlbumRow } from "../types/api";
import { renderAlbumCoverThumb } from "../utils/album-cover";

export function mountAlbumsListView(cont: HTMLElement, remountApp: () => void): void {
  void fetchJson<AlbumRow[]>(API_ALBUMS, { credentials: "same-origin" }).then((albums) => {
  cont.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
      <h1>${t("menuAlbums")}</h1>
      <button class="btn btn-primary" id="btn-new-album">${t("albumNewTitle")}</button>
    </div>
    <div class="list-toolbar">
      <input id="albums-search" type="search" placeholder="${t("albumsSearchPh")}" />
      <span id="albums-count" class="list-count"></span>
    </div>
    <div id="albums-list" class="responsive-grid-3" style="gap:1.5rem;"></div>
  `;
  bindListShortcuts({ searchInputId: "albums-search", createButtonId: "btn-new-album" });
  const albumsList = document.getElementById("albums-list");
  const albumsCount = document.getElementById("albums-count");
  const searchInput = document.getElementById("albums-search") as HTMLInputElement | null;
  const renderAlbums = () => {
    if (!albumsList) return;
    const query = (searchInput?.value || "").trim().toLowerCase();
    const filtered = (albums || []).filter((a: AlbumRow) => String(a.title || "").toLowerCase().includes(query));
    if (albumsCount) albumsCount.textContent = listResultsCount(filtered.length);
    if (!(albums || []).length) {
      albumsList.innerHTML = `<div class="empty-state"><strong>${t("albumsEmptyTitle")}</strong>${t("albumsEmptyBody")}</div>`;
      return;
    }
    if (!filtered.length) {
      albumsList.innerHTML = `<div class="empty-state"><strong>${t("albumsNoMatchTitle")}</strong>${t("albumsNoMatchBody")}</div>`;
      return;
    }
    albumsList.innerHTML = filtered
      .map(
        (a: AlbumRow) =>
          `<a href="/?view=album&album=${a.id}" class="panel" style="text-decoration:none; display:flex; flex-direction:column; gap:0.5rem; text-align:center;">${renderAlbumCoverThumb(a.cover_url, "list")}<strong class="list-link-card__title">${escapeHtml(a.title)}</strong></a>`,
      )
      .join("");
  };
  renderAlbums();
  searchInput?.addEventListener("input", renderAlbums);
  document.getElementById("btn-new-album")?.addEventListener("click", () => {
    if (document.getElementById("new-album-panel")) return;
    const panel = document.createElement("div");
    panel.id = "new-album-panel";
    panel.className = "panel";
    panel.style.marginBottom = "1rem";
    panel.style.borderColor = "var(--accent)";
    panel.innerHTML = `
      <h2>${t("albumsNewTitle")}</h2>
      <div class="stack" style="gap:0.5rem;">
        <input id="album-title-inline" type="text" placeholder="${t("albumsTitlePh")}" />
        <p id="album-form-error" style="display:none; margin:0; font-size:0.78rem; color:#ff9f9f;">${t("requiredTitle")}</p>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:0.75rem;">
        <button class="btn btn-ghost" id="album-cancel-inline">${t("sessionsCancel")}</button>
        <button class="btn btn-primary" id="album-create-inline">${t("sessionsCreate")}</button>
      </div>
    `;
    const list = document.getElementById("albums-list");
    if (!list) return;
    list.parentElement?.insertBefore(panel, list);
    const titleInput = panel.querySelector("#album-title-inline") as HTMLInputElement | null;
    const errorEl = panel.querySelector("#album-form-error") as HTMLElement | null;
    titleInput?.focus();
    panel.querySelector("#album-cancel-inline")?.addEventListener("click", () => panel.remove());
    panel.querySelector("#album-create-inline")?.addEventListener("click", async () => {
      const title = String(titleInput?.value || "").trim();
      if (!title) {
        if (errorEl) errorEl.style.display = "block";
        return;
      }
      if (errorEl) errorEl.style.display = "none";
      try {
        const created = await fetchJson<{ id: number }>(API_ALBUMS, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title }),
          credentials: "same-origin"
        });
        showToast(t("toastAlbumCreated"), "success", 1200);
        if (created?.id) {
          location.href = `/?view=album&album=${created.id}`;
          return;
        }
        remountApp();
      } catch {
        showToast(t("toastAlbumCreateFail"), "error", 1700);
      }
    });
  });
  }).catch(() => {
    cont.innerHTML = `<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2rem;"><h1>${t("menuAlbums")}</h1></div><p class="panel">${t("albumsLoadError")}</p>`;
  });
}
