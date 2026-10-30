import { API_PLACES } from "../config";
import { t } from "../i18n";
import { fetchJson, fetchOk } from "../utils/http";
import { escapeHtml } from "../utils/sanitize";
import { getMapsLink, getPlaceMapsQuery } from "../utils/maps-link";
import { confirmAction } from "../utils/ui";
import { icon } from "../utils/icons";

export type Place = {
  id: number;
  name: string;
  address: string;
  notes: string;
  maps_url: string | null;
  created_at: string;
};

export const PLACE_CUSTOM_VALUE = "__custom__";

/** Text stored on events.location and shown in calendar. */
export function formatPlaceLocation(place: Pick<Place, "name" | "address">): string {
  const name = String(place.name || "").trim();
  const address = String(place.address || "").trim();
  if (name && address) return `${name}, ${address}`;
  return name || address;
}

export function findPlaceByLocation(places: Place[], location: string): Place | undefined {
  const needle = String(location || "").trim();
  if (!needle) return undefined;
  const exact = places.find((p) => formatPlaceLocation(p) === needle);
  if (exact) return exact;
  return places.find((p) => {
    const addr = String(p.address || "").trim();
    if (!addr) return false;
    if (needle === addr) return true;
    return needle.endsWith(`, ${addr}`) || needle.endsWith(`,${addr}`);
  });
}

/** Maps URL for event.location: geocode address only, never the venue name prefix. */
export function resolveMapsQueryFromEventLocation(location: string, places: Place[]): string {
  const loc = String(location || "").trim();
  if (!loc) return "";
  const matched = findPlaceByLocation(places, loc);
  if (matched) return getPlaceMapsQuery(matched);
  const comma = loc.indexOf(",");
  if (comma > 0) {
    const namePart = loc.slice(0, comma).trim();
    const rest = loc.slice(comma + 1).trim();
    const byName = places.find((p) => String(p.name || "").trim() === namePart);
    if (byName) {
      const addr = String(byName.address || "").trim();
      if (addr) return addr;
    }
    if (rest.length >= 6) return rest;
  }
  return loc;
}

export function getEventLocationMapsLink(location: string, places: Place[]): string {
  return getMapsLink(resolveMapsQueryFromEventLocation(location, places));
}

export async function fetchPlaces(): Promise<Place[]> {
  return fetchJson<Place[]>(API_PLACES, { credentials: "include" });
}

export function placeSelectOptionsHtml(places: Place[]): string {
  const opts = [
    `<option value="">${escapeHtml(t("placesSelectPlaceholder"))}</option>`,
    ...places.map(
      (p) =>
        `<option value="${p.id}">${escapeHtml(formatPlaceLocation(p))}</option>`,
    ),
    `<option value="${PLACE_CUSTOM_VALUE}">${escapeHtml(t("placesSelectCustom"))}</option>`,
  ];
  return opts.join("");
}

export function syncPlacePicker(
  selectEl: HTMLSelectElement,
  inputEl: HTMLInputElement,
  places: Place[],
  location?: string,
): void {
  const loc = String(location || "").trim();
  const matched = findPlaceByLocation(places, loc);
  if (matched) {
    selectEl.value = String(matched.id);
    inputEl.value = formatPlaceLocation(matched);
    inputEl.readOnly = true;
    inputEl.style.opacity = "0.85";
  } else if (loc) {
    selectEl.value = PLACE_CUSTOM_VALUE;
    inputEl.value = loc;
    inputEl.readOnly = false;
    inputEl.style.opacity = "1";
  } else {
    selectEl.value = "";
    inputEl.value = "";
    inputEl.readOnly = false;
    inputEl.style.opacity = "1";
  }
}

