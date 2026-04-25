/**
 * Settings screen logic: branding, theme, advanced JSON, members, Pro grants.
 */

import { t } from "../i18n";
import { APP_RUNTIME, API_RUNTIME_FEATURES, API_SETTINGS } from "../config";
import { fetchJson } from "../utils/http";
import { showToast } from "../utils/toast";
import { escapeHtml } from "../utils/sanitize";
import { buildSettingsMainViewMarkup } from "./settings-page-markup";
import type { AdvancedSettings, BrandingSettings, ProGrantRow, ThemeCustom, ThemePreset } from "../types/studio";
import {
  applyRuntimeBranding,
  applyThemePreset,
  parseThemeCustom,
  type RuntimeBranding,
} from "../app/theme-branding";

export function mountSettingsMainView(cont: HTMLElement, runtimeBranding: RuntimeBranding): void {
  cont.innerHTML = buildSettingsMainViewMarkup();
const emojiInput = document.getElementById("settings-favicon-emoji") as HTMLInputElement | null;
const imageInput = document.getElementById("settings-favicon-image") as HTMLInputElement | null;
const fileInput = document.getElementById("settings-favicon-file") as HTMLInputElement | null;
const previewEmoji = document.getElementById("settings-favicon-preview-emoji") as HTMLElement | null;
const previewImage = document.getElementById("settings-favicon-preview-image") as HTMLImageElement | null;
const bandNameInput = document.getElementById("settings-band-name") as HTMLInputElement | null;
const brandTitleInput = document.getElementById("settings-brand-title") as HTMLInputElement | null;
const instagramEmbedInput = document.getElementById("settings-instagram-embed-url") as HTMLInputElement | null;
const themePresetInput = document.getElementById("settings-theme-preset") as HTMLSelectElement | null;
const customThemeGrid = document.getElementById("settings-theme-custom-grid") as HTMLElement | null;
const customThemeInputs = {
  bg: document.getElementById("theme-bg") as HTMLInputElement | null,
  surface: document.getElementById("theme-surface") as HTMLInputElement | null,
  border: document.getElementById("theme-border") as HTMLInputElement | null,
  text: document.getElementById("theme-text") as HTMLInputElement | null,
  muted: document.getElementById("theme-muted") as HTMLInputElement | null,
  accent: document.getElementById("theme-accent") as HTMLInputElement | null,
  accent_dim: document.getElementById("theme-accent-dim") as HTMLInputElement | null,
  wave: document.getElementById("theme-wave") as HTMLInputElement | null
};
const collectCustomTheme = (): ThemeCustom => ({
  bg: (customThemeInputs.bg?.value || "").trim(),
  surface: (customThemeInputs.surface?.value || "").trim(),
  border: (customThemeInputs.border?.value || "").trim(),
  text: (customThemeInputs.text?.value || "").trim(),
  muted: (customThemeInputs.muted?.value || "").trim(),
  accent: (customThemeInputs.accent?.value || "").trim(),
  accent_dim: (customThemeInputs.accent_dim?.value || "").trim(),
  wave: (customThemeInputs.wave?.value || "").trim()
});
const applyCustomThemeToInputs = (theme: ThemeCustom) => {
  (Object.keys(customThemeInputs) as Array<keyof ThemeCustom>).forEach((key) => {
    const input = customThemeInputs[key];
    if (input) input.value = String(theme[key] || "");
  });
};
const toggleCustomThemeVisibility = () => {
  if (!customThemeGrid || !themePresetInput) return;
  customThemeGrid.style.display = themePresetInput.value === "custom" ? "grid" : "none";
};

type SettingsAcl = {
  theme_editable: boolean;
  branding_identity_editable: boolean;
  advanced_editable: boolean;
  saas_grants_editable: boolean;
};
let settingsAcl: SettingsAcl = {
  theme_editable: false,
  branding_identity_editable: false,
  advanced_editable: false,
  saas_grants_editable: false
};
const applyBrandingAclUi = () => {
  const lockId = !settingsAcl.branding_identity_editable;
  const lockTheme = !settingsAcl.theme_editable;
  [bandNameInput, brandTitleInput, instagramEmbedInput, emojiInput, imageInput, fileInput].forEach((el) => {
    if (el) el.disabled = lockId;
  });
  document.getElementById("btn-favicon-clear-image")?.toggleAttribute("disabled", lockId);
  if (themePresetInput) themePresetInput.disabled = lockTheme;
  (Object.keys(customThemeInputs) as Array<keyof ThemeCustom>).forEach((key) => {
    const el = customThemeInputs[key];
    if (el) el.disabled = lockTheme;
  });
  const brandingSave = document.getElementById("btn-branding-save") as HTMLButtonElement | null;
  if (brandingSave) {
    brandingSave.disabled = !(settingsAcl.theme_editable || settingsAcl.branding_identity_editable);
  }
};

const refreshPreview = () => {
  const emoji = (emojiInput?.value || "").trim() || "🎵";
  const image = (imageInput?.value || "").trim();
  if (previewEmoji) previewEmoji.textContent = emoji;
  if (previewImage) {
    if (image) {
      previewImage.style.display = "inline-block";
      previewImage.src = image;
    } else {
      previewImage.style.display = "none";
      previewImage.src = "";
    }
  }
};
fetchJson<BrandingSettings>(`${API_SETTINGS}/branding`, { credentials: "same-origin" }).then((settings) => {
  if (bandNameInput) bandNameInput.value = String(settings.band_name || "").trim() || runtimeBranding.bandName;
  if (brandTitleInput) brandTitleInput.value = String(settings.brand_title || "").trim() || runtimeBranding.brandTitle;
  if (themePresetInput) themePresetInput.value = (settings.theme_preset || "dark");
  applyCustomThemeToInputs(settings.theme_custom || parseThemeCustom(settings.theme_custom_json));
  toggleCustomThemeVisibility();
  if (emojiInput) emojiInput.value = String(settings.favicon_emoji || "").trim() || "🎵";
  if (imageInput) imageInput.value = String(settings.favicon_image_url || "").trim();
  if (instagramEmbedInput) instagramEmbedInput.value = String(settings.instagram_embed_url || "").trim();
  refreshPreview();
}).catch(() => {
  if (bandNameInput && !bandNameInput.value) bandNameInput.value = runtimeBranding.bandName;
  if (brandTitleInput && !brandTitleInput.value) brandTitleInput.value = runtimeBranding.brandTitle;
  if (themePresetInput && !themePresetInput.value) themePresetInput.value = "dark";
  toggleCustomThemeVisibility();
  if (emojiInput && !emojiInput.value) emojiInput.value = "🎵";
  refreshPreview();
});
emojiInput?.addEventListener("input", refreshPreview);
imageInput?.addEventListener("input", refreshPreview);
themePresetInput?.addEventListener("change", () => {
  toggleCustomThemeVisibility();
  applyThemePreset((themePresetInput.value as ThemePreset) || "dark", collectCustomTheme());
});
(Object.keys(customThemeInputs) as Array<keyof ThemeCustom>).forEach((key) => {
  customThemeInputs[key]?.addEventListener("input", () => {
    if (themePresetInput?.value === "custom") {
      applyThemePreset("custom", collectCustomTheme());
    }
  });
});
fileInput?.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  if (file.size > 256 * 1024) {
    showToast(t("toastFaviconTooBig"), "error", 1800);
    fileInput.value = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    if (imageInput) imageInput.value = String(reader.result || "");
    refreshPreview();
  };
  reader.readAsDataURL(file);
});
document.getElementById("btn-favicon-clear-image")?.addEventListener("click", () => {
  if (imageInput) imageInput.value = "";
  if (fileInput) fileInput.value = "";
  refreshPreview();
});
document.getElementById("btn-branding-save")?.addEventListener("click", async () => {
  const themePreset = (themePresetInput?.value || "dark") as ThemePreset;
  const themeCustom = collectCustomTheme();
  const fullPayload = {
    band_name: (bandNameInput?.value || "").trim() || null,
    brand_title: (brandTitleInput?.value || "").trim() || null,
    instagram_embed_url: (instagramEmbedInput?.value || "").trim() || null,
    theme_preset: themePreset,
    theme_custom: themeCustom,
    favicon_emoji: (emojiInput?.value || "").trim() || "🎵",
    favicon_image_url: (imageInput?.value || "").trim() || null
  };
  if (!settingsAcl.theme_editable && !settingsAcl.branding_identity_editable) {
    showToast(t("toastNoPermSaveBranding"), "error", 2200);
    return;
  }
  const payload =
    settingsAcl.branding_identity_editable
      ? fullPayload
      : { theme_preset: themePreset, theme_custom: themeCustom };
  try {
    const saved = await fetchJson<BrandingSettings>(`${API_SETTINGS}/branding`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload)
    });
    applyRuntimeBranding(runtimeBranding, saved);
    if (bandNameInput) bandNameInput.value = saved.band_name || runtimeBranding.bandName;
    if (brandTitleInput) brandTitleInput.value = saved.brand_title || runtimeBranding.brandTitle;
    if (themePresetInput) themePresetInput.value = saved.theme_preset || themePreset;
    applyCustomThemeToInputs(saved.theme_custom || parseThemeCustom(saved.theme_custom_json));
    toggleCustomThemeVisibility();
    refreshPreview();
    showToast(settingsAcl.branding_identity_editable ? t("toastBrandingSaved") : t("toastThemeSaved"), "success", 1500);
  } catch {
    showToast(t("toastBrandingSaveFail"), "error", 2400);
  }
});

