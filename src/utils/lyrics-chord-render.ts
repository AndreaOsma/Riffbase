import { transposeTextChords } from "./music";
import type { LyricsSection } from "../types/api";

function esc(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Renders one line of lyrics, replacing [Chord] markers with floating chord names.
// [Am]word  →  <span class="lyric-syllable"><span class="lyric-chord">Am</span>word</span>
export function renderLyricsLineWithChords(line: string, transpose: number): string {
  const parts = line.split(/(\[[^\]]+\])/);
  let html = "";
  let pendingChord: string | null = null;

  for (const part of parts) {
    const cm = part.match(/^\[([^\]]+)\]$/);
    if (cm) {
      pendingChord = cm[1];
    } else {
      if (pendingChord !== null) {
        const chordName = esc(transposeTextChords(pendingChord, transpose));
        html += `<span class="lyric-syllable"><span class="lyric-chord">${chordName}</span>${esc(part)}</span>`;
        pendingChord = null;
      } else {
        html += esc(part);
      }
    }
  }

  // Trailing chord with no following text (chord at end of line)
  if (pendingChord !== null) {
    const chordName = esc(transposeTextChords(pendingChord, transpose));
    html += `<span class="lyric-syllable"><span class="lyric-chord">${chordName}</span></span>`;
  }

  return html;
}

// Renders a multi-line section text with chord markers and breath marks (//).
export function renderSectionTextWithChords(text: string, transpose: number): string {
  if (!text) return "";
  return text
    .split("\n")
    .map((line) => {
      const withChords = renderLyricsLineWithChords(line, transpose);
      // Breath marks: // → breath icon (/ is not escaped by esc(), so // passes through safely)
      return withChords.replace(/\/\//g, '<span class="lyric-breath" title="breath">&#x1F4A8;</span>');
    })
    .join("\n");
}

export function renderSectionWithChords(section: LyricsSection, transpose: number): string {
  return renderSectionTextWithChords(String(section.text || "").trim(), transpose);
}
