/**
 * Mounts the score rehearsal view: wires OSMD, panels, and session listeners.
 */

import { t } from "../i18n";
import { readSessionState } from "../utils/session-storage";
import { buildScoreRehearsalMarkup } from "./score-rehearsal-markup";
import { registerScoreSetlistPanel } from "./score-rehearsal-setlist";
import { registerScoreRehearsalTransportListeners } from "./score-rehearsal-transport-toolbar";
import { registerScoreRehearsalTabControls } from "./score-rehearsal-tab-controls";
import { registerScoreRehearsalAuxListeners } from "./score-rehearsal-aux-listeners";
import {
  initSongLinkage,
  refreshScorePageUi,
  refreshRehearsalControls,
  setMemberRehearsalMode,
  setScoreDirtyState,
  setTabStatus,
  updateMeasureDisplay,
} from "./rehearsal-session";

export type ScoreRehearsalParams = {
  APP_TITLE: string;
  ROUTE_INDEX: string;
  sidParam: string | null;
  arrangementParam: string | null;
  trackParam: string | null;
  scoreSetlistParam: string | null;
  scoreEventParam: string | null;
  scoreIdx: number;
};

export function mountScoreRehearsalView(cont: HTMLElement, params: ScoreRehearsalParams): void {
  const { APP_TITLE, ROUTE_INDEX, sidParam, arrangementParam, trackParam, scoreSetlistParam, scoreEventParam, scoreIdx } = params;
  const session = readSessionState();

  cont.innerHTML = buildScoreRehearsalMarkup(APP_TITLE, ROUTE_INDEX);
  setMemberRehearsalMode(Boolean(session.memberModeEnabled));
  const bp = document.getElementById("btn-play") as HTMLButtonElement | null;
  const es = document.getElementById("err-score")!;
  const hasScoreContext = Boolean(scoreSetlistParam);
  const contextPanel = document.getElementById("score-context-panel") as HTMLDivElement | null;
  const contextTitleEl = document.getElementById("score-context-title");
  const contextSubEl = document.getElementById("score-context-sub");
  const contextSetlistLink = document.getElementById("lnk-score-open-setlist") as HTMLAnchorElement | null;
  const contextEventLink = document.getElementById("lnk-score-open-event") as HTMLAnchorElement | null;
  const btnScorePrevSong = document.getElementById("btn-score-prev-song") as HTMLButtonElement | null;
  const btnScoreNextSong = document.getElementById("btn-score-next-song") as HTMLButtonElement | null;
  initSongLinkage(es, bp, { arrangementId: arrangementParam || session.arrangementId, trackId: trackParam || session.trackId }).then(() => {
    const preferredSong = sidParam || session.songId;
    if (preferredSong) {
      const s = document.getElementById("song-select") as HTMLSelectElement;
      s.value = preferredSong;
      s.dispatchEvent(new Event("change"));
    }
  });
  registerScoreRehearsalTransportListeners();
  refreshRehearsalControls();
  refreshScorePageUi();
  updateMeasureDisplay(null);
  setTabStatus(t("scoreTabReady"));
  setScoreDirtyState(false);
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  const tabInstrument = document.getElementById("tab-instrument") as HTMLSelectElement | null;
  const tabStepInput = document.getElementById("tab-step-input") as HTMLInputElement | null;
  const tabPalette = document.getElementById("tab-chord-palette") as HTMLDivElement | null;
  const tabChordRoot = document.getElementById("tab-chord-root") as HTMLSelectElement | null;
  const tabChordQuality = document.getElementById("tab-chord-quality") as HTMLSelectElement | null;
  const notationSimulateBtn = document.getElementById("btn-notation-simulate") as HTMLButtonElement | null;
  const tabExportWavBtn = document.getElementById("btn-tab-export-wav") as HTMLButtonElement | null;
  const tabPresetSelect = document.getElementById("tab-sim-preset") as HTMLSelectElement | null;
  const tabSwingInput = document.getElementById("tab-sim-swing") as HTMLInputElement | null;
  const tabHumanizeInput = document.getElementById("tab-sim-humanize") as HTMLInputElement | null;
  const tabVolumeInput = document.getElementById("tab-sim-volume") as HTMLInputElement | null;
  const tabLoopStartInput = document.getElementById("tab-loop-start") as HTMLInputElement | null;
  const tabLoopEndInput = document.getElementById("tab-loop-end") as HTMLInputElement | null;
  const tabLoopToggleBtn = document.getElementById("btn-tab-loop-toggle") as HTMLButtonElement | null;
  const tabDecayInput = document.getElementById("tab-sim-decay") as HTMLInputElement | null;
  const songSelect = document.getElementById("song-select") as HTMLSelectElement | null;
  registerScoreSetlistPanel({
    hasScoreContext,
    scoreSetlistParam,
    scoreEventParam,
    scoreIdx,
    sidParam,
    contextPanel,
    contextTitleEl,
    contextSubEl,
    contextSetlistLink,
    contextEventLink,
    btnScorePrevSong,
    btnScoreNextSong,
    songSelect,
  });
  registerScoreRehearsalTabControls({
    songSelect,
    tabEditor,
    tabInstrument,
    tabStepInput,
    tabPalette,
    tabChordRoot,
    tabChordQuality,
    notationSimulateBtn,
    tabExportWavBtn,
    tabPresetSelect,
    tabSwingInput,
    tabHumanizeInput,
    tabVolumeInput,
    tabLoopStartInput,
    tabLoopEndInput,
    tabLoopToggleBtn,
    tabDecayInput,
  });
  registerScoreRehearsalAuxListeners({ bp });
}
