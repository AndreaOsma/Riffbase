/**
 * Lightweight persistent YouTube mini-player for in-app playback.
 */

type YoutubePlayerState = {
  root: HTMLElement | null;
  iframe: HTMLIFrameElement | null;
  titleEl: HTMLElement | null;
  playing: boolean;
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
    window.__studioYoutubePlayerState = { root: null, iframe: null, titleEl: null, playing: false };
  }
  return window.__studioYoutubePlayerState;
}

function ensureUi(): YoutubePlayerState {
  const state = ensureState();
  if (state.root && document.body.contains(state.root)) return state;

  const existing = document.getElementById(PLAYER_ID);
  if (existing) existing.remove();
  const root = document.createElement("div");
  root.id = PLAYER_ID;
  root.style.cssText = [
    "position:fixed",
    "right:12px",
    "bottom:12px",
    "z-index:10010",
    "width:min(360px, calc(100vw - 24px))",
    "border:1px solid var(--border)",
    "border-radius:10px",
    "overflow:hidden",
    "background:rgba(0,0,0,0.88)",
    "box-shadow:0 14px 40px rgba(0,0,0,0.45)",
    "backdrop-filter:blur(6px)",
  ].join(";");
  root.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:0.5rem; padding:0.45rem 0.6rem; border-bottom:1px solid rgba(255,255,255,0.08);">
      <strong id="${PLAYER_ID}-title" style="font-size:0.72rem; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">YouTube</strong>
      <button id="${PLAYER_ID}-close" class="btn btn-ghost btn-compact" style="padding:0.1rem 0.35rem; line-height:1;">✕</button>
    </div>
    <div style="aspect-ratio:16/9; background:#000;">
      <iframe id="${PLAYER_ID}-iframe" title="YouTube mini player" allow="autoplay; encrypted-media; picture-in-picture; web-share" allowfullscreen style="width:100%; height:100%; border:0;"></iframe>
    </div>
  `;
  document.body.appendChild(root);
  const closeBtn = root.querySelector(`#${PLAYER_ID}-close`) as HTMLButtonElement | null;
  closeBtn?.addEventListener("click", () => {
    root.style.display = "none";
    state.playing = false;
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
  state.root.style.display = "";
  const embed = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&enablejsapi=1&rel=0&modestbranding=1`;
  state.iframe.src = embed;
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
  state.playing = !state.playing;
  return true;
}
