/** Shared event start/end date and time helpers. */

export type EventScheduleFields = {
  event_date: string;
  end_date?: string | null;
  start_time?: string;
  end_time?: string;
};

export function effectiveEndDate(ev: EventScheduleFields): string {
  const start = String(ev.event_date || "").trim();
  const end = String(ev.end_date || "").trim();
  return end || start;
}

export function spansMultipleDays(ev: EventScheduleFields): boolean {
  const start = String(ev.event_date || "").trim();
  const end = effectiveEndDate(ev);
  return Boolean(start && end && end > start);
}

export function eventVisibleOnCalendarDay(ev: EventScheduleFields, dayIso: string): boolean {
  const ds = String(dayIso || "").trim();
  if (!ds) return false;
  const start = String(ev.event_date || "").trim();
  const end = effectiveEndDate(ev);
  return ds >= start && ds <= end;
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map((x) => Number(x));
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export function parseTimeToMinutes(value: string | undefined): number | null {
  const text = String(value || "").trim();
  if (!text) return null;
  const m = text.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Resolve end date on save; auto-advance one day when end time is before start on same day. */
export function resolveEndDateForSave(
  eventDate: string,
  endDateInput: string,
  startTime: string,
  endTime: string,
): string {
  let endDate = String(endDateInput || "").trim() || eventDate;
  if (endDate < eventDate) endDate = eventDate;
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (endDate === eventDate && startMin !== null && endMin !== null && endMin < startMin) {
    endDate = addDaysIso(eventDate, 1);
  }
  return endDate;
}

export function validateEventSchedule(
  eventDate: string,
  endDate: string,
  startTime: string,
  endTime: string,
): "ok" | "dateOrder" | "timeOrder" {
  if (endDate < eventDate) return "dateOrder";
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (endDate === eventDate && startMin !== null && endMin !== null && startMin > endMin) {
    return "timeOrder";
  }
  return "ok";
}

function dateTimeToMs(dateIso: string, minutes: number): number {
  const [y, m, d] = dateIso.split("-").map((x) => Number(x));
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime() + minutes * 60_000;
}

export function eventIntervalMs(ev: EventScheduleFields): { start: number; end: number } | null {
  const startDate = String(ev.event_date || "").trim();
  const endDate = effectiveEndDate(ev);
  const startMin = parseTimeToMinutes(ev.start_time);
  if (!startDate || startMin === null) return null;
  const endMinRaw = parseTimeToMinutes(ev.end_time);
  let endMs: number;
  if (endMinRaw !== null) {
    endMs = dateTimeToMs(endDate, endMinRaw);
  } else if (startDate === endDate) {
    endMs = dateTimeToMs(endDate, Math.min(24 * 60, startMin + 120));
  } else {
    endMs = dateTimeToMs(endDate, 24 * 60 - 1);
  }
  return { start: dateTimeToMs(startDate, startMin), end: endMs };
}

export function scheduleIntervalsOverlap(a: EventScheduleFields, b: EventScheduleFields): boolean {
  const ia = eventIntervalMs(a);
  const ib = eventIntervalMs(b);
  if (!ia || !ib) return false;
  return ia.start < ib.end && ib.start < ia.end;
}

export function formatEventDateRange(ev: EventScheduleFields): string {
  const start = String(ev.event_date || "").trim();
  const end = effectiveEndDate(ev);
  if (!start) return "";
  if (end > start) return `${start} → ${end}`;
  return start;
}
