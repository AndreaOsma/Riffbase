/**
 * Photo sessions list/detail: cover, gallery upload, selection delete with undo window.
 */

import { listResultsCount, t } from "../i18n";
import { API_SESSIONS } from "../config";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";
import { bindListShortcuts, confirmAction } from "../utils/ui";

/**
 * Photo sessions list (cards linking to session detail).
 */
export const renderSessionsList = (container: HTMLElement, _showToast: Function) => {
  container.innerHTML = `
    <div class="page-header">
      <h1>${t("sessionsTitle")}</h1>
      <div class="page-actions">
        <button class="btn btn-primary" id="btn-new-session">${t("sessionNewTitle")}</button>
      </div>
    </div>
    <p class="page-subtitle">${t("sessionsSubtitle")}</p>
    <div class="list-toolbar">
      <input id="sessions-search" type="search" placeholder="${t("sessionsSearchPh")}" />
      <span id="sessions-count" class="list-count"></span>
    </div>
    <div id="sessions-list" style="display:grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap:1.5rem;">${t("sessionsLoadingShort")}</div>
  `;
  bindListShortcuts({ searchInputId: "sessions-search", createButtonId: "btn-new-session" });

  const fetchSessions = () => {
    fetchJson<any[]>(API_SESSIONS, { credentials: "same-origin" }).then(sessions => {
      const list = document.getElementById("sessions-list")!;
      const count = document.getElementById("sessions-count");
      const searchInput = document.getElementById("sessions-search") as HTMLInputElement | null;
      const query = (searchInput?.value || "").trim().toLowerCase();
      const filtered = (sessions || []).filter((s: any) => {
        const title = String(s.title || "").toLowerCase();
        const date = String(s.session_date || "").toLowerCase();
        return title.includes(query) || date.includes(query);
      });
      if (count) count.textContent = listResultsCount(filtered.length);
      if (!sessions.length) {
        list.innerHTML = `<div class="empty-state"><strong>${t("sessionsEmptyTitle")}</strong>${t("sessionsEmptyBody")}</div>`;
        return;
      }
      if (!filtered.length) {
        list.innerHTML = `<div class="empty-state"><strong>${t("sessionsNoMatchTitle")}</strong>${t("sessionsNoMatchBody")}</div>`;
        return;
      }
      list.innerHTML = filtered.map((s: any) => `
        <a href="/?view=session&session=${s.id}" class="panel" style="text-decoration:none; display:flex; flex-direction:column; gap:0.5rem; transition:transform 0.2s ease; text-align:center;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'">
          <img src="${escapeHtml(s.cover_url || "")}" style="width:100%; aspect-ratio:1; object-fit:cover; border-radius:8px; background:rgba(255,255,255,0.05); ${s.cover_url ? '' : 'display:none;'}" />
          <strong style="color:white; font-size:1.1rem; ${s.cover_url ? 'margin-top:0.5rem;' : ''}">${escapeHtml(s.title)}</strong>
          <div style="font-size:0.8rem; color:var(--accent);">📅 ${escapeHtml(s.session_date)}</div>
          ${s.location ? `<div style="font-size:0.75rem; color:var(--muted);">📍 ${escapeHtml(s.location)}</div>` : ""}
        </a>
      `).join("");
    }).catch(() => {
      const list = document.getElementById("sessions-list");
      if (list) list.innerHTML = `<p style="color:var(--muted);">${t("sessionsLoadError")}</p>`;
    });
  };

  fetchSessions();
  document.getElementById("sessions-search")?.addEventListener("input", () => { void fetchSessions(); });

  document.getElementById("btn-new-session")?.addEventListener("click", async () => {
    const today = new Date().toISOString().split("T")[0];
    const form = document.createElement("div");
    form.className = "panel";
    form.style.marginBottom = "1rem";
    form.innerHTML = `
      <h2>${t("sessionsNewTitle")}</h2>
      <div class="stack" style="gap:0.5rem;">
        <input id="session-title-inline" type="text" placeholder="${t("sessionsTitlePh")}" />
        <input id="session-date-inline" type="date" value="${today}" />
        <div style="display:flex; justify-content:flex-end; gap:0.5rem;">
          <button class="btn btn-ghost" id="session-cancel-inline">${t("sessionsCancel")}</button>
          <button class="btn btn-primary" id="session-create-inline">${t("sessionsCreate")}</button>
        </div>
      </div>
    `;
    const list = document.getElementById("sessions-list");
    if (!list) return;
    list.parentElement?.insertBefore(form, list);
    const titleInput = form.querySelector("#session-title-inline") as HTMLInputElement | null;
    const dateInput = form.querySelector("#session-date-inline") as HTMLInputElement | null;
    titleInput?.focus();
    form.querySelector("#session-cancel-inline")?.addEventListener("click", () => form.remove());
    form.querySelector("#session-create-inline")?.addEventListener("click", async () => {
      const title = titleInput?.value.trim() || "";
      const date = dateInput?.value || "";
      if (!title || !date) return;
      await fetchOk(API_SESSIONS, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, session_date: date }), credentials: "same-origin" });
      form.remove();
      fetchSessions();
    });
  });
};

