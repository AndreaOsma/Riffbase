/**
 * Social networks: Instagram OAuth feed (cached) — connect once, view recent posts.
 */

import {
  API_INSTAGRAM_CONNECT,
  API_INSTAGRAM_DISCONNECT,
  API_INSTAGRAM_STATUS,
  API_SOCIALS_FEED,
  INSTAGRAM_PROFILE_URL,
} from "../config";
import { t } from "../i18n";
import type { ShowToast } from "../types/api";
import { escapeHtml } from "../utils/sanitize";
import { fetchJson } from "../utils/http";

type InstagramStatus = {
  configured: boolean;
  connected: boolean;
  user_id?: string | null;
  username?: string | null;
  profile_url?: string | null;
  connected_at?: string | null;
  last_sync_at?: string | null;
  last_sync_error?: string | null;
  can_manage: boolean;
};

type SocialFeedItem = {
  id: string;
  caption: string;
  media_type: string;
  permalink: string;
  thumbnail_url: string;
  media_url: string;
  timestamp: string;
};

type SocialFeedResponse = {
  items: SocialFeedItem[];
  connected: boolean;
};

function formatWhen(iso: string | null | undefined): string {
  const raw = String(iso || "").trim();
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function consumeInstagramQueryToast(showToast: ShowToast): void {
  const params = new URLSearchParams(window.location.search);
  const outcome = params.get("instagram");
  if (!outcome) return;
  const err = params.get("instagram_error");
  if (outcome === "connected") {
    showToast(t("socialsInstagramConnectedToast"), "success", 2800);
  } else if (outcome === "error") {
    showToast(err ? `${t("socialsInstagramErrorToast")}: ${err}` : t("socialsInstagramErrorToast"), "error", 4200);
  }
  params.delete("instagram");
  params.delete("instagram_error");
  const view = params.get("view") || "socials";
  const rest = params.toString();
  const next = rest ? `/?view=${encodeURIComponent(view)}&${rest}` : `/?view=${encodeURIComponent(view)}`;
  window.history.replaceState({}, "", next);
}

function renderFeedGrid(items: SocialFeedItem[], profileUrl: string): string {
  if (!items.length) {
    return `<p class="label-muted socials-feed-empty">${t("socialsFeedEmpty")}</p>`;
  }
  return `<div class="socials-grid" role="list">
    ${items
      .map((item) => {
        const thumb = escapeHtml(item.thumbnail_url || item.media_url || "");
        const link = escapeHtml(item.permalink || profileUrl);
        const cap = escapeHtml(String(item.caption || "").trim().slice(0, 140));
        const when = escapeHtml(formatWhen(item.timestamp));
        const type = escapeHtml(String(item.media_type || "").toLowerCase());
        return `
        <a class="socials-card" role="listitem" href="${link}" target="_blank" rel="noopener noreferrer">
          ${
            thumb
              ? `<img class="socials-card-img" src="${thumb}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
              : `<div class="socials-card-img socials-card-img--placeholder" aria-hidden="true"></div>`
          }
          <div class="socials-card-body">
            ${type ? `<span class="socials-card-type">${type}</span>` : ""}
            ${cap ? `<p class="socials-card-caption">${cap}</p>` : ""}
            ${when ? `<time class="socials-card-time" datetime="${escapeHtml(item.timestamp)}">${when}</time>` : ""}
          </div>
        </a>`;
      })
      .join("")}
  </div>`;
}

export const renderSocials = (container: HTMLElement, showToast: ShowToast) => {
  consumeInstagramQueryToast(showToast);

  const draw = async () => {
    let status: InstagramStatus;
    let feed: SocialFeedResponse;
    try {
      [status, feed] = await Promise.all([
        fetchJson<InstagramStatus>(API_INSTAGRAM_STATUS, { credentials: "same-origin" }),
        fetchJson<SocialFeedResponse>(API_SOCIALS_FEED, { credentials: "same-origin" }),
      ]);
    } catch {
      container.innerHTML = `
        <section class="panel socials-panel">
          <h1 style="margin-top:0;">${t("socialsTitle")}</h1>
          <p class="label-muted">${t("socialsLoadError")}</p>
        </section>`;
      return;
    }

    const profileUrl = escapeHtml(
      String(status.profile_url || "").trim() || INSTAGRAM_PROFILE_URL,
    );
    const username = escapeHtml(String(status.username || "").trim().replace(/^@+/, ""));
    const canManage = Boolean(status.can_manage);
    const configured = Boolean(status.configured);
    const connected = Boolean(status.connected);
    const items = Array.isArray(feed.items) ? feed.items : [];

    const setupHint =
      canManage && !configured
        ? `<div class="panel socials-setup-hint" role="note">
            <p style="margin:0 0 0.5rem;"><strong>${t("socialsSetupTitle")}</strong></p>
            <p style="margin:0; color:var(--muted); font-size:0.88rem;">${t("socialsSetupBody")}</p>
          </div>`
        : "";

    const connectHero =
      canManage && configured && !connected
        ? `<div class="socials-connect-card">
            <p class="socials-connect-card__text">${t("socialsConnectHero")}</p>
            <a class="btn btn-primary socials-connect-card__btn" href="${escapeHtml(API_INSTAGRAM_CONNECT)}">${t("socialsConnectBtn")}</a>
          </div>`
        : "";

    const memberHint =
      !canManage && !connected
        ? `<p class="label-muted socials-member-hint">${t("socialsMemberConnectHint")}</p>`
        : "";

    const connectedHead =
      connected && username
        ? `<div class="socials-connected-head">
            <p class="socials-connected-head__user">${t("socialsConnectedAs")} <strong>@${username}</strong></p>
            <a class="btn btn-ghost btn-compact" href="${profileUrl}" target="_blank" rel="noopener noreferrer">${t("socialsOpenProfileBtn")}</a>
          </div>`
        : "";

    const syncError =
      status.last_sync_error
        ? `<p class="socials-sync-error" role="alert">${escapeHtml(status.last_sync_error)}</p>`
        : "";

    const disconnectLink =
      canManage && connected
        ? `<p class="socials-disconnect-row">
            <button type="button" id="socials-instagram-disconnect-btn" class="btn btn-ghost btn-compact">${t("socialsDisconnectBtn")}</button>
          </p>`
        : "";

    container.innerHTML = `
    <section class="panel socials-panel">
      <header class="socials-header">
        <div>
          <h1 style="margin-top:0;">${t("socialsTitle")}</h1>
          <p class="socials-subtitle">${t("socialsSubtitle")}</p>
        </div>
      </header>
      ${setupHint}
      ${connectHero}
      ${memberHint}
      ${connectedHead}
      ${syncError}
      ${connected ? renderFeedGrid(items, profileUrl) : `<p class="label-muted">${t("socialsFeedDisconnected")}</p>`}
      ${disconnectLink}
    </section>
    `;

    const disconnectBtn = document.getElementById("socials-instagram-disconnect-btn") as HTMLButtonElement | null;
    disconnectBtn?.addEventListener("click", async () => {
      if (!window.confirm(t("socialsDisconnectConfirm"))) return;
      disconnectBtn.disabled = true;
      try {
        await fetchJson(API_INSTAGRAM_DISCONNECT, { method: "POST", credentials: "same-origin" });
        showToast(t("socialsDisconnectedToast"), "info", 2200);
        await draw();
      } catch (e) {
        showToast(e instanceof Error ? e.message : t("socialsDisconnectFailToast"), "error", 3500);
      } finally {
        disconnectBtn.disabled = false;
      }
    });
  };

  void draw();
};
