/**
 * Song profile controller: save fields, gallery, recordings, relations, history.
 */

import { API_SONGS, API_MEMBERS, API_GOOGLE_DRIVE_CONNECT, API_GOOGLE_DRIVE_LINK, API_GOOGLE_DRIVE_PLAY } from "../../config";
import { t } from "../../i18n";
import { fetchJson, fetchOk } from "../../utils/http";

import { lyricsHistoryEntryDisplay } from "../../utils/lyrics-history";
import { escapeHtml } from "../../utils/sanitize";
import { openStudioTeleprompter } from "../../utils/studio-teleprompter";
import { sectionTypeLabel } from "../../utils/section-type-label";
import { confirmAction, createSaveStatusController, promptTextAction } from "../../utils/ui";
import { API_RELATIONS, MAX_AUDIO_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_BYTES } from "./constants";
import { getBestAudioUrl } from "./helpers";
import { buildSongProfileHtml } from "./song-profile-markup";
import {
  mountRegistrationAuthorsEditor,
  openRegistrationPackageModal,
  parseRegistrationAuthors,
  readAuthorsFromEditor,
  type RegistrationAuthor,
} from "./song-registration-package";
import { AudioRecorder } from "../../utils/audio-recorder";
import { formatLyricsForTeleprompter } from "../../app/rehearsal-format";
import { loadProfileLyricsSections } from "../../utils/lyrics-timeline";
import { buildAndSaveSongOfflineBundle, hasSongOfflineBundle } from "../../utils/song-offline-cache";
import type { GearNotes, LyricsSection, PlayGlobalAudio, RecordingRow, ShowToast, SongHistoryRow, SongImage } from "../../types/api";
import type { SongRow } from "./types";
import { mountToneBridgePanel } from "./tone-bridge";
import type { ToneAssetRow } from "../../types/tone-assets";
import { icon, type IconName } from "../../utils/icons";

/** Legacy header mini-cover (removed from markup; hide if an old bundle still injects it). */
function stripLegacySongProfileCover(root: ParentNode = document): void {
  root.querySelectorAll("#song-profile-cover-wrap").forEach((el) => el.remove());
}

function resolveRecordingPlayUrl(url: string): string {
  if (url.startsWith("drive://")) {
    return `${API_GOOGLE_DRIVE_PLAY}/${encodeURIComponent(url.slice(8))}`;
  }
  return url;
}

