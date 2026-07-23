/**
 * Settings screen logic: branding, theme, advanced JSON, members, Pro grants.
 */

import { t } from "../i18n";
import { APP_RUNTIME, API_RUNTIME_FEATURES, API_SETTINGS } from "../config";
import { fetchJson } from "../utils/http";
import { showToast } from "../utils/toast";
import { escapeHtml } from "../utils/sanitize";
import { buildSettingsMainViewMarkup } from "./settings-page-markup";
import type { AdvancedSettings, BrandingSettings, BrandingVersionRow, ProGrantRow, ThemeCustom, ThemePreset } from "../types/studio";
import { syncAppearanceFromThemePreset } from "../app/appearance-mode";
import {
  applyRuntimeBranding,
  applyThemePreset,
  parseThemeCustom,
  type RuntimeBranding,
} from "../app/theme-branding";

function initSettingsTabs(): void {
  const nav = document.querySelector(".settings-tabs");
  if (!nav) return;
  const panels = document.querySelectorAll<HTMLElement>("[data-settings-panel]");
  const buttons = nav.querySelectorAll<HTMLButtonElement>("[data-settings-tab]");
  const setTab = (tab: string) => {
    buttons.forEach((btn) => {
      const active = btn.dataset.settingsTab === tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    panels.forEach((panel) => {
      const show = panel.dataset.settingsPanel === tab;
      panel.hidden = !show;
    });
    const url = new URL(window.location.href);
    if (!url.searchParams.get("view")) {
      url.searchParams.set("view", "settings");
    }
    if (tab === "appearance") {
      url.searchParams.delete("tab");
    } else {
      url.searchParams.set("tab", tab);
    }
    const next = url.searchParams.toString();
    window.history.replaceState({}, "", next ? `${url.pathname}?${next}` : url.pathname);
  };
  const qsTab = new URLSearchParams(window.location.search).get("tab");
  const initial = qsTab === "workspace" ? "workspace" : "appearance";
  setTab(initial);
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.dataset.settingsTab || "appearance"));
  });
}

