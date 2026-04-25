/**
 * Band roster: invite members, roles, activate/deactivate, and Cloudflare Access sync.
 */

import { listResultsCount, t } from "../i18n";
import { API_MEMBERS } from "../config";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";
import { bindListShortcuts, confirmAction } from "../utils/ui";

type MemberRow = {
  id: number;
  email: string;
  name?: string | null;
  role?: string | null;
  instrument?: string | null;
  instruments?: string[];
  active?: number;
  source?: string | null;
  cf_user_id?: string | null;
  last_seen_at?: string | null;
};

/** Band roster UI and Cloudflare Access directory sync. */
export const renderMembers = (container: HTMLElement, showToast: Function) => {
  container.innerHTML = `
    <div class="page-header">
      <h1>${t("membersTitle")}</h1>
      <div class="page-actions">
        <button class="btn btn-ghost" id="btn-sync-members">${t("btnCfSync")}</button>
        <button class="btn btn-primary" id="btn-new-member">${t("membersNewMemberBtn")}</button>
      </div>
    </div>
    <p class="page-subtitle">${t("settingsMembersCardDesc")}</p>
    <div class="list-toolbar">
      <input id="members-search" type="search" placeholder="${t("membersSearchPlaceholder")}" />
      <span id="members-count" class="list-count"></span>
    </div>
    <div id="new-member-panel" class="panel" style="display:none; border-color:var(--accent); margin-bottom:1rem;">
      <h2>${t("membersPanelTitle")}</h2>
      <div class="stack" style="gap:0.5rem;">
        <input id="new-member-email" type="email" placeholder="${t("membersEmailPh")}" />
        <input id="new-member-name" type="text" placeholder="${t("membersDisplayNamePh")}" />
        <select id="new-member-role">
          <option value="viewer">viewer</option>
          <option value="member">member</option>
          <option value="admin">admin</option>
          <option value="manager">manager</option>
        </select>
        <select id="new-member-instrument" multiple size="6">
          <option value="guitar">${t("scoreTabGuitar")}</option>
          <option value="bass">${t("scoreTabBass")}</option>
          <option value="drums">${t("scoreTabDrums")}</option>
          <option value="keyboard">${t("songTrackInstrumentKeyboard")}</option>
          <option value="voice">${t("songVoiceLead")}</option>
          <option value="other">${t("songTrackInstrumentOther")}</option>
        </select>
        <label style="display:flex; align-items:flex-start; gap:0.45rem; cursor:pointer; font-size:0.82rem;">
          <input id="new-member-cf-provision" type="checkbox" checked style="margin-top:0.15rem; flex-shrink:0;" />
          <span>
            <strong style="font-weight:600;">${t("membersCfProvisionLabel")}</strong>
            <div style="font-size:0.76rem; color:var(--muted); margin-top:0.2rem; font-weight:400;">${t("membersCfProvisionHelp")}</div>
            <div style="font-size:0.72rem; color:var(--muted); margin-top:0.35rem; line-height:1.35; font-weight:400;">${t("membersCfProvisionDashboardWhere")}</div>
            <div style="font-size:0.7rem; color:var(--muted); margin-top:0.4rem; line-height:1.4; font-weight:400;">${t("membersCfTroubleProbeHint")}</div>
          </span>
        </label>
        <p id="new-member-error" style="display:none; margin:0; font-size:0.78rem; color:#ff9f9f;">${t("membersEmailRequired")}</p>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:0.75rem;">
        <button class="btn btn-ghost" id="btn-cancel-member">${t("sessionsCancel")}</button>
        <button class="btn btn-primary" id="btn-create-member">${t("sessionsCreate")}</button>
      </div>
    </div>
    <div id="members-list" class="stack" style="gap:0.6rem;">${t("membersLoading")}</div>
  `;
  bindListShortcuts({ searchInputId: "members-search", createButtonId: "btn-new-member" });

  const renderRows = (members: MemberRow[]) => {
    const list = document.getElementById("members-list");
    const count = document.getElementById("members-count");
    const query = (document.getElementById("members-search") as HTMLInputElement | null)?.value.trim().toLowerCase() || "";
    if (!list) return;
    const filtered = members.filter((row) => {
      const email = String(row.email || "").toLowerCase();
      const name = String(row.name || "").toLowerCase();
      return email.includes(query) || name.includes(query);
    });
    if (count) count.textContent = listResultsCount(filtered.length);
    if (!filtered.length) {
      list.innerHTML = `<div class="empty-state"><strong>${t("membersEmptyTitle")}</strong>${t("membersEmptyBody")}</div>`;
      return;
    }
    list.innerHTML = filtered.map((row) => `
      <div class="panel" style="display:grid; gap:0.55rem;">
        <div style="display:flex; justify-content:space-between; gap:0.75rem; align-items:flex-start; flex-wrap:wrap;">
          <div>
            <strong>${escapeHtml(row.name || row.email)}</strong>
            <div style="font-size:0.78rem; color:var(--muted);">${escapeHtml(row.email)}</div>
            <div style="font-size:0.72rem; color:var(--muted); margin-top:0.2rem;">${t("membersMetaLine", { source: escapeHtml(row.source || "manual"), seen: escapeHtml(row.last_seen_at || t("membersLastSeenNever")) })}</div>
          </div>
          <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
            <select data-member-role="${row.id}" style="min-width:110px;">
              <option value="viewer" ${row.role === "viewer" ? "selected" : ""}>viewer</option>
              <option value="member" ${row.role === "member" ? "selected" : ""}>member</option>
              <option value="admin" ${row.role === "admin" ? "selected" : ""}>admin</option>
              <option value="manager" ${row.role === "manager" ? "selected" : ""}>manager</option>
            </select>
            <select data-member-instrument="${row.id}" style="min-width:140px;" multiple size="6" ${row.role === "member" || row.role === "admin" ? "" : "disabled"}>
              <option value="guitar" ${(row.instruments || []).includes("guitar") ? "selected" : ""}>${t("scoreTabGuitar")}</option>
              <option value="bass" ${(row.instruments || []).includes("bass") ? "selected" : ""}>${t("scoreTabBass")}</option>
              <option value="drums" ${(row.instruments || []).includes("drums") ? "selected" : ""}>${t("scoreTabDrums")}</option>
              <option value="keyboard" ${(row.instruments || []).includes("keyboard") ? "selected" : ""}>${t("songTrackInstrumentKeyboard")}</option>
              <option value="voice" ${(row.instruments || []).includes("voice") ? "selected" : ""}>${t("songVoiceLead")}</option>
              <option value="other" ${(row.instruments || []).includes("other") ? "selected" : ""}>${t("songTrackInstrumentOther")}</option>
            </select>
            <button class="btn btn-ghost btn-compact" data-member-toggle="${row.id}">${row.active ? t("membersDeactivate") : t("membersActivate")}</button>
            <button class="btn btn-ghost btn-compact" data-member-delete="${row.id}" style="color:#ff9f9f;">${t("membersDeleteBtn")}</button>
          </div>
        </div>
      </div>
    `).join("");

    document.querySelectorAll("[data-member-role]").forEach((el) => el.addEventListener("change", async () => {
      const select = el as HTMLSelectElement;
      const id = select.dataset.memberRole;
      try {
        await fetchOk(`${API_MEMBERS}/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ role: select.value })
        });
        showToast(t("toastRoleUpdated"), "success", 1200);
        void loadMembers();
      } catch {
        showToast(t("toastRoleUpdateFail"), "error", 1700);
      }
    }));
    document.querySelectorAll("[data-member-instrument]").forEach((el) => el.addEventListener("change", async () => {
      const select = el as HTMLSelectElement;
      const id = select.dataset.memberInstrument;
      try {
        const instruments = Array.from(select.selectedOptions).map((opt) => String(opt.value || "").trim()).filter(Boolean);
        await fetchOk(`${API_MEMBERS}/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ instruments })
        });
        showToast(t("toastMemberInstrumentUpdated"), "success", 1200);
        void loadMembers();
      } catch {
        showToast(t("toastMemberInstrumentUpdateFail"), "error", 1700);
      }
    }));
    document.querySelectorAll("[data-member-toggle]").forEach((el) => el.addEventListener("click", async () => {
      const button = el as HTMLButtonElement;
      const id = button.dataset.memberToggle;
      const target = members.find((row) => String(row.id) === String(id));
      if (!target) return;
      try {
        await fetchOk(`${API_MEMBERS}/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ active: target.active ? 0 : 1 })
        });
        showToast(t("toastMemberStatusUpdated"), "success", 1200);
        void loadMembers();
      } catch {
        showToast(t("toastMemberStatusFail"), "error", 1700);
      }
    }));
    document.querySelectorAll("[data-member-delete]").forEach((el) => el.addEventListener("click", async () => {
      const button = el as HTMLButtonElement;
      const id = button.dataset.memberDelete;
      const ok = await confirmAction({
        title: t("membersDeleteTitle"),
        message: t("membersDeleteMessage"),
        confirmText: t("membersDeleteBtn"),
        danger: true
      });
      if (!ok) return;
      try {
        await fetchOk(`${API_MEMBERS}/${id}`, { method: "DELETE", credentials: "same-origin" });
        showToast(t("toastMemberDeleted"), "success", 1200);
        void loadMembers();
      } catch {
        showToast(t("toastMemberDeleteFail"), "error", 1700);
      }
    }));
  };

  const loadMembers = async () => {
    try {
      const rows = await fetchJson<MemberRow[]>(API_MEMBERS, { credentials: "same-origin" });
      renderRows(rows || []);
    } catch {
      const list = document.getElementById("members-list");
      if (list) list.innerHTML = `<p style="color:var(--muted);">${t("membersLoadError")}</p>`;
    }
  };

  document.getElementById("members-search")?.addEventListener("input", () => { void loadMembers(); });
  document.getElementById("btn-new-member")?.addEventListener("click", () => {
    const panel = document.getElementById("new-member-panel");
    if (!panel) return;
    panel.style.display = panel.style.display === "none" ? "block" : "none";
  });
  document.getElementById("btn-cancel-member")?.addEventListener("click", () => {
    const panel = document.getElementById("new-member-panel");
    if (panel) panel.style.display = "none";
  });
  document.getElementById("btn-create-member")?.addEventListener("click", async () => {
    const emailInput = document.getElementById("new-member-email") as HTMLInputElement | null;
    const nameInput = document.getElementById("new-member-name") as HTMLInputElement | null;
    const roleInput = document.getElementById("new-member-role") as HTMLSelectElement | null;
    const instrumentInput = document.getElementById("new-member-instrument") as HTMLSelectElement | null;
    const errorEl = document.getElementById("new-member-error");
    const email = String(emailInput?.value || "").trim();
    const name = String(nameInput?.value || "").trim();
    const role = String(roleInput?.value || "member").trim();
    const instruments = instrumentInput ? Array.from(instrumentInput.selectedOptions).map((opt) => String(opt.value || "").trim()).filter(Boolean) : [];
    if (!email) {
      if (errorEl) errorEl.style.display = "block";
      return;
    }
    if (errorEl) errorEl.style.display = "none";
    const createInCloudflare = Boolean(
      (document.getElementById("new-member-cf-provision") as HTMLInputElement | null)?.checked
    );
    type CfDir = { ok?: boolean; count?: number; user_ids?: string[]; error?: string | null };
    type CreateMemberRes = {
      ok?: boolean;
      created?: boolean;
      cloudflare?: boolean;
      cloudflare_duplicate?: boolean;
      cf_user_id?: string | null;
      cf_account_id_suffix?: string | null;
      cf_directory_check?: CfDir | null;
    };
    try {
      const res = await fetchJson<CreateMemberRes>(API_MEMBERS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, name: name || null, role, instruments, create_in_cloudflare: createInCloudflare })
      });
      if (res.cloudflare) {
        if (res.cloudflare_duplicate) {
          showToast(t("toastMemberCfAlreadyInDirectory"), "success", 4500);
        } else {
        const chk = res.cf_directory_check;
        if (chk && chk.ok && (chk.count ?? 0) > 0) {
          const id = (res.cf_user_id || (chk.user_ids && chk.user_ids[0]) || "—") as string;
          showToast(
            t("toastMemberCreatedWithCfApiOk", {
              count: String(chk.count ?? 0),
              id,
              suffix: res.cf_account_id_suffix || "—"
            }),
            "success",
            9000
          );
        } else if (chk && chk.ok && (chk.count ?? 0) === 0) {
          showToast(
            t("toastMemberCfListEmpty", { suffix: res.cf_account_id_suffix || "—" }),
            "warning",
            9000
          );
        } else if (chk && !chk.ok) {
          showToast(t("toastMemberCfLookupError", { err: String(chk.error || "?") }), "error", 5000);
        } else {
          showToast(t("toastMemberCreatedWithCf"), "success", 1900);
        }
        }
      } else {
        showToast(t("toastMemberCreated"), "success", 1200);
      }
      if (emailInput) emailInput.value = "";
      if (nameInput) nameInput.value = "";
      if (instrumentInput) Array.from(instrumentInput.options).forEach((opt) => { opt.selected = false; });
      void loadMembers();
    } catch (e) {
      const msg = e instanceof Error && e.message ? e.message : t("toastMemberCreateFail");
      showToast(msg, "error", 3200);
    }
  });
  document.getElementById("btn-sync-members")?.addEventListener("click", async () => {
    const button = document.getElementById("btn-sync-members") as HTMLButtonElement | null;
    if (button) {
      button.disabled = true;
      button.textContent = t("btnSyncing");
    }
    try {
      const result = await fetchJson<{
        synced: number;
        updated: number;
        fetched?: number;
        skipped_no_email?: number;
      }>(`${API_MEMBERS}/sync-cloudflare`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin"
      });
      showToast(
        t("toastCfSyncOk", {
          synced: result.synced,
          updated: result.updated,
          fetched: result.fetched ?? "—",
          skipped: result.skipped_no_email ?? 0
        }),
        "success",
        4000
      );
      void loadMembers();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const short = msg.length > 220 ? `${msg.slice(0, 220)}…` : msg;
      showToast(short ? `${t("toastCfSyncFail")}: ${short}` : t("toastCfSyncFail"), "error", 5000);
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = t("btnCfSync");
      }
    }
  });

  void loadMembers();
};
