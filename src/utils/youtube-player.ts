/**
 * Lightweight persistent YouTube mini-player with PostMessage API control.
 */

import { t } from "../i18n";
import { icon } from "./icons";

type YoutubePlayerState = {
  root: HTMLElement | null;
  iframe: HTMLIFrameElement | null;
  titleEl: HTMLElement | null;
  playing: boolean;
  currentTime: number;
  duration: number;
};

declare global {
  interface Window {
    __studioYoutubePlayerState?: YoutubePlayerState;
  }
}

const PLAYER_ID = "studio-youtube-mini-player";

export function extractYoutubeVideoId(rawUrl: string): string | null {
  const raw = String(rawUrl || "").trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
  const isValid = (id: string): boolean => /^[A-Za-z0-9_-]{11}$/.test(String(id || "").trim());
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0] || "";
    return isValid(id) ? id : null;
  }
  if (!["youtube.com", "m.youtube.com", "music.youtube.com"].includes(host)) return null;
  const qv = parsed.searchParams.get("v") || "";
  if (isValid(qv)) return qv;
  const chunks = parsed.pathname.split("/").filter(Boolean);
  if (chunks.length >= 2 && ["embed", "shorts", "live"].includes(chunks[0])) {
    return isValid(chunks[1]) ? chunks[1] : null;
  }
  return null;
}

export function isYoutubeUrl(rawUrl: string): boolean {
  return Boolean(extractYoutubeVideoId(rawUrl));
}

function ensureState(): YoutubePlayerState {
  if (!window.__studioYoutubePlayerState) {
    window.__studioYoutubePlayerState = { 
      root: null, 
      iframe: null, 
      titleEl: null, 
      playing: false,
      currentTime: 0,
      duration: 0
    };
    
    // Listen for messages FROM YouTube IFrame
    window.addEventListener("message", (event) => {
      if (event.origin !== "https://www.youtube.com") return;
      try {
        const data = JSON.parse(event.data);
        const state = window.__studioYoutubePlayerState!;
        
        // YouTube sends 'infoDelivery' with time and other data
        if (data.event === "infoDelivery" && data.info) {
          if (data.info.currentTime !== undefined) state.currentTime = data.info.currentTime;
          if (data.info.duration !== undefined) state.duration = data.info.duration;
          if (data.info.playerState !== undefined) {
             state.playing = data.info.playerState === 1; // 1 = playing
             (window as any).syncDockPlayIcon?.(state.playing);
          }
        }
      } catch { /* Ignore non-json or malformed */ }
    });
  }
  return window.__studioYoutubePlayerState;
}

function ensureUi(): YoutubePlayerState {
  const state = ensureState();
  const container = document.getElementById("youtube-player-dock-container");
  
  if (state.root && container && container.contains(state.root)) return state;

  const existing = document.getElementById(PLAYER_ID);
  if (existing) existing.remove();
  
  const root = document.createElement("div");
  root.id = PLAYER_ID;
  root.style.cssText = [
    "width:100%",
    "border:1px solid rgba(255,255,255,0.15)",
    "border-radius:12px",
    "overflow:hidden",
    "background:rgba(10,10,10,0.95)",
    "box-shadow:0 20px 50px rgba(0,0,0,0.6)",
    "backdrop-filter:blur(12px)",
    "transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)",
    "display: none",
  ].join(";");

  root.innerHTML = `
    <div id="${PLAYER_ID}-header" style="display:flex; align-items:center; justify-content:space-between; gap:0.5rem; padding:0.45rem 0.6rem; border-bottom:1px solid rgba(255,255,255,0.08); cursor:grab; user-select:none;">
      <strong id="${PLAYER_ID}-title" style="font-size:0.72rem; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; pointer-events:none;">${t("youtubeMiniTitle")}</strong>
      <div style="display:flex; gap:0.4rem;">
        <button id="${PLAYER_ID}-close" class="btn btn-ghost btn-compact" style="padding:0.1rem 0.35rem; line-height:1;" aria-label="${t("verClose")}">${icon("close", { size: 16 })}</button>
      </div>
    </div>
    <div style="aspect-ratio:16/9; background:#000; pointer-events:auto;">
      <iframe id="${PLAYER_ID}-iframe" title="${t("youtubeMiniPlayerTitle")}" allow="autoplay; encrypted-media; picture-in-picture; web-share" allowfullscreen style="width:100%; height:100%; border:0; pointer-events:auto;"></iframe>
    </div>
  `;
  
  if (container) {
    container.appendChild(root);
    root.style.position = "absolute";
    root.style.bottom = "0";
    root.style.right = "0";
  } else {
    document.body.appendChild(root);
    root.style.position = "fixed";
    root.style.bottom = "80px";
    root.style.right = "16px";
    root.style.width = "360px";
    root.style.zIndex = "10010";
  }

  // Draggable logic
  const header = root.querySelector(`#${PLAYER_ID}-header`) as HTMLElement;
  let isDragging = false;
  let currentX: number;
  let currentY: number;
  let initialX: number;
  let initialY: number;
  let xOffset = 0;
  let yOffset = 0;

  header.addEventListener("mousedown", (e) => {
    initialX = e.clientX - xOffset;
    initialY = e.clientY - yOffset;
    if (e.target === header) {
      isDragging = true;
      header.style.cursor = "grabbing";
    }
  });

  document.addEventListener("mousemove", (e) => {
    if (isDragging) {
      e.preventDefault();
      currentX = e.clientX - initialX;
      currentY = e.clientY - initialY;
      xOffset = currentX;
      yOffset = currentY;
      root.style.transform = `translate(${currentX}px, ${currentY}px)`;
    }
  });

  document.addEventListener("mouseup", () => {
    isDragging = false;
    header.style.cursor = "grab";
  });

  const closeBtn = root.querySelector(`#${PLAYER_ID}-close`) as HTMLButtonElement | null;
  closeBtn?.addEventListener("click", () => {
    root.style.display = "none";
    state.playing = false;
    if (state.iframe) state.iframe.src = "";
  });

  state.root = root;
  state.iframe = root.querySelector(`#${PLAYER_ID}-iframe`) as HTMLIFrameElement | null;
  state.titleEl = root.querySelector(`#${PLAYER_ID}-title`) as HTMLElement | null;
  return state;
}

export function playYoutubeInMiniPlayer(url: string, label?: string): boolean {
  const videoId = extractYoutubeVideoId(url);
  if (!videoId) return false;
  const state = ensureUi();
  if (!state.root || !state.iframe) return false;
  
  // enablejsapi=1 is crucial for postMessage control
  const origin = window.location.origin;
  const embed = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&enablejsapi=1&rel=0&modestbranding=1&origin=${encodeURIComponent(origin)}`;
  
  if (state.iframe.src !== embed) {
    state.iframe.src = embed;
  }
  
  state.root.style.display = "block";
  if (state.titleEl) state.titleEl.textContent = String(label || "YouTube");
  state.playing = true;
  return true;
}

export function toggleYoutubeMiniPlayerPlayback(): boolean {
  const state = ensureState();
  const iframe = state.iframe;
  if (!iframe || !iframe.contentWindow) return false;
  const command = state.playing ? "pauseVideo" : "playVideo";
  iframe.contentWindow.postMessage(
    JSON.stringify({ event: "command", func: command, args: [] }),
    "https://www.youtube.com",
  );
  return true;
}

export function seekYoutubeMiniPlayer(seconds: number): void {
    const state = ensureState();
    const iframe = state.iframe;
    if (!iframe || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage(
      JSON.stringify({ event: "command", func: "seekTo", args: [seconds, true] }),
      "https://www.youtube.com",
    );
}