export function bindPlacePicker(
  selectEl: HTMLSelectElement,
  inputEl: HTMLInputElement,
  places: Place[],
): void {
  selectEl.addEventListener("change", () => {
    const val = selectEl.value;
    if (!val) {
      inputEl.value = "";
      inputEl.readOnly = false;
      inputEl.style.opacity = "1";
      return;
    }
    if (val === PLACE_CUSTOM_VALUE) {
      inputEl.readOnly = false;
      inputEl.style.opacity = "1";
      inputEl.focus();
      return;
    }
    const place = places.find((p) => String(p.id) === val);
    if (place) {
      inputEl.value = formatPlaceLocation(place);
      inputEl.readOnly = true;
      inputEl.style.opacity = "0.85";
    }
  });
}

function placeFormFieldsHtml(item: Pick<Place, "name" | "address" | "notes">, idPrefix: string): string {
  return `
    <label class="stack" style="gap:0.25rem;">
      <span style="font-size:0.78rem; color:var(--muted);">${escapeHtml(t("placesNamePh"))}</span>
      <input type="text" class="place-field-name" data-prefix="${idPrefix}" value="${escapeHtml(item.name)}" />
    </label>
    <label class="stack" style="gap:0.25rem;">
      <span style="font-size:0.78rem; color:var(--muted);">${escapeHtml(t("placesAddressPh"))}</span>
      <input type="text" class="place-field-address" data-prefix="${idPrefix}" value="${escapeHtml(item.address)}" />
    </label>
    <label class="stack" style="gap:0.25rem;">
      <span style="font-size:0.78rem; color:var(--muted);">${escapeHtml(t("placesNotesPh"))}</span>
      <textarea class="place-field-notes" data-prefix="${idPrefix}" rows="2" style="resize:vertical;">${escapeHtml(item.notes)}</textarea>
    </label>
  `;
}

