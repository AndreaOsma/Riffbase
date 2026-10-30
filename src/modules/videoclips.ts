/**
 * Videoclips: upload / YouTube, optional title, link to song, setlist, or event.
 */

import { API_EVENTS, API_SETLISTS, API_SONGS, API_VIDEOCLIPS } from "../config";
import { t } from "../i18n";
import type { LocaleKey } from "../i18n/types";
import type { ShowToast } from "../types/api";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";
import { analyzeVideoUploadFile } from "../utils/video-file-insights";

export type VideoClipKind = "performance" | "venue" | "other" | "videoclip";
export type VideoClipLinkType = "none" | "song" | "setlist" | "event";
export type YoutubeAirStatus = "on_air" | "not_on_air";
type ContextFilter = "all" | VideoClipLinkType;
type AirFilter = "all" | YoutubeAirStatus;

type VideoClip = {
  id: number;
  title: string;
  display_title: string;
  url: string;
  source_type: "upload" | "youtube";
  clip_kind: VideoClipKind;
  youtube_air_status: YoutubeAirStatus;
  link_type: VideoClipLinkType;
  song_id: number | null;
  setlist_id: number | null;
  event_id: number | null;
  song_title?: string | null;
  setlist_title?: string | null;
  event_title?: string | null;
  event_date?: string | null;
  created_at: string;
  poster_url?: string | null;
  captured_at?: string | null;
  location_label?: string | null;
};

type SongOption = { id: number; title: string };
type SetlistOption = { id: number; title: string };
type EventOption = { id: number; title: string; event_date?: string };

const CLIP_KINDS: VideoClipKind[] = ["videoclip", "performance", "venue", "other"];

const CLIP_KIND_LABEL: Record<VideoClipKind, LocaleKey> = {
  videoclip: "videoclipsKindVideoclip",
  performance: "videoclipsKindPerformance",
  venue: "videoclipsKindVenue",
  other: "videoclipsKindOther",
};

const CLIP_KIND_HINT: Record<VideoClipKind, LocaleKey> = {
  videoclip: "videoclipsKindVideoclipHint",
  performance: "videoclipsKindPerformanceHint",
  venue: "videoclipsKindVenueHint",
  other: "videoclipsKindOtherHint",
};

const LINK_GROUP_ORDER: VideoClipLinkType[] = ["song", "event", "setlist", "none"];

