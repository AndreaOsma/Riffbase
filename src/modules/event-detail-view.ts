/**
 * Single event detail/edit view mounted from the hash router.
 */

import { API_EVENTS, API_SETLISTS } from "../config";
import { t } from "../i18n";
import type { LocaleKey } from "../i18n/types";
import { escapeHtml } from "../utils/sanitize";
import { fetchJson, fetchOk } from "../utils/http";
import { confirmAction } from "../utils/ui";
import type { TaskRef } from "./calendar";
import {
  bindPlacePicker,
  fetchPlaces,
  getEventLocationMapsLink,
  placeSelectOptionsHtml,
  syncPlacePicker,
  type Place,
} from "./places";
import { fetchAllTasks } from "./tasks";
import { resolveEndDateForSave, validateEventSchedule } from "../utils/event-schedule";
import { icon } from "../utils/icons";

const EVENT_TYPE_LABEL_KEY: Record<string, string> = {
  Rehearsal: "eventTypeRehearsal",
  Concert: "eventTypeConcert",
  PhotoSession: "eventTypePhotoSession",
  Soundcheck: "eventTypeSoundcheck",
  StudioRecording: "eventTypeStudioRecording",
  Preproduction: "eventTypePreproduction",
  ContentShoot: "eventTypeContentShoot",
  TechMeeting: "eventTypeTechMeeting",
};

const EVENT_TYPE_OPTIONS = [
  "Rehearsal",
  "Concert",
  "PhotoSession",
  "Soundcheck",
  "StudioRecording",
  "Preproduction",
  "ContentShoot",
  "TechMeeting",
] as const;

function getEventTypeLabel(raw: unknown): string {
  const key = (EVENT_TYPE_LABEL_KEY[String(raw || "").trim()] || "eventTypeRehearsal") as LocaleKey;
  return t(key);
}