export const renderPlaces = async (container: HTMLElement) => {
  container.innerHTML = `
    <div class="page-header">
      <h1>${t("menuPlaces")}</h1>
      <p style="margin:0.35rem 0 0; font-size:0.85rem; color:var(--muted);">${t("placesPageHint")}</p>
    </div>
    <div class="panel" style="margin-bottom:1rem;">
      <h3 style="margin:0 0 0.6rem;">${t("placesAddTitle")}</h3>
      <div class="stack" style="gap:0.5rem;" id="places-add-form">
        ${placeFormFieldsHtml({ name: "", address: "", notes: "" }, "add")}
        <button class="btn btn-primary" id="btn-add-place">${t("placesAddBtn")}</button>
      </div>
    </div>
    <div id="places-list" class="stack" style="gap:0.75rem;">
      <div class="empty-state">${t("dashLoading")}</div>
    </div>
  `;

  const listEl = document.getElementById("places-list")!;
  const addForm = document.getElementById("places-add-form")!;
  const addBtn = document.getElementById("btn-add-place") as HTMLButtonElement;

  let items: Place[] = [];
  let editingId: number | null = null;

  const readFields = (root: ParentNode, prefix: string) => {
    const name = (root.querySelector(`.place-field-name[data-prefix="${prefix}"]`) as HTMLInputElement)?.value.trim() || "";
    const address = (root.querySelector(`.place-field-address[data-prefix="${prefix}"]`) as HTMLInputElement)?.value.trim() || "";
    const notes = (root.querySelector(`.place-field-notes[data-prefix="${prefix}"]`) as HTMLTextAreaElement)?.value.trim() || "";
    return { name, address, notes };
  };

  const clearAddForm = () => {
    (addForm.querySelector(".place-field-name") as HTMLInputElement).value = "";
    (addForm.querySelector(".place-field-address") as HTMLInputElement).value = "";
    (addForm.querySelector(".place-field-notes") as HTMLTextAreaElement).value = "";
  };

  const renderList = () => {
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-state">${t("placesEmpty")}</div>`;
      return;
    }
    listEl.innerHTML = items
      .map((item) => {
        const editing = editingId === item.id;
        if (editing) {
          return `
      <div class="panel place-card" data-place-id="${item.id}" data-editing="1">
        <div class="stack" style="gap:0.5rem;">
          ${placeFormFieldsHtml(item, `edit-${item.id}`)}
          <div style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-top:0.25rem;">
            <button type="button" class="btn btn-primary btn-compact btn-place-save" data-id="${item.id}">${t("eventSave")}</button>
            <button type="button" class="btn btn-ghost btn-compact btn-place-cancel" data-id="${item.id}">${t("eventCancel")}</button>
            <button type="button" class="btn btn-ghost btn-compact btn-place-delete" data-id="${item.id}">${t("placesDeleteBtn")}</button>
          </div>
        </div>
      </div>`;
        }
        return `
      <div class="panel place-card" data-place-id="${item.id}">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem;">
          <div style="min-width:0;">
            <strong style="font-size:1rem;">${escapeHtml(item.name)}</strong>
            ${
              item.address
                ? `<p style="font-size:0.85rem; color:var(--muted); margin:0.25rem 0 0;">${escapeHtml(item.address)}</p>`
                : ""
            }
            ${
              item.notes
                ? `<p style="font-size:0.82rem; margin:0.35rem 0 0;">${escapeHtml(item.notes)}</p>`
                : ""
            }
          </div>
          <button type="button" class="btn btn-ghost btn-compact btn-place-edit" data-id="${item.id}" title="${escapeHtml(t("eventEdit"))}" aria-label="${escapeHtml(t("eventEdit"))}" style="opacity:0.45; flex-shrink:0;">${icon("edit", { size: 16 })}</button>
        </div>
        <div style="display:flex; gap:0.4rem; margin-top:0.7rem;">
          <button type="button" class="btn btn-ghost btn-compact btn-place-delete" data-id="${item.id}">${t("placesDeleteBtn")}</button>
        </div>
      </div>`;
      })
      .join("");

    listEl.querySelectorAll(".btn-place-edit").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingId = Number((btn as HTMLElement).dataset.id);
        renderList();
        const card = listEl.querySelector(`[data-place-id="${editingId}"]`);
        (card?.querySelector(".place-field-name") as HTMLInputElement | null)?.focus();
      });
    });

    listEl.querySelectorAll(".btn-place-cancel").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingId = null;
        renderList();
      });
    });

    listEl.querySelectorAll(".btn-place-save").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number((btn as HTMLElement).dataset.id);
        const card = listEl.querySelector(`[data-place-id="${id}"]`);
        if (!card) return;
        const { name, address, notes } = readFields(card, `edit-${id}`);
        if (!name) return;
        (btn as HTMLButtonElement).disabled = true;
        try {
          await fetchOk(`${API_PLACES}/${id}`, {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, address, notes }),
          });
          editingId = null;
          items = await fetchPlaces();
          renderList();
        } finally {
          (btn as HTMLButtonElement).disabled = false;
        }
      });
    });

    listEl.querySelectorAll(".btn-place-delete").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: t("genericDelete"),
          message: t("genericConfirmDelete"),
          danger: true,
        });
        if (!ok) return;
        const id = Number((btn as HTMLElement).dataset.id);
        await fetchOk(`${API_PLACES}/${id}`, { method: "DELETE", credentials: "include" });
        if (editingId === id) editingId = null;
        items = items.filter((i) => i.id !== id);
        renderList();
      });
    });
  };

  try {
    items = await fetchPlaces();
    renderList();
  } catch {
    listEl.innerHTML = `<p class="label-error">${t("placesLoadError")}</p>`;
  }

  addBtn.addEventListener("click", async () => {
    const { name, address, notes } = readFields(addForm, "add");
    if (!name) return;
    addBtn.disabled = true;
    try {
      await fetchOk(API_PLACES, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, address, notes }),
      });
      clearAddForm();
      items = await fetchPlaces();
      renderList();
    } finally {
      addBtn.disabled = false;
    }
  });
};
