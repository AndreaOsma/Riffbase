/**
 * Photo Sessions: Full management (List + Detail) with upload, cover management, and batch delete.
 */

import { API_SESSIONS } from "../config";
import { t } from "../i18n";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";
import { confirmAction, promptTextAction } from "../utils/ui";
import type { ShowToast } from "../types/api";
import { icon } from "../utils/icons";

export type RenderSessionsOptions = {
  initialSessionId?: string;
};

type SessionPhoto = {
  id: number;
  image_url: string;
};

type SessionRow = {
  id: number;
  title: string;
  session_date?: string | null;
  location?: string | null;
  cover_url?: string | null;
  photos?: SessionPhoto[];
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("file_read_error"));
    reader.readAsDataURL(file);
  });
}

export const renderSessions = (
  container: HTMLElement,
  showToast: ShowToast,
  options: RenderSessionsOptions = {},
) => {
  const scheduleUndoableDelete = (opts: {
    pendingMessage: string;
    onCommit: () => Promise<void>;
    onUndoMessage?: string;
    onSuccessMessage?: string;
    showToast: ShowToast;
  }) => {
    const timer = window.setTimeout(async () => {
      try {
        await opts.onCommit();
        if (opts.onSuccessMessage) opts.showToast(opts.onSuccessMessage, "success", 1400);
      } catch {
        opts.showToast(t("sessionNotDeleted"), "error", 2400);
      }
    }, 5000);
    opts.showToast(opts.pendingMessage, "info", 5200, {
      label: t("undo"),
      onClick: () => {
        window.clearTimeout(timer);
        opts.showToast(opts.onUndoMessage || t("actionCancelled"), "info", 1200);
      }
    });
  };

  const renderList = async () => {
    container.innerHTML = `
      <div class="page-header">
        <h1>${icon("camera", { size: 26 })} ${t("sessionsGalleryTitle")}</h1>
        <button id="btn-new-session" class="btn btn-primary">+ ${t("sessionsNewBtn")}</button>
      </div>
      <div id="sessions-grid" class="responsive-grid-3">
         <div class="empty-state">${t("dashLoading")}</div>
      </div>
    `;

    try {
      const sessions = await fetchJson<SessionRow[]>(API_SESSIONS, { credentials: "include" });
      const grid = document.getElementById("sessions-grid")!;
      
      if (!sessions.length) {
        grid.innerHTML = `<div class="empty-state"><strong>${t("sessionsEmptyTitle")}</strong></div>`;
      } else {
        grid.innerHTML = sessions.map((s) => `
          <div class="panel session-card" data-id="${s.id}" style="cursor:pointer; padding:0; overflow:hidden;">
            <div style="width:100%; aspect-ratio:1; background:#111; display:flex; align-items:center; justify-content:center;">
               ${s.cover_url ? `<img src="${escapeHtml(s.cover_url)}" style="width:100%; height:100%; object-fit:cover;" alt="" />` : `<span style="color:var(--muted); line-height:0;" aria-hidden="true">${icon("camera", { size: 40 })}</span>`}
            </div>
            <div style="padding:1rem;">
               <strong>${escapeHtml(s.title)}</strong>
               <div style="font-size:0.75rem; color:var(--muted); margin-top:0.3rem;">${escapeHtml(s.session_date || "")}</div>
            </div>
          </div>
        `).join("");

        document.querySelectorAll(".session-card").forEach(card => {
           card.addEventListener("click", () => renderDetail((card as HTMLElement).dataset.id!));
        });
      }

      document.getElementById("btn-new-session")!.onclick = async () => {
        const title = await promptTextAction({ title: t("sessionsNewBtn"), message: t("sessionsNewNamePrompt") });
        if (title) {
          const today = new Date().toISOString().slice(0, 10);
          await fetchOk(API_SESSIONS, { 
            method: "POST", 
            headers: {"Content-Type":"application/json"}, 
            body: JSON.stringify({ title, session_date: today }), 
            credentials: "include" 
          });
          renderList();
        }
      };
    } catch { }
  };

  const renderDetail = async (id: string) => {
    container.innerHTML = `<div class="empty-state">${t("dashLoading")}</div>`;
    const s = await fetchJson<SessionRow>(`${API_SESSIONS}/${id}`, { credentials: "include" });
    let selectedPhotoIds = new Set<number>();
    
    container.innerHTML = `
      <div class="page-header">
        <nav class="breadcrumb">
          <button id="btn-back-sessions" class="btn btn-ghost btn-compact">← ${t("menuSessions")}</button>
          <span>/</span>
          <span>${t("crumbDetail")}</span>
        </nav>
        <h1>${escapeHtml(s.title)}</h1>
        <div style="display:flex; gap:0.5rem;">
           <button id="btn-delete-session" class="btn btn-ghost btn-compact" style="color:red;">${t("genericDelete")}</button>
        </div>
      </div>
      
      <div style="display:grid; grid-template-columns: 1fr 2fr; gap:2rem;">
        <div class="panel">
          <h3>${t("sessionCoverHeading")}</h3>
          <div id="session-cover-view" style="width:100%; aspect-ratio:1; background:rgba(0,0,0,0.2); border-radius:12px; overflow:hidden; display:flex; align-items:center; justify-content:center; margin-bottom:1.5rem; border:1px solid var(--border);">
            ${s.cover_url ? `<img src="${escapeHtml(s.cover_url)}" style="width:100%; height:100%; object-fit:cover;" />` : `<p style="color:var(--muted);">${t("albumNoCover")}</p>`}
          </div>
          <div class="stack" style="gap:0.4rem;">
            <label style="font-size:0.8rem; color:var(--muted);">${t("albumChangeCover")}</label>
            <input type="file" id="input-session-cover" accept="image/*" />
            <button class="btn btn-primary" id="btn-save-session-cover" style="width:100%; margin-top:0.5rem;">${t("sessionSaveCoverBtn")}</button>
          </div>
        </div>

        <div class="panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.5rem; flex-wrap:wrap; gap:1rem;">
            <h3 style="margin:0;">${t("sessionGalleryHeading")}</h3>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              <button class="btn btn-ghost" id="btn-select-all-photos">${t("sessionSelectAllPhotos")}</button>
              <button class="btn btn-ghost" id="btn-clear-photo-selection" style="display:none;">${t("sessionClearSelection")}</button>
              <button class="btn btn-ghost" id="btn-del-selected-photos" style="display:none; color:red;">${t("sessionDeleteSelected")}</button>
              <input type="file" id="input-session-file" accept="image/*" multiple style="display:none;" />
              <button id="btn-upload-photos-trigger" class="btn btn-primary">${t("btnAddImage")}</button>
            </div>
          </div>
          <div id="session-photos" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(140px, 1fr)); gap:1rem;"></div>
        </div>
      </div>
    `;

    const updateSelectedUi = () => {
      const btnDel = document.getElementById("btn-del-selected-photos") as HTMLButtonElement | null;
      const btnClear = document.getElementById("btn-clear-photo-selection") as HTMLButtonElement | null;
      if (!btnDel || !btnClear) return;
      const count = selectedPhotoIds.size;
      btnDel.style.display = count > 0 ? "inline-flex" : "none";
      btnClear.style.display = count > 0 ? "inline-flex" : "none";
      btnDel.textContent = count > 0 ? t("sessionDeleteSelectedCount", { n: count }) : t("sessionDeleteSelected");
    };

    const loadPhotos = async () => {
       const detail = await fetchJson<SessionRow>(`${API_SESSIONS}/${id}`, { credentials: "include" });
       const photoCont = document.getElementById("session-photos")!;
       photoCont.innerHTML = (detail.photos || []).map((photo) => `
         <div class="panel photo-item" style="padding:0.3rem; position:relative; overflow:hidden; aspect-ratio:1; background:rgba(255,255,255,0.02);">
            <input class="photo-select" type="checkbox" data-pid="${photo.id}" style="position:absolute; left:6px; top:6px; z-index:2; width:18px; height:18px;" ${selectedPhotoIds.has(photo.id) ? "checked" : ""} />
            <img src="${escapeHtml(photo.image_url)}" class="zoomable" style="width:100%; height:100%; object-fit:cover; border-radius:4px;" />
            <button class="btn btn-ghost btn-compact session-photo-del" data-pid="${photo.id}" style="position:absolute; right:6px; top:6px; color:#ffb3b3; background:rgba(0,0,0,0.4); border-radius:50%; width:24px; height:24px;" aria-label="${t("genericDelete")}">${icon("close", { size: 14 })}</button>
         </div>
       `).join("");

       photoCont.querySelectorAll(".photo-select").forEach((cb) => cb.addEventListener("change", (e: Event) => {
         const input = e.currentTarget as HTMLInputElement;
         const pid = Number.parseInt(input.dataset.pid || "", 10);
         if (!pid) return;
         if (input.checked) selectedPhotoIds.add(pid);
         else selectedPhotoIds.delete(pid);
         updateSelectedUi();
       }));

       photoCont.querySelectorAll(".session-photo-del").forEach((btn) => {
         btn.addEventListener("click", async (ev) => {
           ev.stopPropagation();
           const pid = Number.parseInt((btn as HTMLElement).dataset.pid || "", 10);
           if (!pid) return;
           if (!(await confirmAction({ title: t("genericDelete"), message: t("genericConfirmDelete"), danger: true }))) return;
           
           scheduleUndoableDelete({
             pendingMessage: t("sessionPhotoPendingDelete"),
             showToast,
             onCommit: async () => {
               await fetchOk(`${API_SESSIONS}/${id}/photos/${pid}`, { method: "DELETE", credentials: "include" });
               await loadPhotos();
             },
             onUndoMessage: t("sessionPhotoNotDeleted"),
             onSuccessMessage: t("sessionPhotoDeletedToast")
           });
         });
       });
    };

    document.getElementById("btn-back-sessions")!.onclick = renderList;
    document.getElementById("btn-delete-session")!.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: t("sessionDeleteSessTitle"),
        message: t("sessionDeleteSessMessage"),
        confirmText: t("sessionDeleteSessConfirm"),
        danger: true,
      });
      if (!ok) return;
      scheduleUndoableDelete({
        pendingMessage: t("sessionPendingDelete"),
        showToast,
        onCommit: async () => {
          await fetchOk(`${API_SESSIONS}/${id}`, { method: "DELETE", credentials: "include" });
          renderList();
        },
        onUndoMessage: t("sessionNotDeleted"),
        onSuccessMessage: t("sessionDeletedToast"),
      });
    });

    document.getElementById("btn-upload-photos-trigger")!.onclick = () => document.getElementById("input-session-file")?.click();
    
    document.getElementById("input-session-file")!.onchange = async (e: Event) => {
       const files = (e.target as HTMLInputElement).files;
       if (!files?.length) return;
       showToast(t("toastUploadingNPhotos", { n: files.length }), "info");
       for (const f of Array.from(files)) {
         const imageUrl = await readFileAsDataUrl(f);
         await fetchOk(`${API_SESSIONS}/${id}/photos`, {
           method: "POST",
           headers: { "Content-Type": "application/json" },
           body: JSON.stringify({ image_url: imageUrl }),
           credentials: "include",
         });
       }
       (document.getElementById("input-session-file") as HTMLInputElement).value = "";
       showToast(t("toastPhotosAdded"), "success");
       await loadPhotos();
    };

    document.getElementById("btn-save-session-cover")?.addEventListener("click", async () => {
      const file = (document.getElementById("input-session-cover") as HTMLInputElement).files?.[0];
      if (!file) return;
      const imageUrl = await readFileAsDataUrl(file);
      await fetchOk(`${API_SESSIONS}/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cover_url: imageUrl }),
        credentials: "include"
      });
      showToast(t("toastCoverSaved"), "success");
      renderDetail(id);
    });

    document.getElementById("btn-select-all-photos")?.addEventListener("click", () => {
      selectedPhotoIds.clear();
      document.querySelectorAll(".photo-select").forEach((node) => {
        const input = node as HTMLInputElement;
        input.checked = true;
        const pid = Number.parseInt(input.dataset.pid || "", 10);
        if (pid) selectedPhotoIds.add(pid);
      });
      updateSelectedUi();
    });

    document.getElementById("btn-clear-photo-selection")?.addEventListener("click", () => {
      selectedPhotoIds.clear();
      document.querySelectorAll(".photo-select").forEach((node) => {
        (node as HTMLInputElement).checked = false;
      });
      updateSelectedUi();
    });

    document.getElementById("btn-del-selected-photos")?.addEventListener("click", async () => {
      if (!selectedPhotoIds.size) return;
      const selectedIds = Array.from(selectedPhotoIds);
      const ok = await confirmAction({
        title: t("sessionDeleteBatchTitle"),
        message: t("sessionDeleteBatchMessage", { n: selectedIds.length }),
        confirmText: t("membersDeleteBtn"),
        danger: true
      });
      if (!ok) return;
      scheduleUndoableDelete({
        pendingMessage: t("sessionPhotosPendingDelete", { n: selectedIds.length }),
        showToast,
        onCommit: async () => {
          await Promise.all(selectedIds.map((pid) =>
            fetchOk(`${API_SESSIONS}/${id}/photos/${pid}`, { method: "DELETE", credentials: "include" })
          ));
          selectedPhotoIds.clear();
          await loadPhotos();
          updateSelectedUi();
        },
        onUndoMessage: t("sessionBatchDeleteCancelled"),
        onSuccessMessage: t("sessionPhotosDeletedToast")
      });
    });

    loadPhotos();
  };

  if (options.initialSessionId) {
    void renderDetail(options.initialSessionId);
  } else {
    renderList();
  }
};
