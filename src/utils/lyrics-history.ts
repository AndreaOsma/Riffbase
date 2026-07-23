/** Lyrics version history: author labels and unified diff (git-style). */

import { t } from "../i18n";
import { escapeHtml } from "./sanitize";

export type LyricsHistorySection = { type?: string; text?: string; voice?: string };

type DiffEdit = { type: "equal" | "insert" | "delete"; line: string };

type DiffHunkLine = { prefix: " " | "+" | "-"; text: string };

export type LyricsDiffHunk = {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffHunkLine[];
};

export function formatHistoryAuthor(raw: unknown): string {
  const text = String(raw || "").trim();
  if (!text || text === "studio" || text === "system") return "";
  // API resolves member display names (including alt_email logins); keep text as-is.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return text;
  const local = text.split("@")[0] || "";
  const clean = local.replace(/[._-]+/g, " ").trim();
  if (!clean) return "";
  return clean.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

export function parseLyricsForHistory(raw: unknown): LyricsHistorySection[] {
  if (Array.isArray(raw)) {
    return raw.map((sec) => ({
      type: String((sec as LyricsHistorySection)?.type || "verse").trim() || "verse",
      text: String((sec as LyricsHistorySection)?.text || "").trim(),
      voice: String((sec as LyricsHistorySection)?.voice || "").trim(),
    }));
  }
  const asString = String(raw ?? "").trim();
  if (!asString) return [];
  try {
    const parsed = JSON.parse(asString);
    if (Array.isArray(parsed)) return parseLyricsForHistory(parsed);
  } catch {
    /* plain text */
  }
  return asString ? [{ type: "verse", text: asString }] : [];
}

const sectionTypeLabels = (): Record<string, string> => ({
  intro: t("songSectionIntro"),
  verse: t("songSectionVerse"),
  prechorus: t("songSectionPrechorus"),
  chorus: t("songSectionChorus"),
  bridge: t("songSectionBridge"),
  outro: t("songSectionOutro"),
  instrumental: t("songSectionInstrumental"),
  other: t("songSectionOther"),
});

const sectionHistoryLabel = (type: string, index: number): string => {
  const labels = sectionTypeLabels();
  const base = labels[type] || labels.other;
  return `${base} ${index + 1}`;
};

/** Flatten lyrics into diffable lines (section headers + lyric lines). */
export function lyricsToDiffLines(raw: unknown): string[] {
  const sections = parseLyricsForHistory(raw);
  if (!sections.length) return [];
  const out: string[] = [];
  sections.forEach((sec, index) => {
    const header = sectionHistoryLabel(sec.type || "verse", index);
    const voice = sec.voice && sec.voice.toLowerCase() !== "all" ? ` · ${sec.voice}` : "";
    out.push(`[${header}${voice}]`);
    const body = String(sec.text || "");
    if (!body.trim()) {
      out.push("");
      return;
    }
    body.split(/\r?\n/).forEach((line) => out.push(line));
  });
  return out;
}

function diffLineArrays(oldLines: string[], newLines: string[]): DiffEdit[] {
  const n = oldLines.length;
  const m = newLines.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (oldLines[i] === newLines[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffEdit[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      out.push({ type: "equal", line: oldLines[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "delete", line: oldLines[i] });
      i += 1;
    } else {
      out.push({ type: "insert", line: newLines[j] });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ type: "delete", line: oldLines[i] });
    i += 1;
  }
  while (j < m) {
    out.push({ type: "insert", line: newLines[j] });
    j += 1;
  }
  return out;
}

function countOldNewBefore(edits: DiffEdit[], endExclusive: number): { oldLine: number; newLine: number } {
  let oldLine = 1;
  let newLine = 1;
  for (let i = 0; i < endExclusive; i += 1) {
    const e = edits[i];
    if (e.type === "equal" || e.type === "delete") oldLine += 1;
    if (e.type === "equal" || e.type === "insert") newLine += 1;
  }
  return { oldLine, newLine };
}

function sliceToHunk(edits: DiffEdit[], start: number, end: number): LyricsDiffHunk {
  const slice = edits.slice(start, end);
  const { oldLine, newLine } = countOldNewBefore(edits, start);
  let oldCount = 0;
  let newCount = 0;
  const lines: DiffHunkLine[] = [];
  for (const e of slice) {
    if (e.type === "equal") {
      lines.push({ prefix: " ", text: e.line });
      oldCount += 1;
      newCount += 1;
    } else if (e.type === "delete") {
      lines.push({ prefix: "-", text: e.line });
      oldCount += 1;
    } else {
      lines.push({ prefix: "+", text: e.line });
      newCount += 1;
    }
  }
  return {
    oldStart: oldLine,
    oldCount: oldCount || 0,
    newStart: newLine,
    newCount: newCount || 0,
    lines,
  };
}

const DIFF_CONTEXT = 3;

/** Build unified-diff hunks between two lyric snapshots. */
export function buildLyricsUnifiedDiff(previous: unknown, current: unknown): LyricsDiffHunk[] {
  const oldLines = lyricsToDiffLines(previous);
  const newLines = lyricsToDiffLines(current);
  if (!oldLines.length && !newLines.length) return [];
  if (!oldLines.length) {
    return [
      {
        oldStart: 0,
        oldCount: 0,
        newStart: 1,
        newCount: newLines.length,
        lines: newLines.map((line) => ({ prefix: "+" as const, text: line })),
      },
    ];
  }
  if (!newLines.length) {
    return [
      {
        oldStart: 1,
        oldCount: oldLines.length,
        newStart: 0,
        newCount: 0,
        lines: oldLines.map((line) => ({ prefix: "-" as const, text: line })),
      },
    ];
  }

  const edits = diffLineArrays(oldLines, newLines);
  const onlyEqual = edits.every((e) => e.type === "equal");
  if (onlyEqual) return [];

  const show = new Array<boolean>(edits.length).fill(false);
  for (let i = 0; i < edits.length; i += 1) {
    if (edits[i].type === "equal") continue;
    for (let k = Math.max(0, i - DIFF_CONTEXT); k <= Math.min(edits.length - 1, i + DIFF_CONTEXT); k += 1) {
      show[k] = true;
    }
  }

  const hunks: LyricsDiffHunk[] = [];
  let idx = 0;
  while (idx < edits.length) {
    if (!show[idx]) {
      idx += 1;
      continue;
    }
    const start = idx;
    while (idx < edits.length && show[idx]) idx += 1;
    hunks.push(sliceToHunk(edits, start, idx));
  }
  return hunks;
}

function formatHunkHeader(hunk: LyricsDiffHunk): string {
  const oldPart =
    hunk.oldCount === 0 ? `-${hunk.oldStart},0` : `-${hunk.oldStart},${hunk.oldCount}`;
  const newPart =
    hunk.newCount === 0 ? `+${hunk.newStart},0` : `+${hunk.newStart},${hunk.newCount}`;
  return `@@ ${oldPart} ${newPart} @@`;
}

function diffLineClass(prefix: " " | "+" | "-"): string {
  if (prefix === "+") return "lyrics-diff__line lyrics-diff__line--add";
  if (prefix === "-") return "lyrics-diff__line lyrics-diff__line--del";
  return "lyrics-diff__line lyrics-diff__line--ctx";
}

/** Git-style unified diff block (escaped HTML). */
export function renderLyricsHistoryDiffHtml(previous: unknown, current: unknown): string {
  const hunks = buildLyricsUnifiedDiff(previous, current);
  const oldLabel = escapeHtml(t("songHistoryDiffOldFile"));
  const newLabel = escapeHtml(t("songHistoryDiffNewFile"));
  const nullFile = escapeHtml(t("songHistoryDiffNullFile"));

  const oldLines = lyricsToDiffLines(previous);
  const newLines = lyricsToDiffLines(current);
  const oldFile = oldLines.length ? oldLabel : nullFile;
  const newFile = newLines.length ? newLabel : nullFile;

  if (!hunks.length) {
    return `<pre class="lyrics-diff" aria-label="${escapeHtml(t("songHistoryDiffUnchanged"))}"><code><span class="lyrics-diff__meta">${escapeHtml(t("songHistoryChangeUnchanged"))}</span></code></pre>`;
  }

  const hunkHtml = hunks
    .map((hunk) => {
      const header = `<span class="lyrics-diff__hunk">${escapeHtml(formatHunkHeader(hunk))}</span>`;
      const body = hunk.lines
        .map((line) => {
          const cls = diffLineClass(line.prefix);
          const visible = line.text === "" ? " " : line.text;
          return `<span class="${cls}">${escapeHtml(line.prefix)}${escapeHtml(visible)}</span>`;
        })
        .join("\n");
      return `${header}\n${body}`;
    })
    .join("\n");

  return `<pre class="lyrics-diff"><code><span class="lyrics-diff__meta">--- ${oldFile}</span>
<span class="lyrics-diff__meta">+++ ${newFile}</span>
${hunkHtml}</code></pre>`;
}

export function lyricsHistoryEntryDisplay(
  previous: unknown,
  current: unknown,
  authorRaw: unknown,
): { headline: string; diffHtml: string } {
  const authorName = formatHistoryAuthor(authorRaw) || t("songHistoryUnknownAuthor");
  const oldLines = lyricsToDiffLines(previous);
  const headline =
    !oldLines.length
      ? t("songHistoryInitialBy", { author: authorName })
      : t("songHistoryChangedBy", { author: authorName });
  return {
    headline,
    diffHtml: renderLyricsHistoryDiffHtml(previous, current),
  };
}
