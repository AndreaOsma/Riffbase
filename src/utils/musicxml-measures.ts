/**
 * Fast heuristics on raw MusicXML text (no full parse).
 */

/** Counts `<measure` openings; good enough for UI thresholds (may count pickup parts). */
export function countMusicXmlMeasures(xml: string): number {
  const cap = 900_000;
  const slice = xml.length > cap ? xml.slice(0, cap) : xml;
  const hits = slice.match(/<measure[\s>]/gi);
  return Math.max(1, hits?.length ?? 1);
}

/** Rough upper bound for OSMD cursor steps from note count (until full cursor walk finishes). */
export function estimateCursorStepsFromMusicXml(xml: string): number {
  const cap = 600_000;
  const slice = xml.length > cap ? xml.slice(0, cap) : xml;
  const noteTags = slice.match(/<note(\s|>)/gi);
  const n = noteTags ? noteTags.length : 32;
  return Math.min(120_000, Math.max(16, Math.floor(n * 0.9)));
}
