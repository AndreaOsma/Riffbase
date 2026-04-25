/**
 * Social networks page: Instagram embed with safe fallback link.
 */

import { API_SETTINGS, INSTAGRAM_EMBED_URL, INSTAGRAM_PROFILE_URL } from "../config";
import { t } from "../i18n";
import { escapeHtml } from "../utils/sanitize";
import { fetchJson } from "../utils/http";

type BrandingPayload = {
  instagram_embed_url?: string;
};

export const renderSocials = (container: HTMLElement) => {
  let currentEmbedUrl = INSTAGRAM_EMBED_URL;
  const draw = (embedRaw: string) => {
    currentEmbedUrl = String(embedRaw || "").trim() || INSTAGRAM_EMBED_URL;
    const embedUrl = escapeHtml(currentEmbedUrl);
    const profileUrl = escapeHtml(INSTAGRAM_PROFILE_URL);

    container.innerHTML = `
    <section class="panel socials-panel">
      <h1 style="margin-top:0;">${t("socialsTitle")}</h1>
      <p style="margin-top:0; color:var(--muted);">${t("socialsSubtitle")}</p>
      <div style="display:flex; gap:0.5rem; flex-wrap:wrap; margin:0 0 0.9rem;">
        <button id="socials-instagram-edit-btn" class="btn btn-ghost btn-compact" type="button">Editar</button>
      </div>
      <div id="socials-instagram-edit-panel" class="panel" style="display:none; margin-bottom:0.9rem;">
        <label for="socials-instagram-embed-input" style="display:block; font-size:0.82rem; color:var(--muted); margin-bottom:0.35rem;">URL de Instagram a embeber</label>
        <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
          <input id="socials-instagram-embed-input" type="url" style="min-width:320px; flex:1;" value="${embedUrl}" placeholder="https://www.instagram.com/..." />
          <button id="socials-instagram-save-btn" class="btn btn-primary btn-compact" type="button">Guardar</button>
          <button id="socials-instagram-cancel-btn" class="btn btn-ghost btn-compact" type="button">Cancelar</button>
        </div>
      </div>
      <div class="socials-embed-wrap">
        <iframe
          class="socials-embed-frame"
          src="${embedUrl}"
          title="${escapeHtml(t("socialsInstagramEmbedTitle"))}"
          loading="lazy"
          referrerpolicy="no-referrer-when-downgrade"
          allowfullscreen
        ></iframe>
      </div>
      <p style="margin:0.9rem 0 0; font-size:0.85rem; color:var(--muted);">
        ${t("socialsEmbedFallback")} <a href="${profileUrl}" target="_blank" rel="noopener noreferrer">Instagram</a>
      </p>
    </section>
    `;

    const editBtn = document.getElementById("socials-instagram-edit-btn") as HTMLButtonElement | null;
    const editPanel = document.getElementById("socials-instagram-edit-panel") as HTMLDivElement | null;
    const saveBtn = document.getElementById("socials-instagram-save-btn") as HTMLButtonElement | null;
    const cancelBtn = document.getElementById("socials-instagram-cancel-btn") as HTMLButtonElement | null;
    const input = document.getElementById("socials-instagram-embed-input") as HTMLInputElement | null;

    editBtn?.addEventListener("click", () => {
      if (!editPanel || !input) return;
      editPanel.style.display = "block";
      input.focus();
      input.select();
    });
    cancelBtn?.addEventListener("click", () => {
      if (!editPanel || !input) return;
      input.value = currentEmbedUrl;
      editPanel.style.display = "none";
    });
    saveBtn?.addEventListener("click", async () => {
      const raw = String(input?.value || "").trim();
      if (!raw) return;
      await fetchJson<BrandingPayload>(`${API_SETTINGS}/branding`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ instagram_embed_url: raw }),
      });
      draw(raw);
    });
  };

  fetchJson<BrandingPayload>(`${API_SETTINGS}/branding`, { credentials: "same-origin" })
    .then((branding) => {
      draw(String(branding?.instagram_embed_url || "").trim() || INSTAGRAM_EMBED_URL);
    })
    .catch(() => {
      draw(INSTAGRAM_EMBED_URL);
    });
};
