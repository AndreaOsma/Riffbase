/**
 * App-wide listeners: chord tooltips, image lightbox, MIDI, stale chunk recovery.
 */

import { t } from "../i18n";
import { showToast } from "../utils/toast";
import { escapeHtml } from "../utils/sanitize";
import { getChordFingering } from "../utils/music";
import { globalMidiMapper } from "../utils/midi-mapper";

let _globalImageLightboxBound = false;

const CHUNK_LOAD_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;
const STALE_RECOVER_KEY = "studio-stale-recover";

async function purgeStudioPwaCaches(): Promise<void> {
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.() ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // ignore
  }
}

export function renderStudioBootError(message: string): void {
  const app_el = document.getElementById("app");
  if (!app_el || app_el.dataset.bootFail) return;
  app_el.dataset.bootFail = "1";
  app_el.innerHTML = `
    <section class="panel" style="max-width:32rem; margin:2rem auto; padding:1.2rem;">
      <h1 style="margin-top:0;">${escapeHtml(t("appBootErrorTitle"))}</h1>
      <p style="color:var(--muted); margin:0 0 1rem;">${escapeHtml(message)}</p>
      <button type="button" class="btn btn-primary" id="btn-boot-reload">${escapeHtml(t("appBootReload"))}</button>
    </section>`;
  document.getElementById("btn-boot-reload")?.addEventListener("click", () => window.location.reload());
}

async function recoverFromStaleAssets(): Promise<void> {
  if (sessionStorage.getItem(STALE_RECOVER_KEY) === "1") {
    renderStudioBootError(t("appBootErrorGeneric"));
    return;
  }
  sessionStorage.setItem(STALE_RECOVER_KEY, "1");
  await purgeStudioPwaCaches();
  window.location.reload();
}

function installStaleAssetRecovery(): void {
  const tryRecover = () => {
    void recoverFromStaleAssets();
  };
  window.addEventListener(
    "error",
    (ev) => {
      const target = ev.target;
      if (target instanceof HTMLScriptElement) {
        tryRecover();
        return;
      }
      if (target instanceof HTMLLinkElement && target.rel === "stylesheet") {
        const href = target.href || "";
        if (/\/assets\/index-[^/]+\.css$/i.test(href)) tryRecover();
      }
    },
    true,
  );
  window.addEventListener("unhandledrejection", (ev) => {
    const msg = String((ev.reason as Error | undefined)?.message || ev.reason || "");
    if (CHUNK_LOAD_RE.test(msg)) tryRecover();
  });
}

function deferAfterFirstPaint(fn: () => void, timeoutMs = 4000): void {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(() => fn(), { timeout: timeoutMs });
  } else {
    window.setTimeout(fn, 800);
  }
}

function ensureGlobalImageLightbox(): void {
  if (_globalImageLightboxBound) return;

  const closeExisting = () => {
    document.getElementById("global-image-lightbox-overlay")?.remove();
  };

  document.addEventListener(
    "click",
    (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      if (target.id === "global-image-lightbox-overlay") {
        closeExisting();
        return;
      }

      const zoomWrap = target.closest(".zoomable") as HTMLElement | null;
      const imgEl = target.closest("img") as HTMLImageElement | null;
      let src = "";

      if (zoomWrap) {
        src = String(zoomWrap.dataset.src || "").trim();
        if (!src) {
          const nestedImg = zoomWrap.querySelector("img") as HTMLImageElement | null;
          src = String(nestedImg?.currentSrc || nestedImg?.src || "").trim();
        }
      } else if (imgEl && !imgEl.closest("[data-no-image-lightbox='1']")) {
        src = String(imgEl.currentSrc || imgEl.src || "").trim();
      }

      if (!src) return;
      if (imgEl && !String(imgEl.getAttribute("src") || "").trim()) return;
      if (src.startsWith("data:")) return;
      e.preventDefault();
      e.stopPropagation();

      closeExisting();
      const overlay = document.createElement("div");
      overlay.id = "global-image-lightbox-overlay";
      overlay.style.cssText =
        "position:fixed; inset:0; background:rgba(0,0,0,0.9); z-index:50000; display:flex; align-items:center; justify-content:center; cursor:zoom-out; padding:1rem;";
      overlay.innerHTML = `<img src="${escapeHtml(src)}" style="max-width:96vw; max-height:96vh; object-fit:contain; border-radius:8px;" />`;
      document.body.appendChild(overlay);
    },
    true,
  );

  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape") closeExisting();
  });

  _globalImageLightboxBound = true;
}

export function initStudioGlobals(): void {
  installStaleAssetRecovery();

  (window as unknown as { checkForUpdates?: () => Promise<void> }).checkForUpdates = async () => {
    await purgeStudioPwaCaches();
    showToast(t("toastUpdateFound"), "info", 1400);
    window.setTimeout(() => window.location.reload(), 300);
  };

  deferAfterFirstPaint(() => {
    if (!("requestMIDIAccess" in navigator)) return;
    void (navigator as Navigator & { requestMIDIAccess?: () => Promise<MIDIAccess> })
      .requestMIDIAccess?.()
      .then((access) => {
        access.onstatechange = (e) => {
          const port = (e as MIDIConnectionEvent).port;
          if (port?.state === "connected" && port.type === "input") {
            port.onmidimessage = globalMidiMapper.handleMidiMessage.bind(globalMidiMapper);
          }
        };
        access.inputs.forEach((input) => {
          input.onmidimessage = globalMidiMapper.handleMidiMessage.bind(globalMidiMapper);
        });
      })
      .catch(() => {});
  });

  document.addEventListener("mouseover", (e) => {
    const target = e.target as HTMLElement;
    if (!target.classList.contains("chord-tag")) return;
    const chord = target.textContent || "";
    const fingering = getChordFingering(chord);
    if (!fingering) return;
    let tooltip = document.getElementById("chord-tooltip");
    if (!tooltip) {
      tooltip = document.createElement("div");
      tooltip.id = "chord-tooltip";
      tooltip.style.cssText =
        "position:fixed; background:#111; border:1px solid var(--accent); padding:0.5rem; border-radius:8px; z-index:40000; pointer-events:none; font-family:monospace; font-size:0.8rem; color:#fff;";
      document.body.appendChild(tooltip);
    }
    const strings = ["E", "A", "D", "G", "B", "e"];
    tooltip.innerHTML =
      `<div style='margin-bottom:0.4rem; border-bottom:1px solid #333; padding-bottom:0.2rem; font-weight:800; color:var(--accent);'>${chord}</div>` +
      fingering.strings.map((f, i) => `${strings[i]}: ${f}`).join("<br/>");
    tooltip.style.display = "block";
    const rect = target.getBoundingClientRect();
    tooltip.style.left = `${rect.left}px`;
    tooltip.style.top = `${rect.top - tooltip.offsetHeight - 10}px`;
  });

  document.addEventListener("mouseout", (e) => {
    if ((e.target as HTMLElement).classList.contains("chord-tag")) {
      const tooltip = document.getElementById("chord-tooltip");
      if (tooltip) tooltip.style.display = "none";
    }
  });

  ensureGlobalImageLightbox();
}

export { purgeStudioPwaCaches };
