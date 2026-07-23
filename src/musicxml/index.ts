/**
 * Barrel export for the MusicXML domain.
 *
 * Modules here are pure (no OSMD / DOM) except `ScorePlaybackController`,
 * which depends on the browser `AudioContext`.
 */

export { midiToHz, midiToPitch, midiToPitchXml, pitchToMidi } from "./pitch";
export type { PitchName } from "./pitch";

export { directChildElements, directChildText, escapeXml, parseMusicXml } from "./xml-utils";

export { templateBlank } from "./templates";

export { transposeXml } from "./transpose";

export { QUICK_DURATIONS, quickEventsToMusicXml } from "./quick";
export type { QuickDuration, QuickDurationType, QuickEvent } from "./quick";

export {
  buildXmlFromTab,
  buildTabFromXml,
  normalizeTabLines,
} from "./tabs";
export type { TabInstrument, TabLane } from "./tabs";

export {
  buildXmlFromTabData,
  buildTabDataFromXml,
  tryParseTabData,
  canvasInstrumentToTabInstrument,
} from "./tab-canvas";

export {
  parseScoreAudioEvents,
  ScorePlaybackController,
} from "./playback";
export type { ScoreAudioEvent } from "./playback";
