/**
 * Global audio dock: wavesurfer, YouTube mini-player, loops, metronome hook.
 */

import { t } from "../i18n";
import { getRuntimeBandName } from "./runtime-branding-state";
import { RS } from "./rehearsal-state";
import { setElementTextById } from "../utils/ui";
import { playInExternalAudioWindow } from "../utils/external-audio-window";
import {
  isYoutubeUrl,
  playYoutubeInMiniPlayer,
  seekYoutubeMiniPlayer,
  toggleYoutubeMiniPlayerPlayback,
} from "../utils/youtube-player";
import { icon } from "../utils/icons";

let loopA: number | null = null;
let loopB: number | null = null;
let metronomeInterval: ReturnType<typeof setInterval> | null = null;
let _lastAutoMeasure: number | null = null;

export function playGlobalAudioInDock(url: string, label = ""): void {
  if (!url) return;
  const dock = document.getElementById("persistent-player-dock");
  const videoToggleBtn = document.getElementById("btn-dock-toggle-video");
  if (dock) dock.style.display = "flex";

  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: label,
      artist: getRuntimeBandName(),
      album: "Band Rehearsal",
      artwork: [{ src: "/pwa-piano.svg", sizes: "512x512", type: "image/svg+xml" }],
    });
    navigator.mediaSession.setActionHandler("play", () => dockWavesurferPlayPause());
    navigator.mediaSession.setActionHandler("pause", () => dockWavesurferPlayPause());
    navigator.mediaSession.setActionHandler("seekbackward", () => seekGlobalAudio(-15));
    navigator.mediaSession.setActionHandler("seekforward", () => seekGlobalAudio(15));
  }

  if (isYoutubeUrl(url)) {
    const started = playYoutubeInMiniPlayer(url, label);
    if (!started) return;
    if (videoToggleBtn) videoToggleBtn.style.display = "block";
    setElementTextById("dock-song", label);
    setElementTextById("dock-rec", t("dockPlaying", { label }));
    setElementTextById("dock-time", "YouTube");
    syncDockPlayIcon(true);
    return;
  }

  if (videoToggleBtn) videoToggleBtn.style.display = "none";
  const startedExternal = playInExternalAudioWindow(url, label);
  if (startedExternal) {
    if (RS.wavesurfer) {
      RS.wavesurfer.destroy();
      RS.wavesurfer = undefined;
    }
    setElementTextById("dock-song", label);
    setElementTextById("dock-rec", t("dockPlaying", { label }));
    setElementTextById("dock-time", "External");
    return;
  }
  void import("./rehearsal-session").then(({ loadAudioFromUrl }) => void loadAudioFromUrl(url));
  setElementTextById("dock-song", label);
  setElementTextById("dock-rec", t("dockPlaying", { label }));
  RS.wavesurfer?.once("ready", () => {
    RS.wavesurfer?.play();
    syncDockPlayIcon(true);
  });
}

export async function jumpToRehearsalMark(label: string): Promise<void> {
  if (!RS.osmdAdapter) return;
  const match = RS.rehearsalSections.find((s) =>
    s.label.toUpperCase().includes(label.toUpperCase()),
  );
  if (match) {
    await RS.osmdAdapter.goToMeasure(match.startMeasure);
    const { updateMeasureDisplay } = await import("./rehearsal-session");
    updateMeasureDisplay(match.startMeasure);
  }
}

export function syncDockPlayIcon(playing: boolean): void {
  const btn = document.getElementById("dock-play");
  if (btn) {
    btn.innerHTML = icon(playing ? "pause" : "play", { size: 20 });
    btn.setAttribute("aria-label", playing ? t("playerPause") : t("playerPlay"));
  }
  if ("mediaSession" in navigator) {
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }
}

export function seekGlobalAudio(delta: number): void {
  const ytState = window.__studioYoutubePlayerState;
  if (ytState?.playing && ytState.iframe) {
    const target = Math.max(0, (ytState.currentTime || 0) + delta);
    seekYoutubeMiniPlayer(target);
    return;
  }
  if (RS.wavesurfer) {
    const current = RS.wavesurfer.getCurrentTime();
    RS.wavesurfer.setTime(Math.max(0, current + delta));
  }
}

export function dockWavesurferPlayPause(): void {
  if (toggleYoutubeMiniPlayerPlayback()) {
    const state = window.__studioYoutubePlayerState;
    syncDockPlayIcon(Boolean(state?.playing));
    return;
  }
  if (RS.wavesurfer) {
    RS.wavesurfer.playPause();
    syncDockPlayIcon(RS.wavesurfer.isPlaying());
  }
}