export function mountEventDetailView(
  cont: HTMLElement,
  eventId: string,
  showToast: (message: string, variant: "success" | "error" | "info", durationMs?: number) => void,
  _hideScoresModule = false
): void {
  const loadEventDetail = async () => {
    const [ev, places] = await Promise.all([
      fetchJson<Record<string, unknown>>(`${API_EVENTS}/${eventId}`, { credentials: "include" }),
      fetchPlaces().catch(() => [] as Place[]),
    ]);
    const locationMapsHref = getEventLocationMapsLink(String(ev.location || ""), places);
    let setStats: { songs: number; totalDuration: number } | undefined;
    if (ev.setlist_id) {
      try {
        const set = await fetchJson<Record<string, unknown>>(`${API_SETLISTS}/${ev.setlist_id}`, { credentials: "include" });
        const songs = Array.isArray(set?.songs) ? set.songs : [];
        const totalDuration = songs.reduce(
          (acc: number, song: { duration_seconds?: number }) => acc + Math.max(0, Number(song?.duration_seconds) || 0),
          0
        );
        setStats = { songs: songs.length, totalDuration };
      } catch {
        /* ignore */
      }
    }
    const durStr = setStats
      ? `${Math.floor(setStats.totalDuration / 60)}:${String(setStats.totalDuration % 60).padStart(2, "0")}`
      : "";
    cont.innerHTML = `
        <div class="detail-topbar">
          <nav class="breadcrumb">
            <a href="/?view=calendar">${t("eventBreadcrumbCalendar")}</a>
            <span>/</span>
            <span>${t("eventBreadcrumbEvent")}</span>
          </nav>
          <div class="detail-title-row">
            <h1>${escapeHtml(String(ev.title || ""))}</h1>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              <button class="btn btn-ghost btn-compact" id="btn-event-edit">${t("eventEdit")}</button>
              <button class="btn btn-danger btn-compact" id="btn-event-delete" type="button">${t("membersDeleteBtn")}</button>
            </div>
          </div>
        </div>
        <div class="panel" style="margin-top:1.5rem;">
          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap:1.5rem;">
            <div><strong>${t("eventFieldDate")}</strong><br/>${escapeHtml(String(ev.event_date || ""))}${ev.end_date && String(ev.end_date) > String(ev.event_date) ? ` → ${escapeHtml(String(ev.end_date))}` : ""}</div>
            <div><strong>${t("eventFieldType")}</strong><br/>${getEventTypeLabel(ev.event_type)}</div>
            ${ev.start_time ? `<div><strong>${t("eventFieldStart")}</strong><br/>${escapeHtml(String(ev.start_time))}</div>` : ""}
            ${ev.end_time ? `<div><strong>${t("eventFieldEnd")}</strong><br/>${escapeHtml(String(ev.end_time))}</div>` : ""}
            ${
              ev.location
                ? `<div><strong>${t("eventFieldPlace")}</strong><br/><a href="${escapeHtml(locationMapsHref)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);">${icon("pin", { size: 14 })} ${escapeHtml(String(ev.location))}</a></div>`
                : ""
            }
          </div>
        </div>
        <div class="panel" id="event-edit-panel" style="display:none; margin-top:1rem; border-color:var(--accent);">
          <h2>${t("eventEditTitle")}</h2>
          <p id="event-edit-error" role="alert" style="display:none; margin:0 0 0.8rem; font-size:0.78rem; color:var(--danger);">${t("eventEditError")}</p>
          <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:0.75rem;">
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelTitle")}</span><input id="event-edit-title" type="text" value="${escapeHtml(String(ev.title || ""))}" /></label>
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelType")}</span><select id="event-edit-type">${EVENT_TYPE_OPTIONS.map((typeValue) => `<option value="${typeValue}" ${ev.event_type === typeValue ? "selected" : ""}>${escapeHtml(getEventTypeLabel(typeValue))}</option>`).join("")}</select></label>
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelDate")}</span><input id="event-edit-date" type="date" value="${escapeHtml(String(ev.event_date || ""))}" /></label>
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("calFormEndDateLabel")}</span><input id="event-edit-end-date" type="date" value="${escapeHtml(String(ev.end_date || ev.event_date || ""))}" /></label>
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelStart")}</span><input id="event-edit-start" type="time" value="${escapeHtml(String(ev.start_time || ""))}" /></label>
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelEnd")}</span><input id="event-edit-end" type="time" value="${escapeHtml(String(ev.end_time || ""))}" /></label>
            <label class="stack" id="event-edit-loc-wrap" style="gap:0.3rem;">
              <span class="label-muted">${t("eventLabelPlace")}</span>
              <select id="event-edit-place-select">${placeSelectOptionsHtml(places)}</select>
              <input id="event-edit-location" type="text" value="${escapeHtml(String(ev.location || ""))}" placeholder="${t("calFormLocPlaceholder")}" />
              <a href="/?view=places" style="font-size:0.75rem; color:var(--muted);">${t("placesManageLink")}</a>
            </label>
          </div>
          <label class="stack" style="gap:0.3rem; margin-top:0.75rem;"><span class="label-muted">${t("eventLabelTech")}</span><textarea id="event-edit-tech" style="width:100%; min-height:90px;">${escapeHtml(String(ev.tech_notes || ""))}</textarea></label>
          <div class="stack" style="gap:0.3rem; margin-top:0.75rem;">
            <span class="label-muted">${t("calFormTasksLabel")}</span>
            <div id="event-edit-tasks-list" style="font-size:0.82rem; color:var(--muted);">${t("calFormTasksLoading")}</div>
          </div>
          <div style="display:flex; gap:0.5rem; justify-content:flex-end; margin-top:0.8rem;">
            <button class="btn btn-ghost" id="btn-event-edit-cancel">${t("eventCancel")}</button>
            <button class="btn btn-primary" id="btn-event-edit-save">${t("eventSave")}</button>
          </div>
        </div>
        ${ev.tech_notes ? `<div class="panel" style="margin-top:1rem;"><h2>${t("eventTechNotesTitle")}</h2><p style="margin:0; white-space:pre-wrap;">${escapeHtml(String(ev.tech_notes))}</p></div>` : ""}
        ${Array.isArray(ev.task_refs) && (ev.task_refs as TaskRef[]).length ? `
          <div class="panel" style="margin-top:1rem;">
            <h2>${t("eventTasksTitle")}</h2>
            <div id="event-detail-tasks" style="display:flex; flex-direction:column; gap:0.4rem; margin-top:0.4rem;">
              ${(ev.task_refs as TaskRef[]).map((ref) => `
                <div style="display:flex; align-items:center; gap:0.6rem; font-size:0.88rem;">
                  <span>${escapeHtml(String(ref.song_title || ""))}</span>
                  <span style="color:var(--muted);">— ${escapeHtml(String(ref.task_type))}</span>
                  <a class="btn btn-ghost btn-compact" href="/?view=song&song=${ref.song_id}" style="margin-left:auto; font-size:0.78rem;">${t("taskSongLink")}</a>
                </div>`).join("")}
            </div>
          </div>` : ""}
        ${
          ev.setlist_id
            ? `<div class="panel" style="margin-top:2rem; border-color:var(--accent);"><h2>${t("eventLinkedSetlist")}</h2><a href="/?view=setlist&setlist=${ev.setlist_id}" style="text-decoration:none; color:var(--text); font-weight:700;">${icon("setlist", { size: 16 })} ${escapeHtml(String(ev.setlist_title || ""))}</a>${
                setStats
                  ? `<p style="margin:0.7rem 0 0; font-size:0.82rem; color:var(--muted);">${t("eventSetlistStats", { songs: setStats.songs, dur: durStr })}</p>`
                  : ""
              }<div style="margin-top:0.9rem; display:flex; gap:0.5rem; flex-wrap:wrap;"><a class="btn btn-ghost btn-compact" href="/?view=setlist&setlist=${ev.setlist_id}">${t("eventOpenSetlist")}</a><a class="btn btn-primary btn-compact" href="/?view=setlist&setlist=${ev.setlist_id}&open_performance=1">${t("eventStageMode")}</a></div></div>`
            : ""
        }
      `;
    const editBtn = document.getElementById("btn-event-edit") as HTMLButtonElement | null;
    const editPanel = document.getElementById("event-edit-panel") as HTMLDivElement | null;
    const editErr = document.getElementById("event-edit-error") as HTMLParagraphElement | null;
    const typeInput = document.getElementById("event-edit-type") as HTMLSelectElement | null;
    const locWrap = document.getElementById("event-edit-loc-wrap") as HTMLLabelElement | null;
    const placeSelect = document.getElementById("event-edit-place-select") as HTMLSelectElement | null;
    const locInput = document.getElementById("event-edit-location") as HTMLInputElement | null;
    if (placeSelect && locInput) {
      syncPlacePicker(placeSelect, locInput, places, String(ev.location || ""));
      bindPlacePicker(placeSelect, locInput, places);
    }
    typeInput?.addEventListener("change", () => {
      if (!locWrap) return;
      locWrap.style.display = "";
    });

    let detailTasksRendered = false;
    const renderDetailTaskCheckboxes = async () => {
      const listEl = document.getElementById("event-edit-tasks-list");
      if (!listEl || detailTasksRendered) return;
      detailTasksRendered = true;
      try {
        const allTasks = await fetchAllTasks();
        if (!allTasks.length) {
          listEl.innerHTML = `<span>${t("calFormTasksEmpty")}</span>`;
          return;
        }
        const currentRefs = Array.isArray(ev.task_refs) ? (ev.task_refs as TaskRef[]) : [];
        const checkedSet = new Set(currentRefs.map((r) => `${r.song_id}:${r.task_type}`));
        listEl.innerHTML = `<div style="display:flex; flex-direction:column; gap:0.3rem; max-height:160px; overflow-y:auto; padding:0.3rem 0;">
          ${allTasks.map((task) => {
            const key = `${task.songId}:${task.type}`;
            return `<label style="display:flex; align-items:center; gap:0.5rem; font-size:0.82rem; cursor:pointer;">
              <input type="checkbox" class="event-edit-task-check" data-song-id="${task.songId}" data-task-type="${escapeHtml(task.type)}" ${checkedSet.has(key) ? "checked" : ""} />
              <span>${escapeHtml(task.songTitle)}</span>
              <span style="color:var(--muted);">— ${escapeHtml(task.taskLabel)}</span>
            </label>`;
          }).join("")}
        </div>`;
      } catch {
        const listEl2 = document.getElementById("event-edit-tasks-list");
        if (listEl2) listEl2.innerHTML = "";
      }
    };

    editBtn?.addEventListener("click", () => {
      if (!editPanel) return;
      const isOpening = editPanel.style.display === "none";
      editPanel.style.display = isOpening ? "block" : "none";
      if (isOpening) renderDetailTaskCheckboxes();
    });
    document.getElementById("btn-event-edit-cancel")?.addEventListener("click", () => {
      if (editPanel) editPanel.style.display = "none";
    });
    document.getElementById("btn-event-edit-save")?.addEventListener("click", async () => {
      const titleInput = document.getElementById("event-edit-title") as HTMLInputElement | null;
      const dateInput = document.getElementById("event-edit-date") as HTMLInputElement | null;
      const endDateInput = document.getElementById("event-edit-end-date") as HTMLInputElement | null;
      const startInput = document.getElementById("event-edit-start") as HTMLInputElement | null;
      const endInput = document.getElementById("event-edit-end") as HTMLInputElement | null;
      const techInput = document.getElementById("event-edit-tech") as HTMLTextAreaElement | null;
      const title = String(titleInput?.value || "").trim();
      const eventType = typeInput?.value || "Rehearsal";
      const eventDate = String(dateInput?.value || "").trim();
      const endDateRaw = String(endDateInput?.value || "").trim();
      const startTime = String(startInput?.value || "").trim();
      const endTime = String(endInput?.value || "").trim();
      const location = String(locInput?.value || "").trim();
      if (!title || !eventDate || !startTime || !location) {
        if (editErr) editErr.style.display = "block";
        return;
      }
      const scheduleCheck = validateEventSchedule(eventDate, endDateRaw || eventDate, startTime, endTime);
      if (scheduleCheck === "dateOrder") {
        if (editErr) editErr.style.display = "block";
        showToast(t("toastEventDateOrder"), "error", 1800);
        return;
      }
      if (scheduleCheck === "timeOrder") {
        if (editErr) editErr.style.display = "block";
        showToast(t("toastEventTimeOrder"), "error", 1800);
        return;
      }
      const resolvedEndDate = resolveEndDateForSave(eventDate, endDateRaw, startTime, endTime);
      if (editErr) editErr.style.display = "none";
      try {
        const task_refs = Array.from(
          document.querySelectorAll<HTMLInputElement>(".event-edit-task-check:checked")
        ).map((el) => ({ song_id: Number(el.dataset.songId), task_type: el.dataset.taskType ?? "" }));
        await fetchOk(`${API_EVENTS}/${eventId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            title,
            event_type: eventType,
            event_date: eventDate,
            end_date: resolvedEndDate !== eventDate ? resolvedEndDate : null,
            start_time: startTime,
            end_time: endTime || null,
            location: location || null,
            tech_notes: String(techInput?.value || "").trim() || null,
            task_refs,
          }),
        });
        showToast(t("toastEventUpdated"), "success", 1400);
        await loadEventDetail();
      } catch {
        showToast(t("toastEventUpdateFail"), "error", 1800);
      }
    });
    document.getElementById("btn-event-delete")?.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: t("calDeleteEventTitle"),
        message: t("calDeleteEventMessage"),
        confirmText: t("membersDeleteBtn"),
        danger: true
      });
      if (!ok) return;
      try {
        await fetchOk(`${API_EVENTS}/${eventId}`, { method: "DELETE", credentials: "include" });
        showToast(t("calEventDeleted"), "success", 1400);
        window.location.href = "/?view=calendar";
      } catch {
        showToast(t("toastEventUpdateFail"), "error", 1800);
      }
    });
  };
  loadEventDetail().catch(() => {
    cont.innerHTML = `
        <div class="detail-topbar">
          <nav class="breadcrumb">
            <a href="/?view=calendar">${t("eventBreadcrumbCalendar")}</a>
            <span>/</span>
            <span>${t("eventBreadcrumbEvent")}</span>
          </nav>
        </div>
        <p class="panel">${t("eventLoadError")}</p>
      `;
  });
}
