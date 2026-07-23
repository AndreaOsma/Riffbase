/**
 * Settings screen layout: tabbed panels + pinned MIDI / members blocks.
 */

import { APP_RUNTIME } from "../config";
import { t } from "../i18n";
import { escapeHtml } from "../utils/sanitize";

/** Options that actually affect runtime today (see settings_io + registry). */
function advancedWorkspacePanel(): string {
  const songsAndNaming = `
      <details class="settings-details">
        <summary>${t("settingsAdvSummarySongs")}</summary>
        <div class="settings-details-body settings-fields-grid">
          <label class="settings-field"><span>${t("settingsAdvNamingPrefix")}</span><input id="adv-naming-title-prefix" type="text" placeholder="[LIVE] " /></label>
          <label class="settings-field"><span>${t("settingsAdvNamingSlug")}</span>
            <select id="adv-naming-slug-style">
              <option value="kebab">${t("settingsOptionKebab")}</option>
              <option value="snake">${t("settingsOptionSnake")}</option>
            </select>
          </label>
          <label class="settings-field settings-field--check"><span><input id="adv-naming-strict-duplicates" type="checkbox" /> ${t("settingsAdvNamingStrict")}</span></label>
        </div>
      </details>`;

  const permissions = `
      <details class="settings-details">
        <summary>${t("settingsAdvSummaryPerms")}</summary>
        <div class="settings-details-body">
          <label class="settings-field settings-field--wide"><span>${t("settingsAdvTplEvent")}</span><textarea id="adv-template-event" rows="2" placeholder="${escapeHtml(t("settingsAdvTplEventHint"))}"></textarea></label>
          <div class="settings-check-row">
            <label class="settings-field settings-field--check"><span><input id="adv-module-hide-scores" type="checkbox" /> ${t("settingsAdvHideScoresModule")}</span></label>
          </div>
        </div>
      </details>`;

  const saasExtras =
    APP_RUNTIME === "saas"
      ? `
      <details class="settings-details">
        <summary>${t("settingsAdvLicensingSaaS")}</summary>
        <div class="settings-details-body settings-fields-grid">
          <label class="settings-field"><span>${t("settingsAdvLicRights")}</span><input id="adv-lic-rights-owner" type="text" /></label>
          <label class="settings-field"><span>${t("settingsAdvLicEmail")}</span><input id="adv-lic-contact-email" type="email" /></label>
          <label class="settings-field"><span>${t("settingsAdvLicPro")}</span><input id="adv-lic-pro" type="text" placeholder="${t("settingsPlaceholderLicPro")}" /></label>
          <label class="settings-field settings-field--wide"><span>${t("settingsAdvLicNotes")}</span><textarea id="adv-lic-notes-default" rows="2"></textarea></label>
          <label class="settings-field settings-field--check"><span><input id="adv-role-viewer-export" type="checkbox" /> ${t("settingsAdvRoleViewerExport")}</span></label>
        </div>
      </details>
      <input id="adv-retention-monthly-export" type="hidden" />
      `
      : `
      <input id="adv-lic-rights-owner" type="hidden" />
      <input id="adv-lic-contact-email" type="hidden" />
      <input id="adv-lic-pro" type="hidden" />
      <textarea id="adv-lic-notes-default" style="display:none;"></textarea>
      <input id="adv-role-viewer-export" type="hidden" />
      <input id="adv-retention-monthly-export" type="hidden" />
      `;

  return `
      <p class="settings-section-hint settings-workspace-hint">${t("settingsWorkspaceActiveHint")}</p>
      ${songsAndNaming}
      ${permissions}
      ${saasExtras}
      <div class="settings-actions">
        <button class="btn btn-primary" id="btn-advanced-save" type="button">${t("settingsAdvSave")}</button>
      </div>`;
}

