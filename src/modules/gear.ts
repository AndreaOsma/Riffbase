import { API_GEAR } from "../config";
import { t } from "../i18n";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";

type GearItem = {
  id: number;
  title: string;
  description: string;
  image_url: string | null;
  created_at: string;
};

export const renderGear = async (container: HTMLElement) => {
  container.innerHTML = `
    <div class="page-header">
      <h1>${t("menuGear")}</h1>
    </div>
    <div class="panel" style="margin-bottom:1rem;">
      <h3 style="margin:0 0 0.6rem;">${t("gearAddTitle")}</h3>
      <div class="stack" style="gap:0.5rem;">
        <input type="text" id="input-gear-title" placeholder="${t("gearTitlePh")}" />
        <textarea id="input-gear-desc" rows="2" placeholder="${t("gearDescPh")}" style="resize:vertical;"></textarea>
        <input type="url" id="input-gear-image" placeholder="${t("gearImagePh")}" />
        <button class="btn btn-primary" id="btn-add-gear">${t("gearAddBtn")}</button>
      </div>
    </div>
    <div id="gear-list" class="responsive-grid-2" style="gap:1rem; align-items:start;">
      <div class="empty-state">${t("dashLoading")}</div>
    </div>
  `;

  const listEl = document.getElementById("gear-list")!;
  const titleInput = document.getElementById("input-gear-title") as HTMLInputElement;
  const descInput = document.getElementById("input-gear-desc") as HTMLTextAreaElement;
  const imageInput = document.getElementById("input-gear-image") as HTMLInputElement;
  const addBtn = document.getElementById("btn-add-gear") as HTMLButtonElement;

  const renderList = (items: GearItem[]) => {
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-state">${t("gearEmpty")}</div>`;
      return;
    }
    listEl.innerHTML = items.map(item => `
      <div class="panel" data-gear-id="${item.id}">
        ${item.image_url ? `<img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.title)}" style="width:100%; max-height:220px; object-fit:cover; border-radius:6px; margin-bottom:0.6rem;" loading="lazy" />` : ""}
        <strong style="font-size:1rem;">${escapeHtml(item.title)}</strong>
        ${item.description ? `<p style="font-size:0.85rem; color:var(--muted); margin:0.3rem 0 0;">${escapeHtml(item.description)}</p>` : ""}
        <div style="display:flex; gap:0.4rem; margin-top:0.7rem;">
          <button class="btn btn-ghost btn-compact btn-gear-delete" data-id="${item.id}">${t("gearDeleteBtn")}</button>
        </div>
      </div>
    `).join("");

    listEl.querySelectorAll(".btn-gear-delete").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = Number((btn as HTMLElement).dataset.id);
        await fetchOk(`${API_GEAR}/${id}`, { method: "DELETE", credentials: "same-origin" });
        const updated = items.filter(i => i.id !== id);
        renderList(updated);
      });
    });
  };

  try {
    const items = await fetchJson<GearItem[]>(API_GEAR, { credentials: "same-origin" });
    renderList(items);
  } catch {
    listEl.innerHTML = `<p class="label-error">${t("gearLoadError")}</p>`;
  }

  addBtn.addEventListener("click", async () => {
    const title = titleInput.value.trim();
    if (!title) return;
    addBtn.disabled = true;
    try {
      await fetchOk(API_GEAR, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description: descInput.value.trim(),
          image_url: imageInput.value.trim() || null,
        }),
      });
      titleInput.value = "";
      descInput.value = "";
      imageInput.value = "";
      const items = await fetchJson<GearItem[]>(API_GEAR, { credentials: "same-origin" });
      renderList(items);
    } finally {
      addBtn.disabled = false;
    }
  });
};
