/**
 * Song catalog: expandable lyrics, embedded score/tab previews, and new song.
 */

import { listResultsCount, t } from "../../i18n";
import { API_MEMBERS, API_SONGS, APP_RUNTIME } from "../../config";
import { buildTabFromXml } from "../../musicxml/tabs";
import { OsmdAdapter } from "../../osmd/OsmdAdapter";
import { fetchJson, fetchOk } from "../../utils/http";
import { escapeHtml } from "../../utils/sanitize";
import { bindListShortcuts } from "../../utils/ui";
import { listArrangementTracks, listSongArrangements } from "../../services/arrangements";
import { API_RECORDINGS } from "./constants";
import { formatLyrics, getBestAudioUrl, renderTabPreviewGrid } from "./helpers";

/**
 * Song catalog list view (grid/cards, expanders, new song flow).
 */
export const renderSongsList = (container: HTMLElement, showToast: Function, playGlobalAudio: Function, hideScoresModule = false) => {
  let songsCache: any[] = [];
  let memberInstruments: string[] = [];
  let memberInstrumentsReady = false;
  let onlyMine = false;
  const songMatchCache = new Map<number, boolean>();
  const licensingEnabled = APP_RUNTIME === "saas";
  container.innerHTML = `
    <div class="page-header">
      <h1>${t("menuSongs")}</h1>
      <div class="page-actions">
        ${licensingEnabled ? `<button class="btn btn-ghost btn-compact" id="btn-export-licensing">${t("btnExportLicenses")}</button>` : ""}
        <button class="btn btn-ghost btn-compact" id="btn-toggle-all-lyrics">${t("songsExpandLyrics")}</button>
        ${hideScoresModule ? "" : `<button class="btn btn-ghost btn-compact" id="btn-toggle-all-scores">${t("songsExpandScores")}</button>`}
        ${hideScoresModule ? "" : `<button class="btn btn-ghost btn-compact" id="btn-toggle-all-tabs">${t("songsExpandTabs")}</button>`}
        <button class="btn btn-primary" id="btn-show-new-song">${t("songsBtnNew")}</button>
      </div>
    </div>
    <p class="page-subtitle">${t("songsPageSubtitle")}</p>
    <div class="list-toolbar">
      <input id="songs-search" type="search" placeholder="${t("songsSearchPh")}" />
      <label style="display:flex; align-items:center; gap:0.45rem; font-size:0.78rem; color:var(--muted);">
        <input type="checkbox" id="songs-filter-my-instruments" />
        Mis instrumentos
      </label>
      <span id="songs-count" class="list-count"></span>
    </div>
    <div id="new-song-panel" class="panel" style="display:none; border-color:var(--accent); margin-bottom:2rem;">
      <h2>${t("songsNewTitle")}</h2>
      <input type="text" id="new-song-title" placeholder="${t("songsNewTitlePh")}" style="width:100%; background:rgba(0,0,0,0.3); border:1px solid var(--border); color:white; padding:0.6rem; border-radius:8px; margin-bottom:1rem;" />
      <p id="new-song-error" style="display:none; margin:0 0 0.8rem; font-size:0.78rem; color:#ff9f9f;">${t("requiredTitle")}</p>
      <div style="display:flex; justify-content:flex-end; gap:0.5rem;">
         <button class="btn btn-ghost" id="btn-cancel-new-song">${t("sessionsCancel")}</button>
         <button class="btn btn-primary" id="btn-create-song-submit">${t("sessionsCreate")}</button>
      </div>
    </div>
    <div id="songs-list" class="stack" style="gap:1rem;">${t("dashLoading")}</div>
  `;
  bindListShortcuts({ searchInputId: "songs-search", createButtonId: "btn-show-new-song" });

  const readCurrentIdentity = (): { email: string; name: string } => {
    try {
      const match = document.cookie.match(/(?:^|; )CF_Authorization=([^;]*)/);
      if (!match) return { email: "", name: "" };
      const token = decodeURIComponent(match[1]);
      const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      return {
        email: String(payload?.email || "").trim().toLowerCase(),
        name: String(payload?.name || "").trim().toLowerCase(),
      };
    } catch {
      return { email: "", name: "" };
    }
  };

  const ensureMemberInstruments = async (): Promise<string[]> => {
    if (memberInstrumentsReady) return memberInstruments;
    memberInstrumentsReady = true;
    const me = readCurrentIdentity();
    if (!me.email && !me.name) return memberInstruments;
    try {
      const members = await fetchJson<Array<{ email?: string; name?: string; active?: number; instruments?: string[]; instrument?: string }>>(
        API_MEMBERS,
        { credentials: "same-origin" },
      );
      const row = (members || []).find((m) => {
        if (Number(m?.active || 1) === 0) return false;
        const email = String(m?.email || "").trim().toLowerCase();
        const name = String(m?.name || "").trim().toLowerCase();
        return (me.email && email === me.email) || (me.name && name && name === me.name);
      });
      const merged = [...(Array.isArray(row?.instruments) ? row?.instruments : []), String(row?.instrument || "")];
      memberInstruments = merged
        .map((v) => String(v || "").trim().toLowerCase())
        .filter((v, idx, arr) => v && arr.indexOf(v) === idx);
      return memberInstruments;
    } catch {
      return memberInstruments;
    }
  };

  const songMatchesMyInstruments = async (songId: number): Promise<boolean> => {
    if (!Number.isFinite(songId) || songId <= 0) return false;
    if (songMatchCache.has(songId)) return Boolean(songMatchCache.get(songId));
    const mine = await ensureMemberInstruments();
    if (!mine.length) {
      songMatchCache.set(songId, false);
      return false;
    }
    try {
      const arrangements = await listSongArrangements(String(songId));
      const arrangement = arrangements.find((a) => Number(a.is_default) === 1) || arrangements[0];
      if (!arrangement) {
        songMatchCache.set(songId, false);
        return false;
      }
      const tracks = await listArrangementTracks(arrangement.id);
      const ok = tracks.some((tr) => mine.includes(String(tr.instrument || "").trim().toLowerCase()));
      songMatchCache.set(songId, ok);
      return ok;
    } catch {
      songMatchCache.set(songId, false);
      return false;
    }
  };

  const renderSongs = async (songs: any[]) => {
    const listCont = document.getElementById("songs-list");
    const count = document.getElementById("songs-count");
    const searchInput = document.getElementById("songs-search") as HTMLInputElement | null;
    if (!listCont) return;
    if (!songs || songs.length === 0) {
      if (count) count.textContent = listResultsCount(0);
      listCont.innerHTML = `
        <div class="empty-state">
          <strong>${t("songsEmptyTitle")}</strong>
          ${t("songsEmptyBody")}
        </div>
      `;
      return;
    }
    const query = (searchInput?.value || "").trim().toLowerCase();
    let filteredSongs = songs.filter((s: any) => String(s.title || "").toLowerCase().includes(query));
    if (onlyMine) {
      const keepMask = await Promise.all(filteredSongs.map((s: any) => songMatchesMyInstruments(Number(s.id))));
      filteredSongs = filteredSongs.filter((_, idx) => keepMask[idx]);
    }
    if (count) count.textContent = listResultsCount(filteredSongs.length);
    if (!filteredSongs.length) {
      listCont.innerHTML = `
        <div class="empty-state">
          <strong>${t("listNoResults")}</strong>
          ${t("songsNoMatchBody")}
        </div>
      `;
      return;
    }

    listCont.innerHTML = filteredSongs.map((s: any) => {
        const audioUrl = getBestAudioUrl(s);
        const safeImage = escapeHtml(s.primary_image || s.album_cover || "");
        const hasImage = Boolean((s.primary_image || s.album_cover || "").trim());
        const safeTitle = escapeHtml(s.title || "");
        const safeType = escapeHtml(s.song_type || "Original");
        const safeLyrics = formatLyrics(s.lyrics || "");
        return `
        <div class="panel song-card-row" data-id="${s.id}" style="display:flex; flex-direction:column; gap:1rem; cursor:pointer;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1rem;">
            <div style="display:flex; align-items:center; gap:1rem;">
              ${hasImage
                ? `<img src="${safeImage}" class="zoomable" style="width:50px; height:50px; border-radius:8px; object-fit:cover; background:rgba(255,255,255,0.05); cursor:zoom-in;" />`
                : `<div aria-label="${t("songsNoCoverAria")}" title="${t("songsNoCoverAria")}" style="width:50px; height:50px; border-radius:8px; display:flex; align-items:center; justify-content:center; background:rgba(255,255,255,0.05); font-size:1.25rem;">🎵</div>`
              }
              <div>
                <strong>${safeTitle}</strong>
                <div style="font-size:0.65rem; color:var(--muted); text-transform:uppercase; margin-top:0.2rem;">
                  <span class="status-dot" style="background:${s.published ? '#2ecc71' : '#e74c3c'};"></span> 
                  ${safeType} ${s.lyrics_finalized ? '· FINAL' : ''}
                </div>
              </div>
            </div>
            <div style="display:flex; gap:0.5rem; align-items:center;">
              ${audioUrl ? `<button class="btn btn-primary btn-compact play-btn" data-url="${escapeHtml(audioUrl)}" data-title="${safeTitle}">▶</button>` : ""}
              <button class="btn btn-ghost btn-compact btn-toggle-lyrics" data-id="${s.id}">${t("songsLyricsBtn")}</button>
              <a class="btn btn-ghost btn-compact" href="/?view=song&song=${s.id}">${t("songsCardProfile")}</a>
              ${hideScoresModule ? "" : `<button class="btn btn-primary btn-compact btn-toggle-score" data-id="${s.id}">${t("songsScoreBtn")}</button>`}
              ${hideScoresModule ? "" : `<button class="btn btn-ghost btn-compact btn-toggle-tab" data-id="${s.id}">${t("songsTabBtn")}</button>`}
            </div>
          </div>
          <div id="lyrics-fold-${s.id}" style="display:none; padding-top:1rem; border-top:1px solid var(--border);"><div style="white-space:pre-wrap; font-size:0.85rem; color:var(--muted);">${safeLyrics}</div></div>
          ${hideScoresModule ? "" : `<div id="score-fold-${s.id}" style="display:none; padding-top:1rem; border-top:1px solid var(--border);"></div>`}
          ${hideScoresModule ? "" : `<div id="tab-fold-${s.id}" style="display:none; padding-top:1rem; border-top:1px solid var(--border);"></div>`}
        </div>`;
      }).join("");

    document.querySelectorAll(".play-btn").forEach(b => b.addEventListener("click", () => {
        const url = (b as HTMLElement).dataset.url;
        const title = (b as HTMLElement).dataset.title;
        playGlobalAudio(url, title);
    }));
    document.querySelectorAll(".song-card-row").forEach((row) => row.addEventListener("click", (ev) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest("button, a, input, select, textarea, label")) return;
      const id = (row as HTMLElement).dataset.id;
      if (!id) return;
      location.href = `/?view=song&song=${id}`;
    }));

    document.querySelectorAll(".zoomable").forEach(img => img.addEventListener("click", () => {
        const ov = document.createElement("div"); ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.9);z-index:9999;display:flex;align-items:center;justify-content:center;cursor:zoom-out;";
        ov.innerHTML = `<img src="${(img as any).src}" style="max-width:95vw;max-height:95vh;object-fit:contain;"/>`;
        document.body.appendChild(ov); ov.onclick = () => ov.remove();
    }));

    document.querySelectorAll(".btn-toggle-lyrics").forEach(b => b.addEventListener("click", () => {
        const id = (b as HTMLElement).dataset.id;
        const f = document.getElementById(`lyrics-fold-${id}`);
        if (f) {
          const h = f.style.display === "none";
          f.style.display = h ? "block" : "none";
          b.textContent = h ? t("songsHide") : t("songsLyricsBtn");
        }
    }));
    if (!hideScoresModule) document.querySelectorAll(".btn-toggle-score").forEach(b => b.addEventListener("click", async () => {
      const id = Number((b as HTMLElement).dataset.id || "0");
      const f = document.getElementById(`score-fold-${id}`) as HTMLElement | null;
      if (!f || !Number.isFinite(id) || id <= 0) return;
      const opening = f.style.display === "none";
      f.style.display = opening ? "block" : "none";
      b.textContent = opening ? t("songsHide") : t("songsScoreBtn");
      if (!opening || f.dataset.loaded === "1") return;
      f.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsScoreLoading")}</p>`;
      try {
        const [songDetail, scoreRes] = await Promise.all([
          fetchJson<any>(`${API_SONGS}/${id}`, { credentials: "same-origin" }),
          fetch(`${API_SONGS}/${id}/musicxml`, { credentials: "same-origin" })
        ]);
        const hasScore = scoreRes.status !== 204 && scoreRes.ok;
        const scoreXml = hasScore ? await scoreRes.text() : "";
        const keyCenter = escapeHtml(String(songDetail?.key_center || "-"));
        const bpm = songDetail?.bpm ?? "-";
        f.innerHTML = `
          <div class="stack" style="gap:0.55rem;">
            <div style="font-size:0.75rem; color:var(--muted); display:flex; gap:0.6rem; flex-wrap:wrap;">
              <span class="badge">${hasScore ? t("songsBadgeScoreYes") : t("songsBadgeScoreNo")}</span>
              <span>${t("songKeyLabel", { key: keyCenter })}</span>
              <span>${t("songsTempoLabel", { bpm })}</span>
            </div>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              <a class="btn btn-primary btn-compact" href="/?song=${id}">${hasScore ? t("songsEditScore") : t("songsCreateScore")}</a>
              <a class="btn btn-ghost btn-compact" href="/?view=song&song=${id}">${t("songsSongProfileLink")}</a>
            </div>
            ${hasScore
              ? `
                <div style="font-size:0.74rem; color:var(--muted);">
                  ${t("songsScorePreviewHint")}
                </div>
                <div style="border:1px solid var(--border); border-radius:10px; padding:0.55rem; background:rgba(255,255,255,0.03); overflow:auto; max-height:430px;">
                  <div id="score-osmd-${id}" class="score-panel" style="min-width:720px; background:#fff; border-radius:8px; padding:0.35rem;"></div>
                </div>
              `
              : `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsNoScoreSaved")}</p>`
            }
          </div>
        `;
        if (hasScore && scoreXml.trim()) {
          const previewCont = document.getElementById(`score-osmd-${id}`) as HTMLElement | null;
          if (previewCont) {
            try {
              const preview = new OsmdAdapter(previewCont);
              await preview.load(scoreXml, 0.92, { scorePreviewMaxMeasures: 48 });
              const svg = previewCont.querySelector("svg") as SVGElement | null;
              if (svg) {
                svg.style.display = "block";
                svg.style.margin = "0 auto";
                svg.style.background = "#ffffff";
                svg.style.borderRadius = "8px";
              }
            } catch {
              previewCont.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsScoreRenderFail")}</p>`;
            }
          }
        }
      } catch {
        f.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsScoreLoadFail")}</p>`;
      }
      f.dataset.loaded = "1";
    }));
    if (!hideScoresModule) document.querySelectorAll(".btn-toggle-tab").forEach(b => b.addEventListener("click", async () => {
      const id = Number((b as HTMLElement).dataset.id || "0");
      const f = document.getElementById(`tab-fold-${id}`) as HTMLElement | null;
      if (!f || !Number.isFinite(id) || id <= 0) return;
      const opening = f.style.display === "none";
      f.style.display = opening ? "block" : "none";
      b.textContent = opening ? t("songsHide") : t("songsTabBtn");
      if (!opening || f.dataset.loaded === "1") return;
      f.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsTabLoading")}</p>`;
      try {
        const scoreRes = await fetch(`${API_SONGS}/${id}/musicxml`, { credentials: "same-origin" });
        const hasScore = scoreRes.status !== 204 && scoreRes.ok;
        const scoreXml = hasScore ? await scoreRes.text() : "";
        if (!hasScore || !scoreXml.trim()) {
          f.innerHTML = `
            <div class="stack" style="gap:0.55rem;">
              <span class="badge">${t("songsBadgeNoTab")}</span>
              <p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsTabNeedScore")}</p>
              <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                <a class="btn btn-primary btn-compact" href="/?song=${id}">${t("songsOpenEditor")}</a>
                <a class="btn btn-ghost btn-compact" href="/?view=song&song=${id}">${t("songsSongProfileLink")}</a>
              </div>
            </div>
          `;
          f.dataset.loaded = "1";
          return;
        }
        const tab = buildTabFromXml(scoreXml);
        f.innerHTML = `
          <div class="stack" style="gap:0.55rem;">
            <div style="font-size:0.75rem; color:var(--muted); display:flex; gap:0.6rem; flex-wrap:wrap;">
              <span class="badge">${t("songsBadgeTabYes")}</span>
              <span>${t("tabPreviewInstrumentLabel")} ${escapeHtml(tab.instrument)}</span>
            </div>
            <div class="tab-preview-scroll tab-preview-scroll--embed">
              ${renderTabPreviewGrid(tab.tabText, { maxSteps: 96, truncateHint: t("tabPreviewTruncated", { n: 96 }) })}
            </div>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              <a class="btn btn-primary btn-compact" href="/?song=${id}">${t("songsEditTab")}</a>
              <a class="btn btn-ghost btn-compact" href="/?view=song&song=${id}">${t("songsSongProfileLink")}</a>
            </div>
          </div>
        `;
      } catch {
        f.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsTabLoadFail")}</p>`;
      }
      f.dataset.loaded = "1";
    }));
    const toggleAllLyricsBtn = document.getElementById("btn-toggle-all-lyrics");
    if (toggleAllLyricsBtn) toggleAllLyricsBtn.onclick = () => {
      const folds = document.querySelectorAll("[id^='lyrics-fold-']");
      const isExpanding = toggleAllLyricsBtn.dataset.expanded !== "1";
      folds.forEach(f => (f as HTMLElement).style.display = isExpanding ? "block" : "none");
      document.querySelectorAll(".btn-toggle-lyrics").forEach(b => b.textContent = isExpanding ? t("songsHide") : t("songsLyricsBtn"));
      toggleAllLyricsBtn.textContent = isExpanding ? t("songsCollapseLyrics") : t("songsExpandLyrics");
      toggleAllLyricsBtn.dataset.expanded = isExpanding ? "1" : "0";
    };

    const toggleAllScoresBtn = hideScoresModule ? null : document.getElementById("btn-toggle-all-scores");
    if (toggleAllScoresBtn) toggleAllScoresBtn.onclick = async () => {
      const folds = Array.from(document.querySelectorAll("[id^='score-fold-']")) as HTMLElement[];
      const isExpanding = toggleAllScoresBtn.dataset.expanded !== "1";
      for (const fold of folds) {
        const id = Number((fold.id || "").replace("score-fold-", ""));
        fold.style.display = isExpanding ? "block" : "none";
        const btn = document.querySelector(`.btn-toggle-score[data-id="${id}"]`) as HTMLButtonElement | null;
        if (btn) btn.textContent = isExpanding ? t("songsHide") : t("songsScoreBtn");
        if (isExpanding && fold.dataset.loaded !== "1" && Number.isFinite(id) && id > 0) {
          fold.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsScoreLoading")}</p>`;
          try {
            const [songDetail, scoreRes] = await Promise.all([
              fetchJson<any>(`${API_SONGS}/${id}`, { credentials: "same-origin" }),
              fetch(`${API_SONGS}/${id}/musicxml`, { credentials: "same-origin" })
            ]);
            const hasScore = scoreRes.status !== 204 && scoreRes.ok;
            const scoreXml = hasScore ? await scoreRes.text() : "";
            const keyCenter = escapeHtml(String(songDetail?.key_center || "-"));
            const bpm = songDetail?.bpm ?? "-";
            fold.innerHTML = `
              <div class="stack" style="gap:0.55rem;">
                <div style="font-size:0.75rem; color:var(--muted); display:flex; gap:0.6rem; flex-wrap:wrap;">
                  <span class="badge">${hasScore ? t("songsBadgeScoreYes") : t("songsBadgeScoreNo")}</span>
                  <span>${t("songKeyLabel", { key: keyCenter })}</span>
                  <span>${t("songsTempoLabel", { bpm })}</span>
                </div>
                <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                  <a class="btn btn-primary btn-compact" href="/?song=${id}">${hasScore ? t("songsEditScore") : t("songsCreateScore")}</a>
                  <a class="btn btn-ghost btn-compact" href="/?view=song&song=${id}">${t("songsSongProfileLink")}</a>
                </div>
                ${hasScore
                  ? `
                    <div style="font-size:0.74rem; color:var(--muted);">
                      ${t("songsScorePreviewHint")}
                    </div>
                    <div style="border:1px solid var(--border); border-radius:10px; padding:0.55rem; background:rgba(255,255,255,0.03); overflow:auto; max-height:430px;">
                      <div id="score-osmd-${id}" class="score-panel" style="min-width:720px; background:#fff; border-radius:8px; padding:0.35rem;"></div>
                    </div>
                  `
                  : `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsNoScoreSaved")}</p>`
                }
              </div>
            `;
            if (hasScore && scoreXml.trim()) {
              const previewCont = document.getElementById(`score-osmd-${id}`) as HTMLElement | null;
              if (previewCont) {
                try {
                  const preview = new OsmdAdapter(previewCont);
                  await preview.load(scoreXml, 0.92, { scorePreviewMaxMeasures: 48 });
                  const svg = previewCont.querySelector("svg") as SVGElement | null;
                  if (svg) {
                    svg.style.display = "block";
                    svg.style.margin = "0 auto";
                    svg.style.background = "#ffffff";
                    svg.style.borderRadius = "8px";
                  }
                } catch {
                  previewCont.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsScoreRenderFail")}</p>`;
                }
              }
            }
          } catch {
            fold.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsScoreLoadFail")}</p>`;
          }
          fold.dataset.loaded = "1";
        }
      }
      toggleAllScoresBtn.textContent = isExpanding ? t("songsCollapseScores") : t("songsExpandScores");
      toggleAllScoresBtn.dataset.expanded = isExpanding ? "1" : "0";
    };
    const toggleAllTabsBtn = hideScoresModule ? null : document.getElementById("btn-toggle-all-tabs");
    if (toggleAllTabsBtn) toggleAllTabsBtn.onclick = async () => {
      const folds = Array.from(document.querySelectorAll("[id^='tab-fold-']")) as HTMLElement[];
      const isExpanding = toggleAllTabsBtn.dataset.expanded !== "1";
      for (const fold of folds) {
        const id = Number((fold.id || "").replace("tab-fold-", ""));
        fold.style.display = isExpanding ? "block" : "none";
        const btn = document.querySelector(`.btn-toggle-tab[data-id="${id}"]`) as HTMLButtonElement | null;
        if (btn) btn.textContent = isExpanding ? t("songsHide") : t("songsTabBtn");
        if (isExpanding && fold.dataset.loaded !== "1" && Number.isFinite(id) && id > 0) {
          fold.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsTabLoading")}</p>`;
          try {
            const scoreRes = await fetch(`${API_SONGS}/${id}/musicxml`, { credentials: "same-origin" });
            const hasScore = scoreRes.status !== 204 && scoreRes.ok;
            const scoreXml = hasScore ? await scoreRes.text() : "";
            if (!hasScore || !scoreXml.trim()) {
              fold.innerHTML = `
                <div class="stack" style="gap:0.55rem;">
                  <span class="badge">${t("songsBadgeNoTab")}</span>
                  <p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsTabNeedScore")}</p>
                  <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                    <a class="btn btn-primary btn-compact" href="/?song=${id}">${t("songsOpenEditor")}</a>
                    <a class="btn btn-ghost btn-compact" href="/?view=song&song=${id}">${t("songsSongProfileLink")}</a>
                  </div>
                </div>
              `;
              fold.dataset.loaded = "1";
              continue;
            }
            const tab = buildTabFromXml(scoreXml);
            fold.innerHTML = `
              <div class="stack" style="gap:0.55rem;">
                <div style="font-size:0.75rem; color:var(--muted); display:flex; gap:0.6rem; flex-wrap:wrap;">
                  <span class="badge">${t("songsBadgeTabYes")}</span>
                  <span>${t("tabPreviewInstrumentLabel")} ${escapeHtml(tab.instrument)}</span>
                </div>
                <div class="tab-preview-scroll tab-preview-scroll--embed">
                  ${renderTabPreviewGrid(tab.tabText, { maxSteps: 96, truncateHint: t("tabPreviewTruncated", { n: 96 }) })}
                </div>
                <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                  <a class="btn btn-primary btn-compact" href="/?song=${id}">${t("songsEditTab")}</a>
                  <a class="btn btn-ghost btn-compact" href="/?view=song&song=${id}">${t("songsSongProfileLink")}</a>
                </div>
              </div>
            `;
          } catch {
            fold.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.82rem;">${t("songsTabLoadFail")}</p>`;
          }
          fold.dataset.loaded = "1";
        }
      }
      toggleAllTabsBtn.textContent = isExpanding ? t("songsCollapseTabs") : t("songsExpandTabs");
      toggleAllTabsBtn.dataset.expanded = isExpanding ? "1" : "0";
    };
  };

  const fetchSongs = (force = false) => {
    if (!force && songsCache.length) {
      void renderSongs(songsCache);
      return;
    }
    fetchJson<any[]>(API_SONGS, { credentials: "same-origin" }).then(async songs => {
      const songsWithRecs = await Promise.all((songs || []).map(async (s: any) => {
        const r_rec = await fetch(API_RECORDINGS(s.id), { credentials: "same-origin" });
        s.recordings = r_rec.ok ? await r_rec.json() : [];
        return s;
      }));
      songsCache = songsWithRecs;
      void renderSongs(songsCache);
    }).catch(() => {
      const listCont = document.getElementById("songs-list");
      if (listCont) listCont.innerHTML = `<p style="color:var(--muted);">${t("songsLoadError")}</p>`;
    });
  };

  fetchSongs(true);

  const np = document.getElementById("new-song-panel")!, it = document.getElementById("new-song-title") as HTMLInputElement;
  const err = document.getElementById("new-song-error");
  const openNewSongPanel = () => {
    np.style.display = "block";
    if (err) err.style.display = "none";
    it.focus();
    it.select();
  };
  const closeNewSongPanel = () => {
    np.style.display = "none";
    it.value = "";
  };
  const createSong = async () => {
    const t_val = it.value.trim();
    if (!t_val) {
      if (err) err.style.display = "block";
      return;
    }
    if (err) err.style.display = "none";
    try {
      await fetchOk(API_SONGS, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: t_val }), credentials: "same-origin" });
      closeNewSongPanel();
        fetchSongs(true);
      showToast(t("toastSongCreated"), "success");
    } catch {
      showToast(t("toastSongCreateFail"), "error");
    }
  };
  document.getElementById("btn-show-new-song")?.addEventListener("click", openNewSongPanel);
  document.getElementById("btn-cancel-new-song")?.addEventListener("click", closeNewSongPanel);
  document.getElementById("btn-create-song-submit")?.addEventListener("click", createSong);
  if (licensingEnabled) {
    document.getElementById("btn-export-licensing")?.addEventListener("click", async () => {
      const button = document.getElementById("btn-export-licensing") as HTMLButtonElement | null;
      if (button) {
        button.disabled = true;
        button.textContent = t("btnExporting");
      }
      try {
        const response = await fetch(`${API_SONGS}/licensing-export.csv`, { credentials: "same-origin" });
        if (!response.ok) throw new Error("export_failed");
        const blob = await response.blob();
        const href = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = href;
        const contentDisposition = response.headers.get("content-disposition") || "";
        const match = contentDisposition.match(/filename="([^"]+)"/);
        link.download = match?.[1] || "songs_licensing_checklist.csv";
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(href);
        showToast(t("toastLicenseChecklistOk"), "success");
      } catch {
        showToast(t("toastLicenseChecklistFail"), "error");
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = t("btnExportLicenses");
        }
      }
    });
  }
  document.getElementById("songs-search")?.addEventListener("input", () => { void renderSongs(songsCache); });
  document.getElementById("songs-filter-my-instruments")?.addEventListener("change", (ev) => {
    onlyMine = Boolean((ev.target as HTMLInputElement | null)?.checked);
    void renderSongs(songsCache);
  });
  it.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void createSong();
    } else if (e.key === "Escape") {
      closeNewSongPanel();
    }
  });
};
