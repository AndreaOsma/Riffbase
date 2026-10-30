/**
 * Monthly band calendar: events CRUD, templates, conflicts, and iCal subscription link.
 */

import { API_EVENTS, API_SETLISTS } from "../config";
import { getLocale, t } from "../i18n";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";
import { confirmAction } from "../utils/ui";
import { fetchAllTasks, type SongTask } from "./tasks";
import type { ShowToast } from "../types/api";
import {
  bindPlacePicker,
  fetchPlaces,
  placeSelectOptionsHtml,
  syncPlacePicker,
  type Place,
} from "./places";
import {
  effectiveEndDate,
  eventVisibleOnCalendarDay,
  resolveEndDateForSave,
  scheduleIntervalsOverlap,
  spansMultipleDays,
  validateEventSchedule,
} from "../utils/event-schedule";
import { icon } from "../utils/icons";

export type TaskRef = { song_id: number; task_type: string; song_title?: string };

export type BandEvent = {
  id: number;
  title: string;
  description?: string;
  event_date: string;
  end_date?: string | null;
  event_type: string;
  location?: string;
  arrival_time?: string;
  start_time?: string;
  end_time?: string;
  tech_notes?: string;
  setlist_id?: number;
  setlist_title?: string;
  series_id?: string;
  recurrence_rule?: string;
  recurrence_index?: number;
  task_refs?: TaskRef[];
};

const EVENT_TYPE_OPTIONS = [
  { value: "Rehearsal", labelKey: "calEventTypeRehearsal", apiTitleKey: "eventTypeRehearsal", color: "rgba(255,255,255,0.1)", border: "#3498db", defaultStart: "19:00", defaultEnd: "21:00" },
  { value: "Concert", labelKey: "calEventTypeConcert", apiTitleKey: "eventTypeConcert", color: "var(--accent)", border: "#ffd700", defaultStart: "20:00", defaultEnd: "22:00" },
  { value: "PhotoSession", labelKey: "calEventTypePhotoSession", apiTitleKey: "eventTypePhotoSession", color: "rgba(230,126,34,0.2)", border: "#e67e22", defaultStart: "10:00", defaultEnd: "13:00" },
  { value: "Soundcheck", labelKey: "calEventTypeSoundcheck", apiTitleKey: "eventTypeSoundcheck", color: "rgba(155,89,182,0.25)", border: "#9b59b6", defaultStart: "17:30", defaultEnd: "19:00" },
  { value: "StudioRecording", labelKey: "calEventTypeStudioRecording", apiTitleKey: "eventTypeStudioRecording", color: "rgba(46,204,113,0.2)", border: "#2ecc71", defaultStart: "10:00", defaultEnd: "14:00" },
  { value: "Preproduction", labelKey: "calEventTypePreproduction", apiTitleKey: "eventTypePreproduction", color: "rgba(241,196,15,0.2)", border: "#f1c40f", defaultStart: "18:00", defaultEnd: "20:00" },
  { value: "ContentShoot", labelKey: "calEventTypeContentShoot", apiTitleKey: "eventTypeContentShoot", color: "rgba(52,152,219,0.2)", border: "#2980b9", defaultStart: "11:00", defaultEnd: "15:00" },
  { value: "TechMeeting", labelKey: "calEventTypeTechMeeting", apiTitleKey: "eventTypeTechMeeting", color: "rgba(149,165,166,0.2)", border: "#7f8c8d", defaultStart: "18:30", defaultEnd: "19:30" },
] as const;

function getEventTypeMeta(raw: string | undefined) {
  const value = String(raw || "").trim();
  return EVENT_TYPE_OPTIONS.find((opt) => opt.value === value)
    || EVENT_TYPE_OPTIONS.find((opt) => opt.value.toLowerCase() === value.toLowerCase())
    || EVENT_TYPE_OPTIONS[0];
}

function getEventTypeApiTitle(raw: string | undefined): string {
  const meta = getEventTypeMeta(raw);
  return t(meta.apiTitleKey);
}