const advInputs = {
  licRightsOwner: document.getElementById("adv-lic-rights-owner") as HTMLInputElement | null,
  licContactEmail: document.getElementById("adv-lic-contact-email") as HTMLInputElement | null,
  licPro: document.getElementById("adv-lic-pro") as HTMLInputElement | null,
  licNotesDefault: document.getElementById("adv-lic-notes-default") as HTMLTextAreaElement | null,
  regionalTimezone: document.getElementById("adv-regional-timezone") as HTMLInputElement | null,
  regionalDateFormat: document.getElementById("adv-regional-date-format") as HTMLInputElement | null,
  regionalTimeFormat: document.getElementById("adv-regional-time-format") as HTMLSelectElement | null,
  regionalLocale: document.getElementById("adv-regional-locale") as HTMLSelectElement | null,
  workflowSongStatuses: document.getElementById("adv-workflow-song-statuses") as HTMLInputElement | null,
  namingTitlePrefix: document.getElementById("adv-naming-title-prefix") as HTMLInputElement | null,
  namingSlugStyle: document.getElementById("adv-naming-slug-style") as HTMLSelectElement | null,
  namingStrictDuplicates: document.getElementById("adv-naming-strict-duplicates") as HTMLInputElement | null,
  notifEnabled: document.getElementById("adv-notif-enabled") as HTMLInputElement | null,
  notifReminderHours: document.getElementById("adv-notif-reminder-hours") as HTMLInputElement | null,
  notifWebhookUrl: document.getElementById("adv-notif-webhook-url") as HTMLInputElement | null,
  retentionDays: document.getElementById("adv-retention-days") as HTMLInputElement | null,
  retentionMonthlyExport: document.getElementById("adv-retention-monthly-export") as HTMLInputElement | null,
  templateEvent: document.getElementById("adv-template-event") as HTMLTextAreaElement | null,
  templateSetlist: document.getElementById("adv-template-setlist") as HTMLTextAreaElement | null,
  templateContract: document.getElementById("adv-template-contract") as HTMLTextAreaElement | null,
  roleViewerExport: document.getElementById("adv-role-viewer-export") as HTMLInputElement | null,
  roleMemberEvents: document.getElementById("adv-role-member-events") as HTMLInputElement | null,
  roleMemberSetlists: document.getElementById("adv-role-member-setlists") as HTMLInputElement | null,
  moduleHideScores: document.getElementById("adv-module-hide-scores") as HTMLInputElement | null,
  brandLogoLight: document.getElementById("adv-brand-logo-light") as HTMLInputElement | null,
  brandLogoDark: document.getElementById("adv-brand-logo-dark") as HTMLInputElement | null,
  brandOgImage: document.getElementById("adv-brand-og-image") as HTMLInputElement | null,
  brandLegalFooter: document.getElementById("adv-brand-legal-footer") as HTMLTextAreaElement | null,
  saasGiftSeats: document.getElementById("adv-saas-gift-seats") as HTMLInputElement | null,
  saasGiftDurationDays: document.getElementById("adv-saas-gift-duration-days") as HTMLInputElement | null,
  saasGiftAutoExpire: document.getElementById("adv-saas-gift-auto-expire") as HTMLInputElement | null
};

