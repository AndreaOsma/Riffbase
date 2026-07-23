/**
 * Band roster: manage members, roles, instruments, and access status.
 */

import { listResultsCount, t } from "../i18n";
import { API_MEMBERS } from "../config";
import { fetchJson, fetchOk } from "../utils/http";
import { formatInstrumentLabel, MEMBER_INSTRUMENT_SLUGS } from "../utils/instrument-label";
import { escapeHtml } from "../utils/sanitize";
import { bindListShortcuts, confirmAction } from "../utils/ui";
import type { ShowToast } from "../types/api";

type MemberRow = {
  id: number;
  email: string;
  alt_email?: string | null;
  alt_emails?: string[];
  name?: string | null;
  role?: string | null;
  instrument?: string | null;
  instruments?: string[];
  active?: number;
  source?: string | null;
  last_seen_at?: string | null;
};

function memberInitials(row: MemberRow): string {
  const name = (row.name || row.email || "?").trim();
  const parts = name.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function formatLastSeen(val: string | null | undefined): string {
  if (!val) return t("membersLastSeenNever");
  try {
    const d = new Date(val);
    if (isNaN(d.getTime())) return val;
    return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return val;
  }
}

function roleLabelKey(role: string | null | undefined): string {
  switch (role) {
    case "admin":   return t("membersRoleAdmin");
    case "member":  return t("membersRoleMember");
    case "manager": return t("membersRoleManager");
    default:        return t("membersRoleViewer");
  }
}

function memberAltEmails(row: MemberRow): string[] {
  if (Array.isArray(row.alt_emails)) {
    return row.alt_emails.map((e) => String(e || "").trim()).filter(Boolean);
  }
  const legacy = String(row.alt_email || "").trim();
  return legacy ? [legacy] : [];
}

function altEmailRowHtml(memberId: number, value: string): string {
  return `
    <div class="member-alt-email-row" data-alt-email-row>
      <input
        type="email"
        class="member-alt-email-input"
        data-alt-email-input="${memberId}"
        value="${escapeHtml(value)}"
        placeholder="${escapeHtml(t("membersAltEmailPh"))}"
      />
      <button
        type="button"
        class="btn btn-ghost btn-compact member-alt-email-remove"
        data-remove-alt-email="${memberId}"
        aria-label="${escapeHtml(t("membersRemoveAltEmailBtn"))}"
      >×</button>
    </div>`;
}

function altEmailsSectionHtml(row: MemberRow): string {
  const emails = memberAltEmails(row);
  const rowsHtml = emails.map((email) => altEmailRowHtml(row.id, email)).join("");
  const emptyHint = emails.length
    ? ""
    : `<p class="member-alt-emails-empty">${escapeHtml(t("membersAltEmailsEmpty"))}</p>`;
  return `
    <div class="member-field-row member-field-row--stack">
      <span class="member-field-label">${escapeHtml(t("membersAltEmailsLabel"))}</span>
      <div class="member-alt-emails" data-member-alt-emails="${row.id}">
        ${emptyHint}
        ${rowsHtml}
        <button type="button" class="btn btn-ghost btn-compact" data-add-alt-email="${row.id}">
          + ${escapeHtml(t("membersAddAltEmailBtn"))}
        </button>
      </div>
    </div>`;
}

function instrumentChipsHtml(memberId: number, instruments: string[], role: string | null | undefined): string {
  const disabled = role !== "member" && role !== "admin";
  return MEMBER_INSTRUMENT_SLUGS.map((val) => {
    const label = formatInstrumentLabel(val);
    const active = instruments.includes(val) ? "instrument-chip--active" : "";
    const dis = disabled ? "instrument-chip--disabled" : "";
    return `<button class="instrument-chip ${active} ${dis}" data-instrument="${val}" data-chip-member="${memberId}" ${disabled ? "disabled" : ""}>${escapeHtml(label)}</button>`;
  }).join("");
}

/** Band roster UI: create members, edit roles/instruments, activate/deactivate, delete. */
export const renderMembers = (container: HTMLElement, showToast: ShowToast) => {
  container.innerHTML = `
    <div class="page-header">
      <h1>${t("membersTitle")}</h1>
      <div class="page-actions">
        <button class="btn btn-primary" id="btn-new-member">${t("membersNewMemberBtn")}</button>
      </div>
    </div>
    <p class="page-subtitle">${t("settingsMembersCardDesc")}</p>
    <div class="list-toolbar">
      <input id="members-search" type="search" placeholder="${t("membersSearchPlaceholder")}" />
      <span id="members-count" class="list-count"></span>
    </div>
    <div id="members-list" class="stack" style="gap:0.6rem;">${t("membersLoading")}</div>
  `;
  bindListShortcuts({ searchInputId: "members-search", createButtonId: "btn-new-member" });

  let members: MemberRow[] = [];

  const list = document.getElementById("members-list") as HTMLElement;

  const renderRows = (rows: MemberRow[]) => {
    const count = document.getElementById("members-count");
    const query = (document.getElementById("members-search") as HTMLInputElement | null)?.value.trim().toLowerCase() || "";
    const filtered = rows.filter((row) => {
      const email = String(row.email || "").toLowerCase();
      const name = String(row.name || "").toLowerCase();
      const alts = memberAltEmails(row).join(" ").toLowerCase();
      return email.includes(query) || name.includes(query) || alts.includes(query);
    });
    if (count) count.textContent = listResultsCount(filtered.length);
    if (!filtered.length) {
      list.innerHTML = `<div class="empty-state"><strong>${t("membersEmptyTitle")}</strong>${t("membersEmptyBody")}</div>`;
      return;
    }
    list.innerHTML = filtered.map((row) => {
      const role = row.role || "viewer";
      const isActive = !!row.active;
      const instruments = row.instruments || [];
      const canEditInstruments = role === "member" || role === "admin";
      return `
      <div class="panel" data-member-id="${row.id}">
        <div class="member-card-header">
          <div class="member-avatar member-avatar--${escapeHtml(role)}">${escapeHtml(memberInitials(row))}</div>
          <div class="member-identity">
            <div class="member-identity-top">
              <span class="member-display-name">${escapeHtml(row.name || row.email)}</span>
              <span class="member-status-badge member-status-badge--${isActive ? "active" : "inactive"}" data-member-status="${row.id}">
                ${isActive ? "●" : "○"} ${isActive ? t("membersStatusActive") : t("membersStatusInactive")}
              </span>
            </div>
            <div class="member-email-row">
              <span>${escapeHtml(row.email)}</span>
              <span class="role-badge role-badge--${escapeHtml(role)}" data-member-role-badge="${row.id}">${escapeHtml(roleLabelKey(role))}</span>
            </div>
          </div>
        </div>

        <div class="member-fields">
          <div class="member-field-row">
            <span class="member-field-label">${escapeHtml(t("membersDisplayNamePh"))}</span>
            <input
              type="text"
              data-member-name="${row.id}"
              value="${escapeHtml(String(row.name || ""))}"
              placeholder="${escapeHtml(t("membersDisplayNamePh"))}"
              style="flex:1; max-width:300px;"
            />
          </div>
          ${altEmailsSectionHtml(row)}
          <div class="member-field-row">
            <span class="member-field-label">Rol</span>
            <select data-member-role="${row.id}" style="max-width:160px;">
              <option value="viewer"  ${role === "viewer"  ? "selected" : ""}>${t("membersRoleViewer")}</option>
              <option value="member"  ${role === "member"  ? "selected" : ""}>${t("membersRoleMember")}</option>
              <option value="admin"   ${role === "admin"   ? "selected" : ""}>${t("membersRoleAdmin")}</option>
              <option value="manager" ${role === "manager" ? "selected" : ""}>${t("membersRoleManager")}</option>
            </select>
          </div>
          <div class="member-field-row" style="${canEditInstruments ? "" : "opacity:0.45;"}">
            <span class="member-field-label">${escapeHtml(t("membersInstruments"))}</span>
            <div class="instrument-chips" data-member-chips="${row.id}">
              ${instrumentChipsHtml(row.id, instruments, role)}
            </div>
          </div>
          <div style="margin-top:0.4rem; padding-top:0.4rem; border-top:1px solid rgba(128,128,128,0.08);">
            <span style="font-size:0.68rem; color:var(--muted); display:flex; align-items:center; gap:0.3rem;">
              <span style="opacity:0.45; font-size:0.72rem;">◷</span>
              ${escapeHtml(t("membersMetaLine", { seen: formatLastSeen(row.last_seen_at) }))}
            </span>
          </div>
        </div>

        <div class="member-actions">
          <button class="btn btn-ghost btn-compact" data-member-toggle="${row.id}">${isActive ? t("membersDeactivate") : t("membersActivate")}</button>
          <button class="btn btn-ghost btn-compact" data-member-delete="${row.id}" style="color:#ff9f9f;">${t("membersDeleteBtn")}</button>
        </div>
      </div>`;
    }).join("");
  };

  // ---------------------------------------------------------------------------
  // Click handler
  // ---------------------------------------------------------------------------
  const collectAltEmailsFromDom = (memberId: string): string[] => {
    const container = list.querySelector(`[data-member-alt-emails="${memberId}"]`);
    const inputs = container?.querySelectorAll<HTMLInputElement>("[data-alt-email-input]") || [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const input of inputs) {
      const value = String(input.value || "").trim();
      if (!value) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(value);
    }
    return out;
  };

  const syncAltEmailsEmptyHint = (memberId: string) => {
    const container = list.querySelector(`[data-member-alt-emails="${memberId}"]`);
    if (!container) return;
    const hasRows = container.querySelector("[data-alt-email-row]");
    const existing = container.querySelector(".member-alt-emails-empty");
    if (hasRows) {
      existing?.remove();
      return;
    }
    if (!existing) {
      const hint = document.createElement("p");
      hint.className = "member-alt-emails-empty";
      hint.textContent = t("membersAltEmailsEmpty");
      container.insertBefore(hint, container.querySelector("[data-add-alt-email]"));
    }
  };

  const saveMemberAltEmails = async (memberId: string): Promise<boolean> => {
    const target = members.find((row) => String(row.id) === String(memberId));
    if (!target) return false;
    const next = collectAltEmailsFromDom(memberId);
    const prev = memberAltEmails(target);
    const norm = (arr: string[]) => arr.map((e) => e.toLowerCase()).join("\0");
    if (norm(next) === norm(prev)) return true;
    try {
      await fetchOk(`${API_MEMBERS}/${memberId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ alt_emails: next }),
      });
      target.alt_emails = next;
      target.alt_email = next[0] || null;
      showToast(t("toastMemberAltEmailUpdated"), "success", 1200);
      return true;
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : t("toastMemberAltEmailFail");
      showToast(msg, "error", 3200);
      renderRows(members);
      return false;
    }
  };

  list.addEventListener("click", async (e) => {
    const el = e.target as HTMLElement;

    const addAltBtn = el.closest("[data-add-alt-email]") as HTMLButtonElement | null;
    if (addAltBtn) {
      const memberId = addAltBtn.dataset.addAltEmail || "";
      const container = list.querySelector(`[data-member-alt-emails="${memberId}"]`);
      if (!container) return;
      container.querySelector(".member-alt-emails-empty")?.remove();
      const row = document.createElement("div");
      row.className = "member-alt-email-row";
      row.dataset.altEmailRow = "";
      row.innerHTML = `
        <input type="email" class="member-alt-email-input" data-alt-email-input="${memberId}" value="" placeholder="${escapeHtml(t("membersAltEmailPh"))}" />
        <button type="button" class="btn btn-ghost btn-compact member-alt-email-remove" data-remove-alt-email="${memberId}" aria-label="${escapeHtml(t("membersRemoveAltEmailBtn"))}">×</button>
      `;
      addAltBtn.before(row);
      row.querySelector<HTMLInputElement>("[data-alt-email-input]")?.focus();
      return;
    }

    const removeAltBtn = el.closest("[data-remove-alt-email]") as HTMLButtonElement | null;
    if (removeAltBtn) {
      const memberId = removeAltBtn.dataset.removeAltEmail || "";
      const row = removeAltBtn.closest("[data-alt-email-row]");
      row?.remove();
      syncAltEmailsEmptyHint(memberId);
      void saveMemberAltEmails(memberId);
      return;
    }

    // Instrument chip toggle
    const chipBtn = el.closest("[data-chip-member]") as HTMLButtonElement | null;
    if (chipBtn && !chipBtn.disabled) {
      const memberId = chipBtn.dataset.chipMember;
      const target = members.find((r) => String(r.id) === String(memberId));
      if (!memberId) return;
      chipBtn.classList.toggle("instrument-chip--active");
      const chipsContainer = list.querySelector(`[data-member-chips="${memberId}"]`);
      const instruments = Array.from(
        chipsContainer?.querySelectorAll<HTMLButtonElement>(".instrument-chip--active") || []
      ).map((c) => c.dataset.instrument || "").filter(Boolean);
      try {
        await fetchOk(`${API_MEMBERS}/${memberId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ instruments }),
        });
        showToast(t("toastMemberInstrumentUpdated"), "success", 1200);
        if (target) target.instruments = instruments;
      } catch {
        chipBtn.classList.toggle("instrument-chip--active");
        showToast(t("toastMemberInstrumentUpdateFail"), "error", 1700);
      }
      return;
    }

    const deleteBtn = el.closest("[data-member-delete]") as HTMLButtonElement | null;
    if (deleteBtn) {
      const id = deleteBtn.dataset.memberDelete;
      const ok = await confirmAction({
        title: t("membersDeleteTitle"),
        message: t("membersDeleteMessage"),
        confirmText: t("membersDeleteBtn"),
        danger: true,
      });
      if (!ok) return;
      try {
        await fetchOk(`${API_MEMBERS}/${id}`, { method: "DELETE", credentials: "same-origin" });
        showToast(t("toastMemberDeleted"), "success", 1200);
        void loadMembers();
      } catch {
        showToast(t("toastMemberDeleteFail"), "error", 1700);
      }
      return;
    }

    const toggleBtn = el.closest("[data-member-toggle]") as HTMLButtonElement | null;
    if (toggleBtn) {
      const id = toggleBtn.dataset.memberToggle;
      const target = members.find((row) => String(row.id) === String(id));
      if (!target) return;
      const nextActive = target.active ? 0 : 1;
      try {
        await fetchOk(`${API_MEMBERS}/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ active: nextActive }),
        });
        showToast(t("toastMemberStatusUpdated"), "success", 1200);
        target.active = nextActive;
        // Update badge and button text in-place
        const badge = list.querySelector<HTMLElement>(`[data-member-status="${id}"]`);
        if (badge) {
          badge.className = `member-status-badge member-status-badge--${nextActive ? "active" : "inactive"}`;
          badge.textContent = `${nextActive ? "●" : "○"} ${nextActive ? t("membersStatusActive") : t("membersStatusInactive")}`;
        }
        toggleBtn.textContent = nextActive ? t("membersDeactivate") : t("membersActivate");
      } catch {
        showToast(t("toastMemberStatusFail"), "error", 1700);
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Change handler
  // ---------------------------------------------------------------------------
  list.addEventListener("change", async (e) => {
    const el = e.target as HTMLElement;

    const roleSelect = el.closest("[data-member-role]") as HTMLSelectElement | null;
    if (roleSelect) {
      const id = roleSelect.dataset.memberRole;
      const target = members.find((row) => String(row.id) === String(id));
      const prevRole = target?.role;
      const nextRole = roleSelect.value;
      try {
        await fetchOk(`${API_MEMBERS}/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ role: nextRole }),
        });
        showToast(t("toastRoleUpdated"), "success", 1200);
        if (target) target.role = nextRole;
        // Update role badge
        const roleBadge = list.querySelector<HTMLElement>(`[data-member-role-badge="${id}"]`);
        if (roleBadge) {
          roleBadge.className = `role-badge role-badge--${nextRole}`;
          roleBadge.textContent = roleLabelKey(nextRole);
        }
        // Update avatar color
        const avatar = list.querySelector<HTMLElement>(`[data-member-id="${id}"] .member-avatar`);
        if (avatar) {
          avatar.className = `member-avatar member-avatar--${nextRole}`;
        }
        // Enable/disable instrument chips
        const chipsContainer = list.querySelector(`[data-member-chips="${id}"]`);
        const canEdit = nextRole === "member" || nextRole === "admin";
        chipsContainer?.querySelectorAll<HTMLButtonElement>(".instrument-chip").forEach((c) => {
          c.disabled = !canEdit;
          c.classList.toggle("instrument-chip--disabled", !canEdit);
        });
        const chipsRow = chipsContainer?.closest(".member-field-row") as HTMLElement | null;
        if (chipsRow) chipsRow.style.opacity = canEdit ? "" : "0.45";
      } catch {
        showToast(t("toastRoleUpdateFail"), "error", 1700);
        if (prevRole !== undefined) roleSelect.value = prevRole || "member";
      }
      return;
    }

    const nameInput = el.closest("[data-member-name]") as HTMLInputElement | null;
    if (nameInput) {
      const id = nameInput.dataset.memberName;
      const target = members.find((row) => String(row.id) === String(id));
      if (!id || !target) return;
      const nextName = String(nameInput.value || "").trim();
      const prevName = String(target.name || "").trim();
      if (nextName === prevName) return;
      try {
        await fetchOk(`${API_MEMBERS}/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ name: nextName || null }),
        });
        showToast(t("toastMemberNameUpdated"), "success", 1200);
        target.name = nextName || null;
        // Update display name in header
        const nameSpan = list.querySelector<HTMLElement>(`[data-member-id="${id}"] .member-display-name`);
        if (nameSpan) nameSpan.textContent = nextName || target.email;
        // Update avatar initials
        const avatar = list.querySelector<HTMLElement>(`[data-member-id="${id}"] .member-avatar`);
        if (avatar) avatar.textContent = memberInitials(target);
      } catch {
        showToast(t("toastMemberNameUpdateFail"), "error", 1700);
        nameInput.value = prevName;
      }
      return;
    }

  });

  list.addEventListener(
    "focusout",
    (e) => {
      const input = (e.target as HTMLElement).closest("[data-alt-email-input]") as HTMLInputElement | null;
      if (!input) return;
      const memberId = input.dataset.altEmailInput || "";
      if (!memberId) return;
      void saveMemberAltEmails(memberId);
    },
    true,
  );

  // ---------------------------------------------------------------------------
  // Load
  // ---------------------------------------------------------------------------
  const loadMembers = async () => {
    try {
      const rows = await fetchJson<MemberRow[]>(API_MEMBERS, { credentials: "same-origin" });
      members = rows || [];
      renderRows(members);
    } catch {
      list.innerHTML = `<p style="color:var(--muted);">${t("membersLoadError")}</p>`;
    }
  };

  // ---------------------------------------------------------------------------
  // New member modal
  // ---------------------------------------------------------------------------
  const openNewMemberModal = () => {
    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    overlay.innerHTML = `
      <div class="confirm-dialog" style="max-width:460px; width:100%;">
        <h3 style="margin:0 0 0.9rem;">${t("membersNewMemberBtn")}</h3>
        <div style="display:grid; gap:0.5rem;">
          <input id="modal-member-email" type="email" class="auth-input" placeholder="${escapeHtml(t("membersEmailPh"))}" autocomplete="off" />
          <input id="modal-member-name" type="text" class="auth-input" placeholder="${escapeHtml(t("membersDisplayNamePh"))}" autocomplete="off" />
          <select id="modal-member-role" style="padding:0.5rem 0.75rem; border-radius:8px; border:1px solid var(--border); background:var(--surface); color:var(--text); font-family:inherit; font-size:0.88rem;">
            <option value="viewer">${t("membersRoleViewer")}</option>
            <option value="member" selected>${t("membersRoleMember")}</option>
            <option value="admin">${t("membersRoleAdmin")}</option>
            <option value="manager">${t("membersRoleManager")}</option>
          </select>
          <div>
            <div style="font-size:0.75rem; color:var(--muted); margin-bottom:0.35rem;">${t("membersInstruments")}</div>
            <div class="instrument-chips" id="modal-instrument-chips">
              ${MEMBER_INSTRUMENT_SLUGS.map((val) => `<button type="button" class="instrument-chip" data-instrument="${val}">${escapeHtml(formatInstrumentLabel(val))}</button>`).join("")}
            </div>
          </div>
          <p id="modal-member-error" style="display:none; margin:0; font-size:0.78rem; color:#ff9f9f;">${t("membersEmailRequired")}</p>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
          <button class="btn btn-ghost" id="modal-cancel">${t("sessionsCancel")}</button>
          <button class="btn btn-primary" id="modal-create">${t("sessionsCreate")}</button>
        </div>
      </div>
    `;

    const close = () => overlay.remove();
    overlay.addEventListener("click", (ev) => { if (ev.target === overlay) close(); });

    const escHandler = (ev: KeyboardEvent) => { if (ev.key === "Escape") { close(); document.removeEventListener("keydown", escHandler); } };
    document.addEventListener("keydown", escHandler);
    overlay.addEventListener("remove" as any, () => document.removeEventListener("keydown", escHandler));

    overlay.querySelector("#modal-cancel")?.addEventListener("click", close);

    // Instrument chips in modal
    overlay.querySelector("#modal-instrument-chips")?.addEventListener("click", (ev) => {
      const chip = (ev.target as HTMLElement).closest(".instrument-chip") as HTMLButtonElement | null;
      if (chip && !chip.disabled) chip.classList.toggle("instrument-chip--active");
    });

    // Role change → enable/disable chips in modal
    overlay.querySelector("#modal-member-role")?.addEventListener("change", (ev) => {
      const sel = ev.target as HTMLSelectElement;
      const canEdit = sel.value === "member" || sel.value === "admin";
      overlay.querySelectorAll<HTMLButtonElement>("#modal-instrument-chips .instrument-chip").forEach((c) => {
        c.disabled = !canEdit;
        c.classList.toggle("instrument-chip--disabled", !canEdit);
        if (!canEdit) c.classList.remove("instrument-chip--active");
      });
    });

    overlay.querySelector("#modal-create")?.addEventListener("click", async () => {
      const emailEl = overlay.querySelector<HTMLInputElement>("#modal-member-email");
      const nameEl = overlay.querySelector<HTMLInputElement>("#modal-member-name");
      const roleEl = overlay.querySelector<HTMLSelectElement>("#modal-member-role");
      const errorEl = overlay.querySelector<HTMLElement>("#modal-member-error");
      const email = (emailEl?.value || "").trim();
      const name = (nameEl?.value || "").trim();
      const role = roleEl?.value || "member";
      const instruments = Array.from(
        overlay.querySelectorAll<HTMLButtonElement>("#modal-instrument-chips .instrument-chip--active")
      ).map((c) => c.dataset.instrument || "").filter(Boolean);
      if (!email) {
        if (errorEl) errorEl.style.display = "block";
        emailEl?.focus();
        return;
      }
      if (errorEl) errorEl.style.display = "none";
      const createBtn = overlay.querySelector<HTMLButtonElement>("#modal-create");
      if (createBtn) createBtn.disabled = true;
      try {
        await fetchOk(API_MEMBERS, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ email, name: name || null, role, instruments }),
        });
        showToast(t("toastMemberCreated"), "success", 1200);
        close();
        void loadMembers();
      } catch (err) {
        const msg = err instanceof Error && err.message ? err.message : t("toastMemberCreateFail");
        showToast(msg, "error", 3200);
        if (createBtn) createBtn.disabled = false;
      }
    });

    document.body.appendChild(overlay);
    (overlay.querySelector("#modal-member-email") as HTMLInputElement | null)?.focus();
  };

  document.getElementById("members-search")?.addEventListener("input", () => { renderRows(members); });
  document.getElementById("btn-new-member")?.addEventListener("click", openNewMemberModal);

  void loadMembers();
};
