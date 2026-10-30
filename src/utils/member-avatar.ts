/** Shared avatar rendering: real photo (avatar_url) when set, initials otherwise. */
import { escapeHtml } from "./sanitize";

export type AvatarMember = {
  name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
};

export function memberInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("") || "?";
}

export function memberDisplayName(member: AvatarMember): string {
  const name = String(member.name || "").trim();
  if (name) return name;
  const email = String(member.email || "").trim();
  const local = email.split("@")[0] || "";
  return local.replace(/[._-]+/g, " ").trim() || email || "?";
}

/** Inner content only — caller still owns the outer `.member-avatar member-avatar--<role>` div. */
export function avatarInnerMarkup(member: AvatarMember): string {
  const url = String(member.avatar_url || "").trim();
  if (url) {
    const alt = escapeHtml(memberDisplayName(member));
    const fallback = escapeHtml(memberInitials(memberDisplayName(member)));
    return `<img src="${escapeHtml(url)}" alt="${alt}" loading="lazy" data-avatar-fallback="${fallback}" />`;
  }
  return escapeHtml(memberInitials(memberDisplayName(member)));
}

/**
 * Swaps a broken avatar photo (dead/unreachable URL) back to initials, in place.
 * Call once after inserting `avatarInnerMarkup` output into the DOM — `error` doesn't bubble,
 * so it can't be handled via a single delegated listener on an ancestor.
 */
export function bindAvatarFallbacks(root: ParentNode): void {
  root.querySelectorAll<HTMLImageElement>("img[data-avatar-fallback]").forEach((img) => {
    img.addEventListener(
      "error",
      () => {
        const span = document.createElement("span");
        span.textContent = img.dataset.avatarFallback || "?";
        img.replaceWith(span);
      },
      { once: true },
    );
  });
}