const applyAdvancedAclUi = () => {
  const lock = !settingsAcl.advanced_editable;
  const advBtn = document.getElementById("btn-advanced-save") as HTMLButtonElement | null;
  if (advBtn) advBtn.disabled = lock;
  Object.values(advInputs).forEach((el) => {
    if (el && "disabled" in el) (el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).disabled = lock;
  });
};

const loadAdvancedSettings = async () => {
  try {
    const adv = await fetchJson<AdvancedSettings>(`${API_SETTINGS}/advanced`, { credentials: "same-origin" });
    if (advInputs.licRightsOwner) advInputs.licRightsOwner.value = adv.licensing?.rights_owner_default || "";
    if (advInputs.licContactEmail) advInputs.licContactEmail.value = adv.licensing?.contact_email_default || "";
    if (advInputs.licPro) advInputs.licPro.value = adv.licensing?.pro_default || "";
    if (advInputs.licNotesDefault) advInputs.licNotesDefault.value = adv.licensing?.notes_default || "";
    if (advInputs.regionalTimezone) advInputs.regionalTimezone.value = adv.regional?.timezone || "Europe/Madrid";
    if (advInputs.regionalDateFormat) advInputs.regionalDateFormat.value = adv.regional?.date_format || "YYYY-MM-DD";
    if (advInputs.regionalTimeFormat) advInputs.regionalTimeFormat.value = adv.regional?.time_format || "24h";
    if (advInputs.regionalLocale) advInputs.regionalLocale.value = adv.regional?.default_locale || "es";
    if (advInputs.workflowSongStatuses) advInputs.workflowSongStatuses.value = adv.workflow?.song_statuses_csv || "";
    if (advInputs.namingTitlePrefix) advInputs.namingTitlePrefix.value = adv.naming?.song_title_prefix || "";
    if (advInputs.namingSlugStyle) advInputs.namingSlugStyle.value = adv.naming?.slug_style || "kebab";
    if (advInputs.namingStrictDuplicates) advInputs.namingStrictDuplicates.checked = !!adv.naming?.strict_duplicates;
    if (advInputs.notifEnabled) advInputs.notifEnabled.checked = !!adv.notifications?.enabled;
    if (advInputs.notifReminderHours) advInputs.notifReminderHours.value = String(adv.notifications?.reminder_hours_before_event || 24);
    if (advInputs.notifWebhookUrl) advInputs.notifWebhookUrl.value = adv.notifications?.webhook_url || "";
    if (advInputs.retentionDays) advInputs.retentionDays.value = String(adv.retention?.backup_retention_days || 30);
    if (advInputs.retentionMonthlyExport) advInputs.retentionMonthlyExport.checked = !!adv.retention?.monthly_licensing_export_enabled;
    if (advInputs.templateEvent) advInputs.templateEvent.value = adv.templates?.event_default || "";
    if (advInputs.templateSetlist) advInputs.templateSetlist.value = adv.templates?.setlist_default || "";
    if (advInputs.templateContract) advInputs.templateContract.value = adv.templates?.contract_default || "";
    if (advInputs.roleViewerExport) advInputs.roleViewerExport.checked = adv.role_permissions?.viewer_can_export_licensing !== false;
    if (advInputs.roleMemberEvents) advInputs.roleMemberEvents.checked = adv.role_permissions?.member_can_create_events !== false;
    if (advInputs.roleMemberSetlists) advInputs.roleMemberSetlists.checked = adv.role_permissions?.member_can_edit_setlists !== false;
    if (advInputs.moduleHideScores) advInputs.moduleHideScores.checked = !!adv.module_visibility?.hide_scores;
    if (advInputs.brandLogoLight) advInputs.brandLogoLight.value = adv.branding_extended?.logo_light_url || "";
    if (advInputs.brandLogoDark) advInputs.brandLogoDark.value = adv.branding_extended?.logo_dark_url || "";
    if (advInputs.brandOgImage) advInputs.brandOgImage.value = adv.branding_extended?.og_image_url || "";
    if (advInputs.brandLegalFooter) advInputs.brandLegalFooter.value = adv.branding_extended?.legal_footer || "";
    if (advInputs.saasGiftSeats) advInputs.saasGiftSeats.value = String(adv.saas_gifts?.default_seats || 5);
    if (advInputs.saasGiftDurationDays) advInputs.saasGiftDurationDays.value = String(adv.saas_gifts?.default_duration_days || 365);
    if (advInputs.saasGiftAutoExpire) advInputs.saasGiftAutoExpire.checked = adv.saas_gifts?.auto_expire !== false;
    const grantSeatsInput = document.getElementById("grant-seats") as HTMLInputElement | null;
    if (grantSeatsInput) {
      grantSeatsInput.value = String(adv.saas_gifts?.default_seats || 5);
    }
  } catch {
    showToast(t("toastAdvancedLoadFail"), "error", 1700);
  }
};

