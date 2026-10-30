import { t } from "../../i18n";
import { icon } from "../../utils/icons";

/** Static HTML for the song detail shell (href query uses sid_param). */
export function buildSongProfileHtml(sid_param: string, hideScoresModule = false): string {
  return `
    <div class="song-profile-page">
      <div class="detail-topbar song-profile-topbar">
        <nav class="breadcrumb">
          <a href="/?view=songs">${t("menuSongs")}</a>
          <span>/</span>
          <span>${t("songsCardProfile")}</span>
        </nav>
        <div class="song-profile-header">
          <div id="primary-cover-large" class="song-primary-cover-large song-profile-header__cover" aria-label="${t("songChecklistArt")}"></div>
          <div class="song-profile-header__main">
            <div class="song-profile-header__title-row">
              <h1 id="song-title" class="song-profile-header__title">${t("dashLoading")}</h1>
              <div id="song-profile-title-actions" class="song-profile-header__title-actions"></div>
            </div>
            <div class="song-profile-header__meta">
              <button type="button" id="btn-song-offline" class="btn btn-ghost btn-compact song-profile-offline-btn" title="${t("songOfflineBtn")}">${t("songOfflineBtn")}</button>
              <span id="song-offline-status" class="song-profile-offline-ok" hidden>${icon("checkCircle", { size: 14 })} ${t("songOfflineSuccess")}</span>
              <div class="song-profile-progress" title="${t("songProductionTitle")}">
                <div class="song-profile-progress__track" aria-hidden="true">
                  <div id="song-production-progress" class="song-profile-progress__fill"></div>
                </div>
                <span id="song-production-label" class="song-profile-progress__label">0%</span>
              </div>
            </div>
            <ul id="song-production-checklist" class="song-chips song-profile-checklist" aria-label="${t("songProductionTitle")}">
              <li id="song-check-lyrics" class="song-chip">${icon("lyrics", { size: 14 })}<span>${t("songLyricsFinalized")}</span></li>
              <li id="song-check-artwork" class="song-chip">${icon("music", { size: 14 })}<span>${t("songChecklistArt")}</span></li>
              <li id="song-check-score" class="song-chip">${icon("score", { size: 14 })}<span>${t("songChecklistScoreTab")}</span></li>
              <li id="song-check-master" class="song-chip">${icon("audio", { size: 14 })}<span>${t("songRecordingTypeMaster")}</span></li>
            </ul>
          </div>
          <aside class="song-profile-header__actions" aria-label="${t("songsCardProfile")}">
            ${hideScoresModule ? "" : `<a class="btn btn-primary btn-compact" href="/?song=${sid_param}">${icon("score", { size: 16 })} ${t("songsOpenScore")}</a>`}
            <button type="button" class="btn btn-quiet btn-compact" id="btn-download-registration-package" title="${t("btnDownloadRegistrationPackageHint")}">${t("btnDownloadRegistrationPackage")}</button>
            <button type="button" class="btn btn-quiet btn-compact" id="btn-archive-song-profile">${t("songArchiveBtn")}</button>
            <button type="button" class="btn btn-danger btn-compact song-profile-delete-btn" id="btn-delete-song-profile">${t("songsDeleteBtn")}</button>
          </aside>
        </div>
      </div>

      <div class="responsive-grid-2 song-profile-grid">
        <div class="stack song-profile-col song-profile-col--meta">
          <div class="panel">
            <div class="panel-head-row">
              <h2 class="panel-head-title">${t("songChecklistArt")}</h2>
              <button type="button" class="btn btn-ghost btn-compact" data-collapse-target="song-section-gallery">${t("songsHide")}</button>
            </div>
            <div id="song-section-gallery">
              <div id="gallery-container" class="song-gallery-grid"></div>
              <div class="stack song-gallery-upload">
                <input type="file" id="input-gallery-file" accept="image/*" />
                <div class="song-gallery-actions">
                  <button type="button" class="btn btn-primary" id="btn-upload-gallery">${t("btnAddImage")}</button>
                  <button type="button" class="btn btn-ghost song-gallery-remove-cover" id="btn-remove-song-cover">${t("songRemoveCoverBtn")}</button>
                </div>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head-row">
              <h2 class="panel-head-title">${t("settingsTitle")}</h2>
              <div class="panel-head-actions">
                <span id="preset-save-status" class="save-status-inline"></span>
                <button type="button" class="btn btn-ghost btn-compact" data-collapse-target="song-section-config">${t("songsHide")}</button>
              </div>
            </div>
            <div id="song-section-config" class="stack song-section-gap-md">
              <div class="stack song-field"><label class="label-muted">${t("songsTypeLabel")}</label><select id="select-song-type"><option value="Original">${t("songsTypeOriginal")}</option><option value="Cover">${t("songsTypeCover")}</option></select></div>
              <div class="stack song-field"><label class="label-muted">${t("songsStatusLabel")}</label><select id="select-published"><option value="0">${t("songsStatusDraft")}</option><option value="1">${t("songsStatusPublished")}</option></select></div>
              <div class="stack song-field"><label class="label-muted">${t("scoreBpmUnit")}</label><input type="number" id="input-song-bpm" placeholder="120" /></div>
              <div class="stack song-field"><label class="label-muted">${t("songDurationLabel")}</label><input type="number" id="input-song-duration" placeholder="210" min="0" /></div>
              <label class="song-checkbox-row">
                <input type="checkbox" id="check-lyrics-final" />
                <span>${t("songLyricsFinalized")}</span>
              </label>
              <div class="stack song-field"><label class="label-muted">${t("songKeyFieldLabel")}</label><input id="input-song-key-center" type="text" placeholder="Ej: Em / F# / Bb" /></div>
              <div class="stack song-field"><label class="label-muted">${t("songCapoLabel")}</label><input id="input-song-capo" type="number" min="0" max="12" placeholder="0" /></div>
              <div class="stack song-field"><label class="label-muted">${t("songTuningFieldLabel")}</label><input id="input-song-tuning" type="text" placeholder="Ej: Standard / Eb / Drop D" /></div>
              <div class="stack song-field"><label class="label-muted">${t("songKeyboardPatchLabel")}</label><input id="input-song-keyboard-patch" type="text" placeholder="Ej: MainStage Piano+Pad" /></div>
              <div class="stack song-field"><label class="label-muted">${t("songCountInLabel")}</label><input id="input-song-intro-count" type="number" min="0" max="16" placeholder="4" /></div>
              <div class="stack song-field"><label class="label-muted">${t("songVocalNotesLabel")}</label><textarea id="input-song-vocal-notes" class="song-textarea" placeholder="${t("songVocalNotesPlaceholder")}"></textarea></div>
              <div class="song-registration-block">
                <h3 class="song-registration-block__title">${t("regSectionTitle")}</h3>
                <p class="song-muted-text">${t("regSectionHint")}</p>
                <div class="stack song-field">
                  <label class="label-muted" for="select-registration-genre">${t("regGenreLabel")}</label>
                  <select id="select-registration-genre">
                    <option value="">${t("regGenrePlaceholder")}</option>
                    <option value="Canción">${t("regGenreSong")}</option>
                    <option value="Pop">Pop</option>
                    <option value="Rock">Rock</option>
                    <option value="Folk">Folk</option>
                    <option value="Metal">Metal</option>
                    <option value="Hip-hop">Hip-hop</option>
                    <option value="Jazz">Jazz</option>
                    <option value="Electrónica">${t("regGenreElectronic")}</option>
                    <option value="Otro">${t("regGenreOther")}</option>
                  </select>
                </div>
                <div class="song-muted-text">${t("regAuthorsLabel")}</div>
                <div id="song-registration-authors-list"></div>
                <button type="button" class="btn btn-ghost btn-compact" id="btn-add-registration-author">+ ${t("regAuthorAdd")}</button>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head-row">
              <h2 class="panel-head-title">${t("songRelatedTitle")}</h2>
              <button type="button" class="btn btn-ghost btn-compact" data-collapse-target="song-section-relations">${t("songsHide")}</button>
            </div>
            <div id="song-section-relations">
              <div id="song-relations" class="stack song-section-gap-sm">${t("songRelatedLoading")}</div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head-row">
              <h2 class="panel-head-title">${t("songVersionHistoryTitle")}</h2>
              <button type="button" class="btn btn-ghost btn-compact" data-collapse-target="song-section-history">${t("songsHide")}</button>
            </div>
            <div id="song-section-history">
              <div id="song-history-list" class="stack song-section-gap-xs"></div>
            </div>
          </div>
        </div>

        <div class="stack song-profile-col song-profile-col--work">
          <div class="panel">
            <div class="panel-head-row">
              <h2 class="panel-head-title">${t("songChecklistLyrics")}</h2>
              <div class="panel-head-actions">
                <span id="save-status" class="save-status"></span>
                <button type="button" class="btn btn-ghost btn-compact" data-collapse-target="song-section-lyrics">${t("songsHide")}</button>
                <button type="button" id="btn-add-section" class="btn btn-ghost btn-compact">${icon("plus", { size: 16 })} ${t("songSectionLabel")}</button>
              </div>
            </div>
            <div id="song-section-lyrics" class="stack song-section-gap-md">
              <div id="lyrics-sections" class="stack song-section-gap-sm"></div>
              <button type="button" id="btn-open-teleprompter" class="btn btn-ghost">${icon("play", { size: 16 })} ${t("scoreTeleprompter")}</button>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head-row">
              <h2 class="panel-head-title">${t("songRecordingsTitle")}</h2>
              <button type="button" class="btn btn-ghost btn-compact" data-collapse-target="song-section-recordings">${t("songsHide")}</button>
            </div>
            <div id="song-section-recordings">
              <div class="song-rec-toolbar">
                <button type="button" id="btn-mic-record" class="btn btn-ghost btn-compact song-mic-btn">${icon("mic", { size: 16 })} <span class="song-mic-btn__label">${t("songMicRecord")}</span></button>
                <div id="mic-record-status" class="song-mic-status" hidden>
                  <span class="song-mic-dot" aria-hidden="true"></span> ${t("songMicRecording")}
                </div>
                <button type="button" id="btn-toggle-mixer" class="btn btn-ghost btn-compact song-mixer-toggle">${icon("settings", { size: 16 })} ${t("mixerTitle")}</button>
              </div>

              <div id="song-mixer-area" class="panel song-mixer-panel" hidden>
                <div class="panel-head-row">
                  <h3 class="panel-head-title panel-head-title--sm">${t("mixerTitle")}</h3>
                  <div class="panel-head-actions">
                    <button type="button" id="btn-mixer-play-all" class="btn btn-primary btn-compact">${icon("play", { size: 16 })} ${t("mixerPlayAll")}</button>
                    <button type="button" id="btn-mixer-pause-all" class="btn btn-ghost btn-compact">${t("mixerPauseAll")}</button>
                    <button type="button" id="btn-mixer-mute-all" class="btn btn-ghost btn-compact">${t("mixerMuteAll")}</button>
                  </div>
                </div>
                <div id="mixer-tracks-list" class="stack song-section-gap-sm"></div>
              </div>

              <div id="song-comments-area" class="panel song-comments-panel">
                <h3 class="panel-head-title panel-head-title--sm">${t("songProductionNotes")}</h3>
                <div id="song-comments-list" class="stack song-section-gap-xs"></div>
                <div class="song-comment-form">
                  <input id="input-song-comment" type="text" placeholder="${t("songProductionNotePlaceholder")}" aria-label="${t("songProductionNotes")}" />
                  <button type="button" id="btn-add-song-comment" class="btn btn-ghost btn-compact">${t("songProductionAddNote")}</button>
                </div>
              </div>

              <div id="recordings-list" class="stack song-section-gap-xs song-recordings-list"></div>
              <details class="song-add-recording">
                <summary class="btn btn-ghost btn-compact">${icon("plus", { size: 16 })} ${t("songAddRecording")}</summary>
                <div class="song-add-recording__body">
                  <fieldset class="song-upload-recording">
                    <legend>${t("songAddFromFile")}</legend>
                    <input type="text" id="input-recording-label" placeholder="${t("songMicSavePlaceholder")}..." aria-label="${t("songRecordingNameLabel")}" />
                    <select id="input-recording-type" aria-label="${t("songRecordingTypeLabel")}">
                      <option value="take">${t("songRecordingTypeTake")}</option>
                      <option value="rehearsal">${t("songRecordingTypeRehearsal")}</option>
                      <option value="reference">${t("songRecordingTypeReference")}</option>
                      <option value="master">${t("songRecordingTypeMaster")}</option>
                      <option value="backing">${t("songRecordingTypeBacking")}</option>
                      <option value="stem">${t("songRecordingTypeStem")}</option>
                    </select>
                    <input type="file" id="input-recording-file" accept="audio/*" aria-label="${t("songRecordingFileLabel")}" />
                    <button type="button" class="btn btn-primary" id="btn-upload-recording">${icon("upload", { size: 16 })} ${t("btnUploadAudio")}</button>
                  </fieldset>
                  <fieldset>
                    <legend>YouTube</legend>
                    <input type="url" id="input-recording-youtube-url" placeholder="https://www.youtube.com/watch?v=..." aria-label="${t("songYoutubeUrlLabel")}" />
                    <button type="button" class="btn btn-ghost" id="btn-link-recording-youtube">${t("songLinkYoutubeBtn")}</button>
                  </fieldset>
                  <fieldset>
                    <legend>Google Drive</legend>
                    <input type="text" id="input-recording-drive-url" placeholder="${t("songDriveLinkPh")}" aria-label="${t("songDriveLinkPh")}" />
                    <div class="song-add-recording__row">
                      <button type="button" class="btn btn-ghost" id="btn-connect-drive">${t("songDriveConnectBtn")}</button>
                      <button type="button" class="btn btn-ghost" id="btn-link-recording-drive">${t("songDriveLinkBtn")}</button>
                    </div>
                  </fieldset>
                </div>
              </details>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head-row">
              <h2 class="panel-head-title">${t("toneBridgePanelTitle")}</h2>
              <div class="panel-head-actions">
                <button type="button" class="btn btn-ghost btn-compact" data-collapse-target="song-section-tone-bridge">${t("songsHide")}</button>
              </div>
            </div>
            <div id="song-section-tone-bridge">
              <div id="tone-bridge-host"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}
