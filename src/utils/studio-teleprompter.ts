import { t } from "../i18n";
import {
  getTrackMusicXml,
  getTrackTab,
  listArrangementTracks,
  listSongArrangements,
} from "../services/arrangements";
import { readRehearsalPrefs, writeRehearsalPrefs } from "./rehearsal-prefs";
import { openTeleprompterOverlay } from "./teleprompter";

type OpenStudioTeleprompterInput = {
  title: string;
  content: string;
  songId?: string | number;
  arrangementId?: string | number;
  trackId?: string | number;
  fallbackScoreXml?: string;
  fallbackTabText?: string;
  fallbackTabInstrument?: string;
  fallbackTabTitle?: string;
  initialShowScore?: boolean;
  initialShowTab?: boolean;
  initialActiveSectionIndex?: number;
  transpose?: {
    enabled?: boolean;
    initialSemitones?: number;
    minSemitones?: number;
    maxSemitones?: number;
    onChangeContent?: (semitones: number) => string;
  };
  renderSectionText?: (text: string, semitones: number) => string;
  onClose?: () => void;
  initialCountIn?: number;
  bpm?: number;
  sections?: Array<{ label: string; startMeasure: number; endMeasure: number }>;
};

type TeleprompterController = {
  update: (next: {
    title?: string;
    content?: string;
    scoreXml?: string;
    tabText?: string;
    tabTitle?: string;
    activeSectionIndex?: number;
  }) => void;
  close: () => void;
};

export async function openStudioTeleprompter(input: OpenStudioTeleprompterInput): Promise<TeleprompterController> {
  let scoreXml = String(input.fallbackScoreXml || "").trim();
  let tabText = String(input.fallbackTabText || "").trim();
  let tabInstrument = String(input.fallbackTabInstrument || "guitar").trim() || "guitar";

  const songId = String(input.songId || "").trim();
  const requestedTrackId = String(input.trackId || "").trim();
  const requestedArrangementId = String(input.arrangementId || "").trim();

  try {
    let trackId = requestedTrackId;
    if (!trackId && songId) {
      if (requestedArrangementId) {
        const tracks = await listArrangementTracks(requestedArrangementId);
        trackId = String(tracks[0]?.id || "");
      } else {
        const arrangements = await listSongArrangements(songId);
        const activeArrangement = arrangements.find((a) => Number(a.is_default) === 1) || arrangements[0];
        if (activeArrangement) {
          const tracks = await listArrangementTracks(activeArrangement.id);
          trackId = String(tracks[0]?.id || "");
        }
      }
    }
    if (trackId) {
      const [xmlPayload, tabPayload] = await Promise.all([
        getTrackMusicXml(trackId),
        getTrackTab(trackId),
      ]);
      scoreXml = String(xmlPayload?.xml || "").trim();
      tabText = String(tabPayload?.tabText || "").trim();
      tabInstrument = String(tabPayload?.tabInstrument || tabInstrument || "guitar");
    }
  } catch {
    // Keep fallback notation payloads when track-level load fails.
  }

  const prefs = readRehearsalPrefs();
  return openTeleprompterOverlay({
    title: input.title,
    content: input.content,
    scoreXml: scoreXml || undefined,
    tabText: tabText || undefined,
    tabTitle: input.fallbackTabTitle || `${t("scorePanelTab")} · ${tabInstrument.toUpperCase()}`,
    initialShowScore: input.initialShowScore ?? Boolean(scoreXml),
    initialShowTab: input.initialShowTab ?? Boolean(tabText),
    initialActiveSectionIndex: input.initialActiveSectionIndex,
    initialCountIn: input.initialCountIn,
    bpm: input.bpm,
    sections: input.sections,
    transpose: input.transpose,
    renderSectionText: input.renderSectionText,
    initialFontPx: prefs.teleprompterFontPx,
    initialScrollSpeed: prefs.teleprompterScrollSpeed,
    onFontChange: (next) => writeRehearsalPrefs({ teleprompterFontPx: next }),
    onScrollSpeedChange: (next) => writeRehearsalPrefs({ teleprompterScrollSpeed: next }),
    onClose: input.onClose,
  });
}
