/**
 * Identity & History: Band history, timeline, and member profiles.
 */

import { getRuntimeBandName } from "../app/runtime-branding-state";
import { API_MEMBERS } from "../config";
import { t } from "../i18n";
import { fetchJson, fetchOk } from "../utils/http";
import { formatMemberInstrumentsList } from "../utils/instrument-label";
import { avatarInnerMarkup, bindAvatarFallbacks } from "../utils/member-avatar";
import { escapeHtml } from "../utils/sanitize";
import { confirmAction, promptTextAction } from "../utils/ui";
import { icon } from "../utils/icons";

const API_MILESTONES = "/api/milestones";

type MilestoneRow = {
  id: number;
  date: string;
  title: string;
  description: string;
  source?: "manual" | "auto";
  auto_kind?: string | null;
  ref_type?: "song" | "album" | null;
  ref_id?: number | null;
  meta?: { album_type?: string; track_count?: number };
};

const isAutoMilestone = (m: MilestoneRow): boolean => m.source === "auto" || m.id < 0;

const formatMilestoneHeadline = (m: MilestoneRow): string => {
  const name = String(m.title || "").trim();
  if (!isAutoMilestone(m)) return name;
  switch (m.auto_kind) {
    case "song_published":
      return t("loreTimelineSongPublished", { title: name });
    case "single_published":
      return t("loreTimelineSinglePublished", { title: name });
    case "album_published":
      return t("loreTimelineAlbumPublished", { title: name });
    default:
      return name;
  }
};

const formatMilestoneDescription = (m: MilestoneRow): string => {
  if (m.description?.trim()) return m.description.trim();
  if (isAutoMilestone(m) && m.ref_type === "album") {
    const count = Number(m.meta?.track_count ?? 0);
    if (count > 0) return t("loreTimelineAlbumTracks", { count });
  }
  return "";
};

const milestoneHref = (m: MilestoneRow): string | null => {
  if (!isAutoMilestone(m) || !m.ref_id) return null;
  if (m.ref_type === "song") return `/?view=song&song=${m.ref_id}`;
  if (m.ref_type === "album") return `/?view=album&album=${m.ref_id}`;
  return null;
};
type MemberRow = {
  id: number;
  email: string;
  name?: string | null;
  role?: string | null;
  instruments?: string[];
  instrument?: string | null;
  avatar_url?: string | null;
  active?: number;
};

function memberRoleClass(m: MemberRow): string {
  const role = (m.role || "member").toLowerCase();
  return ["admin", "member", "manager", "viewer"].includes(role) ? role : "member";
}

function memberInstruments(m: MemberRow): string {
  return formatMemberInstrumentsList(m.instruments, m.instrument) || t("loreMemberDefaultInstrument");
}

