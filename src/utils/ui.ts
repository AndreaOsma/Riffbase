/**
 * Shared UI primitives: confirm dialogs, save spinners, list keyboard shortcuts.
 */

import { trapFocus } from "./focus-trap";
import { t } from "../i18n";

type ConfirmOptions = {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
};

type PromptTextOptions = {
  title?: string;
  message?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmText?: string;
  cancelText?: string;
};

type PromptSelectOptions = {
  title?: string;
  message?: string;
  options: Array<{ value: string; label: string }>;
  defaultValue?: string;
  confirmText?: string;
  cancelText?: string;
};

type PromptTrackOptions = {
  title?: string;
  message?: string;
  instruments: Array<{ value: string; label: string }>;
  defaultInstrument?: string;
  defaultLabel?: string;
  labelPlaceholder?: string;
  confirmText?: string;
  cancelText?: string;
};

type SaveStatusController = {
  saving: () => void;
  saved: () => void;
  error: (message?: string) => void;
  clear: () => void;
};

type ListShortcutOptions = {
  searchInputId: string;
  createButtonId: string;
};

const listShortcutHandlers = new Map<string, (ev: KeyboardEvent) => void>();

export function createSaveStatusController(target: HTMLElement | null): SaveStatusController {
  let timer: number | null = null;

  const set = (text: string, cls = "") => {
    if (!target) return;
    target.textContent = text;
    target.classList.remove("status-saving", "status-saved", "status-error");
    if (cls) target.classList.add(cls);
  };

  return {
    saving() {
      if (timer) window.clearTimeout(timer);
      set(t("uiSaving"), "status-saving");
    },
    saved() {
      if (timer) window.clearTimeout(timer);
      set(t("uiSaved"), "status-saved");
      timer = window.setTimeout(() => set(""), 1800);
    },
    error(message = t("uiSaveError")) {
      if (timer) window.clearTimeout(timer);
      set(message, "status-error");
      timer = window.setTimeout(() => set(""), 2200);
    },
    clear() {
      if (timer) window.clearTimeout(timer);
      set("");
    }
  };
}

export function confirmAction(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    overlay.innerHTML = `
      <div class="confirm-dialog" role="dialog" aria-modal="true" aria-label="${opts.title || t("uiConfirmTitle")}">
        ${opts.title ? `<h3>${opts.title}</h3>` : ""}
        <p>${opts.message}</p>
        <div class="confirm-actions">
          <button type="button" class="btn btn-ghost confirm-cancel">${opts.cancelText || t("commonCancel")}</button>
          <button type="button" class="btn ${opts.danger ? "confirm-danger" : "btn-primary"} confirm-ok">${opts.confirmText || t("uiConfirmOk")}</button>
        </div>
      </div>
    `;

    let release = () => {};
    const close = (answer: boolean) => {
      release();
      overlay.remove();
      resolve(answer);
    };

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(false);
    });
    overlay.querySelector(".confirm-cancel")?.addEventListener("click", () => close(false));
    overlay.querySelector(".confirm-ok")?.addEventListener("click", () => close(true));

    document.body.appendChild(overlay);
    release = trapFocus(overlay, { onEscape: () => close(false) });
    (overlay.querySelector(".confirm-ok") as HTMLButtonElement | null)?.focus();
  });
}

export function promptTextAction(opts: PromptTextOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    overlay.innerHTML = `
      <div class="confirm-dialog" role="dialog" aria-modal="true" aria-label="${opts.title || t("uiInputTitle")}">
        ${opts.title ? `<h3>${opts.title}</h3>` : ""}
        ${opts.message ? `<p>${opts.message}</p>` : ""}
        <input id="confirm-text-input" type="text" style="width:100%; margin-top:0.4rem;" aria-label="${opts.message || opts.title || t("uiInputTitle")}" placeholder="${opts.placeholder || ""}" value="${opts.defaultValue || ""}" />
        <div class="confirm-actions">
          <button type="button" class="btn btn-ghost confirm-cancel">${opts.cancelText || t("commonCancel")}</button>
          <button type="button" class="btn btn-primary confirm-ok">${opts.confirmText || t("commonAccept")}</button>
        </div>
      </div>
    `;
    const input = overlay.querySelector("#confirm-text-input") as HTMLInputElement | null;
    let release = () => {};
    const close = (value: string | null) => {
      release();
      overlay.remove();
      resolve(value);
    };
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(null);
    });
    overlay.querySelector(".confirm-cancel")?.addEventListener("click", () => close(null));
    overlay.querySelector(".confirm-ok")?.addEventListener("click", () => close((input?.value || "").trim() || null));
    input?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") close((input?.value || "").trim() || null);
    });
    document.body.appendChild(overlay);
    release = trapFocus(overlay, { onEscape: () => close(null) });
    input?.focus();
    input?.select();
  });
}

