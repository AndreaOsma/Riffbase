import { extractYoutubeVideoId } from "./youtube-player";

type ExternalPlayerPayload = {
  type: "studio-play";
  url: string;
  label: string;
  youtubeId: string | null;
};

declare global {
  interface Window {
    __studioExternalAudioWin?: Window | null;
  }
}

const PLAYER_WINDOW_NAME = "studio-external-audio-player";

const PLAYER_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Studio Player</title>
  <style>
    body { margin:0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background:#0f1115; color:#fff; }
    .wrap { padding:12px; display:grid; gap:10px; }
    .label { font-size:13px; color:#c4cad4; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    audio { width:100%; }
    iframe { width:100%; aspect-ratio:16/9; border:0; display:none; }
  </style>
</head>
<body>
  <div class="wrap">
    <div id="label" class="label">Studio Player</div>
    <audio id="audio" controls autoplay></audio>
    <iframe id="youtube" allow="autoplay; encrypted-media; picture-in-picture; web-share" allowfullscreen></iframe>
  </div>
  <script>
    const audio = document.getElementById("audio");
    const youtube = document.getElementById("youtube");
    const label = document.getElementById("label");
    window.addEventListener("message", (ev) => {
      const d = ev && ev.data;
      if (!d || d.type !== "studio-play") return;
      label.textContent = d.label || "Studio Player";
      document.title = "Studio Player - " + (d.label || "");
      if (d.youtubeId) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
        youtube.style.display = "block";
        audio.style.display = "none";
        youtube.src = "https://www.youtube.com/embed/" + encodeURIComponent(d.youtubeId) + "?autoplay=1&playsinline=1&rel=0&modestbranding=1";
      } else {
        youtube.style.display = "none";
        youtube.src = "";
        audio.style.display = "block";
        audio.src = d.url || "";
        audio.play().catch(() => {});
      }
    });
  </script>
</body>
</html>`;

export function playInExternalAudioWindow(url: string, label: string): boolean {
  const safeUrl = String(url || "").trim();
  if (!safeUrl) return false;
  const youtubeId = extractYoutubeVideoId(safeUrl);
  let win = window.__studioExternalAudioWin || null;
  if (!win || win.closed) {
    win = window.open("", PLAYER_WINDOW_NAME, "popup=yes,width=460,height=240");
    window.__studioExternalAudioWin = win;
  }
  if (!win) return false;
  try {
    win.document.open();
    win.document.write(PLAYER_HTML);
    win.document.close();
    const payload: ExternalPlayerPayload = {
      type: "studio-play",
      url: safeUrl,
      label: String(label || "Studio Player"),
      youtubeId,
    };
    window.setTimeout(() => {
      try {
        win?.postMessage(payload, "*");
      } catch {
        // ignore
      }
    }, 80);
    return true;
  } catch {
    return false;
  }
}
