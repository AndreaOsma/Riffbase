import { appearanceToggleMarkup, bindAppearanceToggle } from "../app/appearance-mode";
import { API_MEMBERS } from "../config";
import { canChooseLocale, t } from "../i18n";
import { bindLocaleSelector, localeSelectorMarkup } from "../i18n/locale-selector-ui";
import { fetchCurrentMember } from "../utils/current-member";
import { fetchJson } from "../utils/http";
import { formatMemberInstrumentsList } from "../utils/instrument-label";
import {
  formatContributionPart,
  type MemberSongContribution,
} from "../utils/member-contributions";
import { escapeHtml } from "../utils/sanitize";

type MemberRow = {
  id: number;
  email: string;
  name?: string | null;
  role?: string | null;
  instrument?: string | null;
  instruments?: string[];
  active?: number;
};

function memberInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("") || "?";
}

function memberDisplayName(member: MemberRow): string {
  const name = String(member.name || "").trim();
  if (name) return name;
  const email = String(member.email || "").trim();
  const local = email.split("@")[0] || "";
  return local.replace(/[._-]+/g, " ").trim() || email || "?";
}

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

export async function mountMemberProfilePage(container: HTMLElement, memberId: string): Promise<void> {
  const fromLore = new URLSearchParams(window.location.search).get("from") === "lore";
  container.innerHTML = `<div style="padding:2rem; color:var(--muted);">${t("dashLoading")}</div>`;

  try {
    const [members, contributions] = await Promise.all([
      fetchJson<MemberRow[]>(API_MEMBERS, { credentials: "same-origin" }),
      fetchJson<MemberSongContribution[]>(`${API_MEMBERS}/${memberId}/contributions`, {
        credentials: "same-origin",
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
    const initials = memberInitials(memberName);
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
            ${escapeHtml(initials)}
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
                    ${cover ? `<img src="${cover}" alt="" style="width:100%; height:100%; object-fit:cover;" />` : `<span style="font-size:1rem;">🎼</span>`}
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

    if (isOwnProfile) {
      bindAppearanceToggle(container);
      bindLocaleSelector(container);
    }
  } catch (err) {
    container.innerHTML = `<p style="padding:2rem; color:var(--muted);">${t("membersLoadError")}: ${escapeHtml(String(err))}</p>`;
  }
}