document.getElementById("btn-advanced-save")?.addEventListener("click", async () => {
  if (!settingsAcl.advanced_editable) {
    showToast(t("toastAdvancedAdminOnly"), "error", 2400);
    return;
  }
  const payload: AdvancedSettings = {
    licensing: {
      rights_owner_default: (advInputs.licRightsOwner?.value || "").trim(),
      contact_email_default: (advInputs.licContactEmail?.value || "").trim(),
      pro_default: (advInputs.licPro?.value || "").trim(),
      notes_default: (advInputs.licNotesDefault?.value || "").trim()
    },
    regional: {
      timezone: (advInputs.regionalTimezone?.value || "").trim(),
      date_format: (advInputs.regionalDateFormat?.value || "").trim(),
      time_format: (advInputs.regionalTimeFormat?.value as "24h" | "12h") || "24h",
      default_locale: (advInputs.regionalLocale?.value as "es" | "en") || "es"
    },
    workflow: {
      song_statuses_csv: (advInputs.workflowSongStatuses?.value || "").trim()
    },
    naming: {
      song_title_prefix: (advInputs.namingTitlePrefix?.value || "").trim(),
      slug_style: (advInputs.namingSlugStyle?.value as "kebab" | "snake") || "kebab",
      strict_duplicates: !!advInputs.namingStrictDuplicates?.checked
    },
    notifications: {
      enabled: !!advInputs.notifEnabled?.checked,
      reminder_hours_before_event: Number(advInputs.notifReminderHours?.value || 24),
      webhook_url: (advInputs.notifWebhookUrl?.value || "").trim()
    },
    retention: {
      backup_retention_days: Number(advInputs.retentionDays?.value || 30),
      monthly_licensing_export_enabled: !!advInputs.retentionMonthlyExport?.checked
    },
    templates: {
      event_default: (advInputs.templateEvent?.value || "").trim(),
      setlist_default: (advInputs.templateSetlist?.value || "").trim(),
      contract_default: (advInputs.templateContract?.value || "").trim()
    },
    role_permissions: {
      viewer_can_export_licensing: !!advInputs.roleViewerExport?.checked,
      member_can_create_events: !!advInputs.roleMemberEvents?.checked,
      member_can_edit_setlists: !!advInputs.roleMemberSetlists?.checked
    },
    module_visibility: {
      hide_scores: !!advInputs.moduleHideScores?.checked
    },
    branding_extended: {
      logo_light_url: (advInputs.brandLogoLight?.value || "").trim(),
      logo_dark_url: (advInputs.brandLogoDark?.value || "").trim(),
      og_image_url: (advInputs.brandOgImage?.value || "").trim(),
      legal_footer: (advInputs.brandLegalFooter?.value || "").trim()
    }
  };
  if (APP_RUNTIME === "saas") {
    payload.saas_gifts = {
      default_seats: Number(advInputs.saasGiftSeats?.value || 5),
      default_duration_days: Number(advInputs.saasGiftDurationDays?.value || 365),
      auto_expire: !!advInputs.saasGiftAutoExpire?.checked
    };
  }
  try {
    await fetchJson(`${API_SETTINGS}/advanced`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload)
    });
    showToast(t("toastAdvancedSaved"), "success", 1400);
  } catch {
    showToast(t("toastAdvancedSaveFail"), "error", 2200);
  }
});

