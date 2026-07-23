/**
 * HTTP status helpers and full-page maintenance routing for API failures.
 */

import { renderMaintenancePage } from "../app/maintenance-page";

export class HttpError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(message: string, status: number, url: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.url = url;
  }
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** Bootstrap / infra endpoints where 404 means the app is mis-deployed, not a missing entity. */
const INFRA_404_PATH =
  /\/api\/(?:health|runtime\/features|auth\/me)(?:\?|$|\/)/i;

export function isGatewayUnavailableStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

export function shouldShowMaintenanceForStatus(status: number, url: string): boolean {
  const path = requestUrl(url);
  if (!path.includes("/api")) return false;
  if (isGatewayUnavailableStatus(status)) return true;
  if (status === 404 && INFRA_404_PATH.test(path)) return true;
  return false;
}

export function maybeRenderMaintenanceForHttp(status: number, url: string, detail?: string): boolean {
  if (!shouldShowMaintenanceForStatus(status, url)) return false;
  const app = document.getElementById("app");
  if (!app) return false;
  const kind = status === 404 ? "not-found" : "unavailable";
  renderMaintenancePage(app, kind, { status, detail });
  return true;
}

export function isHttpError(err: unknown): err is HttpError {
  return err instanceof HttpError;
}
