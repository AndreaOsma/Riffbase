/**
 * WAI-ARIA radiogroup keyboard pattern for button-based segmented controls:
 * only the checked option is in the Tab order; arrow keys / Home / End move and select.
 * Selection itself stays with the caller (the option's click handler).
 */

function options(group: HTMLElement): HTMLElement[] {
  return [...group.querySelectorAll<HTMLElement>("[role='radio']")].filter((o) => !o.hidden);
}

/** Put only the checked option (or the first) in the Tab order. Call after aria-checked changes. */
export function syncRovingTabindex(group: HTMLElement): void {
  const opts = options(group);
  const checked = opts.find((o) => o.getAttribute("aria-checked") === "true") ?? opts[0];
  opts.forEach((o) => (o.tabIndex = o === checked ? 0 : -1));
}

/** Bind arrow-key navigation once per group. */
export function bindRadioGroupKeys(group: HTMLElement): void {
  if (group.dataset.radioKeys === "1") return;
  group.dataset.radioKeys = "1";
  group.addEventListener("keydown", (e) => {
    const opts = options(group);
    const idx = opts.indexOf(document.activeElement as HTMLElement);
    if (idx < 0) return;
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (idx + 1) % opts.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (idx - 1 + opts.length) % opts.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = opts.length - 1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    opts[next].focus();
    opts[next].click();
    syncRovingTabindex(group);
  });
  syncRovingTabindex(group);
}
