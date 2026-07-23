import { formatLyricsHtml } from "../app/rehearsal-format";

export function printLyrics(rawLyrics: string, transpose: number, songTitle: string, artistName: string): void {
  const bodyHtml = formatLyricsHtml(rawLyrics, transpose, "all");
  if (!bodyHtml.trim()) return;

  const win = window.open("", "_blank", "width=800,height=900");
  if (!win) return;

  win.document.write(`<!DOCTYPE html><html lang="es"><head>
<meta charset="utf-8">
<title>${escHtml(songTitle)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Georgia', serif; background: #fff; color: #111; padding: 2cm; font-size: 11pt; }
  h1 { font-size: 20pt; margin-bottom: 0.2rem; }
  .artist { font-size: 11pt; color: #555; margin-bottom: 1.5rem; }
  .lyric-section { margin-bottom: 1.2rem; break-inside: avoid; }
  .lyric-section-head { font-size: 8pt; font-weight: bold; text-transform: uppercase; letter-spacing: 0.1em; color: #888; margin-bottom: 0.4rem; display: flex; align-items: center; gap: 0.3rem; }
  .lyric-voice-pill, .lyric-repeat-badge { font-size: 7pt; padding: 0.05rem 0.3rem; border: 1px solid #ccc; border-radius: 3px; }
  .lyric-vocal-notes { font-size: 9pt; font-style: italic; color: #666; margin-bottom: 0.3rem; border-left: 2px solid #ddd; padding-left: 0.5rem; }
  .lyrics-text { white-space: pre-wrap; line-height: 2.5; }
  .lyric-syllable { display: inline-block; position: relative; vertical-align: bottom; padding-top: 1.3em; }
  .lyric-chord { position: absolute; top: 0; left: 0; font-size: 0.6em; font-weight: bold; color: #c00; white-space: nowrap; font-family: 'Arial', sans-serif; }
  .lyric-breath { font-size: 0.75em; }
  @media print { body { padding: 1.5cm; } }
</style>
</head><body>
<h1>${escHtml(songTitle)}</h1>
${artistName ? `<div class="artist">${escHtml(artistName)}</div>` : ""}
${bodyHtml}
</body></html>`);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 400);
}

function escHtml(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