export const renderLore = async (container: HTMLElement) => {
  container.innerHTML = `
    <div class="page-header">
      <h1>${icon("lore", { size: 26 })} ${t("menuLore")}</h1>
      <button id="btn-add-milestone" class="btn btn-primary">+ ${t("loreNewMilestone")}</button>
    </div>
    <p class="page-subtitle">${t("loreSubtitle")}</p>

    <div class="responsive-grid-2">
      <div class="stack" style="gap:2rem;">
        <section class="panel" style="border-left:4px solid var(--accent);">
          <h2 style="margin-top:0;">${icon("hourglass", { size: 20 })} ${t("loreTimelineTitle")}</h2>
          <div id="lore-timeline" class="stack" style="gap:1.5rem; position:relative; padding-left:1rem; border-left:1px solid rgba(255,255,255,0.05); margin-left:0.5rem;">
            <div class="empty-state">${t("dashLoading")}</div>
          </div>
        </section>
      </div>

      <div class="stack" style="gap:2rem;">
        <section class="panel">
          <h2 style="margin-top:0;">${icon("user", { size: 20 })} ${t("loreMembersTitle")}</h2>
          <div id="lore-members-grid" class="responsive-grid-3">
            <div class="empty-state">${t("dashLoading")}</div>
          </div>
        </section>
      </div>
    </div>
  `;

  const timeline = document.getElementById("lore-timeline")!;
  let milestonesCache: MilestoneRow[] = [];

  const renderTimeline = (milestones: MilestoneRow[]) => {
    milestonesCache = milestones;
    if (!milestones.length) {
      timeline.innerHTML = `
        <div class="empty-state stack" style="gap:0.55rem; text-align:left; max-width:36rem;">
          <p style="margin:0; font-size:0.9rem; color:var(--text);">${escapeHtml(t("loreTimelineEmptyLead", { band: getRuntimeBandName() }))}</p>
          <p class="label-muted" style="margin:0; font-size:0.82rem;">${escapeHtml(t("loreTimelineEmptyHint"))}</p>
        </div>`;
      return;
    }
    timeline.innerHTML = milestones.map((m) => {
        const headline = formatMilestoneHeadline(m);
        const desc = formatMilestoneDescription(m);
        const href = milestoneHref(m);
        const auto = isAutoMilestone(m);
        const titleHtml = href
          ? `<a href="${escapeHtml(href)}" style="color:inherit; text-decoration:none; border-bottom:1px solid rgba(255,255,255,0.15);">${escapeHtml(headline)}</a>`
          : escapeHtml(headline);
        const actions = auto
          ? `<span class="badge" style="font-size:0.62rem; margin:0;">${escapeHtml(t("loreTimelineAutoBadge"))}</span>`
          : `<div style="display:flex; gap:0.25rem;">
            <button class="btn btn-ghost btn-compact edit-milestone" data-id="${m.id}" style="opacity:0.45;" title="${t("loreMilestoneEdit")}" aria-label="${t("loreMilestoneEdit")}">${icon("edit", { size: 16 })}</button>
            <button class="btn btn-ghost btn-compact del-milestone" data-id="${m.id}" style="opacity:0.3;" aria-label="${t("genericDelete")}">${icon("close", { size: 16 })}</button>
          </div>`;
        return `
      <div style="position:relative;" data-milestone-id="${m.id}" data-milestone-source="${auto ? "auto" : "manual"}">
        <div style="position:absolute; left:-1.35rem; top:0.4rem; width:10px; height:10px; border-radius:50%; background:var(--accent); box-shadow:0 0 8px var(--accent);"></div>
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem;">
          <div style="min-width:0;">
            <strong style="font-size:0.75rem; color:var(--accent); display:block;">${escapeHtml(m.date)}</strong>
            <strong style="font-size:1rem; display:block; margin-top:0.15rem;">${titleHtml}</strong>
          </div>
          ${actions}
        </div>
        ${desc ? `<p style="font-size:0.85rem; color:var(--muted); margin:0.3rem 0 0;">${escapeHtml(desc)}</p>` : ""}
      </div>`;
      }).join("");
  };

  timeline.addEventListener("click", async (e) => {
    const delBtn = (e.target as HTMLElement).closest<HTMLElement>(".del-milestone");
    if (delBtn) {
      const card = delBtn.closest<HTMLElement>("[data-milestone-id]");
      if (card?.dataset.milestoneSource === "auto") return;
      const ok = await confirmAction({ title: t("genericDelete"), message: t("genericConfirmDelete"), danger: true });
      if (!ok) return;
      const id = parseInt(delBtn.dataset.id!);
      try {
        await fetchOk(`${API_MILESTONES}/${id}`, {
          method: "DELETE",
          credentials: "include",
        });
        delBtn.closest("[data-milestone-id]")?.remove();
      } catch { /* ignore */ }
      return;
    }

    const editBtn = (e.target as HTMLElement).closest<HTMLElement>(".edit-milestone");
    if (editBtn) {
      const card = editBtn.closest<HTMLElement>("[data-milestone-id]");
      if (card?.dataset.milestoneSource === "auto") return;
      const id = parseInt(editBtn.dataset.id!);
      if (!card) return;
      const currentTitle = card.querySelector("strong:last-of-type")?.textContent || "";
      const currentDate  = card.querySelector<HTMLElement>("strong:first-of-type")?.textContent || "";
      const currentDesc  = card.querySelector("p")?.textContent || "";

      const title = await promptTextAction({ title: t("loreMilestoneEdit"), message: t("loreMilestoneLabel"), defaultValue: currentTitle });
      if (!title) return;
      const date = await promptTextAction({ title: t("loreTimelineTitle"), message: t("loreMilestoneDateLabel"), defaultValue: currentDate });
      const desc = await promptTextAction({ title: t("loreMilestoneDesc"), message: t("loreMilestoneDescLabel"), defaultValue: currentDesc });

      try {
        await fetchOk(`${API_MILESTONES}/${id}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, date: date || "", description: desc || "" }),
        });
        const milestones = await fetchJson<MilestoneRow[]>(API_MILESTONES, { credentials: "include" });
        renderTimeline(milestones);
      } catch { /* ignore */ }
    }
  });

  document.getElementById("btn-add-milestone")!.onclick = async () => {
    const title = await promptTextAction({ title: t("loreMilestoneTitle"), message: t("loreMilestoneLabel") });
    if (!title) return;
    const date = await promptTextAction({ title: t("loreTimelineTitle"), message: t("loreMilestoneDateLabel"), defaultValue: new Date().getFullYear().toString() });
    const desc = await promptTextAction({ title: t("loreMilestoneDesc"), message: t("loreMilestoneDescLabel") });

    try {
      await fetchJson<MilestoneRow>(API_MILESTONES, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, date: date || "", description: desc || "" }),
      });
      const milestones = await fetchJson<MilestoneRow[]>(API_MILESTONES, { credentials: "include" });
      renderTimeline(milestones);
    } catch { /* ignore */ }
  };

  try {
    const [members, milestones] = await Promise.all([
      fetchJson<MemberRow[]>(API_MEMBERS, { credentials: "include" }),
      fetchJson<MilestoneRow[]>(API_MILESTONES, { credentials: "include" }),
    ]);

    const membersGrid = document.getElementById("lore-members-grid")!;
    const active = (members || []).filter(m => m.active);
    if (!active.length) {
      membersGrid.innerHTML = `<div class="empty-state">—</div>`;
    } else {
      membersGrid.innerHTML = active.map(m => `
        <a href="/?view=member&id=${m.id}&from=lore" class="panel lore-member-card" style="background:rgba(255,255,255,0.02); text-align:center; padding:1.2rem; text-decoration:none; color:inherit; display:block;">
          <div class="member-avatar member-avatar--${memberRoleClass(m)}" style="width:64px; height:64px; font-size:1.4rem; margin:0 auto 0.8rem;">
            ${avatarInnerMarkup(m)}
          </div>
          <strong style="display:block; font-size:0.95rem;">${escapeHtml(m.name || m.email.split("@")[0] || m.email)}</strong>
          <span style="font-size:0.7rem; color:var(--muted);">${escapeHtml(memberInstruments(m))}</span>
        </a>
      `).join("");
      bindAvatarFallbacks(membersGrid);
    }

    renderTimeline(milestones);
  } catch { /* ignore */ }

  window.addEventListener("studio-branding-updated", () => {
    if (milestonesCache.length || document.getElementById("lore-timeline")) {
      renderTimeline(milestonesCache);
    }
  });
};
