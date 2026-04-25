/**
 * Setlists index: search, create panel, and cards to open detail.
 */

import { listResultsCount, t } from "../../i18n";
import { API_SETLISTS } from "../../config";
import { fetchJson, fetchOk } from "../../utils/http";
import { escapeHtml } from "../../utils/sanitize";
import { bindListShortcuts, confirmAction } from "../../utils/ui";

/**
 * Setlists index (search, create, links to detail).
 */
export const renderSetlistsList = (container: HTMLElement, _showToast: Function) => {
  let setlistsCache: any[] = [];
  container.innerHTML = `
    <div class="page-header">
      <h1>${t("menuSetlists")}</h1>
      <div class="page-actions">
        <button class="btn btn-primary" id="btn-new-setlist">${t("setlistsNewButton")}</button>
      </div>
    </div>
    <p class="page-subtitle">${t("setlistsPageSubtitle")}</p>
    <div class="list-toolbar">
      <input id="setlists-search" type="search" placeholder="${t("setlistsSearchPh")}" />
      <span id="setlists-count" class="list-count"></span>
    </div>
    <div id="new-setlist-panel" class="panel" style="display:none; border-color:var(--accent); margin-bottom:1.25rem;">
      <h2>${t("setlistsNewPanelTitle")}</h2>
      <input type="text" id="new-setlist-title" placeholder="${t("setlistsNewPh")}" style="width:100%; margin-bottom:0.75rem;" />
      <p id="new-setlist-error" style="display:none; margin:0 0 0.8rem; font-size:0.78rem; color:#ff9f9f;">${t("requiredTitle")}</p>
      <div style="display:flex; justify-content:flex-end; gap:0.5rem;">
        <button class="btn btn-ghost" id="btn-cancel-setlist">${t("sessionsCancel")}</button>
        <button class="btn btn-primary" id="btn-create-setlist">${t("sessionsCreate")}</button>
      </div>
    </div>
    <div id="setlists-list" class="stack" style="gap:1rem;">${t("setlistsLoading")}</div>
  `;
  bindListShortcuts({ searchInputId: "setlists-search", createButtonId: "btn-new-setlist" });

  const renderSets = (sets: any[]) => {
    const list = document.getElementById("setlists-list");
    const count = document.getElementById("setlists-count");
    const searchInput = document.getElementById("setlists-search") as HTMLInputElement | null;
    if (!list) return;
    const query = (searchInput?.value || "").trim().toLowerCase();
    const filtered = (sets || []).filter((s: any) => String(s.title || "").toLowerCase().includes(query));
    if (count) count.textContent = listResultsCount(filtered.length);
    if (!sets || sets.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          <strong>${t("setlistsEmptyTitle")}</strong>
          ${t("setlistsEmptyBody")}
        </div>
      `;
      return;
    }
    if (!filtered.length) {
      list.innerHTML = `
        <div class="empty-state">
          <strong>${t("setlistsNoMatchTitle")}</strong>
          ${t("setlistsNoMatchBody")}
        </div>
      `;
      return;
    }
    list.innerHTML = filtered.map((s: any) => `
      <a href="/?view=setlist&setlist=${s.id}" class="panel" style="display:flex; justify-content:space-between; align-items:center; text-decoration:none;">
        <div>
          <strong style="color:white; font-size:1.1rem;">${escapeHtml(s.title)}</strong>
          <div style="font-size:0.75rem; color:var(--muted); margin-top:0.2rem;">
            ${s.event_title ? `📅 ${escapeHtml(s.event_date)} - ${escapeHtml(s.event_title)}` : t("setlistsNoRecentEvents")}
          </div>
        </div>
        <span style="font-size:1.2rem;">➔</span>
      </a>`).join("");
  };

  const fetchSets = (force = false) => {
    if (!force && setlistsCache.length) {
      renderSets(setlistsCache);
      return;
    }
    fetchJson<any[]>(API_SETLISTS, { credentials: "same-origin" }).then(sets => {
      setlistsCache = sets || [];
      renderSets(setlistsCache);
    }).catch(() => {
    const list = document.getElementById("setlists-list");
    if (list) list.innerHTML = `<p style="color:var(--muted);">${t("setlistsLoadError")}</p>`;
    });
  };

  fetchSets(true);

  const panel = document.getElementById("new-setlist-panel") as HTMLElement | null;
  const input = document.getElementById("new-setlist-title") as HTMLInputElement | null;
  const error = document.getElementById("new-setlist-error");
  const openPanel = () => {
    if (!panel || !input) return;
    panel.style.display = "block";
    if (error) error.style.display = "none";
    input.focus();
    input.select();
  };
  const closePanel = () => {
    if (!panel || !input) return;
    panel.style.display = "none";
    input.value = "";
  };
  const createSetlist = async () => {
    if (!input) return;
    const title = input.value.trim();
    if (!title) {
      if (error) error.style.display = "block";
      return;
    }
    if (error) error.style.display = "none";
    await fetchOk(API_SETLISTS, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }), credentials: "same-origin" });
    closePanel();
    fetchSets(true);
  };

  document.getElementById("btn-new-setlist")?.addEventListener("click", openPanel);
  document.getElementById("btn-cancel-setlist")?.addEventListener("click", closePanel);
  document.getElementById("btn-create-setlist")?.addEventListener("click", createSetlist);
  document.getElementById("setlists-search")?.addEventListener("input", () => { renderSets(setlistsCache); });
  input?.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void createSetlist();
    } else if (e.key === "Escape") {
      closePanel();
    }
  });
};
