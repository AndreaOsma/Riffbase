/**
 * Client-side video poster capture and lightweight metadata scrape (MP4/MOV atoms).
 */

export type VideoFileInsights = {
  capturedAt: string | null;
  locationLabel: string | null;
};

function normalizeCaptureIso(raw: string): string | null {
  const text = String(raw || "").trim().replace(/^['"]|['"]$/g, "");
  if (!text) return null;
  const iso = text.includes("T") ? text : text.replace(" ", "T");
  const date = new Date(iso.endsWith("Z") ? iso : `${iso}Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/** Scan file header for creation_time / GPS strings common in phone exports. */
export async function readVideoFileMetadata(file: File): Promise<VideoFileInsights> {
  const slice = file.slice(0, Math.min(file.size, 3 * 1024 * 1024));
  const buffer = await slice.arrayBuffer();
  const latin = new TextDecoder("latin1").decode(new Uint8Array(buffer));

  let capturedAt: string | null = null;
  const creation =
    latin.match(/creation_time['"]?\s*[:=]\s*['"]?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[^'"\s\\]*)/i) ||
    latin.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/);
  if (creation) capturedAt = normalizeCaptureIso(creation[1]);

  if (!capturedAt) {
    const qtDay = latin.match(/\u00A9day[\s\S]{0,8}?(\d{4}-\d{2}-\d{2})/);
    if (qtDay) capturedAt = normalizeCaptureIso(`${qtDay[1]}T12:00:00Z`);
  }

  let locationLabel: string | null = null;
  const iso6709 = latin.match(/([+-]\d{2,3}\.\d{2,8}[+-]\d{2,3}\.\d{2,8})\/?/);
  if (iso6709) {
    const m = iso6709[1].match(/([+-])(\d{2,3}\.\d+)([+-])(\d{2,3}\.\d+)/);
    if (m) {
      const lat = Number(`${m[1]}${m[2]}`);
      const lon = Number(`${m[3]}${m[4]}`);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        locationLabel = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
      }
    }
  }

  if (!locationLabel) {
    const locTag = latin.match(/location['"]?\s*[:=]\s*['"]?([^'"\n\\]{3,120})/i);
    if (locTag) locationLabel = locTag[1].trim();
  }

  return { capturedAt, locationLabel };
}

export function captureVideoPoster(file: File, seekSeconds = 0.35): Promise<string | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      video.removeAttribute("src");
      video.load();
    };

    const fail = () => {
      cleanup();
      resolve(null);
    };

    video.addEventListener("error", fail, { once: true });
    video.addEventListener(
      "loadeddata",
      () => {
        const target = Math.min(Math.max(seekSeconds, 0), Math.max(0, (video.duration || 1) - 0.05));
        video.currentTime = target;
      },
      { once: true },
    );
    video.addEventListener(
      "seeked",
      () => {
        try {
          const vw = video.videoWidth || 0;
          const vh = video.videoHeight || 0;
          if (!vw || !vh) {
            fail();
            return;
          }
          const maxW = 720;
          const w = Math.min(maxW, vw);
          const h = Math.round((vh * w) / vw);
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            fail();
            return;
          }
          ctx.drawImage(video, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
          cleanup();
          resolve(dataUrl);
        } catch {
          fail();
        }
      },
      { once: true },
    );

    video.src = objectUrl;
  });
}

export async function analyzeVideoUploadFile(file: File): Promise<VideoFileInsights & { posterDataUrl: string | null }> {
  const [meta, posterDataUrl] = await Promise.all([
    readVideoFileMetadata(file),
    captureVideoPoster(file),
  ]);
  return { ...meta, posterDataUrl };
}
