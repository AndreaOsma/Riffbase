import { appearanceToggleMarkup, bindAppearanceToggle } from "../app/appearance-mode";
import { API_AUTH_CHANGE_EMAIL, API_AUTH_CHANGE_PASSWORD, API_MEMBER_ME, API_MEMBERS } from "../config";
import { canChooseLocale, t } from "../i18n";
import { bindLocaleSelector, localeSelectorMarkup } from "../i18n/locale-selector-ui";
import { fetchCurrentMember } from "../utils/current-member";
import { fetchJson, fetchOk, HttpError } from "../utils/http";
import { formatInstrumentLabel, formatMemberInstrumentsList, MEMBER_INSTRUMENT_SLUGS } from "../utils/instrument-label";
import { avatarInnerMarkup, bindAvatarFallbacks, memberDisplayName } from "../utils/member-avatar";
import {
  formatContributionPart,
  type MemberSongContribution,
} from "../utils/member-contributions";
import { escapeHtml } from "../utils/sanitize";
import { showToast } from "../utils/toast";
import { icon } from "../utils/icons";

const MAX_AVATAR_BYTES = 256 * 1024;

type MemberRow = {
  id: number;
  email: string;
  name?: string | null;
  role?: string | null;
  instrument?: string | null;
  instruments?: string[];
  avatar_url?: string | null;
  alt_email?: string | null;
  alt_emails?: string[];
  active?: number;
};

function memberRoleLabel(role: string | null | undefined): string {
  switch ((role || "member").toLowerCase()) {
    case "admin":
      return t("membersRoleAdmin");
    case "manager":
      return t("membersRoleManager");
    case "viewer":
      return t("membersRoleViewer");
    default:
      return t("membersRoleMember");
  }
}

function profileBreadcrumb(memberName: string, fromLore: boolean): string {
  if (fromLore) {
    return `
      <nav class="breadcrumb">
        <a href="/?view=lore">${t("menuLore")}</a>
        <span>/</span>
        <span>${escapeHtml(memberName)}</span>
      </nav>`;
  }
  return `
    <nav class="breadcrumb">
      <a href="/?view=settings&section=members">${t("membersTitle")}</a>
      <span>/</span>
      <span>${escapeHtml(memberName)}</span>
    </nav>`;
}

function memberAltEmails(member: MemberRow): string[] {
  if (Array.isArray(member.alt_emails)) {
    return member.alt_emails.map((e) => String(e || "").trim()).filter(Boolean);
  }
  const legacy = String(member.alt_email || "").trim();
  return legacy ? [legacy] : [];
}

function altEmailRowHtml(value: string): string {
  return `
    <div class="member-alt-email-row" data-alt-email-row>
      <input
        type="email"
        class="member-alt-email-input"
        data-profile-alt-email-input
        value="${escapeHtml(value)}"
        placeholder="${escapeHtml(t("membersAltEmailPh"))}"
      />
      <button
        type="button"
        class="btn btn-ghost btn-compact member-alt-email-remove"
        data-profile-remove-alt-email
        aria-label="${escapeHtml(t("membersRemoveAltEmailBtn"))}"
      >×</button>
    </div>`;
}

function altEmailsBlockHtml(member: MemberRow): string {
  const emails = memberAltEmails(member);
  const rowsHtml = emails.map((email) => altEmailRowHtml(email)).join("");
  const emptyHint = emails.length
    ? ""
    : `<p class="member-alt-emails-empty">${escapeHtml(t("membersAltEmailsEmpty"))}</p>`;
  return `
    <summary class="profile-pref-block__heading">${t("membersAltEmailsLabel")}</summary>
    <p class="profile-pref-block__hint">${t("memberProfileAltEmailHint")}</p>
    <div class="member-alt-emails" id="profile-alt-emails">
      ${emptyHint}
      ${rowsHtml}
      <button type="button" class="btn btn-ghost btn-compact" id="profile-add-alt-email-btn">
        + ${escapeHtml(t("membersAddAltEmailBtn"))}
      </button>
    </div>
    <button id="profile-alt-emails-save-btn" type="button" class="btn btn-primary btn-compact" style="margin-top:0.7rem;">
      ${t("memberProfileSaveBtn")}
    </button>`;
}

