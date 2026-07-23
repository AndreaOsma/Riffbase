/** Slide-out navigation drawer. */

export function setShellMenuOpen(open: boolean): void {
  const overlay = document.getElementById("menu-overlay");
  const toggle = document.getElementById("menu-toggle");
  if (!overlay) return;
  if (open) {
    overlay.removeAttribute("hidden");
    overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("menu-open");
    toggle?.setAttribute("aria-expanded", "true");
  } else {
    overlay.setAttribute("hidden", "");
    overlay.setAttribute("aria-hidden", "true");
    document.body.classList.remove("menu-open");
    toggle?.setAttribute("aria-expanded", "false");
  }
}

export function closeShellMenu(): void {
  setShellMenuOpen(false);
}
