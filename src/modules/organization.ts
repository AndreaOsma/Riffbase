/**
 * Organization panel — multi-band fleet management (SaaS control plane).
 */
import {
  API_BILLING_CHECKOUT,
  API_BILLING_PORTAL,
  API_BILLING_STATUS,
  API_ORG,
  API_ORG_MINE,
  BILLING_ENABLED,
  SAAS_PORTAL_ENABLED,
} from "../config";
import { t } from "../i18n";
import type { ShowToast } from "../types/api";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";

type OrgSummary = {
  id: number;
  slug: string;
  name: string;
  plan_tier: string;
  active: number;
  role: string;
};

type OrgDetail = OrgSummary & {
  bands: Array<{
    id: number;
    band_key: string;
    band_name: string;
    instance_url: string;
    seat_limit: number;
    status: string;
    stats_json?: string;
  }>;
  members: Array<{ id: number; email: string; name: string | null; role: string }>;
  band_limit?: number;
  seat_limit_per_band?: number;
  subscription_status?: string | null;
};

type BillingStatus = {
  billing_enabled: boolean;
  plan_tier: string;
  subscription_status: string | null;
  band_limit: number;
  seat_limit_per_band: number;
  active: boolean;
  prices_configured: boolean;
};

type Reporting = {
  members_active: number;
  bands_total: number;
  bands_active: number;
  bands_pending: number;
  bands: Array<{ band_key: string; band_name: string; status: string; stats?: { reachable?: boolean } }>;
};

function consumeBillingToast(showToast: ShowToast): void {
  const params = new URLSearchParams(window.location.search);
  const outcome = params.get("billing");
  if (!outcome) return;
  if (outcome === "success") showToast(t("orgBillingSuccess"), "success", 3000);
  if (outcome === "cancel") showToast(t("orgBillingCancelled"), "info", 2400);
  params.delete("billing");
  const rest = params.toString();
  window.history.replaceState({}, "", rest ? `/?${rest}` : "/?view=organization");
}

