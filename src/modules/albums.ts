/**
 * Album detail page: cover upload, type, repertoire order, and add/remove tracks.
 */

import { API_ALBUMS, API_SONGS } from "../config";
import { t } from "../i18n";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";
import { confirmAction } from "../utils/ui";

/**
 * Renders the album detail page (cover, tracks, metadata).
 */
export const renderAlbumDetail = (container: HTMLElement, aid_param: string, showToast: Function) => {
  const fetchAlbum = async () => {
    const album = await fetchJson<any>(`${API_ALBUMS}/${aid_param}`, { credentials: "same-origin" });
    const allSongs = await fetchJson<any[]>(API_SONGS, { credentials: "same-origin" });

    container.innerHTML = `
      <div class="detail-topbar">
        <nav class="breadcrumb">
          <a href="/?view=albums">${t("menuAlbums")}</a>
          <span>/</span>
          <span>${t("crumbDetail")}</span>
        </nav>
        <div class="detail-title-row">
          <div class="stack" style="gap:0.3rem;">
             <span class="badge" style="background:var(--accent); font-size:0.65rem;">${album.album_type || 'LP'}</span>
             <h1 style="margin:0;">${escapeHtml(album.title)}</h1>
          </div>
        </div>
      </div>

      <div style="display:grid; grid-template-columns: 1fr 2fr; gap:2rem;">
        <!-- Album cover & settings column -->
        <div class="panel">
          <h2>${t("albumDetailSettings")}</h2>
          <div id="album-cover-view" style="width:100%; aspect-ratio:1; background:rgba(0,0,0,0.2); border-radius:12px; overflow:hidden; display:flex; align-items:center; justify-content:center; margin-bottom:1.5rem; border:1px solid var(--border);">
            ${album.cover_url ? `<img src="${escapeHtml(album.cover_url)}" style="width:100%; height:100%; object-fit:cover;" />` : `<p style="color:var(--muted);">${t("albumNoCover")}</p>`}
          </div>
          
          <div class="stack" style="gap:1rem;">
            <div class="stack" style="gap:0.4rem;">
              <label style="font-size:0.8rem; color:var(--muted);">${t("albumTypeLabel")}</label>
              <select id="select-album-type" style="width:100%;">
                <option value="LP" ${album.album_type === 'LP' ? 'selected' : ''}>${t("albumTypeOptionLp")}</option>
                <option value="EP" ${album.album_type === 'EP' ? 'selected' : ''}>${t("albumTypeOptionEp")}</option>
                <option value="Single" ${album.album_type === 'Single' ? 'selected' : ''}>${t("albumTypeOptionSingle")}</option>
                <option value="Demo" ${album.album_type === 'Demo' ? 'selected' : ''}>${t("albumTypeOptionDemo")}</option>
                <option value="Live" ${album.album_type === 'Live' ? 'selected' : ''}>${t("albumTypeOptionLive")}</option>
              </select>
            </div>
            <div class="stack" style="gap:0.4rem;">
              <label style="font-size:0.8rem; color:var(--muted);">${t("songsStatusLabel")}</label>
              <select id="select-album-published" style="width:100%;">
                <option value="0" ${album.published ? "" : "selected"}>${t("songsStatusDraft")}</option>
                <option value="1" ${album.published ? "selected" : ""}>${t("songsStatusPublished")}</option>
              </select>
            </div>
            
            <div class="stack" style="gap:0.4rem;">
              <label style="font-size:0.8rem; color:var(--muted);">${t("albumChangeCover")}</label>
              <input type="file" id="input-album-cover" accept="image/*" />
            </div>
            
            <button class="btn btn-primary" id="btn-save-album-meta" style="width:100%;">${t("albumSaveChanges")}</button>
          </div>
        </div>

        <!-- REPERTORIO Y ORDEN -->
        <div class="panel">
          <h2>${t("albumRepertoire")}</h2>
          <div id="album-songs-list" class="stack" style="gap:0.75rem; margin-bottom:1.5rem;"></div>
          
          <div id="add-song-container" class="stack" style="gap:0.5rem; border-top:1px solid var(--border); padding-top:1.5rem; display:${(album.album_type === 'Single' && album.songs?.length >= 1) ? 'none' : 'flex'};">
            <label style="font-size:0.8rem; color:var(--muted);">${t("albumAddExistingSong")}</label>
            <div style="display:flex; gap:0.5rem;">
              <select id="select-add-song-album" style="flex:1;">
                ${allSongs.map((s: any) => `<option value="${s.id}">${escapeHtml(s.title)}</option>`).join("")}
              </select>
              <button class="btn btn-primary" id="btn-add-song-album">+</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const list = document.getElementById("album-songs-list")!;
    list.innerHTML = (album.songs || []).map((s: any, idx: number) => `
      <div class="panel song-row" data-id="${s.id}" style="display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.02);">
        <div style="display:flex; align-items:center; gap:1rem;">
          <span style="opacity:0.3; font-size:0.8rem; font-weight:700;">${idx + 1}</span>
          <div style="display:flex; flex-direction:column;">
            <a href="/?view=song&song=${s.id}" style="color:white; text-decoration:none; font-weight:700;">${escapeHtml(s.title)}</a>
            ${s.published ? `<span style="font-size:0.65rem; color:var(--accent);">${t("songPublishedAt", { at: escapeHtml(s.published_at || "---") })}</span>` : `<span style="font-size:0.65rem; color:var(--muted);">${t("songDraft")}</span>`}
          </div>
        </div>
        <div style="display:flex; gap:0.5rem;">
          <button class="btn btn-ghost btn-compact move-up" data-id="${s.id}">↑</button>
          <button class="btn btn-ghost btn-compact move-down" data-id="${s.id}">↓</button>
          <button class="btn btn-ghost btn-compact del-album-song" data-id="${s.id}" style="color:red;">✕</button>
        </div>
      </div>
    `).join("");

    const updateOrder = async (newSongs: any[]) => {
      await fetchOk(`${API_ALBUMS}/${aid_param}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ song_order: newSongs.map(s => s.id) }),
        credentials: "same-origin"
      });
      fetchAlbum();
    };

    list.querySelectorAll(".move-up").forEach(b => b.addEventListener("click", () => {
      const id = (b as any).dataset.id;
      const idx = album.songs.findIndex((s:any) => String(s.id) === id);
      if (idx > 0) {
        const arr = [...album.songs];
        [arr[idx-1], arr[idx]] = [arr[idx], arr[idx-1]];
        updateOrder(arr);
      }
    }));

    list.querySelectorAll(".move-down").forEach(b => b.addEventListener("click", () => {
      const id = (b as any).dataset.id;
      const idx = album.songs.findIndex((s:any) => String(s.id) === id);
      if (idx < album.songs.length - 1) {
        const arr = [...album.songs];
        [arr[idx], arr[idx+1]] = [arr[idx+1], arr[idx]];
        updateOrder(arr);
      }
    }));

    list.querySelectorAll(".del-album-song").forEach(b => b.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: t("albumRemoveSongTitle"),
        message: t("albumRemoveSongMessage"),
        confirmText: t("albumRemoveSongConfirm"),
        danger: true
      });
      if (!ok) return;
      await fetchOk(`${API_ALBUMS}/${aid_param}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remove_song: (b as any).dataset.id }),
        credentials: "same-origin"
      });
      fetchAlbum();
    }));

    document.getElementById("btn-add-song-album")?.addEventListener("click", async () => {
      const sid = (document.getElementById("select-add-song-album") as HTMLSelectElement).value;
      await fetchOk(`${API_ALBUMS}/${aid_param}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ add_song: sid }),
        credentials: "same-origin"
      });
      fetchAlbum();
    });

    document.getElementById("btn-save-album-meta")?.addEventListener("click", async () => {
      const type = (document.getElementById("select-album-type") as HTMLSelectElement).value;
      const published = (document.getElementById("select-album-published") as HTMLSelectElement | null)?.value === "1";
      const wasPublished = Boolean(album.published);
      const file = (document.getElementById("input-album-cover") as HTMLInputElement).files?.[0];
      
      const payload: any = { album_type: type, published };
      
      const save = async (data: any) => {
        await fetchOk(`${API_ALBUMS}/${aid_param}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
          credentials: "same-origin"
        });
        fetchAlbum();
        showToast(t("toastAlbumChangesSaved"), "success");
        if (!wasPublished && published) {
          showToast("Felicidades! Este album ya esta publicado.", "success", 1800);
        }
      };

      if (file) {
        const reader = new FileReader();
        reader.onload = () => save({ ...payload, cover_url: reader.result });
        reader.readAsDataURL(file);
      } else {
        save(payload);
      }
    });
  };

  fetchAlbum();
};