function youtubeVideoId(raw: string): string | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  const m = text.match(/(?:embed\/|v=|\/)([A-Za-z0-9_-]{11})(?:[?&#]|$)/);
  return m?.[1] || null;
}

function youtubeEmbedFromUrl(raw: string): string | null {
  const id = youtubeVideoId(raw);
  return id ? `https://www.youtube.com/embed/${id}` : null;
}

function formatClipWhen(iso: string | null | undefined): string {
  const raw = String(iso || "").trim();
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function clipMetaMarkup(row: VideoClip): string {
  const when = formatClipWhen(row.captured_at);
  const where = String(row.location_label || "").trim();
  if (!when && !where) return "";
  const bits: string[] = [];
  if (when) bits.push(`<span><strong>${escapeHtml(t("videoclipsMetaWhen"))}:</strong> ${escapeHtml(when)}</span>`);
  if (where) bits.push(`<span><strong>${escapeHtml(t("videoclipsMetaWhere"))}:</strong> ${escapeHtml(where)}</span>`);
  return `<div class="videoclip-meta" style="display:flex; flex-wrap:wrap; gap:0.75rem; font-size:0.78rem; color:var(--muted); margin-bottom:0.55rem;">${bits.join("")}</div>`;
}

function clipPosterUrl(row: VideoClip): string {
  const stored = String(row.poster_url || "").trim();
  if (stored) return stored;
  if (row.source_type === "youtube") {
    const id = youtubeVideoId(row.url);
    if (id) return `https://img.youtube.com/vi/${id}/hqdefault.jpg`;
  }
  return "";
}

function renderClipPlayer(row: VideoClip): string {
  const heading = escapeHtml(clipHeading(row));
  const poster = clipPosterUrl(row);
  const ytEmbed = row.source_type === "youtube" ? youtubeEmbedFromUrl(row.url) : null;

  if (ytEmbed) {
    const thumb = poster
      ? `<img class="videoclip-poster" src="${escapeHtml(poster)}" alt="" loading="lazy" decoding="async" />`
      : "";
    return `
      <div class="videoclip-player videoclip-player--youtube">
        ${thumb}
        <iframe src="${escapeHtml(ytEmbed)}" title="${heading}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>
      </div>`;
  }

  const posterAttr = poster ? ` poster="${escapeHtml(poster)}"` : "";
  return `
    <div class="videoclip-player videoclip-player--upload">
      <video controls playsinline preload="metadata"${posterAttr}>
        <source src="${escapeHtml(row.url)}" />
      </video>
    </div>`;
}

function clipKindLabel(kind: string): string {
  const key = CLIP_KIND_LABEL[kind as VideoClipKind];
  return key ? t(key) : kind;
}

function clipHeading(row: VideoClip): string {
  const custom = String(row.display_title || row.title || "").trim();
  if (custom) return custom;
  return t("videoclipsUntitled");
}

function appendLinkFields(form: FormData, linkType: VideoClipLinkType, targetId: string): void {
  form.append("link_type", linkType);
  if (linkType === "song") form.append("song_id", targetId);
  else if (linkType === "setlist") form.append("setlist_id", targetId);
  else if (linkType === "event") form.append("event_id", targetId);
}

function linkPayload(linkType: VideoClipLinkType, targetId: string): Record<string, string | number> {
  const base: Record<string, string | number> = { link_type: linkType };
  if (linkType === "song") base.song_id = Number(targetId);
  else if (linkType === "setlist") base.setlist_id = Number(targetId);
  else if (linkType === "event") base.event_id = Number(targetId);
  return base;
}

function readLinkFromForm(): { linkType: VideoClipLinkType; targetId: string } {
  const linkType = ((document.getElementById("videoclip-link-type") as HTMLSelectElement | null)?.value ||
    "none") as VideoClipLinkType;
  const targetId = String(
    (document.getElementById("videoclip-link-target") as HTMLSelectElement | null)?.value || "",
  ).trim();
  return { linkType, targetId };
}

function validateLink(linkType: VideoClipLinkType, targetId: string): boolean {
  if (linkType === "none") return true;
  if (!targetId) return false;
  return true;
}

type ClipGroup = {
  linkType: VideoClipLinkType;
  key: string;
  heading: string;
  href: string | null;
  clips: VideoClip[];
};

function buildClipGroups(rows: VideoClip[]): ClipGroup[] {
  const map = new Map<string, ClipGroup>();

  for (const row of rows) {
    let linkType = row.link_type || "none";
    let key = "general";
    let heading = t("videoclipsGroupGeneral");
    let href: string | null = null;

    if (linkType === "song" && row.song_id) {
      key = `song-${row.song_id}`;
      heading = String(row.song_title || "").trim() || `#${row.song_id}`;
      href = `/?view=song&song=${row.song_id}`;
    } else if (linkType === "event" && row.event_id) {
      key = `event-${row.event_id}`;
      const date = String(row.event_date || "").trim();
      const title = String(row.event_title || "").trim() || `#${row.event_id}`;
      heading = date ? `${title} · ${date}` : title;
      href = `/?view=event&event=${row.event_id}`;
    } else if (linkType === "setlist" && row.setlist_id) {
      key = `setlist-${row.setlist_id}`;
      heading = String(row.setlist_title || "").trim() || `#${row.setlist_id}`;
      href = `/?view=setlists`;
    } else {
      linkType = "none";
      key = "general";
    }

    const existing = map.get(key);
    if (existing) {
      existing.clips.push(row);
    } else {
      map.set(key, { linkType, key, heading, href, clips: [row] });
    }
  }

  const groups = [...map.values()];
  groups.sort((a, b) => {
    const ai = LINK_GROUP_ORDER.indexOf(a.linkType);
    const bi = LINK_GROUP_ORDER.indexOf(b.linkType);
    if (ai !== bi) return ai - bi;
    return a.heading.localeCompare(b.heading, undefined, { sensitivity: "base" });
  });
  for (const g of groups) {
    g.clips.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }
  return groups;
}

function airStatusLabel(air: string): string {
  return air === "on_air" ? t("videoclipsBadgeOnAir") : t("videoclipsBadgeNotOnAir");
}

function readAirStatus(): YoutubeAirStatus {
  const raw =
    (document.getElementById("videoclip-air-status") as HTMLSelectElement | null)?.value || "not_on_air";
  return raw === "on_air" ? "on_air" : "not_on_air";
}

function renderClipCard(row: VideoClip): string {
  const kind = row.clip_kind || "performance";
  const air = row.youtube_air_status === "on_air" ? "on_air" : "not_on_air";
  return `
    <article class="panel videoclip-card" style="padding:0.85rem;">
      <div style="display:flex; justify-content:space-between; gap:0.6rem; align-items:center; margin-bottom:0.5rem; flex-wrap:wrap;">
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap; min-width:0;">
          <strong style="min-width:0;">${escapeHtml(clipHeading(row))}</strong>
          <span class="badge" style="font-size:0.7rem;">${escapeHtml(clipKindLabel(kind))}</span>
          <span class="badge" style="font-size:0.7rem;${air === "on_air" ? "" : "border-style:dashed;opacity:0.92;"}">${escapeHtml(airStatusLabel(air))}</span>
        </div>
        <button class="btn btn-ghost btn-compact videoclip-del" data-id="${row.id}" type="button">${t("songsDeleteBtn")}</button>
      </div>
      ${clipMetaMarkup(row)}
      ${renderClipPlayer(row)}
    </article>`;
}

type PendingUploadInsights = {
  posterDataUrl: string | null;
  capturedAt: string | null;
  locationLabel: string | null;
};

export const renderVideoclips = async (container: HTMLElement, showToast: ShowToast) => {
  let pendingUploadInsights: PendingUploadInsights | null = null;
  let activeKindFilter: VideoClipKind | "all" = "all";
  let activeContextFilter: ContextFilter = "all";
  let activeAirFilter: AirFilter = "all";

  let songs: SongOption[] = [];
  let setlists: SetlistOption[] = [];
  let events: EventOption[] = [];

  container.innerHTML = `
    <div class="page-header"><h1>${t("videoclipsTitle")}</h1></div>
    <section class="panel">
      <div id="videoclips-context-filters" style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-bottom:0.5rem;"></div>
      <div id="videoclips-air-filters" style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-bottom:0.5rem;"></div>
      <div id="videoclips-filters" style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-bottom:1rem;"></div>

      <div class="videoclips-add panel" style="padding:0.9rem; margin-bottom:1rem; border-color:var(--border);">
        <div style="display:grid; gap:0.75rem;">
          <div style="display:flex; gap:0.6rem; flex-wrap:wrap; align-items:end;">
            <label class="stack" style="gap:0.25rem; min-width:160px;">
              <span style="font-size:0.78rem; color:var(--muted);">${t("videoclipsLinkLabel")}</span>
              <select id="videoclip-link-type">
                <option value="none">${escapeHtml(t("videoclipsLinkNone"))}</option>
                <option value="song">${escapeHtml(t("videoclipsLinkSong"))}</option>
                <option value="event">${escapeHtml(t("videoclipsLinkEvent"))}</option>
                <option value="setlist">${escapeHtml(t("videoclipsLinkSetlist"))}</option>
              </select>
            </label>
            <label class="stack" style="gap:0.25rem; min-width:200px; flex:1;">
              <span style="font-size:0.78rem; color:var(--muted);" id="videoclip-link-target-label">&nbsp;</span>
              <select id="videoclip-link-target" disabled style="display:none;"></select>
            </label>
            <label class="stack" style="gap:0.25rem; min-width:160px;">
              <span style="font-size:0.78rem; color:var(--muted);">${t("videoclipsKindLabel")}</span>
              <select id="videoclip-kind">
                ${CLIP_KINDS.map(
                  (k) =>
                    `<option value="${k}">${escapeHtml(t(CLIP_KIND_LABEL[k]))}</option>`,
                ).join("")}
              </select>
            </label>
            <label class="stack" style="gap:0.25rem; min-width:160px;">
              <span style="font-size:0.78rem; color:var(--muted);">${t("videoclipsAirLabel")}</span>
              <select id="videoclip-air-status">
                <option value="on_air">${escapeHtml(t("videoclipsAirOnAir"))}</option>
                <option value="not_on_air" selected>${escapeHtml(t("videoclipsAirNotOnAir"))}</option>
              </select>
            </label>
            <label class="stack" style="gap:0.25rem; min-width:200px; flex:1;">
              <span style="font-size:0.78rem; color:var(--muted);">${t("videoclipsTitleOptionalPh")}</span>
              <input id="videoclip-title" type="text" placeholder="${escapeHtml(t("videoclipsTitleOptionalPh"))}" />
            </label>
          </div>
          <p id="videoclip-kind-hint" style="font-size:0.78rem; color:var(--muted); margin:0;"></p>
          <p id="videoclip-air-hint" style="font-size:0.78rem; color:var(--muted); margin:0 0 0.5rem;"></p>
          <div id="videoclip-upload-row" style="display:flex; gap:0.6rem; flex-wrap:wrap; align-items:center;">
            <input id="videoclip-file" type="file" accept="video/*" aria-label="${t("videoclipsFileLabel")}" />
            <button id="videoclip-upload-btn" class="btn btn-primary" type="button">${t("videoclipsUploadBtn")}</button>
          </div>
          <div id="videoclip-file-preview" class="videoclip-file-preview" hidden></div>
          <div id="videoclip-youtube-row" style="display:none; gap:0.6rem; flex-wrap:wrap;">
            <input id="videoclip-youtube-url" type="url" placeholder="${t("videoclipsYoutubePh")}" style="min-width:280px; flex:1;" />
            <button id="videoclip-youtube-btn" class="btn btn-primary" type="button">${t("videoclipsYoutubeBtn")}</button>
          </div>
        </div>
      </div>

      <div id="videoclips-list" class="stack" style="gap:1rem;">${t("dashLoading")}</div>
    </section>
  `;

  const listEl = document.getElementById("videoclips-list") as HTMLElement | null;
  const kindFiltersEl = document.getElementById("videoclips-filters") as HTMLElement | null;
  const airFiltersEl = document.getElementById("videoclips-air-filters") as HTMLElement | null;
  const contextFiltersEl = document.getElementById("videoclips-context-filters") as HTMLElement | null;
  const kindSelect = document.getElementById("videoclip-kind") as HTMLSelectElement | null;
  const kindHint = document.getElementById("videoclip-kind-hint") as HTMLElement | null;
  const airSelect = document.getElementById("videoclip-air-status") as HTMLSelectElement | null;
  const airHint = document.getElementById("videoclip-air-hint") as HTMLElement | null;
  const uploadRow = document.getElementById("videoclip-upload-row") as HTMLElement | null;
  const youtubeRow = document.getElementById("videoclip-youtube-row") as HTMLElement | null;
  const linkTypeSelect = document.getElementById("videoclip-link-type") as HTMLSelectElement | null;
  const linkTargetSelect = document.getElementById("videoclip-link-target") as HTMLSelectElement | null;
  const linkTargetLabel = document.getElementById("videoclip-link-target-label") as HTMLElement | null;

  const updateKindHint = () => {
    const kind = (kindSelect?.value || "performance") as VideoClipKind;
    if (kindHint) kindHint.textContent = t(CLIP_KIND_HINT[kind] || CLIP_KIND_HINT.performance);
  };

  const syncLinkTargetUi = () => {
    const linkType = (linkTypeSelect?.value || "none") as VideoClipLinkType;
    if (!linkTargetSelect || !linkTargetLabel) return;
    if (linkType === "none") {
      linkTargetSelect.style.display = "none";
      linkTargetSelect.disabled = true;
      linkTargetLabel.textContent = "\u00a0";
      linkTargetSelect.innerHTML = "";
      return;
    }
    linkTargetSelect.style.display = "";
    linkTargetSelect.disabled = false;
    let options: Array<{ id: number; label: string }> = [];
    let placeholder = "";
    if (linkType === "song") {
      placeholder = t("videoclipsLinkPickSong");
      options = songs.map((s) => ({ id: s.id, label: s.title }));
      linkTargetLabel.textContent = t("videoclipsLinkSong");
    } else if (linkType === "event") {
      placeholder = t("videoclipsLinkPickEvent");
      options = events.map((e) => {
        const date = String(e.event_date || "").trim();
        const title = String(e.title || "").trim();
        return { id: e.id, label: date ? `${title} · ${date}` : title };
      });
      linkTargetLabel.textContent = t("videoclipsLinkEvent");
    } else {
      placeholder = t("videoclipsLinkPickSetlist");
      options = setlists.map((s) => ({ id: s.id, label: s.title }));
      linkTargetLabel.textContent = t("videoclipsLinkSetlist");
    }
    linkTargetSelect.innerHTML =
      `<option value="">${escapeHtml(placeholder)}</option>` +
      options
        .map((o) => `<option value="${o.id}">${escapeHtml(o.label)}</option>`)
        .join("");
  };
  linkTypeSelect?.addEventListener("change", syncLinkTargetUi);

  const syncAirFormUi = () => {
    const air = readAirStatus();
    if (airHint) {
      airHint.textContent =
        air === "on_air" ? t("videoclipsAirOnAirHint") : t("videoclipsAirNotOnAirHint");
    }
    if (uploadRow) uploadRow.style.display = air === "not_on_air" ? "flex" : "none";
    if (youtubeRow) youtubeRow.style.display = air === "on_air" ? "flex" : "none";
    if (kindSelect?.value === "videoclip" && linkTypeSelect?.value === "none") {
      linkTypeSelect.value = "song";
      syncLinkTargetUi();
    }
  };

  kindSelect?.addEventListener("change", () => {
    updateKindHint();
    syncAirFormUi();
  });
  airSelect?.addEventListener("change", syncAirFormUi);
  updateKindHint();

  try {
    const [songRows, setlistRows, eventRows] = await Promise.all([
      fetchJson<SongOption[]>(API_SONGS, { credentials: "include" }),
      fetchJson<SetlistOption[]>(API_SETLISTS, { credentials: "include" }),
      fetchJson<EventOption[]>(API_EVENTS, { credentials: "include" }),
    ]);
    songs = songRows
      .map((s) => ({ id: Number(s.id), title: String(s.title || "").trim() }))
      .filter((s) => s.id > 0 && s.title)
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
    setlists = setlistRows
      .map((s) => ({ id: Number(s.id), title: String(s.title || "").trim() }))
      .filter((s) => s.id > 0 && s.title)
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
    events = eventRows
      .map((e) => ({
        id: Number(e.id),
        title: String(e.title || "").trim(),
        event_date: String(e.event_date || "").trim(),
      }))
      .filter((e) => e.id > 0 && e.title)
      .sort((a, b) => {
        const left = `${a.event_date} ${a.title}`;
        const right = `${b.event_date} ${b.title}`;
        return left.localeCompare(right);
      });
  } catch {
    showToast(t("videoclipsLoadFail"), "error", 2800);
  }
  syncLinkTargetUi();
  syncAirFormUi();

  const renderContextFilters = () => {
    if (!contextFiltersEl) return;
    const chips: Array<{ id: ContextFilter; label: string }> = [
      { id: "all", label: t("videoclipsFilterAll") },
      { id: "song", label: t("videoclipsFilterSongs") },
      { id: "event", label: t("videoclipsFilterEvents") },
      { id: "setlist", label: t("videoclipsFilterSetlists") },
      { id: "none", label: t("videoclipsFilterGeneral") },
    ];
    contextFiltersEl.innerHTML = chips
      .map(
        (chip) =>
          `<button type="button" class="btn btn-ghost btn-compact videoclip-ctx-filter${activeContextFilter === chip.id ? " btn-primary" : ""}" data-ctx="${chip.id}">${escapeHtml(chip.label)}</button>`,
      )
      .join("");
    contextFiltersEl.querySelectorAll(".videoclip-ctx-filter").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeContextFilter = (btn as HTMLElement).dataset.ctx as ContextFilter;
        renderContextFilters();
        void renderList();
      });
    });
  };

  const renderAirFilters = () => {
    if (!airFiltersEl) return;
    const chips: Array<{ id: AirFilter; label: string }> = [
      { id: "all", label: t("videoclipsFilterAll") },
      { id: "on_air", label: t("videoclipsFilterOnAir") },
      { id: "not_on_air", label: t("videoclipsFilterNotOnAir") },
    ];
    airFiltersEl.innerHTML = chips
      .map(
        (chip) =>
          `<button type="button" class="btn btn-ghost btn-compact videoclip-air-filter${activeAirFilter === chip.id ? " btn-primary" : ""}" data-air="${chip.id}">${escapeHtml(chip.label)}</button>`,
      )
      .join("");
    airFiltersEl.querySelectorAll(".videoclip-air-filter").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeAirFilter = (btn as HTMLElement).dataset.air as AirFilter;
        renderAirFilters();
        void renderList();
      });
    });
  };

  const renderKindFilters = () => {
    if (!kindFiltersEl) return;
    const chips: Array<{ id: VideoClipKind | "all"; label: string }> = [
      { id: "all", label: t("videoclipsFilterAll") },
      ...CLIP_KINDS.map((k) => ({ id: k, label: t(CLIP_KIND_LABEL[k]) })),
    ];
    kindFiltersEl.innerHTML = chips
      .map(
        (chip) =>
          `<button type="button" class="btn btn-ghost btn-compact videoclip-kind-filter${activeKindFilter === chip.id ? " btn-primary" : ""}" data-kind="${chip.id}">${escapeHtml(chip.label)}</button>`,
      )
      .join("");
    kindFiltersEl.querySelectorAll(".videoclip-kind-filter").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeKindFilter = (btn as HTMLElement).dataset.kind as VideoClipKind | "all";
        renderKindFilters();
        void renderList();
      });
    });
  };

  const renderList = async () => {
    if (!listEl) return;
    listEl.innerHTML = `<span style="color:var(--muted);">${t("dashLoading")}</span>`;
    const params = new URLSearchParams();
    if (activeKindFilter !== "all") params.set("kind", activeKindFilter);
    if (activeContextFilter !== "all") params.set("link", activeContextFilter);
    if (activeAirFilter !== "all") params.set("air", activeAirFilter);
    const qs = params.toString() ? `?${params}` : "";
    let rows: VideoClip[] = [];
    try {
      rows = await fetchJson<VideoClip[]>(`${API_VIDEOCLIPS}${qs}`, { credentials: "include" });
    } catch {
      listEl.innerHTML = `<p style="margin:0; color:var(--muted);">${t("videoclipsLoadFail")}</p>`;
      return;
    }
    if (!rows.length) {
      listEl.innerHTML = `<p style="margin:0; color:var(--muted);">${t("videoclipsEmpty")}</p>`;
      return;
    }

    const groups = buildClipGroups(rows);
    const sectionTitle: Record<VideoClipLinkType, string> = {
      song: t("videoclipsGroupSongs"),
      event: t("videoclipsGroupEvents"),
      setlist: t("videoclipsGroupSetlists"),
      none: t("videoclipsGroupGeneral"),
    };

    let lastSection: VideoClipLinkType | null = null;
    const parts: string[] = [];
    for (const group of groups) {
      if (activeContextFilter === "all" && group.linkType !== lastSection) {
        lastSection = group.linkType;
        parts.push(
          `<h2 class="videoclips-section-title" style="font-size:0.95rem; margin:0.5rem 0 0; color:var(--muted); text-transform:uppercase; letter-spacing:0.04em;">${escapeHtml(sectionTitle[group.linkType])}</h2>`,
        );
      }
      const headingInner = group.href
        ? `<a href="${escapeHtml(group.href)}" style="color:inherit;">${escapeHtml(group.heading)}</a>`
        : escapeHtml(group.heading);
      parts.push(`
        <section class="videoclips-group stack" style="gap:0.65rem;">
          <h3 style="margin:0; font-size:1.05rem;">${headingInner}</h3>
          <div class="stack" style="gap:0.75rem;">${group.clips.map(renderClipCard).join("")}</div>
        </section>`);
    }
    listEl.innerHTML = parts.join("");

    listEl.querySelectorAll(".videoclip-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number.parseInt((btn as HTMLElement).getAttribute("data-id") || "", 10);
        if (!id) return;
        await fetchOk(`${API_VIDEOCLIPS}/${id}`, { method: "DELETE", credentials: "include" });
        showToast(t("videoclipsDeleted"), "success", 1200);
        await renderList();
      });
    });
  };

  const selectedClipKind = (): VideoClipKind =>
    (kindSelect?.value || "performance") as VideoClipKind;

  const optionalTitle = (): string => String((document.getElementById("videoclip-title") as HTMLInputElement | null)?.value || "").trim();

  const filePreviewEl = document.getElementById("videoclip-file-preview") as HTMLElement | null;
  const fileInputEl = document.getElementById("videoclip-file") as HTMLInputElement | null;
  let previewObjectUrl: string | null = null;

  fileInputEl?.addEventListener("change", async () => {
    pendingUploadInsights = null;
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }
    const file = fileInputEl.files?.[0];
    if (!file || !filePreviewEl) {
      if (filePreviewEl) {
        filePreviewEl.hidden = true;
        filePreviewEl.innerHTML = "";
      }
      return;
    }
    filePreviewEl.hidden = false;
    filePreviewEl.innerHTML = `<p style="margin:0; font-size:0.82rem; color:var(--muted);">${escapeHtml(t("videoclipsPreviewReading"))}</p>`;
    try {
      const insights = await analyzeVideoUploadFile(file);
      pendingUploadInsights = {
        posterDataUrl: insights.posterDataUrl,
        capturedAt: insights.capturedAt,
        locationLabel: insights.locationLabel,
      };
      const when = formatClipWhen(insights.capturedAt);
      const where = String(insights.locationLabel || "").trim();
      const metaBits: string[] = [];
      if (when) metaBits.push(`<span><strong>${escapeHtml(t("videoclipsMetaWhen"))}:</strong> ${escapeHtml(when)}</span>`);
      if (where) metaBits.push(`<span><strong>${escapeHtml(t("videoclipsMetaWhere"))}:</strong> ${escapeHtml(where)}</span>`);
      const metaHtml = metaBits.length
        ? `<div style="display:flex; flex-wrap:wrap; gap:0.75rem; font-size:0.78rem; color:var(--muted); margin-top:0.5rem;">${metaBits.join("")}<span style="opacity:0.85;">(${escapeHtml(t("videoclipsMetaFromFile"))})</span></div>`
        : `<p style="margin:0.5rem 0 0; font-size:0.78rem; color:var(--muted);">${escapeHtml(t("videoclipsPreviewNoMeta"))}</p>`;
      previewObjectUrl = URL.createObjectURL(file);
      const posterHtml = `<div class="videoclip-player videoclip-player--upload" style="margin-top:0.65rem;"><video playsinline muted preload="metadata"${insights.posterDataUrl ? ` poster="${escapeHtml(insights.posterDataUrl)}"` : ""}><source src="${escapeHtml(previewObjectUrl)}" /></video></div>`;
      filePreviewEl.innerHTML = `${metaHtml}${posterHtml}`;
    } catch {
      filePreviewEl.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${escapeHtml(t("videoclipsPreviewNoMeta"))}</p>`;
    }
  });

  document.getElementById("videoclip-upload-btn")?.addEventListener("click", async () => {
    if (readAirStatus() === "on_air") {
      showToast(t("videoclipsAirOnAirHint"), "info", 2200);
      return;
    }
    const fileInput = document.getElementById("videoclip-file") as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) {
      showToast(t("videoclipsPickFile"), "info", 1400);
      return;
    }
    const { linkType, targetId } = readLinkFromForm();
    if (!validateLink(linkType, targetId)) {
      showToast(t("videoclipsLinkTargetRequired"), "info", 2000);
      return;
    }
    const formData = new FormData();
    formData.append("file", file, file.name || "video.mp4");
    formData.append("title", optionalTitle());
    formData.append("source_type", "upload");
    formData.append("clip_kind", selectedClipKind());
    formData.append("youtube_air_status", "not_on_air");
    appendLinkFields(formData, linkType, targetId);
    if (pendingUploadInsights?.posterDataUrl) {
      formData.append("poster_url", pendingUploadInsights.posterDataUrl);
    }
    if (pendingUploadInsights?.capturedAt) {
      formData.append("captured_at", pendingUploadInsights.capturedAt);
    }
    if (pendingUploadInsights?.locationLabel) {
      formData.append("location_label", pendingUploadInsights.locationLabel);
    }
    await fetchOk(API_VIDEOCLIPS, { method: "POST", body: formData, credentials: "include" });
    if (fileInput) fileInput.value = "";
    pendingUploadInsights = null;
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }
    if (filePreviewEl) {
      filePreviewEl.hidden = true;
      filePreviewEl.innerHTML = "";
    }
    showToast(t("videoclipsUploaded"), "success", 1400);
    if (linkType !== "none") activeContextFilter = linkType;
    renderContextFilters();
    renderKindFilters();
    await renderList();
  });

  document.getElementById("videoclip-youtube-btn")?.addEventListener("click", async () => {
    const ytInput = document.getElementById("videoclip-youtube-url") as HTMLInputElement | null;
    const url = String(ytInput?.value || "").trim();
    if (!url) {
      showToast(t("videoclipsYoutubeMissing"), "info", 1400);
      return;
    }
    const { linkType, targetId } = readLinkFromForm();
    if (!validateLink(linkType, targetId)) {
      showToast(t("videoclipsLinkTargetRequired"), "info", 2000);
      return;
    }
    await fetchOk(API_VIDEOCLIPS, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: optionalTitle(),
        url,
        source_type: "youtube",
        clip_kind: selectedClipKind(),
        youtube_air_status: "on_air",
        ...linkPayload(linkType, targetId),
      }),
      credentials: "include",
    });
    if (ytInput) ytInput.value = "";
    showToast(t("videoclipsYoutubeLinked"), "success", 1400);
    if (linkType !== "none") activeContextFilter = linkType;
    renderContextFilters();
    renderKindFilters();
    await renderList();
  });

  renderContextFilters();
  renderAirFilters();
  renderKindFilters();
  await renderList();
};
