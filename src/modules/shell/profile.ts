import { fetchCurrentMember } from "../../utils/current-member";

export async function initBandSwitcher(): Promise<void> {
  const brandEl = document.getElementById("topbar-brand");
  if (!brandEl) return;
  try {
    const res = await fetch("/api/runtime/features", { credentials: "same-origin" });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    const switcher: Array<{ name: string; url: string }> = (data as { branding?: { band_switcher?: unknown } })
      ?.branding?.band_switcher ?? [];
    if (!switcher.length) return;

    const esc = (s: string) =>
      String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    const wrap = document.createElement("div");
    wrap.className = "topbar-band-switch";
    brandEl.parentNode!.insertBefore(wrap, brandEl);
    wrap.appendChild(brandEl);

    const currentText = brandEl.textContent || "";
    brandEl.innerHTML = `${esc(currentText)} <span style="font-size:0.6em; opacity:0.6; pointer-events:none;">▾</span>`;
    brandEl.style.cursor = "pointer";

    const dropdown = document.createElement("div");
    dropdown.className = "topbar-band-switch__menu";
    dropdown.innerHTML = switcher
      .map(
        (b) =>
          `<a href="${esc(b.url)}" style="display:block; padding:0.45rem 1rem; color:inherit; text-decoration:none; font-size:0.88rem; font-weight:600;">${esc(b.name)}</a>`,
      )
      .join("");
    wrap.appendChild(dropdown);

    brandEl.addEventListener("click", (e) => {
      e.stopPropagation();
      dropdown.style.display = dropdown.style.display === "none" ? "block" : "none";
    });
    setTimeout(() => {
      document.addEventListener("click", () => {
        dropdown.style.display = "none";
      });
    }, 0);
  } catch {
    // ignore
  }
}

export async function initProfileLink(): Promise<void> {
  const linkEl = document.getElementById("topbar-profile-link") as HTMLAnchorElement | null;
  if (!linkEl) return;
  try {
    const member = await fetchCurrentMember();
    if (!member) return;

    const name = String(member.name || "").trim();
    const parts = name.split(/\s+/);
    const initials = parts.slice(0, 2).map((p: string) => p[0]?.toUpperCase() || "").join("") || "?";
    linkEl.href = `/?view=member&id=${member.id}`;
    linkEl.textContent = initials;
    linkEl.style.display = "flex";
  } catch {
    // ignore
  }
}
