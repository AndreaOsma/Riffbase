/**
 * Renders TAB text as an HTML grid (same visual language as the songs list preview).
 */

import { escapeHtml } from "./sanitize";
import { t } from "../i18n";

export type TabPreviewGridOptions = {
  /** Max columns shown (horizontal scroll still applies via parent). Default 96. */
  maxSteps?: number;
  /** First absolute column to render (0-based). */
  startCol?: number;
  /** Highlight this column (0-based), e.g. playhead / composer cursor. */
  activeCol?: number | null;
  /** Shown under the grid when the row was truncated to maxSteps. */
  truncateHint?: string;
  /** Enables inline editable cells for grid hosts that support it. */
  editable?: boolean;
};

function displayLane(lane: string): string {
  return lane === "E6" ? "E" : lane;
}

function cellKind(token: string): "rest" | "drum" | "fret" | "other" {
  const t = String(token || "").trim();
  if (!t || t === "-") return "rest";
  const low = t.toLowerCase();
  if (low === "x" || low === "o" || low === "*") return "drum";
  if (/^\d+$/.test(t)) return "fret";
  return "other";
}

/**
 * Builds HTML for a lane × step TAB preview (falls back to escaped `<pre>` if not parseable).
 */
export function renderTabPreviewGrid(tabText: string, opts?: TabPreviewGridOptions): string {
  const maxStepsCap = Math.min(480, Math.max(8, opts?.maxSteps ?? 96));
  const activeCol = opts?.activeCol != null && Number.isFinite(opts.activeCol) ? Math.max(0, Number(opts.activeCol)) : null;

  const lines = String(tabText || "")
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.includes("|"));
  if (!lines.length) {
    return `<pre class="tab-grid-fallback">${escapeHtml(tabText)}</pre>`;
  }
  const parsed = lines
    .map((line) => {
      const [laneRaw, bodyRaw] = line.split("|", 2);
      const lane = (laneRaw || "").trim();
      const cells = String(bodyRaw || "")
        .trim()
        .split(/\s+/)
        .filter((token) => token.length > 0);
      return { lane, cells };
    })
    .filter((row) => row.lane.length > 0);
  if (!parsed.length) {
    return `<pre class="tab-grid-fallback">${escapeHtml(tabText)}</pre>`;
  }

  const maxStepsRaw = parsed.reduce((acc, row) => Math.max(acc, row.cells.length), 0);
  const safeStart = Math.max(0, Math.min(Math.max(0, maxStepsRaw - 1), Number(opts?.startCol || 0)));
  const maxSteps = Math.min(maxStepsCap, Math.max(1, maxStepsRaw - safeStart));
  const endExclusive = Math.min(maxStepsRaw, safeStart + maxSteps);
  const truncated = safeStart > 0 || endExclusive < maxStepsRaw;
  const gridColumns = `56px repeat(${maxSteps}, minmax(26px, 1fr))`;

  const header = Array.from({ length: maxSteps }, (_, idx) => {
    const absIdx = safeStart + idx;
    const step = absIdx + 1;
    const mark = step % 4 === 0 ? String(step) : "";
    const cur = activeCol !== null && idx === activeCol ? " tab-grid__hdr--cursor" : "";
    const beatClass = step % 4 === 0 ? " tab-grid__hdr--bar" : step % 2 === 0 ? " tab-grid__hdr--beat" : "";
    return `<div class="tab-grid__hdr${cur}${beatClass}">${mark ? escapeHtml(mark) : ""}</div>`;
  }).join("");

  const rowsHtml = parsed
    .map((row) => {
      const cells = Array.from({ length: maxSteps }, (_, idx) => {
        const absIdx = safeStart + idx;
        const token = String(row.cells[absIdx] || "-");
        const kind = cellKind(token);
        const cur = activeCol !== null && idx === activeCol ? " tab-grid__cell--cursor" : "";
        const kindClass = `tab-grid__cell--${kind}`;
        const beatClass = (absIdx + 1) % 4 === 0 ? " tab-grid__cell--bar" : (absIdx + 1) % 2 === 0 ? " tab-grid__cell--beat" : "";
        return `<div class="tab-grid__cell ${kindClass}${cur}${beatClass}" data-lane="${escapeHtml(row.lane)}" data-col="${absIdx}" data-token="${escapeHtml(token)}"${opts?.editable ? ' contenteditable="true" spellcheck="false"' : ""}>${escapeHtml(token)}</div>`;
      }).join("");
      return `<div class="tab-grid__row" style="grid-template-columns:${gridColumns}"><div class="tab-grid__lane">${escapeHtml(displayLane(row.lane))}|</div>${cells}</div>`;
    })
    .join("");

  const truncNote =
    truncated && opts?.truncateHint
      ? `<div class="tab-grid__trunc">${escapeHtml(opts.truncateHint)}</div>`
      : truncated
        ? `<div class="tab-grid__trunc">${escapeHtml(t("tabPreviewTruncated", { n: maxSteps }))} · ${safeStart + 1}-${endExclusive}</div>`
        : "";

  return `<div class="tab-grid-wrap">
      <div class="tab-grid__row tab-grid__row--head" style="grid-template-columns:${gridColumns}">
        <div class="tab-grid__lane tab-grid__lane--muted"></div>
        ${header}
      </div>
      ${rowsHtml}
      ${truncNote}
    </div>`;
}
