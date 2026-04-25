/**
 * Song profile controller: save fields, gallery, recordings, relations, history.
 */

import { API_SONGS, BAND_NAME } from "../../config";
import { t } from "../../i18n";
import { fetchJson, fetchOk } from "../../utils/http";
import { transposeKeyLabel, transposeTextChords } from "../../utils/music";
import { escapeHtml } from "../../utils/sanitize";
import { isYoutubeUrl } from "../../utils/youtube-player";
import { openStudioTeleprompter } from "../../utils/studio-teleprompter";
import { confirmAction, createSaveStatusController, promptTextAction, promptTrackAction } from "../../utils/ui";
import { API_RELATIONS, MAX_AUDIO_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_BYTES } from "./constants";
import { getBestAudioUrl } from "./helpers";
import { buildSongProfileHtml } from "./song-profile-markup";
import { createArrangement, createArrangementTrack, listArrangementTracks, listSongArrangements } from "../../services/arrangements";

/**
 * Song detail / edit view (lyrics, score, TAB, media, licensing).
 */
export const renderSongProfile = (container: HTMLElement, sid_param: string, showToast: Function, playGlobalAudio: Function, hideScoresModule = false) => {
  let currentLyrics: any[] = [], saveTimeout: any = null, gearTimeout: any = null, bpmTimeout: any = null, durationTimeout: any = null, presetTimeout: any = null;
  const HISTORY_PAGE_SIZE = 10;
  let historyRows: any[] = [];
  let historyPage = 0;
  let profileArrangements: Array<{ id: number; name: string; is_default: number }> = [];
  let profileTracks: Array<{ id: number; instrument: string; slot_index: number; display_name?: string | null }> = [];
  let currentSongSnapshot: any = null;
  const recordingTypeLabel = (raw: unknown): string => {
    const v = String(raw || "take").trim().toLowerCase();
    if (v === "master") return "Master";
    if (v === "reference") return "Reference";
    if (v === "rehearsal") return "Rehearsal";
    return "Take";
  };

  container.innerHTML = buildSongProfileHtml(sid_param, hideScoresModule);

  document.querySelectorAll<HTMLButtonElement>("[data-collapse-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.collapseTarget || "";
      const section = document.getElementById(targetId);
      if (!section) return;
      const panel = btn.closest(".panel") as HTMLElement | null;
      const opening = section.style.display === "none";
      section.style.display = opening ? "" : "none";
      btn.textContent = opening ? t("songsHide") : t("songProfileShow");
      if (panel) panel.classList.toggle("panel-collapsed", !opening);
    });
  });

  const getAuthor = (): string => {
    try {
      const match = document.cookie.match(/(?:^|; )CF_Authorization=([^;]*)/);
      if (!match) return "member";
      const token = decodeURIComponent(match[1]);
      const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      return payload.email || payload.name || "member";
    } catch { return "member"; }
  };

  const saveStatus = createSaveStatusController(document.getElementById("save-status"));
  const gearStatus = createSaveStatusController(document.getElementById("gear-save-status"));
  const presetStatus = createSaveStatusController(document.getElementById("preset-save-status"));
  const queueLyricsPersist = () => {
    if (saveTimeout) clearTimeout(saveTimeout);
    saveStatus.saving();
    saveTimeout = setTimeout(async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lyrics: JSON.stringify(currentLyrics), author: getAuthor() }),
          credentials: "same-origin"
        });
        saveStatus.saved();
        void fetchHistory();
      } catch {
        saveStatus.error();
      }
    }, 1200);
  };

  const buildTeleprompterText = (transposeSemitones = 0) => {
    const secText = currentLyrics.flatMap((sec: any) => {
      const repeats = Math.max(1, Math.min(12, Number.parseInt(String(sec?.repeat ?? sec?.repeats ?? sec?.times ?? "1"), 10) || 1));
      return Array.from({ length: repeats }, (_, idx) => {
        const type = String(sec?.type || "?").toUpperCase();
        const voice = String(sec?.voice || "").trim();
        const text = transposeTextChords(String(sec?.text || ""), transposeSemitones);
        const repeatSuffix = repeats > 1 ? ` · ${idx + 1}/${repeats}` : "";
        return `[${type}${voice ? ` · ${voice.toUpperCase()}` : ""}${repeatSuffix}]\n${text}`;
      });
    }).join("\n\n");
    const keyInput = document.getElementById("input-song-key-center") as HTMLInputElement | null;
    const keyLine = keyInput?.value ? `${t("songKeyLabel", { key: transposeKeyLabel(keyInput.value, transposeSemitones) })}\n\n` : "";
    return keyLine + (secText || t("songProfileNoLyricsTele"));
  };

  const openTeleprompter = async () => {
    const arrangementSelect = document.getElementById("song-arrangement-select") as HTMLSelectElement | null;
    const trackSelect = document.getElementById("song-track-select") as HTMLSelectElement | null;
    await openStudioTeleprompter({
      title: t("teleprompterTitle"),
      content: buildTeleprompterText(0),
      songId: sid_param,
      arrangementId: arrangementSelect?.value || undefined,
      trackId: trackSelect?.value || undefined,
      fallbackScoreXml: String(currentSongSnapshot?.song_musicxml || ""),
      fallbackTabText: String(currentSongSnapshot?.tab_text || ""),
      fallbackTabInstrument: String(currentSongSnapshot?.tab_instrument || "guitar"),
      transpose: {
        enabled: true,
        initialSemitones: 0,
        minSemitones: -6,
        maxSemitones: 6,
        onChangeContent: (next) => buildTeleprompterText(next),
      },
    });
  };

  const fetchHistory = async () => {
    const histCont = document.getElementById("lyrics-history");
    const badge = document.getElementById("history-page-badge");
    const prevBtn = document.getElementById("btn-history-prev") as HTMLButtonElement | null;
    const nextBtn = document.getElementById("btn-history-next") as HTMLButtonElement | null;
    if (!histCont) return;
    const renderHistoryPage = () => {
      const total = Math.max(1, Math.ceil(Math.max(0, historyRows.length) / HISTORY_PAGE_SIZE));
      historyPage = Math.max(0, Math.min(total - 1, historyPage));
      const start = historyPage * HISTORY_PAGE_SIZE;
      const chunk = historyRows.slice(start, start + HISTORY_PAGE_SIZE);
      histCont.innerHTML = chunk.map((h: any) => {
        let txt = escapeHtml(h.lyrics || "");
        try {
          const p = JSON.parse(h.lyrics);
          if (Array.isArray(p)) {
            const frag = document.createElement("div");
            p.forEach((sec: any) => {
              const b = document.createElement("strong");
              b.textContent = String(sec?.type || "?").toUpperCase();
              const t = document.createTextNode(`\n${sec?.text || ""}\n\n`);
              frag.append(b, t);
            });
            txt = frag.innerHTML;
          }
        } catch { }
        const ed = escapeHtml(h.author ? h.author.split("@")[0] : "member");
        return `<details class="panel" style="margin-bottom:0.5rem;"><summary style="cursor:pointer; font-size:0.8rem; color:var(--muted); display:flex; justify-content:space-between;"><span>${escapeHtml(new Date(h.created_at).toLocaleString())}</span> 👤 ${ed}</summary><div style="margin-top:1rem; font-size:0.75rem; white-space:pre-wrap;">${txt}</div></details>`;
      }).join("");
      if (badge) badge.textContent = t("scorePageLabel", { current: historyPage + 1, total });
      if (prevBtn) prevBtn.disabled = historyPage <= 0;
      if (nextBtn) nextBtn.disabled = historyPage >= (total - 1);
    };
    try {
      historyRows = await fetchJson<any[]>(`${API_SONGS}/${sid_param}/history`, { credentials: "same-origin" });
      historyPage = 0;
      renderHistoryPage();
      if (prevBtn) prevBtn.onclick = () => { historyPage = Math.max(0, historyPage - 1); renderHistoryPage(); };
      if (nextBtn) nextBtn.onclick = () => {
        const total = Math.max(1, Math.ceil(Math.max(0, historyRows.length) / HISTORY_PAGE_SIZE));
        historyPage = Math.min(total - 1, historyPage + 1);
        renderHistoryPage();
      };
    } catch {
      histCont.innerHTML = `<p style="color:var(--muted);">${t("songHistoryLoadFail")}</p>`;
      if (badge) badge.textContent = t("scorePageDash");
      if (prevBtn) prevBtn.disabled = true;
      if (nextBtn) nextBtn.disabled = true;
    }
  };

  const renderSections = () => {
    const cont = document.getElementById("lyrics-sections")!;
    const voiceClass = (voiceRaw: unknown): string => {
      const voice = String(voiceRaw || "").trim().toLowerCase();
      if (voice === "lead") return "lyrics-section--lead";
      if (voice === "harm1") return "lyrics-section--harm1";
      if (voice === "harm2") return "lyrics-section--harm2";
      if (voice === "choir") return "lyrics-section--choir";
      return "lyrics-section--all";
    };
    cont.innerHTML = currentLyrics.map((sec, i) => `<div class="panel lyrics-section ${voiceClass(sec.voice)}" style="display:flex; flex-direction:column; gap:0.8rem;"><div style="display:flex; justify-content:space-between;"><div style="display:flex; gap:0.5rem; align-items:center;"><select class="type-select" data-idx="${i}" style="background:transparent; color:white; border:none; font-weight:700; text-transform:uppercase; font-size:0.7rem;"><option value="intro" ${sec.type === 'intro' ? 'selected' : ''}>${t("songSectionIntro")}</option><option value="verse" ${sec.type === 'verse' ? 'selected' : ''}>${t("songSectionVerse")}</option><option value="chorus" ${sec.type === 'chorus' ? 'selected' : ''}>${t("songSectionChorus")}</option><option value="bridge" ${sec.type === 'bridge' ? 'selected' : ''}>${t("songSectionBridge")}</option><option value="solo" ${sec.type === 'solo' ? 'selected' : ''}>${t("songSectionSolo")}</option><option value="outro" ${sec.type === 'outro' ? 'selected' : ''}>${t("songSectionOutro")}</option></select><select class="voice-select" data-idx="${i}" style="background:rgba(0,0,0,0.2); color:white; border:1px solid var(--border); border-radius:4px; font-size:0.68rem;"><option value="" ${(sec.voice || '') === '' ? 'selected' : ''}>${t("songVoiceAll")}</option><option value="lead" ${sec.voice === 'lead' ? 'selected' : ''}>${t("songVoiceLead")}</option><option value="harm1" ${sec.voice === 'harm1' ? 'selected' : ''}>${t("songVoiceHarm1")}</option><option value="harm2" ${sec.voice === 'harm2' ? 'selected' : ''}>${t("songVoiceHarm2")}</option><option value="choir" ${sec.voice === 'choir' ? 'selected' : ''}>${t("songVoiceChoir")}</option></select><input type="number" class="measure-input" data-idx="${i}" value="${Number.isFinite(sec.measure) ? sec.measure : 1}" style="width:3rem; background:rgba(0,0,0,0.2); border:1px solid var(--border); color:white; text-align:center; border-radius:4px;" /></div><button class="btn btn-ghost btn-compact del-sec" data-idx="${i}">✕</button></div><textarea class="text-input lyrics-section__text" data-idx="${i}" style="width:100%; min-height:60px; font-family:inherit; resize:none; overflow:hidden;">${escapeHtml(sec.text || "")}</textarea></div>`).join("");
    cont.querySelectorAll(".text-input").forEach(ta => {
      (ta as any).style.height = ta.scrollHeight + "px";
      ta.addEventListener("input", (e: any) => {
        currentLyrics[parseInt(e.target.dataset.idx)].text = e.target.value; e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px";
        queueLyricsPersist();
      });
    });
    cont.querySelectorAll(".type-select, .measure-input, .voice-select").forEach(el => el.addEventListener("change", (e: any) => {
      const i = parseInt(e.target.dataset.idx, 10);
      if (el.classList.contains("type-select")) currentLyrics[i].type = e.target.value;
      else if (el.classList.contains("voice-select")) currentLyrics[i].voice = e.target.value;
      else currentLyrics[i].measure = parseInt(e.target.value, 10);
      queueLyricsPersist();
    }));
    cont.querySelectorAll(".del-sec").forEach(b => b.addEventListener("click", (e: any) => {
      currentLyrics.splice(parseInt(e.target.dataset.idx), 1);
      renderSections();
      queueLyricsPersist();
    }));
  };

  const fetchSong = async () => {
    const s = await fetchJson<any>(`${API_SONGS}/${sid_param}`, { credentials: "same-origin" });
    currentSongSnapshot = s;
    
    document.getElementById("song-title")!.textContent = s.title;
    (document.getElementById("check-lyrics-final") as any).checked = !!s.lyrics_finalized;
    (document.getElementById("select-song-type") as any).value = s.song_type || "Original";
    (document.getElementById("select-published") as any).value = s.published ? "1" : "0";
    (document.getElementById("input-song-bpm") as any).value = s.bpm || "";
    (document.getElementById("input-song-duration") as any).value = Number.isFinite(s.duration_seconds) ? s.duration_seconds : "";
    (document.getElementById("gear-notes-input") as any).value = s.gear_notes || "";
    (document.getElementById("input-song-key-center") as any).value = s.key_center || "";
    (document.getElementById("input-song-capo") as any).value = Number.isFinite(s.capo_position) ? s.capo_position : "";
    (document.getElementById("input-song-tuning") as any).value = s.tuning || "";
    (document.getElementById("input-song-keyboard-patch") as any).value = s.keyboard_patch || "";
    (document.getElementById("input-song-intro-count") as any).value = Number.isFinite(s.intro_count_in) ? s.intro_count_in : "";
    (document.getElementById("input-song-vocal-notes") as any).value = s.vocal_notes || "";
    const arrangementSelect = document.getElementById("song-arrangement-select") as HTMLSelectElement | null;
    const trackSelect = document.getElementById("song-track-select") as HTMLSelectElement | null;
    const scoreTrackLink = document.getElementById("btn-song-open-track-score") as HTMLAnchorElement | null;
    if (arrangementSelect && trackSelect) {
      profileArrangements = await listSongArrangements(String(sid_param));
      arrangementSelect.innerHTML = profileArrangements.map((a) => `<option value="${a.id}">${escapeHtml(a.name)}${a.is_default ? " · default" : ""}</option>`).join("");
      const activeArrangement = profileArrangements.find((a) => Number(a.is_default) === 1) || profileArrangements[0];
      arrangementSelect.value = activeArrangement ? String(activeArrangement.id) : "";
      if (activeArrangement) {
        profileTracks = await listArrangementTracks(activeArrangement.id);
        trackSelect.innerHTML = profileTracks.map((tr: any) => `<option value="${tr.id}">${escapeHtml(tr.display_name || `${tr.instrument} ${tr.slot_index}`)} · ${escapeHtml(String(tr.instrument))}</option>`).join("");
        if (scoreTrackLink) {
          const pickedTrack = profileTracks[0];
          scoreTrackLink.href = pickedTrack
            ? `/?song=${sid_param}&arrangement=${activeArrangement.id}&track=${pickedTrack.id}`
            : `/?song=${sid_param}`;
        }
      } else {
        trackSelect.innerHTML = "";
      }
    }
    
    const audioUrl = getBestAudioUrl(s);
    const titleCont = document.getElementById("song-title")!;
    if (audioUrl && !document.getElementById("btn-play-song-profile")) {
      const pbtn = document.createElement("button");
      pbtn.id = "btn-play-song-profile";
      pbtn.className = "btn btn-primary btn-compact";
      pbtn.style.marginLeft = "1rem";
      pbtn.title = t("songListenBtn");
      pbtn.setAttribute("aria-label", t("songListenBtn"));
      pbtn.textContent = "▶";
      pbtn.onclick = () => playGlobalAudio(audioUrl, s.title);
      titleCont.appendChild(pbtn);
    }

    const p = (s.images || []).find((img: any) => img.is_primary) || (s.images || [])[0];
    if (p) document.getElementById("primary-cover-large")!.innerHTML = `<img src="${escapeHtml(p.image_url)}" style="width:100%;height:100%;object-fit:cover;cursor:zoom-in;" class="zoomable"/>`;
    else document.getElementById("primary-cover-large")!.innerHTML = `<p style="color:var(--muted);">${t("songPrimaryCoverEmpty")}</p>`;
    
    document.getElementById("gallery-container")!.innerHTML = (s.images || []).map((img: any) => `<div style="position:relative; border:2px solid ${img.is_primary ? 'var(--accent)' : 'transparent'}; border-radius:4px; overflow:hidden;"><img src="${escapeHtml(img.image_url)}" style="width:100%; aspect-ratio:1; object-fit:cover; cursor:zoom-in;" class="zoomable" /><button data-img-primary="${img.id}" style="position:absolute; bottom:0; left:0; right:0; background:rgba(0,0,0,0.5); color:white; border:none; font-size:0.5rem; cursor:pointer;">★</button><button data-img-del="${img.id}" style="position:absolute; top:0; right:0; background:red; color:white; border:none; border-radius:50%; width:16px; height:16px; font-size:10px; cursor:pointer;">✕</button></div>`).join("");
    document.getElementById("recordings-list")!.innerHTML = (s.recordings || []).map((r: any) => {
      const yt = isYoutubeUrl(String(r.url || ""));
      const recType = String(r.recording_type || "take").trim().toLowerCase();
      return `<div class="panel" style="display:flex; justify-content:space-between; align-items:center; gap:0.7rem; background:rgba(255,255,255,0.02); padding:0.5rem;">
        <div style="display:flex; flex-direction:column; gap:0.2rem; min-width:0;">
          <strong style="white-space:nowrap; text-overflow:ellipsis; overflow:hidden;">${escapeHtml(r.label)}</strong>
          <span class="label-muted" style="font-size:0.68rem;">${escapeHtml(recordingTypeLabel(recType))} · ${yt ? "YouTube" : "Audio local"}</span>
        </div>
        <div style="display:flex; gap:0.5rem;">
          <button class="btn btn-ghost btn-compact play-rec" data-url="${escapeHtml(r.url)}">${yt ? "▶ YT" : "▶"}</button>
          <button class="btn btn-ghost btn-compact del-rec" data-id="${r.id}" style="color:red;">✕</button>
        </div>
      </div>`;
    }).join("");
    
    try { currentLyrics = JSON.parse(s.lyrics || "[]"); } catch { currentLyrics = s.lyrics ? [{ type: 'verse', text: s.lyrics, measure: 1, voice: "" }] : []; }
    renderSections();

    const checklistContainer = document.getElementById("checklist-container");
    if (checklistContainer) {
      if (s.published) {
        const artist = String(BAND_NAME || "Band").trim() || "Band";
        const query = encodeURIComponent(`${String(s.title || "").trim()} ${artist}`.trim());
        checklistContainer.innerHTML = `
          <a class="btn btn-ghost btn-compact" href="https://open.spotify.com/search/${query}" target="_blank" rel="noopener noreferrer">Spotify</a>
          <a class="btn btn-ghost btn-compact" href="https://music.apple.com/us/search?term=${query}" target="_blank" rel="noopener noreferrer">Apple Music</a>
          <a class="btn btn-ghost btn-compact" href="https://music.youtube.com/search?q=${query}" target="_blank" rel="noopener noreferrer">YouTube Music</a>
          <a class="btn btn-ghost btn-compact" href="https://www.deezer.com/search/${query}" target="_blank" rel="noopener noreferrer">Deezer</a>
        `;
      } else {
        const hasMasterRecording = (s.recordings || []).some((r: any) => String(r?.recording_type || "take").trim().toLowerCase() === "master");
        const stCheck = { lyrics: currentLyrics.some((l) => (l.text || "").trim()), art: (s.images || []).length > 0, score: !!s.has_score, recording: hasMasterRecording };
        const checklist = [
          { label: t("songChecklistLyrics"), enabled: stCheck.lyrics },
          { label: t("songChecklistArt"), enabled: stCheck.art },
          { label: t("songChecklistScore"), enabled: stCheck.score },
          { label: t("songChecklistRecording"), enabled: stCheck.recording }
        ];
        checklistContainer.innerHTML = checklist.map((item) => `<div style="opacity:${item.enabled ? 1 : 0.4};"><span>${item.enabled ? "✅" : "⭕"}</span> ${item.label}</div>`).join("");
      }
    }
    
    fetchHistory();
    try {
      const relations = await fetchJson<any>(API_RELATIONS(sid_param), { credentials: "same-origin" });
      const rel = document.getElementById("song-relations");
      if (rel) {
        const setlists = (relations?.setlists || []) as any[];
        const events = (relations?.events || []) as any[];
        const albums = (relations?.albums || []) as any[];
        const setlistLinks = setlists.length
          ? setlists.slice(0, 6).map((row) => `<a class="btn btn-ghost btn-compact" href="/?view=setlist&setlist=${row.id}">📋 ${escapeHtml(String(row.title || ""))}</a>`).join("")
          : `<span class="label-muted">${t("songRelationsNoneSetlists")}</span>`;
        const eventLinks = events.length
          ? events.slice(0, 6).map((row) => `<a class="btn btn-ghost btn-compact" href="/?view=event&event=${row.id}">📅 ${escapeHtml(String(row.event_date || ""))} · ${escapeHtml(String(row.title || ""))}</a>`).join("")
          : `<span class="label-muted">${t("songRelationsNoneEvents")}</span>`;
        const albumLinks = albums.length
          ? albums.slice(0, 6).map((row) => `<a class="btn btn-ghost btn-compact" href="/?view=album&album=${row.id}">💿 ${escapeHtml(String(row.title || ""))}</a>`).join("")
          : `<span class="label-muted">${t("songRelationsNoneAlbums")}</span>`;
        rel.innerHTML = `
          <div style="font-size:0.78rem; color:var(--muted);">${t("songRelationsCounts", { setlists: setlists.length, events: events.length, albums: albums.length })}</div>
          <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">${setlistLinks}</div>
          <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">${eventLinks}</div>
          <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">${albumLinks}</div>
        `;
      }
    } catch {
      const rel = document.getElementById("song-relations");
      if (rel) rel.innerHTML = `<p style="margin:0; color:var(--muted); font-size:0.8rem;">${t("songRelationsLoadFail")}</p>`;
    }
    
    document.querySelectorAll(".zoomable, #primary-cover-large img").forEach(img => img.addEventListener("click", () => { const ov = document.createElement("div"); ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.9);z-index:9999;display:flex;align-items:center;justify-content:center;cursor:zoom-out;"; ov.innerHTML = `<img src="${(img as any).src}" style="max-width:95vw;max-height:95vh;object-fit:contain;"/>`; document.body.appendChild(ov); ov.onclick = () => ov.remove(); }));
    document.querySelectorAll(".play-rec").forEach(b => b.addEventListener("click", () => playGlobalAudio((b as any).dataset.url, t("songRecordingTake", { title: s.title }))));
    document.querySelectorAll("[data-img-primary]").forEach(b => b.addEventListener("click", async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}/images/${(b as any).dataset.imgPrimary}`, { method: "PATCH", credentials: "same-origin" });
        showToast(t("toastCoverUpdated"), "success", 1200);
        fetchSong();
      } catch {
        showToast(t("toastCoverUpdateFail"), "error", 1800);
      }
    }));
    document.querySelectorAll("[data-img-del]").forEach(b => b.addEventListener("click", async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}/images/${(b as any).dataset.imgDel}`, { method: "DELETE", credentials: "same-origin" });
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
        confirmText: t("membersDeleteBtn"),
        danger: true
      });
      if (!ok) return;
      try {
        await fetchOk(`${API_SONGS}/${sid_param}/recordings/${btn.dataset.id}`, { method: "DELETE", credentials: "same-origin" });
        fetchSong();
        showToast(t("toastRecordingDeleted"), "success", 1200);
      } catch {
        showToast(t("toastRecordingDeleteFail"), "error", 1800);
      }
    }));
  };

  fetchSong();
  document.getElementById("song-arrangement-select")?.addEventListener("change", async (ev) => {
    const arrangementId = String((ev.target as HTMLSelectElement).value || "");
    const trackSelect = document.getElementById("song-track-select") as HTMLSelectElement | null;
    const scoreTrackLink = document.getElementById("btn-song-open-track-score") as HTMLAnchorElement | null;
    if (!arrangementId || !trackSelect) return;
    profileTracks = await listArrangementTracks(arrangementId);
    trackSelect.innerHTML = profileTracks.map((tr: any) => `<option value="${tr.id}">${escapeHtml(tr.display_name || `${tr.instrument} ${tr.slot_index}`)} · ${escapeHtml(String(tr.instrument))}</option>`).join("");
    if (scoreTrackLink && trackSelect.value) scoreTrackLink.href = `/?song=${sid_param}&arrangement=${arrangementId}&track=${trackSelect.value}`;
  });
  document.getElementById("song-track-select")?.addEventListener("change", (ev) => {
    const arrangementId = (document.getElementById("song-arrangement-select") as HTMLSelectElement | null)?.value || "";
    const trackId = String((ev.target as HTMLSelectElement).value || "");
    const scoreTrackLink = document.getElementById("btn-song-open-track-score") as HTMLAnchorElement | null;
    if (scoreTrackLink && arrangementId && trackId) scoreTrackLink.href = `/?song=${sid_param}&arrangement=${arrangementId}&track=${trackId}`;
  });
  document.getElementById("btn-song-arrangement-new")?.addEventListener("click", async () => {
    const name = await promptTextAction({
      title: t("songArrModalNameTitle"),
      message: t("songArrModalNameMsg"),
      placeholder: t("songArrModalNamePlaceholder"),
      defaultValue: `Arrangement ${profileArrangements.length + 1}`,
      confirmText: t("commonAccept"),
      cancelText: t("commonCancel"),
    });
    if (!name) return;
    await createArrangement(String(sid_param), name);
    await fetchSong();
  });
  document.getElementById("btn-song-track-new")?.addEventListener("click", async () => {
    const arrangementId = (document.getElementById("song-arrangement-select") as HTMLSelectElement | null)?.value || "";
    if (!arrangementId) return;
    const trackDraft = await promptTrackAction({
      title: t("songTrackModalInstrumentTitle"),
      message: t("songTrackModalInstrumentMsg"),
      defaultInstrument: "guitar",
      instruments: [
        { value: "guitar", label: t("songTrackInstrumentGuitar") },
        { value: "bass", label: t("songTrackInstrumentBass") },
        { value: "drums", label: t("songTrackInstrumentDrums") },
        { value: "keyboard", label: t("songTrackInstrumentKeyboard") },
        { value: "other", label: t("songTrackInstrumentOther") },
      ],
      labelPlaceholder: t("songTrackModalNamePlaceholder"),
      defaultLabel: `guitar ${(profileTracks || []).filter((t) => t.instrument === "guitar").length + 1}`,
      confirmText: t("commonAccept"),
      cancelText: t("commonCancel"),
    });
    if (!trackDraft) return;
    const instrument = trackDraft.instrument;
    const instrumentCount = (profileTracks || []).filter((t) => t.instrument === instrument).length + 1;
    const label = (trackDraft.label || `${instrument} ${instrumentCount}`) || undefined;
    await createArrangementTrack(arrangementId, instrument, label);
    await fetchSong();
  });
  
  document.getElementById("gear-notes-input")?.addEventListener("input", (e: any) => {
    if (gearTimeout) clearTimeout(gearTimeout);
    gearStatus.saving();
    gearTimeout = setTimeout(async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gear_notes: e.target.value }), credentials: "same-origin" });
        gearStatus.saved();
      } catch {
        gearStatus.error();
      }
    }, 1500);
  });
  document.getElementById("input-song-bpm")?.addEventListener("input", (e: any) => {
    if (bpmTimeout) clearTimeout(bpmTimeout);
    bpmTimeout = setTimeout(async () => {
      try {
        await fetchOk(`${API_SONGS}/${sid_param}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bpm: parseInt(e.target.value, 10) || null }), credentials: "same-origin" });
        showToast(t("toastBpmSaved"), "success", 1000);
      } catch {
        showToast(t("toastBpmSaveFail"), "error", 1400);
      }
    }, 1000);
  });
  document.getElementById("input-song-duration")?.addEventListener("input", (e: any) => {
    if (durationTimeout) clearTimeout(durationTimeout);
    durationTimeout = setTimeout(async () => {
      const raw = parseInt(e.target.value, 10);
      try {
        await fetchOk(`${API_SONGS}/${sid_param}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ duration_seconds: Number.isFinite(raw) ? Math.max(0, raw) : null }),
          credentials: "same-origin"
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
      presetTimeout = setTimeout(async () => {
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
            credentials: "same-origin"
          });
          presetStatus.saved();
        } catch {
          presetStatus.error();
        }
      }, 900);
    });
  });
  document.getElementById("btn-open-teleprompter")?.addEventListener("click", () => { void openTeleprompter(); });
  document.getElementById("btn-delete-song-profile")?.addEventListener("click", async () => {
    const ok = await confirmAction({
      title: t("songsDeleteTitle"),
      message: t("songsDeleteMessage"),
      confirmText: t("songsDeleteBtn"),
      danger: true
    });
    if (!ok) return;
    try {
      await fetchOk(`${API_SONGS}/${sid_param}`, { method: "DELETE", credentials: "same-origin" });
      showToast(t("toastSongDeleted"), "success", 1200);
      window.location.href = "/?view=songs";
    } catch {
      showToast(t("toastSongDeleteFail"), "error", 1800);
    }
  });
  document.getElementById("btn-export-legal-bundle")?.addEventListener("click", async () => {
    const button = document.getElementById("btn-export-legal-bundle") as HTMLButtonElement | null;
    if (button) {
      button.disabled = true;
      button.textContent = t("btnExporting");
    }
    try {
      const response = await fetch(`${API_SONGS}/${sid_param}/legal-bundle.zip`, { credentials: "same-origin" });
      if (!response.ok) throw new Error("legal_bundle_export_failed");
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      const contentDisposition = response.headers.get("content-disposition") || "";
      const match = contentDisposition.match(/filename=\"([^\"]+)\"/);
      link.download = match?.[1] || `song_${sid_param}_legal_bundle.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
      showToast(t("toastLegalBundleOk"), "success", 1500);
    } catch {
      showToast(t("toastLegalBundleFail"), "error", 2000);
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = t("btnExportLegalBundle");
      }
    }
  });
  document.getElementById("btn-add-section")?.addEventListener("click", () => {
    currentLyrics.push({ type: 'verse', text: '', measure: 1, voice: "" });
    renderSections();
    queueLyricsPersist();
  });
  ["check-lyrics-final", "select-song-type", "select-published"].forEach((id) =>
    document.getElementById(id)?.addEventListener("change", async () => {
      const wasPublished = Boolean(currentSongSnapshot?.published);
      const nextPublished = (document.getElementById("select-published") as HTMLSelectElement | null)?.value === "1";
      await fetchOk(`${API_SONGS}/${sid_param}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lyrics_finalized: (document.getElementById("check-lyrics-final") as any).checked,
          song_type: (document.getElementById("select-song-type") as any).value,
          published: nextPublished,
        }),
        credentials: "same-origin",
      });
      if (!wasPublished && nextPublished) {
        showToast("Felicidades! Esta cancion ya esta publicada.", "success", 1800);
      }
      fetchSong();
    }),
  );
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
        credentials: "same-origin"
      });
      fetchSong();
      showToast(t("toastImageAdded"), "success", 1200);
    } catch (err) {
      const msg = String(err);
      if (msg.includes("413")) showToast(t("toastImageTooBigServer"), "error", 2200);
      else if (msg.includes("400")) showToast(t("toastUnsupportedImageFormat"), "error", 2200);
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
    const recordingType = String((document.getElementById("input-recording-type") as HTMLSelectElement | null)?.value || "take").trim().toLowerCase();
    if (!f_input) {
      showToast(t("toastPickAudioFirst"), "info", 1400);
      return;
    }
    if (f_input.size > MAX_AUDIO_UPLOAD_BYTES) {
      const maxMb = Math.round(MAX_AUDIO_UPLOAD_BYTES / (1024 * 1024));
      showToast(`Audio demasiado grande (max. ${maxMb} MB)`, "error", 2600);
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
    try {
      const formData = new FormData();
      formData.append("file", f_input, f_input.name || "recording.wav");
      formData.append("label", l || t("songTakeDefaultLabel"));
      formData.append("recording_type", recordingType);
      await fetchOk(`${API_SONGS}/${sid_param}/recordings`, {
        method: "POST",
        body: formData,
        credentials: "same-origin",
      });
      fetchSong();
      showToast(t("toastAudioUploaded"), "success", 1300);
    } catch (err) {
      const msg = String(err || "");
      if (msg.includes("413")) {
        const maxMb = Math.round(MAX_AUDIO_UPLOAD_BYTES / (1024 * 1024));
        showToast(`Audio demasiado grande (max. ${maxMb} MB)`, "error", 2600);
      } else if (msg.includes("400")) showToast(t("toastInvalidAudioFile"), "error", 2200);
      else showToast(`${t("toastAudioUploadFail")}: ${msg}`, "error", 2600);
    } finally {
      if (uploadBtn) {
        uploadBtn.disabled = false;
        uploadBtn.textContent = t("btnUploadAudio");
      }
    }
  });
  document.getElementById("btn-link-recording-youtube")?.addEventListener("click", async () => {
    const urlInput = document.getElementById("input-recording-youtube-url") as HTMLInputElement | null;
    const labelInput = document.getElementById("input-recording-label") as HTMLInputElement | null;
    const linkBtn = document.getElementById("btn-link-recording-youtube") as HTMLButtonElement | null;
    const url = String(urlInput?.value || "").trim();
    const label = String(labelInput?.value || "").trim() || t("songTakeDefaultLabel");
    const recordingType = String((document.getElementById("input-recording-type") as HTMLSelectElement | null)?.value || "reference").trim().toLowerCase();
    if (!url) {
      showToast("Pega la URL de YouTube primero.", "info", 1400);
      return;
    }
    if (!isYoutubeUrl(url)) {
      showToast("La URL no parece un enlace válido de YouTube.", "error", 1800);
      return;
    }
    if (linkBtn) {
      linkBtn.disabled = true;
      linkBtn.textContent = "Vinculando...";
    }
    try {
      await fetchOk(`${API_SONGS}/${sid_param}/recordings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, label, recording_type: recordingType }),
        credentials: "same-origin",
      });
      if (urlInput) urlInput.value = "";
      fetchSong();
      showToast("YouTube vinculado a Grabaciones.", "success", 1300);
    } catch {
      showToast("No se pudo vincular el YouTube.", "error", 1900);
    } finally {
      if (linkBtn) {
        linkBtn.disabled = false;
        linkBtn.textContent = "Vincular YouTube";
      }
    }
  });
};
