import { trapFocus } from "../../utils/focus-trap";
/** Slide-out navigation drawer. */

let releaseMenuFocus: (() => void) | null = null;

export function setShellMenuOpen(open: boolean): void {
  const overlay = document.getElementById("menu-overlay");
  const toggle = document.getElementById("menu-toggle");
  if (!overlay) return;
  if (open) {
    overlay.removeAttribute("hidden");
    overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("menu-open");
    toggle?.setAttribute("aria-expanded", "true");
    // Modal drawer: focus the current section (or the first link) and keep Tab inside.
    const panel = document.getElementById("menu-panel");
    if (panel && !releaseMenuFocus) {
      releaseMenuFocus = trapFocus(panel);
      const target =
        panel.querySelector<HTMLElement>(".menu-link--active") ?? panel.querySelector<HTMLElement>(".menu-link");
      target?.focus({ preventScroll: true });
    }
  } else {
    const wasOpen = !overlay.hasAttribute("hidden");
    overlay.setAttribute("hidden", "");
    overlay.setAttribute("aria-hidden", "true");
    document.body.classList.remove("menu-open");
    toggle?.setAttribute("aria-expanded", "false");
    if (wasOpen) {
      releaseMenuFocus?.();
    }
    releaseMenuFocus = null;
  }
}

export function closeShellMenu(): void {
  setShellMenuOpen(false);
}