export function toggleMetronome(): void {
  if (metronomeInterval) {
    clearInterval(metronomeInterval);
    metronomeInterval = null;
    return;
  }

  const bpm = RS.rehearsalBpm || 120;
  const ms = (60 / bpm) * 1000;

  const playClick = () => {
    if (!RS.audioContext) RS.audioContext = new AudioContext();
    const osc = RS.audioContext.createOscillator();
    const env = RS.audioContext.createGain();
    osc.frequency.setValueAtTime(1000, RS.audioContext.currentTime);
    env.gain.setValueAtTime(0.1, RS.audioContext.currentTime);
    env.gain.exponentialRampToValueAtTime(0.001, RS.audioContext.currentTime + 0.05);
    osc.connect(env);
    env.connect(RS.audioContext.destination);
    osc.start();
    osc.stop(RS.audioContext.currentTime + 0.05);

    const btn = document.getElementById("dock-metronome-toggle");
    if (btn) {
      btn.style.backgroundColor = "rgba(var(--accent-rgb, 212, 114, 168), 0.3)";
      setTimeout(() => {
        btn.style.backgroundColor = "";
      }, 50);
    }

    let flash = document.getElementById("metronome-flash-overlay");
    if (!flash) {
      flash = document.createElement("div");
      flash.id = "metronome-flash-overlay";
      flash.style.cssText =
        "position:fixed; inset:0; pointer-events:none; z-index:20000; border:10px solid var(--accent); opacity:0; transition: opacity 0.05s;";
      document.body.appendChild(flash);
    }
    flash.style.opacity = "0.4";
    setTimeout(() => {
      if (flash) flash.style.opacity = "0";
    }, 50);
  };

  playClick();
  metronomeInterval = setInterval(playClick, ms);
}

export function setPlaybackSpeed(speed: number): void {
  RS.wavesurfer?.setPlaybackRate(speed, true);
}

export function setLoopA(): void {
  if (!RS.wavesurfer) return;
  const current = RS.wavesurfer.getCurrentTime();
  if (loopA !== null && loopB === null && Math.abs(current - loopA) < 1) {
    loopA = null;
  } else {
    loopA = current;
    loopB = null;
  }
  RS.audioLoopA = loopA;
  RS.audioLoopB = loopB;
  updateLoopUI();
}

export function setLoopB(): void {
  if (!RS.wavesurfer || loopA === null) return;
  const current = RS.wavesurfer.getCurrentTime();
  loopB = current > loopA ? current : null;
  RS.audioLoopA = loopA;
  RS.audioLoopB = loopB;
  updateLoopUI();
}

export function clearLoop(): void {
  loopA = null;
  loopB = null;
  RS.audioLoopA = null;
  RS.audioLoopB = null;
  updateLoopUI();
}

function updateLoopUI(): void {
  const btnA = document.getElementById("dock-loop-a");
  const btnB = document.getElementById("dock-loop-b");
  const btnClear = document.getElementById("btn-loop-clear");
  const display = document.getElementById("backing-loop-display");
  const hasLoop = loopA !== null && loopB !== null;
  if (btnA) {
    btnA.style.color = loopA !== null ? "var(--accent)" : "";
    btnA.style.fontWeight = loopA !== null ? "700" : "";
    btnA.title = loopA !== null ? `A = ${loopA.toFixed(1)}s` : "Set loop start (A)";
  }
  if (btnB) {
    btnB.style.color = loopB !== null ? "var(--accent)" : "";
    btnB.style.fontWeight = loopB !== null ? "700" : "";
    btnB.title = loopB !== null ? `B = ${loopB.toFixed(1)}s` : "Set loop end (B)";
  }
  if (btnClear) btnClear.style.display = hasLoop ? "" : "none";
  if (display) {
    display.textContent = hasLoop
      ? `${loopA!.toFixed(1)}s → ${loopB!.toFixed(1)}s`
      : loopA !== null
        ? `A=${loopA.toFixed(1)}s — set B`
        : "";
  }
}

setInterval(() => {
  const ytState = window.__studioYoutubePlayerState;
  let current = 0;
  let isPlaying = false;

  if (RS.wavesurfer?.isPlaying()) {
    current = RS.wavesurfer.getCurrentTime();
    isPlaying = true;
  } else if (ytState?.playing) {
    current = ytState.currentTime || 0;
    isPlaying = true;
  }

  if (!isPlaying) return;

  if (loopA !== null && loopB !== null && current >= loopB) {
    if (RS.wavesurfer?.isPlaying()) {
      RS.wavesurfer.setTime(loopA);
    } else if (ytState?.playing) {
      seekYoutubeMiniPlayer(loopA);
    }
    return;
  }

  if (RS.osmdAdapter && RS.rehearsalBpm) {
    const beatsPerMeasure = 4;
    const currentBeat = (current * RS.rehearsalBpm) / 60;
    const targetMeasure = Math.floor(currentBeat / beatsPerMeasure) + 1;
    if (_lastAutoMeasure !== targetMeasure) {
      _lastAutoMeasure = targetMeasure;
      RS.osmdAdapter.goToMeasure(targetMeasure);
      void import("./rehearsal-session").then(({ updateMeasureDisplay }) =>
        updateMeasureDisplay(targetMeasure),
      );
    }
  }
}, 100);

(window as unknown as { __setPlaybackSpeed?: (n: number) => void }).__setPlaybackSpeed =
  setPlaybackSpeed;
(window as unknown as { __toggleMetronome?: () => void }).__toggleMetronome = toggleMetronome;
(window as unknown as { dockWavesurferPlayPause?: () => void }).dockWavesurferPlayPause =
  dockWavesurferPlayPause;
(window as unknown as { seekGlobalAudio?: (n: number) => void }).seekGlobalAudio = seekGlobalAudio;
(window as unknown as { setLoopA?: () => void }).setLoopA = setLoopA;
(window as unknown as { setLoopB?: () => void }).setLoopB = setLoopB;
(window as unknown as { clearLoop?: () => void }).clearLoop = clearLoop;
