/**
 * Large static HTML fragments for the settings screen layout.
 */

import { APP_RUNTIME } from "../config";
import { t } from "../i18n";

export function buildSettingsMainViewMarkup(): string {
  return `
  <div class="page-header">
    <h1>${t("settingsTitle")}</h1>
  </div>
  <p class="page-subtitle">${t("settingsSubtitle")}</p>
  <div class="panel" style="margin-bottom:1rem;">
    <h2 style="margin-top:0;">${t("settingsBrandTitle")}</h2>
    <p style="margin-top:0; font-size:0.83rem; color:var(--muted);">${t("settingsBrandHelp")}</p>
    <div class="stack" style="gap:0.5rem;">
      <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap;">
        <label style="font-size:0.8rem; min-width:130px;">${t("settingsBandName")}</label>
        <input id="settings-band-name" type="text" maxlength="120" placeholder="BAND" style="flex:1; min-width:220px;" />
      </div>
      <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap;">
        <label style="font-size:0.8rem; min-width:130px;">${t("settingsTopbarTitle")}</label>
        <input id="settings-brand-title" type="text" maxlength="120" placeholder="BAND" style="flex:1; min-width:220px;" />
      </div>
      <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap;">
        <label style="font-size:0.8rem; min-width:130px;">Instagram embed</label>
        <input id="settings-instagram-embed-url" type="url" maxlength="2000" placeholder="https://www.instagram.com/..." style="flex:1; min-width:220px;" />
      </div>
    </div>
  </div>
  <div class="panel" style="margin-bottom:1rem;">
    <h2 style="margin-top:0;">${t("settingsThemeTitle")}</h2>
    <p style="margin-top:0; font-size:0.83rem; color:var(--muted);">${t("settingsThemeHelp")}</p>
    <div class="stack" style="gap:0.5rem;">
      <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap;">
        <label style="font-size:0.8rem; min-width:130px;">${t("settingsThemeLabel")}</label>
        <select id="settings-theme-preset" style="min-width:220px;">
          <option value="dark">${t("settingsThemeOptDark")}</option>
          <option value="light">${t("settingsThemeOptLight")}</option>
          <option value="midnight">${t("settingsThemeOptMidnight")}</option>
          <option value="sunset">${t("settingsThemeOptSunset")}</option>
          <option value="forest">${t("settingsThemeOptForest")}</option>
          <option value="custom">${t("settingsThemeOptCustom")}</option>
        </select>
      </div>
      <div id="settings-theme-custom-grid" style="display:none; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap:0.55rem;">
        <label style="font-size:0.78rem;">${t("settingsColorBg")} <input type="text" id="theme-bg" placeholder="#17090e" /></label>
        <label style="font-size:0.78rem;">${t("settingsColorSurface")} <input type="text" id="theme-surface" placeholder="rgba(...)" /></label>
        <label style="font-size:0.78rem;">${t("settingsColorBorder")} <input type="text" id="theme-border" placeholder="rgba(...)" /></label>
        <label style="font-size:0.78rem;">${t("settingsColorText")} <input type="text" id="theme-text" placeholder="#f6f2ef" /></label>
        <label style="font-size:0.78rem;">${t("settingsColorMuted")} <input type="text" id="theme-muted" placeholder="rgba(...)" /></label>
        <label style="font-size:0.78rem;">${t("settingsColorAccent")} <input type="text" id="theme-accent" placeholder="#b22a4f" /></label>
        <label style="font-size:0.78rem;">${t("settingsColorAccentDim")} <input type="text" id="theme-accent-dim" placeholder="#741a34" /></label>
        <label style="font-size:0.78rem;">${t("settingsColorWave")} <input type="text" id="theme-wave" placeholder="#64172c" /></label>
      </div>
    </div>
  </div>
  <div class="panel" style="margin-bottom:1rem;">
    <h2 style="margin-top:0;">${t("settingsFaviconTitle")}</h2>
    <p style="margin-top:0; font-size:0.83rem; color:var(--muted);">${t("settingsFaviconHelp")}</p>
    <div class="stack" style="gap:0.5rem;">
      <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap;">
        <label style="font-size:0.8rem; min-width:130px;">${t("settingsFaviconEmoji")}</label>
        <input id="settings-favicon-emoji" type="text" maxlength="8" placeholder="🎵" style="max-width:120px;" />
        <span id="settings-favicon-preview-emoji" class="badge" style="font-size:1rem; min-width:34px; text-align:center;">🎵</span>
      </div>
      <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap;">
        <label style="font-size:0.8rem; min-width:130px;">${t("settingsFaviconImageUrl")}</label>
        <input id="settings-favicon-image" type="text" placeholder="https://..." style="flex:1; min-width:220px;" />
      </div>
      <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap;">
        <label style="font-size:0.8rem; min-width:130px;">${t("settingsFaviconUpload")}</label>
        <input id="settings-favicon-file" type="file" accept="image/*" />
        <img id="settings-favicon-preview-image" alt="${t("settingsFaviconPreviewAlt")}" style="display:none; width:24px; height:24px; border-radius:4px; object-fit:cover; border:1px solid var(--border);" />
      </div>
    </div>
    <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:0.9rem;">
      <button class="btn btn-ghost" id="btn-favicon-clear-image">${t("settingsFaviconClear")}</button>
      <button class="btn btn-primary" id="btn-branding-save">${t("settingsFaviconSave")}</button>
    </div>
  </div>
  <div class="panel" style="margin-bottom:1rem;">
    <h2 style="margin-top:0;">${t("settingsAdvancedTitle")}</h2>
    <p style="margin-top:0; font-size:0.83rem; color:var(--muted);">${t("settingsAdvancedHelp")}</p>
    <div class="stack" style="gap:0.55rem;">
      <details class="panel" style="padding:0.65rem;" open>
        <summary style="cursor:pointer; font-weight:700;">${t("settingsAdvSummaryRegional")}</summary>
        <div style="display:grid; margin-top:0.6rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap:0.55rem;">
          <label style="font-size:0.78rem;">${t("settingsAdvWorkflowStatuses")}<input id="adv-workflow-song-statuses" type="text" placeholder="draft,review,approved,published" /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvRegionalTz")}<input id="adv-regional-timezone" type="text" placeholder="Europe/Madrid" /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvRegionalDate")}<input id="adv-regional-date-format" type="text" placeholder="YYYY-MM-DD" /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvRegionalTime")}
            <select id="adv-regional-time-format">
              <option value="24h">24h</option>
              <option value="12h">12h</option>
            </select>
          </label>
          <label style="font-size:0.78rem;">${t("settingsAdvRegionalLocale")}
            <select id="adv-regional-locale">
              <option value="es">es</option>
              <option value="en">en</option>
            </select>
          </label>
          <label style="font-size:0.78rem;">${t("settingsAdvNamingPrefix")}<input id="adv-naming-title-prefix" type="text" placeholder="[LIVE] " /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvNamingSlug")}
            <select id="adv-naming-slug-style">
              <option value="kebab">kebab</option>
              <option value="snake">snake</option>
            </select>
          </label>
        </div>
        <div style="margin-top:0.5rem;">
          <label style="font-size:0.78rem; display:flex; gap:0.4rem; align-items:center;"><input id="adv-naming-strict-duplicates" type="checkbox" /> ${t("settingsAdvNamingStrict")}</label>
        </div>
      </details>
      <details class="panel" style="padding:0.65rem;">
        <summary style="cursor:pointer; font-weight:700;">${t("settingsAdvNotifRetention")}</summary>
        <div style="display:grid; margin-top:0.6rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap:0.55rem;">
          <label style="font-size:0.78rem;">${t("settingsAdvNotifReminder")}<input id="adv-notif-reminder-hours" type="number" min="1" max="168" /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvNotifWebhook")}<input id="adv-notif-webhook-url" type="text" placeholder="https://..." /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvRetentionDays")}<input id="adv-retention-days" type="number" min="1" max="3650" /></label>
        </div>
        <div style="display:flex; margin-top:0.5rem; gap:0.9rem; flex-wrap:wrap; align-items:center;">
          <label style="font-size:0.78rem; display:flex; gap:0.4rem; align-items:center;"><input id="adv-notif-enabled" type="checkbox" /> ${t("settingsAdvNotifEnabled")}</label>
          ${APP_RUNTIME === "saas"
            ? `<label style="font-size:0.78rem; display:flex; gap:0.4rem; align-items:center;"><input id="adv-retention-monthly-export" type="checkbox" /> ${t("settingsAdvRetentionMonthlyExport")}</label>`
            : `<input id="adv-retention-monthly-export" type="hidden" />`
          }
        </div>
      </details>
      <details class="panel" style="padding:0.65rem;">
        <summary style="cursor:pointer; font-weight:700;">${t("settingsAdvTemplatesPerms")}</summary>
        <div style="display:grid; margin-top:0.6rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap:0.55rem;">
          <label style="font-size:0.78rem;">${t("settingsAdvTplEvent")}<textarea id="adv-template-event" rows="2"></textarea></label>
          <label style="font-size:0.78rem;">${t("settingsAdvTplSetlist")}<textarea id="adv-template-setlist" rows="2"></textarea></label>
          <label style="font-size:0.78rem;">${t("settingsAdvTplContract")}<textarea id="adv-template-contract" rows="3"></textarea></label>
        </div>
        <div style="display:flex; margin-top:0.5rem; gap:0.9rem; flex-wrap:wrap; align-items:center;">
          ${APP_RUNTIME === "saas"
            ? `<label style="font-size:0.78rem; display:flex; gap:0.4rem; align-items:center;"><input id="adv-role-viewer-export" type="checkbox" /> ${t("settingsAdvRoleViewerExport")}</label>`
            : `<input id="adv-role-viewer-export" type="hidden" />`
          }
          <label style="font-size:0.78rem; display:flex; gap:0.4rem; align-items:center;"><input id="adv-role-member-events" type="checkbox" /> ${t("settingsAdvRoleMemberEvents")}</label>
          <label style="font-size:0.78rem; display:flex; gap:0.4rem; align-items:center;"><input id="adv-role-member-setlists" type="checkbox" /> ${t("settingsAdvRoleMemberSetlists")}</label>
          <label style="font-size:0.78rem; display:flex; gap:0.4rem; align-items:center;"><input id="adv-module-hide-scores" type="checkbox" /> ${t("settingsAdvHideScoresModule")}</label>
        </div>
      </details>
      <details class="panel" style="padding:0.65rem;">
        <summary style="cursor:pointer; font-weight:700;">${t("settingsAdvBrandingExt")}</summary>
        <div style="display:grid; margin-top:0.6rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap:0.55rem;">
          <label style="font-size:0.78rem;">${t("settingsAdvBrandLogoLight")}<input id="adv-brand-logo-light" type="text" placeholder="https://..." /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvBrandLogoDark")}<input id="adv-brand-logo-dark" type="text" placeholder="https://..." /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvBrandOg")}<input id="adv-brand-og-image" type="text" placeholder="https://..." /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvBrandLegal")}<textarea id="adv-brand-legal-footer" rows="2"></textarea></label>
        </div>
      </details>
      ${APP_RUNTIME === "saas" ? `
      <details class="panel" style="padding:0.65rem;">
        <summary style="cursor:pointer; font-weight:700;">${t("settingsAdvLicensingSaaS")}</summary>
        <div style="display:grid; margin-top:0.6rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap:0.55rem;">
          <label style="font-size:0.78rem;">${t("settingsAdvLicRights")}<input id="adv-lic-rights-owner" type="text" /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvLicEmail")}<input id="adv-lic-contact-email" type="email" /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvLicPro")}<input id="adv-lic-pro" type="text" placeholder="SGAE/BMI/ASCAP" /></label>
          <label style="font-size:0.78rem;">${t("settingsAdvLicNotes")}<textarea id="adv-lic-notes-default" rows="2"></textarea></label>
        </div>
      </details>
      ` : `
      <input id="adv-lic-rights-owner" type="hidden" />
      <input id="adv-lic-contact-email" type="hidden" />
      <input id="adv-lic-pro" type="hidden" />
      <textarea id="adv-lic-notes-default" style="display:none;"></textarea>
      `}
      ${APP_RUNTIME === "saas" ? `
      <div style="display:flex; gap:0.9rem; flex-wrap:wrap; align-items:center;">
        <label style="font-size:0.78rem;">${t("settingsAdvSaasGiftSeats")}<input id="adv-saas-gift-seats" type="number" min="1" max="500" /></label>
        <label style="font-size:0.78rem;">${t("settingsAdvSaasGiftDuration")}<input id="adv-saas-gift-duration-days" type="number" min="1" max="3650" /></label>
        <label style="font-size:0.78rem; display:flex; gap:0.4rem; align-items:center; margin-top:1.1rem;"><input id="adv-saas-gift-auto-expire" type="checkbox" /> ${t("settingsAdvSaasGiftAutoExpire")}</label>
      </div>
      ` : ""}
      <div style="display:flex; justify-content:flex-end;">
        <button class="btn btn-primary" id="btn-advanced-save">${t("settingsAdvSave")}</button>
      </div>
    </div>
  </div>
  ${APP_RUNTIME === "saas" ? `
  <div id="panel-saas-pro-grants" class="panel" style="margin-bottom:1rem;">
    <h2 style="margin-top:0;">${t("settingsProGrantsTitle")}</h2>
    <p style="margin-top:0; font-size:0.83rem; color:var(--muted);">${t("settingsProGrantsHelp")}</p>
    <div class="stack" style="gap:0.55rem;">
      <div style="display:flex; gap:0.75rem; flex-wrap:wrap;">
        <input id="grant-band-key" type="text" placeholder="band-key" style="flex:1; min-width:170px;" />
        <input id="grant-band-name" type="text" placeholder="${t("settingsGrantPlaceholderBandName")}" style="flex:1; min-width:170px;" />
        <input id="grant-contact-email" type="email" placeholder="contacto@banda.com" style="flex:1; min-width:180px;" />
      </div>
      <div style="display:flex; gap:0.75rem; flex-wrap:wrap; align-items:center;">
        <input id="grant-seats" type="number" min="1" max="500" value="5" style="max-width:120px;" />
        <input id="grant-starts-at" type="date" style="min-width:160px;" />
        <input id="grant-ends-at" type="date" style="min-width:160px;" />
      </div>
      <textarea id="grant-note" rows="2" placeholder="${t("settingsGrantPlaceholderNote")}" style="width:100%;"></textarea>
      <div style="display:flex; justify-content:flex-end;">
        <button class="btn btn-primary" id="btn-create-pro-grant">${t("settingsProGrantCta")}</button>
      </div>
    </div>
    <div id="pro-grants-list" class="stack" style="margin-top:0.8rem; gap:0.55rem;">
      <p style="color:var(--muted); margin:0;">${t("settingsProGrantsLoading")}</p>
    </div>
  </div>
  ` : ""}
  <div class="stack" style="gap:0.8rem;">
    <a class="panel" href="/?view=settings&section=members" style="text-decoration:none; display:flex; justify-content:space-between; align-items:center;">
      <div>
        <strong style="color:white;">${t("menuMembers")}</strong>
        <p style="margin:0.25rem 0 0; font-size:0.8rem; color:var(--muted);">${t("settingsMembersCardDesc")}</p>
      </div>
      <span>→</span>
    </a>
  </div>
  `;
}
