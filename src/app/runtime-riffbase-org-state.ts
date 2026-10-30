/**
 * riffbase.org base URL for this tenant, when this instance was provisioned
 * through the central landing (unset/null on self-hosted instances).
 */

let riffbaseOrgUrl: string | null = null;

export function setRiffbaseOrgUrl(url: string | null | undefined): void {
  riffbaseOrgUrl = url && url.trim() ? url.trim() : null;
}

export function getRiffbaseOrgUrl(): string | null {
  return riffbaseOrgUrl;
}
