/**
 * Song catalog: browse, play preview, quick record; tap row opens song profile.
 */

import { listResultsCount, t } from "../../i18n";
import { API_SONGS } from "../../config";
import { fetchJson, fetchOk } from "../../utils/http";
import { escapeHtml } from "../../utils/sanitize";
import { icon } from "../../utils/icons";
import { bindRadioGroupKeys, syncRovingTabindex } from "../../utils/radio-group";
import { AudioRecorder } from "../../utils/audio-recorder";
import { promptTextAction } from "../../utils/ui";
import { getBestAudioUrl, parseMmSsDuration, songDurationListMarkup, songTypeListMarkup } from "./helpers";
import type { PlayGlobalAudio, ShowToast } from "../../types/api";
import type { SongRow } from "./types";

export const renderSongsList = (
  container: HTMLElement,
  showToast: ShowToast,
  playGlobalAudio: PlayGlobalAudio,
) => {
  let songsCache: SongRow[] = [];
  const SONGS_PAGE_SIZE = 12;
  let songsPage = 1;
  const recorder = new AudioRecorder();
  let recordingSongId: string | null = null;
  let cleanMode = (() => {
    try {
      return localStorage.getItem("songs_clean_mode") === "1";
    } catch {
      return false;
    }
  })();
  let showArchived = false;

  container.innerHTML = `
    <div class="page-header">
      <h1>${t("menuSongs")}</h1>
      <button class="btn btn-primary" id="btn-show-new-song" type="button">${icon("plus")} ${t("songsBtnNew")}</button>
    </div>
    <div class="list-toolbar songs-toolbar">
      <label class="songs-search">
        <span class="visually-hidden">${t("songsSearchLabel")}</span>
        ${icon("search")}
        <input id="songs-search" type="search" placeholder="${t("songsSearchPh")}" autocomplete="off" />
      </label>
      <div class="songs-toolbar__end">
        <div class="seg-toggle" role="radiogroup" aria-label="${t("songsDensityLabel")}">
          <button type="button" role="radio" data-density="detailed" aria-checked="${!cleanMode}">${t("songsDensityDetailed")}</button>
          <button type="button" role="radio" data-density="compact" aria-checked="${cleanMode}">${t("songsDensityCompact")}</button>
        </div>
        <button class="btn btn-ghost btn-compact" id="btn-toggle-archived" type="button" aria-pressed="false">${icon("archive", { size: 16 })} ${t("songsShowArchived")}</button>
        <span id="songs-count" class="list-count" aria-live="polite"></span>
      </div>
    </div>
    <div id="songs-list" class="songs-list" aria-busy="true">${t("dashLoading")}</div>
    <nav id="songs-pagination" class="songs-pagination" aria-label="${t("songsPagination")}"></nav>
  `;

  const songHref = (s: SongRow) => `/?view=song&song=${s.id}`;
  const scoreHref = (s: SongRow) => `/?song=${s.id}`;

  /** What the song already has — shown as chips so gaps are visible at a glance. */
  const statusChips = (s: SongRow, compact: boolean): string => {
    const hasAudio = Boolean(getBestAudioUrl(s)) || Boolean(s.has_master);
    const items: Array<{ on: boolean; ic: Parameters<typeof icon>[0]; label: string }> = [
      { on: Boolean(s.lyrics && s.lyrics.trim() && s.lyrics.trim() !== "[]"), ic: "lyrics", label: t("songsChipLyrics") },
      { on: Boolean(s.has_score || s.has_gp_file), ic: "score", label: t("songsChipScore") },
      { on: Boolean(s.has_tab), ic: "guitar", label: t("songsChipTab") },
      { on: hasAudio, ic: "audio", label: t("songsChipAudio") },
    ];
    const present = items.filter((i) => i.on);
    const missing = items.filter((i) => !i.on).map((i) => i.label);
    const summary = present.length
      ? t("songsHasSummary", { list: present.map((i) => i.label).join(", ") })
      : t("songsHasNothing");
    return `<ul class="song-chips${compact ? " song-chips--compact" : ""}" aria-label="${escapeHtml(summary)}" title="${escapeHtml(missing.length ? t("songsMissingSummary", { list: missing.join(", ") }) : summary)}">
      ${items.map((i) => `<li class="song-chip${i.on ? " is-on" : ""}" aria-hidden="true">${icon(i.ic, { size: 14 })}${compact ? "" : `<span>${escapeHtml(i.label)}</span>`}</li>`).join("")}
    </ul>`;
  };

  const rowActionsMarkup = (s: SongRow, audioUrl: string | null) => {
    const recording = recordingSongId === String(s.id);
    return `
      <div class="song-row__actions">
        ${audioUrl ? `<button class="btn btn-ghost btn-compact song-row__icon play-btn" data-url="${escapeHtml(audioUrl)}" data-title="${escapeHtml(s.title)}" type="button" aria-label="${escapeHtml(t("songsListenTo", { title: s.title }))}" title="${escapeHtml(t("songsListen"))}">${icon("play", { size: 16 })}</button>` : ""}
        <a class="btn btn-ghost btn-compact song-row__icon" href="${scoreHref(s)}" aria-label="${escapeHtml(t("songsOpenScoreOf", { title: s.title }))}" title="${escapeHtml(t("songsOpenScore"))}">${icon("score", { size: 16 })}</a>
        <button class="btn btn-compact song-row__icon mic-record-btn${recording ? " is-recording" : " btn-quiet"}" data-id="${s.id}" data-title="${escapeHtml(s.title)}" type="button" aria-pressed="${recording}" aria-label="${escapeHtml(recording ? t("songsStopRecording") : t("songsRecordTake", { title: s.title }))}" title="${escapeHtml(recording ? t("songsStopRecording") : t("songsRecordTakeShort"))}">${recording ? icon("stop", { size: 16 }) : icon("mic", { size: 16 })}</button>
      </div>`;
  };

  /** Search title, artist and key (accent-insensitive). */
  const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const matches = (s: SongRow, q: string) => !q || [s.title, s.artist, s.key_center].some((v) => norm(v).includes(q));
  const currentQuery = () => norm((document.getElementById("songs-search") as HTMLInputElement)?.value.trim());

  const renderSongs = () => {
    const listCont = document.getElementById("songs-list");
    const paginationCont = document.getElementById("songs-pagination");
    const countCont = document.getElementById("songs-count");
    if (!listCont) return;

    const query = currentQuery();
    const filtered = songsCache.filter((s) => matches(s, query));
    const totalPages = Math.max(1, Math.ceil(filtered.length / SONGS_PAGE_SIZE));
    if (songsPage > totalPages) songsPage = totalPages;
    const pageStart = (songsPage - 1) * SONGS_PAGE_SIZE;
    const pageItems = filtered.slice(pageStart, pageStart + SONGS_PAGE_SIZE);

    if (countCont) {
      countCont.textContent = listResultsCount(filtered.length);
    }
    listCont.setAttribute("aria-busy", "false");

    if (!filtered.length) {
      const searching = Boolean(query);
      listCont.innerHTML = `
        <div class="empty-state" role="status">
          <p class="empty-state__title">${escapeHtml(searching ? t("songsNoResults", { q: (document.getElementById("songs-search") as HTMLInputElement)?.value.trim() || "" }) : showArchived ? t("songsNoArchived") : t("songsEmptyTitle"))}</p>
          <p class="empty-state__hint">${escapeHtml(searching ? t("songsNoResultsHint") : showArchived ? "" : t("songsEmptyHint"))}</p>
          ${searching ? `<button type="button" class="btn btn-ghost" id="songs-clear-search">${t("songsClearSearch")}</button>` : showArchived ? "" : `<button type="button" class="btn btn-primary" data-new-song>${icon("plus")} ${t("songsBtnNew")}</button>`}
        </div>`;
      if (paginationCont) paginationCont.innerHTML = "";
      return;
    }

    listCont.innerHTML = `<ul class="song-rows${cleanMode ? " song-rows--compact" : ""}" role="list">${pageItems
      .map((s) => {
        const audioUrl = getBestAudioUrl(s);
        const safeImage = escapeHtml(s.primary_image || s.album_cover || "");
        const typeLabel = songTypeListMarkup(s.song_type, "0.7rem");
        const durationLabel = songDurationListMarkup(s.duration_seconds, "0.7rem");
        const meta = [
          s.artist ? `<span>${escapeHtml(s.artist)}</span>` : "",
          s.key_center ? `<span title="${escapeHtml(t("songsKey"))}">${escapeHtml(s.key_center)}</span>` : "",
          s.bpm ? `<span>${s.bpm} BPM</span>` : "",
          durationLabel,
          typeLabel,
        ].filter(Boolean).join("");
        const archived = s.archived ? `<span class="song-row__badge">${t("songsArchivedBadge")}</span>` : "";
        const thumb = cleanMode
          ? ""
          : `<div class="song-row__thumb zoomable" data-src="${safeImage}">${safeImage ? `<img src="${safeImage}" alt="" loading="lazy" />` : icon("music", { size: 20 })}</div>`;
        return `
        <li class="panel song-card-row song-row" data-id="${s.id}">
          ${thumb}
          <div class="song-row__main">
            <div class="song-row__head">
              <a class="song-row__title" href="${songHref(s)}">${escapeHtml(s.title)}</a>${archived}
            </div>
            ${meta ? `<div class="song-row__meta">${meta}</div>` : ""}
          </div>
          ${statusChips(s, cleanMode)}
          ${rowActionsMarkup(s, audioUrl)}
        </li>`;
      })
      .join("")}</ul>`;

    if (paginationCont) {
      paginationCont.innerHTML =
        filtered.length > SONGS_PAGE_SIZE
          ? `
        <button class="btn btn-ghost btn-compact" id="songs-prev-page" type="button" ${songsPage <= 1 ? "disabled" : ""}>${t("songsPrevPage")}</button>
        <span class="label-muted" aria-current="page">${t("songsPageLabel", { page: songsPage, total: totalPages })}</span>
        <button class="btn btn-ghost btn-compact" id="songs-next-page" type="button" ${songsPage >= totalPages ? "disabled" : ""}>${t("songsNextPage")}</button>
      `
          : "";
    }
  };

  container.addEventListener("click", async (e) => {
    const target = e.target as HTMLElement;

    const playBtn = target.closest(".play-btn") as HTMLElement;
    if (playBtn) {
      e.stopPropagation();
      const url = playBtn.dataset.url;
      if (url) playGlobalAudio(url, playBtn.dataset.title);
      return;
    }

    const micBtn = target.closest(".mic-record-btn") as HTMLElement | null;
    if (micBtn) {
      e.stopPropagation();
      const sid = String(micBtn.dataset.id || "").trim();
      if (!sid) return;
      try {
        if (recorder.state === "recording") {
          const blob = await recorder.stop();
          const prevSongId = recordingSongId;
          recordingSongId = null;
          renderSongs();
          if (!prevSongId) return;
          const label = await promptTextAction({
            title: t("songMicSaveTitle"),
            message: t("songMicSaveMsg"),
            defaultValue: t("songMicSavePlaceholder"),
          });
          if (!label) return;
          const fd = new FormData();
          fd.append("file", blob, "rec.wav");
          fd.append("label", label);
          fd.append("recording_type", "take");
          await fetchOk(`${API_SONGS}/${prevSongId}/recordings`, {
            method: "POST",
            body: fd,
            credentials: "include",
          });
          songsCache = await fetchJson<SongRow[]>(API_SONGS, { credentials: "include" });
          renderSongs();
        } else {
          recordingSongId = sid;
          await recorder.start();
          renderSongs();
        }
      } catch (err) {
        recordingSongId = null;
        renderSongs();
        showToast(err instanceof Error ? err.message : String(err), "error", 2200);
      }
      return;
    }

    if (target.closest("#songs-clear-search")) {
      const input = document.getElementById("songs-search") as HTMLInputElement | null;
      if (input) {
        input.value = "";
        input.focus();
      }
      songsPage = 1;
      renderSongs();
      return;
    }
    if (target.closest("[data-new-song]")) {
      document.getElementById("btn-show-new-song")?.click();
      return;
    }
    // Clicking anywhere on the row (not on a control) follows the title link.
    const row = target.closest(".song-card-row");
    if (row && !target.closest("button, a, input, .zoomable")) {
      row.querySelector<HTMLAnchorElement>(".song-row__title")?.click();
    }

    if (target.closest("#songs-prev-page")) {
      if (songsPage > 1) {
        songsPage -= 1;
        renderSongs();
      }
      return;
    }
    if (target.closest("#songs-next-page")) {
      const query =
        (document.getElementById("songs-search") as HTMLInputElement)?.value.toLowerCase() || "";
      const totalPages = Math.max(1, Math.ceil(songsCache.filter((s) => matches(s, norm(query))).length / SONGS_PAGE_SIZE));
      if (songsPage < totalPages) {
        songsPage += 1;
        renderSongs();
      }
    }
  });

  const loadSongs = () => {
    const url = showArchived ? `${API_SONGS}?archived=1` : API_SONGS;
    fetchJson<SongRow[]>(url, { credentials: "include" })
      .then((songs) => {
        songsCache = songs || [];
        songsPage = 1;
        renderSongs();
      })
      .catch((err) => {
        const listCont = document.getElementById("songs-list");
        if (listCont) {
          listCont.innerHTML = `<p class="label-muted">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`;
        }
      });
  };

  loadSongs();

  window.addEventListener("riffbase:cover-changed", ((e: Event) => {
    const { songId, coverUrl } = (e as CustomEvent).detail as { songId: string; coverUrl: string };
    const idx = songsCache.findIndex((s) => String(s.id) === String(songId));
    if (idx >= 0) {
      songsCache[idx] = { ...songsCache[idx], primary_image: coverUrl };
      renderSongs();
    }
  }) as EventListener);

  document.getElementById("btn-show-new-song")?.addEventListener("click", async () => {
    const title = await promptTextAction({
      title: t("songsBtnNew"),
      message: t("requiredTitle"),
      placeholder: t("untitled"),
    });
    const safeTitle = String(title || "").trim();
    if (!safeTitle) return;

    const durationInput = await promptTextAction({
      title: t("songsNewDurationTitle"),
      message: t("songsNewDurationMessage"),
      placeholder: "3:45",
    });
    let durationSeconds: number | null = null;
    if (durationInput && durationInput.trim()) {
      durationSeconds = parseMmSsDuration(durationInput);
      if (durationSeconds == null) {
        showToast(t("songsNewDurationInvalid"), "error", 2400);
      }
    }

    try {
      const created = await fetchJson<{ id?: number }>(API_SONGS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: safeTitle }),
        credentials: "include",
      });
      if (created?.id && durationSeconds != null) {
        await fetchOk(`${API_SONGS}/${created.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ duration_seconds: durationSeconds }),
          credentials: "include",
        }).catch(() => {
          // Non-fatal — the song itself was created fine, duration can be set later from its edit page.
        });
      }
      if (created?.id) {
        (window as { __navigateSPA?: (url: string) => void }).__navigateSPA?.(`/?view=song&song=${created.id}`);
        return;
      }
      loadSongs();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error", 2400);
    }
  });

  container.querySelectorAll<HTMLButtonElement>("[data-density]").forEach((btn) =>
    btn.addEventListener("click", () => {
      cleanMode = btn.dataset.density === "compact";
      try {
        localStorage.setItem("songs_clean_mode", cleanMode ? "1" : "0");
      } catch {
        /* preference only */
      }
      container.querySelectorAll<HTMLButtonElement>("[data-density]").forEach((b) =>
        b.setAttribute("aria-checked", String((b.dataset.density === "compact") === cleanMode)));
      const group = btn.closest<HTMLElement>("[role='radiogroup']");
      if (group) syncRovingTabindex(group);
      renderSongs();
    }));
  container.querySelectorAll<HTMLElement>(".songs-toolbar [role='radiogroup']").forEach(bindRadioGroupKeys);
  document.getElementById("songs-search")?.addEventListener("input", () => {
    songsPage = 1;
    renderSongs();
  });
  document.getElementById("btn-toggle-archived")?.addEventListener("click", () => {
    showArchived = !showArchived;
    const btn = document.getElementById("btn-toggle-archived");
    if (btn) {
      btn.innerHTML = `${icon("archive", { size: 16 })} ${showArchived ? t("songsHideArchived") : t("songsShowArchived")}`;
      btn.setAttribute("aria-pressed", String(showArchived));
    }
    loadSongs();
  });
};
