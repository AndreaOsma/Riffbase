/**
 * Single event detail/edit view mounted from the hash router.
 */

import { API_EVENTS, API_SETLISTS } from "../config";
import { t } from "../i18n";
import { escapeHtml } from "../utils/sanitize";
import { fetchJson, fetchOk } from "../utils/http";
import { confirmAction } from "../utils/ui";
import { getMapsLink } from "./calendar";

export function mountEventDetailView(
  cont: HTMLElement,
  eventId: string,
  showToast: (message: string, variant: "success" | "error" | "info", durationMs?: number) => void,
  hideScoresModule = false
): void {
  const loadEventDetail = async () => {
    const ev = await fetchJson<Record<string, unknown>>(`${API_EVENTS}/${eventId}`, { credentials: "same-origin" });
    let setStats: { songs: number; totalDuration: number } | undefined;
    if (ev.setlist_id) {
      try {
        const set = await fetchJson<Record<string, unknown>>(`${API_SETLISTS}/${ev.setlist_id}`, { credentials: "same-origin" });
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
              <button class="btn btn-ghost btn-compact" id="btn-event-delete" style="color:#ff8080;">${t("membersDeleteBtn")}</button>
            </div>
          </div>
        </div>
        <div class="panel" style="margin-top:1.5rem;">
          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap:1.5rem;">
            <div><strong>${t("eventFieldDate")}</strong><br/>${escapeHtml(String(ev.event_date || ""))}</div>
            <div><strong>${t("eventFieldType")}</strong><br/>${ev.event_type === "Concert" ? t("eventTypeConcert") : t("eventTypeRehearsal")}</div>
            ${ev.start_time ? `<div><strong>${t("eventFieldStart")}</strong><br/>${escapeHtml(String(ev.start_time))}</div>` : ""}
            ${ev.end_time ? `<div><strong>${t("eventFieldEnd")}</strong><br/>${escapeHtml(String(ev.end_time))}</div>` : ""}
            ${
              ev.location
                ? `<div><strong>${t("eventFieldPlace")}</strong><br/><a href="${getMapsLink(String(ev.location))}" target="_blank" style="color:var(--accent);">📍 ${escapeHtml(String(ev.location))}</a></div>`
                : ""
            }
          </div>
        </div>
        <div class="panel" id="event-edit-panel" style="display:none; margin-top:1rem; border-color:var(--accent);">
          <h2>${t("eventEditTitle")}</h2>
          <p id="event-edit-error" style="display:none; margin:0 0 0.8rem; font-size:0.78rem; color:#ff9f9f;">${t("eventEditError")}</p>
          <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:0.75rem;">
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelTitle")}</span><input id="event-edit-title" type="text" value="${escapeHtml(String(ev.title || ""))}" /></label>
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelType")}</span><select id="event-edit-type"><option value="Rehearsal" ${ev.event_type === "Rehearsal" ? "selected" : ""}>${t("calEventTypeRehearsal")}</option><option value="Concert" ${ev.event_type === "Concert" ? "selected" : ""}>${t("calEventTypeConcert")}</option></select></label>
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelDate")}</span><input id="event-edit-date" type="date" value="${escapeHtml(String(ev.event_date || ""))}" /></label>
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelStart")}</span><input id="event-edit-start" type="time" value="${escapeHtml(String(ev.start_time || ""))}" /></label>
            <label class="stack" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelEnd")}</span><input id="event-edit-end" type="time" value="${escapeHtml(String(ev.end_time || ""))}" /></label>
            <label class="stack" id="event-edit-loc-wrap" style="gap:0.3rem;"><span class="label-muted">${t("eventLabelPlace")}</span><input id="event-edit-location" type="text" value="${escapeHtml(String(ev.location || ""))}" /></label>
          </div>
          <label class="stack" style="gap:0.3rem; margin-top:0.75rem;"><span class="label-muted">${t("eventLabelTech")}</span><textarea id="event-edit-tech" style="width:100%; min-height:90px;">${escapeHtml(String(ev.tech_notes || ""))}</textarea></label>
          <div style="display:flex; gap:0.5rem; justify-content:flex-end; margin-top:0.8rem;">
            <button class="btn btn-ghost" id="btn-event-edit-cancel">${t("eventCancel")}</button>
            <button class="btn btn-primary" id="btn-event-edit-save">${t("eventSave")}</button>
          </div>
        </div>
        ${ev.tech_notes ? `<div class="panel" style="margin-top:1rem;"><h2>${t("eventTechNotesTitle")}</h2><p style="margin:0; white-space:pre-wrap;">${escapeHtml(String(ev.tech_notes))}</p></div>` : ""}
        ${
          ev.setlist_id
            ? `<div class="panel" style="margin-top:2rem; border-color:var(--accent);"><h2>${t("eventLinkedSetlist")}</h2><a href="/?view=setlist&setlist=${ev.setlist_id}" style="text-decoration:none; color:white; font-weight:700;">🎼 ${escapeHtml(String(ev.setlist_title || ""))}</a>${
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
    const locInput = document.getElementById("event-edit-location") as HTMLInputElement | null;
    typeInput?.addEventListener("change", () => {
      if (!locWrap) return;
      locWrap.style.display = "";
    });
    editBtn?.addEventListener("click", () => {
      if (!editPanel) return;
      editPanel.style.display = editPanel.style.display === "none" ? "block" : "none";
    });
    document.getElementById("btn-event-edit-cancel")?.addEventListener("click", () => {
      if (editPanel) editPanel.style.display = "none";
    });
    document.getElementById("btn-event-edit-save")?.addEventListener("click", async () => {
      const titleInput = document.getElementById("event-edit-title") as HTMLInputElement | null;
      const dateInput = document.getElementById("event-edit-date") as HTMLInputElement | null;
      const startInput = document.getElementById("event-edit-start") as HTMLInputElement | null;
      const endInput = document.getElementById("event-edit-end") as HTMLInputElement | null;
      const techInput = document.getElementById("event-edit-tech") as HTMLTextAreaElement | null;
      const title = String(titleInput?.value || "").trim();
      const eventType = typeInput?.value || "Rehearsal";
      const eventDate = String(dateInput?.value || "").trim();
      const startTime = String(startInput?.value || "").trim();
      const endTime = String(endInput?.value || "").trim();
      const location = String(locInput?.value || "").trim();
      if (!title || !eventDate || !startTime || !location) {
        if (editErr) editErr.style.display = "block";
        return;
      }
      if (editErr) editErr.style.display = "none";
      try {
        await fetchOk(`${API_EVENTS}/${eventId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            title,
            event_type: eventType,
            event_date: eventDate,
            start_time: startTime,
            end_time: endTime || null,
            location: location || null,
            tech_notes: String(techInput?.value || "").trim() || null,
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
        await fetchOk(`${API_EVENTS}/${eventId}`, { method: "DELETE", credentials: "same-origin" });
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
