/**
 * SPA navigation for keyboard and screen-reader users (WCAG 2.4.3 focus order, 4.1.3
 * status messages): after a route change, move focus to the new page's heading and
 * announce its title — otherwise focus stays on the link that was clicked and nothing
 * tells assistive tech the page changed.
 */

let seq = 0;

function announcer(): HTMLElement {
  let el = document.getElementById("route-announcer");
  if (!el) {
    el = document.createElement("div");
    el.id = "route-announcer";
    el.className = "visually-hidden";
    el.setAttribute("aria-live", "polite");
    el.setAttribute("aria-atomic", "true");
    document.body.appendChild(el);
  }
  return el;
}

export function focusNewPage(): void {
  const mine = ++seq;
  const started = performance.now();
  // The old page is still in the DOM when this runs: wait for a *different* heading.
  const previous = document.getElementById("main-content")?.querySelector("h1") ?? null;
  const tick = () => {
    if (mine !== seq) return;
    const main = document.getElementById("main-content");
    const heading = main?.querySelector<HTMLElement>("h1") ?? null;
    const fresh = heading && heading !== previous && heading.isConnected;
    if (!fresh && performance.now() - started < 3000) {
      requestAnimationFrame(tick);
      return;
    }
    const target = (fresh ? heading : null) ?? main;
    if (!target) return;
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    // Don't steal focus from something the new page focused itself (e.g. a search field).
    const active = document.activeElement;
    if (!active || active === document.body || !main?.contains(active) || active === main) {
      target.focus({ preventScroll: true });
    }
    // The title is set by the page shell right after render; read it a frame later.
    requestAnimationFrame(() => {
      const text = document.title.replace(/\s*—\s*.+$/, "").trim() || heading?.textContent?.trim() || "";
      const live = announcer();
      live.textContent = "";
      requestAnimationFrame(() => (live.textContent = text));
    });
  };
  requestAnimationFrame(tick);
}