function accountPanelHtml(member: MemberRow): string {
  const instruments = member.instruments || (member.instrument ? [member.instrument] : []);
  const instrumentChips = MEMBER_INSTRUMENT_SLUGS.map((val) => {
    const active = instruments.includes(val) ? "instrument-chip--active" : "";
    return `<button type="button" class="instrument-chip ${active}" data-instrument="${val}">${escapeHtml(formatInstrumentLabel(val))}</button>`;
  }).join("");

  return `
    <div class="panel profile-preferences-panel">
      <h2 class="profile-preferences-panel__title">${t("memberProfileAccountTitle")}</h2>

      <details class="profile-pref-block">
        <summary class="profile-pref-block__heading">${t("memberProfileBasicInfoHeading")}</summary>
        <p class="profile-pref-block__hint">${t("memberProfileBasicInfoHint")}</p>
        <div class="auth-field">
          <label class="auth-label" for="profile-name-input">${t("memberProfileNameLabel")}</label>
          <input id="profile-name-input" class="auth-input" type="text" maxlength="120" value="${escapeHtml(member.name || "")}" />
        </div>
        <div class="member-field-row member-field-row--stack">
          <span class="member-field-label">${t("memberProfileInstrumentsLabel")}</span>
          <div class="instrument-chips" id="profile-instrument-chips">${instrumentChips}</div>
        </div>
        <button id="profile-save-basic-btn" type="button" class="btn btn-primary btn-compact" style="margin-top:0.7rem;">
          ${t("memberProfileSaveBtn")}
        </button>
      </details>

      <details class="profile-pref-block">
        <summary class="profile-pref-block__heading">${t("memberProfileAvatarHeading")}</summary>
        <p class="profile-pref-block__hint">${t("memberProfileAvatarHint")}</p>
        <div class="profile-pref-block__control" style="align-items:flex-start;">
          <div class="member-avatar member-avatar--${escapeHtml((member.role || "member").toLowerCase())}" id="profile-avatar-preview" style="width:64px; height:64px; font-size:1.4rem; flex-shrink:0;">
            ${avatarInnerMarkup(member)}
          </div>
          <div style="flex:1; min-width:14rem; display:flex; flex-direction:column; gap:0.5rem;">
            <input id="profile-avatar-url-input" class="auth-input" type="text" placeholder="https://..." value="${escapeHtml(member.avatar_url || "")}" />
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              <label class="btn btn-ghost btn-compact" style="cursor:pointer; margin:0;">
                ${t("memberProfileAvatarUploadBtn")}
                <input id="profile-avatar-file-input" type="file" accept="image/*" hidden />
              </label>
              <button id="profile-avatar-clear-btn" type="button" class="btn btn-ghost btn-compact">${t("memberProfileAvatarClearBtn")}</button>
              <button id="profile-avatar-save-btn" type="button" class="btn btn-primary btn-compact">${t("memberProfileSaveBtn")}</button>
            </div>
          </div>
        </div>
      </details>

      <details class="profile-pref-block">
        <summary class="profile-pref-block__heading">${t("memberProfileEmailHeading")}</summary>
        <p class="profile-pref-block__hint">${t("memberProfileEmailHint", { email: member.email })}</p>
        <div class="auth-field">
          <label class="auth-label" for="profile-new-email-input">${t("memberProfileNewEmailPh")}</label>
          <input id="profile-new-email-input" class="auth-input" type="email" autocomplete="email" placeholder="${t("memberProfileNewEmailPh")}" />
        </div>
        <div class="auth-field">
          <label class="auth-label" for="profile-email-password-input">${t("memberProfileCurrentPasswordPh")}</label>
          <input id="profile-email-password-input" class="auth-input" type="password" autocomplete="current-password" placeholder="${t("memberProfileCurrentPasswordPh")}" />
        </div>
        <div id="profile-email-error" class="auth-error" role="alert" hidden></div>
        <button id="profile-email-save-btn" type="button" class="btn btn-primary btn-compact">${t("memberProfileChangeEmailBtn")}</button>
      </details>

      <details class="profile-pref-block">
        ${altEmailsBlockHtml(member)}
      </details>

      <details class="profile-pref-block">
        <summary class="profile-pref-block__heading">${t("memberProfilePasswordHeading")}</summary>
        <p class="profile-pref-block__hint">${t("memberProfilePasswordHint")}</p>
        <div class="auth-field">
          <label class="auth-label" for="profile-current-password-input">${t("memberProfileCurrentPasswordPh")}</label>
          <input id="profile-current-password-input" class="auth-input" type="password" autocomplete="current-password" placeholder="${t("memberProfileCurrentPasswordPh")}" />
        </div>
        <div class="auth-field">
          <label class="auth-label" for="profile-new-password-input">${t("authResetPasswordNewPh")}</label>
          <input id="profile-new-password-input" class="auth-input" type="password" autocomplete="new-password" minlength="8" placeholder="${t("authResetPasswordNewPh")}" />
          <small class="auth-hint-inline">${t("authSetupPasswordHint")}</small>
        </div>
        <div class="auth-field">
          <label class="auth-label" for="profile-confirm-password-input">${t("authResetPasswordConfirmPh")}</label>
          <input id="profile-confirm-password-input" class="auth-input" type="password" autocomplete="new-password" minlength="8" placeholder="${t("authResetPasswordConfirmPh")}" />
        </div>
        <div id="profile-password-error" class="auth-error" role="alert" hidden></div>
        <button id="profile-password-save-btn" type="button" class="btn btn-primary btn-compact">${t("memberProfileChangePasswordBtn")}</button>
      </details>
    </div>`;
}