export const renderSongProfile = (container: HTMLElement, sid_param: string, showToast: ShowToast, playGlobalAudio: PlayGlobalAudio, hideScoresModule = false) => {
  let currentLyrics: LyricsSection[] = [];
  let bandMembers: Array<{ id: number; name: string }> = [];
  let membersLoaded = false;
  let saveTimeout: number | null = null;
  let bpmTimeout: number | null = null;
  let durationTimeout: number | null = null;
  let presetTimeout: number | null = null;
  let registrationSaveTimeout: number | null = null;
  let disposeToneBridge: (() => void) | null = null;
  let registrationAuthors: RegistrationAuthor[] = [];
  let currentPrimaryImageId: number | null = null;
  const recorder = new AudioRecorder();
  const HISTORY_PAGE_SIZE = 5;
  const RELATIONS_PAGE_SIZE = 5;
  let currentSongSnapshot: SongRow | null = null;
  let historyRowsCache: SongHistoryRow[] = [];
  let historyPage = 1;
  let currentHistorySongId = "";
  let relationsCardsCache: string[] = [];
  let relationsPage = 1;
  let currentRelationsSongId = "";

  const resolveSongCover = (song: SongRow): string => {
    const direct = [song?.primary_image, song?.album_cover, song?.cover_url, song?.image_url];
    for (const candidate of direct) {
      const v = String(candidate || "").trim();
      if (v) return v;
    }
    if (Array.isArray(song?.images)) {
      for (const imgRow of song.images) {
        const v = String(imgRow?.url || imgRow?.image_url || imgRow?.src || "").trim();
        if (v) return v;
      }
    }
    return "";
  };
  
  container.innerHTML = buildSongProfileHtml(sid_param, hideScoresModule);
  stripLegacySongProfileCover();

  const getAuthor = (): string => {
    try {
      const match = document.cookie.match(/(?:^|; )CF_Authorization=([^;]*)/);
      if (!match) return "member";
      const token = decodeURIComponent(match[1]);
      const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      return payload.email || payload.name || "member";
    } catch { return "member"; }
  };

  const voiceClass = (voiceRaw: unknown): string => {
    const voice = String(voiceRaw || "").trim().toLowerCase();
    if (voice === "lead") return "lyrics-section--lead";
    if (voice === "harm1") return "lyrics-section--harm1";
    if (voice === "harm2") return "lyrics-section--harm2";
    if (voice === "choir") return "lyrics-section--choir";
    return "lyrics-section--all";
  };

  const hasMeaningfulLyrics = (rawLyrics: unknown): boolean => {
    const parsed = loadProfileLyricsSections(rawLyrics);
    if (parsed.length > 0) {
      return parsed.some((sec: LyricsSection) => String(sec?.text || "").trim().length > 0);
    }
    return String(rawLyrics || "").trim().length > 10;
  };

  const hasMasterRecording = (recordings: unknown): boolean => {
    if (!Array.isArray(recordings)) return false;
    return recordings.some((row: RecordingRow) => {
      const recordingType = String(row?.recording_type || "").trim().toLowerCase();
      const label = String(row?.label || "").trim().toLowerCase();
      const explicitMaster = Boolean(row?.is_master);
      return explicitMaster || recordingType === "master" || /\bmaster\b/.test(label);
    });
  };

  const isCoverSongType = (songType: unknown): boolean =>
    String(songType || "").trim().toLowerCase() === "cover";

  const getProfileRoot = (): HTMLElement | null =>
    container.querySelector<HTMLElement>(".song-profile-page")
    ?? (container.classList.contains("song-profile-page") ? container : null);

  let detachedRegPackageBtn: HTMLButtonElement | null = null;
  let stashedChecklistHtml = "";

  const syncProfileRegistrationUi = (songType: unknown) => {
    const hide = isCoverSongType(songType);
    const root = getProfileRoot();
    root?.classList.toggle("song-profile-page--cover", hide);

    const progress = container.querySelector<HTMLElement>(".song-profile-progress");
    const checklist = container.querySelector<HTMLElement>("#song-production-checklist");
    const regBlock = container.querySelector<HTMLElement>(".song-registration-block");
    const actions = container.querySelector<HTMLElement>(".song-profile-header__actions");

    for (const el of [progress, regBlock]) {
      if (!el) continue;
      el.style.display = hide ? "none" : "";
      if (hide) el.setAttribute("hidden", "");
      else el.removeAttribute("hidden");
    }

    if (checklist) {
      if (hide) {
        if (!stashedChecklistHtml) stashedChecklistHtml = checklist.innerHTML;
        checklist.innerHTML = "";
        checklist.style.display = "none";
        checklist.setAttribute("hidden", "");
      } else {
        if (stashedChecklistHtml) checklist.innerHTML = stashedChecklistHtml;
        checklist.style.display = "";
        checklist.removeAttribute("hidden");
      }
    }

    const regBtn = container.querySelector<HTMLButtonElement>("#btn-download-registration-package");
    if (hide) {
      const btn = regBtn ?? detachedRegPackageBtn;
      if (btn?.isConnected) {
        detachedRegPackageBtn = btn;
        btn.remove();
      }
    } else if (detachedRegPackageBtn && actions) {
      const deleteBtn = container.querySelector("#btn-delete-song-profile");
      if (deleteBtn) actions.insertBefore(detachedRegPackageBtn, deleteBtn);
      else actions.appendChild(detachedRegPackageBtn);
      detachedRegPackageBtn = null;
    }
  };

  const setChecklistItem = (id: string, done: boolean, label: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    // Chip markup lives in song-profile-markup.ts; only its state and label change here.
    el.classList.toggle("is-on", done);
    const text = el.querySelector("span");
    if (text) text.textContent = label;
    el.setAttribute("aria-label", `${label}: ${done ? t("songChecklistDone") : t("songChecklistPending")}`);
  };

  const saveStatus = createSaveStatusController(document.getElementById("save-status"));
  const presetStatus = createSaveStatusController(document.getElementById("preset-save-status"));

  const collapsedSections = new Set<string>();
  const remoteCollapsePrefKey = `song-profile-collapsed-${sid_param}`.toLowerCase();
  let persistRemoteTimer: number | null = null;
  const collapseStorageKey = `song-profile-collapsed:${sid_param}`;
  let hasStoredCollapsedState = false;
  try {
    const raw = sessionStorage.getItem(collapseStorageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      hasStoredCollapsedState = raw !== null;
      parsed.forEach((id) => {
        const safeId = String(id || "").trim();
        if (safeId) collapsedSections.add(safeId);
      });
    }
  } catch {
    // ignore storage parsing failures
  }
  if (!hasStoredCollapsedState) {
    collapsedSections.add("song-section-gallery");
    collapsedSections.add("song-section-config");
    collapsedSections.add("song-section-relations");
    collapsedSections.add("song-section-history");
    // Tone presets / IRs are a specialist tool: closed until someone opens it.
    collapsedSections.add("song-section-tone-bridge");
  }

  const persistCollapsedSections = () => {
    try {
      sessionStorage.setItem(collapseStorageKey, JSON.stringify(Array.from(collapsedSections)));
    } catch {
      // ignore storage failures (private mode/full quota)
    }
  };

  const applyCollapsedSectionsUi = () => {
    container.querySelectorAll<HTMLButtonElement>("[data-collapse-target]").forEach((btn) => {
      const targetId = btn.dataset.collapseTarget || "";
      if (!targetId) return;
      const section = container.querySelector<HTMLElement>(`#${targetId}`);
      if (!section) return;
      const isCollapsed = collapsedSections.has(targetId);
      section.style.display = isCollapsed ? "none" : "";
      btn.textContent = isCollapsed ? t("songProfileShow") : t("songsHide");
    });
  };

  const persistCollapsedSectionsRemote = () => {
    if (persistRemoteTimer) window.clearTimeout(persistRemoteTimer);
    persistRemoteTimer = window.setTimeout(() => {
      void fetchJson(`/api/me/ui-prefs/${encodeURIComponent(remoteCollapsePrefKey)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ pref_value: JSON.stringify(Array.from(collapsedSections)) }),
      }).catch(() => {
        // silent: local sessionStorage remains as fallback
      });
    }, 180);
  };

  const loadCollapsedSectionsRemote = async () => {
    try {
      const pref = await fetchJson<{ pref_value?: string | null }>(`/api/me/ui-prefs/${encodeURIComponent(remoteCollapsePrefKey)}`, {
        credentials: "include",
      });
      const raw = String(pref?.pref_value || "").trim();
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      collapsedSections.clear();
      parsed.forEach((id) => {
        const safeId = String(id || "").trim();
        if (safeId) collapsedSections.add(safeId);
      });
      persistCollapsedSections();
      applyCollapsedSectionsUi();
    } catch {
      // fallback to local state only
    }
  };

  const normalizeSectionType = (raw: unknown): string => {
    const text = String(raw || "").trim().toLowerCase();
    return text || "verse";
  };

  const normalizeSectionRepeats = (raw: unknown): number => {
    const n = Number.parseInt(String(raw ?? ""), 10);
    if (!Number.isFinite(n)) return 1;
    return Math.max(1, Math.min(32, n));
  };

  const SECTION_TYPE_LABELS: Record<string, string> = {
    intro: t("songSectionIntro"),
    verse: t("songSectionVerse"),
    prechorus: t("songSectionPrechorus"),
    chorus: t("songSectionChorus"),
    bridge: t("songSectionBridge"),
    outro: t("songSectionOutro"),
    instrumental: t("songSectionInstrumental"),
    other: t("songSectionOther"),
  };

  const buildVoicePickerHtml = (secIdx: number, currentVoice: string): string => {
    const selectedMembers = (currentVoice && currentVoice.toLowerCase() !== "all")
      ? currentVoice.split(",").map(v => v.trim()).filter(Boolean)
      : [];
    const label = selectedMembers.length > 0 ? escapeHtml(selectedMembers.join(", ")) : escapeHtml(t("lyricsVoiceAll"));
    const memberRows = bandMembers.map(m => `
      <label style="display:flex;align-items:center;gap:0.4rem;padding:0.2rem 0.5rem;border-radius:4px;cursor:pointer;font-size:0.8rem;white-space:nowrap;">
        <input type="checkbox" class="lyrics-voice-member-check" data-idx="${secIdx}" data-member="${escapeHtml(m.name)}" ${selectedMembers.includes(m.name) ? "checked" : ""} />
        ${escapeHtml(m.name)}
      </label>`).join("");
    return `
      <div class="lyrics-voice-picker" style="position:relative;display:inline-block;max-width:180px;">
        <button type="button" class="btn btn-ghost btn-compact lyrics-voice-picker-btn" data-idx="${secIdx}"
          style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:0.82rem;text-align:left;">
          ${label}
        </button>
        <div class="lyrics-voice-dropdown" id="voice-dropdown-${secIdx}"
          style="display:none;position:absolute;top:calc(100% + 4px);left:0;z-index:200;background:var(--surface,#1e1e2a);border:1px solid var(--border);border-radius:8px;min-width:160px;padding:0.35rem;box-shadow:0 4px 16px rgba(0,0,0,0.5);">
          <label style="display:flex;align-items:center;gap:0.4rem;padding:0.2rem 0.5rem;border-radius:4px;cursor:pointer;font-size:0.8rem;white-space:nowrap;border-bottom:1px solid rgba(255,255,255,0.07);margin-bottom:0.2rem;">
            <input type="checkbox" class="lyrics-voice-all-check" data-idx="${secIdx}" ${selectedMembers.length === 0 ? "checked" : ""} />
            ${escapeHtml(t("lyricsVoiceAll"))}
          </label>
          ${memberRows || `<span style="color:var(--muted);font-size:0.78rem;padding:0.2rem 0.5rem;display:block;">${escapeHtml(t("lyricsVoiceNoMembers"))}</span>`}
        </div>
      </div>`;
  };

  const renderLyricsEditor = () => {
    const lyricsCont = document.getElementById("lyrics-sections");
    if (!lyricsCont) return;
    lyricsCont.innerHTML = currentLyrics.map((sec, i) => `
      <div class="panel lyrics-section ${voiceClass(sec.voice)}" data-lyrics-idx="${i}">
        <div class="lyrics-section__header" style="gap:0.45rem; flex-wrap:wrap;">
          <select class="lyrics-sec-type" data-idx="${i}" style="max-width:170px;" aria-label="${t("lyricsSecTypeLabel", { n: i + 1 })}">
            ${Object.entries(SECTION_TYPE_LABELS)
              .map(([val, label]) => `<option value="${val}" ${normalizeSectionType(sec.type) === val ? "selected" : ""}>${escapeHtml(label)}</option>`)
              .join("")}
          </select>
          ${buildVoicePickerHtml(i, String(sec.voice || ""))}
          <input class="lyrics-sec-repeats" data-idx="${i}" type="number" min="1" max="32" step="1" value="${normalizeSectionRepeats(sec.repeats ?? sec.repeat ?? 1)}" style="width:72px;" title="${t("lyricsSecRepeats")}" aria-label="${t("lyricsSecRepeats")}" />
          <label style="font-size:0.7rem; color:var(--muted);">M</label>
          <input class="lyrics-sec-start-measure" data-idx="${i}" type="number" min="1" step="1" value="${sec.startMeasure ?? ""}" placeholder="—" style="width:48px; font-size:0.75rem;" title="${t("lyricsSecStartMeasure")}" aria-label="${t("lyricsSecStartMeasure")}" />
          <label style="font-size:0.7rem; color:var(--muted);">×</label>
          <input class="lyrics-sec-measure-count" data-idx="${i}" type="number" min="1" step="1" value="${sec.measureCount ?? ""}" placeholder="4" style="width:40px; font-size:0.75rem;" title="${t("lyricsSecMeasureCount")}" aria-label="${t("lyricsSecMeasureCount")}" />
          <button type="button" class="btn btn-quiet btn-compact del-sec" data-idx="${i}" style="margin-left:auto;" aria-label="${t("lyricsSecDelete", { n: i + 1 })}" title="${t("lyricsSecDelete", { n: i + 1 })}">${icon("close", { size: 16 })}</button>
        </div>
        <textarea class="lyrics-sec-text" data-idx="${i}" rows="4" style="width:100%; resize:vertical;" aria-label="${t("lyricsSecText", { n: i + 1 })}">${escapeHtml(String(sec.text || ""))}</textarea>
        <textarea class="lyrics-sec-vocal-notes" data-idx="${i}" rows="2" style="width:100%; resize:vertical; font-size:0.8rem; color:var(--muted); font-style:italic;" placeholder="${t("lyricsSecVocalNotesPh")}" aria-label="${t("lyricsVocalNotes")}">${escapeHtml(String(sec.vocalNotes || ""))}</textarea>
      </div>
    `).join("");
  };

  const scheduleLyricsSave = () => {
    if (saveTimeout) window.clearTimeout(saveTimeout);
    saveStatus.saving();
    saveTimeout = window.setTimeout(async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ lyrics: JSON.stringify(currentLyrics), author: getAuthor() }),
        });
        saveStatus.saved();
        void renderHistory(sid_param);
      } catch {
        saveStatus.error();
      }
    }, 260);
  };

  container.querySelectorAll<HTMLButtonElement>("[data-collapse-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.collapseTarget || "";
      const section = container.querySelector<HTMLElement>(`#${targetId}`);
      if (!section) return;
      const opening = collapsedSections.has(targetId);
      section.style.display = opening ? "" : "none";
      if (opening) collapsedSections.delete(targetId);
      else collapsedSections.add(targetId);
      persistCollapsedSections();
      persistCollapsedSectionsRemote();
      btn.textContent = opening ? t("songsHide") : t("songProfileShow");
    });
  });
  applyCollapsedSectionsUi();
  void loadCollapsedSectionsRemote();

  type SongRelationsPayload = {
    setlists?: { id: number; title: string }[];
    events?: { id: number; title: string; event_date?: string }[];
    albums?: { id: number; title: string }[];
  };

  const relationCard = (href: string, kind: string, title: string, detail = "", ico?: IconName): string => `
        <a class="panel song-relation-card" href="${escapeHtml(href)}" style="text-decoration:none; color:var(--text); padding:0.7rem;">
          <div style="display:flex; justify-content:space-between; gap:0.6rem; align-items:flex-start;">
            <div style="min-width:0;">
              <span class="label-muted" style="margin:0; font-size:0.72rem; display:block;">${ico ? `${icon(ico, { size: 12 })} ` : ""}${escapeHtml(kind)}</span>
              <strong style="font-size:0.88rem; display:block; margin-top:0.15rem;">${escapeHtml(title)}</strong>
              ${detail ? `<span class="label-muted" style="margin:0.2rem 0 0; font-size:0.78rem; display:block;">${escapeHtml(detail)}</span>` : ""}
            </div>
            <span class="label-muted" style="margin:0; flex-shrink:0;">→</span>
          </div>
        </a>`;

  const renderRelationsPage = () => {
    const relationsEl = document.getElementById("song-relations");
    if (!relationsEl) return;
    if (!relationsCardsCache.length) {
      relationsEl.innerHTML = `<p class="label-muted">${t("songRelatedEmpty")}</p>`;
      return;
    }
    const total = relationsCardsCache.length;
    const totalPages = Math.max(1, Math.ceil(total / RELATIONS_PAGE_SIZE));
    if (relationsPage > totalPages) relationsPage = totalPages;
    const start = (relationsPage - 1) * RELATIONS_PAGE_SIZE;
    const pageCards = relationsCardsCache.slice(start, start + RELATIONS_PAGE_SIZE);
    const pagination =
      totalPages > 1
        ? `
        <div class="song-relations-pagination" style="display:flex; justify-content:flex-end; gap:0.45rem; align-items:center; margin-top:0.65rem;">
          <button class="btn btn-ghost btn-compact" id="song-relations-prev-page" type="button" ${relationsPage <= 1 ? "disabled" : ""}>${t("songHistoryPrevPage")}</button>
          <span class="label-muted" style="margin:0;">${t("songHistoryPageLabel", { page: relationsPage, total: totalPages })}</span>
          <button class="btn btn-ghost btn-compact" id="song-relations-next-page" type="button" ${relationsPage >= totalPages ? "disabled" : ""}>${t("songHistoryNextPage")}</button>
        </div>`
        : "";
    relationsEl.innerHTML = pageCards.join("") + pagination;
  };

  const renderRelations = async (songId: string) => {
    const relationsEl = document.getElementById("song-relations");
    if (!relationsEl) return;
    relationsEl.innerHTML = `<p class="label-muted">${t("songRelatedLoading")}</p>`;
    try {
      const data = await fetchJson<SongRelationsPayload>(API_RELATIONS(songId), {
        credentials: "include",
      });
      const cards: string[] = [];
      for (const row of data.setlists || []) {
        cards.push(
          relationCard(
            `/?view=setlist&setlist=${row.id}`,
            t("menuSetlists"),
            String(row.title || t("untitled")),
            "",
            "setlist",
          ),
        );
      }
      for (const row of data.events || []) {
        const date = String(row.event_date || "").trim();
        cards.push(
          relationCard(
            `/?view=event&event=${row.id}`,
            t("menuCalendar"),
            String(row.title || t("untitled")),
            date,
            "calendar",
          ),
        );
      }
      for (const row of data.albums || []) {
        cards.push(
          relationCard(
            `/?view=album&album=${row.id}`,
            t("menuAlbums"),
            String(row.title || t("untitled")),
            "",
            "album",
          ),
        );
      }
      if (currentRelationsSongId !== songId) {
        relationsPage = 1;
      }
      currentRelationsSongId = songId;
      relationsCardsCache = cards;
      renderRelationsPage();
    } catch {
      relationsEl.innerHTML = `<p class="label-muted">${t("songRelationsLoadFail")}</p>`;
    }
  };

  const renderHistoryPage = () => {
    const historyEl = document.getElementById("song-history-list");
    if (!historyEl) return;
    if (!historyRowsCache.length) {
      historyEl.innerHTML = `<p class="label-muted">${t("songHistoryEmpty")}</p>`;
      return;
    }
    const total = historyRowsCache.length;
    const totalPages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
    if (historyPage > totalPages) historyPage = totalPages;
    const start = (historyPage - 1) * HISTORY_PAGE_SIZE;
    const pageRows = historyRowsCache.slice(start, start + HISTORY_PAGE_SIZE);
    historyEl.innerHTML = pageRows.map((h, pageIdx) => {
        const globalIdx = start + pageIdx;
        const previousLyrics = historyRowsCache[globalIdx + 1]?.lyrics ?? null;
        const { headline, diffHtml } = lyricsHistoryEntryDisplay(
          previousLyrics,
          h.lyrics,
          h.author || h.created_by,
        );
        const when = escapeHtml(new Date(String(h.created_at || Date.now())).toLocaleString());
        return `
        <details class="song-history-entry panel">
          <summary class="song-history-entry__summary">
            <span class="song-history-entry__headline">${escapeHtml(headline)}</span>
            <time class="song-history-entry__when label-muted" datetime="">${when}</time>
          </summary>
          <div class="song-history-entry__body">${diffHtml}</div>
        </details>`;
      }).join("") + `
        <div style="display:flex; justify-content:flex-end; gap:0.45rem; align-items:center; margin-top:0.65rem;">
          <button class="btn btn-ghost btn-compact" id="song-history-prev-page" ${historyPage <= 1 ? "disabled" : ""}>${t("songHistoryPrevPage")}</button>
          <span class="label-muted" style="margin:0;">${t("songHistoryPageLabel", { page: historyPage, total: totalPages })}</span>
          <button class="btn btn-ghost btn-compact" id="song-history-next-page" ${historyPage >= totalPages ? "disabled" : ""}>${t("songHistoryNextPage")}</button>
        </div>
      `;
  };

  const renderHistory = async (songId: string) => {
    const historyEl = document.getElementById("song-history-list");
    if (!historyEl) return;
    historyEl.innerHTML = `<p class="label-muted">${t("dashLoading")}</p>`;
    try {
      const rows = await fetchJson<any[]>(`${API_SONGS}/${songId}/history`, { credentials: "include" });
      historyRowsCache = Array.isArray(rows) ? rows : [];
      if (currentHistorySongId !== songId) {
        historyPage = 1;
      }
      currentHistorySongId = songId;
      renderHistoryPage();
    } catch {
      historyEl.innerHTML = `<p class="label-muted">${t("songHistoryLoadFail")}</p>`;
    }
  };

  const loadBandMembers = async () => {
    if (membersLoaded) return;
    try {
      const raw = await fetchJson<any[]>(API_MEMBERS, { credentials: "include" });
      bandMembers = (raw || []).map((m: any) => ({
        id: Number(m.id),
        name: String(m.display_name || m.name || "").trim(),
      })).filter(m => m.name);
      membersLoaded = true;
    } catch {
      // fail silently — empty dropdown shown
    }
  };

  const saveRegistrationMeta = async () => {
    const genreEl = document.getElementById("select-registration-genre") as HTMLSelectElement | null;
    const authorsEl = document.getElementById("song-registration-authors-list");
    const authors = authorsEl ? readAuthorsFromEditor(authorsEl) : registrationAuthors;
    registrationAuthors = authors;
    await fetchOk(`${API_SONGS}/${sid_param}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        registration_genre: genreEl?.value?.trim() || "",
        registration_authors_json: JSON.stringify(authors),
      }),
      credentials: "include",
    });
    if (currentSongSnapshot) {
      currentSongSnapshot.registration_genre = genreEl?.value?.trim() || "";
      currentSongSnapshot.registration_authors_json = JSON.stringify(authors);
    }
  };

  const scheduleRegistrationSave = () => {
    if (registrationSaveTimeout) window.clearTimeout(registrationSaveTimeout);
    registrationSaveTimeout = window.setTimeout(() => {
      void saveRegistrationMeta().catch(() => showToast(t("regAuthorsSaveFail"), "error", 2000));
    }, 700);
  };

  const syncOfflineButtonUi = async () => {
    const btn = document.getElementById("btn-song-offline") as HTMLButtonElement | null;
    const status = document.getElementById("song-offline-status");
    if (!btn) return;
    try {
      const stored = await hasSongOfflineBundle(sid_param);
      if (status) status.hidden = !stored;
      btn.textContent = stored ? t("songOfflineDone") : t("songOfflineBtn");
      btn.title = stored ? t("songOfflineDone") : t("songOfflineBtn");
    } catch {
      if (status) status.hidden = true;
      btn.textContent = t("songOfflineBtn");
    }
  };

  const syncArchiveButton = (song: SongRow) => {
    const btn = document.getElementById("btn-archive-song-profile") as HTMLButtonElement | null;
    if (!btn) return;
    btn.textContent = song.archived ? t("songUnarchiveBtn") : t("songArchiveBtn");
  };

  const fetchSong = async () => {
    if (!membersLoaded) await loadBandMembers();
    const s = await fetchJson<SongRow>(`${API_SONGS}/${sid_param}`, { credentials: "include" });
    currentSongSnapshot = s;
    syncArchiveButton(s);
    currentPrimaryImageId = Array.isArray(s.images)
      ? Number((s.images.find((img: SongImage) => Number(img?.is_primary || 0) === 1) || {}).id || 0) || null
      : null;
    
    document.getElementById("song-title")!.textContent = s.title;

    // Field updates from HEAD
    (document.getElementById("check-lyrics-final") as any).checked = !!s.lyrics_finalized;
    (document.getElementById("select-song-type") as any).value = s.song_type || "Original";
    syncProfileRegistrationUi(s.song_type);
    (document.getElementById("select-published") as any).value = s.published ? "1" : "0";
    (document.getElementById("input-song-bpm") as any).value = s.bpm || "";
    (document.getElementById("input-song-duration") as any).value = Number.isFinite(s.duration_seconds) ? s.duration_seconds : "";
    (document.getElementById("input-song-key-center") as any).value = s.key_center || "";
    (document.getElementById("input-song-capo") as any).value = Number.isFinite(s.capo_position) ? s.capo_position : "";
    (document.getElementById("input-song-tuning") as any).value = s.tuning || "";
    (document.getElementById("input-song-keyboard-patch") as any).value = s.keyboard_patch || "";
    (document.getElementById("input-song-intro-count") as any).value = Number.isFinite(s.intro_count_in) ? s.intro_count_in : "";
    (document.getElementById("input-song-vocal-notes") as any).value = s.vocal_notes || "";

    disposeToneBridge?.();
    const toneHost = document.getElementById("tone-bridge-host");
    if (toneHost) {
      disposeToneBridge = mountToneBridgePanel(
        Number(sid_param),
        toneHost,
        (s.tone_assets || []) as ToneAssetRow[],
        showToast,
      );
    }

    const genreEl = document.getElementById("select-registration-genre") as HTMLSelectElement | null;
    if (genreEl) genreEl.value = String(s.registration_genre || "").trim();
    const authorsEl = document.getElementById("song-registration-authors-list");
    if (authorsEl) {
      registrationAuthors = parseRegistrationAuthors(s.registration_authors_json);
      mountRegistrationAuthorsEditor(authorsEl, registrationAuthors, scheduleRegistrationSave);
    }

    const audioUrl = getBestAudioUrl(s);
    const titleActions = document.getElementById("song-profile-title-actions");
    if (titleActions) {
      titleActions.innerHTML = "";
      if (audioUrl) {
        const pbtn = document.createElement("button");
        pbtn.id = "btn-play-song-profile";
        pbtn.type = "button";
        pbtn.className = "btn btn-primary btn-compact";
        pbtn.innerHTML = `${icon("play", { size: 16 })} ${escapeHtml(t("btnListen"))}`;
        pbtn.onclick = () => playGlobalAudio(audioUrl, s.title);
        titleActions.appendChild(pbtn);
      }
    }

    const coverUrl = resolveSongCover(s);
    window.dispatchEvent(new CustomEvent("riffbase:cover-changed", {
      detail: { songId: sid_param, coverUrl },
    }));
    stripLegacySongProfileCover(container);

    const coverLarge = document.getElementById("primary-cover-large");
    if (coverLarge) {
      coverLarge.innerHTML = coverUrl
        ? `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(String(s.title || t("untitled")))}" class="zoomable" />`
        : `<p class="label-muted">${t("albumNoCover")}</p>`;
    }

    // Gallery container from HEAD
    const galleryCont = document.getElementById("gallery-container");
    if (galleryCont) {
      galleryCont.innerHTML = (s.images || []).map((img: SongImage) => `
        <div class="song-gallery-thumb${img.is_primary ? " song-gallery-thumb--primary" : ""}">
          <img src="${escapeHtml(img.image_url)}" style="width:100%; aspect-ratio:1; object-fit:cover; cursor:zoom-in;" class="zoomable" alt="" />
          <button type="button" class="song-gallery-btn song-gallery-btn--primary" data-img-primary="${img.id}" aria-label="${escapeHtml(t("galleryMakePrimary"))}" title="${escapeHtml(t("galleryMakePrimary"))}">${icon("star", { size: 16 })}</button>
          <button type="button" class="song-gallery-btn song-gallery-btn--del" data-img-del="${img.id}" title="${escapeHtml(t("genericDelete"))}" aria-label="${escapeHtml(t("genericDelete"))}">${icon("close", { size: 16 })}</button>
        </div>`).join("");
    }

    // Production Progress + Checklist (solo originales — no covers)
    if (!isCoverSongType(s.song_type)) {
      const doneLyrics = Number(s.lyrics_finalized || 0) === 1;
      const doneArtwork = Boolean(coverUrl);
      const doneScore = Boolean(s.has_score || s.has_tab || s.has_gp_file || String(s.song_musicxml || "").trim() || String(s.tab_text || "").trim());
      const doneMaster = hasMasterRecording(s.recordings);
      const completedSteps = [doneLyrics, doneArtwork, doneScore, doneMaster].filter(Boolean).length;
      const progressPct = Math.round((completedSteps / 4) * 100);
      const pEl = document.getElementById("song-production-progress");
      const pLb = document.getElementById("song-production-label");
      if (pEl) pEl.style.width = `${progressPct}%`;
      if (pLb) pLb.textContent = `${progressPct}%`;
      setChecklistItem("song-check-lyrics", doneLyrics, t("songLyricsFinalized"));
      setChecklistItem("song-check-artwork", doneArtwork, t("songChecklistArt"));
      setChecklistItem("song-check-score", doneScore, t("songChecklistScoreTab"));
      setChecklistItem("song-check-master", doneMaster, t("songRecordingTypeMaster"));
    }

    // Production Notes / Comments
    const commentsList = document.getElementById("song-comments-list");
    let notesData: GearNotes = {};
    try { if (s.gear_notes?.startsWith("{")) notesData = JSON.parse(s.gear_notes) as GearNotes; } catch { }
    const comments = notesData.comments || [];
    if (commentsList) {
      if (comments.length === 0) {
        commentsList.innerHTML = `<p style="font-size:0.75rem; color:var(--muted); margin:0;">${t("songProductionNotesEmpty")}</p>`;
      } else {
        commentsList.innerHTML = comments.sort((a, b) => a.time - b.time).map((c, idx: number) => `
          <div style="display:flex; gap:0.6rem; align-items:center; background:rgba(255,255,255,0.03); padding:0.35rem 0.6rem; border-radius:6px; font-size:0.8rem;">
            <button class="btn btn-ghost btn-compact jump-comment" data-time="${c.time}" style="color:var(--accent); font-family:ui-monospace, monospace; font-size:0.75rem;">
              ${new Date(c.time * 1000).toISOString().substr(14, 5)}
            </button>
            <span style="flex:1;">${escapeHtml(c.text)}</span>
            <button class="btn btn-ghost btn-compact del-comment" data-idx="${idx}" aria-label="${t("genericDelete")}">${icon("close", { size: 14 })}</button>
          </div>
        `).join("");
        document.querySelectorAll(".jump-comment").forEach(b => b.addEventListener("click", () => {
           const t = parseFloat((b as HTMLElement).dataset.time || "0");
           if ((window as any).seekGlobalAudio) (window as any).seekGlobalAudio(t - ((window as any).__studioYoutubePlayerState?.currentTime || 0));
        }));
      }
    }

    // Mixer & Recordings
    const mixerList = document.getElementById("mixer-tracks-list");
    const mixerPlayers: Map<number, HTMLAudioElement> = new Map();
    if (mixerList && s.recordings) {
       mixerList.innerHTML = s.recordings.map((r: RecordingRow) => `
        <div class="panel" style="display:flex; flex-direction:column; gap:0.5rem; background:rgba(255,255,255,0.03); padding:0.6rem;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong style="font-size:0.8rem;">${escapeHtml(r.label)}</strong>
            <button class="btn btn-ghost btn-compact mixer-mute" data-id="${r.id}">${t("mixerMute")}</button>
          </div>
          <input type="range" class="mixer-vol-slider" data-id="${r.id}" min="0" max="1" step="0.05" value="0.8" style="width:100%;" />
        </div>
      `).join("");
      s.recordings.forEach((r: RecordingRow) => {
        const aud = new Audio(resolveRecordingPlayUrl(r.url));
        aud.preload = "none";
        mixerPlayers.set(r.id, aud);
      });
    }

    const RECORDING_SECTION_TYPES = [
      "intro", "verse", "prechorus", "chorus", "bridge", "outro", "instrumental", "solo", "other",
    ];
    document.getElementById("recordings-list")!.innerHTML = (s.recordings || []).map((r: RecordingRow) => `
      <div class="panel" style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; padding:0.5rem; background:rgba(255,255,255,0.02); flex-wrap:wrap;">
        <input
          type="text"
          class="rec-label-input"
          data-id="${r.id}"
          value="${escapeHtml(r.label)}"
          style="flex:1 1 8rem; min-width:6rem; font-size:0.85rem; font-weight:700; background:transparent; border:1px solid transparent; border-radius:6px; padding:0.15rem 0.35rem;"
        />
        <select class="rec-section-select" data-id="${r.id}" style="font-size:0.78rem; max-width:8.5rem;">
          <option value="">${t("songRecordingSectionUnset")}</option>
          ${RECORDING_SECTION_TYPES.map(
            (sec) =>
              `<option value="${sec}" ${r.section === sec ? "selected" : ""}>${escapeHtml(sectionTypeLabel(sec))}</option>`,
          ).join("")}
        </select>
        <div style="display:flex; gap:0.4rem;">
          <button class="btn btn-ghost btn-compact play-rec" data-url="${escapeHtml(r.url)}" aria-label="${t("btnListen")}">${icon("play", { size: 16 })}</button>
          <button class="btn btn-ghost btn-compact del-rec" data-id="${r.id}" aria-label="${t("genericDelete")}">${icon("close", { size: 14 })}</button>
        </div>
      </div>
    `).join("");
    document.querySelectorAll(".play-rec").forEach(b => b.addEventListener("click", () => {
      const url = (b as HTMLElement).dataset.url;
      if (url) playGlobalAudio(resolveRecordingPlayUrl(url), s.title);
    }));
    document.querySelectorAll<HTMLInputElement>(".rec-label-input").forEach((input) => {
      const original = input.value;
      input.addEventListener("blur", async () => {
        const next = input.value.trim();
        if (!next || next === original) {
          input.value = next || original;
          return;
        }
        try {
          await fetchOk(`${API_SONGS}/${sid_param}/recordings/${input.dataset.id}`, {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ label: next }),
          });
          showToast(t("toastRecordingUpdated"), "success", 1000);
        } catch {
          input.value = original;
          showToast(t("toastRecordingUpdateFail"), "error", 1800);
        }
      });
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") input.blur();
      });
    });
    document.querySelectorAll<HTMLSelectElement>(".rec-section-select").forEach((select) => {
      select.addEventListener("change", async () => {
        try {
          await fetchOk(`${API_SONGS}/${sid_param}/recordings/${select.dataset.id}`, {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ section: select.value }),
          });
          showToast(t("toastRecordingUpdated"), "success", 1000);
        } catch {
          showToast(t("toastRecordingUpdateFail"), "error", 1800);
        }
      });
    });

    // Zoom and gallery actions from HEAD
    document.querySelectorAll("#primary-cover-large .zoomable, #gallery-container .zoomable").forEach((img) =>
      img.addEventListener("click", () => {
        const ov = document.createElement("div");
        ov.style.cssText =
          "position:fixed;inset:0;background:rgba(0,0,0,0.9);z-index:9999;display:flex;align-items:center;justify-content:center;cursor:zoom-out;";
        ov.innerHTML = `<img src="${(img as HTMLImageElement).src}" style="max-width:95vw;max-height:95vh;object-fit:contain;"/>`;
        document.body.appendChild(ov);
        ov.onclick = () => ov.remove();
      }),
    );
    document.querySelectorAll("[data-img-primary]").forEach(b => b.addEventListener("click", async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}/images/${(b as any).dataset.imgPrimary}`, { method: "PATCH", credentials: "include" });
        showToast(t("toastCoverUpdated"), "success", 1200);
        fetchSong();
      } catch {
        showToast(t("toastCoverUpdateFail"), "error", 1800);
      }
    }));
    document.querySelectorAll("[data-img-del]").forEach(b => b.addEventListener("click", async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}/images/${(b as any).dataset.imgDel}`, { method: "DELETE", credentials: "include" });
        showToast(t("toastImageRemoved"), "success", 1200);
        fetchSong();
      } catch {
        showToast(t("toastImageRemoveFail"), "error", 1800);
      }
    }));
    document.querySelectorAll(".del-rec").forEach((b) => b.addEventListener("click", async () => {
      const btn = b as HTMLButtonElement;
      const ok = await confirmAction({
        title: t("songDeleteTakeTitle"),
        message: t("songDeleteTakeMessage"),
        confirmText: t("genericDelete"),
        danger: true
      });
      if (!ok) return;
      try {
        await fetchOk(`${API_SONGS}/${sid_param}/recordings/${btn.dataset.id}`, { method: "DELETE", credentials: "include" });
        fetchSong();
        showToast(t("toastRecordingDeleted"), "success", 1200);
      } catch {
        showToast(t("toastRecordingDeleteFail"), "error", 1800);
      }
    }));

    // Lyrics editor
    currentLyrics = loadProfileLyricsSections(s.lyrics);
    renderLyricsEditor();
    const lyricsFinalCb = document.getElementById("check-lyrics-final") as HTMLInputElement | null;
    if (lyricsFinalCb) lyricsFinalCb.checked = Number(s.lyrics_finalized || 0) === 1;

    await Promise.all([
      renderRelations(String(s.id || sid_param)),
      renderHistory(String(s.id || sid_param)),
    ]);

    void syncOfflineButtonUi();

  };

  fetchSong();

  // CRITICAL: Restore delete song functionality
  document.getElementById("btn-song-offline")?.addEventListener("click", async () => {
    const btn = document.getElementById("btn-song-offline") as HTMLButtonElement | null;
    const status = document.getElementById("song-offline-status");
    if (!btn || btn.disabled) return;
    const origLabel = t("songOfflineBtn");
    btn.disabled = true;
    btn.textContent = t("songOfflineDownloading");
    if (status) status.hidden = true;
    try {
      await buildAndSaveSongOfflineBundle(sid_param);
      if (status) status.hidden = false;
      btn.textContent = t("songOfflineDone");
      showToast(t("songOfflineDone"), "success", 2800);
    } catch (err) {
      btn.textContent = origLabel;
      showToast(err instanceof Error ? err.message : t("songOfflineError"), "error", 3200);
    } finally {
      btn.disabled = false;
      void syncOfflineButtonUi();
    }
  });

  document.getElementById("btn-archive-song-profile")?.addEventListener("click", async () => {
    const song = currentSongSnapshot;
    if (!song) return;
    const isArchived = !!song.archived;
    const ok = await confirmAction({
      title: isArchived ? t("songUnarchiveBtn") : t("songArchiveBtn"),
      message: isArchived ? t("songUnarchiveMessage") : t("songArchiveMessage"),
      confirmText: isArchived ? t("songUnarchiveBtn") : t("songArchiveBtn"),
      danger: false,
    });
    if (!ok) return;
    try {
      await fetchOk(`${API_SONGS}/${sid_param}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ archived: isArchived ? 0 : 1 }),
      });
      currentSongSnapshot = { ...song, archived: isArchived ? 0 : 1 };
      syncArchiveButton(currentSongSnapshot as SongRow);
      showToast(isArchived ? t("toastSongUnarchived") : t("toastSongArchived"), "success", 1600);
      if (!isArchived) {
        setTimeout(() => { window.location.href = "/?view=songs"; }, 1200);
      }
    } catch {
      showToast(t("saveError"), "error", 1800);
    }
  });

  document.getElementById("btn-delete-song-profile")?.addEventListener("click", async () => {
    const ok = await confirmAction({
      title: t("songsDeleteBtn"),
      message: t("songDeleteMessage"),
      confirmText: t("songsDeleteBtn"),
      danger: true,
    });
    if (!ok) return;
    try {
      await fetchOk(`${API_SONGS}/${sid_param}`, {
        method: "DELETE",
        credentials: "include",
      });
      showToast(t("toastSongDeleted"), "success", 1200);
      window.location.href = "/?view=songs";
    } catch {
      showToast(t("saveError"), "error", 1800);
    }
  });

  // Teleprompter listeners
  container.addEventListener("click", async (ev) => {
    const target = ev.target as HTMLElement;
    const btn = target.closest("#btn-open-teleprompter");
    if (!btn) return;
    ev.preventDefault();
    const s = currentSongSnapshot;
    if (!s) return;
    try {
      await openStudioTeleprompter({
        title: String(s.title || t("untitled")),
        content: formatLyricsForTeleprompter(JSON.stringify(currentLyrics)),
        songId: sid_param,
        fallbackScoreXml: String(s.song_musicxml || ""),
        fallbackTabText: String(s.tab_text || ""),
        fallbackTabInstrument: String(s.tab_instrument || "guitar"),
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error", 2200);
    }
  });

  // Mic Recording
  document.getElementById("btn-mic-record")?.addEventListener("click", async () => {
    const btn = document.getElementById("btn-mic-record") as HTMLButtonElement;
    const status = document.getElementById("mic-record-status");
    if (recorder.state === "recording") {
      const blob = await recorder.stop();
      if (status) status.hidden = true;
      btn.querySelector(".song-mic-btn__label")!.textContent = t("songMicRecord");
      const label = await promptTextAction({ title: t("songMicSaveTitle"), message: t("songMicSaveMsg"), defaultValue: t("songMicSavePlaceholder") });
      if (label) {
        const fd = new FormData(); fd.append("file", blob, "rec.wav"); fd.append("label", label); fd.append("recording_type", "take");
        await fetchOk(`${API_SONGS}/${sid_param}/recordings`, { method: "POST", body: fd, credentials: "include" });
        fetchSong();
      }
    } else {
      await recorder.start();
      if (status) status.hidden = false;
      btn.querySelector(".song-mic-btn__label")!.textContent = t("songMicStop");
    }
  });

  document.getElementById("btn-add-song-comment")?.addEventListener("click", async () => {
    const inp = document.getElementById("input-song-comment") as HTMLInputElement;
    const text = inp.value.trim();
    if (!text) return;
    let notesData: GearNotes = {};
    try { if (currentSongSnapshot?.gear_notes?.startsWith("{")) notesData = JSON.parse(currentSongSnapshot.gear_notes) as GearNotes; } catch { }
    const comments = notesData.comments || [];
    let cur = 0;
    const yt = (window as any).__studioYoutubePlayerState;
    if (yt?.playing) cur = yt.currentTime || 0;
    comments.push({ time: cur, text, author: "Member" });
    notesData.comments = comments;
    await fetchOk(`${API_SONGS}/${sid_param}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gear_notes: JSON.stringify(notesData, null, 2) }), credentials: "include" });
    inp.value = "";
    fetchSong();
  });

  document.getElementById("btn-remove-song-cover")?.addEventListener("click", async () => {
    if (!currentPrimaryImageId) {
      showToast(t("coverNoPrimary"), "info", 1800);
      return;
    }
    const ok = await confirmAction({
      title: t("coverRemoveTitle"),
      message: t("coverRemoveMessage"),
      confirmText: t("coverRemoveConfirm"),
      danger: true,
    });
    if (!ok) return;
    try {
      await fetchOk(`${API_SONGS}/${sid_param}/images/${currentPrimaryImageId}`, {
        method: "DELETE",
        credentials: "include",
      });
      showToast(t("coverRemoved"), "success", 1800);
      await fetchSong();
    } catch {
      showToast(t("coverRemoveFail"), "error", 2400);
    }
  });

  document.getElementById("btn-add-section")?.addEventListener("click", () => {
    currentLyrics.push({ type: "verse", voice: "all", repeats: 1, text: "" });
    renderLyricsEditor();
    scheduleLyricsSave();
  });

  container.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;

    // Voice picker dropdown toggle
    const pickerBtn = target.closest(".lyrics-voice-picker-btn") as HTMLElement | null;
    if (pickerBtn) {
      const idx = Number(pickerBtn.dataset.idx ?? -1);
      const dropdown = document.getElementById(`voice-dropdown-${idx}`);
      if (dropdown) {
        // Close all other open dropdowns
        container.querySelectorAll<HTMLElement>(".lyrics-voice-dropdown").forEach(d => {
          if (d !== dropdown) d.style.display = "none";
        });
        const isOpen = dropdown.style.display !== "none";
        dropdown.style.display = isOpen ? "none" : "block";
        if (!isOpen) {
          // Close on next click outside this picker
          window.setTimeout(() => {
            const closeHandler = ((e: Event) => {
              if (!(e.target as HTMLElement).closest(".lyrics-voice-picker")) {
                dropdown.style.display = "none";
                document.removeEventListener("click", closeHandler);
              }
            }) as EventListener;
            document.addEventListener("click", closeHandler);
          }, 0);
        }
      }
      return;
    }

    const delBtn = target.closest(".del-sec") as HTMLElement | null;
    if (!delBtn) return;
    const idx = Number(delBtn.dataset.idx || -1);
    if (idx < 0 || idx >= currentLyrics.length) return;
    currentLyrics.splice(idx, 1);
    renderLyricsEditor();
    scheduleLyricsSave();
  });

  container.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    if (target.closest("#song-history-prev-page")) {
      if (historyPage > 1) {
        historyPage -= 1;
        renderHistoryPage();
      }
      return;
    }
    if (target.closest("#song-history-next-page")) {
      const totalPages = Math.max(1, Math.ceil(historyRowsCache.length / HISTORY_PAGE_SIZE));
      if (historyPage < totalPages) {
        historyPage += 1;
        renderHistoryPage();
      }
      return;
    }
    if (target.closest("#song-relations-prev-page")) {
      if (relationsPage > 1) {
        relationsPage -= 1;
        renderRelationsPage();
      }
      return;
    }
    if (target.closest("#song-relations-next-page")) {
      const totalPages = Math.max(1, Math.ceil(relationsCardsCache.length / RELATIONS_PAGE_SIZE));
      if (relationsPage < totalPages) {
        relationsPage += 1;
        renderRelationsPage();
      }
    }
  });

  container.addEventListener("input", (ev) => {
    const target = ev.target as HTMLElement;
    const idx = Number((target as HTMLInputElement).dataset.idx ?? -1);
    if (idx < 0 || idx >= currentLyrics.length) return;
    if (target instanceof HTMLTextAreaElement) {
      if (target.classList.contains("lyrics-sec-text")) {
        currentLyrics[idx] = { ...currentLyrics[idx], text: target.value };
        scheduleLyricsSave();
      } else if (target.classList.contains("lyrics-sec-vocal-notes")) {
        currentLyrics[idx] = { ...currentLyrics[idx], vocalNotes: target.value };
        scheduleLyricsSave();
      }
    } else if (target instanceof HTMLInputElement && target.classList.contains("lyrics-sec-voice")) {
      currentLyrics[idx] = { ...currentLyrics[idx], voice: target.value.trim() };
      scheduleLyricsSave();
    }
  });

  container.addEventListener("change", (ev) => {
    const target = ev.target as HTMLElement;

    // Multi-member voice checkboxes
    if (target instanceof HTMLInputElement && target.classList.contains("lyrics-voice-member-check")) {
      const idx = Number(target.dataset.idx ?? -1);
      if (idx < 0 || idx >= currentLyrics.length) return;
      const memberName = target.dataset.member || "";
      const rawVoice = String(currentLyrics[idx].voice || "");
      const current = rawVoice.split(",").map(v => v.trim()).filter(v => v && v.toLowerCase() !== "all");
      const next = target.checked
        ? [...current, memberName].filter((v, i, a) => a.indexOf(v) === i)
        : current.filter(v => v !== memberName);
      const newVoice = next.join(", ");
      currentLyrics[idx] = { ...currentLyrics[idx], voice: newVoice };
      const btn = container.querySelector<HTMLElement>(`.lyrics-voice-picker-btn[data-idx="${idx}"]`);
      if (btn) btn.textContent = next.length > 0 ? next.join(", ") : t("lyricsVoiceAll");
      const allCheck = container.querySelector<HTMLInputElement>(`.lyrics-voice-all-check[data-idx="${idx}"]`);
      if (allCheck) allCheck.checked = next.length === 0;
      scheduleLyricsSave();
      return;
    }
    if (target instanceof HTMLInputElement && target.classList.contains("lyrics-voice-all-check")) {
      const idx = Number(target.dataset.idx ?? -1);
      if (idx < 0 || idx >= currentLyrics.length) return;
      if (target.checked) {
        container.querySelectorAll<HTMLInputElement>(`.lyrics-voice-member-check[data-idx="${idx}"]`).forEach(c => { c.checked = false; });
        currentLyrics[idx] = { ...currentLyrics[idx], voice: "" };
        const btn = container.querySelector<HTMLElement>(`.lyrics-voice-picker-btn[data-idx="${idx}"]`);
        if (btn) btn.textContent = t("lyricsVoiceAll");
        scheduleLyricsSave();
      } else {
        target.checked = true; // prevent deselecting "All" with no members checked
      }
      return;
    }

    if (target instanceof HTMLInputElement && target.id === "check-lyrics-final") {
      const lyrics_finalized = target.checked ? 1 : 0;
      fetchOk(`${API_SONGS}/${sid_param}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ lyrics_finalized }),
      })
        .then(() => {
          setChecklistItem("song-check-lyrics", target.checked, t("songLyricsFinalized"));
        })
        .catch(() => saveStatus.error());
      return;
    }

    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    const idx = Number((target as HTMLInputElement).dataset.idx || -1);
    if (idx < 0 || idx >= currentLyrics.length) return;

    if (target.classList.contains("lyrics-sec-type")) {
      currentLyrics[idx] = { ...currentLyrics[idx], type: normalizeSectionType(target.value) };
      scheduleLyricsSave();
      renderLyricsEditor();
        return;
    }
    if (target.classList.contains("lyrics-sec-voice")) {
      currentLyrics[idx] = { ...currentLyrics[idx], voice: String(target.value).trim() || "" };
      scheduleLyricsSave();
        return;
    }
    if (target.classList.contains("lyrics-sec-repeats")) {
      currentLyrics[idx] = { ...currentLyrics[idx], repeats: normalizeSectionRepeats(target.value) };
      scheduleLyricsSave();
      return;
    }
    if (target.classList.contains("lyrics-sec-start-measure")) {
      const v = target.value.trim();
      currentLyrics[idx] = { ...currentLyrics[idx], startMeasure: v ? Math.max(1, parseInt(v, 10) || 1) : undefined };
      scheduleLyricsSave();
      return;
    }
    if (target.classList.contains("lyrics-sec-measure-count")) {
      const v = target.value.trim();
      currentLyrics[idx] = { ...currentLyrics[idx], measureCount: v ? Math.max(1, parseInt(v, 10) || 4) : undefined };
      scheduleLyricsSave();
      return;
    }
  });

  // RESTORED field listeners from HEAD
  document.getElementById("input-song-bpm")?.addEventListener("input", (e: Event) => {
    if (bpmTimeout) clearTimeout(bpmTimeout);
    bpmTimeout = window.setTimeout(async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bpm: parseInt((e.target as HTMLInputElement).value, 10) || null }), credentials: "include" });
        showToast(t("toastBpmSaved"), "success", 1000);
      } catch {
        showToast(t("toastBpmSaveFail"), "error", 1400);
      }
    }, 1000);
  });
  document.getElementById("input-song-duration")?.addEventListener("input", (e: Event) => {
    if (durationTimeout) clearTimeout(durationTimeout);
    durationTimeout = window.setTimeout(async () => {
      const raw = parseInt((e.target as HTMLInputElement).value, 10);
      try {
        await fetchOk(`${API_SONGS}/${sid_param}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ duration_seconds: Number.isFinite(raw) ? Math.max(0, raw) : null }),
          credentials: "include"
        });
        showToast(t("toastDurationSaved"), "success", 1000);
      } catch {
        showToast(t("toastDurationSaveFail"), "error", 1400);
      }
    }, 1000);
  });
  ["input-song-key-center", "input-song-capo", "input-song-tuning", "input-song-keyboard-patch", "input-song-intro-count", "input-song-vocal-notes"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", () => {
      if (presetTimeout) clearTimeout(presetTimeout);
      presetStatus.saving();
      presetTimeout = window.setTimeout(async () => {
        const capoRaw = parseInt((document.getElementById("input-song-capo") as HTMLInputElement | null)?.value || "", 10);
        const introRaw = parseInt((document.getElementById("input-song-intro-count") as HTMLInputElement | null)?.value || "", 10);
        try {
          await fetchOk(`${API_SONGS}/${sid_param}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              key_center: (document.getElementById("input-song-key-center") as HTMLInputElement | null)?.value || null,
              capo_position: Number.isFinite(capoRaw) ? Math.max(0, Math.min(12, capoRaw)) : null,
              tuning: (document.getElementById("input-song-tuning") as HTMLInputElement | null)?.value || null,
              keyboard_patch: (document.getElementById("input-song-keyboard-patch") as HTMLInputElement | null)?.value || null,
              intro_count_in: Number.isFinite(introRaw) ? Math.max(0, Math.min(16, introRaw)) : null,
              vocal_notes: (document.getElementById("input-song-vocal-notes") as HTMLTextAreaElement | null)?.value || null
            }),
            credentials: "include"
          });
          presetStatus.saved();
        } catch {
          presetStatus.error();
        }
      }, 900);
    });
  });
  document.getElementById("select-registration-genre")?.addEventListener("change", scheduleRegistrationSave);
  document.getElementById("btn-add-registration-author")?.addEventListener("click", () => {
    const authorsEl = document.getElementById("song-registration-authors-list") as HTMLElement & { __addAuthor?: () => void };
    authorsEl?.__addAuthor?.();
  });
  document.getElementById("btn-download-registration-package")?.addEventListener("click", () => {
    const snap = currentSongSnapshot;
    if (!snap) {
      showToast(t("dashLoading"), "info", 1200);
      return;
    }
    if (isCoverSongType(snap.song_type)) return;
    openRegistrationPackageModal(snap, sid_param, showToast, saveRegistrationMeta);
  });

  ["select-song-type", "select-published"].forEach(id => document.getElementById(id)?.addEventListener("change", async () => {
    const songType = (document.getElementById("select-song-type") as HTMLSelectElement | null)?.value;
    syncProfileRegistrationUi(songType);
    await fetchOk(`${API_SONGS}/${sid_param}`, {
      method: "PATCH", 
      headers: { "Content-Type": "application/json" }, 
      body: JSON.stringify({ 
        song_type: (document.getElementById("select-song-type") as any).value, 
        published: (document.getElementById("select-published") as any).value === "1" 
      }), 
      credentials: "include" 
    }); 
    fetchSong(); 
  }));

  // CRITICAL: RESTORED upload listeners from HEAD
  document.getElementById("btn-upload-gallery")?.addEventListener("click", async () => {
    const uploadBtn = document.getElementById("btn-upload-gallery") as HTMLButtonElement | null;
    const f_input = (document.getElementById("input-gallery-file") as any).files[0] as File | undefined;
    if (!f_input) {
      showToast(t("toastPickImageFirst"), "info", 1200);
      return;
    }
    if (f_input.size > MAX_IMAGE_UPLOAD_BYTES) {
      showToast(t("toastImageTooBig6"), "error", 2000);
      return;
    }
    const type = String(f_input.type || "").toLowerCase();
    if (type && !type.startsWith("image/")) {
      showToast(t("toastInvalidImageFile"), "error", 2200);
      return;
    }
    if (uploadBtn) {
      uploadBtn.disabled = true;
      uploadBtn.textContent = t("btnUploading");
    }
    try {
      const formData = new FormData();
      formData.append("file", f_input, f_input.name || "upload.jpg");
      await fetchOk(`${API_SONGS}/${sid_param}/images`, {
        method: "POST",
        body: formData,
        credentials: "include"
      });
      fetchSong();
      showToast(t("toastImageAdded"), "success", 1200);
    } catch (err) {
      const msg = String(err);
      if (msg.includes("413")) showToast(t("toastImageTooBigServer"), "error", 2200);
      else if (msg.includes("400")) showToast(t("toastImageFormat400"), "error", 2200);
      else if (msg.includes("404")) showToast(t("toastSong404"), "error", 2200);
      else showToast(t("toastImageUploadFail"), "error", 1800);
    } finally {
      if (uploadBtn) {
        uploadBtn.disabled = false;
        uploadBtn.textContent = t("btnAddImage");
      }
    }
  });

  document.getElementById("btn-upload-recording")?.addEventListener("click", async () => {
    const uploadBtn = document.getElementById("btn-upload-recording") as HTMLButtonElement | null;
    const f_input = (document.getElementById("input-recording-file") as any).files[0] as File | undefined;
    const l = (document.getElementById("input-recording-label") as any).value;
    if (!f_input) {
      showToast(t("toastPickAudioFirst"), "info", 1400);
      return;
    }
    if (f_input.size > MAX_AUDIO_UPLOAD_BYTES) {
      showToast(t("toastAudioTooBig14"), "error", 2200);
      return;
    }
    const type = String(f_input.type || "").toLowerCase();
    if (type && !type.startsWith("audio/")) {
      showToast(t("toastInvalidAudioFile"), "error", 2200);
      return;
    }
    if (uploadBtn) {
      uploadBtn.disabled = true;
      uploadBtn.textContent = t("btnUploading");
    }
    const r = new FileReader();
    r.onload = async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}/recordings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: r.result, label: l || "Toma" }),
          credentials: "include"
        });
        fetchSong();
        showToast(t("toastAudioUploaded"), "success", 1300);
      } catch {
        showToast(t("toastAudioUploadFail"), "error", 1800);
      } finally {
        if (uploadBtn) {
          uploadBtn.disabled = false;
          uploadBtn.textContent = t("btnUploadAudio");
        }
      }
    };
    r.onerror = () => {
      if (uploadBtn) {
        uploadBtn.disabled = false;
        uploadBtn.textContent = t("btnUploadAudio");
      }
      showToast(t("toastAudioReadError"), "error", 1700);
    };
    r.readAsDataURL(f_input);
  });

  const driveParams = new URLSearchParams(window.location.search);
  const driveOutcome = driveParams.get("drive");
  if (driveOutcome === "connected") {
    showToast(t("songDriveConnectedToast"), "success", 2800);
  } else if (driveOutcome === "error") {
    showToast(t("songDriveErrorToast"), "error", 4200);
  }

  document.getElementById("btn-connect-drive")?.addEventListener("click", () => {
    window.location.href = `${API_GOOGLE_DRIVE_CONNECT}?song_id=${encodeURIComponent(sid_param)}`;
  });

  document.getElementById("btn-link-recording-drive")?.addEventListener("click", async () => {
    const raw = (document.getElementById("input-recording-drive-url") as HTMLInputElement | null)?.value.trim();
    if (!raw) return;
    const label = (document.getElementById("input-recording-label") as HTMLInputElement | null)?.value.trim();
    const recording_type = (document.getElementById("input-recording-type") as HTMLSelectElement | null)?.value || "reference";
    try {
      await fetchOk(API_GOOGLE_DRIVE_LINK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          song_id: Number(sid_param),
          url: raw,
          label: label || undefined,
          recording_type,
        }),
      });
      showToast(t("toastAudioUploaded"), "success", 1300);
      fetchSong();
    } catch {
      showToast(t("toastAudioUploadFail"), "error", 1800);
    }
  });
};