export function buildSettingsMainViewMarkup(): string {
  return `
  <div class="settings-page">
    <header class="settings-page-header">
      <h1>${t("settingsTitle")}</h1>
      <p class="page-subtitle settings-page-subtitle">${t("settingsSubtitleShort")}</p>
    </header>

    <nav class="settings-tabs" role="tablist" aria-label="${escapeHtml(t("settingsTitle"))}">
      <button type="button" class="settings-tab is-active" role="tab" aria-selected="true" data-settings-tab="appearance">${t("settingsTabAppearance")}</button>
      <button type="button" class="settings-tab" role="tab" aria-selected="false" data-settings-tab="workspace" id="settings-tab-workspace">${t("settingsTabWorkspace")}</button>
    </nav>

    <div class="settings-tab-panels">
      <div class="settings-tab-panel" data-settings-panel="appearance" role="tabpanel">
        <div class="panel settings-card">
          <section class="settings-section">
            <h2 class="settings-section-title">${t("settingsBrandTitle")}</h2>
            <p class="settings-section-hint">${t("settingsBrandHelp")}</p>
            <div class="settings-fields">
              <label class="settings-field"><span>${t("settingsBandName")}</span><input id="settings-band-name" type="text" maxlength="120" placeholder="${t("settingsPlaceholderBand")}" /></label>
              <label class="settings-field"><span>${t("settingsTopbarTitle")}</span><input id="settings-brand-title" type="text" maxlength="120" placeholder="${t("settingsPlaceholderBand")}" /></label>
            </div>
          </section>

          <section class="settings-section">
            <h2 class="settings-section-title">${t("settingsThemeTitle")}</h2>
            <p class="settings-section-hint">${t("settingsThemeHelp")}</p>
            <label class="settings-field"><span>${t("settingsThemeLabel")}</span>
              <select id="settings-theme-preset">
                <option value="dark">${t("settingsThemeOptDark")}</option>
                <option value="light">${t("settingsThemeOptLight")}</option>
                <option value="midnight">${t("settingsThemeOptMidnight")}</option>
                <option value="sunset">${t("settingsThemeOptSunset")}</option>
                <option value="forest">${t("settingsThemeOptForest")}</option>
                <option value="custom">${t("settingsThemeOptCustom")}</option>
              </select>
            </label>
            <div id="settings-theme-custom-grid" class="settings-theme-custom" hidden>
              <label class="settings-field"><span>${t("settingsColorBg")}</span><input type="text" id="theme-bg" placeholder="#0a0f1a" /></label>
              <label class="settings-field"><span>${t("settingsColorSurface")}</span><input type="text" id="theme-surface" placeholder="rgba(...)" /></label>
              <label class="settings-field"><span>${t("settingsColorBorder")}</span><input type="text" id="theme-border" placeholder="rgba(...)" /></label>
              <label class="settings-field"><span>${t("settingsColorText")}</span><input type="text" id="theme-text" placeholder="#f1f5f9" /></label>
              <label class="settings-field"><span>${t("settingsColorMuted")}</span><input type="text" id="theme-muted" placeholder="rgba(...)" /></label>
              <label class="settings-field"><span>${t("settingsColorAccent")}</span><input type="text" id="theme-accent" placeholder="#e11d48" /></label>
              <label class="settings-field"><span>${t("settingsColorAccentDim")}</span><input type="text" id="theme-accent-dim" placeholder="#be123c" /></label>
              <label class="settings-field"><span>${t("settingsColorWave")}</span><input type="text" id="theme-wave" placeholder="#312e81" /></label>
            </div>
          </section>

          <section class="settings-section">
            <h2 class="settings-section-title">${t("settingsFaviconTitle")}</h2>
            <p class="settings-section-hint">${t("settingsFaviconHelp")}</p>
            <div class="settings-fields">
              <label class="settings-field settings-field--inline">
                <span>${t("settingsFaviconEmoji")}</span>
                <input id="settings-favicon-emoji" type="text" maxlength="8" placeholder="🎵" />
                <span id="settings-favicon-preview-emoji" class="badge settings-favicon-emoji-preview">🎵</span>
              </label>
              <label class="settings-field"><span>${t("settingsFaviconImageUrl")}</span><input id="settings-favicon-image" type="text" placeholder="https://..." /></label>
              <label class="settings-field settings-field--inline">
                <span>${t("settingsFaviconUpload")}</span>
                <input id="settings-favicon-file" type="file" accept="image/*" />
                <img id="settings-favicon-preview-image" alt="${t("settingsFaviconPreviewAlt")}" class="settings-favicon-img-preview" hidden />
              </label>
            </div>
          </section>

          <p id="settings-branding-hint" class="settings-section-hint settings-branding-hint" hidden></p>
          <div class="settings-actions">
            <button class="btn btn-ghost" type="button" id="btn-favicon-clear-image">${t("settingsFaviconClear")}</button>
            <button class="btn btn-primary" type="button" id="btn-branding-save">${t("settingsFaviconSave")}</button>
          </div>
        </div>

        <details class="settings-details settings-details--outer">
          <summary>${t("settingsIdentityVersioningTitle")}</summary>
          <div class="settings-details-body">
            <p class="settings-section-hint">${t("settingsIdentityVersioningHelp")}</p>
            <div class="settings-field-row">
              <input id="settings-brand-version-label" type="text" maxlength="120" placeholder="${t("settingsIdentityVersioningLabelPlaceholder")}" />
              <button class="btn btn-ghost" type="button" id="btn-branding-save-version">${t("settingsIdentityVersioningSaveBtn")}</button>
            </div>
            <div id="settings-brand-versions-list" class="settings-versions-list">
              <p class="settings-section-hint">${t("settingsIdentityVersioningLoading")}</p>
            </div>
          </div>
        </details>
      </div>

      <div class="settings-tab-panel" data-settings-panel="workspace" role="tabpanel" hidden>
        <div class="settings-advanced-stack">
          ${advancedWorkspacePanel()}
        </div>
        ${APP_RUNTIME === "saas" ? `
        <div id="panel-saas-pro-grants" class="panel settings-card" style="margin-top:1rem;">
          <h2 class="settings-section-title" style="margin-top:0;">${t("settingsProGrantsTitle")}</h2>
          <p class="settings-section-hint">${t("settingsProGrantsHelp")}</p>
          <div class="settings-fields">
            <div class="settings-fields-grid">
              <input id="grant-band-key" type="text" placeholder="${t("settingsGrantPlaceholderBandKey")}" />
              <input id="grant-band-name" type="text" placeholder="${t("settingsGrantPlaceholderBandName")}" />
              <input id="grant-contact-email" type="email" placeholder="${t("settingsGrantPlaceholderContactEmail")}" />
            </div>
            <div class="settings-fields-grid">
              <input id="grant-seats" type="number" min="1" max="500" value="5" />
              <input id="grant-starts-at" type="date" />
              <input id="grant-ends-at" type="date" />
            </div>
            <textarea id="grant-note" rows="2" placeholder="${t("settingsGrantPlaceholderNote")}"></textarea>
            <div class="settings-actions">
              <button class="btn btn-primary" type="button" id="btn-create-pro-grant">${t("settingsProGrantCta")}</button>
            </div>
          </div>
          <div id="pro-grants-list" class="settings-versions-list">
            <p class="settings-section-hint">${t("settingsProGrantsLoading")}</p>
          </div>
        </div>
        ` : ""}
      </div>
    </div>

    <aside class="settings-pinned">
      <div id="settings-midi-container" class="panel settings-midi-panel"></div>
      <a class="panel settings-members-card" href="/?view=settings&section=members">
        <div>
          <strong>${t("menuMembers")}</strong>
          <p>${t("settingsMembersCardDesc")}</p>
        </div>
        <span class="settings-members-card-arrow" aria-hidden="true">→</span>
      </a>
    </aside>
  </div>`;
}