function bindAccountPanel(container: HTMLElement, memberId: string): void {
  const reload = () => void mountMemberProfilePage(container, memberId);

  container.querySelector<HTMLElement>("#profile-instrument-chips")?.addEventListener("click", (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLButtonElement>(".instrument-chip");
    if (chip) chip.classList.toggle("instrument-chip--active");
  });

  container.querySelector<HTMLButtonElement>("#profile-save-basic-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const name = (container.querySelector<HTMLInputElement>("#profile-name-input")?.value || "").trim();
    const instruments = Array.from(
      container.querySelectorAll<HTMLButtonElement>("#profile-instrument-chips .instrument-chip--active"),
    ).map((c) => c.dataset.instrument || "").filter(Boolean);
    btn.disabled = true;
    try {
      await fetchOk(API_MEMBER_ME, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name || null, instruments }),
      });
      showToast(t("toastProfileUpdated"), "success", 1200);
      reload();
    } catch {
      showToast(t("toastProfileUpdateFail"), "error", 2400);
      btn.disabled = false;
    }
  });

  const avatarUrlInput = container.querySelector<HTMLInputElement>("#profile-avatar-url-input");
  const avatarFileInput = container.querySelector<HTMLInputElement>("#profile-avatar-file-input");

  avatarFileInput?.addEventListener("change", () => {
    const file = avatarFileInput.files?.[0];
    if (!file) return;
    if (file.size > MAX_AVATAR_BYTES) {
      showToast(t("toastAvatarTooBig"), "error", 1800);
      avatarFileInput.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (avatarUrlInput) avatarUrlInput.value = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });

  container.querySelector<HTMLButtonElement>("#profile-avatar-clear-btn")?.addEventListener("click", () => {
    if (avatarUrlInput) avatarUrlInput.value = "";
    if (avatarFileInput) avatarFileInput.value = "";
  });

  container.querySelector<HTMLButtonElement>("#profile-avatar-save-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    try {
      await fetchOk(API_MEMBER_ME, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatar_url: (avatarUrlInput?.value || "").trim() || null }),
      });
      showToast(t("toastAvatarUpdated"), "success", 1200);
      reload();
    } catch {
      showToast(t("toastAvatarUpdateFail"), "error", 2400);
      btn.disabled = false;
    }
  });

  container.querySelector<HTMLButtonElement>("#profile-email-save-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const errorEl = container.querySelector<HTMLElement>("#profile-email-error")!;
    errorEl.hidden = true;
    const newEmail = (container.querySelector<HTMLInputElement>("#profile-new-email-input")?.value || "").trim();
    const password = container.querySelector<HTMLInputElement>("#profile-email-password-input")?.value || "";
    if (!newEmail || !password) {
      errorEl.textContent = t("memberProfileFieldsRequired");
      errorEl.hidden = false;
      return;
    }
    btn.disabled = true;
    try {
      await fetchOk(API_AUTH_CHANGE_EMAIL, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: password, new_email: newEmail }),
      });
      showToast(t("toastEmailChanged"), "success", 1600);
      reload();
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 0;
      errorEl.textContent =
        status === 401 ? t("memberProfileWrongPassword")
        : status === 409 ? t("memberProfileEmailInUse")
        : status === 400 ? t("memberProfileInvalidEmail")
        : t("toastEmailChangeFail");
      errorEl.hidden = false;
      btn.disabled = false;
    }
  });

  const altEmailsContainer = container.querySelector<HTMLElement>("#profile-alt-emails");
  altEmailsContainer?.addEventListener("click", (e) => {
    const removeBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-profile-remove-alt-email]");
    if (removeBtn) removeBtn.closest("[data-alt-email-row]")?.remove();
  });

  container.querySelector<HTMLButtonElement>("#profile-add-alt-email-btn")?.addEventListener("click", (e) => {
    const addBtn = e.currentTarget as HTMLButtonElement;
    addBtn.insertAdjacentHTML("beforebegin", altEmailRowHtml(""));
    altEmailsContainer?.querySelector(".member-alt-emails-empty")?.remove();
  });

  container.querySelector<HTMLButtonElement>("#profile-alt-emails-save-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const emails = Array.from(
      container.querySelectorAll<HTMLInputElement>("[data-profile-alt-email-input]"),
    ).map((i) => i.value.trim()).filter(Boolean);
    btn.disabled = true;
    try {
      await fetchOk(API_MEMBER_ME, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alt_emails: emails }),
      });
      showToast(t("toastMemberAltEmailUpdated"), "success", 1200);
      reload();
    } catch {
      showToast(t("toastMemberAltEmailFail"), "error", 2400);
      btn.disabled = false;
    }
  });

  container.querySelector<HTMLButtonElement>("#profile-password-save-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const errorEl = container.querySelector<HTMLElement>("#profile-password-error")!;
    errorEl.hidden = true;
    const current = container.querySelector<HTMLInputElement>("#profile-current-password-input")?.value || "";
    const next = container.querySelector<HTMLInputElement>("#profile-new-password-input")?.value || "";
    const confirm = container.querySelector<HTMLInputElement>("#profile-confirm-password-input")?.value || "";
    if (!current || !next) {
      errorEl.textContent = t("memberProfileFieldsRequired");
      errorEl.hidden = false;
      return;
    }
    if (next.length < 8) {
      errorEl.textContent = t("authSetupPasswordHint");
      errorEl.hidden = false;
      return;
    }
    if (next !== confirm) {
      errorEl.textContent = t("authResetPasswordMismatch");
      errorEl.hidden = false;
      return;
    }
    btn.disabled = true;
    try {
      await fetchOk(API_AUTH_CHANGE_PASSWORD, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: current, new_password: next }),
      });
      showToast(t("toastPasswordChanged"), "success", 1600);
      (container.querySelector<HTMLInputElement>("#profile-current-password-input"))!.value = "";
      (container.querySelector<HTMLInputElement>("#profile-new-password-input"))!.value = "";
      (container.querySelector<HTMLInputElement>("#profile-confirm-password-input"))!.value = "";
      btn.disabled = false;
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 0;
      errorEl.textContent = status === 401 ? t("memberProfileWrongPassword") : t("toastPasswordChangeFail");
      errorEl.hidden = false;
      btn.disabled = false;
    }
  });
}