/**
 * Single session page with gallery, upload, and zoom controls.
 */
export const renderSessionDetail = (container: HTMLElement, sid_param: string, showToast: Function) => {
  let selectedPhotoIds = new Set<string>();

  const scheduleUndoableDelete = (opts: {
    pendingMessage: string;
    onCommit: () => Promise<void>;
    onUndoMessage?: string;
    onSuccessMessage?: string;
  }) => {
    const timer = window.setTimeout(async () => {
      await opts.onCommit();
      if (opts.onSuccessMessage) showToast(opts.onSuccessMessage, "success", 1400);
    }, 5000);
    showToast(opts.pendingMessage, "info", 5200, {
      label: t("undo"),
      onClick: () => {
        window.clearTimeout(timer);
        showToast(opts.onUndoMessage || t("actionCancelled"), "info", 1200);
      }
    });
  };

  const fetchDetail = async () => {
    const s = await fetchJson<any>(`${API_SESSIONS}/${sid_param}`, { credentials: "same-origin" });
    selectedPhotoIds = new Set<string>();

    container.innerHTML = `
      <div class="detail-topbar">
        <nav class="breadcrumb">
          <a href="/?view=sessions">${t("sessionBreadcrumb")}</a>
          <span>/</span>
          <span>${t("crumbDetail")}</span>
        </nav>
        <div class="detail-title-row">
          <div class="stack" style="gap:0.3rem;">
             <h1 style="margin:0;">${escapeHtml(s.title)}</h1>
             <div style="color:var(--accent); font-size:0.9rem; font-weight:700;">📅 ${escapeHtml(s.session_date)} ${s.location ? `· 📍 ${escapeHtml(s.location)}` : ""}</div>
          </div>
          <button class="btn btn-ghost" id="btn-del-session" style="color:red;">${t("sessionDeleteSessionBtn")}</button>
        </div>
      </div>

      <div style="display:grid; grid-template-columns: 1fr 2fr; gap:2rem;">
        <div class="panel">
          <h2>${t("sessionCoverHeading")}</h2>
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
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.5rem;">
            <h2>${t("sessionGalleryHeading")}</h2>
            <div style="display:flex; gap:0.5rem;">
              <button class="btn btn-ghost" id="btn-select-all-photos">${t("sessionSelectAllPhotos")}</button>
              <button class="btn btn-ghost" id="btn-clear-photo-selection" style="display:none;">${t("sessionClearSelection")}</button>
              <button class="btn btn-ghost" id="btn-del-selected-photos" style="display:none; color:red;">${t("sessionDeleteSelected")}</button>
              <input type="file" id="input-session-photo" accept="image/*" multiple style="display:none;" />
              <button class="btn btn-primary" id="btn-add-photos-trigger">${t("sessionAddPhotos")}</button>
            </div>
          </div>
          <div id="session-gallery" style="display:grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap:1rem;"></div>
        </div>
      </div>
    `;

    document.getElementById("btn-add-photos-trigger")?.addEventListener("click", () => document.getElementById("input-session-photo")?.click());
    
    document.getElementById("btn-save-session-cover")?.addEventListener("click", () => {
      const file = (document.getElementById("input-session-cover") as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        await fetchOk(`${API_SESSIONS}/${sid_param}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cover_url: reader.result }),
          credentials: "same-origin"
        });
        fetchDetail();
        showToast(t("toastCoverSaved"), "success");
      };
      reader.readAsDataURL(file);
    });

    const gallery = document.getElementById("session-gallery")!;
    gallery.innerHTML = (s.photos || []).map((p: any) => `
      <div class="panel photo-item" style="padding:0.3rem; position:relative; overflow:hidden; aspect-ratio:1; background:rgba(255,255,255,0.02);">
        <input class="photo-select" type="checkbox" data-pid="${p.id}" aria-label="${t("sessionPhotoSelectAria")}" style="position:absolute; left:6px; top:6px; z-index:2; width:18px; height:18px;" />
        <img src="${escapeHtml(p.image_url)}" class="zoomable" style="width:100%; height:100%; object-fit:cover; cursor:zoom-in; border-radius:4px;" />
        <button class="btn-del-photo" data-pid="${p.id}" style="position:absolute; top:5px; right:5px; background:rgba(255,0,0,0.7); color:white; border:none; border-radius:50%; width:22px; height:22px; cursor:pointer;">✕</button>
      </div>
    `).join("");

    const updateSelectedUi = () => {
      const btnDel = document.getElementById("btn-del-selected-photos") as HTMLButtonElement | null;
      const btnClear = document.getElementById("btn-clear-photo-selection") as HTMLButtonElement | null;
      if (!btnDel || !btnClear) return;
      const count = selectedPhotoIds.size;
      btnDel.style.display = count > 0 ? "inline-flex" : "none";
      btnClear.style.display = count > 0 ? "inline-flex" : "none";
      btnDel.textContent = count > 0 ? t("sessionDeleteSelectedCount", { n: count }) : t("sessionDeleteSelected");
    };

    const setSelection = (selected: boolean) => {
      selectedPhotoIds.clear();
      document.querySelectorAll(".photo-select").forEach((node) => {
        const input = node as HTMLInputElement;
        input.checked = selected;
        const pid = String(input.dataset.pid || "");
        if (selected && pid) selectedPhotoIds.add(pid);
      });
      updateSelectedUi();
    };

    document.querySelectorAll(".photo-select").forEach((cb) => cb.addEventListener("change", (e: Event) => {
      const input = e.currentTarget as HTMLInputElement;
      const pid = String(input.dataset.pid || "");
      if (!pid) return;
      if (input.checked) selectedPhotoIds.add(pid);
      else selectedPhotoIds.delete(pid);
      updateSelectedUi();
    }));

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
        onCommit: async () => {
          await Promise.all(selectedIds.map((pid) =>
            fetchOk(`${API_SESSIONS}/${sid_param}/photos/${pid}`, { method: "DELETE", credentials: "same-origin" })
          ));
          fetchDetail();
        },
        onUndoMessage: t("sessionBatchDeleteCancelled"),
        onSuccessMessage: t("sessionPhotosDeletedToast")
      });
    });
    document.getElementById("btn-select-all-photos")?.addEventListener("click", () => setSelection(true));
    document.getElementById("btn-clear-photo-selection")?.addEventListener("click", () => setSelection(false));

    // Lightbox zoom on gallery thumbnails
    document.querySelectorAll(".zoomable").forEach(img => img.addEventListener("click", () => {
      const ov = document.createElement("div"); ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.95);z-index:9999;display:flex;align-items:center;justify-content:center;cursor:zoom-out;";
      ov.innerHTML = `<img src="${(img as any).src}" style="max-width:98vw;max-height:98vh;object-fit:contain;"/>`;
      document.body.appendChild(ov); ov.onclick = () => ov.remove();
    }));

    // Single-photo delete with undo window
    document.querySelectorAll(".btn-del-photo").forEach(b => b.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: t("sessionDeleteOnePhotoTitle"),
        message: t("deleteConfirm"),
        confirmText: t("membersDeleteBtn"),
        danger: true
      });
      if (!ok) return;
      scheduleUndoableDelete({
        pendingMessage: t("sessionPhotoPendingDelete"),
        onCommit: async () => {
          await fetchOk(`${API_SESSIONS}/${sid_param}/photos/${(b as any).dataset.pid}`, { method: "DELETE", credentials: "same-origin" });
          fetchDetail();
        },
        onUndoMessage: t("sessionPhotoNotDeleted"),
        onSuccessMessage: t("sessionPhotoDeletedToast")
      });
    }));

    // Multi-file upload (data URLs to API)
    document.getElementById("input-session-photo")?.addEventListener("change", async (e: any) => {
      const files = e.target.files;
      if (!files.length) return;
      showToast(t("toastUploadingNPhotos", { n: files.length }), "info");
      
      for (const file of files) {
        const reader = new FileReader();
        const promise = new Promise(resolve => {
          reader.onload = async () => {
            await fetchOk(`${API_SESSIONS}/${sid_param}/photos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image_url: reader.result }), credentials: "same-origin" });
            resolve(true);
          };
        });
        reader.readAsDataURL(file);
        await promise;
      }
      fetchDetail();
      showToast(t("toastPhotosAdded"), "success");
    });

    document.getElementById("btn-del-session")?.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: t("sessionDeleteSessTitle"),
        message: t("sessionDeleteSessMessage"),
        confirmText: t("sessionDeleteSessConfirm"),
        danger: true
      });
      if (!ok) return;
      scheduleUndoableDelete({
        pendingMessage: t("sessionPendingDelete"),
        onCommit: async () => {
          await fetchOk(`${API_SESSIONS}/${sid_param}`, { method: "DELETE", credentials: "same-origin" });
          location.href = "/?view=sessions";
        },
        onUndoMessage: t("sessionNotDeleted")
      });
    });
  };

  fetchDetail();
};
