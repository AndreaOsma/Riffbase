/** Build `/?song=…&score_setlist=…` links for score context navigation. */

export function buildScoreContextHref(opts: {
  songId?: string | number;
  setlistId?: string | null;
  eventId?: string | null;
  idx?: number;
}): string {
  const q = new URLSearchParams();
  if (opts.songId !== undefined && String(opts.songId).trim()) q.set("song", String(opts.songId));
  if (opts.setlistId) q.set("score_setlist", String(opts.setlistId));
  if (opts.eventId) q.set("score_event", String(opts.eventId));
  if (typeof opts.idx === "number" && Number.isFinite(opts.idx) && opts.idx >= 0) q.set("score_idx", String(Math.floor(opts.idx)));
  return `/?${q.toString()}`;
}
