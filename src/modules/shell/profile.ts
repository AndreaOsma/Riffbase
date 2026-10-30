import { t } from "../../i18n";
import { API_AUTH_SSO_LINK } from "../../config";
import { fetchCurrentMember } from "../../utils/current-member";
import { icon } from "../../utils/icons";

export async function initBandSwitcher(): Promise<void> {
  const brandEl = document.getElementById("topbar-brand");
  if (!brandEl) return;
  try {
    const res = await fetch("/api/runtime/features", { credentials: "include" });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    const branding = (
      data as { branding?: { band_switcher?: Array<{ name: string; url: string }>; create_band_url?: unknown } }
    )?.branding;
    const switcher: Array<{ name: string; url: string }> = branding?.band_switcher ?? [];
    const createBandUrl = typeof branding?.create_band_url === "string" ? branding.create_band_url : null;
    if (!switcher.length && !createBandUrl) return;

    const esc = (s: string) =>
      String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    const wrap = document.createElement("div");
    wrap.className = "topbar-band-switch";
    brandEl.parentNode!.insertBefore(wrap, brandEl);
    wrap.appendChild(brandEl);

    const currentText = brandEl.textContent || "";
    brandEl.innerHTML = `${esc(currentText)} <span style="opacity:0.6; pointer-events:none; line-height:0;" aria-hidden="true">${icon("chevronDown", { size: 14 })}</span>`;
    brandEl.style.cursor = "pointer";

    const dropdown = document.createElement("div");
    dropdown.className = "topbar-band-switch__menu";
    const itemStyle =
      "display:block; padding:0.45rem 1rem; color:inherit; text-decoration:none; font-size:0.88rem; font-weight:600;";
    let html = switcher
      .map(
        (b) =>
          `<a href="${esc(b.url)}" data-sso-target="${esc(b.url)}" style="${itemStyle}">${esc(b.name)}</a>`,
      )
      .join("");
    if (createBandUrl) {
      if (switcher.length) html += `<div style="height:1px; margin:0.3rem 0; background:currentColor; opacity:0.12;"></div>`;
      html += `<a href="${esc(createBandUrl)}" style="${itemStyle} opacity:0.75;">+ ${esc(t("shellBandSwitcherCreateNew"))}</a>`;
    }
    dropdown.innerHTML = html;
    wrap.appendChild(dropdown);

    // Hand off to another tenant without asking for a password again: mint
    // a fresh one-time token for this session's email and append it to the
    // destination URL. Falls back to the plain link (still correct, just
    // asks for a password there) if the handoff call itself fails.
    dropdown.addEventListener("click", (e) => {
      const link = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[data-sso-target]");
      if (!link) return;
      e.preventDefault();
      const target = link.dataset.ssoTarget || link.href;
      fetch(API_AUTH_SSO_LINK, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target }),
      })
        .then((res) => (res.ok ? res.json() : { url: target }))
        .then((data: { url?: string }) => {
          window.location.href = data.url || target;
        })
        .catch(() => {
          window.location.href = target;
        });
    });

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
