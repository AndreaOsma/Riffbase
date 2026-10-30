import { API_AUTH_LOGOUT } from "../../config";
import { getRiffbaseOrgUrl } from "../../app/runtime-riffbase-org-state";
import { showToast } from "../../utils/toast";
import { mountTunerUi, type TunerUiController } from "../../utils/tuner-ui";
import { closeShellMenu, setShellMenuOpen } from "./menu";

let _globalEventsBound = false;

export function setupGlobalShellEvents(): void {
  if (_globalEventsBound) return;
  _globalEventsBound = true;

  let overlayController: TunerUiController | null = null;
  const openTuner = async () => {
    const overlay = document.getElementById("tuner-overlay") as HTMLElement | null;
    if (!overlay) return;
    if (!overlayController) {
      overlayController = mountTunerUi(overlay, "overlay", {
        onMicError: (msg) => showToast(msg, "error", 2200),
      });
    }
    overlay.hidden = false;
    overlay.style.display = "flex";
    try {
      if (!overlayController.isMicActive()) await overlayController.startMic();
    } catch {
      overlay.hidden = true;
      overlay.style.display = "none";
    }
  };

  const closeTuner = () => {
    const overlay = document.getElementById("tuner-overlay") as HTMLElement | null;
    overlayController?.stopMic();
    if (overlay) {
      overlay.hidden = true;
      overlay.style.display = "none";
    }
  };

  (window as unknown as { __openTunerOverlay?: () => void }).__openTunerOverlay = openTuner;
  (window as unknown as { __closeTunerOverlay?: () => void }).__closeTunerOverlay = closeTuner;

  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;

    if (target.id === "menu-toggle" || target.closest("#menu-toggle")) {
      const overlay = document.getElementById("menu-overlay");
      if (overlay) {
        setShellMenuOpen(overlay.hasAttribute("hidden"));
      }
      return;
    }

    if (target.id === "mobile-tab-more" || target.closest("#mobile-tab-more")) {
      setShellMenuOpen(true);
      return;
    }

    if (target.closest("[data-menu-close]")) {
      closeShellMenu();
      return;
    }

    if (target.id === "btn-nav-logout" || target.closest("#btn-nav-logout")) {
      e.preventDefault();
      void (async () => {
        await fetch(API_AUTH_LOGOUT, { method: "POST", credentials: "include" }).catch(() => {});
        // Only riffbase.org-provisioned tenants know about the central
        // landing — self-hosted instances have no RIFFBASE_WAITLIST_API_URL
        // and must keep landing on their own root, same as before.
        window.location.href = getRiffbaseOrgUrl() || "/";
      })();
      return;
    }

    if (target.id === "btn-topbar-tuner" || target.closest("#btn-topbar-tuner")) {
      void openTuner();
      return;
    }
    if (target.id === "btn-close-tuner" || target.closest("#btn-close-tuner")) {
      closeTuner();
    }
  });

  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      closeShellMenu();
      closeTuner();
    }
  });

  document.getElementById("menu-panel")?.querySelectorAll(".menu-link").forEach((link) => {
    link.addEventListener("click", () => closeShellMenu());
  });
}