function shiftIsoDate(baseIso: string, days: number): string {
  const d = new Date(`${baseIso}T00:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function parseIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

function addMonthsIso(baseIso: string, months: number): string {
  const d = parseIsoDate(baseIso);
  const y = d.getFullYear();
  const m = d.getMonth() + months;
  const day = d.getDate();
  const target = new Date(y, m, 1);
  target.setMonth(target.getMonth() + 1);
  target.setDate(0);
  const maxDay = target.getDate();
  const out = new Date(y, m, Math.min(day, maxDay));
  return `${out.getFullYear()}-${String(out.getMonth() + 1).padStart(2, "0")}-${String(out.getDate()).padStart(2, "0")}`;
}

type RecurrencePayload = {
  freq: "daily" | "weekly" | "monthly";
  interval: number;
  count?: number;
  until_date?: string;
  weekdays?: number[];
};

function previewRecurrenceDates(baseIso: string, recurrence: RecurrencePayload): string[] {
  const out: string[] = [];
  const count = Math.max(1, Math.min(366, recurrence.count || 1));
  const until = recurrence.until_date ? parseIsoDate(recurrence.until_date) : null;
  let cursor = baseIso;
  let guard = 0;
  while (out.length < count && guard < 5000) {
    guard += 1;
    const cursorDt = parseIsoDate(cursor);
    if (until && cursorDt > until) break;
    if (recurrence.freq === "weekly" && recurrence.weekdays?.length) {
      if (recurrence.weekdays.includes(cursorDt.getDay() === 0 ? 7 : cursorDt.getDay())) out.push(cursor);
      cursor = shiftIsoDate(cursor, 1);
      continue;
    }
    out.push(cursor);
    if (recurrence.freq === "daily") cursor = shiftIsoDate(cursor, recurrence.interval);
    else if (recurrence.freq === "weekly") cursor = shiftIsoDate(cursor, recurrence.interval * 7);
    else cursor = addMonthsIso(cursor, recurrence.interval);
  }
  return out;
}

function hasScheduleConflict(a: BandEvent, b: BandEvent): boolean {
  return scheduleIntervalsOverlap(a, b);
}

export { getMapsLink } from "../utils/maps-link";

function getIcalSubscribeLink(): { href: string; external: boolean } {
  const raw = new URL("/calendar-feed", window.location.origin);
  const host = raw.hostname.toLowerCase();
  const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "::1";
  // Calendar providers may flag plain HTTP feeds as insecure.
  // Prefer HTTPS whenever we're not in local development.
  if (!isLocalHost && raw.protocol !== "https:") raw.protocol = "https:";
  const isApple = /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!isApple) return { href: raw.toString(), external: true };
  const webcal = `webcal://${raw.host}${raw.pathname}${raw.search}`;
  return { href: webcal, external: false };
}

/**
 * Renders the monthly calendar view.
 */
export const renderCalendar = (container: HTMLElement, showToast: ShowToast) => {
  let currDate = new Date();
  let cachedAllTasks: SongTask[] | null = null;

  const loadAndRenderTaskCheckboxes = async (checkedRefs: TaskRef[]) => {
    const listEl = document.getElementById("event-tasks-list");
    if (!listEl) return;
    if (!cachedAllTasks) {
      listEl.innerHTML = `<span>${t("calFormTasksLoading")}</span>`;
      try {
        cachedAllTasks = await fetchAllTasks();
      } catch {
        listEl.innerHTML = "";
        return;
      }
    }
    if (!cachedAllTasks.length) {
      listEl.innerHTML = `<span>${t("calFormTasksEmpty")}</span>`;
      return;
    }
    const checkedSet = new Set(checkedRefs.map((r) => `${r.song_id}:${r.task_type}`));
    listEl.innerHTML = `<div style="display:flex; flex-direction:column; gap:0.3rem; max-height:160px; overflow-y:auto; padding:0.3rem 0;">
      ${cachedAllTasks.map((task) => {
        const key = `${task.songId}:${task.type}`;
        return `<label style="display:flex; align-items:center; gap:0.5rem; font-size:0.82rem; cursor:pointer;">
          <input type="checkbox" class="event-task-check" data-song-id="${task.songId}" data-task-type="${escapeHtml(task.type)}" ${checkedSet.has(key) ? "checked" : ""} />
          <span>${escapeHtml(task.songTitle)}</span>
          <span style="color:var(--muted);">— ${escapeHtml(task.taskLabel)}</span>
        </label>`;
      }).join("")}
    </div>`;
  };

  const getCheckedTaskRefs = (): TaskRef[] => {
    return Array.from(document.querySelectorAll<HTMLInputElement>(".event-task-check:checked")).map((el) => ({
      song_id: Number(el.dataset.songId),
      task_type: el.dataset.taskType ?? "",
    }));
  };

  const scheduleUndoableDelete = (opts: {
    pendingMessage: string;
    onCommit: () => Promise<void>;
    onUndoMessage?: string;
    onSuccessMessage?: string;
  }) => {
    const timer = window.setTimeout(async () => {
      await opts.onCommit();
      if (opts.onSuccessMessage) showToast(opts.onSuccessMessage, "success", 1400);
    }, 5000);
    showToast(opts.pendingMessage, "info", 5200, {
      label: t("undo"),
      onClick: () => {
        window.clearTimeout(timer);
        showToast(opts.onUndoMessage || t("actionCancelled"), "info", 1200);
      }
    });
  };

  const drawCalendar = async () => {
    const year = currDate.getFullYear(), month = currDate.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const offset = (firstDay === 0 ? 6 : firstDay - 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    
    let events: BandEvent[] = [];
    let setlists: Array<{ id: number; title: string }> = [];
    let places: Place[] = [];
    try {
      events = await fetchJson<BandEvent[]>(API_EVENTS, { credentials: "include" });
    } catch {
      showToast(t("toastEventsLoadFail"), "error");
    }
    try {
      setlists = await fetchJson<Array<{ id: number; title: string }>>(API_SETLISTS, { credentials: "include" });
    } catch {
      // keep rendering even if setlists are unavailable
    }
    try {
      places = await fetchPlaces();
    } catch {
      // calendar still works with free-text location
    }
    const conflictIds = new Set<number>();
    const byDate = new Map<string, BandEvent[]>();
    events.forEach((ev) => {
      const list = byDate.get(ev.event_date) || [];
      list.push(ev);
      byDate.set(ev.event_date, list);
    });
    byDate.forEach((group) => {
      for (let i = 0; i < group.length; i += 1) {
        for (let j = i + 1; j < group.length; j += 1) {
          if (hasScheduleConflict(group[i], group[j])) {
            conflictIds.add(group[i].id);
            conflictIds.add(group[j].id);
          }
        }
      }
    });
    const localeTag = getLocale() === "en" ? "en-US" : "es-ES";
    const icalSubscribe = getIcalSubscribeLink();
    const monthTitleRaw = new Intl.DateTimeFormat(localeTag, { month: "long", year: "numeric" }).format(new Date(year, month, 1));
    const monthTitle = monthTitleRaw.replace(/^./, (c) => c.toUpperCase());
    const mondayRef = new Date(2024, 0, 1);
    const weekdayHeaders = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(mondayRef);
      d.setDate(mondayRef.getDate() + i);
      const long = new Intl.DateTimeFormat(localeTag, { weekday: "short" }).format(d);
      const short = new Intl.DateTimeFormat(localeTag, { weekday: "narrow" }).format(d);
      return { long, short };
    });

    container.innerHTML = `
      <div class="calendar-page">
      <div class="calendar-page-header">
        <h1 class="calendar-page-title">${monthTitle}</h1>
        <div class="calendar-toolbar">
          <button class="btn btn-ghost btn-compact" id="cal-today" type="button">${t("calToday")}</button>
          <button class="btn btn-ghost btn-compact" id="cal-prev" type="button" aria-label="${t("calPrevMonth")}">←</button>
          <button class="btn btn-ghost btn-compact" id="cal-next" type="button" aria-label="${t("calNextMonth")}">→</button>
          <a class="btn btn-ghost btn-compact cal-ical-btn" href="${escapeHtml(icalSubscribe.href)}" ${icalSubscribe.external ? 'target="_blank" rel="noopener noreferrer"' : ""} title="${t("calSubscribeIcalTitle")}">
            <span class="cal-ical-long">${t("calSubscribeIcal")}</span>
            <span class="cal-ical-short">${t("calSubscribeIcalShort")}</span>
          </a>
          <button class="btn btn-primary btn-compact" id="btn-new-event" type="button">${t("calNewEventBtn")}</button>
        </div>
      </div>
      ${conflictIds.size > 0 ? `
      <div class="panel calendar-conflict-hint">
        ${t("calConflictHint")}
      </div>` : ""}

      <div id="new-event-panel" class="panel calendar-event-form-panel" style="display:none;">
        <h2 id="event-form-title" class="calendar-event-form-panel__title">${t("calendarNewEventTitle")}</h2>
        <input type="hidden" id="event-id-input" value="" />
        <p id="event-form-error" class="calendar-event-form-panel__error">${t("eventEditError")}</p>
        <div class="calendar-form-templates">
          <button type="button" class="btn btn-ghost btn-compact" id="btn-template-rehearsal">${t("calTemplateRehearsal")}</button>
          <button type="button" class="btn btn-ghost btn-compact" id="btn-template-concert">${t("calTemplateConcert")}</button>
        </div>
        <div class="calendar-event-form-row">
          <div class="stack calendar-form-field"><label style="font-size:0.8rem;">${t("calFormTypeLabel")}</label><select id="event-type-select">${EVENT_TYPE_OPTIONS.map((opt) => `<option value="${opt.value}">${escapeHtml(t(opt.labelKey))}</option>`).join("")}</select></div>
          <div class="stack calendar-form-field"><label style="font-size:0.8rem;">${t("calFormDateLabel")}</label><input type="date" id="event-date-input" /></div>
          <div class="stack calendar-form-field"><label style="font-size:0.8rem;">${t("calFormEndDateLabel")}</label><input type="date" id="event-end-date-input" /></div>
          <div id="event-times-cont" class="calendar-event-times">
            <div class="stack calendar-form-field"><label style="font-size:0.8rem;">${t("calFormStartLabel")}</label><input type="time" id="event-start-input" /></div>
            <div class="stack calendar-form-field"><label style="font-size:0.8rem;">${t("calFormEndLabel")}</label><input type="time" id="event-end-input" /></div>
          </div>
          <div class="stack calendar-form-field calendar-form-field--grow" id="event-loc-cont">
            <label style="font-size:0.8rem;">${t("calFormPlaceLabel")}</label>
            <select id="event-place-select">${placeSelectOptionsHtml(places)}</select>
            <input type="text" id="event-location-input" placeholder="${t("calFormLocPlaceholder")}" />
            <a href="/?view=places" style="font-size:0.75rem; color:var(--muted); align-self:flex-start;">${t("placesManageLink")}</a>
          </div>
          <div class="stack calendar-form-field calendar-form-field--grow">
            <label style="font-size:0.8rem;">${t("calFormSetlistLabel")}</label>
            <select id="event-setlist-input">
              <option value="">${t("calFormNoSetlist")}</option>
              ${setlists.map((s) => `<option value="${s.id}">${escapeHtml(s.title)}</option>`).join("")}
            </select>
          </div>
          <div class="calendar-event-form-actions">
            <button class="btn btn-ghost" id="btn-cancel-event" type="button">${t("calFormCancel")}</button>
            <button class="btn btn-ghost" id="btn-del-event" type="button" style="display:none; color:red;">${t("calFormDelete")}</button>
            <button class="btn btn-ghost" id="btn-save-series-event" type="button" style="display:none;">${t("calendarSaveSeries")}</button>
            <button class="btn btn-ghost" id="btn-save-series-forward-event" type="button" style="display:none;">${t("calendarSaveSeriesFromHere")}</button>
            <button class="btn btn-ghost" id="btn-del-series-event" type="button" style="display:none;">${t("calendarDeleteSeries")}</button>
            <button class="btn btn-primary" id="btn-save-event" type="button">${t("calFormSave")}</button>
          </div>
        </div>
        <div class="stack calendar-form-section">
          <label class="calendar-form-label">${t("calFormTechNotesLabel")}</label>
          <textarea id="event-tech-notes-input" class="calendar-form-textarea" placeholder="${t("calFormTechPlaceholder")}"></textarea>
        </div>
        <div class="stack calendar-form-section">
          <label class="calendar-form-label">${t("calFormTasksLabel")}</label>
          <div id="event-tasks-list" class="calendar-form-tasks">${t("calFormTasksLoading")}</div>
        </div>
        <div class="stack calendar-form-section">
          <label class="calendar-form-label">${t("calendarRecurrenceAdvanced")}</label>
          <div class="calendar-recurrence-row">
            <select id="event-recur-freq" class="calendar-recurrence-field">
              <option value="none">${t("calendarRecurrenceNone")}</option>
              <option value="daily">${t("calendarRecurrenceDaily")}</option>
              <option value="weekly">${t("calendarRecurrenceWeekly")}</option>
              <option value="monthly">${t("calendarRecurrenceMonthly")}</option>
            </select>
            <input id="event-recur-interval" class="calendar-recurrence-field calendar-recurrence-field--narrow" type="number" min="1" max="60" value="1" title="${t("calendarRecurrenceEveryN")}" />
            <select id="event-recur-end-mode" class="calendar-recurrence-field">
              <option value="count">${t("calendarRecurrenceEndByCount")}</option>
              <option value="until">${t("calendarRecurrenceEndByDate")}</option>
            </select>
            <input id="event-recur-count" class="calendar-recurrence-field calendar-recurrence-field--narrow" type="number" min="1" max="366" value="1" title="${t("calendarRecurrenceTotalCount")}" />
            <input id="event-recur-until" class="calendar-recurrence-field" type="date" style="display:none;" />
          </div>
          <div id="event-recur-weekdays" class="calendar-recur-weekdays" style="display:none;">
            ${Array.from({ length: 7 }, (_, idx) => {
              const weekday = idx + 1;
              const d = new Date(mondayRef);
              d.setDate(mondayRef.getDate() + idx);
              const label = new Intl.DateTimeFormat(localeTag, { weekday: "narrow" }).format(d).toUpperCase();
              return `<label class="btn btn-ghost btn-compact" style="display:inline-flex; align-items:center; gap:0.3rem;"><input type="checkbox" class="event-recur-wd" value="${weekday}" />${escapeHtml(label)}</label>`;
            }).join("")}
          </div>
          <small id="event-recur-preview" class="calendar-recur-preview"></small>
        </div>
      </div>

      <p class="calendar-scroll-hint" aria-hidden="true">${t("calMobileScrollHint")}</p>
      <div class="calendar-month-scroll">
        <div class="calendar-month-grid">
        ${weekdayHeaders.map((d) => `<div class="calendar-weekday"><span class="calendar-weekday-long">${d.long}</span><span class="calendar-weekday-short" aria-hidden="true">${d.short}</span></div>`).join("")}
        ${Array(offset).fill(0).map(() => `<div class="calendar-day calendar-day--empty" aria-hidden="true"></div>`).join("")}
        ${Array(daysInMonth).fill(0).map((_, i) => {
          const day = i + 1;
          const ds = `${year}-${(month+1).toString().padStart(2,'0')}-${day.toString().padStart(2,'0')}`;
          const devents = events
            .filter((e) => eventVisibleOnCalendarDay(e, ds))
            .sort((a, b) => String(a.start_time || "99:99").localeCompare(String(b.start_time || "99:99")));
          const maxVisible = window.matchMedia("(max-width: 480px)").matches ? 2 : 4;
          const visibleEvents = devents.slice(0, maxVisible);
          const hiddenCount = devents.length - visibleEvents.length;
          const isToday = ds === new Date().toISOString().split('T')[0];
          const dayBg = isToday ? "rgba(212, 114, 168, 0.1)" : (devents.length ? "rgba(255,255,255,0.02)" : "transparent");
          return `<div class="calendar-day${isToday ? " calendar-day--today" : ""}" style="background:${dayBg};">
            <div class="calendar-day-num">${day}</div>
            <div class="calendar-day-events">${visibleEvents.map(e => {
              const onEndDayOnly = e.event_date !== ds && effectiveEndDate(e) === ds;
              const timeLabel = onEndDayOnly
                ? (e.end_time ? `→ ${escapeHtml(e.end_time)}` : t("calEventEndsThisDay"))
                : (e.start_time ? escapeHtml(e.start_time) : "");
              const overnight = spansMultipleDays(e) && e.event_date === ds;
              return `
              <div class="event-item calendar-event-item" data-id="${e.id}" style="background:${getEventTypeMeta(e.event_type).color}; border-left:3px solid ${getEventTypeMeta(e.event_type).border};">
                <div class="calendar-event-item-main">
                  <strong class="calendar-event-title">${escapeHtml(e.title)}</strong>
                  <span class="calendar-event-meta">
                    ${conflictIds.has(e.id) ? `<span class="calendar-event-warn" title="${escapeHtml(t("calConflictTooltip"))}" role="img" aria-label="${escapeHtml(t("calConflictTooltip"))}">${icon("alert", { size: 14 })}</span>` : ""}
                    ${timeLabel ? `<span class="calendar-event-time">${timeLabel}</span>` : ""}
                    ${overnight ? `<span class="calendar-event-overnight" title="${escapeHtml(t("calEventOvernightHint"))}">+1</span>` : ""}
                    ${e.series_id ? `<span class="calendar-event-series" title="${escapeHtml(t("calendarSeriesEventTitle"))}">↻</span>` : ""}
                  </span>
                </div>
                ${e.location ? `<span class="calendar-event-loc">${icon("pin", { size: 12 })} ${escapeHtml(e.location.split(",")[0])}</span>` : ""}
              </div>`;
            }).join("")}
              ${hiddenCount > 0 ? `<button type="button" class="calendar-day-more" data-date="${ds}">+${hiddenCount} ${t("calendarMoreEvents")}</button>` : ""}
            </div>
          </div>`;
        }).join("")}
        </div>
      </div>
      </div>
    `;

    const formErrorEl = document.getElementById("event-form-error");
    if (formErrorEl) formErrorEl.style.display = "none";

    // The iCal feed is now token-gated (a bare /calendar-feed would 401), so
    // fetch the member-only tokenised URL and point the subscribe button at it.
    void (async () => {
      try {
        const res = await fetch("/api/calendar/feed-url", { credentials: "include" });
        if (!res.ok) return;
        const { url } = (await res.json()) as { url?: string };
        const btn = container.querySelector<HTMLAnchorElement>(".cal-ical-btn");
        if (!btn || !url) return;
        const u = new URL(url);
        const isApple = /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        btn.href = isApple ? `webcal://${u.host}${u.pathname}${u.search}` : u.toString();
      } catch {
        /* leave the default href */
      }
    })();

    // Calendar controls
    document.getElementById("cal-today")?.addEventListener("click", () => { currDate = new Date(); drawCalendar(); });
    document.getElementById("cal-prev")?.addEventListener("click", () => { currDate.setMonth(month - 1); drawCalendar(); });
    document.getElementById("cal-next")?.addEventListener("click", () => { currDate.setMonth(month + 1); drawCalendar(); });
    
    const f = document.getElementById("new-event-panel")!, ts = document.getElementById("event-type-select") as HTMLSelectElement, lc = document.getElementById("event-loc-cont")!, tc = document.getElementById("event-times-cont")!;
    const placeSelect = document.getElementById("event-place-select") as HTMLSelectElement | null;
    const locInput = document.getElementById("event-location-input") as HTMLInputElement | null;
    const applyPlaceToForm = (location?: string) => {
      if (placeSelect && locInput) syncPlacePicker(placeSelect, locInput, places, location);
    };
    if (placeSelect && locInput) bindPlacePicker(placeSelect, locInput, places);
    const err = document.getElementById("event-form-error") as HTMLElement | null;
    const saveSeriesBtn = document.getElementById("btn-save-series-event") as HTMLButtonElement | null;
    const saveSeriesForwardBtn = document.getElementById("btn-save-series-forward-event") as HTMLButtonElement | null;
    const delSeriesBtn = document.getElementById("btn-del-series-event") as HTMLButtonElement | null;
    const delBtn = document.getElementById("btn-del-event") as HTMLButtonElement | null;

    const selectedEventInputId = "event-current-id-input";
    if (!document.getElementById(selectedEventInputId)) {
      const hidden = document.createElement("input");
      hidden.type = "hidden";
      hidden.id = selectedEventInputId;
      f.prepend(hidden);
    }
    const selectedEventInput = document.getElementById(selectedEventInputId) as HTMLInputElement;
    const freqInput = document.getElementById("event-recur-freq") as HTMLSelectElement | null;
    const intervalInput = document.getElementById("event-recur-interval") as HTMLInputElement | null;
    const endModeInput = document.getElementById("event-recur-end-mode") as HTMLSelectElement | null;
    const countInput = document.getElementById("event-recur-count") as HTMLInputElement | null;
    const untilInput = document.getElementById("event-recur-until") as HTMLInputElement | null;
    const weekdaysWrap = document.getElementById("event-recur-weekdays") as HTMLDivElement | null;
    const previewEl = document.getElementById("event-recur-preview") as HTMLElement | null;
    const weekdayChecks = Array.from(document.querySelectorAll(".event-recur-wd")) as HTMLInputElement[];
    const selectedSeriesInputId = "event-series-id-input";
    if (!document.getElementById(selectedSeriesInputId)) {
      const hidden = document.createElement("input");
      hidden.type = "hidden";
      hidden.id = selectedSeriesInputId;
      f.prepend(hidden);
    }
    const selectedSeriesInput = document.getElementById(selectedSeriesInputId) as HTMLInputElement;
    const updateRecurPreview = () => {
      if (!previewEl || !freqInput || !intervalInput || !countInput || !endModeInput || !untilInput) return;
      const freq = freqInput.value;
      weekdaysWrap && (weekdaysWrap.style.display = freq === "weekly" ? "flex" : "none");
      const byUntil = endModeInput.value === "until";
      countInput.style.display = byUntil ? "none" : "inline-block";
      untilInput.style.display = byUntil ? "inline-block" : "none";
      if (freq === "none") {
        previewEl.textContent = "";
        return;
      }
      const date = String((document.getElementById("event-date-input") as HTMLInputElement | null)?.value || "").trim();
      if (!date) return;
      const interval = Math.max(1, Number.parseInt(intervalInput.value || "1", 10) || 1);
      const rec: RecurrencePayload = { freq: freq as RecurrencePayload["freq"], interval };
      if (byUntil && untilInput.value) rec.until_date = untilInput.value;
      else rec.count = Math.max(1, Number.parseInt(countInput.value || "1", 10) || 1);
      if (freq === "weekly") {
        const wds = weekdayChecks.filter((c) => c.checked).map((c) => Number.parseInt(c.value, 10)).filter((n) => n >= 1 && n <= 7);
        if (wds.length) rec.weekdays = wds;
      }
      const dates = previewRecurrenceDates(date, rec);
      previewEl.textContent = t("calendarRecurrencePreviewCount", { count: dates.length });
    };
    const applyEventTemplate = (template: "rehearsal" | "concert") => {
      const startInput = document.getElementById("event-start-input") as HTMLInputElement | null;
      const endInput = document.getElementById("event-end-input") as HTMLInputElement | null;
      const locInput = document.getElementById("event-location-input") as HTMLInputElement | null;
      const notesInput = document.getElementById("event-tech-notes-input") as HTMLTextAreaElement | null;
      if (template === "concert") {
        ts.value = "Concert";
        if (startInput) startInput.value = "20:00";
        if (endInput) endInput.value = "22:00";
        if (locInput && !locInput.value.trim()) applyPlaceToForm(t("calDefaultVenueTbd"));
        if (notesInput && !notesInput.value.trim()) notesInput.value = t("calDefaultNotesConcert");
      } else {
        ts.value = "Rehearsal";
        if (startInput) startInput.value = "19:00";
        if (endInput) endInput.value = "21:00";
        if (locInput && !locInput.value.trim()) applyPlaceToForm(t("calDefaultRehearsalVenue"));
        if (notesInput && !notesInput.value.trim()) notesInput.value = t("calDefaultNotesRehearsal");
      }
      lc.style.display = "block";
      tc.style.display = "flex";
    };
    document.getElementById("btn-new-event")?.addEventListener("click", () => {
      document.getElementById("event-form-title")!.textContent = t("calendarNewEventTitle");
      (document.getElementById("event-id-input") as any).value = "";
      const today = new Date().toISOString().slice(0, 10);
      const startDateInput = document.getElementById("event-date-input") as HTMLInputElement;
      startDateInput.value = today;
      startDateInput.dataset.prevStart = today;
      (document.getElementById("event-end-date-input") as HTMLInputElement).value = today;
      (document.getElementById("event-start-input") as any).value = "";
      (document.getElementById("event-end-input") as any).value = "";
      applyPlaceToForm("");
      (document.getElementById("event-setlist-input") as any).value = "";
      (document.getElementById("event-tech-notes-input") as any).value = "";
      selectedSeriesInput.value = "";
      selectedEventInput.value = "";
      if (saveSeriesBtn) saveSeriesBtn.style.display = "none";
      if (saveSeriesForwardBtn) saveSeriesForwardBtn.style.display = "none";
      if (delSeriesBtn) delSeriesBtn.style.display = "none";
      if (delBtn) delBtn.style.display = "none";
      if (freqInput) freqInput.value = "none";
      if (intervalInput) intervalInput.value = "1";
      if (endModeInput) endModeInput.value = "count";
      if (countInput) countInput.value = "1";
      if (untilInput) untilInput.value = "";
      weekdayChecks.forEach((c) => { c.checked = false; });
      updateRecurPreview();
      ts.value = "Rehearsal";
      lc.style.display = "block";
      tc.style.display = "flex";
      if (err) err.style.display = "none";
      f.style.display = "block";
      loadAndRenderTaskCheckboxes([]);
    });
    document.getElementById("btn-template-rehearsal")?.addEventListener("click", () => applyEventTemplate("rehearsal"));
    document.getElementById("btn-template-concert")?.addEventListener("click", () => applyEventTemplate("concert"));

    document.getElementById("btn-cancel-event")?.addEventListener("click", () => f.style.display = "none");

    ts.addEventListener("change", () => {
      lc.style.display = "block";
      tc.style.display = "flex";
      const meta = getEventTypeMeta(ts.value);
      const startInput = document.getElementById("event-start-input") as HTMLInputElement | null;
      const endInput = document.getElementById("event-end-input") as HTMLInputElement | null;
      if (startInput && !String(startInput.value || "").trim()) startInput.value = meta.defaultStart;
      if (endInput && !String(endInput.value || "").trim()) endInput.value = meta.defaultEnd;
    });

    [freqInput, intervalInput, endModeInput, countInput, untilInput].forEach((node) => {
      node?.addEventListener("change", updateRecurPreview);
      node?.addEventListener("input", updateRecurPreview);
    });
    weekdayChecks.forEach((c) => c.addEventListener("change", updateRecurPreview));
    const syncEndDateWithStart = () => {
      const startInput = document.getElementById("event-date-input") as HTMLInputElement | null;
      const endDateInput = document.getElementById("event-end-date-input") as HTMLInputElement | null;
      if (!startInput || !endDateInput) return;
      const start = String(startInput.value || "").trim();
      const prev = String(startInput.dataset.prevStart || "").trim();
      const end = String(endDateInput.value || "").trim();
      if (start && (!end || (prev && end === prev))) endDateInput.value = start;
      if (start) startInput.dataset.prevStart = start;
    };
    (document.getElementById("event-date-input") as HTMLInputElement | null)?.addEventListener("change", () => {
      syncEndDateWithStart();
      updateRecurPreview();
    });

    document.querySelectorAll(".event-item").forEach(el => el.addEventListener("click", () => {
      const id = Number.parseInt(el.getAttribute("data-id") || "", 10);
      const ev = events.find((item) => item.id === id);
      if (!ev) return;
      document.getElementById("event-form-title")!.textContent = t("calendarEditEventTitle");
      (document.getElementById("event-id-input") as HTMLInputElement).value = String(ev.id);
      selectedEventInput.value = String(ev.id);
      selectedSeriesInput.value = String(ev.series_id || "");
      const startInput = document.getElementById("event-date-input") as HTMLInputElement;
      const endDateInput = document.getElementById("event-end-date-input") as HTMLInputElement;
      startInput.value = ev.event_date || "";
      startInput.dataset.prevStart = startInput.value;
      endDateInput.value = effectiveEndDate(ev);
      applyPlaceToForm(String(ev.location || ""));
      (document.getElementById("event-start-input") as HTMLInputElement).value = String(ev.start_time || "");
      (document.getElementById("event-end-input") as HTMLInputElement).value = String(ev.end_time || "");
      (document.getElementById("event-setlist-input") as HTMLSelectElement).value = ev.setlist_id ? String(ev.setlist_id) : "";
      (document.getElementById("event-tech-notes-input") as HTMLTextAreaElement).value = String(ev.tech_notes || "");
      ts.value = getEventTypeMeta(ev.event_type).value;
      if (saveSeriesBtn) saveSeriesBtn.style.display = ev.series_id ? "inline-flex" : "none";
      if (saveSeriesForwardBtn) saveSeriesForwardBtn.style.display = ev.series_id ? "inline-flex" : "none";
      if (delSeriesBtn) delSeriesBtn.style.display = ev.series_id ? "inline-flex" : "none";
      if (delBtn) delBtn.style.display = "inline-flex";
      if (freqInput) freqInput.value = "none";
      updateRecurPreview();
      if (err) err.style.display = "none";
      f.style.display = "block";
      loadAndRenderTaskCheckboxes(ev.task_refs ?? []);
    }));

    document.querySelectorAll(".calendar-day-more").forEach((el) =>
      el.addEventListener("click", () => {
        const ds = el.getAttribute("data-date");
        if (!ds) return;
        const list = events
          .filter((e) => eventVisibleOnCalendarDay(e, ds))
          .sort((a, b) => String(a.start_time || "99:99").localeCompare(String(b.start_time || "99:99")))
          .map((e) => {
            const range = spansMultipleDays(e) ? `${e.event_date}→${effectiveEndDate(e)} ` : "";
            return `${range}${e.start_time ? `${e.start_time} · ` : ""}${e.title}${e.series_id ? " ↻" : ""}`;
          })
          .join("\n");
        showToast(list || t("calendarNoEvents"), "info", 3500);
      }),
    );

    document.getElementById("btn-save-event")?.addEventListener("click", async () => {
      const id = (document.getElementById("event-id-input") as any).value;
      const type = ts.value, date = (document.getElementById("event-date-input") as any).value, loc = (document.getElementById("event-location-input") as any).value;
      const endDateRaw = (document.getElementById("event-end-date-input") as HTMLInputElement).value;
      const start = (document.getElementById("event-start-input") as any).value;
      const end = (document.getElementById("event-end-input") as any).value;
      const setlistIdRaw = (document.getElementById("event-setlist-input") as any).value;
      const techNotes = (document.getElementById("event-tech-notes-input") as any).value;
      const recurFreq = String(freqInput?.value || "none");
      const recurInterval = Math.max(1, Number.parseInt(intervalInput?.value || "1", 10) || 1);
      const recurEndMode = String(endModeInput?.value || "count");
      const recurCount = Math.max(1, Math.min(366, Number.parseInt(countInput?.value || "1", 10) || 1));
      const recurUntil = String(untilInput?.value || "").trim();
      const recurWeekdays = weekdayChecks.filter((c) => c.checked).map((c) => Number.parseInt(c.value, 10)).filter((n) => n >= 1 && n <= 7);

      if (!date || !String(start || "").trim() || !String(loc || "").trim()) {
        if (err) err.style.display = "block";
        return;
      }
      const scheduleCheck = validateEventSchedule(date, endDateRaw || date, start, end);
      if (scheduleCheck === "dateOrder") {
        if (err) err.style.display = "block";
        showToast(t("toastEventDateOrder"), "error", 1800);
        return;
      }
      if (scheduleCheck === "timeOrder") {
        if (err) err.style.display = "block";
        showToast(t("toastEventTimeOrder"), "error", 1800);
        return;
      }
      const resolvedEndDate = resolveEndDateForSave(date, endDateRaw, start, end);
      if (err) err.style.display = "none";
      if(date){
        const task_refs = getCheckedTaskRefs();
        const payload = {
          title: getEventTypeApiTitle(type),
          event_date: date,
          end_date: resolvedEndDate !== date ? resolvedEndDate : null,
          event_type: type,
          location: String(loc || "").trim(),
          start_time: start,
          end_time: end || "",
          setlist_id: setlistIdRaw ? Number(setlistIdRaw) : null,
          tech_notes: String(techNotes || "").trim() || null,
          task_refs,
        };
        const recurrence =
          !id && recurFreq !== "none"
            ? {
                freq: recurFreq,
                interval: recurInterval,
                ...(recurEndMode === "until" && recurUntil ? { until_date: recurUntil } : { count: recurCount }),
                ...(recurFreq === "weekly" && recurWeekdays.length ? { weekdays: recurWeekdays } : {}),
              }
            : undefined;
        if (id) {
          await fetchOk(`${API_EVENTS}/${id}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify(payload), credentials: "include"});
        } else {
          await fetchOk(API_EVENTS, {
            method: "POST",
            headers: {"Content-Type":"application/json"},
            body: JSON.stringify(recurrence ? { ...payload, recurrence } : payload),
            credentials: "include"
          });
        }
        drawCalendar(); f.style.display="none";
        showToast(t("toastEventSaved"), "success", 1500);
        const params = new URLSearchParams(window.location.search);
        if (params.get("open_new_event") === "1" || params.get("preset_setlist")) {
          params.delete("open_new_event");
          params.delete("preset_setlist");
          const next = params.toString();
          window.history.replaceState({}, "", next ? `/?view=calendar&${next}` : "/?view=calendar");
        }
      }
    });

    delBtn?.addEventListener("click", async () => {
      const id = (document.getElementById("event-id-input") as any).value;
      if (!id) return;
      const ok = await confirmAction({
        title: t("calDeleteEventTitle"),
        message: t("calDeleteEventMessage"),
        confirmText: t("membersDeleteBtn"),
        danger: true
      });
      if (!ok) return;
      f.style.display = "none";
      scheduleUndoableDelete({
        pendingMessage: t("calEventPendingDelete"),
        onCommit: async () => {
          await fetchOk(`${API_EVENTS}/${id}`, { method: "DELETE", credentials: "include" });
          drawCalendar();
        },
        onUndoMessage: t("calEventDeleteCancelled"),
        onSuccessMessage: t("calEventDeleted")
      });
    });

    saveSeriesBtn?.addEventListener("click", async () => {
      const seriesId = selectedSeriesInput.value.trim();
      if (!seriesId) return;
      const type = ts.value;
      const loc = (document.getElementById("event-location-input") as HTMLInputElement).value;
      const start = (document.getElementById("event-start-input") as HTMLInputElement).value;
      const end = (document.getElementById("event-end-input") as HTMLInputElement).value;
      const setlistIdRaw = (document.getElementById("event-setlist-input") as HTMLSelectElement).value;
      const techNotes = (document.getElementById("event-tech-notes-input") as HTMLTextAreaElement).value;
      const payload = {
        title: getEventTypeApiTitle(type),
        event_type: type,
        location: String(loc || "").trim(),
        start_time: start,
        end_time: end || "",
        setlist_id: setlistIdRaw ? Number(setlistIdRaw) : null,
        tech_notes: String(techNotes || "").trim() || null
      };
      await fetchOk(`${API_EVENTS}/series/${encodeURIComponent(seriesId)}`, {
        method: "PATCH",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({ changes: payload }),
        credentials: "include"
      });
      showToast(t("toastSeriesUpdated"), "success", 1400);
      drawCalendar();
      f.style.display = "none";
    });

    saveSeriesForwardBtn?.addEventListener("click", async () => {
      const seriesId = selectedSeriesInput.value.trim();
      const currentEventId = Number.parseInt(selectedEventInput.value || "", 10);
      if (!seriesId || !Number.isFinite(currentEventId) || currentEventId <= 0) return;
      const type = ts.value;
      const loc = (document.getElementById("event-location-input") as HTMLInputElement).value;
      const start = (document.getElementById("event-start-input") as HTMLInputElement).value;
      const end = (document.getElementById("event-end-input") as HTMLInputElement).value;
      const setlistIdRaw = (document.getElementById("event-setlist-input") as HTMLSelectElement).value;
      const techNotes = (document.getElementById("event-tech-notes-input") as HTMLTextAreaElement).value;
      const payload = {
        title: getEventTypeApiTitle(type),
        event_type: type,
        location: String(loc || "").trim(),
        start_time: start,
        end_time: end || "",
        setlist_id: setlistIdRaw ? Number(setlistIdRaw) : null,
        tech_notes: String(techNotes || "").trim() || null
      };
      await fetchOk(`${API_EVENTS}/series/${encodeURIComponent(seriesId)}`, {
        method: "PATCH",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({ changes: payload, start_event_id: currentEventId }),
        credentials: "include"
      });
      showToast(t("toastSeriesUpdatedFromEvent"), "success", 1500);
      drawCalendar();
      f.style.display = "none";
    });

    delSeriesBtn?.addEventListener("click", async () => {
      const seriesId = selectedSeriesInput.value.trim();
      if (!seriesId) return;
      await fetchOk(`${API_EVENTS}/series/${encodeURIComponent(seriesId)}`, { method: "DELETE", credentials: "include" });
      showToast(t("toastSeriesDeleted"), "success", 1400);
      drawCalendar();
      f.style.display = "none";
    });

    const params = new URLSearchParams(window.location.search);
    const shouldOpenNew = params.get("open_new_event") === "1";
    const presetSetlist = (params.get("preset_setlist") || "").trim();
    if (shouldOpenNew) {
      document.getElementById("btn-new-event")?.dispatchEvent(new MouseEvent("click"));
      if (presetSetlist) {
        const setSel = document.getElementById("event-setlist-input") as HTMLSelectElement | null;
        if (setSel) setSel.value = presetSetlist;
      }
    }
  };

  drawCalendar();
};