void loadAdvancedSettings();

let loadProGrantsIfPermitted: (() => void) | undefined;
if (APP_RUNTIME === "saas") {
  const grantsListEl = document.getElementById("pro-grants-list");
  const grantBandKey = document.getElementById("grant-band-key") as HTMLInputElement | null;
  const grantBandName = document.getElementById("grant-band-name") as HTMLInputElement | null;
  const grantContactEmail = document.getElementById("grant-contact-email") as HTMLInputElement | null;
  const grantSeats = document.getElementById("grant-seats") as HTMLInputElement | null;
  const grantStartsAt = document.getElementById("grant-starts-at") as HTMLInputElement | null;
  const grantEndsAt = document.getElementById("grant-ends-at") as HTMLInputElement | null;
  const grantNote = document.getElementById("grant-note") as HTMLTextAreaElement | null;

  const renderProGrants = (grants: ProGrantRow[]) => {
    if (!grantsListEl) return;
    if (!grants.length) {
      grantsListEl.innerHTML = `<div class="empty-state"><strong>${t("settingsProGiftsEmptyTitle")}</strong>${t("settingsProGiftsEmptyBody")}</div>`;
      return;
    }
    grantsListEl.innerHTML = grants.map((row) => {
      const isOn = row.is_active_now ? t("settingsGrantStatusActive") : t("settingsGrantStatusInactive");
      const dateRange = `${row.starts_at || t("settingsGrantDateToday")} → ${row.ends_at || t("settingsGrantDateNoEnd")}`;
      return `
        <div class="panel" style="padding:0.7rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.6rem; flex-wrap:wrap;">
            <div>
              <strong>${escapeHtml(row.band_name || row.band_key)}</strong>
              <div style="font-size:0.77rem; color:var(--muted);">${escapeHtml(row.band_key)} · ${escapeHtml(dateRange)} · ${row.seats} seats</div>
              <div style="font-size:0.74rem; color:${row.is_active_now ? "#8bf3b5" : "var(--muted)"};">${isOn}${row.contact_email ? ` · ${escapeHtml(row.contact_email)}` : ""}</div>
              ${row.note ? `<div style="font-size:0.74rem; color:var(--muted); margin-top:0.3rem;">${escapeHtml(row.note)}</div>` : ""}
            </div>
            <div style="display:flex; gap:0.45rem;">
              <button class="btn btn-ghost btn-compact" data-grant-toggle="${row.id}" data-active="${row.active === 1 ? "1" : "0"}">${row.active === 1 ? t("settingsGrantPause") : t("settingsGrantReactivate")}</button>
              <button class="btn btn-ghost btn-compact" data-grant-delete="${row.id}">${t("settingsGrantDelete")}</button>
            </div>
          </div>
        </div>
      `;
    }).join("");
  };

  const loadProGrants = async () => {
    if (!grantsListEl) return;
    try {
      const grants = await fetchJson<ProGrantRow[]>("/api/saas/pro-grants", { credentials: "same-origin" });
      renderProGrants(grants || []);
    } catch {
      grantsListEl.innerHTML = `<p style="color:var(--muted); margin:0;">${t("settingsProGrantsLoadError")}</p>`;
    }
  };
  loadProGrantsIfPermitted = () => {
    void loadProGrants();
  };

  document.getElementById("btn-create-pro-grant")?.addEventListener("click", async () => {
    const bandKey = (grantBandKey?.value || "").trim().toLowerCase();
    if (!bandKey) {
      showToast(t("toastBandKeyRequired"), "error", 1800);
      grantBandKey?.focus();
      return;
    }
    try {
      await fetchJson("/api/saas/pro-grants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          band_key: bandKey,
          band_name: (grantBandName?.value || "").trim() || null,
          contact_email: (grantContactEmail?.value || "").trim() || null,
          seats: Number(grantSeats?.value || 5),
          starts_at: (grantStartsAt?.value || "").trim() || null,
          ends_at: (grantEndsAt?.value || "").trim() || null,
          note: (grantNote?.value || "").trim() || null,
          active: true
        })
      });
      if (grantBandKey) grantBandKey.value = "";
      if (grantBandName) grantBandName.value = "";
      if (grantContactEmail) grantContactEmail.value = "";
      if (grantSeats) grantSeats.value = "5";
      if (grantStartsAt) grantStartsAt.value = "";
      if (grantEndsAt) grantEndsAt.value = "";
      if (grantNote) grantNote.value = "";
      showToast(t("toastProGrantCreated"), "success", 1400);
      await loadProGrants();
    } catch {
      showToast(t("toastProGrantCreateFail"), "error", 2200);
    }
  });

  grantsListEl?.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement;
    const toggleId = target.closest("[data-grant-toggle]") as HTMLElement | null;
    if (toggleId) {
      const id = Number(toggleId.dataset.grantToggle);
      const isActive = toggleId.dataset.active === "1";
      try {
        await fetchJson(`/api/saas/pro-grants/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ active: !isActive })
        });
        showToast(!isActive ? t("toastProLicenseReactivated") : t("toastProLicensePaused"), "success", 1300);
        await loadProGrants();
      } catch {
        showToast(t("toastProGrantUpdateFail"), "error", 1800);
      }
      return;
    }
    const deleteId = target.closest("[data-grant-delete]") as HTMLElement | null;
    if (deleteId) {
      const id = Number(deleteId.dataset.grantDelete);
      if (!window.confirm(t("confirmDeleteProGrant"))) return;
      try {
        await fetchJson(`/api/saas/pro-grants/${id}`, {
          method: "DELETE",
          credentials: "same-origin"
        });
        showToast(t("toastProGrantDeleted"), "success", 1200);
        await loadProGrants();
      } catch {
        showToast(t("toastProGrantDeleteFail"), "error", 1800);
      }
    }
  });
}

void fetchJson<{ settings_acl?: Partial<SettingsAcl> }>(API_RUNTIME_FEATURES, { credentials: "same-origin" })
  .then((rt) => {
    if (rt.settings_acl) {
      settingsAcl = {
        theme_editable: !!rt.settings_acl.theme_editable,
        branding_identity_editable: !!rt.settings_acl.branding_identity_editable,
        advanced_editable: !!rt.settings_acl.advanced_editable,
        saas_grants_editable: !!rt.settings_acl.saas_grants_editable
      };
    }
    applyBrandingAclUi();
    applyAdvancedAclUi();
    const saasPanel = document.getElementById("panel-saas-pro-grants");
    if (saasPanel) {
      saasPanel.style.display = APP_RUNTIME === "saas" && settingsAcl.saas_grants_editable ? "" : "none";
    }
    if (APP_RUNTIME === "saas" && settingsAcl.saas_grants_editable) {
      loadProGrantsIfPermitted?.();
    }
  })
  .catch(() => {
    applyBrandingAclUi();
    applyAdvancedAclUi();
  });

}