export async function mountMemberProfilePage(container: HTMLElement, memberId: string): Promise<void> {
  const fromLore = new URLSearchParams(window.location.search).get("from") === "lore";
  container.innerHTML = `<div style="padding:2rem; color:var(--muted);">${t("dashLoading")}</div>`;

  try {
    const [members, contributions] = await Promise.all([
      fetchJson<MemberRow[]>(API_MEMBERS, { credentials: "include" }),
      fetchJson<MemberSongContribution[]>(`${API_MEMBERS}/${memberId}/contributions`, {
        credentials: "include",
      }),
    ]);

    const member = (members || []).find((m) => String(m.id) === String(memberId));
    if (!member || !member.active) {
      container.innerHTML = `<p style="padding:2rem; color:var(--muted);">${t("membersLoadError")}</p>`;
      return;
    }

    const currentMember = await fetchCurrentMember();
    const isOwnProfile = currentMember != null && String(currentMember.id) === String(member.id);

    const memberName = memberDisplayName(member);
    const instrumentList = escapeHtml(
      formatMemberInstrumentsList(member.instruments, member.instrument),
    );
    const roleLabel = escapeHtml(memberRoleLabel(member.role));
    const memberSongs = Array.isArray(contributions) ? contributions : [];

    container.innerHTML = `
      <div class="detail-topbar">
        ${profileBreadcrumb(memberName, fromLore)}
      </div>

      <div class="panel" style="margin-top:1.25rem; padding:1.25rem 1.35rem;">
        <div style="display:flex; align-items:center; gap:1.5rem; flex-wrap:wrap;">
          <div class="member-avatar member-avatar--${escapeHtml((member.role || "member").toLowerCase())}" style="width:80px; height:80px; font-size:1.8rem; font-weight:800; display:flex; align-items:center; justify-content:center; flex-shrink:0; letter-spacing:-1px;">
            ${avatarInnerMarkup(member)}
          </div>
          <div>
            <h1 style="margin:0; font-size:2rem; letter-spacing:-0.02em;">${escapeHtml(memberName)}</h1>
            ${instrumentList ? `<div style="color:var(--accent); font-size:0.88rem; margin-top:0.35rem;">${instrumentList}</div>` : ""}
            <div style="color:var(--muted); font-size:0.82rem; margin-top:0.45rem;">
              <span class="label-muted" style="margin:0;">${t("memberProfilePublicRole")}:</span> ${roleLabel}
            </div>
          </div>
        </div>
      </div>

      ${isOwnProfile ? accountPanelHtml(member) : ""}

      ${
        isOwnProfile
          ? `<div class="panel profile-preferences-panel">
        <h2 class="profile-preferences-panel__title">${t("memberProfilePreferencesTitle")}</h2>
        <section class="profile-pref-block">
          <h3 class="profile-pref-block__heading">${t("memberProfileAppearanceTitle")}</h3>
          <p class="profile-pref-block__hint">${t("memberProfileAppearanceHint")}</p>
          <div class="profile-pref-block__control">
            ${appearanceToggleMarkup("appearance-toggle profile-appearance-toggle")}
          </div>
        </section>
        ${
          canChooseLocale()
            ? `<section class="profile-pref-block">
          <h3 class="profile-pref-block__heading">${t("memberProfileLanguageTitle")}</h3>
          <p class="profile-pref-block__hint">${t("memberProfileLanguageHint")}</p>
          <div class="profile-pref-block__control">
            ${localeSelectorMarkup()}
          </div>
        </section>`
            : ""
        }
      </div>`
          : ""
      }

      <div class="panel" style="margin-top:1rem;">
        <h2 style="margin-top:0; font-size:1rem; text-transform:uppercase; letter-spacing:0.05em; color:var(--muted);">
          ${t("memberProfileContributions")} <span style="color:var(--accent);">(${memberSongs.length})</span>
        </h2>
        ${memberSongs.length === 0
          ? `<p style="color:var(--muted); font-size:0.9rem; margin:0;">${t("memberProfileContributionsEmpty")}</p>`
          : memberSongs.map((s) => {
              const cover = escapeHtml(s.primary_image || s.album_cover || "");
              const partBadges = (s.parts || [])
                .map(
                  (code) =>
                    `<span class="badge" style="font-size:0.65rem; font-weight:600;">${escapeHtml(formatContributionPart(code))}</span>`,
                )
                .join("");
              return `
                <a href="/?view=song&song=${s.id}" style="display:flex; align-items:center; gap:0.75rem; padding:0.6rem 0; border-bottom:1px solid rgba(255,255,255,0.06); text-decoration:none; color:inherit;">
                  <div style="width:36px; height:36px; border-radius:5px; overflow:hidden; background:rgba(255,255,255,0.05); display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                    ${cover ? `<img src="${cover}" alt="" style="width:100%; height:100%; object-fit:cover;" />` : `<span style="line-height:0; color:var(--muted);">${icon("score", { size: 16 })}</span>`}
                  </div>
                  <div style="min-width:0; flex:1;">
                    <span style="font-weight:600; font-size:0.95rem; display:block;">${escapeHtml(s.title)}</span>
                    ${partBadges ? `<span style="display:flex; flex-wrap:wrap; gap:0.3rem; margin-top:0.25rem;">${partBadges}</span>` : ""}
                  </div>
                  ${s.key_center ? `<span style="color:var(--muted); font-size:0.72rem; flex-shrink:0;">${escapeHtml(s.key_center)}</span>` : ""}
                </a>`;
            }).join("")}
      </div>
    `;

    bindAvatarFallbacks(container);
    if (isOwnProfile) {
      bindAppearanceToggle(container);
      bindLocaleSelector(container);
      bindAccountPanel(container, memberId);
    }
  } catch (err) {
    container.innerHTML = `<p style="padding:2rem; color:var(--muted);">${t("membersLoadError")}: ${escapeHtml(String(err))}</p>`;
  }
}