export function mountSettingsMainView(cont: HTMLElement, runtimeBranding: RuntimeBranding): void {
  cont.innerHTML = buildSettingsMainViewMarkup();
  initSettingsTabs();
  const emojiInput = document.getElementById("settings-favicon-emoji") as HTMLInputElement | null;
const imageInput = document.getElementById("settings-favicon-image") as HTMLInputElement | null;
const fileInput = document.getElementById("settings-favicon-file") as HTMLInputElement | null;
const previewEmoji = document.getElementById("settings-favicon-preview-emoji") as HTMLElement | null;
const previewImage = document.getElementById("settings-favicon-preview-image") as HTMLImageElement | null;
const bandNameInput = document.getElementById("settings-band-name") as HTMLInputElement | null;
const brandTitleInput = document.getElementById("settings-brand-title") as HTMLInputElement | null;
const brandingVersionLabelInput = document.getElementById("settings-brand-version-label") as HTMLInputElement | null;
const brandingVersionsList = document.getElementById("settings-brand-versions-list") as HTMLElement | null;
const brandingVersionSaveBtn = document.getElementById("btn-branding-save-version") as HTMLButtonElement | null;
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
  const isCustom = themePresetInput.value === "custom";
  customThemeGrid.hidden = !isCustom;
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
  [bandNameInput, brandTitleInput, emojiInput, imageInput, fileInput].forEach((el) => {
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
  if (brandingVersionLabelInput) brandingVersionLabelInput.disabled = !settingsAcl.branding_identity_editable;
  if (brandingVersionSaveBtn) brandingVersionSaveBtn.disabled = !settingsAcl.branding_identity_editable;
  const hint = document.getElementById("settings-branding-hint");
  if (hint) {
    if (lockId && !lockTheme) {
      hint.hidden = false;
      hint.textContent = t("settingsBrandingThemeOnlyHint");
    } else if (lockId && lockTheme) {
      hint.hidden = false;
      hint.textContent = t("settingsBrandingReadOnlyHint");
    } else {
      hint.hidden = true;
      hint.textContent = "";
    }
  }
};

const renderBrandingVersions = (rows: BrandingVersionRow[]) => {
  if (!brandingVersionsList) return;
  if (!rows.length) {
    brandingVersionsList.innerHTML = `<p style="margin:0; color:var(--muted);">${t("settingsIdentityVersioningEmpty")}</p>`;
    return;
  }
  brandingVersionsList.innerHTML = rows.map((row) => `
    <div class="panel" style="padding:0.55rem 0.7rem; display:flex; justify-content:space-between; gap:0.6rem; align-items:center; flex-wrap:wrap;">
      <div>
        <strong style="font-size:0.82rem;">${escapeHtml(String(row.label || t("settingsIdentityVersioningFallbackLabel", { id: row.id })))}</strong>
        <div style="font-size:0.75rem; color:var(--muted);">
          ${escapeHtml(new Date(String(row.created_at || Date.now())).toLocaleString())}${row.created_by ? ` · ${escapeHtml(String(row.created_by))}` : ""}
        </div>
      </div>
      <button class="btn btn-ghost btn-compact" data-branding-restore-id="${row.id}">${t("settingsIdentityVersioningRestoreBtn")}</button>
    </div>
  `).join("");
};

const loadBrandingVersions = async () => {
  if (!brandingVersionsList) return;
  try {
    const rows = await fetchJson<BrandingVersionRow[]>(`${API_SETTINGS}/branding/versions`, { credentials: "same-origin" });
    renderBrandingVersions(Array.isArray(rows) ? rows : []);
  } catch {
    brandingVersionsList.innerHTML = `<p style="margin:0; color:var(--muted);">${t("settingsIdentityVersioningLoadFail")}</p>`;
  }
};

const refreshPreview = () => {
  const emoji = (emojiInput?.value || "").trim() || "🎵";
  const image = (imageInput?.value || "").trim();
  if (previewEmoji) previewEmoji.textContent = emoji;
  if (previewImage) {
    if (image) {
      previewImage.hidden = false;
      previewImage.src = image;
    } else {
      previewImage.hidden = true;
      previewImage.removeAttribute("src");
    }
  }
};
const previewIdentityFields = () => {
  if (!settingsAcl.branding_identity_editable) return;
  const title = (brandTitleInput?.value || "").trim();
  const name = (bandNameInput?.value || "").trim();
  const topbar = document.getElementById("topbar-brand");
  if (topbar) topbar.textContent = title || runtimeBranding.brandTitle;
  const dashboardBandName = document.getElementById("dashboard-band-name");
  if (dashboardBandName) dashboardBandName.textContent = name || runtimeBranding.bandName;
};

fetchJson<BrandingSettings>(`${API_SETTINGS}/branding`, { credentials: "same-origin" }).then((settings) => {
  if (bandNameInput) bandNameInput.value = String(settings.band_name || "").trim() || runtimeBranding.bandName;
  if (brandTitleInput) brandTitleInput.value = String(settings.brand_title || "").trim() || runtimeBranding.brandTitle;
  const preset = (settings.theme_preset || "dark") as ThemePreset;
  if (themePresetInput) themePresetInput.value = preset;
  const customTheme = settings.theme_custom || parseThemeCustom(settings.theme_custom_json);
  applyCustomThemeToInputs(customTheme);
  applyThemePreset(preset, customTheme);
  toggleCustomThemeVisibility();
  if (emojiInput) emojiInput.value = String(settings.favicon_emoji || "").trim() || "🎵";
  if (imageInput) imageInput.value = String(settings.favicon_image_url || "").trim();
  refreshPreview();
}).catch(() => {
  if (bandNameInput && !bandNameInput.value) bandNameInput.value = runtimeBranding.bandName;
  if (brandTitleInput && !brandTitleInput.value) brandTitleInput.value = runtimeBranding.brandTitle;
  if (themePresetInput && !themePresetInput.value) themePresetInput.value = "dark";
  toggleCustomThemeVisibility();
  if (emojiInput && !emojiInput.value) emojiInput.value = "🎵";
  refreshPreview();
});
bandNameInput?.addEventListener("input", previewIdentityFields);
brandTitleInput?.addEventListener("input", previewIdentityFields);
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
    const savedPreset = (saved.theme_preset || themePreset) as ThemePreset;
    if (savedPreset === "light" || savedPreset === "dark") {
      syncAppearanceFromThemePreset(savedPreset);
    }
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

brandingVersionSaveBtn?.addEventListener("click", async () => {
  if (!settingsAcl.branding_identity_editable) {
    showToast(t("toastNoPermSaveBranding"), "error", 2200);
    return;
  }
  const label = String(brandingVersionLabelInput?.value || "").trim();
  try {
    await fetchJson(`${API_SETTINGS}/branding/versions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ label: label || null }),
    });
    if (brandingVersionLabelInput) brandingVersionLabelInput.value = "";
    showToast(t("toastIdentityVersionSaved"), "success", 1400);
    await loadBrandingVersions();
  } catch {
    showToast(t("toastIdentityVersionSaveFail"), "error", 2200);
  }
});

brandingVersionsList?.addEventListener("click", async (ev) => {
  const target = ev.target as HTMLElement;
  const btn = target.closest("[data-branding-restore-id]") as HTMLElement | null;
  if (!btn) return;
  if (!settingsAcl.branding_identity_editable) {
    showToast(t("toastNoPermSaveBranding"), "error", 2200);
    return;
  }
  const id = Number(btn.dataset.brandingRestoreId || 0);
  if (!id) return;
  if (!window.confirm(t("settingsIdentityVersioningConfirmRestore"))) return;
  try {
    const restored = await fetchJson<BrandingSettings>(`${API_SETTINGS}/branding/versions/${id}/restore`, {
      method: "POST",
      credentials: "same-origin",
    });
    applyRuntimeBranding(runtimeBranding, restored);
    if (bandNameInput) bandNameInput.value = String(restored.band_name || runtimeBranding.bandName);
    if (brandTitleInput) brandTitleInput.value = String(restored.brand_title || runtimeBranding.brandTitle);
    if (themePresetInput) themePresetInput.value = String(restored.theme_preset || "dark");
    applyCustomThemeToInputs(restored.theme_custom || parseThemeCustom(restored.theme_custom_json));
    if (emojiInput) emojiInput.value = String(restored.favicon_emoji || "🎵");
    if (imageInput) imageInput.value = String(restored.favicon_image_url || "");
    toggleCustomThemeVisibility();
    refreshPreview();
    showToast(t("toastIdentityVersionRestored"), "success", 1500);
  } catch {
    showToast(t("toastIdentityVersionRestoreFail"), "error", 2200);
  }
});

void loadBrandingVersions();

const advInputs = {
  licRightsOwner: document.getElementById("adv-lic-rights-owner") as HTMLInputElement | null,
  licContactEmail: document.getElementById("adv-lic-contact-email") as HTMLInputElement | null,
  licPro: document.getElementById("adv-lic-pro") as HTMLInputElement | null,
  licNotesDefault: document.getElementById("adv-lic-notes-default") as HTMLTextAreaElement | null,
  namingTitlePrefix: document.getElementById("adv-naming-title-prefix") as HTMLInputElement | null,
  namingSlugStyle: document.getElementById("adv-naming-slug-style") as HTMLSelectElement | null,
  namingStrictDuplicates: document.getElementById("adv-naming-strict-duplicates") as HTMLInputElement | null,
  templateEvent: document.getElementById("adv-template-event") as HTMLTextAreaElement | null,
  roleViewerExport: document.getElementById("adv-role-viewer-export") as HTMLInputElement | null,
  moduleHideScores: document.getElementById("adv-module-hide-scores") as HTMLInputElement | null,
};
let prevHideScores = false;

const applyAdvancedAclUi = () => {
  const lock = !settingsAcl.advanced_editable;
  const advBtn = document.getElementById("btn-advanced-save") as HTMLButtonElement | null;
  if (advBtn) advBtn.disabled = lock;
  Object.values(advInputs).forEach((el) => {
    if (el && "disabled" in el) (el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).disabled = lock;
  });
  const workspaceTab = document.getElementById("settings-tab-workspace");
  if (workspaceTab) {
    workspaceTab.hidden = lock;
    if (lock) {
      const active = document.querySelector<HTMLButtonElement>('.settings-tab[data-settings-tab="appearance"]');
      active?.click();
    }
  }
};

const loadAdvancedSettings = async () => {
  try {
    const adv = await fetchJson<AdvancedSettings>(`${API_SETTINGS}/advanced`, { credentials: "same-origin" });
    if (advInputs.licRightsOwner) advInputs.licRightsOwner.value = adv.licensing?.rights_owner_default || "";
    if (advInputs.licContactEmail) advInputs.licContactEmail.value = adv.licensing?.contact_email_default || "";
    if (advInputs.licPro) advInputs.licPro.value = adv.licensing?.pro_default || "";
    if (advInputs.licNotesDefault) advInputs.licNotesDefault.value = adv.licensing?.notes_default || "";
    if (advInputs.namingTitlePrefix) advInputs.namingTitlePrefix.value = adv.naming?.song_title_prefix || "";
    if (advInputs.namingSlugStyle) advInputs.namingSlugStyle.value = adv.naming?.slug_style || "kebab";
    if (advInputs.namingStrictDuplicates) advInputs.namingStrictDuplicates.checked = !!adv.naming?.strict_duplicates;
    if (advInputs.templateEvent) advInputs.templateEvent.value = adv.templates?.event_default || "";
    if (advInputs.roleViewerExport) advInputs.roleViewerExport.checked = adv.role_permissions?.viewer_can_export_licensing !== false;
    prevHideScores = !!adv.module_visibility?.hide_scores;
    if (advInputs.moduleHideScores) advInputs.moduleHideScores.checked = prevHideScores;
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
  const hideScores = !!advInputs.moduleHideScores?.checked;
  const payload: AdvancedSettings = {
    naming: {
      song_title_prefix: (advInputs.namingTitlePrefix?.value || "").trim(),
      slug_style: (advInputs.namingSlugStyle?.value as "kebab" | "snake") || "kebab",
      strict_duplicates: !!advInputs.namingStrictDuplicates?.checked,
    },
    templates: {
      event_default: (advInputs.templateEvent?.value || "").trim(),
    },
    role_permissions: {
      manager_can_publish_social: false,
      member_can_publish_social: false,
    },
    module_visibility: {
      hide_scores: hideScores,
    },
  };
  if (APP_RUNTIME === "saas") {
    payload.licensing = {
      rights_owner_default: (advInputs.licRightsOwner?.value || "").trim(),
      contact_email_default: (advInputs.licContactEmail?.value || "").trim(),
      pro_default: (advInputs.licPro?.value || "").trim(),
      notes_default: (advInputs.licNotesDefault?.value || "").trim(),
    };
    payload.role_permissions = {
      ...payload.role_permissions,
      viewer_can_export_licensing: !!advInputs.roleViewerExport?.checked,
    };
  }
  try {
    await fetchJson(`${API_SETTINGS}/advanced`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
    showToast(t("toastAdvancedSaved"), "success", 1400);
    if (hideScores !== prevHideScores) {
      prevHideScores = hideScores;
      showToast(t("toastAdvancedReloadHint"), "info", 4200);
    }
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
              <div style="font-size:0.77rem; color:var(--muted);">${escapeHtml(row.band_key)} · ${escapeHtml(dateRange)} · ${row.seats} ${t("settingsGrantSeatsUnit")}</div>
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

  const midiContainer = document.getElementById("settings-midi-container");
  if (midiContainer) {
    import("../utils/midi-mapper").then(m => m.renderMidiSettings(midiContainer));
  }
}
