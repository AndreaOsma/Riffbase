/**
 * Native login / setup gate before mounting the SPA shell.
 */

import { API_AUTH_ME } from "../config";
import { renderMaintenancePage } from "./maintenance-page";
import { renderLoginPage, renderSetupPage } from "../modules/auth-pages";
import { isGatewayUnavailableStatus } from "../utils/http-errors";

type AuthMePayload = {
  auth_method?: string;
  native_auth_enabled?: boolean;
  cf_authenticated?: boolean;
  setup_needed?: boolean;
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
  try {
    const res = await fetchWithTimeout(API_AUTH_ME, { credentials: "same-origin" });
    const data = (await res.json().catch(() => ({}))) as AuthMePayload;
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
  } catch {
    if (runtimeHint?.native_auth_enabled === false) return "";
    return "";
  }
}