export async function mountOrganizationPage(shell: HTMLElement, showToast: ShowToast): Promise<void> {
  if (!SAAS_PORTAL_ENABLED) {
    shell.innerHTML = `<p class="label-muted">${t("orgPortalDisabled")}</p>`;
    return;
  }
  consumeBillingToast(showToast);
  shell.innerHTML = `<p class="label-muted">${t("dashLoading")}</p>`;

  let orgs: OrgSummary[] = [];
  try {
    orgs = await fetchJson<OrgSummary[]>(API_ORG_MINE);
  } catch {
    shell.innerHTML = `<p class="label-muted">${t("orgLoadError")}</p>`;
    return;
  }

  let selectedId = orgs[0]?.id ?? 0;
  let detail: OrgDetail | null = null;
  let billing: BillingStatus | null = null;
  let reporting: Reporting | null = null;

  async function loadDetail(): Promise<void> {
    if (!selectedId) {
      detail = null;
      billing = null;
      reporting = null;
      return;
    }
    detail = await fetchJson<OrgDetail>(`${API_ORG}/${selectedId}`);
    reporting = await fetchJson<Reporting>(`${API_ORG}/${selectedId}/reporting`);
    if (BILLING_ENABLED) {
      try {
        billing = await fetchJson<BillingStatus>(API_BILLING_STATUS);
      } catch {
        billing = null;
      }
    }
  }

  async function render(): Promise<void> {
    await loadDetail();
    const createForm =
      orgs.length === 0
        ? `<div class="panel stack song-section-gap-sm">
            <h2 class="panel-head-title">${t("orgCreateTitle")}</h2>
            <input id="org-slug" type="text" placeholder="${t("orgSlugPh")}" />
            <input id="org-name" type="text" placeholder="${t("orgNamePh")}" />
            <button type="button" id="btn-org-create" class="btn btn-primary">${t("orgCreateBtn")}</button>
          </div>`
        : "";

    const orgOptions = orgs
      .map((o) => `<option value="${o.id}" ${o.id === selectedId ? "selected" : ""}>${escapeHtml(o.name)}</option>`)
      .join("");

    const bandsHtml = (detail?.bands || [])
      .map(
        (b) => `<div class="panel song-section-gap-xs">
          <strong>${escapeHtml(b.band_name)}</strong>
          <div class="label-muted" style="font-size:0.82rem;">${escapeHtml(b.band_key)} · ${escapeHtml(b.status)} · ${b.seat_limit} ${t("settingsGrantSeatsUnit")}</div>
          <a href="${escapeHtml(b.instance_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.instance_url)}</a>
          <button type="button" class="btn btn-ghost btn-compact" data-sync-band="${b.id}">${t("orgSyncBand")}</button>
        </div>`,
      )
      .join("");

    const billingHtml =
      BILLING_ENABLED && billing
        ? `<div class="panel stack song-section-gap-sm">
            <h2 class="panel-head-title">${t("orgBillingTitle")}</h2>
            <p class="label-muted">${t("orgPlanLabel")}: <strong>${escapeHtml(billing.plan_tier)}</strong> · ${escapeHtml(billing.subscription_status || "—")}</p>
            <p class="label-muted">${t("orgLimitsLabel")}: ${billing.band_limit} ${t("orgBandsUnit")} · ${billing.seat_limit_per_band} ${t("settingsGrantSeatsUnit")}/${t("orgBandUnit")}</p>
            <div class="panel-head-actions">
              <button type="button" class="btn btn-primary btn-compact" id="btn-billing-monthly">${t("orgBillingMonthly")}</button>
              <button type="button" class="btn btn-primary btn-compact" id="btn-billing-annual">${t("orgBillingAnnual")}</button>
              <button type="button" class="btn btn-ghost btn-compact" id="btn-billing-portal">${t("orgBillingPortal")}</button>
            </div>
          </div>`
        : "";

    const reportingHtml = reporting
      ? `<div class="panel">
          <h2 class="panel-head-title">${t("orgReportingTitle")}</h2>
          <p class="label-muted">${t("orgReportingBands")}: ${reporting.bands_active}/${reporting.bands_total} · ${t("orgReportingMembers")}: ${reporting.members_active}</p>
        </div>`
      : "";

    const addBandForm = detail
      ? `<div class="panel stack song-section-gap-sm">
          <h3 class="panel-head-title panel-head-title--sm">${t("orgAddBandTitle")}</h3>
          <input id="band-key" type="text" placeholder="${t("orgBandKeyPh")}" />
          <input id="band-name" type="text" placeholder="${t("orgBandNamePh")}" />
          <input id="band-url" type="url" placeholder="https://..." />
          <button type="button" id="btn-add-band" class="btn btn-primary btn-compact">${t("orgAddBandBtn")}</button>
        </div>`
      : "";

    shell.innerHTML = `
      <div class="stack song-section-gap-md">
        <h1>${t("orgPageTitle")}</h1>
        ${createForm}
        ${
          orgs.length
            ? `<label class="label-muted">${t("orgSelectLabel")}
                <select id="org-select" class="input-select">${orgOptions}</select>
              </label>`
            : ""
        }
        ${billingHtml}
        ${reportingHtml}
        <div class="panel">
          <h2 class="panel-head-title">${t("orgBandsTitle")}</h2>
          ${bandsHtml || `<p class="label-muted">${t("orgNoBands")}</p>`}
        </div>
        ${addBandForm}
      </div>
    `;

    document.getElementById("btn-org-create")?.addEventListener("click", async () => {
      const slug = (document.getElementById("org-slug") as HTMLInputElement).value.trim();
      const name = (document.getElementById("org-name") as HTMLInputElement).value.trim();
      if (!slug || !name) return;
      try {
        const created = await fetchJson<OrgDetail>(API_ORG, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug, name }),
        });
        orgs = [{ id: Number(created.id), slug, name, plan_tier: "community", active: 1, role: "org_owner" }];
        selectedId = Number(created.id);
        showToast(t("orgCreatedToast"), "success", 2200);
        await render();
      } catch {
        showToast(t("orgCreateError"), "error", 2400);
      }
    });

    document.getElementById("org-select")?.addEventListener("change", async (ev) => {
      selectedId = Number((ev.target as HTMLSelectElement).value);
      await render();
    });

    document.getElementById("btn-add-band")?.addEventListener("click", async () => {
      if (!selectedId) return;
      const band_key = (document.getElementById("band-key") as HTMLInputElement).value.trim();
      const band_name = (document.getElementById("band-name") as HTMLInputElement).value.trim();
      const instance_url = (document.getElementById("band-url") as HTMLInputElement).value.trim();
      try {
        await fetchOk(`${API_ORG}/${selectedId}/bands`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ band_key, band_name, instance_url }),
        });
        showToast(t("orgBandAddedToast"), "success", 2000);
        await render();
      } catch {
        showToast(t("orgBandAddError"), "error", 2200);
      }
    });

    shell.querySelectorAll("[data-sync-band]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = (btn as HTMLElement).dataset.syncBand;
        if (!id) return;
        try {
          await fetchOk(`/api/org/bands/${id}/sync`, { method: "POST" });
          showToast(t("orgSyncDone"), "success", 1800);
          await render();
        } catch {
          showToast(t("orgSyncError"), "error", 2000);
        }
      });
    });

    document.getElementById("btn-billing-monthly")?.addEventListener("click", async () => {
      const res = await fetchJson<{ checkout_url: string }>(API_BILLING_CHECKOUT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: "monthly" }),
      });
      window.location.href = res.checkout_url;
    });
    document.getElementById("btn-billing-annual")?.addEventListener("click", async () => {
      const res = await fetchJson<{ checkout_url: string }>(API_BILLING_CHECKOUT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: "annual" }),
      });
      window.location.href = res.checkout_url;
    });
    document.getElementById("btn-billing-portal")?.addEventListener("click", async () => {
      const res = await fetchJson<{ portal_url: string }>(API_BILLING_PORTAL, { method: "POST" });
      window.location.href = res.portal_url;
    });
  }

  await render();
}
