/**
 * Automatic Task List based on song completeness checklist.
 */

import { API_SONGS } from "../config";
import { t } from "../i18n";
import { fetchJson } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";
import {
  buildSongCompletenessTasks,
  SONG_TASK_LABEL_KEYS,
  type SongCompletenessRow,
  type SongCompletenessTask,
} from "../utils/song-completeness";

export type SongTask = SongCompletenessTask;

const TASKS_PAGE_SIZE = 10;

export const fetchAllTasks = async (): Promise<SongTask[]> => {
  const songs = await fetchJson<SongCompletenessRow[]>(API_SONGS, { credentials: "same-origin" });
  const labels = {
    lyrics: t(SONG_TASK_LABEL_KEYS.lyrics),
    art: t(SONG_TASK_LABEL_KEYS.art),
    score: t(SONG_TASK_LABEL_KEYS.score),
    master: t(SONG_TASK_LABEL_KEYS.master),
  };
  const allTasks = songs.flatMap((song) => buildSongCompletenessTasks(song, labels));
  allTasks.sort((a, b) => a.songTitle.localeCompare(b.songTitle));
  return allTasks;
};

export const renderTasksList = async (container: HTMLElement) => {
  container.innerHTML = `
    <div class="page-header">
      <h1>${t("menuTasks")}</h1>
    </div>
    <p class="page-subtitle">${t("dashboardInternal")}</p>
    <div class="panel" style="margin-bottom:1rem;">
      <div class="responsive-grid-2" style="align-items:end; gap:0.75rem;">
        <label class="stack" style="gap:0.35rem;">
          <span style="font-size:0.8rem; color:var(--muted);">${t("tasksFilterSearchLabel")}</span>
          <input id="tasks-search-input" type="search" placeholder="${t("tasksFilterSearchPh")}" />
        </label>
        <label class="stack" style="gap:0.35rem;">
          <span style="font-size:0.8rem; color:var(--muted);">${t("tasksFilterTypeLabel")}</span>
          <select id="tasks-type-filter">
            <option value="all">${t("tasksFilterTypeAll")}</option>
            <option value="lyrics">${t("taskMissingLyrics")}</option>
            <option value="art">${t("taskMissingArt")}</option>
            <option value="score">${t("taskMissingScore")}</option>
            <option value="master">${t("taskMissingMaster")}</option>
          </select>
        </label>
      </div>
      <div id="tasks-results-count" style="margin-top:0.6rem; font-size:0.82rem; color:var(--muted);"></div>
    </div>
    <div id="tasks-container" class="stack" style="gap:1rem;">
      <div class="empty-state">${t("dashLoading")}</div>
    </div>
    <div id="tasks-pagination" style="display:none; margin-top:1rem;"></div>
  `;

  const tasksCont = document.getElementById("tasks-container")!;
  const paginationCont = document.getElementById("tasks-pagination")!;
  const resultsCount = document.getElementById("tasks-results-count")!;
  const searchInput = document.getElementById("tasks-search-input") as HTMLInputElement | null;
  const typeFilter = document.getElementById("tasks-type-filter") as HTMLSelectElement | null;

  try {
    const allTasks = await fetchAllTasks();
    let currentPage = 1;

    const renderFiltered = () => {
      const q = String(searchInput?.value || "").trim().toLowerCase();
      const selectedType = String(typeFilter?.value || "all") as SongTask["type"] | "all";
      const filtered = allTasks.filter((task) => {
        const byType = selectedType === "all" || task.type === selectedType;
        if (!byType) return false;
        if (!q) return true;
        return (
          task.songTitle.toLowerCase().includes(q) ||
          task.taskLabel.toLowerCase().includes(q)
        );
      });

      const totalPages = Math.max(1, Math.ceil(filtered.length / TASKS_PAGE_SIZE));
      if (currentPage > totalPages) currentPage = totalPages;
      const start = (currentPage - 1) * TASKS_PAGE_SIZE;
      const paginated = filtered.slice(start, start + TASKS_PAGE_SIZE);

      resultsCount.textContent = t("tasksResultsCount", { count: filtered.length });

      if (filtered.length === 0) {
        tasksCont.innerHTML = `<div class="empty-state"><strong>${t("tasksNoMatch")}</strong></div>`;
        paginationCont.style.display = "none";
        paginationCont.innerHTML = "";
        return;
      }

      tasksCont.innerHTML = paginated.map(task => `
        <div class="panel" style="display:flex; justify-content:space-between; align-items:center; gap:1rem; border-left:4px solid var(--accent);">
          <div style="display:flex; flex-direction:column; gap:0.2rem;">
            <strong style="font-size:1rem; color:var(--text);">${escapeHtml(task.taskLabel)}</strong>
            <span style="font-size:0.8rem; color:var(--muted);">${escapeHtml(task.songTitle)}</span>
          </div>
          <a class="btn btn-ghost btn-compact" href="/?view=song&song=${task.songId}">${t("taskSongLink")}</a>
        </div>
      `).join("");

      if (totalPages <= 1) {
        paginationCont.style.display = "none";
        paginationCont.innerHTML = "";
        return;
      }

      paginationCont.style.display = "flex";
      paginationCont.style.alignItems = "center";
      paginationCont.style.justifyContent = "space-between";
      paginationCont.style.gap = "0.6rem";
      paginationCont.innerHTML = `
        <button class="btn btn-ghost btn-compact" id="tasks-prev-page" type="button" ${currentPage <= 1 ? "disabled" : ""}>${t("tasksPrevPage")}</button>
        <span style="font-size:0.82rem; color:var(--muted);">${t("tasksPageLabel", { page: currentPage, total: totalPages })}</span>
        <button class="btn btn-ghost btn-compact" id="tasks-next-page" type="button" ${currentPage >= totalPages ? "disabled" : ""}>${t("tasksNextPage")}</button>
      `;

      const prevBtn = document.getElementById("tasks-prev-page");
      const nextBtn = document.getElementById("tasks-next-page");
      prevBtn?.addEventListener("click", () => {
        if (currentPage > 1) {
          currentPage -= 1;
          renderFiltered();
        }
      });
      nextBtn?.addEventListener("click", () => {
        if (currentPage < totalPages) {
          currentPage += 1;
          renderFiltered();
        }
      });
    };

    if (allTasks.length === 0) {
      resultsCount.textContent = t("tasksResultsCount", { count: 0 });
      tasksCont.innerHTML = `<div class="empty-state"><strong>${t("tasksEmpty")}</strong></div>`;
      paginationCont.style.display = "none";
      return;
    }

    searchInput?.addEventListener("input", () => {
      currentPage = 1;
      renderFiltered();
    });
    typeFilter?.addEventListener("change", () => {
      currentPage = 1;
      renderFiltered();
    });

    renderFiltered();

  } catch (err) {
    tasksCont.innerHTML = `<p class="label-error">${t("taskLoadError")}: ${String(err)}</p>`;
    if (resultsCount) resultsCount.textContent = "";
    if (paginationCont) paginationCont.style.display = "none";
  }
};
