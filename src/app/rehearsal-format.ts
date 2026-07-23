import { renderSectionTextWithChords } from "../utils/lyrics-chord-render";
import type { LyricsSection } from "../types/api";
import {
  measuresToLegacySections,
  parseLyricsDocument,
} from "../utils/lyrics-timeline";

function esc(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function parseSections(rawLyrics: unknown): LyricsSection[] {
  if (!rawLyrics || typeof rawLyrics !== "string") return [];
  try {
    const doc = parseLyricsDocument(rawLyrics);
    if (doc.sections.length || doc.measures.some((m) => String(m || "").trim())) {
      return measuresToLegacySections(doc);
    }
  } catch {
    return [];
  }
  return [];
}

// 8-color palette: border color + tinted text for dark backgrounds
const VOICE_PALETTE: Array<[string, string]> = [
  ["rgba(212,114,168,0.95)", "rgba(255,219,239,0.98)"],  // pink
  ["rgba(82,183,136,0.95)",  "rgba(218,252,235,0.98)"],  // green
  ["rgba(99,169,255,0.98)",  "rgba(220,238,255,0.98)"],  // blue
  ["rgba(255,195,90,0.95)",  "rgba(255,245,215,0.98)"],  // amber
  ["rgba(255,130,90,0.95)",  "rgba(255,235,225,0.98)"],  // orange
  ["rgba(168,130,255,0.95)", "rgba(235,225,255,0.98)"],  // purple
  ["rgba(90,210,220,0.95)",  "rgba(220,248,252,0.98)"],  // cyan
  ["rgba(255,100,100,0.95)", "rgba(255,225,225,0.98)"],  // red
];

export function voiceColorIndex(voice: string): number {
  const v = String(voice || "").trim().toLowerCase();
  if (!v || v === "all" || v === "todos" || v === "all voices") return -1;
  let h = 5381;
  for (let i = 0; i < v.length; i++) h = ((h << 5) + h) ^ v.charCodeAt(i);
  return ((h >>> 0) % VOICE_PALETTE.length);
}

export function voiceBorderColor(voice: string): string {
  const idx = voiceColorIndex(voice);
  return idx >= 0 ? VOICE_PALETTE[idx][0] : "";
}

export function voiceTextColor(voice: string): string {
  const idx = voiceColorIndex(voice);
  return idx >= 0 ? VOICE_PALETTE[idx][1] : "";
}

// Returns all distinct non-empty voices from a lyrics JSON string.
// Supports comma-separated multi-member voice strings like "Andrea, Carlos".
export function extractVoices(rawLyrics: unknown): string[] {
  const sections = parseSections(rawLyrics);
  const seen = new Set<string>();
  sections.forEach(sec => {
    const v = String(sec?.voice || "").trim();
    if (!v || v.toLowerCase() === "all") return;
    v.split(",").forEach(part => {
      const name = part.trim();
      if (name) seen.add(name);
    });
  });
  return Array.from(seen);
}

// Returns the plain-text content for the teleprompter, preserving [Chord] markers.
// Voice is embedded in the section header as [TYPE · Singer Name] so the teleprompter can color it.
export function formatLyricsForTeleprompter(rawLyrics: unknown): string {
  const sections = parseSections(rawLyrics);
  if (!sections.length) {
    return typeof rawLyrics === "string" && rawLyrics.trim() ? rawLyrics : "Sin letra disponible.";
  }
  const formatted = sections
    .map((sec) => {
      const label = String(sec?.type || "seccion").toUpperCase();
      const voice = String(sec?.voice || "").trim();
      const voicePart = voice && voice.toLowerCase() !== "all" ? ` · ${voice}` : "";
      const text = String(sec?.text || "").trim();
      if (!text) return "";
      return `[${label}${voicePart}]\n${text}`;
    })
    .filter(Boolean)
    .join("\n\n");
  return formatted || "Sin letra disponible.";
}

export function buildSectionRanges(
  rawLyrics: unknown
): Array<{ label: string; startMeasure: number; endMeasure: number }> {
  const doc = parseLyricsDocument(rawLyrics);
  if (!doc.sections.length) return [];
  return doc.sections.map((sec, idx) => {
    const measureCount = Math.max(1, Number(sec?.measureCount ?? 4));
    const start = Math.max(1, Number(sec?.startMeasure ?? 1));
    const voiceLabel = String(sec?.voice || "").trim();
    const label = `${String(sec?.type || "section").toUpperCase()}${voiceLabel ? ` · ${voiceLabel.toUpperCase()}` : ""} ${idx + 1}`;
    return { label, startMeasure: start, endMeasure: start + measureCount - 1 };
  });
}

// Renders lyrics as HTML with inline chord display, voice pill badges, and optional filtering.
export function formatLyricsHtml(rawLyrics: unknown, transpose = 0, voiceFilter = "all"): string {
  const sections = parseSections(rawLyrics);
  if (!sections.length) {
    if (typeof rawLyrics === "string" && rawLyrics.trim()) {
      return `<div class="lyrics-text" style="white-space:pre-wrap;">${esc(rawLyrics)}</div>`;
    }
    return "";
  }

  const blocks = sections
    .filter((sec) => {
      if (voiceFilter === "all") return true;
      const rawVoice = String(sec?.voice || "").trim();
      if (!rawVoice || rawVoice.toLowerCase() === "all") return true;
      const voices = rawVoice.split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
      return voices.includes(voiceFilter.trim().toLowerCase());
    })
    .map((sec) => {
      const type = String(sec?.type || "SECCION").toUpperCase();
      const voice = String(sec?.voice || "").trim();
      const text = String(sec?.text || "").trim();
      const vocalNotes = String(sec?.vocalNotes || "").trim();
      const repeats = Number(sec?.repeats ?? sec?.repeat ?? sec?.times ?? 1);

      const borderColor = voiceBorderColor(voice);
      const sectionStyle = borderColor
        ? `style="border-left:3px solid ${borderColor}; padding-left:0.75rem; margin-bottom:1.4rem;"`
        : `style="margin-bottom:1.4rem;"`;

      const voicePill = voice && voice.toLowerCase() !== "all"
        ? `<span class="lyric-voice-pill" style="background:${borderColor}; color:#000; opacity:0.85;">${esc(voice)}</span>`
        : "";
      const repeatBadge = repeats > 1
        ? `<span class="lyric-repeat-badge">×${repeats}</span>`
        : "";
      const notesHtml = vocalNotes
        ? `<div class="lyric-vocal-notes">${esc(vocalNotes)}</div>`
        : "";

      const bodyHtml = text
        ? `<div class="lyrics-text" style="white-space:pre-wrap;">${renderSectionTextWithChords(text, transpose)}</div>`
        : "";

      return `<div class="lyric-section" ${sectionStyle}>
  <div class="lyric-section-head">${esc(type)}${voicePill}${repeatBadge}</div>
  ${notesHtml}${bodyHtml}
</div>`;
    });

  return blocks.join("\n");
}

export function buildTabForTeleprompter(_rawLyrics: unknown, tabRaw: string): string {
  return String(tabRaw || "").trim();
}
