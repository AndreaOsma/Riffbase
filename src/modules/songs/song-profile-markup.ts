import { t } from "../../i18n";

/** Static HTML for the song detail shell (href query uses sid_param). */
export function buildSongProfileHtml(sid_param: string, hideScoresModule = false): string {
  return `
    <div class="detail-topbar">
      <nav class="breadcrumb">
        <a href="/?view=songs">${t("menuSongs")}</a>
        <span>/</span>
        <span>${t("songsCardProfile")}</span>
      </nav>
      <div class="detail-title-row">
        <h1 id="song-title">${t("dashLoading")}</h1>
        <div style="display:flex; gap:0.6rem; align-items:center; flex-wrap:wrap;">
          ${hideScoresModule ? "" : `<a class="btn btn-primary btn-compact" href="/?song=${sid_param}">${t("songsEditScore")}</a>`}
          <button class="btn btn-ghost btn-compact" id="btn-export-legal-bundle">${t("btnExportLegalBundle")}</button>
          <button class="btn btn-ghost btn-compact" id="btn-delete-song-profile" style="color:#ff8080;">${t("songsDeleteBtn")}</button>
          <div id="checklist-container" style="display:flex; gap:1rem; font-size:0.75rem;"></div>
        </div>
      </div>
    </div>
    <p class="page-subtitle">${t("songsPageSubtitle")}</p>

    <div class="responsive-grid-2">
      <div class="stack" style="gap:2rem;">
        <div class="panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.8rem;">
            <h2 style="margin:0;">${t("songChecklistArt")}</h2>
            <button class="btn btn-ghost btn-compact" data-collapse-target="song-section-gallery">${t("songsHide")}</button>
          </div>
          <div id="song-section-gallery">
            <div id="primary-cover-large" style="width:100%; aspect-ratio:1; background:rgba(0,0,0,0.2); border-radius:12px; overflow:hidden; display:flex; align-items:center; justify-content:center; margin-bottom:1rem; border:1px solid var(--border);"></div>
            <div id="gallery-container" style="display:grid; grid-template-columns: repeat(auto-fill, minmax(60px, 1fr)); gap:0.5rem;"></div>
            <div class="stack" style="gap:0.5rem; margin-top:1rem;">
              <input type="file" id="input-gallery-file" accept="image/*" />
              <button class="btn btn-primary" id="btn-upload-gallery" style="width:100%;">${t("btnAddImage")}</button>
            </div>
          </div>
        </div>

        <div class="panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.8rem;">
            <h2 style="margin:0;">Partituras / TAB modular</h2>
            <button class="btn btn-ghost btn-compact" data-collapse-target="song-section-arrangements">${t("songsHide")}</button>
          </div>
          <div id="song-section-arrangements" class="stack" style="gap:0.7rem;">
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              <select id="song-arrangement-select" style="min-width:200px;"></select>
              <button class="btn btn-ghost btn-compact" id="btn-song-arrangement-new">+ Arr.</button>
            </div>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              <select id="song-track-select" style="min-width:220px;"></select>
              <button class="btn btn-ghost btn-compact" id="btn-song-track-new">+ Track</button>
              ${hideScoresModule ? "" : `<a id="btn-song-open-track-score" class="btn btn-primary btn-compact" href="/?song=${sid_param}">Abrir en Partituras</a>`}
            </div>
            <p class="label-muted" style="margin:0;">Múltiples arreglos y pistas por instrumento (guitarra1/2, bajo1/2, batería, teclado...).</p>
          </div>
        </div>

        <div class="panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.8rem;">
            <h2 style="margin:0;">${t("settingsTitle")}</h2>
            <button class="btn btn-ghost btn-compact" data-collapse-target="song-section-config">${t("songsHide")}</button>
          </div>
          <div id="song-section-config" class="stack" style="gap:1rem;">
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">${t("songsTypeLabel")}</label><select id="select-song-type"><option value="Original">${t("songsTypeOriginal")}</option><option value="Cover">${t("songsTypeCover")}</option></select></div>
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">${t("songsStatusLabel")}</label><select id="select-published"><option value="0">${t("songsStatusDraft")}</option><option value="1">${t("songsStatusPublished")}</option></select></div>
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">BPM</label><input type="number" id="input-song-bpm" placeholder="120" /></div>
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">${t("songDurationLabel")}</label><input type="number" id="input-song-duration" placeholder="210" min="0" /></div>
            <div style="display:flex; align-items:center; gap:0.5rem;"><input type="checkbox" id="check-lyrics-final" /> <label style="font-size:0.75rem;">${t("songLyricsFinalized")}</label></div>
          </div>
        </div>
        <div class="panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.8rem;">
            <h2 style="margin:0;">${t("songRelatedTitle")}</h2>
            <button class="btn btn-ghost btn-compact" data-collapse-target="song-section-related">${t("songsHide")}</button>
          </div>
          <div id="song-section-related">
            <div id="song-relations" class="stack" style="gap:0.5rem;">
              <p style="margin:0; color:var(--muted); font-size:0.8rem;">${t("songRelatedLoading")}</p>
            </div>
          </div>
        </div>
      </div>

      <div class="stack" style="gap:2rem;">
        <div class="panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
             <h2>${t("songsLyricsBtn")}</h2>
             <div style="display:flex; gap:0.5rem; align-items:center;">
               <span id="save-status" style="font-size:0.7rem; color:var(--accent);"></span>
               <button class="btn btn-ghost btn-compact" data-collapse-target="song-section-lyrics">${t("songsHide")}</button>
               <button class="btn btn-primary btn-compact" id="btn-add-section">+ ${t("songSectionLabel")}</button>
               <button class="btn btn-primary btn-compact" id="btn-open-teleprompter">${t("teleprompterTitle")}</button>
             </div>
          </div>
          <div id="song-section-lyrics">
            <div id="lyrics-sections" class="stack" style="gap:1rem;"></div>
            <div class="panel" style="margin-top:2rem;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
                <h2 style="margin:0;">${t("songVersionHistoryTitle")}</h2>
                <button class="btn btn-ghost btn-compact" data-collapse-target="song-section-history">${t("songProfileShow")}</button>
              </div>
              <div id="song-section-history" style="display:none;">
                <div id="lyrics-history" class="stack" style="gap:0.5rem; margin-top:1rem;"></div>
                <div style="display:flex; gap:0.5rem; align-items:center; justify-content:flex-end; margin-top:0.6rem;">
                  <button class="btn btn-ghost btn-compact" id="btn-history-prev">${t("scorePagePrev")}</button>
                  <span id="history-page-badge" class="badge" style="font-size:0.62rem;">${t("scorePageDash")}</span>
                  <button class="btn btn-ghost btn-compact" id="btn-history-next">${t("scorePageNext")}</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.8rem;">
            <h2 style="margin:0;">${t("songRecordingsTitle")}</h2>
            <button class="btn btn-ghost btn-compact" data-collapse-target="song-section-recordings">${t("songsHide")}</button>
          </div>
          <div id="song-section-recordings">
            <div id="recordings-list" class="stack" style="gap:0.5rem; margin-bottom:1rem;"></div>
            <div class="stack" style="gap:0.5rem;">
              <input type="text" id="input-recording-label" placeholder="Take title..." />
              <select id="input-recording-type">
                <option value="take">Take</option>
                <option value="rehearsal">Rehearsal</option>
                <option value="reference">Reference</option>
                <option value="master">Master</option>
              </select>
              <input type="file" id="input-recording-file" accept="audio/*" />
              <button class="btn btn-primary" id="btn-upload-recording">${t("btnUploadAudio")}</button>
              <div style="height:1px; background:var(--border); margin:0.35rem 0;"></div>
              <input type="url" id="input-recording-youtube-url" placeholder="https://www.youtube.com/watch?v=..." />
              <button class="btn btn-ghost" id="btn-link-recording-youtube">Vincular YouTube</button>
            </div>
          </div>
        </div>

        <div class="panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
             <h2>${t("songGearToneTitle")}</h2>
             <div style="display:flex; gap:0.5rem; align-items:center;">
               <span id="gear-save-status" style="font-size:0.7rem; color:var(--accent);"></span>
               <button class="btn btn-ghost btn-compact" data-collapse-target="song-section-gear">${t("songsHide")}</button>
             </div>
          </div>
          <div id="song-section-gear">
            <textarea id="gear-notes-input" style="width:100%; min-height:120px; background:rgba(0,0,0,0.2); border:1px solid var(--border); color:white; padding:1rem; border-radius:8px; font-family:inherit;" placeholder="Pedals, keyboard presets, vocal effects..."></textarea>
          </div>
        </div>

        <div class="panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
            <h2>${t("songLivePresetTitle")}</h2>
            <div style="display:flex; gap:0.5rem; align-items:center;">
              <span id="preset-save-status" style="font-size:0.7rem; color:var(--accent);"></span>
              <button class="btn btn-ghost btn-compact" data-collapse-target="song-section-preset">${t("songsHide")}</button>
            </div>
          </div>
          <div id="song-section-preset" class="stack" style="gap:0.75rem;">
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">${t("songKeyFieldLabel")}</label><input id="input-song-key-center" type="text" placeholder="Ex: Em / F# / Bb" /></div>
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">Capo</label><input id="input-song-capo" type="number" min="0" max="12" placeholder="0" /></div>
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">${t("songTuningFieldLabel")}</label><input id="input-song-tuning" type="text" placeholder="Ex: Standard / Eb / Drop D" /></div>
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">${t("songKeyboardPatchLabel")}</label><input id="input-song-keyboard-patch" type="text" placeholder="Ex: MainStage Piano+Pad" /></div>
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">${t("songCountInLabel")}</label><input id="input-song-intro-count" type="number" min="0" max="16" placeholder="4" /></div>
            <div class="stack" style="gap:0.3rem;"><label class="label-muted">${t("songVocalNotesLabel")}</label><textarea id="input-song-vocal-notes" style="width:100%; min-height:100px; background:rgba(0,0,0,0.2); border:1px solid var(--border); color:white; padding:1rem; border-radius:8px; font-family:inherit;" placeholder="${t("songVocalNotesPlaceholder")}"></textarea></div>
          </div>
        </div>
      </div>
    </div>
  `;
}
