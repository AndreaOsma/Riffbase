/**
 * Native login / setup gate before mounting the SPA shell.
 */

import { API_AUTH_ME, API_AUTH_SSO } from "../config";
import { renderMaintenancePage } from "./maintenance-page";
import { renderJoinPage, renderLoginPage, renderResetPasswordPage, renderSetupPage } from "../modules/auth-pages";
import { renderStudioBootError } from "./studio-globals";
import { setRiffbaseOrgUrl } from "./runtime-riffbase-org-state";
import { isGatewayUnavailableStatus } from "../utils/http-errors";
import { t } from "../i18n";

type AuthMePayload = {
  auth_method?: string;
  native_auth_enabled?: boolean;
  cf_authenticated?: boolean;
  setup_needed?: boolean;
  riffbase_org_url?: string | null;
};

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12_000,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

function shouldSkipNativeLogin(data: AuthMePayload, runtimeNativeAuth?: boolean): boolean {
  if (data.native_auth_enabled === false || data.cf_authenticated === true) return true;
  return runtimeNativeAuth === false;
}

export async function checkAuth(
  app_el: HTMLElement,
  remount: () => void,
  runtimeHint?: { native_auth_enabled?: boolean } | null,
): Promise<string | null> {
  const qs = new URLSearchParams(window.location.search);
  const ssoToken = qs.get("sso");
  if (ssoToken) {
    // Strip it from the URL immediately either way — a token is single-use,
    // so it must never survive a refresh (which would just fail silently
    // the second time, but there's no reason to keep it visible/bookmarkable).
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete("sso");
    window.history.replaceState({}, "", cleanUrl.toString());
    try {
      const res = await fetchWithTimeout(API_AUTH_SSO, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: ssoToken }),
      });
      if (res.ok) {
        return "native";
      }
    } catch {
      // Expired/already-used/riffbase.org unreachable — fall through to the
      // normal auth check below exactly as if there had been no token at all.
    }
  }
  if (qs.get("view") === "reset-password" && qs.get("token")) {
    renderResetPasswordPage(app_el, qs.get("token") || "", () => {
      window.location.href = window.location.pathname;
    });
    return null;
  }
  if (qs.get("view") === "join" && qs.get("code")) {
    renderJoinPage(app_el, qs.get("code") || "");
    return null;
  }
  try {
    const res = await fetchWithTimeout(API_AUTH_ME, { credentials: "include" });
    const data = (await res.json().catch(() => ({}))) as AuthMePayload;
    setRiffbaseOrgUrl(data.riffbase_org_url);
    const runtimeNativeAuth = runtimeHint?.native_auth_enabled;

    if (isGatewayUnavailableStatus(res.status)) {
      renderMaintenancePage(app_el, "unavailable", { status: res.status });
      return null;
    }

    if (res.ok) {
      return data.auth_method || "";
    }

    if (res.status === 404) {
      renderMaintenancePage(app_el, "not-found", { status: 404 });
      return null;
    }

    if (shouldSkipNativeLogin(data, runtimeNativeAuth)) {
      return "";
    }
    if (data.setup_needed) {
      renderSetupPage(app_el, remount);
    } else {
      renderLoginPage(app_el, remount);
    }
    return null;
  } catch (err) {
    // Only skip the gate here if we already know from the runtime hint that
    // native login isn't in play (Cloudflare Access or similar external
    // gate handles it instead) — a genuine network failure on /api/auth/me
    // itself must NOT fall through to mounting the app with no confirmed
    // session. It used to (both branches returned "" unconditionally),
    // which is how a transient backend hiccup during boot turned into a
    // broken-looking dashboard (shell rendered, every data widget failing)
    // instead of a clear, retryable error.
    if (runtimeHint?.native_auth_enabled === false) return "";
    console.error("auth check failed", err);
    renderStudioBootError(t("appBootErrorGeneric"));
    return null;
  }
}