export function promptSelectAction(opts: PromptSelectOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    const options = opts.options
      .map((op) => `<option value="${op.value}">${op.label}</option>`)
      .join("");
    overlay.innerHTML = `
      <div class="confirm-dialog" role="dialog" aria-modal="true" aria-label="${opts.title || t("uiSelectTitle")}">
        ${opts.title ? `<h3>${opts.title}</h3>` : ""}
        ${opts.message ? `<p>${opts.message}</p>` : ""}
        <select id="confirm-select-input" style="width:100%; margin-top:0.4rem;" aria-label="${opts.message || opts.title || t("uiSelectTitle")}">${options}</select>
        <div class="confirm-actions">
          <button type="button" class="btn btn-ghost confirm-cancel">${opts.cancelText || t("commonCancel")}</button>
          <button type="button" class="btn btn-primary confirm-ok">${opts.confirmText || t("commonAccept")}</button>
        </div>
      </div>
    `;
    const select = overlay.querySelector("#confirm-select-input") as HTMLSelectElement | null;
    if (select && opts.defaultValue) select.value = opts.defaultValue;
    let release = () => {};
    const close = (value: string | null) => {
      release();
      overlay.remove();
      resolve(value);
    };
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(null);
    });
    overlay.querySelector(".confirm-cancel")?.addEventListener("click", () => close(null));
    overlay.querySelector(".confirm-ok")?.addEventListener("click", () => close(select?.value || null));
    select?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") close(select?.value || null);
    });
    document.body.appendChild(overlay);
    release = trapFocus(overlay, { onEscape: () => close(null) });
    select?.focus();
  });
}

export function promptTrackAction(opts: PromptTrackOptions): Promise<{ instrument: string; label: string } | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    const options = opts.instruments.map((it) => `<option value="${it.value}">${it.label}</option>`).join("");
    overlay.innerHTML = `
      <div class="confirm-dialog" role="dialog" aria-modal="true" aria-label="${opts.title || t("uiTrackTitle")}">
        ${opts.title ? `<h3>${opts.title}</h3>` : ""}
        ${opts.message ? `<p>${opts.message}</p>` : ""}
        <select id="track-instrument-input" style="width:100%; margin-top:0.4rem;" aria-label="${t("uiTrackTitle")}">${options}</select>
        <input id="track-label-input" type="text" style="width:100%; margin-top:0.5rem;" aria-label="${opts.labelPlaceholder || opts.title || t("uiTrackTitle")}" placeholder="${opts.labelPlaceholder || ""}" value="${opts.defaultLabel || ""}" />
        <div class="confirm-actions">
          <button type="button" class="btn btn-ghost confirm-cancel">${opts.cancelText || t("commonCancel")}</button>
          <button type="button" class="btn btn-primary confirm-ok">${opts.confirmText || t("commonAccept")}</button>
        </div>
      </div>
    `;
    const instrumentEl = overlay.querySelector("#track-instrument-input") as HTMLSelectElement | null;
    const labelEl = overlay.querySelector("#track-label-input") as HTMLInputElement | null;
    if (instrumentEl && opts.defaultInstrument) instrumentEl.value = opts.defaultInstrument;
    let release = () => {};
    const close = (value: { instrument: string; label: string } | null) => {
      release();
      overlay.remove();
      resolve(value);
    };
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(null);
    });
    overlay.querySelector(".confirm-cancel")?.addEventListener("click", () => close(null));
    overlay.querySelector(".confirm-ok")?.addEventListener("click", () => {
      const instrument = (instrumentEl?.value || "").trim();
      const label = (labelEl?.value || "").trim();
      if (!instrument) return;
      close({ instrument, label });
    });
    labelEl?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        const instrument = (instrumentEl?.value || "").trim();
        if (!instrument) return;
        close({ instrument, label: (labelEl?.value || "").trim() });
      }
    });
    document.body.appendChild(overlay);
    release = trapFocus(overlay, { onEscape: () => close(null) });
    labelEl?.focus();
    labelEl?.select();
  });
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function setElementTextById(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

export function bindListShortcuts(opts: ListShortcutOptions): () => void {
  const key = `${opts.searchInputId}::${opts.createButtonId}`;
  const existing = listShortcutHandlers.get(key);
  if (existing) {
    document.removeEventListener("keydown", existing);
    listShortcutHandlers.delete(key);
  }
  const onKey = (ev: KeyboardEvent) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (isTypingTarget(ev.target)) return;

    if (ev.key === "/") {
      const search = document.getElementById(opts.searchInputId) as HTMLInputElement | null;
      if (!search) return;
      ev.preventDefault();
      search.focus();
      search.select();
      return;
    }

    if (ev.key.toLowerCase() === "n") {
      const createBtn = document.getElementById(opts.createButtonId) as HTMLButtonElement | null;
      if (!createBtn) return;
      ev.preventDefault();
      createBtn.click();
    }
  };

  document.addEventListener("keydown", onKey);
  listShortcutHandlers.set(key, onKey);
  return () => {
    document.removeEventListener("keydown", onKey);
    if (listShortcutHandlers.get(key) === onKey) {
      listShortcutHandlers.delete(key);
    }
  };
}
